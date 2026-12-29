const londonDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dateKey(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "";
  const parts = Object.fromEntries(londonDate.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function getAbsenceStats(requests, now = new Date()) {
  const today = dateKey(now);
  const month = today.slice(0, 7);
  const active = new Set();
  const upcoming = new Set();
  let pending = 0, approvedThisMonth = 0, deniedThisMonth = 0;
  for (const request of requests) {
    if (request.status === "pending") pending++;
    if (request.status === "approved" && request.user_id && request.starts_on && request.ends_on) {
      if (request.starts_on <= today && request.ends_on >= today) active.add(request.user_id);
      if (request.starts_on > today) upcoming.add(request.user_id);
    }
    if (request.reviewed_at && dateKey(request.reviewed_at).slice(0, 7) === month) {
      if (request.status === "approved") approvedThisMonth++;
      if (request.status === "denied") deniedThisMonth++;
    }
  }
  return { activeCrew: active.size, upcomingCrew: upcoming.size, pending, approvedThisMonth, deniedThisMonth };
}
