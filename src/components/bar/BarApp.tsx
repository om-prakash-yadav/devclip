import { ClipThumb } from "../ClipThumb";
import { useClipPreview } from "./ClipPreview";
import { Murphy } from "./Murphy";
import { Rover } from "./Rover";
import { EventsButton } from "../Calendar";
import { FocusButton } from "../focus/FocusGrove";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, events } from "../../lib/api";
import type {
  ClipSummary,
  BarLayout,
  BarSize,
  MediaCommand,
  MediaState,
  SelectedItem,
  RewriteMode,
  TextSelectionInfo,
} from "../../lib/types";

/** Per-size metrics: control height, text size, icon size, whether labels fit. */
const METRICS: Record<BarSize, { control: string; text: string; icon: string; art: string; labels: boolean }> = {
  small: { control: "h-6", text: "text-[12px]", icon: "h-3.5 w-3.5", art: "h-5 w-5", labels: false },
  medium: { control: "h-7", text: "text-[13px]", icon: "h-4 w-4", art: "h-6 w-6", labels: true },
  large: { control: "h-9", text: "text-[13px]", icon: "h-[18px] w-[18px]", art: "h-8 w-8", labels: true },
};

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "bmp", "gif", "webp", "tif", "tiff", "ico", "tga", "qoi", "pam", "ppm", "pgm", "pbm", "pnm", "ff", "hdr", "exr"]);

