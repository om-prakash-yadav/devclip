import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CloseIcon, ComboBox, FluentButton, InfoBar, SettingCard, SettingGroup, ToggleSwitch } from "./fluent";

type CalendarEvent = { id: string; title: string; start: number; allDay: boolean; calendar: string };
type Preferences = { enabled: boolean; minutes: number; includeShared: boolean; allDay: boolean };
type Status = {
  connected: boolean;
  configured: boolean;
  connecting: boolean;
  syncing: boolean;
  syncedAt: number | null;
  error: string | null;
  prefs: Preferences;
  events: CalendarEvent[];
};

const leadTimes = [0, 5, 10, 15, 30, 60].map((minutes) => ({
  value: String(minutes),
  label: minutes === 0 ? "At start time" : minutes === 60 ? "1 hour before" : minutes + " minutes before",
}));

export function CalendarIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
      <rect x="2.5" y="4" width="15" height="13.5" rx="3" />
      <path d="M6 2v4m8-4v4M3 8h14m-11 4h2m3 0h2" />
    </svg>
  );
}

function eventTime(event: CalendarEvent) {
  const start = new Date(event.start * 1000);
  const day = start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return day + " · " + (event.allDay ? "All day" : start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
}

export function CalendarPage() {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const s = await invoke<Status>("calendar_status");
        if (live) setStatus(s);
      } catch (err) { if (live) setError(String(err)); }
    };
    void read();
    const timer = window.setInterval(() => { if (!document.hidden && !busy) void read(); }, 4000);
    return () => { live = false; window.clearInterval(timer); };
  }, [busy]);

  async function run(command: string, patch?: Partial<Preferences>) {
    setError("");
    setBusy(true);
    setConfirm(false);
    setNotice(command === "calendar_connect" ? "Finish signing in with Google in your browser." : "");
    try {
      await invoke(command, patch ? { prefs: { ...status?.prefs, ...patch } } : {});
      setStatus(await invoke<Status>("calendar_status"));
      setNotice("");
    } catch (err) {
      setNotice("");
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <p className="text-sm">{error || "Loading calendar…"}</p>;
  const { connected, connecting, configured, prefs, events } = status;
  const locked = busy || connecting;
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <SettingGroup>
        <SettingCard
          title="Google Calendar · Beta"
          icon={<CalendarIcon />}
          description={connected ? status.syncing ? "Syncing…" : status.syncedAt
            ? "Last synced " + new Date(status.syncedAt * 1000).toLocaleTimeString()
            : "Connected · Waiting for sync" : "Read-only access. Event details stay out of AI and clipboard history."}
        >
          {connected ? (
            <>
              <FluentButton disabled={locked || status.syncing} onClick={() => void run("calendar_sync")}>Refresh</FluentButton>
              <FluentButton disabled={locked} onClick={() => setConfirm(true)}>Disconnect</FluentButton>
            </>
          ) : (
            <FluentButton accent disabled={locked} onClick={() => void run("calendar_connect")}>
              {connecting ? "Signing in…" : configured ? "Connect Google" : "Choose client JSON"}
            </FluentButton>
          )}
        </SettingCard>
        {!connected && configured && (
          <p className="px-2 py-1 text-xs leading-5 text-zinc-300">
            Google verification is pending. Sign-in may show a warning or be unavailable.
            You can preview a reminder without connecting.
          </p>
        )}
        {confirm && (
          <div className="flex items-center gap-2 px-2 py-1">
            <span className="flex-1">Remove Google access and stop reminders?</span>
            <FluentButton onClick={() => setConfirm(false)}>Cancel</FluentButton>
            <FluentButton onClick={() => void run("calendar_disconnect")}>Disconnect</FluentButton>
          </div>
        )}
        {(error || status.error) && <InfoBar tone="error">{error || status.error}</InfoBar>}
        {notice && <InfoBar>{notice}</InfoBar>}
        {!connected && !configured && (
          <details className="px-1 py-1 text-xs text-zinc-300" open>
            <summary className="cursor-pointer text-(--fluent-highlight)">One-time Google setup</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>In <button className="underline" onClick={() => void run("calendar_setup")}>Google Cloud Console</button>, enable Google Calendar API for your project.</li>
              <li>Configure Google Auth Platform and add your Google account as a test user if required.</li>
              <li>Create a Desktop app OAuth client and download its JSON file.</li>
              <li>Choose that file above, then approve read-only access in your browser.</li>
            </ol>
          </details>
        )}
      </SettingGroup>
      <SettingGroup title="Reminders">
        <SettingCard title="Desktop reminders" description="Show event titles on screen while DevClip is running.">
          <FluentButton disabled={locked} onClick={() => void run("calendar_test")}>Preview</FluentButton>
          <ToggleSwitch disabled={locked} label="Desktop reminders" checked={prefs.enabled} onChange={(enabled) => void run("calendar_update", { enabled })} />
        </SettingCard>
        {prefs.enabled && (
          <SettingCard title="Remind me">
            <ComboBox label="Reminder time" disabled={locked} value={String(prefs.minutes)} options={leadTimes}
              onChange={(value) => void run("calendar_update", { minutes: Number(value) })} />
          </SettingCard>
        )}
        <SettingCard title="All-day events" description="Remind at 9 AM in the event calendar’s time zone.">
          <ToggleSwitch disabled={locked} label="All-day events" checked={prefs.allDay} onChange={(allDay) => void run("calendar_update", { allDay })} />
        </SettingCard>
        <SettingCard title="Include other calendars" description="Also check calendars selected in Google Calendar.">
          <ToggleSwitch disabled={locked} label="Other calendars" checked={prefs.includeShared} onChange={(includeShared) => void run("calendar_update", { includeShared })} />
        </SettingCard>
      </SettingGroup>
      {connected && (
        <SettingGroup title="Next 7 days">
          {events.map((e) => (
            <div key={e.id} className="settings-card flex items-center gap-3 rounded-xl px-4 py-3">
              <div className="min-w-0 flex-1"><p data-tip={e.title} className="truncate">{e.title}</p><p className="truncate text-xs text-zinc-300">{e.calendar}</p></div>
              <span className="text-xs text-zinc-300">{eventTime(e)}</span>
            </div>
          ))}
          {!events.length && status.syncedAt && <p className="px-1 text-zinc-300">No upcoming events.</p>}
        </SettingGroup>
      )}
    </div>
  );
}

