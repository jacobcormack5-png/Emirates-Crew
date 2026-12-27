import { createClient } from "@supabase/supabase-js";

const supabaseAuth = (token) =>
  createClient(
    process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false, autoRefreshToken: false } },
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
    !(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL) ||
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

  const session = supabaseAuth(accessToken);
  const {
    data: { user },
    error: authError,
  } = await session.auth.getUser(accessToken);
  if (authError || !user) {
    console.error("Role refresh session validation failed", authError?.message);
    return response.status(401).json({
      error: "Your portal session expired. Please sign out and sign in again.",
    });
  }

  const accessOnly = request.query.access === "1";
  const identity = user.identities?.find((item) => item.provider === "discord");
  const linkedId = identity?.id || identity?.identity_data?.sub;
  if (!/^\d{17,20}$/.test(discordId))
    return response.status(400).json({ error: "Enter your numeric Discord user ID." });
  if (discordId !== linkedId)
    return response.status(403).json({ error: "Use the Discord account linked to your sign-in." });

  const url = new URL(process.env.EMIRATES_BOT_URL.trim());
  // Only forward crew sessions to the verified Emirates Core service.
  if (url.origin !== "https://emirates-core-production-4513c89e.up.railway.app")
    return response.status(503).json({ error: "Unverified Emirates Core host." });
  url.pathname = "/api/roles";
  url.search = new URLSearchParams({ discordId, crewId: user.id, project: new URL(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL).origin }).toString();
  if (accessOnly) url.searchParams.set("access","1");
  const upstream = await fetch(url, {
    headers: { authorization: `Bearer ${accessToken}` },
    redirect: "error",
    signal: AbortSignal.timeout(18000),
  }).catch(() => null);
  const data = await upstream?.json().catch(() => null);
  if (!upstream?.ok || data?.discordId !== discordId ||
      !Array.isArray(data?.roles) || !data.roles.every(name => typeof name === "string")) {
    const status = upstream?.status;
    console.warn("Emirates Core role lookup", status || "unreachable");
    if (status === 404 && data?.message === "Application not found")
      return response.status(502).json({ error: "Railway could not find Emirates Core. Ask an admin to update EMIRATES_BOT_URL in Vercel." });
    if (status === 500 && data?.error === "Sync failed")
      return response.status(500).json({ error: "Emirates Core could not save roles to the crew database." });
    if (status === 401 || status === 403)
      return response.status(502).json({ error: "Emirates Core could not verify your Discord session. Please sign in again." });
    if (status === 404 && typeof data?.error === "string" && data.error.includes("Member"))
      return response.status(404).json({ error: "Your linked account wasn't found in the Emirates crew server." });
    if (status === 502 && typeof data?.error === "string" && data.error.includes("configured Discord server"))
      return response.status(502).json({ error: "Emirates Core cannot access the configured crew server." });
    if (status === 503 && data?.error === "Crew database configuration mismatch")
      return response.status(503).json({ error: "Check the crew Supabase URL and service key on Railway." });
    if (status === 503 || status === 429)
      return response.status(503).json({ error: "Emirates Core is temporarily busy. Try again shortly." });
    return response.status(502).json({ error: "eCrew could not reach the Emirates Core roles endpoint. Check the bot URL and deployment." });
  }

  if (data.synced !== true)
    return response.status(503).json({ error: "Emirates Core did not confirm the role update." });
  if (data.suspended === true) return response.status(403).json({suspended:true,error:"Your eCrew access is suspended."});
  const {data:access,error:checkError} = await session.rpc("crew_access");
  if (access === "suspended") return response.status(403).json({suspended:true,error:"Your eCrew access is suspended."});
  if (checkError || access !== "allowed") return response.status(503).json({error:"Could not verify eCrew access."});
  return response.status(200).json(accessOnly ? {allowed:true} : data);
}
