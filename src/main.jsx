import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutDashboard,
  CalendarDays,
  Palmtree,
  FolderClosed,
  FileText,
  Binoculars,
  Menu,
  X,
  ArrowUpRight,
  Plane,
  ChevronRight,
  Search,
  Plus,
  ShieldCheck,
  PlaneTakeoff,
  ShieldAlert,
  Settings2,
  Users,
  Save,
  Trash2,
  Check,
  SlidersHorizontal,
  RefreshCw,
  UserCircle,
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  Clock3,
  LogOut,
  Sun,
  Moon,
  Terminal,
  Database,
} from "lucide-react";
import "./styles.css";
import { getAbsenceStats } from "./absenceStats.js";
import RoleCatalog from "./RoleCatalog.jsx";
import { supabase, supabaseConfigured } from "./supabase";

async function fetchDiscordRoles(discordId) {
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();
  if (error || !session?.access_token)
    throw new Error("Your portal session expired. Please sign in again.");

  const response = await fetch(`/api/roles?discordId=${encodeURIComponent(discordId)}`, {
    headers: { authorization: `Bearer ${session.access_token}` },
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.roles))
    throw new Error(data?.error || `eCrew could not retrieve Discord roles (HTTP ${response.status}).`);
  return data;
}

const nav = [
  ["Dashboard", LayoutDashboard],
  ["Allocations", CalendarDays],
  ["Absence", Palmtree],
  ["Records", FolderClosed],
  ["Documentation", FileText],
  ["Vacancies", Binoculars],
  ["Absence Review", ClipboardCheck],
  ["Operations", PlaneTakeoff],
  ["Disciplinary", ShieldAlert],
  ["Portal Management", Settings2],
  ["Debug", Terminal],
];
const managementPages = new Set([
  "Absence Review",
  "Operations",
  "Disciplinary",
]);
const portalPermissions = [
  "View allocations",
  "Submit absence",
  "View records",
  "View documentation",
  "View vacancies",
  "Manage documents",
  "Create vacancies",
  "Claim flights",
  "Schedule flights",
  "Review absences",
  "Manage discipline",
  "View debug dashboard",
];
const pagePermissions = {
  Allocations: "View allocations",
  Absence: "Submit absence",
  Records: "View records",
  Documentation: "View documentation",
  Vacancies: "View vacancies",
  "Absence Review": "Review absences",
  Disciplinary: "Manage discipline",
  Debug: "View debug dashboard",
};
function getVisibleNav(portalRole, accessPermissions) {
  const canEdit = ["admin", "operations"].includes(portalRole) || accessPermissions.includes("Manage documents");
  const canPublish = ["admin", "operations"].includes(portalRole) || accessPermissions.includes("Create vacancies");
  return nav.filter(([n]) => {
    if (n === "Portal Management") return portalRole === "admin";
    if (n === "Dashboard") return true;
    if (portalRole === "admin") return true;
    if (n === "Documentation" && canEdit) return true;
    if (n === "Vacancies" && canPublish) return true;
    if (n === "Operations")
      return (
        accessPermissions.includes("Claim flights") ||
        accessPermissions.includes("Schedule flights")
      );
    if (n === "Absence Review" && portalRole === "operations") return true;
    if (n === "Disciplinary" && portalRole === "discipline") return true;
    return accessPermissions.includes(pagePermissions[n]);
  });
}
const dutyGroups = [
  {
    title: "Supervisory Duties",
    roles: [
      ["Flight Supervisor", 2],
      ["Cabin Services Manager", 1],
      ["Turnaround Coordinator", 1],
      ["Safety Coordinator", 1],
      ["Flight Deck Supervisor", 1],
      ["Duty Manager", 1],
    ],
  },
  {
    title: "Departmental Duties",
    roles: [
      ["Captain", 1],
      ["First Officer", 1],
      ["Cabin Services", 6],
      ["Airside Operations", 3],
      ["Personal Assistant", 2],
      ["Customer Assistance", 4],
    ],
  },
];
function App() {
  const [session, setSession] = useState(undefined);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    if (!supabaseConfigured) {
      setSession(null);
      return;
    }
    const finishSignIn = (nextSession) => {
      setSession(nextSession);
      if (nextSession && window.location.pathname !== "/dashboard") {
        window.history.replaceState({}, document.title, "/dashboard");
      }
    };
    let restoring = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (nextSession || !restoring) finishSignIn(nextSession);
      if (event === "SIGNED_IN")
        window.scrollTo({ top: 0, behavior: "instant" });
    });
    const restoreSession = async () => {
      const code = new URLSearchParams(window.location.search).get("code");
      if (window.location.pathname === "/auth/callback" && code) {
        const { data, error } =
          await supabase.auth.exchangeCodeForSession(code);
        if (!error && data.session) {
          restoring = false;
          return finishSignIn(data.session);
        }
        console.error("Discord sign-in callback failed", error);
        restoring = false;
        setSession(null);
        setAuthError(
          error?.message || "Discord returned without a usable session.",
        );
        return;
      }

      const [{ data: current }] = await Promise.all([
        supabase.auth.getSession(),
        new Promise((resolve) => setTimeout(resolve, 1400)),
      ]);
      if (current.session) {
        restoring = false;
        return finishSignIn(current.session);
      }
      restoring = false;
      finishSignIn(null);
    };
    restoreSession();
    return () => subscription.unsubscribe();
  }, []);

  if (session === undefined) return <SessionLoader />;
  if (authError)
    return (
      <div className="auth-loading callback-error">
        <strong>Discord sign-in could not be completed.</strong>
        <span>{authError}</span>
        <a href="/">Return to sign in</a>
      </div>
    );
  if (!session) return <Landing />;
  return <AccessGate key={session.user.id} session={session} />;
}

function AccessGate({session}) {
  const [status,setStatus] = useState("checking");
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    let alive = true, busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const id = session.user.identities?.find(i=>i.provider==="discord")?.id;
        if (!id) throw Error("Missing Discord identity");
        const res = await fetch("/api/roles?access=1&discordId="+encodeURIComponent(id),{
          headers:{authorization:"Bearer "+session.access_token},cache:"no-store",signal:AbortSignal.timeout(22000)
        });
        const data = await res.json();
        if (alive) setStatus(data.suspended ? "suspended" : res.ok && data.allowed ? "allowed" : "error");
      } catch { if (alive) setStatus("error"); }
      finally { busy = false; }
    };
    const focus = () => { if (!document.hidden) void check(); };
    void check();
    const timer = setInterval(check,30000);
    document.addEventListener("visibilitychange",focus);
    return () => {alive=false;clearInterval(timer);document.removeEventListener("visibilitychange",focus);};
  },[session.access_token,retry]);
  if (status==="checking") return <SessionLoader />;
  if (status==="allowed") return <PortalApp session={session} />;
  return <main className="auth-gate"><section className="callback-error">
    <ShieldAlert size={42} />
    <h1>{status==="suspended" ? "Access suspended" : "Unable to verify access"}</h1>
    <p>{status==="suspended" ? "You can return when your suspension ends and the Suspended role is removed." : "We couldn’t check your Discord membership. Please try again."}</p>
    <button className="primary" onClick={()=>{setStatus("checking");setRetry(n=>n+1)}}>Check again</button>
    <button style={{color:"inherit",margin:16}} onClick={()=>supabase.auth.signOut()}>Log out</button>
  </section></main>;
}

function Landing() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const signIn = async () => {
    if (!supabaseConfigured) {
      setError(
        "The Emirates Supabase project has not been connected to this deployment yet.",
      );
      return;
    }
    setBusy(true);
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (authError) {
      setError(authError.message);
      setBusy(false);
    }
  };
  return (
    <main className="auth-gate">
      <section className="auth-card">
        <AuthBrand />
        <div className="auth-divider" aria-hidden="true">
          <span />
          <Plane />
        </div>
        <p className="auth-kicker">WELCOME TO ECREW</p>
        <h1>Your crew portal</h1>
        <p className="auth-description">
          Sign in with Discord to continue to your allocations, records and
          crew operations.
        </p>
        <button className="discord-button" onClick={signIn} disabled={busy}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19.5 5.3A16 16 0 0 0 15.4 4l-.5 1a14 14 0 0 0-5.8 0l-.5-1a16 16 0 0 0-4.1 1.3C1.9 9.2 1.2 13 1.5 16.8A16.5 16.5 0 0 0 6.6 19l1.2-1.7-1.8-.9.4-.3c3.6 1.7 7.6 1.7 11.2 0l.4.3-1.8.9 1.2 1.7a16.5 16.5 0 0 0 5.1-2.2c.4-4.4-.8-8.2-3-11.5ZM8.7 14.6c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Zm6.6 0c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Z" />
          </svg>
          {busy ? "Connecting to Discord…" : "Sign in with Discord"}
        </button>
        {error && <div className="auth-error">{error}</div>}
      </section>
    </main>
  );
}

function AuthBrand() {
  return <img className="auth-brand" src="/emirates.svg" alt="Emirates" />;
}

