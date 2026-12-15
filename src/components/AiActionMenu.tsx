import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { orderedActions, type ActionDef } from "../lib/actions";
import type { AiAction, ClipSummary } from "../lib/types";
import { LockIcon, SparkleIcon } from "./icons";

interface AiActionMenuProps {
  /** Clips the action will run on (marked clips, or the selected one). */
  targets: ClipSummary[];
  onRun: (action: AiAction, options: { customPrompt?: string; sendSecretsUnmasked: boolean }) => void;
  onClose: () => void;
}

export function AiActionMenu({ targets, onRun, onClose }: AiActionMenuProps) {
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const [customMode, setCustomMode] = useState(false);
  const [customPrompt, setCustomPrompt] = useState("");
  const [sendUnmasked, setSendUnmasked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasSecrets = targets.some((t) => t.isSensitive);
  const actions = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = orderedActions(targets.length === 1 ? targets[0].contentType : undefined);
    return q ? all.filter((a) => a.label.toLowerCase().includes(q)) : all;
  }, [filter, targets]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [customMode]);
  useEffect(() => setIndex(0), [filter]);

  const choose = (action: ActionDef | undefined) => {
    if (!action) return;
    if (action.id === "custom") {
      setCustomMode(true);
      return;
    }
    onRun(action.id, { sendSecretsUnmasked: sendUnmasked });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.altKey && e.key.toLowerCase() === "u" && hasSecrets) {
      e.preventDefault();
      setSendUnmasked((v) => !v);
      return;
    }
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        if (customMode) setCustomMode(false);
        else onClose();
        return;
      case "Tab":
        e.preventDefault();
        onClose();
        return;
      case "Enter":
        e.preventDefault();
        if (customMode) {
          if (customPrompt.trim()) onRun("custom", { customPrompt, sendSecretsUnmasked: sendUnmasked });
        } else {
          choose(actions[index]);
        }
        return;
    }
    if (customMode) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, actions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    }
  };

  const targetLabel = targets.length === 1 ? "selected clip" : `${targets.length} marked clips`;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-zinc-800/80 px-4 py-2.5">
        <SparkleIcon className="h-3.5 w-3.5 shrink-0 text-violet-300" />
        <input
          ref={inputRef}
          value={customMode ? customPrompt : filter}
          onChange={(e) => (customMode ? setCustomPrompt(e.target.value) : setFilter(e.target.value))}
          onKeyDown={onKeyDown}
          placeholder={customMode ? `Ask about the ${targetLabel}…` : "AI actions…"}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
        />
        <span className="shrink-0 text-[11px] text-zinc-600">{targetLabel}</span>
      </div>

      {customMode ? (
        <div className="flex-1 px-4 py-3 text-[12px] text-zinc-500">
          Type your instruction and press <Kbd>↵</Kbd>. <Kbd>Esc</Kbd> goes back.
          <p className="mt-2 text-zinc-600">e.g. “write a unit test for this”, “translate to Python”, “summarize”.</p>
        </div>
      ) : (
        <ul className="scroll-thin flex-1 overflow-y-auto p-1.5" role="listbox" aria-label="AI actions">
          {actions.map((action, i) => {
            const suggested = targets.length === 1 && action.suggestedFor.includes(targets[0].contentType);
            return (
              <li
                key={action.id}
                role="option"
                aria-selected={i === index}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(action)}
                className={`flex flex-col rounded-lg px-3 py-2 ${i === index ? "bg-zinc-800/80 ring-1 ring-inset ring-zinc-700/60" : ""}`}
              >
                <span className="flex items-center gap-2 text-[13px] text-zinc-100">
                  {action.label}
                  {suggested && (
                    <span className="rounded bg-violet-400/10 px-1.5 text-[10px] text-violet-300 ring-1 ring-inset ring-violet-400/20">
                      suggested
                    </span>
                  )}
                </span>
                <span className="text-[11px] text-zinc-500">{action.hint}</span>
              </li>
            );
          })}
          {actions.length === 0 && <li className="px-3 py-2 text-[12px] text-zinc-500">No matching actions</li>}
        </ul>
      )}

      {hasSecrets && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setSendUnmasked((v) => !v)}
          className={`mx-3 mb-3 flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-[11px] ring-1 ring-inset ${
            sendUnmasked
              ? "bg-rose-400/10 text-rose-200 ring-rose-400/30"
              : "bg-amber-400/5 text-amber-300/90 ring-amber-400/15"
          }`}
        >
          <LockIcon />
          <span className="flex-1">
            {sendUnmasked
              ? "Secrets will be sent UNMASKED to cloud providers for this request."
              : "Secret Guard: detected secrets are masked before anything leaves your machine."}
          </span>
          <Kbd>Alt+U</Kbd>
        </button>
      )}
    </div>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded border border-zinc-700/80 bg-zinc-800/80 px-1 font-sans text-[10px] text-zinc-300">{children}</kbd>
  );
}
