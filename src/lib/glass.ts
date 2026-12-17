/**
 * Drives the hover-glass light (`.glass-hover` in index.css): one passive
 * pointer listener writes the cursor position, relative to the hovered glass
 * surface, into its `--mx` / `--my` custom properties, at most once a frame.
 */
export function installGlass() {
  const ua = navigator.userAgent;
  document.documentElement.dataset.os = ua.includes("Mac") ? "mac" : ua.includes("Windows") ? "windows" : "linux";

  let frame = 0;
  let last: PointerEvent | null = null;

  const update = () => {
    frame = 0;
    const e = last;
    if (!e || !(e.target instanceof Element)) return;
    // Nested glass (a button inside a card) lights both, nearest first.
    let el: Element | null = e.target.closest(".glass-hover");
    while (el instanceof HTMLElement) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
      el = el.parentElement?.closest(".glass-hover") ?? null;
    }
  };

  window.addEventListener(
    "pointermove",
    (e) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(update);
    },
    { passive: true },
  );
}
