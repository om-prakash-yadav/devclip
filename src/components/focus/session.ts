export const durations = [5, 15, 25, 50];
export type Session = {
  minutes: number;
  until: number | null;
  paused: number | null;
  day: string;
  trees: number;
  total: number;
};

export const initial: Session = { minutes: 25, until: null, paused: null, day: "", trees: 0, total: 0 };
export type Action = "start" | "pause" | "resume" | "reset" | number;
const day = (time: number) => new Date(time).toDateString();

// Completion is derived from the deadline. Only the panel writes to storage,
// so bar updates, remounts and restarts cannot award the same tree twice.
export function snapshot(s: Session, now: number) {
  const duration = s.minutes * 60000;
  const remaining = Math.min(duration, Math.max(0, s.until === null ? s.paused ?? duration : s.until - now));
  const status = s.until !== null ? remaining === 0 ? "done" : "running" : s.paused !== null ? "paused" : "ready";
  const today = day(now);
  const earned = status === "done" && day(s.until!) === today;
  return {
    remaining, status, progress: 1 - remaining / duration,
    trees: (today === s.day ? s.trees : 0) + Number(earned),
    total: (today === s.day ? s.total : 0) + (earned ? s.minutes : 0),
  };
}

export function change(s: Session, action: Action, now: number): Session {
  const { status, remaining, trees, total } = snapshot(s, now);
  if (action === "pause" && status === "running") return { ...s, until: null, paused: remaining };
  if (action === "resume" && status === "paused") return { ...s, until: now + remaining, paused: null };
  const ready = { ...initial, minutes: s.minutes, day: day(now), trees, total };
  if (action === "reset") return ready;
  if (status === "ready" || status === "done") {
    if (action === "start") return { ...ready, until: now + s.minutes * 60000 };
    if (typeof action === "number" && durations.includes(action)) return { ...ready, minutes: action };
  }
  return s;
}

export function clock(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}
