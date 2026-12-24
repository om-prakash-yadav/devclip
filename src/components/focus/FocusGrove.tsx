import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { CloseIcon } from "../fluent";
import { change, clock, durations, initial, snapshot, type Action, type Session } from "./session";
import { Landscape } from "./Landscape";
import "./grove.css";

const key = "devclip.focus.v1";
function load(): Session {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && durations.includes(value.minutes) && [value.total, value.trees].every(Number.isFinite)
      && [value.until, value.paused].every(n => n === null || Number.isFinite(n))) return value;
  } catch { /* An unreadable session should never block the clipboard. */ }
  return initial;
}

function useSession() {
  const [session, setSession] = useState(load);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState(false);
  const current = snapshot(session, now);
  useEffect(() => {
    const sync = () => { setSession(load()); setNow(Date.now()); };
    const update = (event: StorageEvent) => { if (event.key === key || !event.key) sync(); };
    window.addEventListener("storage", update);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), current.status === "running" ? 1000 : 60000);
    return () => window.clearInterval(interval);
  }, [current.status]);

  function dispatch(action: Action) {
    const time = Date.now();
    const next = change(session, action, time);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSession(next);
      setNow(time);
      setError(false);
    } catch { setError(true); }
  }
  return { ...current, minutes: session.minutes, dispatch, error };
}

function Sprout() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    <path d="M12 21v-6C12 8 6 8 3 8c0 5 2 8 9 8ZM12 13C12 6 16 3 22 3c0 6-3 10-10 10ZM7 21h10"/>
  </svg>;
}

function MiniTree({ progress }: { progress: number }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
    <path d="M12 21V9m0 8-5-5m5 3 5-5M8 21h8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/>
    <g fill="currentColor">
      <circle cx="7" cy="11" r={2 + progress * 3} />
      <circle cx="17" cy="10" r={2 + progress * 3} />
      <circle cx="12" cy={8 - progress * 2} r={3 + progress * 2} />
    </g>
    {progress > .65 && <path fill="#ffada4" d="M11 4h3v3h-3zM5 10h3v3H5zM16 8h3v3h-3z"/>}
  </svg>;
}

export function FocusButton({ horizontal, control, showToast }: {
  horizontal: boolean; control: string; showToast: (tone: "ok", text: string) => void;
}) {
  const { status, remaining, minutes, progress } = useSession();
  const last = useRef(status);
  useEffect(() => {
    if (last.current === "running" && status === "done") showToast("ok", "Tree grown! Take a break.");
    last.current = status;
  }, [status, showToast]);
  const active = status === "running" || status === "paused";
  const hint = status === "ready" ? "Focus Grove" : status === "done" ? "Focus complete · " + minutes + " min" :
    (status === "paused" ? "Paused · " : "Focus · ") + clock(remaining);
  return <button className={`grove-button glass-hover glass-lift ${control} ${horizontal && active ? "px-2" : "aspect-square"}`}
    data-status={status} data-tip={hint} aria-label={hint} onClick={() => void api.openPalette("focus")}>
    {status === "ready" ? <Sprout /> : <MiniTree progress={progress} />}
    {active && horizontal && <span>{clock(remaining)}</span>}
    {active && <i style={{ width: progress * 100 + "%" }} />}
  </button>;
}

export function FocusGrove() {
  const { status, remaining, minutes, trees, total, progress, dispatch, error } = useSession();
  const [confirm, setConfirm] = useState(false);
  const running = status === "running";
  const paused = status === "paused";
  const done = status === "done";
  const active = running || paused;
  const close = () => void api.hidePalette();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (confirm) setConfirm(false); else close(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm]);
  useEffect(() => {
    const clear = () => setConfirm(false);
    clear();
    window.addEventListener("blur", clear);
    return () => window.removeEventListener("blur", clear);
  }, [status]);

  return <section className="grove absolute inset-0 grid text-zinc-100" role="dialog" aria-label="Focus Grove">
    <div className="grove-scene">
      <Landscape progress={progress} paused={paused} />
      <h1><Sprout /> Focus Grove</h1>
    </div>
    <div className="grove-controls">
      <button className="dismiss-button glass-hover absolute right-4 top-4" aria-label="Close focus" data-tip="Close (Esc)" onClick={close}><CloseIcon /></button>
      <div className="grove-main">
        <h2 aria-live="polite">{done ? "Your tree is in bloom" : paused ? "Session paused" : running ? "Growing your tree" : "Focus timer"}</h2>
        <div className="grove-time" role="timer">{clock(remaining)}</div>
        {active ? <div className="grove-meter"><div><i style={{ width: progress * 100 + "%" }} /></div>
          <span>{Math.floor(progress * 100)}% of {minutes} min</span></div> :
          <div className="grove-presets" role="group" aria-label="Focus duration">
            {durations.map(n => <button key={n} aria-pressed={minutes === n} onClick={() => dispatch(n)}>{n} min</button>)}
          </div>}
        {confirm && active ? <div className="grove-actions">
          <button onClick={() => setConfirm(false)}>Keep session</button>
          <button onClick={() => dispatch("reset")}>End session</button>
        </div> : <div className="grove-actions">
          <button className="grove-primary" onClick={() => dispatch(running ? "pause" : paused ? "resume" : "start")}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <path d={running ? "M3 2h3v12H3zM10 2h3v12h-3z" : "M4 2Q4 1 5 1.6L14 7.4Q15 8 14 8.6L5 14.4Q4 15 4 14Z"}/>
            </svg>
            {running ? "Pause" : paused ? "Resume" : done ? "Grow another tree" : "Start focus"}
          </button>
          {active && <button onClick={() => setConfirm(true)}>End</button>}
        </div>}
        <p className="text-xs text-zinc-400">{error ? "Unable to save this session on your device." : confirm && active ? "Ending now discards this tree." :
          done ? "Take a moment to stretch." : running ? "The timer keeps running in the bar." :
          paused ? "Your tree will wait for you." : "Finish a session to grow a tree."}</p>
      </div>
      <div className="grove-today"><span>Today</span><strong>{total} min</strong><span>·</span><strong>{trees} {trees === 1 ? "tree" : "trees"}</strong></div>
    </div>
  </section>;
}