function SessionLoader() {
  return (
    <main className="auth-gate auth-checking">
      <section className="auth-card" aria-live="polite">
        <AuthBrand />
        <div className="session-track" aria-hidden="true">
          <span className="session-progress" />
          <span className="session-plane"><Plane /></span>
        </div>
        <p className="session-message">Checking your session…</p>
        <div className="session-dots" aria-hidden="true">
          <i /><i /><i />
        </div>
      </section>
    </main>
  );
}

function PortalApp({ session }) {
  const [page, setPage] = useState("Dashboard"),
    [theme, setTheme] = useState(
      () => window.localStorage.getItem("emirates-portal-theme") || "dark",
    ),
    [mobile, setMobile] = useState(false),
    [toast, setToast] = useState(""),
    [flights, setFlights] = useState([]),
    [balance, setBalance] = useState(0),
    [absence, setAbsence] = useState(false),
    [discipline, setDiscipline] = useState([]),
    [roles, setRoles] = useState([]),
    [profileOpen, setProfileOpen] = useState(false),
    [rpName, setRpName] = useState("Jakele7"),
    [rankName, setRankName] = useState("Crew Member"),
    [discordId, setDiscordId] = useState(""),
    [discordRoles, setDiscordRoles] = useState([]),
    [roleLookup, setRoleLookup] = useState("Not checked"),
    [portalRole, setPortalRole] = useState("crew"),
    [accessPermissions, setAccessPermissions] = useState([]),
    [crewMembers, setCrewMembers] = useState([]);
  useEffect(() => {
    window.localStorage.setItem("emirates-portal-theme", theme);
  }, [theme]);
  const notify = (m) => {
    setToast(m);
    setTimeout(() => setToast(""), 2400);
  };
  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) return notify(error.message);
    window.history.replaceState({}, document.title, "/");
  };
  useEffect(() => {
    const load = async () => {
      const [
        { data: profile },
        { data: flightRows },
        { data: recordRows },
        { data: loaRows },
        { data: profileRows },
        { data: portalRoleRows },
      ] = await Promise.all([
        supabase
          .from("crew_profiles")
          .select("*")
          .eq("id", session.user.id)
          .single(),
        supabase
          .from("flights")
          .select("*, flight_allocations(*), flight_claims(*)")
          .in("status", ["scheduled", "boarding"])
          .order("departure_at"),
        supabase
          .from("disciplinary_actions")
          .select("*")
          .eq("user_id", session.user.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("loa_requests")
          .select("id,status")
          .eq("user_id", session.user.id)
          .eq("status", "pending"),
        supabase
          .from("crew_profiles")
          .select("id,rp_name,rank_name,discord_username,portal_role_id")
          .order("rp_name"),
        supabase.from("portal_roles").select("*").order("name"),
      ]);
      if (profile) {
        setRpName(profile.rp_name);
        const memberId =
          session.user.identities?.find((identity) => identity.provider === "discord")?.id ||
          profile.discord_id ||
          session.user.user_metadata?.provider_id ||
          session.user.user_metadata?.sub ||
          "";
        setDiscordId(memberId);
        setDiscordRoles(profile.discord_roles || []);
        setRankName(profile.rank_name || "Crew Member");
        setPortalRole(profile.portal_role || "crew");
        const assignedPortalRole = (portalRoleRows || []).find(
          (role) => role.id === profile.portal_role_id,
        );
        setAccessPermissions(assignedPortalRole?.permissions || []);
        setBalance(profile.total_pay || 0);
        if (memberId) {
          setRoleLookup("Checking");
          const roleData = await fetchDiscordRoles(memberId).catch(() => null);
          setRoleLookup(roleData ? "Verified at sign-in" : "Lookup failed — saved roles shown");
          if (roleData) {
            setDiscordRoles(roleData.roles || []);
            setRankName(roleData.primaryRole || "Crew Member");
          }
        }
      }
      setFlights(
        (flightRows || []).map((flight) => ({
          id: flight.id,
          code: flight.code,
          origin: flight.origin,
          destination: flight.destination,
          date: new Date(flight.departure_at).toLocaleDateString("en-GB"),
          time: new Date(flight.departure_at).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
          }),
          aircraft: flight.aircraft,
          claim: flight.flight_claims?.[0] || null,
          assignments: Object.fromEntries(
            (flight.flight_allocations || []).map((a) => [
              `${a.duty_role}:${a.slot_number - 1}`,
              a.user_id === session.user.id
                ? profile?.rp_name || "You"
                : "Crew member",
            ]),
          ),
        })),
      );
      setDiscipline(
        (recordRows || []).map((item) => ({
          id: item.id,
          type: item.action_type[0].toUpperCase() + item.action_type.slice(1),
          reason: item.reason,
          period: item.starts_on && item.ends_on ? item.starts_on+" – "+item.ends_on : "",
          date: new Date(item.created_at).toLocaleDateString("en-GB"),
          issuer: "Emirates Management",
        })),
      );
      setAbsence(Boolean(loaRows?.length));
      setCrewMembers(profileRows || []);
      const { data: refreshedPortalRoleRows } = await supabase
        .from("portal_roles")
        .select("*")
        .order("name");
      setRoles(
        (refreshedPortalRoleRows || portalRoleRows || []).map((role) => ({
          ...role,
          members: (profileRows || []).filter(
            (member) => member.portal_role_id === role.id,
          ).length,
        })),
      );
    };
    load().catch(() => notify("Could not load your Supabase crew record"));
  }, [session.user.id]);
  const canEdit = ["admin","operations"].includes(portalRole) || accessPermissions.includes("Manage documents");
  const [documents,setDocuments] = useState([]);
  const [docError,setDocError] = useState(false);
  useEffect(() => {
    let current = true;
    if (page === "Documentation" || page === "Dashboard") {
      supabase.from("crew_documents").select("id,title,body,link,updated_at").order("updated_at",{ascending:false}).then(({data,error}) => {
        if (current) { setDocuments(data || []); setDocError(Boolean(error)); }
      });
    }
    return () => { current = false; };
  }, [page,session.user.id,canEdit]);
  const canPublish = ["admin", "operations"].includes(portalRole) || accessPermissions.includes("Create vacancies");
  const [vacancies, setVacancies] = useState([]);
  const [vacancyError, setVacancyError] = useState(false);
  useEffect(() => {
    let current = true;
    if (page === "Dashboard" || page === "Vacancies") {
      supabase.from("crew_vacancies").select("id,title,description,created_at")
        .eq("closed", false).order("created_at", {ascending:false}).then(({data,error}) => {
          if (!current) return;
          setVacancyError(Boolean(error));
          if (data) setVacancies(data);
        });
    }
    return () => { current = false; };
  }, [page, session.user.id, canPublish]);
  const visibleNav = getVisibleNav(portalRole, accessPermissions);
  const managementStart = visibleNav.findIndex(([name]) =>
    managementPages.has(name),
  );
  const administrationStart = visibleNav.findIndex(([name]) => name === "Portal Management" || name === "Debug");
  return (
    <div className="app" data-theme={theme}>
      <aside className={mobile ? "open" : ""}>
        <div className="side-head">
          <Logo />
          <button
            aria-label="Close navigation"
            className="icon-btn close"
            onClick={() => setMobile(false)}
          >
            <X />
          </button>
        </div>
        <nav>
          {visibleNav.map(([n, I], index) => (
            <React.Fragment key={n}>
              {(index === managementStart || index === administrationStart) && (
                <div className="nav-divider" aria-hidden="true" />
              )}
              {index === administrationStart && <span className="nav-category">Administration</span>}
              <button
                className={page === n ? "active" : ""}
                onClick={() => {
                  setPage(n);
                  setMobile(false);
                }}
              >
                <I />
                <span>{n}</span>
              </button>
            </React.Fragment>
          ))}
        </nav>
        <div className="side-bottom">
          <div className="side-status">
            <div className="status-dot" />
            <span>Operations online</span>
          </div>
          <button className="logout-button" onClick={signOut}>
            <LogOut />
            <span>Log out</span>
          </button>
        </div>
      </aside>
      <main>
        <header>
          <button
            aria-label="Open navigation"
            className="icon-btn menu"
            onClick={() => setMobile(true)}
          >
            <Menu />
          </button>
          <div>
            <p>EMIRATES CREW</p>
            <h1>{page}</h1>
          </div>
          <div className="header-actions">
            {page === "Dashboard" && (
              <button
                className="theme-toggle"
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              >
                {theme === "dark" ? <Sun /> : <Moon />}
                <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
              </button>
            )}
            <button
              className="user user-button"
              onClick={() => setProfileOpen(true)}
            >
              <div>
                <strong>{rpName}</strong>
                <span>{rankName} · Profile</span>
              </div>
              <div className="avatar">{rpName.slice(0, 2).toUpperCase()}</div>
            </button>
          </div>
        </header>
        {page === "Dashboard" ? (
          <Dashboard
            documents={documents}
            vacancyCount={vacancyError ? "—" : vacancies.length}
            go={setPage}
            rpName={rpName}
            rankName={rankName}
            flights={flights}
            balance={balance}
            absence={absence}
            discipline={discipline}
          />
        ) : page === "Debug" ? (
          (portalRole === "admin" || accessPermissions.includes(pagePermissions.Debug)) ? <DebugPage session={session} context={{ rpName, rankName, discordId, discordRoles, roleLookup, portalRole, accessPermissions }} /> : <div className="page"><Empty icon={ShieldAlert} title="Access restricted" text="Debug dashboard permission is required." /></div>
        ) : (
          <Page
            docsProps={{documents,setDocuments,canEdit,error:docError}}
            vacancyProps={{canPublish, vacancies, setVacancies, vacancyError}}
            name={page}
            flights={flights}
            setFlights={setFlights}
            balance={balance}
            setBalance={setBalance}
            absence={absence}
            setAbsence={setAbsence}
            discipline={discipline}
            setDiscipline={setDiscipline}
            roles={roles}
            setRoles={setRoles}
            discordId={discordId}
            notify={notify}
            userId={session.user.id}
            rpName={rpName}
            crewMembers={crewMembers}
            portalRole={portalRole}
            accessPermissions={accessPermissions}
          />
        )}
      </main>
      {profileOpen && (
        <ProfileModal
          rpName={rpName}
          setRpName={setRpName}
          rankName={rankName}
          setRankName={setRankName}
          discordId={discordId}
          setDiscordId={setDiscordId}
          roles={discordRoles}
          setRoles={setDiscordRoles}
          setPortalRoles={setRoles}
          crewMembers={crewMembers}
          close={() => setProfileOpen(false)}
          notify={notify}
          userId={session.user.id}
        />
      )}
      {toast && (
        <div className="toast">
          <Check />
          {toast}
        </div>
      )}
    </div>
  );
}
function Logo() {
  return <img className="logo" src="/emirates.svg" alt="Emirates" />;
}
function Chip({ children, tone = "" }) {
  return <span className={"chip " + tone}>{children}</span>;
}
function Dashboard({
  documents,
  vacancyCount,
  go,
  rpName,
  rankName,
  flights,
  balance,
  absence,
  discipline,
}) {
  const completed = balance / 20,
    upcoming = flights;
  return (
    <div className="dashboard">
      <section className="hero">
        <img src="/emirates-a350.jpg" />
        <div className="hero-shade" />
        <div className="hero-copy">
          <Chip>CREW PROFILE</Chip>
          <h2>
            Welcome back,
            <br />
            {rpName}.
          </h2>
          <p>{rankName} · Emirates Virtual</p>
        </div>
        <div className="pay">
          <span>TOTAL PAY</span>
          <strong>R${balance}</strong>
        </div>
      </section>
      <div className="quick-grid">
        <Quick
          n={absence ? 1 : 0}
          label="Pending absence requests"
          action="Request absence"
          onClick={() => go("Absence")}
        />
        <Quick
          n={flights.length}
          label="Open allocations"
          action="Browse flights"
          onClick={() => go("Allocations")}
        />
        <Quick
          n={discipline.length}
          label="Disciplinary actions"
          action="View records"
          onClick={() => go("Records")}
        />
        <Quick
          n={vacancyCount}
          label="Internal vacancies"
          action="View roles"
          onClick={() => go("Vacancies")}
        />
      </div>
      <section className="panel docs">
        <div className="section-title">
          <div>
            <p>CREW RESOURCES</p>
            <h3>Internal documentation</h3>
          </div>
          <button onClick={() => go("Documentation")}>
            View library <ArrowUpRight />
          </button>
        </div>
        <div className="docs-empty">
          {documents.length ? <button style={{color:"inherit",overflowWrap:"anywhere"}} onClick={()=>go("Documentation")}>Latest · {documents[0].title} ↗</button> : "Documents shared with your crew role will appear here."}
        </div>
      </section>
      <aside className="rail">
        <section className="panel next">
          <p className="eyebrow">YOUR NEXT FLIGHT</p>
          <div className="plane-icon">
            <Plane />
          </div>
          {upcoming[0] ? (
            <>
              <h3>{upcoming[0].code}</h3>
              <p>
                {upcoming[0].origin} → {upcoming[0].destination}
              </p>
              <button onClick={() => go("Allocations")}>View allocation</button>
            </>
          ) : (
            <>
              <h3>No allocated flights</h3>
              <p>You haven’t been allocated to any open flights.</p>
              <button onClick={() => go("Allocations")}>
                Browse current flights
              </button>
            </>
          )}
        </section>
        <section className="panel quota">
          <div className="section-title">
            <div>
              <p>MONTHLY QUOTA</p>
              <h3>November progress</h3>
            </div>
            <strong>{completed}/4</strong>
          </div>
          <div className="progress">
            <i style={{ width: `${Math.min((completed / 4) * 100, 100)}%` }} />
          </div>
          <div className="quota-stats">
            <div>
              <strong>{completed}</strong>
              <span>Flights</span>
            </div>
            <div>
              <strong>{Math.max(4 - completed, 0)}</strong>
              <span>Remaining</span>
            </div>
            <div>
              <strong>R${balance}</strong>
              <span>Total pay</span>
            </div>
          </div>
        </section>
        <section className="panel upcoming-card">
          <div className="section-title">
            <div>
              <p>UPCOMING FLIGHTS</p>
              <h3>Scheduled duties</h3>
            </div>
            <strong>{upcoming.length}</strong>
          </div>
          {upcoming.length ? (
            <div className="mini-flight">
              <PlaneTakeoff />
              <div>
                <strong>{upcoming[0].code}</strong>
                <span>
                  {upcoming[0].date} · {upcoming[0].time}
                </span>
              </div>
            </div>
          ) : (
            <div className="mini-empty">No upcoming flights scheduled.</div>
          )}
          <button onClick={() => go("Allocations")}>
            View all flights <ChevronRight />
          </button>
        </section>
      </aside>
    </div>
  );
}
function Quick({ n, label, action, onClick }) {
  return (
    <button className="quick" onClick={onClick}>
      <div>
        <strong>{n}</strong>
        <span>{label}</span>
      </div>
      <div>
        {action}
        <ChevronRight />
      </div>
    </button>
  );
}
const pageInfo = {
  Allocations: [
    "Flight allocations",
    "Browse open sectors and manage your upcoming duties.",
  ],
  Absence: ["Time away", "Submit and track leave or absence requests."],
  "Absence Review": [
    "Absence review",
    "Review pending leave requests and record management decisions.",
  ],
  Records: [
    "Disciplinary record",
    "Review disciplinary actions issued to your account.",
  ],
  Documentation: [
    "Knowledge library",
    "Procedures, guides and crew reference material.",
  ],
  Vacancies: [
    "Internal opportunities",
    "Take the next step in your Emirates crew career.",
  ],
  Operations: [
    "Flight operations",
    "Schedule and manage flights across the network.",
  ],
  Disciplinary: [
    "Disciplinary management",
    "Issue and manage crew disciplinary actions.",
  ],
  "Portal Management": [
    "Portal management",
    "Configure roles, access and portal permissions.",
  ],
};
function Page(p) {
  const [title, sub] = pageInfo[p.name];
  return (
    <div className="page">
      <div className="page-intro">
        <div>
          <p>CREW PORTAL</p>
          <h2>{title}</h2>
          <span>{sub}</span>
        </div>
      </div>
      {p.name === "Allocations" && (
        <Allocations
          flights={p.flights}
          setFlights={p.setFlights}
          notify={p.notify}
          userId={p.userId}
          rpName={p.rpName}
        />
      )}{" "}
      {p.name === "Absence" && (
        <Absence
          active={p.absence}
          setActive={p.setAbsence}
          notify={p.notify}
          userId={p.userId}
        />
      )}{" "}
      {p.name === "Absence Review" && (
        <AbsenceReview notify={p.notify} userId={p.userId} />
      )}{" "}
      {p.name === "Records" && <Records items={p.discipline} />}{" "}
      {p.name === "Documentation" && <Documents {...p.docsProps} notify={p.notify} />}{" "}
      {p.name === "Vacancies" && (
        <Vacancies {...p.vacancyProps} notify={p.notify} />
      )}{" "}
      {p.name === "Operations" && (
        <Operations
          flights={p.flights}
          setFlights={p.setFlights}
          balance={p.balance}
          setBalance={p.setBalance}
          notify={p.notify}
          userId={p.userId}
          crewMembers={p.crewMembers}
          portalRole={p.portalRole}
          accessPermissions={p.accessPermissions}
        />
      )}{" "}
      {p.name === "Disciplinary" && (
        <Disciplinary
          items={p.discipline}
          setItems={p.setDiscipline}
          notify={p.notify}
          userId={p.userId}
          crewMembers={p.crewMembers}
        />
      )}{" "}
      {p.name === "Portal Management" && (
        <PortalManagement
          roles={p.roles}
          setRoles={p.setRoles}
          notify={p.notify}
          userId={p.userId}
          crewMembers={p.crewMembers}
        />
      )}
    </div>
  );
}
function Allocations({ flights, setFlights, notify, userId, rpName }) {
  const [query, setQuery] = useState(""),
    [open, setOpen] = useState(null);
  const shown = flights.filter((f) =>
    (f.code + " " + f.origin + " " + f.destination)
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const take = async (flight, role, slot) => {
    const current = Object.entries(flight.assignments || {}).find(
      ([, name]) => name === rpName,
    );
    const key = `${role}:${slot}`;
    if (current && current[0] !== key)
      return notify(
        `Leave ${current[0].split(":")[0]} before choosing another role`,
      );
    const assignments = { ...(flight.assignments || {}) };
    if (assignments[key] === rpName) {
      const { error } = await supabase
        .from("flight_allocations")
        .delete()
        .eq("flight_id", flight.id)
        .eq("user_id", userId);
      if (error) return notify(error.message);
      delete assignments[key];
      notify(`Left ${role}`);
    } else {
      const dutyGroup = dutyGroups.find((group) =>
        group.roles.some(([name]) => name === role),
      )?.title;
      const { error } = await supabase.from("flight_allocations").insert({
        flight_id: flight.id,
        user_id: userId,
        duty_group: dutyGroup,
        duty_role: role,
        slot_number: slot + 1,
      });
      if (error) return notify(error.message);
      assignments[key] = rpName;
      notify(`Joined ${role}`);
    }
    setFlights(
      flights.map((f) => (f.id === flight.id ? { ...f, assignments } : f)),
    );
  };
  return (
    <>
      <div className="filters">
        <label>
          <Search />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search flight number or destination"
          />
        </label>
        <button onClick={() => setQuery("")}>Clear filters</button>
      </div>
      {shown.length ? (
        <div className="allocation-list">
          {shown.map((f) => (
            <section className="panel allocation" key={f.id}>
              <button
                className="allocation-head"
                onClick={() => setOpen(open === f.id ? null : f.id)}
              >
                <div className="route-icon">
                  <Plane />
                </div>
                <div>
                  <strong>{f.code}</strong>
                  <span>
                    {f.origin} → {f.destination}
                  </span>
                </div>
                <div>
                  <span>Date</span>
                  <strong>{f.date}</strong>
                </div>
                <div>
                  <span>Departure</span>
                  <strong>{f.time}</strong>
                </div>
                <div>
                  <span>Aircraft</span>
                  <strong>{f.aircraft}</strong>
                </div>
                <Chip>
                  {Object.keys(f.assignments || {}).length}/25 STAFFED
                </Chip>
                <ChevronRight className={open === f.id ? "rotated" : ""} />
              </button>
              {open === f.id && (
                <div className="duty-board">
                  {dutyGroups.map((group) => (
                    <div className="duty-group" key={group.title}>
                      <h3>{group.title}</h3>
                      {group.roles.map(([role, count]) => {
                        const filled = Array.from(
                          { length: count },
                          (_, i) => (f.assignments || {})[`${role}:${i}`],
                        ).filter(Boolean).length;
                        return (
                          <div className="duty-role" key={role}>
                            <div className="duty-role-title">
                              <strong>
                                {role} ({filled}/{count})
                              </strong>
                            </div>
                            <div className="slots">
                              {Array.from({ length: count }, (_, i) => {
                                const occupant = (f.assignments || {})[
                                  `${role}:${i}`
                                ];
                                return (
                                  <button
                                    key={i}
                                    className={occupant ? "occupied" : ""}
                                    onClick={() => take(f, role, i)}
                                    disabled={
                                      !!occupant && occupant !== rpName
                                    }
                                  >
                                    {occupant || "Open position"}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      ) : (
        <Empty
          icon={Plane}
          title="No flight allocations"
          text="Flights assigned or opened by Operations will appear here."
        />
      )}
    </>
  );
}
function Absence({ active, setActive, notify, userId }) {
  const [form, setForm] = useState({ starts_on: "", ends_on: "", reason: "" });
  const submit = async (event) => {
    event.preventDefault();
    if (!form.starts_on || !form.ends_on || !form.reason.trim())
      return notify("Complete the LOA dates and reason");
    const { error } = await supabase
      .from("loa_requests")
      .insert({ ...form, reason: form.reason.trim(), user_id: userId });
    if (error) return notify(error.message);
    setActive(true);
    notify("LOA submitted and queued for the Emirates bot");
  };
  const withdraw = async () => {
    const { error } = await supabase
      .from("loa_requests")
      .update({ status: "withdrawn" })
      .eq("user_id", userId)
      .eq("status", "pending");
    if (error) return notify(error.message);
    setActive(false);
    notify("LOA request withdrawn");
  };
  return (
    <div className="split">
      <form className="panel admin-form" onSubmit={submit}>
        <div className="empty-icon">
          <Palmtree />
        </div>
        <h3>{active ? "Absence request pending" : "No active requests"}</h3>
        <p>
          {active
            ? "Your request is awaiting review."
            : "Your absence and leave requests will appear here."}
        </p>
        {!active && (
          <>
            <div className="form-row">
              <Field
                label="Start date"
                type="date"
                value={form.starts_on}
                onChange={(e) =>
                  setForm({ ...form, starts_on: e.target.value })
                }
              />
              <Field
                label="End date"
                type="date"
                value={form.ends_on}
                onChange={(e) => setForm({ ...form, ends_on: e.target.value })}
              />
            </div>
            <label className="field">
              <span>Reason</span>
              <textarea
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="Tell management why you need leave"
              />
            </label>
          </>
        )}
        <button
          className="primary"
          type={active ? "button" : "submit"}
          onClick={active ? withdraw : undefined}
        >
          {active ? (
            <>
              <X /> Withdraw request
            </>
          ) : (
            <>
              <Plus /> Request absence
            </>
          )}
        </button>
      </form>
      <section className="panel allowance">
        <p className="eyebrow">LEAVE ALLOWANCE</p>
        <h3>Not yet available</h3>
        <p>
          Your allowance will show here once it is synced to your crew account.
        </p>
      </section>
    </div>
  );
}

function AbsenceReview({ notify, userId }) {
  const [requests, setRequests] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [reviewNote, setReviewNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [requestError, setRequestError] = useState("");

  const loadRequests = async () => {
    setLoading(true);
    setRequestError("");
    // Fetch every accessible absence record, not just the first PostgREST page.
    const fetchRequests = async () => {
      const rows = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase
          .from("loa_requests")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) return { error };
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return { data: rows };
      }
    };
    const [{ data: requestRows, error }, { data: profiles }] =
      await Promise.all([
        fetchRequests(),
        supabase
          .from("crew_profiles")
          .select("id,rp_name,rank_name,discord_username"),
      ]);
    if (error) {
      setRequestError("Could not load absence requests. Please refresh.");
      setLoading(false);
      return notify(error.message);
    }
    const people = Object.fromEntries(
      (profiles || []).map((profile) => [profile.id, profile]),
    );
    setRequests(
      (requestRows || []).map((request) => ({
        ...request,
        member: people[request.user_id] || null,
      })),
    );
    setLoading(false);
  };

  useEffect(() => {
    loadRequests();
  }, []);

  const pending = requests.filter((request) => request.status === "pending");
  const history = requests.filter((request) => request.status !== "pending");
  const selected = pending.find((request) => request.id === selectedId) || null;
  const stats = getAbsenceStats(requests);
  const statCards = [
    { label: "Currently on LOA", value: stats.activeCrew, detail: "Crew on approved leave today" },
    { label: "Upcoming LOA", value: stats.upcomingCrew, detail: "Crew with future approved leave" },
    { label: "Awaiting review", value: stats.pending, detail: "Pending requests" },
    { label: "Reviewed this month", value: stats.approvedThisMonth + stats.deniedThisMonth, detail: `${stats.approvedThisMonth} approved · ${stats.deniedThisMonth} denied` },
  ];

  useEffect(() => {
    if (!selectedId && pending[0]) setSelectedId(pending[0].id);
  }, [requests, selectedId]);

  const decide = async (status) => {
    if (!selected || saving || loading || requestError) return;
    setSaving(true);
    const note = reviewNote.trim();
    const reviewedAt = new Date().toISOString();
    const { data, error } = await supabase
      .from("loa_requests")
      .update({
        status,
        reviewed_by: userId,
        review_note: note || null,
        reviewed_at: reviewedAt,
      })
      .eq("id", selected.id)
      .eq("status", "pending")
      .select("id,status,review_note,reviewed_at")
      .single();
    setSaving(false);
    if (error) return notify(error.message);
    setRequests((current) =>
      current.map((request) =>
        request.id === data.id ? { ...request, ...data } : request,
      ),
    );
    setSelectedId(null);
    setReviewNote("");
    notify(
      `Absence ${status} — the crew member will be notified by Discord DM`,
    );
  };

  const memberName = (request) =>
    request.member?.rp_name || request.member?.discord_username || "Crew member";
  const formatDate = (date) =>
    new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  return (
    <>
      <section className="panel review-toolbar">
        <div>
          <ClipboardCheck />
          <div>
            <strong>{loading ? "Loading requests…" : requestError ? "Requests unavailable" : `${pending.length} awaiting review`}</strong>
            <span>Approve or deny submitted absence requests.</span>
          </div>
        </div>
        <button className="secondary" onClick={loadRequests} disabled={loading}>
          <RefreshCw className={loading ? "spinning" : ""} /> Refresh requests
        </button>
      </section>

      <div className="absence-review-grid">
        <div className="review-overview">
        <section className="panel review-queue">
          <div className="section-title">
            <div>
              <p>PENDING</p>
              <h3>Review queue</h3>
            </div>
            <Chip>{loading || requestError ? "—" : pending.length}</Chip>
          </div>
          {loading ? (
            <div className="review-empty">Loading requests…</div>
          ) : requestError ? (
            <div className="review-empty">{requestError}</div>
          ) : pending.length ? (
            <div className="review-cards">
              {pending.map((request) => (
                <button
                  key={request.id}
                  className={`review-card ${selectedId === request.id ? "selected" : ""}`}
                  onClick={() => {
                    setSelectedId(request.id);
                    setReviewNote("");
                  }}
                >
                  <div className="review-avatar">
                    {memberName(request).slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <strong>{memberName(request)}</strong>
                    <span>
                      {formatDate(request.starts_on)} – {formatDate(request.ends_on)}
                    </span>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <div className="review-empty">
              <CheckCircle2 />
              <strong>Queue clear</strong>
              <span>There are no absence requests waiting for review.</span>
            </div>
          )}
        </section>

        <section className="panel review-statistics">
          <div className="section-title">
            <div><p>WORKFORCE</p><h3>Absence overview</h3></div>
            <CalendarDays aria-hidden="true" />
          </div>
          <div className="absence-stat-grid" aria-live="polite">
            {statCards.map(({ label, value, detail }) => (
              <div className="absence-stat" key={label}>
                <span>{label}</span>
                <strong>{loading || requestError ? "—" : value}</strong>
                <small>{requestError ? "Unavailable" : loading ? "Loading…" : detail}</small>
              </div>
            ))}
          </div>
        </section>
        </div>

        <section className="panel review-detail">
          {selected ? (
            <>
              <div className="section-title">
                <div>
                  <p>REQUEST DETAILS</p>
                  <h3>{memberName(selected)}</h3>
                </div>
                <Chip>AWAITING REVIEW</Chip>
              </div>
              <div className="review-date-grid">
                <div>
                  <span>Starts</span>
                  <strong>{formatDate(selected.starts_on)}</strong>
                </div>
                <div>
                  <span>Ends</span>
                  <strong>{formatDate(selected.ends_on)}</strong>
                </div>
                <div>
                  <span>Submitted</span>
                  <strong>{new Date(selected.created_at).toLocaleDateString("en-GB")}</strong>
                </div>
              </div>
              <div className="review-reason">
                <span>Reason supplied</span>
                <p>{selected.reason}</p>
              </div>
              <label className="field">
                <span>Review note (optional)</span>
                <textarea
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.target.value)}
                  placeholder="Add context for the crew member and management record"
                />
              </label>
              <div className="review-actions">
                <button
                  className="decision deny"
                  onClick={() => decide("denied")}
                  disabled={saving || loading || Boolean(requestError)}
                >
                  <XCircle /> Deny request
                </button>
                <button
                  className="decision approve"
                  onClick={() => decide("approved")}
                  disabled={saving || loading || Boolean(requestError)}
                >
                  <CheckCircle2 /> Approve request
                </button>
              </div>
            </>
          ) : (
            <div className="review-empty review-empty-detail">
              <Clock3 />
              <strong>Select a request</strong>
              <span>Choose a pending request to view its full details.</span>
            </div>
          )}
        </section>
      </div>

      <section className="panel review-history">
        <div className="section-title">
          <div>
            <p>RECENT ACTIVITY</p>
            <h3>Review history</h3>
          </div>
        </div>
        {requestError ? (
          <div className="review-empty compact">{requestError}</div>
        ) : loading ? (
          <div className="review-empty compact">Loading history…</div>
        ) : history.length ? (
          <div className="history-list">
            {history.slice(0, 12).map((request) => (
              <div className="history-row" key={request.id}>
                <div>
                  <strong>{memberName(request)}</strong>
                  <span>
                    {formatDate(request.starts_on)} – {formatDate(request.ends_on)}
                  </span>
                </div>
                <span className={`review-status ${request.status}`}>
                  {request.status}
                </span>
                <span>{request.review_note || "No review note"}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="review-empty compact">No reviewed requests yet.</div>
        )}
      </section>
    </>
  );
}
function Records({ items }) {
  return (
    <>
      <section className="disciplinary-head panel">
        <div>
          <p className="eyebrow">YOUR RECORD</p>
          <h3>Disciplinary history</h3>
          <span>
            Only disciplinary actions issued to your crew account are shown
            here.
          </span>
        </div>
        <Chip tone={items.length ? "" : "green"}>
          {items.length ? `${items.length} ACTIVE` : "CLEAR RECORD"}
        </Chip>
      </section>
      {items.length ? (
        <div className="cases">
          {items.map((x) => (
            <CaseCard key={x.id} item={x} />
          ))}
        </div>
      ) : (
        <Empty
          icon={ShieldCheck}
          title="No disciplinary actions"
          text="You currently have no warnings, suspensions or other disciplinary actions on your record."
          extra="record-empty"
        />
      )}
    </>
  );
}
function Documents({ notify, canEdit, documents, setDocuments, error }) {
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState(null);
  const shown = documents.filter(d => (d.title + " " + d.body).toLowerCase().includes(query.trim().toLowerCase()));
  const current = documents.find(d => d.id === openId);
  async function save(event) {
    event.preventDefault();
    if (!canEdit || busy) return;
    const row = {title: draft.title.trim(), body: draft.body.trim(), link: draft.link.trim()};
    if (!row.title || !(row.body || row.link)) return notify("Enter a title and either text or a link.");
    if (row.link && (!URL.canParse(row.link) || !row.link.startsWith("https://"))) return notify("Use an HTTPS link.");
    setBusy(true);
    const table = supabase.from("crew_documents");
    const request = draft.id
      ? table.update({...row, updated_at:new Date().toISOString()}).eq("id",draft.id).eq("updated_at",draft.updated_at)
      : table.insert(row);
    const {data,error} = await request.select().maybeSingle();
    setBusy(false);
    if (error || !data) return notify("Could not save. Check your access or reload to see newer edits.");
    setDocuments(items => [data,...items.filter(item => item.id !== data.id)]);
    setDraft(null);
    setQuery("");
    setOpenId(data.id);
    notify("Document saved");
  }
  if (error) return <Empty icon={FileText} title="Library unavailable" text="Reload to try again." />;
  if (canEdit && draft) return <form className="panel admin-form" onSubmit={save}>
    <h3>{draft.id ? "Edit document" : "Add document"}</h3>
    <label className="field"><span>Title</span><input required maxLength={150} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
    <label className="field"><span>Document text</span><textarea style={{minHeight:220}} maxLength={50000} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
    <label className="field"><span>Document link (optional)</span><input type="url" placeholder="https://" value={draft.link} onChange={e=>setDraft({...draft,link:e.target.value})}/></label>
    <p>Visible to crew with documentation access.</p>
    <button className="primary" disabled={busy}><Save /> {busy ? "Saving…" : "Save document"}</button>
    <button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button>
  </form>;
  if (current) return <article className="panel admin-form" style={{overflowWrap:"anywhere"}}>
    <div className="section-title"><button onClick={()=>setOpenId(null)}>← Library</button>
      {canEdit && <button className="primary" onClick={()=>setDraft(current)}>Edit document</button>}</div>
    <h3>{current.title}</h3>
    <p style={{whiteSpace:"pre-wrap"}}>{current.body}</p>
    {current.link?.startsWith("https://") && <a style={{color:"inherit"}} href={current.link} target="_blank" rel="noopener noreferrer">Open linked document ↗</a>}
  </article>;
  return <>
    <div className="filters">
      <label><Search /><input aria-label="Search documents" placeholder="Search guides, policies and documents" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      {canEdit && <button onClick={()=>setDraft({title:"",body:"",link:""})}><Plus /> Add document</button>}
    </div>
    {!shown.length && <Empty icon={FileText} title={query ? "No matching documents" : "No documents yet"} text={query ? "Try another search." : "Published crew resources will appear here."}/>}
    <div className="cards">{shown.map(d=><button className="resource panel" key={d.id} onClick={()=>setOpenId(d.id)}>
      <div className="doc-icon"><FileText /></div><Chip>CREW DOCUMENT</Chip>
      <h3 style={{overflowWrap:"anywhere"}}>{d.title}</h3><p>Updated {new Date(d.updated_at).toLocaleDateString("en-GB")}</p>
      <span>Open document <ArrowUpRight /></span>
    </button>)}</div>
  </>;
}
function Operations({
  flights,
  setFlights,
  balance,
  setBalance,
  notify,
  userId,
  crewMembers,
  portalRole,
  accessPermissions,
}) {
  const canSchedule =
    portalRole === "admin" || accessPermissions.includes("Schedule flights");
  const canClaim =
    canSchedule || accessPermissions.includes("Claim flights");
  const [form, setForm] = useState({
    code: "",
    origin: "Dubai",
    destination: "",
    date: "",
    time: "",
    aircraft: "A350-900",
  });
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    if (!form.code || !form.destination || !form.date || !form.time)
      return notify("Complete all required flight details");
    const departureAt = new Date(`${form.date}T${form.time}`).toISOString();
    const { data, error } = await supabase
      .from("flights")
      .insert({
        code: form.code.trim(),
        origin: form.origin.trim(),
        destination: form.destination.trim(),
        departure_at: departureAt,
        aircraft: form.aircraft,
        created_by: userId,
      })
      .select("id,code,origin,destination,departure_at,aircraft")
      .single();
    if (error) return notify(error.message);
    setFlights([
      ...flights,
      {
        id: data.id,
        code: data.code,
        origin: data.origin,
        destination: data.destination,
        date: new Date(data.departure_at).toLocaleDateString("en-GB"),
        time: new Date(data.departure_at).toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        aircraft: data.aircraft,
        claim: null,
        assignments: {},
      },
    ]);
    setForm({ ...form, code: "", destination: "", date: "", time: "" });
    notify("Flight scheduled successfully");
  };
  const toggleClaim = async (flight) => {
    if (!canClaim) return notify("Your role cannot claim flights");
    if (flight.claim) {
      if (flight.claim.claimed_by !== userId && !canSchedule)
        return notify(
          "This flight has already been claimed by another dispatcher",
        );
      const { error } = await supabase
        .from("flight_claims")
        .delete()
        .eq("flight_id", flight.id);
      if (error) return notify(error.message);
      setFlights(
        flights.map((item) =>
          item.id === flight.id ? { ...item, claim: null } : item,
        ),
      );
      return notify("Flight claim released");
    }
    const claim = {
      flight_id: flight.id,
      claimed_by: userId,
      claimed_at: new Date().toISOString(),
    };
    const { data, error } = await supabase
      .from("flight_claims")
      .insert(claim)
      .select("flight_id,claimed_by,claimed_at")
      .single();
    if (error)
      return notify(
        error.code === "23505"
          ? "This flight has already been claimed"
          : error.message,
      );
    setFlights(
      flights.map((item) =>
        item.id === flight.id ? { ...item, claim: data } : item,
      ),
    );
    notify("Flight claimed successfully");
  };
  const claimedBy = (flight) => {
    if (!flight.claim) return "Unclaimed";
    if (flight.claim.claimed_by === userId) return "Claimed by you";
    const member = crewMembers.find(
      (person) => person.id === flight.claim.claimed_by,
    );
    return `Claimed by ${member?.rp_name || member?.discord_username || "another dispatcher"}`;
  };
  const [cancelling, setCancelling] = useState(null);
  const cancelFlight = async (f) => {
    if (cancelling !== null || !canSchedule || !window.confirm("Cancel " + f.code + " on " + f.date + " at " + f.time + "? This removes the Discord event and issues no pay.")) return;
    setCancelling(f.id);
    const {error} = await supabase.from("flights").update({status:"cancelled"})
      .eq("id", f.id).in("status",["scheduled","boarding"]).select("id").single();
    setCancelling(null);
    if (error) return notify("Could not cancel the flight. Refresh and check your scheduling access.");
    setFlights(current => current.filter(item => item.id !== f.id));
    notify("Flight cancelled. Discord event removal queued.");
  };
  const [review,setReview] = useState(null);
  const [marks,setMarks] = useState({});
  const [saving,setSaving] = useState(false);
  const [logs,setLogs] = useState([]);
  const [logError,setLogError] = useState(false);
  useEffect(()=>{
    if (!canSchedule) return;
    let live=true;
    supabase.from("attendance_logs").select("*").order("recorded_at",{ascending:false}).then(({data,error})=>{
      if (live) {setLogs(data || []);setLogError(Boolean(error));}
    });
    return ()=>{live=false};
  },[canSchedule,flights]);
  const end = async flight => {
    setSaving(true);
    const {data,error}=await supabase.rpc("flight_attendance",{fid:flight.id});
    setSaving(false);
    if(error) return notify(error.message);
    setMarks({});
    setReview({flight,roster:data});
  };
  const finish = async () => {
    if(saving || !review) return;
    setSaving(true);
    const {data,error}=await supabase.rpc("flight_attendance",{fid:review.flight.id,marks});
    setSaving(false);
    if(error) return notify(error.message);
    if(data.some(row=>row.user_id===userId && row.present)) setBalance(old=>old+20);
    setFlights(current=>current.filter(row=>row.id!==review.flight.id));
    setReview(null);
    notify("Flight ended · Attendance saved for "+data.length+" crew");
  };
  const present=Object.values(marks).filter(Boolean).length;
  return (
    <div className={`admin-grid operations-grid ${canSchedule ? "" : "claims-only"}`}>
      {canSchedule && (
        <form className="panel admin-form" onSubmit={submit}>
        <div className="section-title">
          <div>
            <p>NEW OPERATION</p>
            <h3>Schedule a flight</h3>
          </div>
          <PlaneTakeoff />
        </div>
        <Field
          label="Flight number"
          name="code"
          value={form.code}
          onChange={change}
          placeholder="EK 264"
        />
        <div className="form-row">
          <Field
            label="Origin"
            name="origin"
            value={form.origin}
            onChange={change}
          />
          <Field
            label="Destination"
            name="destination"
            value={form.destination}
            onChange={change}
            placeholder="London Heathrow"
          />
        </div>
        <div className="form-row">
          <Field
            label="Date"
            name="date"
            type="date"
            value={form.date}
            onChange={change}
          />
          <Field
            label="Departure"
            name="time"
            type="time"
            value={form.time}
            onChange={change}
          />
        </div>
        <label className="field">
          <span>Aircraft</span>
          <select name="aircraft" value={form.aircraft} onChange={change}>
            <option>A350-900</option>
            <option>A380-800</option>
            <option>B777-300ER</option>
          </select>
        </label>
        <button className="primary" type="submit">
          <Plus /> Schedule flight
        </button>
        </form>
      )}
      <AdminList
        title="Scheduled flights"
        count={flights.length}
        empty="No flights have been scheduled."
      >
        {flights.map((f) => (
          <div className="manage-row" key={f.id}>
            <div>
              <strong>{f.code}</strong>
              <span>
                {f.origin} → {f.destination} ·{" "}
                {Object.keys(f.assignments || {}).length} allocated
                {" · "}{claimedBy(f)}
              </span>
            </div>
            <div className="flight-actions">
              <button
                className="secondary"
                onClick={() => toggleClaim(f)}
                disabled={Boolean(
                  f.claim && f.claim.claimed_by !== userId && !canSchedule,
                )}
              >
                <ClipboardCheck />
                {f.claim?.claimed_by === userId ? "Release claim" : "Claim flight"}
              </button>
              {canSchedule && (
                <button className="secondary" disabled={cancelling !== null} onClick={() => cancelFlight(f)}>{cancelling === f.id ? "Cancelling…" : "Cancel flight"}</button>
              )}
              {canSchedule && (
                <button className="end-flight" disabled={saving || cancelling !== null} onClick={() => end(f)}>
                  <PlaneTakeoff /> End flight
                </button>
              )}
            </div>
          </div>
        ))}
      </AdminList>
      {canSchedule && <section className="panel admin-list" style={{gridColumn:"1 / -1"}}>
        <div className="section-title"><h3>Attendance logs</h3><Chip>{logs.length} flights</Chip></div>
        {logError ? <p>Could not load attendance logs.</p> : !logs.length && <p>No completed flights recorded yet.</p>}
        {logs.map(log=><details key={log.flight_id} style={{padding:"16px 0",borderBottom:"1px solid var(--line)"}}>
          <summary style={{cursor:"pointer"}}>{log.code} · {new Date(log.departure_at).toLocaleString("en-GB")} · {log.roster.filter(row=>row.present).length}/{log.roster.length} present</summary>
          {log.roster.map(row=><div className="manage-row" key={row.id}><div><strong>{row.name} {row.username && "@"+row.username}</strong><span>{row.role}</span></div><strong>{row.present?"Present · R$20":"Absent · R$0"}</strong></div>)}
          {!log.roster.length && <p>No crew allocated.</p>}
        </details>)}
      </section>}
      {canSchedule && review && <div className="modal-backdrop">
        <section role="dialog" aria-modal="true" aria-label="Flight attendance" className="panel profile-modal" style={{maxHeight:"90dvh",overflowY:"auto"}}>
          <div className="modal-head"><div><p className="eyebrow">END FLIGHT · {review.flight.code}</p><h2>Attendance log</h2></div>
            <button aria-label="Close attendance" style={{color:"inherit"}} disabled={saving} onClick={()=>setReview(null)}><X /></button>
          </div>
          <p>{review.flight.origin} → {review.flight.destination} · {review.flight.date} · {review.flight.time}</p>
          <p>{review.roster.length?"Mark every allocated crew member. Only those present earn R$20.":"No crew allocated. Ending this flight will issue no pay."}</p>
          {review.roster.map(row=><div className="manage-row" key={row.id} style={{gap:12,flexWrap:"wrap"}}>
            <div style={{overflowWrap:"anywhere"}}><strong>{row.name}</strong><span>{row.role} · {row.username ? "@"+row.username : row.user_id.slice(0,8)}</span></div>
            <label className="field"><select aria-label={"Attendance for "+row.name+" "+row.role} disabled={saving} value={marks[row.id]===undefined?"":String(marks[row.id])} onChange={e=>setMarks({...marks,[row.id]:e.target.value==="true"})}>
              <option value="" disabled>Choose status</option><option value="true">Present</option><option value="false">Absent</option>
            </select></label>
          </div>)}
          <p style={{margin:"18px 0"}}>{present} present · {Object.keys(marks).length-present} absent · R${present*20} total</p>
          <button className="primary" style={{width:"100%"}} disabled={saving || Object.keys(marks).length!==review.roster.length} onClick={finish}>{saving?"Saving…":"Save attendance and end flight"}</button>
        </section>
      </div>}
    </div>
  );
}
function Disciplinary({ items, setItems, notify, userId, crewMembers }) {
  const [type, setType] = useState("Warning"),
    [reason, setReason] = useState(""),
    [start,setStart] = useState(""),
    [end,setEnd] = useState(""),
    [selectedUserId, setSelectedUserId] = useState(userId);
  const issue = async (e) => {
    e.preventDefault();
    if (type==="Suspension" && (!start || !end || end<start)) return notify("Enter both dates with the end on or after the start.");
    if (!reason.trim()) return notify("Add a reason before issuing");
    if (!selectedUserId) return notify("Choose a crew member");
    const selectedMember = crewMembers.find(
      (member) => member.id === selectedUserId,
    );
    const record = {
      id: Date.now(),
      period: type==="Suspension" ? start+" – "+end : "",
      type,
      reason,
      date: new Date().toLocaleDateString("en-GB"),
      issuer: "Emirates Management",
    };
    try {
      const { data, error } = await supabase
        .from("disciplinary_actions")
        .insert({
          user_id: selectedUserId,
          issued_by: userId,
          action_type: type.toLowerCase(),
          ...(type==="Suspension" ? {starts_on:start,ends_on:end} : {}),
          reason: reason.trim(),
        })
        .select("id,created_at")
        .single();
      if (error) throw error;
      setItems([
        ...items,
        {
          ...record,
          id: data.id,
          date: new Date(data.created_at).toLocaleDateString("en-GB"),
        },
      ]);
      setReason("");
      setStart(""); setEnd("");
      notify(
        `${type} issued to ${selectedMember?.rp_name || "crew member"} and queued for Discord`,
      );
    } catch (error) {
      notify(error.message || "Could not reach the Emirates bot");
    }
  };
  return (
    <div className="admin-grid">
      <form className="panel admin-form" onSubmit={issue}>
        <div className="section-title">
          <div>
            <p>NEW ACTION</p>
            <h3>Issue disciplinary</h3>
          </div>
          <ShieldAlert />
        </div>
        <label className="field">
          <span>Crew member</span>
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
          >
            {crewMembers.map((member) => (
              <option key={member.id} value={member.id}>
                {member.rp_name} — {member.rank_name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Action</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option>Warning</option>
            <option>Infraction</option>
            <option>Termination</option>
            <option>Suspension</option>
          </select>
        </label>
        {type==="Suspension" && <>
          <div className="form-row">
            <label className="field"><span>Start date *</span><input required type="date" value={start} onChange={e=>setStart(e.target.value)} /></label>
            <label className="field"><span>End date *</span><input required type="date" min={start} value={end} onChange={e=>setEnd(e.target.value)} /></label>
          </div>
          <small>Both dates are required. Access is blocked through the end date, UK time.</small>
        </>}
        <label className="field">
          <span>Reason</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Describe the reason and relevant details"
          />
        </label>
        <button className="primary" type="submit">
          <ShieldAlert /> Issue action
        </button>
      </form>
      <AdminList
        title="Disciplinary actions"
        count={items.length}
        empty="No disciplinary actions issued."
      >
        {items.map((x) => (
          <ManageRow
            key={x.id}
            title={x.type}
            sub={`${x.reason} · ${x.period || x.date}`}
            onDelete={() => {
              void (async () => {
                const { error } = await supabase
                  .from("disciplinary_actions")
                  .delete()
                  .eq("id", x.id);
                if (error) return notify(error.message);
                setItems(items.filter((i) => i.id !== x.id));
                notify("Disciplinary action removed and user notified");
              })();
            }}
          />
        ))}
      </AdminList>
    </div>
  );
}
function DebugPage({ session, context }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState("current");
  useEffect(() => {
    let active = true;
    setSnapshot(null);
    setError("");
    async function check() {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth?.user?.id !== session.user.id) throw Error("Your session could not be verified. Please sign in again.");
      const { data: profile, error: profileError } = await supabase.from("crew_profiles")
        .select("id,rp_name,rank_name,discord_id,discord_username,discord_roles,portal_role,portal_role_id")
        .eq("id", auth.user.id).single();
      if (profileError || !profile) throw Error("Your crew profile could not be loaded.");
      const { data: access, error: accessError } = await supabase.rpc("crew_access");
      if (accessError || access !== "allowed") throw Error("Crew access could not be verified.");
      const { data: catalog, error: catalogError } = await supabase.from("portal_roles").select("id,name,permissions").order("name");
      const role = catalog?.find(item => String(item.id) === String(profile.portal_role_id));
      if (profile.portal_role !== "admin" && (catalogError || !role?.permissions?.includes(pagePermissions.Debug))) throw Error("Debug dashboard permission is required.");
      if (!active) return;
      setSnapshot({
        profile, catalog: catalog || [], catalogError: Boolean(catalogError),
        provider: auth.user.app_metadata?.provider || auth.user.identities?.[0]?.provider || "Unknown",
        checked: new Date(),
      });
    }
    check().catch(e => { if (active) setError(e.message || "Diagnostics could not be loaded."); });
    return () => { active = false; };
  }, [session.user.id, revision, context.portalRole, context.accessPermissions]);

  const db = snapshot?.profile;
  const dbRoles = Array.isArray(db?.discord_roles) ? db.discord_roles : [];
  const cachedRoles = Array.isArray(context.discordRoles) ? context.discordRoles : [];
  const sameRoles = JSON.stringify([...new Set(dbRoles)].sort()) === JSON.stringify([...new Set(cachedRoles)].sort());
  const assigned = snapshot?.catalog.find(role => String(role.id) === String(db?.portal_role_id));
  const selected = snapshot?.catalog.find(role => "catalog:" + role.id === preview);
  const builtIns = ["admin", "operations", "discipline", "crew"];
  const simulatedRole = preview === "current" ? context.portalRole : builtIns.includes(preview) ? preview : "crew";
  const simulatedPermissions = preview === "current" ? context.accessPermissions : selected?.permissions || [];
  const availablePages = getVisibleNav(simulatedRole, simulatedPermissions).map(([name]) => name);
  const effectivePermissions = Array.isArray(simulatedPermissions) ? simulatedPermissions : [];
  const identityId = session.user.identities?.find(identity => identity.provider === "discord")?.id;
  const display = value => value === null || value === undefined || value === "" ? "Not set" : String(value);
  const details = rows => <dl className="debug-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{display(value)}</dd></div>)}</dl>;
  const badges = values => <div className="debug-badges">{values.length ? values.map(value => <span key={value} className="debug-badge">{value}</span>) : <span className="debug-muted">None</span>}</div>;
  const heading = (Icon, title) => <h3 className="debug-heading"><Icon size={18} />{title}</h3>;

  return <div className="page debug-page">
    <div className="page-intro debug-intro">
      <div><p>ADMINISTRATION</p><h2>Debug dashboard</h2><span>Account, role synchronisation and portal diagnostics.</span></div>
      <button className="primary" disabled={!snapshot && !error} onClick={() => setRevision(r => r + 1)}><RefreshCw size={15} /> Refresh diagnostics</button>
    </div>
    {error ? <section className="panel debug-panel" role="alert">{heading(ShieldAlert, "Diagnostics unavailable")}<p className="debug-muted">{error}</p></section>
      : !snapshot ? <section className="panel debug-panel" role="status">Checking session and database…</section>
      : <>
        <div className="debug-grid">
          <section className="panel debug-panel">
            {heading(UserCircle, "Authentication")}
            {details([["Session", "Verified"], ["Provider", snapshot.provider], ["User ID", session.user.id], ["Linked Discord ID", identityId], ["Crew access", "Allowed"]])}
          </section>
          <section className="panel debug-panel">
            {heading(ShieldCheck, "Current portal context")}
            {details([["Display name", context.rpName], ["Rank", context.rankName], ["Portal access", context.portalRole], ["Discord ID", context.discordId], ["Role lookup", context.roleLookup]])}
            <p className="debug-muted">Discord roles ({cachedRoles.length})</p>{badges(cachedRoles)}
          </section>
        </div>
        <section className="panel debug-panel">
          {heading(Database, "Database state")}
          <div className="debug-grid">
            {details([["Profile ID", db.id], ["RP name", db.rp_name], ["Discord username", db.discord_username], ["Discord ID", db.discord_id]])}
            {details([["Rank", db.rank_name], ["Portal access", db.portal_role], ["Assigned role", assigned?.name || (db.portal_role_id ? "Role #" + db.portal_role_id : null)], ["Role catalogue", snapshot.catalogError ? "Unavailable" : snapshot.catalog.length + " roles"]])}
          </div>
          <p className="debug-muted">Stored Discord roles ({dbRoles.length})</p>{badges(dbRoles)}
          <div className="debug-status" role="status">
            <Chip tone={sameRoles ? "green" : ""}>{sameRoles ? "Roles match" : "Role mismatch"}</Chip>
            <Chip tone={String(identityId) === String(db.discord_id) && identityId ? "green" : ""}>{identityId && String(identityId) === String(db.discord_id) ? "Discord ID matches" : "Check linked Discord ID"}</Chip>
            <Chip tone={db.portal_role === context.portalRole ? "green" : ""}>{db.portal_role === context.portalRole ? "Access matches" : "Access mismatch"}</Chip>
          </div>
          <p className="debug-muted">Last checked: {snapshot.checked.toLocaleString("en-GB")} · Read-only snapshot</p>
        </section>
        <section className="panel debug-panel">
          {heading(SlidersHorizontal, "Role view simulator")}
          <p className="debug-muted">Preview sidebar visibility and permissions without impersonating another user or changing your access.</p>
          <label className="field"><span>Role to preview</span><select value={preview} onChange={event => setPreview(event.target.value)}>
            <option value="current">Your current access</option>
            <optgroup label="Built-in access levels">{builtIns.map(role => <option key={role} value={role}>{role === "admin" ? "Administrator" : role === "operations" ? "Operations" : role === "discipline" ? "Discipline" : "Crew"}</option>)}</optgroup>
            <optgroup label="Configured portal roles (crew baseline)">{snapshot.catalog.map(role => <option key={role.id} value={"catalog:" + role.id}>{role.name}</option>)}</optgroup>
          </select></label>
          <div className="debug-grid">
            <div><h4>Visible pages ({availablePages.length})</h4>{badges(availablePages)}</div>
            <div><h4>Configured permissions</h4>{simulatedRole === "admin" ? <p>Administrator — all portal permissions</p> : badges(effectivePermissions)}</div>
          </div>
          <p className="debug-muted">Configured roles are previewed with the crew access level; built-in access levels may grant additional pages. Database policies still determine actual access.</p>
        </section>
      </>}
  </div>;
}

function PortalManagement(props) {
  return <RoleCatalog {...props} permissions={portalPermissions} />;
}
function AdminList({ title, count, empty, children }) {
  return (
    <section className="panel admin-list">
      <div className="section-title">
        <div>
          <p>MANAGEMENT</p>
          <h3>{title}</h3>
        </div>
        <Chip>{count} ITEMS</Chip>
      </div>
      {count ? children : <div className="mini-empty large">{empty}</div>}
    </section>
  );
}
function ManageRow({ title, sub, onDelete }) {
  return (
    <div className="manage-row">
      <div>
        <strong>{title}</strong>
        <span>{sub}</span>
      </div>
      <button aria-label={`Delete ${title}`} onClick={onDelete}>
        <Trash2 />
      </button>
    </div>
  );
}
function CaseCard({ item }) {
  return (
    <section className="panel case">
      <ShieldAlert />
      <div>
        <Chip>{item.type}</Chip>
        <h3>{item.reason}</h3>{item.period && <p>{item.period}</p>}
        <p>
          Issued {item.date} by {item.issuer}
        </p>
      </div>
    </section>
  );
}
function ProfileModal({
  rpName,
  setRpName,
  rankName,
  setRankName,
  discordId,
  setDiscordId,
  roles,
  setRoles,
  setPortalRoles,
  crewMembers,
  close,
  notify,
  userId,
}) {
  const [draft, setDraft] = useState(rpName),
    [memberId, setMemberId] = useState(discordId),
    [loading, setLoading] = useState(false);
  const refresh = async () => {
    if (!memberId.trim()) return notify("Enter a Discord member ID first");
    setLoading(true);
    try {
      const data = await fetchDiscordRoles(memberId.trim());
      setRoles(data.roles || []);
      setRankName(data.primaryRole || "Crew Member");
      setDiscordId(memberId.trim());
      const { data: syncedPortalRoles } = await supabase
        .from("portal_roles")
        .select("*")
        .order("name");
      if (syncedPortalRoles)
        setPortalRoles(
          syncedPortalRoles.map((role) => ({
            ...role,
            members: crewMembers.filter(
              (member) => member.portal_role_id === role.id,
            ).length,
          })),
        );
      notify("Discord roles refreshed and synced to Portal Management");
    } catch (error) {
      notify(error.message || "Could not reach the Emirates bot");
    } finally {
      setLoading(false);
    }
  };
  const save = async () => {
    if (!draft.trim()) return notify("RP name cannot be empty");
    const { error } = await supabase
      .from("crew_profiles")
      .update({ rp_name: draft.trim() })
      .eq("id", userId);
    if (error) return notify(error.message);
    setRpName(draft.trim());
    notify("Profile saved to Supabase");
    close();
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section className="profile-modal panel">
        <div className="modal-head">
          <div>
            <p className="eyebrow">CREW PROFILE</p>
            <h2>Profile settings</h2>
          </div>
          <button aria-label="Close profile" onClick={close}>
            <X />
          </button>
        </div>
        <div className="profile-identity">
          <div className="avatar large">
            {draft.slice(0, 2).toUpperCase() || "RP"}
          </div>
          <div>
            <strong>{draft || "Crew member"}</strong>
            <span>{rankName}</span>
          </div>
        </div>
        <Field
          label="RP name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Enter your roleplay name"
        />
        <Field
          label="Discord member ID"
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
          placeholder="e.g. 123456789012345678"
        />
        <div className="role-sync">
          <div>
            <strong>Discord roles</strong>
            <span>
              {roles.length ? roles.join(" · ") : "No roles synced yet"}
            </span>
          </div>
          <button onClick={refresh} disabled={loading}>
            <RefreshCw className={loading ? "spinning" : ""} />
            {loading ? "Refreshing…" : "Refresh roles"}
          </button>
        </div>
        <div className="modal-actions">
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={save}>
            <Save /> Save profile
          </button>
        </div>
      </section>
    </div>
  );
}
function Field({ label, ...props }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
    </label>
  );
}
function Empty({ icon: Icon, title, text, extra = "" }) {
  return (
    <section className={"panel empty " + extra}>
      <div className="empty-icon">
        <Icon />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
    </section>
  );
}
createRoot(document.getElementById("root")).render(<App />);

function Vacancies({canPublish, vacancies, setVacancies, vacancyError, notify}) {
  const [busy, setBusy] = useState(false);
  async function publish(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const title = values.get("title").trim(), description = values.get("description").trim();
    if (!title || !description) return notify("Enter a title and description.");
    setBusy(true);
    const {data,error} = await supabase.from("crew_vacancies").insert({title,description}).select().single();
    setBusy(false);
    if (error) return notify("Could not publish the vacancy. Check your permissions.");
    setVacancies(rows => [data,...rows.filter(row => row.id !== data.id)]);
    form.reset();
    notify("Vacancy published");
  }
  async function close(row) {
    if (busy || !window.confirm("Close this vacancy? " + row.title)) return;
    setBusy(true);
    const {error} = await supabase.from("crew_vacancies").update({closed:true}).eq("id",row.id).select("id").single();
    setBusy(false);
    if (error) return notify("Could not close this vacancy.");
    setVacancies(rows => rows.filter(item => item.id !== row.id));
    notify("Vacancy closed");
  }
  if (vacancyError) return <Empty icon={Binoculars} title="Vacancies unavailable" text="The portal could not load internal vacancies." />;
  return <div className={canPublish ? "split" : ""}>
    {canPublish && <form className="panel admin-form" onSubmit={publish}>
      <h3>Create vacancy</h3>
      <label className="field"><span>Position</span><input name="title" required maxLength={100} /></label>
      <label className="field"><span>Responsibilities, requirements and how to apply</span>
        <textarea name="description" required maxLength={3000} /></label>
      <button className="primary" disabled={busy}><Plus /> Publish vacancy</button>
    </form>}
    <div>{vacancies.length ? vacancies.map(row => <article className="panel admin-form" key={row.id} style={{marginBottom:16,overflowWrap:"anywhere"}}>
      <h3>{row.title}</h3>
      <p style={{whiteSpace:"pre-wrap"}}>{row.description}</p>
      {canPublish && <button className="primary" disabled={busy} onClick={() => close(row)}>Close vacancy</button>}
    </article>) : <Empty icon={Binoculars} title="No internal vacancies" text="New crew opportunities will appear here when applications open." />}</div>
  </div>;
}
