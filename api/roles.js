import { createClient } from "@supabase/supabase-js";

const supabaseAdmin = () =>
  createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const supabaseAuth = () =>
  createClient(
    process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  try {
    return await syncRoles(request, response);
  } catch (error) {
    console.error("Role sync exception", error?.name);
    return response.status(500).json({ error: "eCrew could not finish syncing Discord roles. Please retry." });
  }
}

async function syncRoles(request, response) {
  if (request.method !== "GET")
    return response.status(405).json({ error: "Method not allowed" });
  if (
    !process.env.EMIRATES_BOT_URL ||
    !process.env.PORTAL_API_SECRET ||
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    !process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  )
    return response
      .status(503)
      .json({ error: "Role integration is not configured" });

  const accessToken = String(request.headers.authorization || "").replace(
    /^Bearer\s+/i,
    "",
  );
  const discordId = String(request.query.discordId || "").trim();
  if (!accessToken)
    return response.status(401).json({
      error: "Your portal session is missing. Please sign in again.",
    });

  const admin = supabaseAdmin();
  const {
    data: { user },
    error: authError,
  } = await supabaseAuth().auth.getUser(accessToken);
  if (authError || !user) {
    console.error("Role refresh session validation failed", authError?.message);
    return response.status(401).json({
      error: "Your portal session expired. Please sign out and sign in again.",
    });
  }

  const { data: profile, error: profileError } = await admin
    .from("crew_profiles")
    .select("discord_id,portal_role")
    .eq("id", user.id)
    .single();
  if (profileError || !profile) {
    console.error("Role sync profile lookup", profileError?.code);
    return response.status(500).json({ error: "eCrew could not load your crew profile." });
  }
  const identity = user.identities?.find((item) => item.provider === "discord");
  const linkedId = identity?.id || profile.discord_id;
  if (!/^\d{17,20}$/.test(discordId))
    return response.status(400).json({ error: "Enter your numeric Discord user ID." });
  if (discordId !== linkedId)
    return response.status(403).json({ error: "Use the Discord account linked to your sign-in." });

  const url = new URL(process.env.EMIRATES_BOT_URL.trim());
  url.pathname = url.pathname.replace(/\/(?:api(?:\/roles)?|health)\/?$/, "").replace(/\/+$/, "") + "/api/roles";
  url.search = new URLSearchParams({ discordId }).toString();
  const upstream = await fetch(url, {
    headers: { authorization: `Bearer ${process.env.PORTAL_API_SECRET.trim()}` },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const data = await upstream?.json().catch(() => null);
  if (!upstream?.ok || data?.discordId !== discordId ||
      !Array.isArray(data?.roles) || !data.roles.every(name => typeof name === "string")) {
    const status = upstream?.status;
    console.warn("Emirates Core role lookup", status || "unreachable");
    if (status === 401 || status === 403)
      return response.status(502).json({ error: "Emirates Core rejected the portal connection. Ask an admin to check the shared secret." });
    if (status === 404 && typeof data?.error === "string" && data.error.includes("Member"))
      return response.status(404).json({ error: "Your linked account wasn't found in the Emirates crew server." });
    if (status === 502 && typeof data?.error === "string" && data.error.includes("configured Discord server"))
      return response.status(502).json({ error: "Emirates Core cannot access the configured crew server." });
    if (status === 503 || status === 429)
      return response.status(503).json({ error: "Emirates Core is temporarily busy. Try again shortly." });
    return response.status(502).json({ error: "eCrew could not reach the Emirates Core roles endpoint. Check the bot URL and deployment." });
  }

  const discoveredRoles = data.roles
    .map((name, index) => ({
      name: String(name || "").trim(),
      discord_role_id: data.roleIds?.[index]
        ? String(data.roleIds[index])
        : null,
    }))
    .filter((role) => role.name.length >= 1 && role.name.length <= 100);
  const { data: existingRoleRows, error: readError } = await admin
    .from("portal_roles")
    .select("id,name,discord_role_id");
  if (readError) {
    console.error("Portal role lookup failed", readError.code);
    return response.status(500).json({ error: "Could not load Portal Management roles." });
  }
  const existingRoles = existingRoleRows || [];
  let syncFailed = false;
  for (const role of discoveredRoles) {
    const existing = (existingRoles || []).find(
      (candidate) =>
        (role.discord_role_id &&
          candidate.discord_role_id === role.discord_role_id) ||
        candidate.name.toLowerCase() === role.name.toLowerCase(),
    );
    if (existing) {
      if (!existing.discord_role_id && role.discord_role_id) {
        const { error: linkError } = await admin
          .from("portal_roles")
          .update({ discord_role_id: role.discord_role_id })
          .eq("id", existing.id);
        if (linkError) syncFailed = true;
      }
      continue;
    }
    const { data: createdRole, error: roleError } = await admin
      .from("portal_roles")
      .insert({
        name: role.name,
        discord_role_id: role.discord_role_id,
        permissions: [],
        source: "discord",
        created_by: null,
      })
      .select("id,name,discord_role_id")
      .single();
    if (roleError && roleError.code !== "23505") {
      syncFailed = true;
      console.error(
        "Could not add Discord role to portal",
        role.name,
        roleError.message,
      );
    } else if (createdRole) existingRoles.push(createdRole);
  }
  if (syncFailed)
    return response.status(500).json({ error: "Some Discord roles could not be saved in Portal Management. Please retry." });
  const { error: saveError } = await admin
    .from("crew_profiles")
    .update({
      discord_roles: data.roles,
      rank_name: data.primaryRole || "Crew Member",
    })
    .eq("id", user.id).select("id").single();
  if (saveError) {
    console.error("Role sync save", saveError.code);
    return response.status(500).json({ error: "Discord responded but eCrew could not save your roles." });
  }
  return response.status(200).json(data);
}
