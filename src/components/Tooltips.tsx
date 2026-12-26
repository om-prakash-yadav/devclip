import { emitTo } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BarEdge } from "../lib/types";
import "./tooltip.css";

type Hint = { text: string; detail?: string };
export type BarHint = Hint & {
  player?: { app: string; playing: boolean; cover?: string };
  edge: BarEdge;
  anchor: number;
  length: number;
  light: boolean;
};

const publish = (hint: BarHint | null) =>
  void emitTo("clip-preview", "preview-change", hint).catch(console.error);

function Label({ text, detail }: Hint) {
  const shortcut = text.match(/ \(((?:Ctrl\+|Alt\+|Shift\+|F\d|Esc)[^()]*)\)$/);
  return (
    <div className="hint-bubble" role="tooltip">
      <div className="hint-line">
        <span>{shortcut ? text.slice(0, shortcut.index) : text}</span>
        {shortcut && <kbd>{shortcut[1].replaceAll("+", " + ")}</kbd>}
      </div>
      {detail && <div className="hint-detail">{detail}</div>}
    </div>
  );
}

// The taskbar window is only one button tall. Its existing non-activating
// preview window is clamped to the display, so compensate near either end.
export function BarTooltip({ hint }: { hint: BarHint }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const horizontal = hint.edge === "top" || hint.edge === "bottom";
    const position = () => {
      const size = horizontal ? innerWidth : innerHeight;
      const space = horizontal ? el.offsetWidth : el.offsetHeight;
      const origin = Math.max(
        0,
        Math.min(hint.anchor - size / 2, hint.length - size),
      );
      const start = Math.max(
        10,
        Math.min(hint.anchor - origin - space / 2, size - space - 10),
      );
      el.style[horizontal ? "left" : "top"] = Math.round(start) + "px";
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [hint]);
  return (
    <div
      ref={ref}
      className="hint-anchor"
      data-edge={hint.edge}
      data-light={hint.light}
    >
      {hint.player ? <AlbumPreview hint={hint} player={hint.player} /> : <Label {...hint} />}
    </div>
  );
}

function AlbumPreview({hint, player}: {hint: BarHint; player: NonNullable<BarHint["player"]>}) {
  return (
    <article className="album-preview">
      {player.cover && (
        <div className="album-cover">
          <img src={player.cover} alt="" className="album-wash" />
          <img src={player.cover} alt="Album cover" className="album-original" />
        </div>
      )}
      <div className="album-meta">
        <div className="truncate font-semibold">{hint.text}</div>
        <div className="truncate text-xs text-(--hint-muted)">{hint.detail || player.app}</div>
      </div>
      <div className="album-status" aria-label={player.playing ? "Playing" : "Paused"}>
        {player.playing ? <><i /><i /><i /><i /></> : <><i /><i /></>}
      </div>
    </article>
  );
}

function LocalTooltip({ hint, target }: { hint: Hint; target: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    const r = target.getBoundingClientRect();
    const x = Math.max(
      6,
      Math.min(
        innerWidth - el.offsetWidth - 6,
        r.left + (r.width - el.offsetWidth) / 2,
      ),
    );
    const above = r.top - el.offsetHeight - 8;
    const y =
      above >= 6
        ? above
        : Math.min(innerHeight - el.offsetHeight - 6, r.bottom + 8);
    el.style.left = Math.round(x) + "px";
    el.style.top = Math.max(6, Math.round(y)) + "px";
    el.dataset.edge = above >= 6 ? "bottom" : "top";
    return () => {
      if (el.isConnected) el.hidePopover();
    };
  }, [hint, target]);
  return (
    <div className="hint-anchor" ref={ref} popover="manual">
      <Label {...hint} />
    </div>
  );
}

export function Tooltips({ bar }: { bar: boolean }) {
  const [local, setLocal] = useState<{
    hint: Hint;
    target: HTMLElement;
  } | null>(null);
  useEffect(() => {
    let active: HTMLElement | null = null;
    let timer = 0;
    let shown = false;
    let lastHide = -Infinity;
    const changes = new MutationObserver((records) => {
      if (!active?.isConnected) clear();
      else if (shown && records.some(r =>
        r.type === "attributes" || (r.target instanceof Element && r.target.matches(".media-art"))
      )) show();
    });
    function clear() {
      if (!active) return;
      clearTimeout(timer);
      changes.disconnect();
      active = null;
      if (shown) {
        lastHide = performance.now();
        if (bar) publish(null);
        else setLocal(null);
      }
      shown = false;
    }
    function show() {
      const target = active;
      const text = target?.dataset.tip;
      if (!target?.isConnected || !text || !target.getClientRects().length)
        return clear();
      shown = true;
      const hint = { text, detail: target.dataset.tipDetail };
      const edge = target.closest<HTMLElement>("[data-bar-edge]")?.dataset
        .barEdge as BarEdge | undefined;
      if (bar && edge) {
        const r = target.getBoundingClientRect();
        const horizontal = edge === "top" || edge === "bottom";
        publish({
          ...hint,
          player: target.hasAttribute("data-player") ? {
            app: target.dataset.player ?? "",
            playing: target.dataset.playing === "true",
            cover: target.querySelector<HTMLImageElement>(".media-art img:not([hidden])")?.src,
          } : undefined,
          edge,
          light: document.documentElement.dataset.theme === "light",
          anchor: horizontal ? r.x + r.width / 2 : r.y + r.height / 2,
          length: horizontal ? innerWidth : innerHeight,
        });
      } else if (!bar) setLocal({ target, hint });
    }
    function enter(e: PointerEvent | FocusEvent) {
      if ("pointerType" in e && (e.pointerType === "touch" || e.buttons))
        return;
      const el =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-tip]")
          : null;
      if (e.target instanceof Element && e.target.closest(".media-track")) return clear();
      if (!el || active === el || el.closest("[data-clip-id]")) return;
      if (e.type === "focusin" && !el.matches(":focus-visible")) return;
      clear();
      active = el;
      timer = window.setTimeout(
        () => {
          if (!el.matches(":hover, :focus-visible")) return clear();
          changes.observe(el, {
            attributes: true,
            attributeFilter: ["data-tip", "data-tip-detail", "data-player", "data-playing"],
          });
          const art = el.querySelector(".media-art");
          if (art) changes.observe(art, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "hidden"] });
          for (
            let p: HTMLElement | null = el;
            p?.parentElement;
            p = p.parentElement
          )
            changes.observe(p.parentElement, { childList: true });
          show();
        },
        performance.now() - lastHide < 350 ? 75 : el.hasAttribute("data-player") ? 180 : 320,
      );
    }
    function leave(e: PointerEvent | FocusEvent) {
      if (
        active &&
        e.target instanceof Node &&
        active.contains(e.target) &&
        !(e.relatedTarget instanceof Node && active.contains(e.relatedTarget))
      )
        clear();
    }
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    document.addEventListener("pointerover", enter, options);
    document.addEventListener("pointerout", leave, options);
    document.addEventListener("focusin", enter, options);
    document.addEventListener("focusout", leave, options);
    for (const type of [
      "keydown",
      "pointerdown",
      "pointercancel",
      "scroll",
      "visibilitychange",
      "click",
    ])
      document.addEventListener(type, clear, options);
    for (const type of ["blur", "resize", "pagehide"])
      window.addEventListener(type, clear, { signal: events.signal });
    return () => {
      events.abort();
      clear();
    };
  }, [bar]);
  return local && <LocalTooltip {...local} />;
}
