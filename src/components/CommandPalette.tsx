import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAiRun } from "../hooks/useAiRun";
import { useDebounced } from "../hooks/useDebounced";
import { api, errorMessage, events } from "../lib/api";
import type { AiAction, ClipSummary } from "../lib/types";
import { AiActionMenu } from "./AiActionMenu";
import { AiResultView } from "./AiResultView";
import { HistoryList } from "./HistoryList";
import { SearchIcon } from "./icons";
import { PreviewPane } from "./PreviewPane";
import { SemanticStatus } from "./SemanticStatus";
import { SettingsModal } from "./SettingsModal";

const SEARCH_DEBOUNCE_MS = 60;
const PAGE_JUMP = 8;

/** What the right-hand pane shows. */
type Pane = "preview" | "actions" | "result";

export function CommandPalette() {
  const [query, setQuery] = useState("");
  const [clips, setClips] = useState<ClipSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** Clips marked for multi-clip AI actions (kept across searches). */
  const [marked, setMarked] = useState<Map<number, ClipSummary>>(new Map());
  const [revealed, setRevealed] = useState(false);
  const [pane, setPane] = useState<Pane>("preview");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const ai = useAiRun();

  const inputRef = useRef<HTMLInputElement>(null);
  const queryRef = useRef(query);
  const requestSeq = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);
  const debouncedQuery = useDebounced(query, SEARCH_DEBOUNCE_MS);

  queryRef.current = query;

  // Selection is tracked by id so it survives list refreshes from new copies.
  const foundIndex = clips.findIndex((c) => c.id === selectedId);
  const selectedIndex = foundIndex === -1 ? 0 : foundIndex;
  const selected = clips[selectedIndex] ?? null;

  const flash = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const refresh = useCallback(
    async (q: string) => {
      const seq = ++requestSeq.current;
      try {
        const results = await api.searchClips(q);
        if (seq === requestSeq.current) setClips(results);
      } catch (err) {
        if (seq === requestSeq.current) flash(errorMessage(err));
      }
    },
    [flash],
  );

  useEffect(() => {
    void refresh(debouncedQuery);
  }, [debouncedQuery, refresh]);

  const focusSearch = useCallback(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const backToList = useCallback(() => {
    ai.cancel();
    setPane("preview");
    focusSearch();
  }, [ai, focusSearch]);

  useEffect(() => {
    const unlisteners = [
      events.onClipsChanged(() => void refresh(queryRef.current)),
      events.onPaletteShown(() => {
        ai.reset();
        setPane("preview");
        setSettingsOpen(false);
        setQuery("");
        setSelectedId(null);
        setMarked(new Map());
        setRevealed(false);
        void refresh("");
        inputRef.current?.focus();
      }),
      events.onOpenSettings(() => setSettingsOpen(true)),
    ];
    return () => {
      for (const p of unlisteners) void p.then((unlisten) => unlisten());
    };
    // ai.reset is a stable callback, so it is safe to omit from the deps.
  }, [refresh]);

  // Never leave a secret revealed when moving to another clip.
  useEffect(() => setRevealed(false), [selected?.id]);

  const select = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(index, clips.length - 1));
      setSelectedId(clips[clamped]?.id ?? null);
    },
    [clips],
  );

  const toggleMark = useCallback((clip: ClipSummary | null) => {
    if (!clip) return;
    setMarked((prev) => {
      const next = new Map(prev);
      if (next.has(clip.id)) next.delete(clip.id);
      else next.set(clip.id, clip);
      return next;
    });
  }, []);

  const paste = useCallback(
    async (clip: ClipSummary | null, mode: "paste" | "copy") => {
      if (!clip) return;
      try {
        await (mode === "paste" ? api.pasteClip(clip.id) : api.copyClip(clip.id));
      } catch (err) {
        flash(errorMessage(err));
      }
    },
    [flash],
  );

  const remove = useCallback(
    async (clip: ClipSummary | null) => {
      if (!clip) return;
      // Move selection to the neighbour before the row disappears.
      const next = clips[selectedIndex + 1] ?? clips[selectedIndex - 1] ?? null;
      try {
        await api.deleteClip(clip.id);
        setSelectedId(next?.id ?? null);
        setMarked((prev) => {
          if (!prev.has(clip.id)) return prev;
          const m = new Map(prev);
          m.delete(clip.id);
          return m;
        });
        await refresh(queryRef.current);
      } catch (err) {
        flash(errorMessage(err));
      }
    },
    [clips, selectedIndex, refresh, flash],
  );

  /** Marked clips (oldest first) if any, otherwise the selected clip. AI works on text only. */
  const actionTargets: ClipSummary[] = (
    marked.size > 0 ? [...marked.values()].sort((a, b) => a.createdAt - b.createdAt) : selected ? [selected] : []
  ).filter((c) => c.kind === "text");

  const togglePin = useCallback(
    async (clip: ClipSummary | null) => {
      if (!clip) return;
      try {
        const pinned = await api.togglePin(clip.id);
        flash(pinned ? "Pinned — kept forever, shown first on the bar" : "Unpinned");
      } catch (err) {
        flash(errorMessage(err));
      }
    },
    [flash],
  );

  const runAction = useCallback(
    async (action: AiAction, options: { customPrompt?: string; sendSecretsUnmasked: boolean }) => {
      let ids = actionTargets.map((c) => c.id);
      if (action === "diff" && ids.length !== 2) {
        // "Last 2 copies": the two most recent clips, older first.
        const recent = await api.searchClips("", 2).catch(() => [] as ClipSummary[]);
        if (recent.length < 2) {
          flash("Need at least two clips to compare");
          return;
        }
        ids = [recent[1].id, recent[0].id];
      }
      if (ids.length === 0) return;
      setPane("result");
      void ai.start({ action, clipIds: ids, ...options });
    },
    [actionTargets, ai, flash],
  );

  const output = useCallback(
    async (text: string, pasteIt: boolean) => {
      try {
        await api.pasteText(text, pasteIt);
      } catch (err) {
        flash(errorMessage(err));
      }
    },
    [flash],
  );

  const openActions = useCallback(() => {
    if (actionTargets.length === 0) {
      flash(selected && selected.kind !== "text" ? "AI actions work on text clips" : "Copy something first");
      return;
    }
    ai.cancel();
    setPane("actions");
  }, [actionTargets.length, ai, flash, selected]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      setSettingsOpen(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
      e.preventDefault();
      void togglePin(selected);
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        select(selectedIndex + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        select(selectedIndex - 1);
        break;
      case "PageDown":
        e.preventDefault();
        select(selectedIndex + PAGE_JUMP);
        break;
      case "PageUp":
        e.preventDefault();
        select(selectedIndex - PAGE_JUMP);
        break;
      case "Enter":
        e.preventDefault();
        void paste(selected, e.shiftKey ? "copy" : "paste");
        break;
      case "Tab":
        e.preventDefault();
        openActions();
        break;
      case " ":
        if (e.shiftKey) {
          e.preventDefault();
          toggleMark(selected);
        }
        break;
      case "Delete":
        if (e.shiftKey) {
          e.preventDefault();
          void remove(selected);
        }
        break;
      case "Escape":
        e.preventDefault();
        if (query) setQuery("");
        else if (marked.size > 0) setMarked(new Map());
        else void api.hidePalette();
        break;
      default:
        if (e.altKey && e.key.toLowerCase() === "r" && selected?.isSensitive) {
          e.preventDefault();
          setRevealed((r) => !r);
        }
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/[0.97] font-sans text-zinc-200 shadow-2xl">
      <div className="flex shrink-0 items-center gap-3 border-b border-zinc-800/80 px-4" data-tauri-drag-region>
        <SearchIcon className="h-4 w-4 shrink-0 text-zinc-500" />
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedId(null);
            if (pane !== "preview") backToList();
          }}
          onKeyDown={onKeyDown}
          placeholder="Search clipboard history…"
          spellCheck={false}
          autoComplete="off"
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
        />
        <span className="shrink-0 text-[11px] tabular-nums text-zinc-600">
          {clips.length > 0 && `${clips.length}${clips.length >= 100 ? "+" : ""} ${query ? "results" : "clips"}`}
        </span>
        <SemanticStatus />
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-[42%] min-w-0 border-r border-zinc-800/80">
          <HistoryList
            clips={clips}
            selectedIndex={selectedIndex}
            markedIds={marked}
            query={debouncedQuery}
            onSelect={(i) => {
              select(i);
              if (pane !== "preview") backToList();
            }}
            onToggleMark={(i) => toggleMark(clips[i] ?? null)}
            onActivate={(i) => void paste(clips[i] ?? null, "paste")}
          />
        </div>
        <div className="min-w-0 flex-1 bg-zinc-900/30">
          {pane === "actions" ? (
            <AiActionMenu targets={actionTargets} onRun={runAction} onClose={backToList} />
          ) : pane === "result" && ai.run ? (
            <AiResultView
              run={ai.run}
              onOutput={output}
              onBack={backToList}
              onOpenActions={openActions}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          ) : (
            <PreviewPane clip={selected} revealed={revealed} onToggleReveal={() => setRevealed((r) => !r)} />
          )}
        </div>
      </div>

      <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-zinc-800/80 bg-zinc-900/40 px-4 text-[11px] text-zinc-500">
        {toast ? (
          <span className="truncate text-zinc-300">{toast}</span>
        ) : (
          <>
            <Hint keys={["↵"]} label="Paste" />
            <Hint keys={["⇧", "↵"]} label="Copy" />
            <Hint keys={["Tab"]} label="AI Actions" />
            <Hint keys={["⇧", "Space"]} label={marked.size > 0 ? `Mark (${marked.size})` : "Mark"} />
            <Hint keys={["Ctrl", "P"]} label="Pin" />
            <Hint keys={["⇧", "Del"]} label="Delete" />
            <span className="ml-auto flex gap-4">
              <Hint keys={["Ctrl", ","]} label="Settings" />
              <Hint keys={["Esc"]} label="Close" />
            </span>
          </>
        )}
      </footer>

      {settingsOpen && (
        <SettingsModal
          onClose={() => {
            setSettingsOpen(false);
            if (pane === "preview") focusSearch();
          }}
          onNotify={flash}
        />
      )}
    </div>
  );
}

function Hint({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex gap-0.5">
        {keys.map((k) => (
          <kbd
            key={k}
            className="min-w-[18px] rounded border border-zinc-700/80 bg-zinc-800/80 px-1 text-center font-sans text-[10px] leading-4 text-zinc-300"
          >
            {k}
          </kbd>
        ))}
      </span>
      {label}
    </span>
  );
}
