import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import type { BarEdge, ClipSummary } from "../../lib/types";
import { typeLabel } from "../TypeBadge";
import { PinIcon } from "../ClipThumb";
import { UrlCode } from "../UrlCode";
import { BarTooltip, type BarHint } from "../Tooltips";

type Preview = { clip: ClipSummary; edge: BarEdge; anchor: number };
const publish = (value: Preview | null) =>
  void emitTo("clip-preview", "preview-change", value).catch(console.error);

export function useClipPreview(edge: BarEdge, clips: ClipSummary[]) {
  const timer = useRef<number | undefined>(undefined);
  const visible = useRef(false);
  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    if (visible.current) publish(null);
    visible.current = false;
  }, []);

  useEffect(() => {
    window.addEventListener("resize", close);
    window.addEventListener("pagehide", close);
    return () => {
      close();
      window.removeEventListener("resize", close);
      window.removeEventListener("pagehide", close);
    };
  }, [close, edge, clips]);

  function open(clip: ClipSummary, button: HTMLButtonElement) {
    close();
    timer.current = window.setTimeout(() => {
      if (!button.isConnected || !button.matches(":hover")) return;
      const r = button.getBoundingClientRect();
      const anchor = edge === "top" || edge === "bottom" ? r.x + r.width / 2 : r.y + r.height / 2;
      visible.current = true;
      publish({ edge, anchor, clip: clip.isSensitive ? { ...clip, preview: "", thumb: null } : clip });
    }, 180);
  }
  return { open, close };
}

export function ClipPreview() {
  const [item, setItem] = useState<Preview | BarHint | null>(null);
  useEffect(() => {
    const off = listen<Preview | BarHint | null>("preview-change", e => setItem(e.payload));
    return () => { void off.then(unlisten => unlisten()); };
  }, []);
  useLayoutEffect(() => {
    void invoke("position_clip_preview", { anchor: item?.anchor ?? null }).catch(console.error);
  }, [item]);
  if (item && "text" in item) return <BarTooltip hint={item} />;
  return item && <PreviewCard key={item.clip.id} {...item} />;
}

export function PreviewCard({ clip, edge }: Preview) {
  const [body, setBody] = useState(clip.preview);
  const [image, setImage] = useState(clip.thumb);
  const [url, setUrl] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const hidden = clip.isSensitive || blocked;
  const code = ["code", "json", "sql", "command", "error_log"].includes(clip.contentType);
  const swatch = clip.contentType === "color" && CSS.supports("color", body.trim());
  useEffect(() => {
    if (clip.isSensitive) return;
    let live = true;
    void api.getClip(clip.id).then(detail => {
      if (!live || detail.id !== clip.id) return;
      if (detail.isSensitive || detail.redacted) {
        setBlocked(true);
        return;
      }
      // The bar summary and text preview are shortened. Encode only the full link.
      if (detail.kind === "text" && detail.contentType === "url") {
        setUrl(detail.content.trim());
        return;
      }
      setBody(detail.content.slice(0, 1200));
      if (detail.image) setImage(detail.image);
    }).catch(() => { /* Keep the local summary if the entry expired. */ });
    return () => { live = false; };
  }, [clip]);

  if (url && !hidden) {
    return (
      <div className="preview-stage" data-edge={edge}>
        <article className="preview-card">
          <UrlCode url={url} compact />
        </article>
      </div>
    );
  }

  return (
    <div className="preview-stage" data-edge={edge}>
      <article className="preview-card text-zinc-100">
        <header className="flex items-center gap-2 text-xs font-semibold">
          <span className="h-2 w-2 rounded-full bg-(--fluent-highlight)" />
          {hidden ? "Sensitive item" : typeLabel(clip.contentType)}
          {clip.pinned && <PinIcon />}
          <span className="ml-auto font-normal text-zinc-400">
            {new Date(clip.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </span>
        </header>
        {hidden ? <p className="py-3 text-center text-sm text-zinc-300">Preview hidden for privacy</p>
          : image ? <img className="h-36 w-full rounded-lg bg-(--glass-fill) object-contain" src={image} alt="" />
          : swatch ? <div className="flex items-center gap-3 font-mono text-sm">
              <span className="h-14 w-20 rounded-lg border border-(--glass-rim)" style={{ backgroundColor: body.trim() }} />
              {body}
            </div>
          : <p className={`line-clamp-7 whitespace-pre-wrap [overflow-wrap:anywhere] ${code ? "font-mono text-[13px]" : "text-sm"} leading-5`}>{body}</p>}
        <footer className="flex items-center justify-between border-t border-(--glass-line) pt-2.5 text-[11px] text-zinc-300">
          <span>Click to paste</span>
          <span><kbd className="rounded border border-(--glass-rim) bg-(--glass-fill) px-1 font-sans">Shift</kbd> + click to copy</span>
        </footer>
      </article>
    </div>
  );
}
