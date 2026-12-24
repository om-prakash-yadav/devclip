import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAiRun } from "../hooks/useAiRun";
import { useDebounced } from "../hooks/useDebounced";
import { api, errorMessage, events } from "../lib/api";
import type { AiAction, ClipSummary } from "../lib/types";
import { AiActionMenu } from "./AiActionMenu";
import { AiResultView } from "./AiResultView";
import { FilterMenu, ActiveFilters, emptyFilters, filterCount } from "./ClipFilters";
import { HistoryList } from "./HistoryList";
import { SearchIcon } from "./icons";
import { PreviewPane } from "./PreviewPane";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ImageTools } from "./ImageTools";
import { Agenda } from "./Calendar";
import { SettingsModal } from "./SettingsModal";
import { FocusGrove } from "./focus/FocusGrove";

const SEARCH_DEBOUNCE_MS = 60;
const PAGE_JUMP = 8;

/** What the right-hand pane shows. */
type Pane = "preview" | "actions" | "result";

export function CommandPalette() {
  const [filters, setFilters] = useState(emptyFilters);
  const filtersRef = useRef(emptyFilters);
  const filterMenu = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [clips, setClips] = useState<ClipSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** Clips marked for multi-clip AI actions (kept across searches). */
  const [marked, setMarked] = useState<Map<number, ClipSummary>>(new Map());
  const [revealed, setRevealed] = useState(false);
  const [pane, setPane] = useState<Pane>("preview");
  const [imagePaths, setImagePaths] = useState<string[]>([]);
  const [settings, setSettings] = useState<"direct" | "overlay" | "events" | "focus" | "images" | "calendar" | null>(null);
  const settingsOpen = settings !== null;
  const [toast, setToast] = useState<string | null>(null);
  const ai = useAiRun();

  const inputRef = useRef<HTMLInputElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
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
        const results = await api.searchClips(q, 100, filtersRef.current);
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

  /** Glide the contents in each time the palette is shown. */
  const playEntrance = useCallback(() => {
    const el = contentRef.current;
    if (!el) return;
    el.classList.remove("anim-window");
    void el.offsetWidth; // restart the animation
    el.classList.add("anim-window");
  }, []);

  // Native palette-shown already restarts the entrance. A WebView blur
  // can also occur while visible, so never blank the contents on blur.
  const backToList = useCallback(() => {
    ai.cancel();
    setPane("preview");
    focusSearch();
  }, [ai, focusSearch]);

  useEffect(() => {
    const unlisteners = [
      events.onClipsChanged(() => void refresh(queryRef.current)),
      events.onPaletteShown((view) => {
        actionsRef.current?.hidePopover();
        filterMenu.current?.hidePopover();
        filtersRef.current = emptyFilters;
        setFilters(emptyFilters);
        ai.reset();
        setPane("preview");
        flushSync(() => {
          setImagePaths(typeof view === "object" ? view.images : []);
          setSettings(typeof view === "object" ? "images" : view === "settings" ? "direct" : view === "clipboard" ? null : view);
        });
        setQuery("");
        setSelectedId(null);
        setMarked(new Map());
        setRevealed(false);
        void refresh("");
        setToast(null);
        void invoke("present_palette").catch(console.error);
        if (view === "clipboard") {
          playEntrance();
          focusSearch();
        }
      }),
    ];
    let live = true;
    void unlisteners[1].then(() => { if (live) return invoke("palette_ready"); }).catch(console.error);
    return () => {
      live = false;
      for (const p of unlisteners) void p.then((unlisten) => unlisten());
    };
    // ai.reset is a stable callback, so it is safe to omit from the deps.
  }, [refresh, playEntrance, focusSearch]);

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
        flash(pinned ? "Pinned to clipboard history" : "Unpinned");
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

  function applyFilters(next: typeof emptyFilters) {
    filtersRef.current = next;
    setFilters(next);
    setSelectedId(null);
    setRevealed(false);
    if (pane !== "preview") backToList();
    void refresh(queryRef.current);
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      filterMenu.current?.showPopover();
      filterMenu.current?.querySelector<HTMLButtonElement>("[data-choice]")?.focus();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      actionsRef.current?.hidePopover();
      e.preventDefault();
      setSettings("overlay");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
      e.preventDefault();
      void togglePin(selected);
      return;
    }
    if (actionsRef.current?.matches(":popover-open")) {
      actionsRef.current.hidePopover();
      if (e.key === "Escape" || e.key === "F1") {
        e.preventDefault();
        return;
      }
    }
    switch (e.key) {
      case "F1":
        e.preventDefault();
        actionsRef.current?.showPopover();
        actionsRef.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
        break;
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
        else if (filterCount(filters)) applyFilters(emptyFilters);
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

  const commands = [
    { label: "Paste", shortcut: "Enter", run: () => paste(selected, "paste"), disabled: !selected },
    { label: "Copy", shortcut: "Shift + Enter", run: () => paste(selected, "copy"), disabled: !selected },
    { label: "AI actions", shortcut: "Tab", run: openActions, disabled: !actionTargets.length },
    { label: selected && marked.has(selected.id) ? "Unmark" : "Mark", shortcut: "Shift + Space", run: () => toggleMark(selected), disabled: !selected },
    { label: selected?.pinned ? "Unpin" : "Pin", shortcut: "Ctrl + P", run: () => togglePin(selected), disabled: !selected },
    { label: "Delete", shortcut: "Shift + Del", run: () => remove(selected), disabled: !selected },
    { label: "Settings", shortcut: "Ctrl + ,", run: () => setSettings("overlay") },
    { label: "Focus Grove", shortcut: "", run: () => void api.openPalette("focus") },
    { label: "Close", shortcut: "Esc", run: () => api.hidePalette() },
  ];

  return (
    <div className="glass-window relative flex h-full flex-col overflow-hidden font-sans text-zinc-200">
      <div
        inert={settingsOpen}
        ref={contentRef}
        data-settings={settingsOpen ? settings === "overlay" ? "overlay" : "direct" : undefined}
        className="palette-content anim-window flex min-h-0 flex-1 flex-col"
      >
        <div className="glass-divider flex shrink-0 items-center gap-3 border-b px-5" data-tauri-drag-region>
          <SearchIcon className="h-[18px] w-[18px] shrink-0 text-zinc-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedId(null);
              if (pane !== "preview") backToList();
            }}
            onKeyDown={onKeyDown}
            aria-label="Search clipboard"
            placeholder="Search clipboard…"
            spellCheck={false}
            autoComplete="off"
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] tracking-[-0.01em] text-zinc-50 placeholder:text-zinc-300 focus:outline-none"
          />
          <FilterMenu menuRef={filterMenu} value={filters} onChange={applyFilters} focusSearch={focusSearch} />
          {marked.size > 0 && <span className="text-xs text-zinc-300">{marked.size} marked</span>}
          <button
            type="button"
            popoverTarget="clip-actions"
            aria-label="Actions and shortcuts"
            data-tip="Actions and shortcuts (F1)"
            onMouseDown={(e) => e.preventDefault()}
            className="glass-hover grid size-8 place-items-center rounded-lg text-zinc-300 hover:bg-(--glass-fill-hover)"
          >
            <svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden>
              {[4, 10, 16].map((x) => <circle key={x} cx={x} cy="10" r="1.5" />)}
            </svg>
          </button>
          <div
            ref={actionsRef}
            id="clip-actions"
            popover="auto"
            aria-label="Actions and shortcuts"
            className="glass-flyout anim-drop fixed inset-auto top-12 right-4 m-0 w-60 rounded-xl border-0 p-1.5 text-[13px] text-zinc-100"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                actionsRef.current?.hidePopover();
                inputRef.current?.focus();
              }
            }}
          >
            {commands.map(({ label, shortcut, run, disabled }) => (
              <button
                type="button"
                key={shortcut}
                disabled={disabled}
                className="glass-hover flex h-9 w-full items-center justify-between rounded-lg px-3 enabled:hover:bg-(--glass-fill-hover) disabled:opacity-40"
                onClick={() => {
                  actionsRef.current?.hidePopover();
                  inputRef.current?.focus();
                  void run();
                }}
              >
                {label}
                <kbd className="font-sans text-[11px] text-zinc-300">{shortcut}</kbd>
              </button>
            ))}
          </div>
        </div>

        <ActiveFilters value={filters} onChange={applyFilters} />
        <div className="flex min-h-0 flex-1">
          <div className={clips.length || pane !== "preview" ? "glass-divider w-[42%] min-w-0 border-r" : "w-full"}>
            <HistoryList
              clips={clips}
              selectedIndex={selectedIndex}
              markedIds={marked}
              query={debouncedQuery}
              filtered={filterCount(filters) > 0}
              onSelect={(i) => {
                select(i);
                if (pane !== "preview") backToList();
              }}
              onToggleMark={(i) => toggleMark(clips[i] ?? null)}
              onActivate={(i) => void paste(clips[i] ?? null, "paste")}
            />
          </div>
          <div hidden={!clips.length && pane === "preview"} key={pane} className="fluent-pane min-w-0 flex-1 bg-(--glass-fill-press)">
            {pane === "actions" ? (
              <AiActionMenu targets={actionTargets} onRun={runAction} onClose={backToList} />
            ) : pane === "result" && ai.run ? (
              <AiResultView
                run={ai.run}
                onOutput={output}
                onBack={backToList}
                onOpenActions={openActions}
                onOpenSettings={() => setSettings("overlay")}
              />
            ) : (
              <PreviewPane clip={selected} revealed={revealed} onToggleReveal={() => setRevealed((r) => !r)} />
            )}
          </div>
        </div>

      </div>

      {toast && (
        <div key={toast} role="status" className="glass-flyout anim-rise pointer-events-none absolute z-30 inset-x-0 bottom-4 mx-auto w-fit max-w-[90%] rounded-xl px-4 py-2 text-xs text-zinc-100">
          {toast}
        </div>
      )}

      {settings === "events" && <Agenda close={() => void api.hidePalette()} manage={() => setSettings("calendar")} />}
      {settings === "images" && <ImageTools key={JSON.stringify(imagePaths)} paths={imagePaths} />}
      {settings === "focus" && <FocusGrove />}
      {settingsOpen && settings !== "events" && settings !== "images" && settings !== "focus" && (
        <SettingsModal
          key={settings}
          initialPage={settings === "calendar" ? "calendar" : "general"}
          onClose={() => {
            if (settings === "calendar") return setSettings("events");
            if (settings === "direct") return void api.hidePalette();
            setSettings(null);
            if (pane === "preview") focusSearch();
          }}
          onNotify={flash}
        />
      )}
    </div>
  );
}
