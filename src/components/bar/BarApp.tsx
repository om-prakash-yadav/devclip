import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, events } from "../../lib/api";
import type {
  BarLayout,
  BarSize,
  FileAction,
  MediaCommand,
  MediaState,
  SelectedItem,
  TextSelectionInfo,
} from "../../lib/types";

/** Per-size metrics: control height, text size, icon size, whether labels fit. */
const METRICS: Record<BarSize, { control: string; text: string; icon: string; art: string; labels: boolean }> = {
  small: { control: "h-6", text: "text-[11px]", icon: "h-3.5 w-3.5", art: "h-5 w-5", labels: false },
  medium: { control: "h-7", text: "text-[12px]", icon: "h-4 w-4", art: "h-6 w-6", labels: true },
  large: { control: "h-9", text: "text-[13px]", icon: "h-[18px] w-[18px]", art: "h-8 w-8", labels: true },
};

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "bmp", "gif", "webp", "tif", "tiff"]);

type ActionId = FileAction | "copy_paths";
interface Suggestion {
  id: ActionId;
  label: string;
  icon: ReactNode;
}

/** Actions that make sense for what's selected in File Explorer. */
function suggestions(items: SelectedItem[]): Suggestion[] {
  if (items.length === 0) return [];
  const images = items.filter((i) => !i.isDir && IMAGE_EXTS.has(i.ext));
  const out: Suggestion[] = [];
  if (images.length === items.length) {
    if (images.some((i) => i.ext !== "png")) out.push({ id: "to_png", label: "Convert to PNG", icon: <ConvertIcon /> });
    if (images.some((i) => i.ext !== "jpg" && i.ext !== "jpeg"))
      out.push({ id: "to_jpg", label: "Convert to JPG", icon: <ConvertIcon /> });
    out.push({ id: "to_pdf", label: images.length > 1 ? "Combine into PDF" : "Save as PDF", icon: <PdfIcon /> });
    out.push({ id: "resize_half", label: "Resize 50%", icon: <ResizeIcon /> });
  }
  out.push({ id: "zip", label: "Compress to ZIP", icon: <ZipIcon /> });
  out.push({ id: "copy_paths", label: items.length > 1 ? "Copy paths" : "Copy path", icon: <PathIcon /> });
  return out;
}

function describe(items: SelectedItem[]): string {
  const dirs = items.filter((i) => i.isDir).length;
  const images = items.filter((i) => !i.isDir && IMAGE_EXTS.has(i.ext)).length;
  const n = items.length;
  const s = n === 1 ? "" : "s";
  if (images === n) return `${n} image${s}`;
  if (dirs === n) return `${n} folder${n === 1 ? "" : "s"}`;
  if (dirs === 0) return `${n} file${s}`;
  return `${n} items`;
}

type Toast = { tone: "ok" | "error"; text: string; key: number };

/**
 * The docked DevClip bar. Its window never takes focus, so File Explorer
 * keeps its selection while you click an action here.
 */
