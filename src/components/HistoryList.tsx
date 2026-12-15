import { memo, useEffect, useRef } from "react";
import { relativeTime, splitByTerms } from "../lib/format";
import type { ClipSummary } from "../lib/types";
import { LockIcon, SparkleIcon } from "./icons";
import { ClipThumb, PinIcon } from "./ClipThumb";

interface HistoryListProps {
  clips: ClipSummary[];
  selectedIndex: number;
  markedIds: ReadonlyMap<number, unknown>;
  query: string;
  onSelect: (index: number) => void;
  onToggleMark: (index: number) => void;
  onActivate: (index: number) => void;
}

export function HistoryList({
  clips,
  selectedIndex,
  markedIds,
  query,
  onSelect,
  onToggleMark,
  onActivate,
}: HistoryListProps) {
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, clips]);

  if (clips.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
        {query ? (
          <>
            <p className="text-sm text-zinc-300">No matches for “{query}”</p>
            <p className="text-xs text-zinc-500">Try fewer or different keywords.</p>
          </>
        ) : (
          <>
            <p className="text-sm text-zinc-300">Your clipboard history is empty</p>
            <p className="text-xs text-zinc-500">Copy some text or code and it will show up here.</p>
          </>
        )}
      </div>
    );
  }

  const now = Date.now();
  return (
    <ul role="listbox" aria-label="Clipboard history" className="scroll-thin h-full overflow-y-auto p-1.5">
      {clips.map((clip, index) => (
        <li
          key={clip.id}
          ref={(el) => {
            itemRefs.current[index] = el;
          }}
          role="option"
          aria-selected={index === selectedIndex}
          onMouseDown={(e) => {
            e.preventDefault(); // keep focus in the search input
            if (e.ctrlKey || e.metaKey) onToggleMark(index);
            else onSelect(index);
          }}
          onDoubleClick={() => onActivate(index)}
          className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 ${
            index === selectedIndex ? "bg-zinc-800/80 ring-1 ring-inset ring-zinc-700/60" : "hover:bg-zinc-900"
          }`}
        >
          {markedIds.has(clip.id) ? (
            <span
              title="Marked for AI actions"
              className="inline-flex h-6 w-9 shrink-0 items-center justify-center rounded-md bg-violet-400/15 text-violet-200 ring-1 ring-inset ring-violet-400/40"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m3.5 8.5 3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          ) : (
            <ClipThumb clip={clip} />
          )}
          <HistoryItemText preview={clip.preview} query={query} />
          {clip.matchKind === "semantic" && (
            <span title="Semantic match (similar meaning, no exact keywords)" className="shrink-0 text-violet-300/80">
              <SparkleIcon />
            </span>
          )}
          {clip.pinned && (
            <span title="Pinned" className="shrink-0 text-violet-300/80">
              <PinIcon />
            </span>
          )}
          {clip.isSensitive && (
            <span title="Contains secrets (masked)" className="shrink-0 text-amber-400/90">
              <LockIcon />
            </span>
          )}
          <span className="shrink-0 text-[11px] tabular-nums text-zinc-500">{relativeTime(clip.createdAt, now)}</span>
        </li>
      ))}
    </ul>
  );
}

const HistoryItemText = memo(function HistoryItemText({ preview, query }: { preview: string; query: string }) {
  const parts = splitByTerms(preview, query);
  return (
    <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-zinc-200">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-sm bg-amber-400/20 text-amber-200">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
});