function useAgenda(full: boolean) {
  const [status, setStatus] = useState<Status>();
  useEffect(() => {
    let live = true;
    const read = async () => {
      if (document.hidden) return;
      try {
        const value = await invoke<Status>("calendar_status", { agenda: full });
        if (live) setStatus(value);
      } catch { /* Retry after native startup. */ }
    };
    void read();
    const timer = window.setInterval(read, full ? 5000 : 3000);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [full]);
  return status;
}

function timeOf(event: CalendarEvent) {
  return event.allDay ? "All day" : new Date(event.start * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function dayOf(event: CalendarEvent) {
  const date = new Date(event.start * 1000);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() + 1);
  if (date.toDateString() === now.toDateString()) return "Tomorrow";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function EventsButton({ horizontal, labels, control }: { horizontal: boolean; labels: boolean; control: string }) {
  const status = useAgenda(false);
  if (!status?.connected) return null;
  const next = status.events[0];
  const title = next ? eventTime(next) + " · " + next.title : "Events";
  return (
    <button type="button" data-tip="Events" data-tip-detail={next ? title : undefined} aria-label={next ? "Events · " + title : title}
      onClick={() => void api.openPalette("events")}
      className={`events-button glass-hover flex shrink-0 items-center justify-center gap-2 rounded-md font-medium ${control} ${horizontal ? "px-2" : "aspect-square"}`}>
      <CalendarIcon />
      {horizontal && labels && <span>Events</span>}
      {horizontal && next && <span key={next.id} className="next-event anim-rise truncate">
        {dayOf(next)} · {timeOf(next)} · {next.title}
      </span>}
    </button>
  );
}

export function Agenda({ close, manage }: { close: () => void; manage: () => void }) {
  const status = useAgenda(true);
  const events = status?.events ?? [];
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close]);
  return (
    <section className="agenda fluent-pane absolute inset-0 flex flex-col text-zinc-100" role="dialog" aria-label="Events">
      <header className="glass-divider flex items-center gap-3 border-b px-6 py-4">
        <span className="agenda-icon"><CalendarIcon /></span>
        <h1 className="text-xl font-semibold">Events</h1>
        <span className="text-sm text-zinc-300">Next 7 days</span>
        <button className="glass-hover ml-auto rounded-md px-3 py-2 text-sm hover:bg-(--glass-fill-hover)" onClick={manage}>Calendar settings</button>
        <button className="dismiss-button glass-hover" aria-label="Close events" data-tip="Close (Esc)" onClick={close}><CloseIcon /></button>
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-7 pb-6" tabIndex={0}>
        {status?.error && <p role="alert" className="mt-4 text-sm text-rose-300">{status.error}</p>}
        {!events.length && <div className="grid h-full place-content-center justify-items-center gap-3 text-center">
          <span className="agenda-icon"><CalendarIcon /></span>
          <h2 className="text-lg font-semibold">{!status ? "Loading events…" : !status.connected ? "Bring your Google Calendar to DevClip" : status.syncing ? "Syncing events…" : "No upcoming events"}</h2>
          {status && !status.connected && <FluentButton accent onClick={manage}>Set up Google Calendar</FluentButton>}
        </div>}
        {events.map((event, index) => (
          <div key={event.id} className="agenda-row" style={{ animationDelay: Math.min(index, 6) * 28 + "ms" }}>
            {(!index || dayOf(event) !== dayOf(events[index - 1])) &&
              <h2 className="mb-2 mt-5 text-sm font-semibold text-zinc-200">{dayOf(event)}</h2>}
            <article className="settings-card mb-1 flex items-center gap-4 rounded-lg px-5 py-3">
              <time className="w-24 shrink-0 text-sm font-medium tabular-nums">{timeOf(event)}</time>
              <div className="min-w-0 border-l-3 border-(--fluent-highlight) pl-4">
                <p className="break-words text-[15px] font-semibold">{event.title}</p>
                <p className="truncate text-[13px] text-zinc-300">{event.calendar}</p>
              </div>
            </article>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ReminderWindow() {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    let live = true;
    const listener = listen<CalendarEvent[]>("calendar-alert", (e) => { if (live) setEvents(e.payload); });
    void listener.then(async () => {
      const active = await invoke<CalendarEvent[]>("calendar_alerts");
      if (live) setEvents(active);
    });
    return () => { live = false; void listener.then((off) => off()); };
  }, []);
  if (!events.length) return null;
  return (
    <aside key={events[0].id} role="status" className="glass-window anim-rise flex h-full flex-col gap-2 reminder-surface px-4 py-2 font-sans text-zinc-100">
      <div className="flex items-center gap-2 text-xs font-medium text-(--fluent-highlight)">
        <CalendarIcon /> Calendar {events.length > 1 && <span>· {events.length} reminders</span>}
        <button aria-label="Dismiss reminders" data-tip="Dismiss" className="dismiss-button glass-hover ml-auto" onClick={() => {
          setEvents([]);
          void invoke("dismiss_calendar_alert").catch(console.error);
        }}><CloseIcon /></button>
      </div>
      <div className="scroll-thin overflow-y-auto">
        {events.map((e) => (
          <div key={e.id} className="mb-2">
            <p data-tip={e.title} className="truncate text-sm font-semibold">{e.title}</p>
            <p className="truncate text-xs text-zinc-300">{eventTime(e)} · {e.calendar}</p>
          </div>
        ))}
      </div>
    </aside>
  );
}
