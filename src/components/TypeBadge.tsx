import type { ContentType } from "../lib/types";

const STYLES: Record<ContentType, { label: string; short: string; className: string }> = {
  code: { label: "Code", short: "</>", className: "text-sky-300 bg-sky-400/10 ring-sky-400/20" },
  json: { label: "JSON", short: "{ }", className: "text-amber-300 bg-amber-400/10 ring-amber-400/20" },
  sql: { label: "SQL", short: "SQL", className: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/20" },
  url: { label: "URL", short: "URL", className: "text-blue-300 bg-blue-400/10 ring-blue-400/20" },
  error_log: { label: "Error log", short: "ERR", className: "text-rose-300 bg-rose-400/10 ring-rose-400/20" },
  color: { label: "Color", short: "●", className: "text-fuchsia-300 bg-fuchsia-400/10 ring-fuchsia-400/20" },
  email: { label: "Email", short: "@", className: "text-sky-300 bg-sky-400/10 ring-sky-400/20" },
  phone: { label: "Phone", short: "TEL", className: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/20" },
  path: { label: "Path", short: "DIR", className: "text-orange-300 bg-orange-400/10 ring-orange-400/20" },
  markdown: { label: "Markdown", short: "MD", className: "text-violet-300 bg-violet-400/10 ring-violet-400/20" },
  command: { label: "Command", short: ">_", className: "text-teal-300 bg-teal-400/10 ring-teal-400/20" },
  plain_text: { label: "Text", short: "Aa", className: "text-zinc-300 bg-zinc-400/10 ring-zinc-400/20" },
  image: { label: "Image", short: "IMG", className: "text-teal-300 bg-teal-400/10 ring-teal-400/20" },
  files: { label: "Files", short: "FILE", className: "text-orange-300 bg-orange-400/10 ring-orange-400/20" },
};

export function typeLabel(type: ContentType): string {
  return STYLES[type]?.label ?? "Text";
}

/** Compact fixed-width glyph used in lists. */
export function TypeGlyph({ type, tooltip = true }: { type: ContentType; tooltip?: boolean }) {
  const style = STYLES[type] ?? STYLES.plain_text;
  return (
    <span
      data-tip={tooltip ? style.label : undefined}
      className={`inline-flex h-6 w-9 shrink-0 items-center justify-center rounded-[7px] font-sans text-[10px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] ring-1 ring-inset ${style.className}`}
    >
      {style.short}
    </span>
  );
}

export function TypeBadge({ type }: { type: ContentType }) {
  const style = STYLES[type] ?? STYLES.plain_text;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-inset ${style.className}`}>
      {style.label}
    </span>
  );
}
