import type { ClipSummary } from "../lib/types";
import { TypeGlyph } from "./TypeBadge";

/** Leading visual for a clip: image thumbnail, color swatch, or type glyph. */
export function ClipThumb({ clip, size = "md" }: { clip: ClipSummary; size?: "sm" | "md" }) {
  const box = size === "sm" ? "h-5 w-7" : "h-6 w-9";
  if (clip.kind === "image" && clip.thumb) {
    return (
      <img
        src={clip.thumb}
        alt=""
        draggable={false}
        className={`${box} shrink-0 rounded-md object-cover ring-1 ring-inset ring-zinc-700`}
      />
    );
  }
  if (clip.contentType === "color") {
    return (
      <span
        title={clip.preview}
        className={`${box} shrink-0 rounded-md ring-1 ring-inset ring-white/15`}
        style={{ background: clip.preview }}
      />
    );
  }
  return <TypeGlyph type={clip.contentType} />;
}

export function PinIcon({ className = "h-3 w-3", filled = true }: { className?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" aria-hidden>
      <path d="M10.5 1.5 14.5 5.5 12 6.5 9.5 9l.5 3.5-1 1-3-3-3.5 3.5-.5-.5L5.5 10l-3-3 1-1L7 6.5 9.5 4z" strokeLinejoin="round" />
    </svg>
  );
}