export function BarApp() {
  const [layout, setLayout] = useState<BarLayout>({ edge: "bottom", size: "medium" });
  const [selection, setSelection] = useState<SelectedItem[] | null>(null);
  const [media, setMedia] = useState<MediaState | null>(null);
  const [text, setText] = useState<TextSelectionInfo | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [running, setRunning] = useState<ActionId | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const horizontal = layout.edge === "top" || layout.edge === "bottom";
  const m = METRICS[layout.size];

  useEffect(() => {
    void api.getGeneralSettings().then((s) => setLayout({ edge: s.barEdge, size: s.barSize })).catch(() => {});
    void api
      .getBarContext()
      .then((ctx) => {
        setSelection(ctx.selection);
        setMedia(ctx.media);
        setText(ctx.text);
      })
      .catch(() => {});
    const unlisteners = [
      events.onBarLayout(setLayout),
      events.onSelectionChanged(setSelection),
      events.onMediaChanged(setMedia),
      events.onTextSelection(setText),
    ];
    return () => {
      for (const p of unlisteners) void p.then((f) => f());
    };
  }, []);

  const showToast = useCallback((tone: Toast["tone"], text: string) => {
    setToast({ tone, text, key: Date.now() });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), tone === "error" ? 6000 : 3500);
  }, []);

  const run = async (id: ActionId, items: SelectedItem[]) => {
    if (running) return;
    const paths = items.map((i) => i.path);
    setRunning(id);
    try {
      if (id === "copy_paths") {
        await api.copyPaths(paths);
        showToast("ok", paths.length > 1 ? `Copied ${paths.length} paths` : "Path copied");
      } else {
        const outcome = await api.runFileAction(id, paths);
        showToast("ok", outcome.message);
      }
    } catch (err) {
      showToast("error", errorMessage(err));
    } finally {
      setRunning(null);
    }
  };

  /** Rewrites the selected text in place; pressed again while running, stops it. */
  const rewrite = async () => {
    if (rewriting) {
      void api.cancelRewrite();
      return;
    }
    setRewriting(true);
    try {
      const outcome = await api.rewriteSelection();
      if (outcome === "rewritten") showToast("ok", "Rewritten — Ctrl+Z to undo");
      else if (outcome === "unchanged") showToast("ok", "Looks good — nothing to change");
    } catch (err) {
      showToast("error", errorMessage(err));
    } finally {
      setRewriting(false);
    }
  };

  const edgeLine = {
    bottom: "border-t shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]",
    top: "border-b shadow-[inset_0_-1px_0_rgba(255,255,255,0.05)]",
    left: "border-r shadow-[inset_-1px_0_0_rgba(255,255,255,0.05)]",
    right: "border-l shadow-[inset_1px_0_0_rgba(255,255,255,0.05)]",
  }[layout.edge];
  const gradient = horizontal ? "bg-gradient-to-b" : "bg-gradient-to-r";
  const items = selection ?? [];
  const actions = suggestions(items);

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className={`flex h-full w-full overflow-hidden border-white/[0.07] ${gradient} from-zinc-900 to-[#0c0c0f] font-sans text-zinc-300 ${edgeLine} ${
        m.text
      } ${horizontal ? "flex-row items-center gap-1.5 px-2" : "flex-col items-center gap-1.5 py-2"}`}
    >
      <button
        type="button"
        title="Open DevClip  (Ctrl+Shift+V)"
        onClick={() => void api.openPalette()}
        className={`flex shrink-0 items-center gap-2 rounded-lg px-1 ${m.control} transition-colors hover:bg-white/[0.06]`}
      >
        <Logo className={layout.size === "small" ? "h-5 w-5" : layout.size === "medium" ? "h-[22px] w-[22px]" : "h-7 w-7"} />
        {horizontal && m.labels && (
          <span className="font-semibold tracking-tight text-zinc-100">
            Dev<span className="text-violet-300">Clip</span>
          </span>
        )}
      </button>

      <Divider horizontal={horizontal} />

      <button
        type="button"
        title="Clipboard history  (Ctrl+Shift+V)"
        onClick={() => void api.openPalette()}
        className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2 text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-zinc-50 active:bg-white/[0.03] ${m.control}`}
      >
        <ClipboardIcon className={m.icon} />
        {horizontal && m.labels && <span>Clipboard</span>}
      </button>

      <Divider horizontal={horizontal} />

      {/* ── Context: File Explorer selection, or selected text ── */}
      <div
        className={`flex min-h-0 min-w-0 flex-1 gap-1 overflow-hidden ${horizontal ? "flex-row items-center" : "flex-col items-center"}`}
      >
        {toast ? (
          <span
            key={toast.key}
            className={`anim-rise flex min-w-0 items-center gap-2 rounded-lg px-2.5 ${m.control} ${
              toast.tone === "ok" ? "bg-emerald-400/10 text-emerald-200" : "bg-rose-400/10 text-rose-200"
            }`}
            title={toast.text}
          >
            <span className="shrink-0">{toast.tone === "ok" ? "✓" : "!"}</span>
            {horizontal && <span className="truncate">{toast.text}</span>}
          </span>
        ) : actions.length > 0 ? (
          <>
            {horizontal && (
              <span
                key={`sel-${items.length}`}
                className={`anim-rise flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-400/10 px-2.5 font-medium text-sky-200 ${m.control}`}
                title={items.map((i) => i.name).join("\n")}
              >
                <FolderIcon className={m.icon} />
                {describe(items)}
              </span>
            )}
            {actions.map((a, i) => (
              <button
                key={a.id}
                type="button"
                title={a.label}
                disabled={running !== null}
                onClick={() => void run(a.id, items)}
                style={{ animationDelay: `${i * 35}ms` }}
                className={`anim-rise flex shrink-0 items-center gap-1.5 rounded-lg px-2 text-zinc-200 ring-1 ring-inset ring-white/[0.06] transition-colors ${
                  m.control
                } ${running === a.id ? "bg-white/[0.1]" : "bg-white/[0.04] hover:bg-white/[0.09] hover:ring-white/[0.12]"} ${
                  running && running !== a.id ? "opacity-40" : ""
                }`}
              >
                <span className={`${m.icon} shrink-0 text-zinc-300`}>
                  {running === a.id ? <Spinner /> : a.icon}
                </span>
                {horizontal && m.labels && <span className="whitespace-nowrap">{a.label}</span>}
              </button>
            ))}
          </>
        ) : text || rewriting ? (
          <RewriteButton
            text={text}
            rewriting={rewriting}
            horizontal={horizontal}
            size={layout.size}
            onClick={() => void rewrite()}
          />
        ) : (
          horizontal &&
          layout.size !== "small" && (
            <span className="anim-fade truncate px-2 text-zinc-500">
              {selection === null
                ? "Select text to rewrite, or files in File Explorer for quick actions"
                : "Select files or images for quick actions"}
            </span>
          )
        )}
      </div>

      {/* ── Media ── */}
      {media && (
        <MediaControls
          media={media}
          horizontal={horizontal}
          size={layout.size}
          onError={(text) => showToast("error", text)}
        />
      )}

      <Divider horizontal={horizontal} />
      <IconButton title="Settings" className={m.control} onClick={() => void api.openPalette(true)}>
        <GearIcon className={m.icon} />
      </IconButton>
    </div>
  );
}

/** "Rewrite" for the text selected in another app. */
function RewriteButton({
  text,
  rewriting,
  horizontal,
  size,
  onClick,
}: {
  text: TextSelectionInfo | null;
  rewriting: boolean;
  horizontal: boolean;
  size: BarSize;
  onClick: () => void;
}) {
  const m = METRICS[size];
  const tooLong = !rewriting && !!text?.tooLong;
  const words = text ? `${text.words} word${text.words === 1 ? "" : "s"}` : "";
  const title = rewriting
    ? "Stop rewriting"
    : tooLong
      ? "Too much text: select at most 6,000 characters"
      : `Rewrite with AI: fixes spelling and grammar and improves clarity (${words})`;
  return (
    <button
      type="button"
      title={title}
      disabled={tooLong}
      onClick={onClick}
      className={`anim-rise group relative flex shrink-0 items-center gap-1.5 overflow-hidden rounded-lg px-2.5 font-medium text-violet-100 ring-1 ring-inset transition-all duration-150 active:scale-[0.97] disabled:opacity-40 ${
        m.control
      } ${
        rewriting
          ? "bg-violet-500/20 ring-violet-300/40"
          : "bg-gradient-to-r from-violet-500/20 to-sky-500/15 ring-violet-400/30 hover:from-violet-500/30 hover:to-sky-500/25 hover:ring-violet-300/50"
      }`}
    >
      {/* A light glint crosses the button on hover. */}
      <span className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/15 to-transparent opacity-0 transition-all duration-500 group-hover:left-[120%] group-hover:opacity-100" />
      <span className={`${m.icon} shrink-0 text-violet-300`}>{rewriting ? <Spinner /> : <SparklesIcon className="h-full w-full" />}</span>
      {horizontal && m.labels && (
        <>
          <span className="whitespace-nowrap">{rewriting ? "Rewriting…" : "Rewrite"}</span>
          {!rewriting && words && <span className="whitespace-nowrap font-normal text-violet-200/50">· {words}</span>}
          {rewriting && <span className="whitespace-nowrap font-normal text-violet-200/50">· click to stop</span>}
        </>
      )}
    </button>
  );
}

const EXPANDED_KEY = "devclip.bar.mediaExpanded";
/** Seek-bar track width per bar size when the player is expanded. */
const SEEK_WIDTH: Record<BarSize, string> = { small: "w-44", medium: "w-72", large: "w-96" };

function MediaControls({
  media,
  horizontal,
  size,
  onError,
}: {
  media: MediaState;
  horizontal: boolean;
  size: BarSize;
  onError: (text: string) => void;
}) {
  const m = METRICS[size];
  const [expandedPref, setExpandedPref] = useState(() => localStorage.getItem(EXPANDED_KEY) === "1");
  // Vertical bars are too narrow for the full player.
  const expanded = horizontal && expandedPref;
  const [position, setPosition] = usePlaybackPosition(media, expanded);
  const send = (command: MediaCommand) => void api.mediaControl(command);
  const pip = () => void api.mediaPip().catch((err) => onError(errorMessage(err)));
  const label = [media.title, media.artist].filter(Boolean).join(" — ");

  const toggleExpanded = () => {
    setExpandedPref((v) => {
      localStorage.setItem(EXPANDED_KEY, v ? "0" : "1");
      return !v;
    });
  };

  const seek = (ms: number) => {
    setPosition(ms);
    send({ seek: Math.round(ms) });
  };

  return (
    <div
      className={`anim-rise flex shrink-0 items-center gap-1 rounded-lg bg-white/[0.03] p-0.5 ring-1 ring-inset ring-white/[0.05] ${
        horizontal ? "flex-row pr-1" : "flex-col"
      }`}
      title={`${label}\n${media.app}`}
    >
      {media.thumb ? (
        <img src={media.thumb} alt="" draggable={false} className={`${m.art} shrink-0 rounded-md object-cover`} />
      ) : (
        <span className={`${m.art} flex shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-zinc-400`}>
          <NoteIcon className="h-3.5 w-3.5" />
        </span>
      )}
      {horizontal && m.labels && (
        <span className={`flex min-w-0 flex-col px-1.5 leading-tight ${expanded ? "max-w-[220px]" : "max-w-[190px]"}`}>
          <span className="truncate font-medium text-zinc-100">{media.title || media.app}</span>
          {(media.artist || media.title) && (
            <span className="truncate text-[0.85em] text-zinc-500">{media.artist || media.app}</span>
          )}
        </span>
      )}

      {horizontal && (
        <IconButton title="Previous" className={m.control} disabled={!media.canPrevious} onClick={() => send("previous")}>
          <PrevIcon className={m.icon} />
        </IconButton>
      )}
      <IconButton
        title={media.playing ? "Pause" : "Play"}
        className={`${m.control} ${expanded ? "!rounded-full bg-zinc-100 !text-zinc-900 hover:!bg-white" : ""}`}
        disabled={!media.canPlayPause}
        onClick={() => send("play_pause")}
      >
        {media.playing ? <PauseIcon className={m.icon} /> : <PlayIcon className={m.icon} />}
      </IconButton>
      {horizontal && (
        <IconButton title="Next" className={m.control} disabled={!media.canNext} onClick={() => send("next")}>
          <NextIcon className={m.icon} />
        </IconButton>
      )}

      {expanded && (
        <SeekBar
          position={position}
          duration={media.durationMs}
          disabled={!media.canSeek}
          onSeek={seek}
          className={`${m.control} anim-rise`}
          trackWidth={SEEK_WIDTH[size]}
        />
      )}

      {expanded && media.canPip && (
        <IconButton
          title="Picture-in-picture"
          className={m.control}
          onClick={pip}
        >
          <PipIcon className={m.icon} />
        </IconButton>
      )}

      {horizontal && (
        <IconButton
          title={expanded ? "Fewer controls" : "More controls"}
          className={`${m.control} text-zinc-500`}
          onClick={toggleExpanded}
        >
          {expanded ? <CollapseIcon className="h-3.5 w-3.5" /> : <ExpandIcon className="h-3.5 w-3.5" />}
        </IconButton>
      )}
    </div>
  );
}

/**
 * The playback position, advanced locally while playing: the backend only
 * re-sends it after a seek or when it drifts. The setter moves it at once
 * (for seeks) until the next state arrives.
 */
function usePlaybackPosition(media: MediaState, active: boolean): [number, (ms: number) => void] {
  const base = useRef<{ media: MediaState; pos: number; at: number } | null>(null);
  if (base.current?.media !== media) {
    base.current = { media, pos: media.positionMs ?? 0, at: performance.now() };
  }
  const [, rerender] = useState(0);
  const playing = media.playing && media.positionMs !== null;

  useEffect(() => {
    if (!active || !playing) return;
    const id = window.setInterval(() => rerender((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [active, playing]);

  const { pos, at } = base.current;
  const now = pos + (playing ? performance.now() - at : 0);
  const position = Math.max(0, Math.min(now, media.durationMs ?? now));
  const set = (ms: number) => {
    base.current = { media, pos: ms, at: performance.now() };
    rerender((n) => n + 1);
  };
  return [position, set];
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(min).padStart(2, "0")}:${sec}` : `${min}:${sec}`;
}

