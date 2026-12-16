export type EventPhase = "live" | "upcoming" | "past";

/** Today's date as YYYY-MM-DD in India time, regardless of server/browser timezone. */
export function todayIST(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** start/end are inclusive YYYY-MM-DD dates (India time). */
export function getEventPhase(start: string, end: string, today = todayIST()): EventPhase {
  if (today < start) return "upcoming";
  if (today > end) return "past";
  return "live";
}

const PHASE_ORDER: Record<EventPhase, number> = { live: 0, upcoming: 1, past: 2 };

/** Live first, then upcoming (soonest first), then past (most recent first). */
export function sortEvents<T extends { start: string; end: string }>(events: T[], today = todayIST()): T[] {
  return [...events].sort((a, b) => {
    const pa = getEventPhase(a.start, a.end, today);
    const pb = getEventPhase(b.start, b.end, today);
    if (pa !== pb) return PHASE_ORDER[pa] - PHASE_ORDER[pb];
    return pa === "past" ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start);
  });
}