type ActionId = "images" | "zip" | "copy_paths";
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
  if (images.length) {
    out.push({ id: "images", label: "Image tools", icon: <ImageIcon /> });
    if (images.length === items.length) return out;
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
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void invoke("bar_ready").catch(console.error);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const [layout, setLayout] = useState<BarLayout>({ edge: "bottom", size: "medium", pet: false, companion: "murphy" });
  const [selection, setSelection] = useState<SelectedItem[] | null>(null);
  const [media, setMedia] = useState<MediaState | null>(null);
  const [text, setText] = useState<TextSelectionInfo | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [running, setRunning] = useState<ActionId | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const horizontal = layout.edge === "top" || layout.edge === "bottom";
  const m = METRICS[layout.size];

  useEffect(() => {
    void api.getGeneralSettings().then((s) => setLayout({ edge: s.barEdge, size: s.barSize, pet: s.barPet, companion: s.companion })).catch(() => {});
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
      if (id === "images") {
        const images = items.filter((i) => !i.isDir && IMAGE_EXTS.has(i.ext)).map((i) => i.path);
        await api.openPalette({ images });
      } else if (id === "copy_paths") {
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
  const rewrite = async (mode: RewriteMode) => {
    if (rewriting) {
      void api.cancelRewrite();
      return;
    }
    setRewriting(true);
    try {
      const outcome = await api.rewriteSelection(mode);
      if (outcome === "rewritten") showToast("ok", "Rewritten — Ctrl+Z to undo");
      else if (outcome === "unchanged") showToast("ok", "Looks good — nothing to change");
    } catch (err) {
      showToast("error", errorMessage(err));
    } finally {
      setRewriting(false);
    }
  };

  // The edge facing the screen catches a specular highlight, like a glass shelf.
  const edgeLine = {
    bottom: "shadow-[inset_0_1px_0_var(--glass-rim-hi)]",
    top: "shadow-[inset_0_-1px_0_var(--glass-rim-hi)]",
    left: "shadow-[inset_-1px_0_0_var(--glass-rim-hi)]",
    right: "shadow-[inset_1px_0_0_var(--glass-rim-hi)]",
  }[layout.edge];
  const gradient = {
    bottom: "bg-linear-to-b",
    top: "bg-linear-to-t",
    left: "bg-linear-to-l",
    right: "bg-linear-to-r",
  }[layout.edge];
  const items = selection ?? [];
  const actions = suggestions(items);
  const imageOnly = actions.length === 1 && actions[0].id === "images";

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      data-bar-edge={layout.edge}
      data-size={layout.size}
      data-images={imageOnly || undefined}
      className={`fluent-bar relative flex h-full w-full overflow-hidden border-(--glass-rim) bg-(--glass-tint) ${gradient} from-(--glass-sheen) to-transparent font-sans text-zinc-300 ${edgeLine} ${
        m.text
      } ${horizontal ? "flex-row items-center gap-2 px-3" : "flex-col items-center gap-1.5 py-2"}`}
    >
      <RecentClips edge={layout.edge} control={m.control} showToast={showToast} />

      {/* The pets use absolute artwork. Stretch the lane across the bar even
          when there are no selection tools or notifications to size it. */}
      <div
        className={`flex min-h-0 min-w-0 flex-1 self-stretch gap-1 overflow-hidden ${horizontal ? "flex-row items-center" : "flex-col items-center"}`}
      >
        {toast ? (
          <span
            key={toast.key}
            className={`anim-rise flex min-w-0 items-center gap-2 rounded-lg px-2.5 ${m.control} ${
              toast.tone === "ok" ? "bg-emerald-400/10 text-emerald-200" : "bg-rose-400/10 text-rose-200"
            }`}
            data-tip={toast.text}
          >
            <span className="shrink-0">{toast.tone === "ok" ? "✓" : "!"}</span>
            {horizontal && <span className="truncate">{toast.text}</span>}
          </span>
        ) : actions.length > 0 ? (
          <>
            {horizontal && !imageOnly && (
              <span
                key={`sel-${items.length}`}
                className={`anim-rise flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-400/10 px-2.5 font-medium text-sky-200 ${m.control}`}
                data-tip={items.map((i) => i.name).join("\n")}
              >
                <FolderIcon className={m.icon} />
                {describe(items)}
              </span>
            )}
            {actions.map((a, i) => (
              <button
                key={a.id}
                type="button"
                aria-label={a.label}
                data-tip={imageOnly ? "Image tools · " + describe(items) : a.label}
                disabled={running !== null}
                onClick={() => void run(a.id, items)}
                style={{ animationDelay: `${i * 35}ms` }}
                className={`glass-panel glass-hover glass-lift anim-rise flex shrink-0 items-center gap-1.5 rounded-lg px-2 text-zinc-200 ${
                  m.control
                } ${running === a.id ? "bg-(--glass-fill-hover)" : "hover:bg-(--glass-fill-hover)"} ${
                  running && running !== a.id ? "opacity-40" : ""
                }`}
              >
                <span className={`${m.icon} shrink-0 text-zinc-300`}>
                  {running === a.id ? <Spinner /> : a.icon}
                </span>
                {horizontal && (m.labels || imageOnly) && <span className="tool-label whitespace-nowrap">{a.label}</span>}
                {horizontal && imageOnly && <span className="tool-count rounded bg-(--glass-fill-hover) px-1.5 tabular-nums text-(--fluent-highlight)">{items.length}</span>}
              </button>
            ))}
          </>
        ) : text || rewriting ? (
          <RewriteButton
            text={text}
            rewriting={rewriting}
            horizontal={horizontal}
            size={layout.size}
            onClick={(mode) => void rewrite(mode)}
          />
        ) : null}
        {layout.pet && (layout.companion === "rover" ? <Rover horizontal={horizontal} /> : <Murphy horizontal={horizontal} />)}
      </div>

      <IconButton title="Ask screen · Full screen or select area" className={m.control} disabled={capturing}
        onClick={() => {
          setCapturing(true);
          void invoke("open_screen").catch(err => showToast("error", errorMessage(err)))
            .finally(() => setCapturing(false));
        }}>
        <svg viewBox="0 0 24 24" className={m.icon} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/>
          <path d="m12 6 1.6 4.4L18 12l-4.4 1.6L12 18l-1.6-4.4L6 12l4.4-1.6Z"/>
        </svg>
      </IconButton>
      <FocusButton horizontal={horizontal} control={m.control} showToast={showToast} />
      <EventsButton horizontal={horizontal} labels={m.labels} control={m.control} />

      {/* ── Media ── */}
      {media && (
        <MediaControls
          media={media}
          horizontal={horizontal}
          size={layout.size}
          onError={(text) => showToast("error", text)}
        />
      )}

      <IconButton title="Settings" className={m.control} onClick={() => void api.openPalette("settings")}>
        <GearIcon className={m.icon} />
      </IconButton>
    </div>
  );
}

function RecentClips({ edge, control, showToast }: {
  edge: BarLayout["edge"];
  control: string;
  showToast: (tone: Toast["tone"], text: string) => void;
}) {
  const [clips, setClips] = useState<ClipSummary[]>([]);
  const horizontal = edge === "bottom" || edge === "top";
  const preview = useClipPreview(edge, clips);
  const strip = useRef<HTMLDivElement>(null);
  const before = useRef(new Map<string, DOMRect>());

  // Measure before React reorders the keyed buttons. During a second copy,
  // these are the current on-screen positions, including any unfinished slide.
  const updateClips = useCallback((latest: ClipSummary[]) => {
    const buttons = strip.current?.querySelectorAll<HTMLElement>("[data-clip-id]");
    if (buttons && (buttons.length !== latest.length ||
        latest.some((clip, i) => buttons[i]?.dataset.clipId !== String(clip.id)))) {
      before.current.clear();
      buttons.forEach(button => before.current.set(button.dataset.clipId!, button.getBoundingClientRect()));
    }
    setClips(latest);
  }, []);

  useLayoutEffect(() => {
    const old = before.current;
    if (!old.size || !strip.current) return;
    const buttons = Array.from(strip.current.querySelectorAll<HTMLElement>("[data-clip-id]"));
    for (const button of buttons) {
      button.getAnimations().filter(a => a.id === "clip-slide").forEach(a => a.cancel());
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const positions = buttons.map(button => button.getBoundingClientRect());
      buttons.forEach((button, i) => {
        const previous = old.get(button.dataset.clipId!);
        const options = { id: "clip-slide", duration: 380, easing: "cubic-bezier(.22,.85,.25,1)" };
        if (!previous) {
          button.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], options);
          return;
        }
        const dx = previous.left - positions[i].left;
        const dy = previous.top - positions[i].top;
        if (Math.abs(dx) + Math.abs(dy) < 1) return;
        const from = `translate(${dx}px, ${dy}px)`;
        if (i === 0) {
          // Keep the promoted clip legible as it passes over its neighbours.
          const surface = getComputedStyle(button).getPropertyValue("--glass-tint-strong");
          const lift = horizontal ? "0px, -3px" : "3px, 0px";
          button.animate([
            { transform: from, backgroundColor: surface, zIndex: 2 },
            { transform: `translate(${dx * .45}px, ${dy * .45}px) translate(${lift})`, offset: .55, backgroundColor: surface, zIndex: 2 },
            { transform: `translate(${dx * .12}px, ${dy * .12}px)`, backgroundColor: surface, zIndex: 2, offset: .88 },
            { transform: "none", backgroundColor: getComputedStyle(button).backgroundColor, zIndex: 2 },
          ], options);
        } else {
          button.animate([
            { transform: from, opacity: 1 },
            { opacity: .55, offset: .5 },
            { transform: "none", opacity: 1 },
          ], options);
        }
      });
    }
    old.clear();
  }, [clips, horizontal]);
  const [feedback, setFeedback] = useState<{ id: number; text: string }>();
  const [flying, setFlying] = useState<number>();
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    let revision = 0;
    let retry: number | undefined;
    const refresh = async (attempt = 0) => {
      const current = ++revision;
      try {
        const latest = await api.searchClips("", 3);
        if (live && current === revision) updateClips(latest);
      } catch {
        // The bar can mount while Tauri is still opening the database.
        if (live && current === revision && attempt < 4)
          retry = window.setTimeout(() => void refresh(attempt + 1), 300);
      }
    };
    const listener = events.onClipsChanged(() => void refresh());
    void listener.then(() => { if (live) void refresh(); });
    return () => {
      live = false;
      window.clearTimeout(timer.current);
      window.clearTimeout(retry);
      void listener.then((off) => off());
    };
  }, [updateClips]);

  async function send(clip: ClipSummary, button: HTMLButtonElement, copyOnly: boolean) {
    if (flying !== undefined) return;
    const box = button.getBoundingClientRect();
    const origin = [box.x + box.width / 2, box.y + box.height / 2].map(n => Math.round(n * devicePixelRatio));
    setFlying(clip.id);
    setFeedback(undefined);
    window.clearTimeout(timer.current);
    try {
      let pasted = false;
      if (copyOnly) await api.copyClip(clip.id);
      else pasted = await invoke<boolean>("bar_paste", {
        id: clip.id, origin,
        label: clip.isSensitive ? "••••••" : clip.kind === "image" ? "Image" : clip.preview,
        motion: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      setFeedback({ id: clip.id, text: pasted ? "Pasted" : "Copied" });
      if (clip.kind === "image" && !pasted && !copyOnly) {
        showToast("ok", "Image copied. Click the input and press Ctrl+V.");
      }
      timer.current = window.setTimeout(() => setFeedback(undefined), 1100);
    } catch (error) { showToast("error", errorMessage(error)); }
    finally { setFlying(undefined); }
  }

  return (
    <div ref={strip} role="group" aria-label="Recent clipboard items"
      data-direction={horizontal ? "row" : "column"}
      className={`clip-strip flex shrink-0 items-center ${horizontal ? "max-w-[36%]" : "flex-col"}`}>
      <IconButton title="Clipboard history (Ctrl+Shift+V)" className={control} onClick={() => void api.openPalette()}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
          <rect x="7" y="2" width="6" height="4" rx="1.5" />
          <path d="M7 4H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M7 10h6m-6 4h4" />
        </svg>
      </IconButton>
      {clips.map((clip, index) => {
        const label = clip.isSensitive ? "Sensitive item" : clip.preview || "Image";
        const done = feedback?.id === clip.id ? feedback.text : undefined;
        return (
          <button type="button" key={clip.id} data-clip-id={clip.id}
            aria-description="Click to paste. Shift-click to copy."
            onPointerEnter={e => { if (e.pointerType !== "touch") preview.open(clip, e.currentTarget); }}
            onPointerLeave={preview.close} onPointerCancel={preview.close} onPointerDown={preview.close}
            aria-label={`Paste item ${index + 1} · ${label}`} data-flying={flying === clip.id || undefined}
            onMouseDown={e => e.preventDefault()}
            onClick={e => void send(clip, e.currentTarget, e.shiftKey)}
            className="recent-clip glass-hover flex min-w-0 items-center justify-center bg-(--glass-fill) hover:bg-(--glass-fill-hover)">
            <span className="clip-mark pointer-events-none" data-confirmed={!!done}>
              {clip.isSensitive ? <span aria-hidden>•••</span> : <ClipThumb clip={clip} size="sm" />}
              <span className="clip-check" aria-hidden>✓</span>
            </span>
            {horizontal && <span className="truncate text-zinc-100">{label}</span>}
            {done && <span className="sr-only" role="status">{done}</span>}
          </button>
        );
      })}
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
  onClick: (mode: RewriteMode) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const m = METRICS[size];
  const tools = [
    { mode: "shorten", label: "Shorten", glyph: "Aa" },
    { mode: "professional", label: "Professional", glyph: "T" },
    { mode: "bullets", label: "Bullet points", glyph: "\u2637" },
  ] as const;
  const tooLong = !rewriting && !!text?.tooLong;
  const words = text ? `${text.words} word${text.words === 1 ? "" : "s"}` : "";
  const title = rewriting
    ? "Stop rewriting"
    : tooLong
      ? "Too much text: select at most 6,000 characters"
      : `Rewrite with AI: fixes spelling and grammar and improves clarity (${words})`;
  return (
    <>
    <button
      type="button"
      aria-label={title}
      data-tip={title}
      disabled={tooLong}
      onClick={() => { setExpanded(false); onClick("polish"); }}
      className={`glass-hover glass-lift anim-rise group relative flex shrink-0 items-center gap-1.5 overflow-hidden rounded-lg px-2.5 font-medium text-violet-100 shadow-[inset_0_1px_0_var(--glass-rim-hi)] ring-1 ring-inset disabled:opacity-40 ${
        m.control
      } ${
        rewriting
          ? "bg-violet-500/20 ring-violet-300/40"
          : "bg-gradient-to-r from-violet-500/20 to-sky-500/15 ring-violet-400/30 hover:from-violet-500/30 hover:to-sky-500/25 hover:ring-violet-300/50"
      }`}
    >
      {rewriting && <span aria-hidden className="rw-bar-glow" />}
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
    {!rewriting && !tooLong && (
      <button
        type="button"
        aria-expanded={expanded}
        aria-label="More writing tools"
        data-tip={expanded ? "Hide writing tools" : "More writing tools"}
        onClick={() => setExpanded(!expanded)}
        className={`glass-hover glass-lift aspect-square shrink-0 rounded-lg text-zinc-200 hover:bg-(--glass-fill-hover) ${m.control}`}
      >
        {expanded ? "\u00d7" : "\u22ef"}
      </button>
    )}
    {expanded && !rewriting && !tooLong && tools.map(({ mode, label, glyph }) => (
      <button
        type="button"
        key={mode}
        data-tip={label} data-tip-detail="Replace selected text using AI"
        aria-label={label}
        onClick={() => { setExpanded(false); onClick(mode); }}
        className={`glass-hover glass-panel anim-rise shrink-0 rounded-lg text-zinc-100 ${m.control} ${horizontal && m.labels ? "px-2" : "aspect-square"}`}
      >
        {horizontal && m.labels ? label : glyph}
      </button>
    ))}
    </>
  );
}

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
  const title = media.title || media.app;
  const label = [title, media.artist, media.app !== title && media.app].filter(Boolean).join(" · ");
  const timeline = media.positionMs !== null && !!media.durationMs;
  const send = async (command: MediaCommand) => {
    try { await api.mediaControl(command); }
    catch (error) { onError(errorMessage(error)); }
  };

  return (
    <div role="group" aria-label={"Now playing · " + label}
      className={`media-panel anim-rise flex shrink-0 items-center ${horizontal ? "flex-row" : "flex-col"}`}>
      <div className="media-info" data-tip={title} data-tip-detail={media.artist}
        data-player={media.app} data-playing={media.playing} aria-label={label}>
        <span className={`media-art ${m.art}`}>
          <NoteIcon className="size-3.5" />
          {media.thumb && <img src={media.thumb} alt="" draggable={false}
            onLoad={e => { e.currentTarget.hidden = false; }}
            onError={e => { e.currentTarget.hidden = true; }}
            className="absolute inset-0 size-full object-cover" />}
        </span>
        {horizontal && (
          <div className="media-caption">
            {timeline ? (
              <Timeline key={JSON.stringify([media.app, title, media.artist, media.durationMs])}
                media={media} onError={onError} />
            ) : (
              <TrackName media={media} />
            )}
          </div>
        )}
      </div>
      {media.canPrevious && (
        <IconButton title="Previous track" className={m.control} onClick={() => void send("previous")}>
          <PrevIcon className={m.icon} />
        </IconButton>
      )}
      <IconButton title={media.playing ? "Pause" : "Play"} className={`media-play ${m.control}`}
        disabled={!media.canPlayPause} onClick={() => void send("play_pause")}>
        <span key={String(media.playing)} className={`anim-pop ${m.icon}`}>
          {media.playing ? <PauseIcon className="size-full" /> : <PlayIcon className="size-full" />}
        </span>
      </IconButton>
      {media.canNext && (
        <IconButton title="Next track" className={m.control} onClick={() => void send("next")}>
          <NextIcon className={m.icon} />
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
function usePlaybackPosition(media: MediaState): [number, (ms: number) => void] {
  const base = useRef<{ media: MediaState; pos: number; at: number } | null>(null);
  if (base.current?.media !== media) {
    base.current = { media, pos: media.positionMs ?? 0, at: performance.now() };
  }
  const [, rerender] = useState(0);
  const playing = media.playing && media.positionMs !== null;

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => rerender((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [playing]);

  const { pos, at } = base.current;
  const now = pos + (playing ? (performance.now() - at) * media.rateMilli / 1000 : 0);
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

function TrackName({ media }: { media: MediaState }) {
  return <span className="media-title flex items-baseline gap-1.5">
    <span className="truncate">{media.title || media.app}</span>
    {media.artist && <span className="media-artist truncate">{media.artist}</span>}
  </span>;
}

function Timeline({ media, onError }: { media: MediaState; onError: (text: string) => void }) {
  const duration = media.durationMs!;
  const [position, setPosition] = usePlaybackPosition(media);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const shown = drag ?? position;
  const preview = drag ?? hover;
  const ratio = (ms: number) => Math.max(0, Math.min(1, ms / duration));
  const request = useRef(0);

  async function seek(ms: number) {
    const seq = ++request.current;
    const before = performance.now();
    setPosition(ms);
    try { await api.mediaControl({ seek: Math.round(ms) }); }
    catch (error) {
      if (seq !== request.current) return;
      setPosition(position + (media.playing ? (performance.now() - before) * media.rateMilli / 1000 : 0));
      onError(errorMessage(error));
    }
  }

  return (
    <div className="media-timeline" data-dragging={drag !== null}>
      {preview === null ? <TrackName media={media} /> : (
        <span className="media-title media-times tabular-nums">
          <span>{formatTime(preview)}</span><span>{formatTime(duration)}</span>
        </span>
      )}
      <div className="media-track" onPointerLeave={() => setHover(null)}
        onPointerMove={e => {
          const box = e.currentTarget.getBoundingClientRect();
          const time = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * duration;
          setHover(media.canSeek ? time : position);
        }}>
        <div className="media-rail">
          <span className="media-fill" style={{ transform: `scaleX(${ratio(shown)})` }} />
          {media.canSeek && preview !== null && <span className="media-dot" style={{ left: ratio(preview) * 100 + "%" }} />}
        </div>
        {media.canSeek && (
          <input type="range" aria-label="Seek" min={0} max={duration} step={1}
            value={Math.round(shown)} aria-valuetext={formatTime(shown) + " of " + formatTime(duration)}
            onPointerDown={e => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag(position);
            }}
            onChange={e => {
              const ms = e.currentTarget.valueAsNumber;
              if (drag === null) void seek(ms);
              else setDrag(ms);
            }}
            onPointerUp={e => {
              if (drag !== null) void seek(e.currentTarget.valueAsNumber);
              setDrag(null);
            }}
            onLostPointerCapture={() => setDrag(null)}
            onPointerCancel={() => { setDrag(null); setHover(null); }}
            onKeyDown={e => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              void seek(Math.min(duration, Math.max(0, position + (e.key === "ArrowRight" ? 5000 : -5000))));
            }}
          />
        )}
      </div>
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
      data-tip={title.split(" · ")[0]}
      data-tip-detail={title.split(" · ")[1]}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`glass-hover glass-lift flex aspect-square shrink-0 items-center justify-center rounded-lg text-zinc-300 [--spot-size:80px] hover:bg-(--glass-fill-hover) hover:text-zinc-50 active:bg-(--glass-fill-press) disabled:opacity-30 disabled:hover:bg-transparent ${className}`}
    >
      {children}
    </button>
  );
}

function Spinner() {
  return (
    <svg viewBox="0 0 16 16" className="h-full w-full animate-spin" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" className="stroke-accent" strokeWidth="2" strokeLinecap="round" />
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

const ImageIcon = line(
  <>
    <rect x="1.5" y="2" width="13" height="12" rx="2" />
    <circle cx="5.5" cy="6" r="1.2" />
    <path d="m2 12 3-3 2 2 4-4 3.5 3.5" />
  </>,
);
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

const NextIcon = solid("M11.4 2.5H13v11h-1.6zM2.5 3.3v9.4a.7.7 0 0 0 1.1.6l6.8-4.7a.7.7 0 0 0 0-1.2L3.6 2.7a.7.7 0 0 0-1.1.6z");
