import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import type { AiRun } from "../hooks/useAiRun";
import { actionLabel } from "../lib/actions";
import { copyableText, Markdown } from "../lib/markdown";
import { LockIcon, SparkleIcon } from "./icons";
import { PROVIDERS } from "../lib/providers";

interface AiResultViewProps {
  run: AiRun;
  /** Paste (or just copy) text into the previously focused app. */
  onOutput: (text: string, paste: boolean) => void;
  onBack: () => void;
  onOpenActions: () => void;
  onOpenSettings: () => void;
}

export function AiResultView({ run, onOutput, onBack, onOpenActions, onOpenSettings }: AiResultViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const busy = run.status === "starting" || run.status === "streaming";
  const table = run.action === "excel";
  const plain = run.action === "draft_reply" || run.action === "translate";
  const result = useMemo(() => table ? run.text : plain ? run.text.trim() : copyableText(run.text), [table, plain, run.text]);
  const codeOnly = !table && result !== run.text.trim();

  useEffect(() => {
    rootRef.current?.focus();
  }, [run.requestId]);

  // Follow the stream unless the user scrolled up to read.
  useEffect(() => {
    const el = bodyRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [run.text]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        onBack();
        break;
      case "Tab":
        e.preventDefault();
        onOpenActions();
        break;
      case "Enter":
        e.preventDefault();
        if (!busy && result) onOutput(result, !e.shiftKey);
        break;
      default:
        if ((e.ctrlKey || e.metaKey) && e.key === ",") {
          e.preventDefault();
          onOpenSettings();
        }
    }
  };

  const providerLabel = run.provider ? PROVIDERS[run.provider].label : null;

  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col outline-none">
      <div className="glass-divider flex shrink-0 items-center gap-2 border-b px-4 py-3 text-[12px]">
        <SparkleIcon className={`h-3.5 w-3.5 text-violet-300 ${busy ? "animate-pulse" : ""}`} />
        <span className="font-medium text-zinc-100">{actionLabel(run.action)}</span>
        {providerLabel && (
          <span className="ml-auto truncate text-[11px] text-zinc-500" data-tip={run.model}>
            {providerLabel} · {run.model}
          </span>
        )}
      </div>

      {(run.notice || run.maskedSecrets > 0) && (
        <div className="glass-divider anim-rise flex shrink-0 flex-col gap-1 border-b px-4 py-2 text-[11px]">
          {run.notice && <span className="text-sky-300/90">{run.notice}</span>}
          {run.maskedSecrets > 0 && (
            <span className="flex items-center gap-1.5 text-amber-300/90">
              <LockIcon className="h-3 w-3" />
              {run.maskedSecrets} secret{run.maskedSecrets === 1 ? "" : "s"} masked before sending
            </span>
          )}
        </div>
      )}

      <div
        ref={bodyRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="scroll-thin selectable min-h-0 flex-1 overflow-y-auto px-4 py-3"
      >
        {!run.text ? busy && <ThinkingDots /> : table ? (
          <table className="w-full border-collapse text-left text-xs text-zinc-100">
            <caption className="pb-2 text-left text-zinc-300">Review before pasting into Excel</caption>
            <tbody>
              {run.text.split(/\r?\n/).map((row, i) => (
                <tr key={i} className="even:bg-(--glass-fill)">
                  {row.split("\t").map((cell, j) => {
                    const Cell = i === 0 ? "th" : "td";
                    return <Cell key={j} className="glass-divider min-w-24 border px-3 py-2 align-top [overflow-wrap:anywhere]">{cell}</Cell>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : plain ? (
          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{run.text}</p>
        ) : <Markdown source={run.text} />}
        {run.status === "error" && (
          <div className="anim-rise mt-2 rounded-xl bg-rose-400/10 px-3 py-2 text-[12px] text-rose-200 ring-1 ring-inset ring-rose-400/25">
            {run.error}
          </div>
        )}
        {run.status === "cancelled" && <p className="mt-2 text-[11px] text-zinc-500">Cancelled.</p>}
      </div>

      <div className="glass-divider flex shrink-0 items-center gap-2 border-t px-4 py-2 text-[11px]">
        <button
          type="button"
          disabled={busy || !result}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onOutput(result, false)}
          className="glass-hover glass-lift rounded-full bg-accent px-3 py-1 font-medium text-[#fff] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_4px_12px_-4px_var(--color-accent)] hover:bg-accent-hover disabled:opacity-40 disabled:shadow-none"
        >
          {table ? "Copy for Excel" : codeOnly ? "Copy Code" : "Copy Result"}
        </button>
        {table && result && !busy && (
          <button type="button" onClick={() => onOutput(result, true)}
            className="glass-panel glass-hover rounded-full px-3 py-1 text-zinc-100">Paste table</button>
        )}
        {codeOnly && (
          <button
            type="button"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onOutput(run.text.trim(), false)}
            className="glass-panel glass-hover glass-lift rounded-full px-3 py-1 text-zinc-200 hover:bg-(--glass-fill-hover) disabled:opacity-40"
          >
            Copy All
          </button>
        )}
        <span className="ml-auto text-zinc-500">
          {busy ? "Esc to cancel" : table ? "Esc back" : "↵ paste · ⇧↵ copy · Tab actions · Esc back"}
        </span>
      </div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <div className="flex gap-1 py-2" aria-label="Thinking">
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent/80" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </div>
  );
}
