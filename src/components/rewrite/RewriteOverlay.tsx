import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { events } from "../../lib/api";
import type { RewriteOverlayEvent } from "../../lib/types";

type Phase = "thinking" | "applying" | "done" | "unchanged" | "error" | "cancelled";
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Run {
  id: number;
  rects: Box[];
  pillBelow: boolean;
  phase: Phase;
  /** What the AI has written so far. */
  stream: string;
  message: string;
}

// Keep the last line in sync with the native paste and overlay hide timers.
const MAX_RIPPLE_MS = 170;
const SPARK_COLORS = ["#c4b5fd", "#80ebff", "#ffc2ed", "#fff4ce"];

/**
 * Click-through window laid over text being rewritten in another app. The
 * backend sizes it to the selection plus margins and drives it with
 * `rewrite-overlay` events.
 */
export function RewriteOverlay() {
  const [run, setRun] = useState<Run | null>(null);

  useEffect(() => {
    const unlisten = events.onRewriteOverlay((e: RewriteOverlayEvent) => {
      setRun((prev) => {
        if (e.kind === "start") {
          return {
            id: e.id,
            rects: e.rects.map(([x, y, w, h]) => ({ x: x / e.scale, y: y / e.scale, w: w / e.scale, h: h / e.scale })),
            pillBelow: e.pillBelow,
            phase: "thinking",
            stream: "",
            message: "",
          };
        }
        if (!prev || prev.id !== e.id) return prev;
        switch (e.kind) {
          case "delta":
            return { ...prev, stream: prev.stream + e.text };
          case "applying":
            return { ...prev, phase: "applying" };
          case "done":
            return { ...prev, phase: e.changed ? "done" : "unchanged" };
          case "error":
            return { ...prev, phase: "error", message: e.message };
          case "cancelled":
            return { ...prev, phase: "cancelled" };
        }
      });
    });
    return () => void unlisten.then((f) => f());
  }, []);

  if (!run || run.rects.length === 0) return null;
  return <Scene key={run.id} run={run} />;
}

function Scene({ run }: { run: Run }) {
  const union = useMemo(() => {
    const left = Math.min(...run.rects.map((r) => r.x));
    const top = Math.min(...run.rects.map((r) => r.y));
    const right = Math.max(...run.rects.map((r) => r.x + r.w));
    const bottom = Math.max(...run.rects.map((r) => r.y + r.h));
    return { x: left, y: top, w: right - left, h: bottom - top };
  }, [run.rects]);

  // Sparkles sit on the edges of the selected lines; positions are fixed per run.
  const sparks = useMemo(() => {
    let seed = run.id * 9301 + 49297;
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const count = Math.min(20, 5 + Math.ceil(union.w / 85) + run.rects.length);
    return Array.from({ length: count }, (_, i) => {
      const r = run.rects[Math.floor(i * run.rects.length / count)];
      const top = rand() > 0.5;
      const direction = top ? -1 : 1;
      return {
        x: r.x + ((i * 0.618 + rand() * 0.14) % 1) * r.w,
        y: top ? r.y - 3 : r.y + r.h + 3,
        size: i % 3 ? 7 + rand() * 4 : 13 + rand() * 4,
        delay: rand() * 1550,
        dx: (rand() - 0.5) * 20,
        dy: direction * (12 + rand() * 24),
      };
    });
  }, [run.id, run.rects, union.w]);

  const working = run.phase === "thinking" || run.phase === "applying";
  const stagger = Math.min(58, MAX_RIPPLE_MS / Math.max(1, run.rects.length - 1));
  const pillLeft = Math.max(8, Math.min(union.x - 4, window.innerWidth - 320));
  const pillStyle: CSSProperties = run.pillBelow
    ? { left: pillLeft, top: union.y + union.h + 12 }
    : { left: pillLeft, bottom: window.innerHeight - union.y + 12 };

  return (
    <div className="pointer-events-none fixed inset-0 select-none font-sans">
      {run.rects.map((r, i) => (
        <div
          key={i}
          className="rw-line"
          data-phase={run.phase}
          style={
            {
              left: r.x - 3,
              top: r.y - 2,
              width: r.w + 6,
              height: r.h + 4,
              "--d": `${i * stagger}ms`,
            } as CSSProperties
          }
        >
          {working && <span className="rw-comet" aria-hidden />}
        </div>
      ))}

      {(working || run.phase === "done") &&
        sparks.map((s, i) => (
          <Sparkle
            key={i}
            className={run.phase === "done" ? "rw-spark rw-spark-burst" : "rw-spark"}
            style={
              {
                left: s.x - s.size / 2,
                top: s.y - s.size / 2,
                width: s.size,
                height: s.size,
                color: SPARK_COLORS[i % SPARK_COLORS.length],
                "--delay": `${run.phase === "done" ? i * 12 : -s.delay}ms`,
                "--dx": `${s.dx}px`,
                "--dy": `${s.dy}px`,
              } as CSSProperties
            }
          />
        ))}

      <div className="rw-pill" data-streaming={!!run.stream} data-phase={run.phase} style={pillStyle}>
        <PillContent run={run} />
      </div>
    </div>
  );
}

function PillContent({ run }: { run: Run }) {
  switch (run.phase) {
    case "thinking": {
      const tail = run.stream.replace(/\s+/g, " ").trim().slice(-52);
      return (
        <>
          <Sparkle className="rw-pill-icon h-3.5 w-3.5 shrink-0 text-violet-300" />
          <span className="shrink-0 font-medium text-zinc-100">
            Rewriting
            <span className="rw-dot">.</span>
            <span className="rw-dot" style={{ animationDelay: "160ms" }}>
              .
            </span>
            <span className="rw-dot" style={{ animationDelay: "320ms" }}>
              .
            </span>
          </span>
          {tail && <span className="rw-ticker min-w-0 text-zinc-400"><span>{tail}</span></span>}
        </>
      );
    }
    case "applying":
      return (
        <>
          <Sparkle className="rw-pill-icon h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="font-medium text-zinc-100">Applying</span>
        </>
      );
    case "done":
      return (
        <>
          <Check className="rw-check h-3.5 w-3.5 shrink-0" />
          <span className="font-medium text-zinc-100">Rewritten</span>
          <span className="text-zinc-500">·</span>
          <span className="text-zinc-400">Ctrl+Z to undo</span>
        </>
      );
    case "unchanged":
      return (
        <>
          <Check className="rw-check h-3.5 w-3.5 shrink-0" />
          <span className="font-medium text-zinc-100">Looks good</span>
          <span className="text-zinc-400">— nothing to change</span>
        </>
      );
    case "error":
      return (
        <>
          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-rose-400/20 text-[10px] font-bold text-rose-300">
            !
          </span>
          <span className="line-clamp-2 text-rose-100">{run.message}</span>
        </>
      );
    case "cancelled":
      return <span className="text-zinc-400">Cancelled</span>;
  }
}

function Sparkle({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 16 16" className={className} style={style} fill="currentColor" aria-hidden>
      <path d="M8 0c.4 3.9 2.1 5.6 6 6-3.9.4-5.6 2.1-6 6-.4-3.9-2.1-5.6-6-6 3.9-.4 5.6-2.1 6-6z" transform="translate(0 2)" />
    </svg>
  );
}

function Check({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
}
