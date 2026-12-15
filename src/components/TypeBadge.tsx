import type { ContentType } from "../lib/types";

const STYLES: Record<ContentType, { label: string; short: string; className: string }> = {
  code: { label: "Code", short: "</>", className: "text-sky-300 bg-sky-400/10 ring-sky-400/20" },
  json: { label: "JSON", short: "{ }", className: "text-amber-300 bg-amber-400/10 ring-amber-400/20" },
  sql: { label: "SQL", short: "SQL", className: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/20" },
  url: { label: "URL", short: "URL", className: "text-blue-300 bg-blue-400/10 ring-blue-400/20" },
  error_log: { label: "Error", short: "ERR", className: "text-rose-300 bg-rose-400/10 ring-rose-400/20" },
  color: { label: "Color", short: "●", className: "text-fuchsia-300 bg-fuchsia-400/10 ring-fuchsia-400/20" },
  plain_text: { label: "Text", short: "Aa", className: "text-zinc-300 bg-zinc-400/10 ring-zinc-400/20" },
  image: { label: "Image", short: "IMG", className: "text-teal-300 bg-teal-400/10 ring-teal-400/20" },
  files: { label: "Files", short: "FILE", className: "text-orange-300 bg-orange-400/10 ring-orange-400/20" },
};

export function typeLabel(type: ContentType): string {
  return STYLES[type]?.label ?? "Text";
}

/** Compact fixed-width glyph used in lists. */
export function TypeGlyph({ type }: { type: ContentType }) {
  const style = STYLES[type] ?? STYLES.plain_text;
  return (
    <span
      title={style.label}
      className={`inline-flex h-6 w-9 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-semibold ring-1 ring-inset ${style.className}`}
    >
      {style.short}
    </span>
  );
}

export function TypeBadge({ type }: { type: ContentType }) {
  const style = STYLES[type] ?? STYLES.plain_text;
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${style.className}`}>
      {style.label}
    </span>
  );
}
