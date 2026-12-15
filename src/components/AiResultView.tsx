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
  const result = useMemo(() => copyableText(run.text), [run.text]);
  const codeOnly = result !== run.text.trim();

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
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800/80 px-4 py-2.5 text-[12px]">
        <SparkleIcon className={`h-3.5 w-3.5 text-violet-300 ${busy ? "animate-pulse" : ""}`} />
        <span className="font-medium text-zinc-100">{actionLabel(run.action)}</span>
        {providerLabel && (
          <span className="ml-auto truncate text-[11px] text-zinc-500" title={run.model}>
            {providerLabel} · {run.model}
          </span>
        )}
      </div>

      {(run.notice || run.maskedSecrets > 0) && (
        <div className="flex shrink-0 flex-col gap-1 border-b border-zinc-800/80 px-4 py-2 text-[11px]">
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
        {run.text ? <Markdown source={run.text} /> : busy && <ThinkingDots />}
        {run.status === "error" && (
          <div className="mt-2 rounded-md bg-rose-400/10 px-3 py-2 text-[12px] text-rose-200 ring-1 ring-inset ring-rose-400/20">
            {run.error}
          </div>
        )}
        {run.status === "cancelled" && <p className="mt-2 text-[11px] text-zinc-500">Cancelled.</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-zinc-800/80 px-4 py-2 text-[11px]">
        <button
          type="button"
          disabled={busy || !result}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onOutput(result, false)}
          className="rounded-md bg-zinc-100 px-2.5 py-1 font-medium text-zinc-900 hover:bg-white disabled:opacity-40"
        >
          {codeOnly ? "Copy Code" : "Copy Result"}
        </button>
        {codeOnly && (
          <button
            type="button"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onOutput(run.text.trim(), false)}
            className="rounded-md px-2 py-1 text-zinc-300 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-800 disabled:opacity-40"
          >
            Copy All
          </button>
        )}
        <span className="ml-auto text-zinc-500">
          {busy ? "Esc to cancel" : "↵ paste · ⇧↵ copy · Tab actions · Esc back"}
        </span>
      </div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <div className="flex gap-1 py-2" aria-label="Thinking">
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-500" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </div>
  );
}
