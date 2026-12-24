import type { RefObject } from "react";
import type { ClipFilters, ContentType } from "../lib/types";
import { typeLabel } from "./TypeBadge";

const categories: ContentType[] = [
  "plain_text", "url", "image", "files", "path", "email", "phone",
  "markdown", "code", "command", "json", "sql", "color", "error_log",
];
const dates = { 0: "Any time", 1: "24 hours", 7: "7 days", 30: "30 days" };
export const emptyFilters: ClipFilters = { types: [], pinned: false, sensitive: false, days: 0 };
export function filterCount(f: ClipFilters) {
  return f.types.length + Number(f.pinned) + Number(f.sensitive) + Number(!!f.days);
}

type Props = { value: ClipFilters; onChange: (next: ClipFilters) => void };

function toggleType(f: ClipFilters, type: ContentType) {
  return { ...f, types: f.types.includes(type) ? f.types.filter(t => t !== type) : [...f.types, type] };
}

export function FilterMenu({ menuRef, value, onChange, focusSearch }: Props & {
  menuRef: RefObject<HTMLDivElement | null>;
  focusSearch: () => void;
}) {
  const count = filterCount(value);
  function close() {
    menuRef.current?.hidePopover();
    focusSearch();
  }
  return (
    <>
      <button popoverTarget="clip-filters" className="filter-trigger glass-hover" data-tip="Filter clipboard (Ctrl+F)"
        aria-label={count ? "Filters, " + count + " active" : "Filters"} data-active={count > 0}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M2 5h4m4 0h8M2 15h8m4 0h4" /><circle cx="8" cy="5" r="2" /><circle cx="12" cy="15" r="2" />
        </svg>
        Filters {count > 0 && <span className="font-semibold">{count}</span>}
      </button>
      <div ref={menuRef} id="clip-filters" popover="auto" role="dialog" aria-label="Filter clipboard"
        className="glass-flyout anim-drop fixed inset-auto top-12 right-5 m-0 w-[366px] rounded-xl border-0 p-4 text-[13px] text-zinc-100"
        onKeyDown={e => {
          if (e.key === "Escape") { e.preventDefault(); close(); }
        }}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Content type</h2>
          <button className="text-(--fluent-highlight) disabled:opacity-40" disabled={!count} onClick={() => onChange(emptyFilters)}>Reset</button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {categories.map(type => (
            <button key={type} data-choice aria-pressed={value.types.includes(type)}
              onClick={() => onChange(toggleType(value, type))}>{typeLabel(type)}</button>
          ))}
        </div>
        <h2 className="mt-4 mb-2 font-semibold">Copied within</h2>
        <div className="grid grid-cols-4 gap-1.5">
          {([0, 1, 7, 30] as const).map(days => (
            <button key={days} data-choice aria-pressed={value.days === days}
              onClick={() => onChange({ ...value, days })}>{dates[days]}</button>
          ))}
        </div>
        <div className="glass-divider mt-4 flex gap-2 border-t pt-3">
          <button data-choice aria-pressed={value.pinned} onClick={() => onChange({ ...value, pinned: !value.pinned })}>Pinned only</button>
          <button data-choice aria-pressed={value.sensitive} onClick={() => onChange({ ...value, sensitive: !value.sensitive })}>Sensitive only</button>
          <button className="ml-auto rounded-md bg-accent px-4 font-medium text-[#fff] hover:bg-accent-hover" onClick={close}>Done</button>
        </div>
      </div>
    </>
  );
}

export function ActiveFilters({ value, onChange }: Props) {
  if (!filterCount(value)) return null;
  const chips = value.types.map(t => ({ label: typeLabel(t), next: toggleType(value, t) }));
  if (value.days) chips.push({ label: dates[value.days], next: { ...value, days: 0 } });
  if (value.pinned) chips.push({ label: "Pinned", next: { ...value, pinned: false } });
  if (value.sensitive) chips.push({ label: "Sensitive", next: { ...value, sensitive: false } });
  return (
    <div className="glass-divider flex shrink-0 items-center gap-3 border-b px-5 py-2 text-[12px]">
      <div className="scroll-thin flex gap-1.5 overflow-x-auto">
        {chips.map(({ label, next }) => (
          <button key={label} className="filter-chip shrink-0" aria-label={"Remove " + label} onClick={() => onChange(next)}>
            {label} <span aria-hidden>×</span>
          </button>
        ))}
      </div>
      <button className="ml-auto shrink-0 text-zinc-300 hover:text-zinc-100" onClick={() => onChange(emptyFilters)}>Clear filters</button>
    </div>
  );
}