function SeekBar({
  position,
  duration,
  disabled,
  onSeek,
  className,
  trackWidth,
}: {
  position: number;
  duration: number | null;
  disabled: boolean;
  onSeek: (ms: number) => void;
  className: string;
  trackWidth: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const known = duration !== null && duration > 0;
  const interactive = known && !disabled;
  const shown = drag ?? position;
  const pct = known ? Math.min(100, (shown / duration) * 100) : 0;

  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return f * (duration ?? 0);
  };

  return (
    <div className={`flex shrink-0 items-center gap-2 px-1.5 tabular-nums ${className}`}>
      <span className="w-[3.2em] text-right text-[0.85em] text-zinc-400">{known ? formatTime(shown) : "–:––"}</span>
      <div
        ref={track}
        title={interactive ? undefined : known ? "This player doesn't support seeking" : "No timeline"}
        onPointerDown={(e) => {
          if (!interactive || e.button !== 0) return;
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(at(e.clientX));
        }}
        onPointerMove={(e) => drag !== null && setDrag(at(e.clientX))}
        onPointerUp={() => {
          if (drag === null) return;
          onSeek(drag);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
        className={`group relative flex h-full ${trackWidth} items-center ${interactive ? "cursor-pointer" : "opacity-50"}`}
      >
        <div
          className={`relative h-1 w-full overflow-hidden rounded-full bg-white/[0.1] transition-[height] duration-100 ${
            interactive ? "group-hover:h-1.5" : ""
          } ${drag !== null ? "h-1.5" : ""}`}
        >
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-400 to-sky-400"
            style={{ width: `${pct}%` }}
          />
        </div>
        {interactive && (
          <span
            className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_rgba(167,139,250,0.25)] transition-opacity duration-100 ${
              drag !== null ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
            style={{ left: `${pct}%` }}
          />
        )}
      </div>
      <span className="w-[3.2em] text-[0.85em] text-zinc-500">{known ? formatTime(duration) : "–:––"}</span>
    </div>
  );
}

function IconButton({
  title,
  className,
  onClick,
  disabled,
  children,
}: {
  title: string;
  className: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex aspect-square shrink-0 items-center justify-center rounded-md text-zinc-300 transition-all duration-100 hover:bg-white/[0.08] hover:text-zinc-50 active:scale-90 active:bg-white/[0.04] disabled:opacity-30 disabled:hover:bg-transparent ${className}`}
    >
      {children}
    </button>
  );
}

function Divider({ horizontal }: { horizontal: boolean }) {
  return (
    <span
      className={
        horizontal
          ? "h-1/2 w-px shrink-0 bg-gradient-to-b from-transparent via-white/15 to-transparent"
          : "h-px w-1/2 shrink-0 bg-gradient-to-r from-transparent via-white/15 to-transparent"
      }
    />
  );
}

function Spinner() {
  return (
    <svg viewBox="0 0 16 16" className="h-full w-full animate-spin" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="#4cc2ff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`${className} shrink-0`} aria-hidden>
      <defs>
        <linearGradient id="devclip-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#devclip-logo)" />
      <rect x="1.5" y="1.5" width="29" height="29" rx="7.5" fill="none" stroke="white" strokeOpacity="0.25" />
      <path
        d="m12.5 11.5-4.5 4.5 4.5 4.5M19.5 11.5l4.5 4.5-4.5 4.5"
        fill="none"
        stroke="white"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ── Icons ──
type IconProps = { className?: string };
const line = (d: ReactNode) =>
  function Icon({ className = "h-4 w-4" }: IconProps) {
    return (
      <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {d}
      </svg>
    );
  };
const solid = (d: string) =>
  function Icon({ className = "h-4 w-4" }: IconProps) {
    return (
      <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
        <path d={d} />
      </svg>
    );
  };

const ClipboardIcon = line(
  <>
    <rect x="3" y="2.5" width="10" height="12" rx="2" />
    <path d="M6 2.5h4v2H6zM5.5 8h5M5.5 10.5h3.5" />
  </>,
);
const ConvertIcon = line(<path d="M3 5.5h8.5L9.5 3.5M13 10.5H4.5l2 2" />);
const PdfIcon = line(
  <>
    <path d="M9.5 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5z" />
    <path d="M9.5 1.5v4h4M5 9h1.2a1 1 0 0 1 0 2H5V8M9 8v3" />
  </>,
);
const ResizeIcon = line(<path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />);
const ZipIcon = line(
  <>
    <rect x="2.5" y="1.5" width="11" height="13" rx="1.5" />
    <path d="M8 1.5v1M8 4v1M8 6.5v1M7 9h2v2.5H7z" />
  </>,
);
const PathIcon = line(<path d="M6.5 9.5a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.6.6M9.5 6.5a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.6-.6" />);
const FolderIcon = line(<path d="M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.5H13A1.5 1.5 0 0 1 14.5 6v5.5A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z" />);
/** A cog (drawn on a 24-unit grid, stroke matched to the 16-unit icons). */
function GearIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
const NoteIcon = line(<path d="M6 12V3.5l7-1.5V10.5M6 12a2 2 0 1 1-2-2 2 2 0 0 1 2 2zM13 10.5a2 2 0 1 1-2-2 2 2 0 0 1 2 2z" />);
const PlayIcon = solid("M4.5 2.8v10.4a.8.8 0 0 0 1.2.7l8.3-5.2a.8.8 0 0 0 0-1.4L5.7 2.1a.8.8 0 0 0-1.2.7z");
const PauseIcon = solid("M4 2.5h2.6v11H4zM9.4 2.5H12v11H9.4z");
const PrevIcon = solid("M3 2.5h1.6v11H3zM13.5 3.3v9.4a.7.7 0 0 1-1.1.6L5.6 8.6a.7.7 0 0 1 0-1.2l6.8-4.7a.7.7 0 0 1 1.1.6z");
function SparklesIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
      <path d="M6.5 1.5c.35 3.1 1.9 4.65 5 5-3.1.35-4.65 1.9-5 5-.35-3.1-1.9-4.65-5-5 3.1-.35 4.65-1.9 5-5z" />
      <path d="M12.5 9.5c.17 1.5.9 2.23 2.4 2.4-1.5.17-2.23.9-2.4 2.4-.17-1.5-.9-2.23-2.4-2.4 1.5-.17 2.23-.9 2.4-2.4zM12.75 1c.12 1 .6 1.5 1.6 1.6-1 .12-1.48.6-1.6 1.6-.12-1-.6-1.48-1.6-1.6 1-.1 1.48-.6 1.6-1.6z" opacity=".75" />
    </svg>
  );
}

const PipIcon = line(
  <>
    <path d="M14.5 7.5V4A1.5 1.5 0 0 0 13 2.5H3A1.5 1.5 0 0 0 1.5 4v8A1.5 1.5 0 0 0 3 13.5h4" />
    <rect x="9" y="9.5" width="5.5" height="4" rx="1" fill="currentColor" stroke="none" />
  </>,
);
const ExpandIcon = line(<path d="M6 4 10 8l-4 4" />);
const CollapseIcon = line(<path d="M10 4 6 8l4 4" />);
const NextIcon = solid("M11.4 2.5H13v11h-1.6zM2.5 3.3v9.4a.7.7 0 0 0 1.1.6l6.8-4.7a.7.7 0 0 0 0-1.2L3.6 2.7a.7.7 0 0 0-1.1.6z");
