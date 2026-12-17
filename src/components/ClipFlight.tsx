import { emit, listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";

type Flight = { from: [number, number]; to: [number, number]; label: string; done: string };

export function ClipFlight() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const font = "600 13px " + getComputedStyle(document.body).fontFamily;
    void document.fonts.load(font);
    let frame = 0;
    let live = true;
    const off = listen<Flight>("clip-flight", ({ payload }) => {
      if (!live || !canvas.current) return;
      cancelAnimationFrame(frame);
      const surface = canvas.current;
      const ctx = surface.getContext("2d");
      if (!ctx) { void emit(payload.done); return; }
      const { from, to, label, done } = payload;
      const dx = to[0] - from[0], dy = to[1] - from[1];
      const distance = Math.hypot(dx, dy);
      const duration = Math.min(510, 305 + distance * .13);
      const bend = Math.min(150, distance * .22);
      const point = (progress: number) => {
        const t = Math.max(0, Math.min(progress, 1));
        const u = t * t * (3 - 2 * t);
        const arc = 4 * u * (1 - u) * bend / distance;
        return [from[0] + dx * u - dy * arc, from[1] + dy * u + dx * arc];
      };
      const light = document.documentElement.dataset.theme === "light";
      const blue = light ? "#0071da" : "#72d9ff";
      const purple = light ? "#7451f0" : "#caacff";
      let start = 0;
      let landed = false;

      function draw(time: number) {
        if (!ctx || !live) return;
        if (!start) start = time;
        const elapsed = time - start;
        const p = elapsed / duration;
        const dpr = devicePixelRatio;
        const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
        if (surface.width !== w || surface.height !== h) {
          surface.width = w;
          surface.height = h;
        }
        ctx.clearRect(0, 0, w, h);
        const [x, y] = point(p);
        if (p < 1.18) {
          // A tapered ribbon follows the actual path, with a few drifting sparks.
          for (let i = 23; i >= 1; i--) {
            const a = 1 - i / 24;
            const [tx, ty] = point(p - i * .009);
            const [nx, ny] = point(p - (i - 1) * .009);
            ctx.globalAlpha = a * a * .78 * Math.min(1, p * 7);
            ctx.lineCap = "round";
            ctx.lineWidth = (.5 + a * 5) * dpr;
            ctx.strokeStyle = i > 10 ? purple : blue;
            ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(nx, ny); ctx.stroke();
            if (i % 3 === 0 && p < 1) {
              ctx.fillStyle = i % 2 ? purple : blue;
              ctx.beginPath();
              ctx.arc(tx + Math.cos(i * 7) * i, ty + Math.sin(i * 5) * i, 1.7 * dpr, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        if (p < 1) {
          const squeeze = Math.max(0, (p - .56) / .44);
          const size = (1 + .08 * Math.sin(Math.PI * p) - .94 * squeeze * squeeze) * dpr;
          ctx.save();
          ctx.globalAlpha = Math.min(1, (1 - p) * 14);
          ctx.translate(x, y);
          ctx.rotate(Math.sin(p * Math.PI) * Math.sign(dx) * .075);
          ctx.scale(size, size);
          ctx.font = font;
          const text = Array.from(label);
          while (text.length && ctx.measureText(text.join("")).width > 124) text.pop();
          const title = text.join("") + (text.join("") === label ? "" : "…");
          const width = Math.max(80, ctx.measureText(title).width + 47);
          const left = -width / 2;
          ctx.shadowColor = "#245baf55"; ctx.shadowBlur = 18 * dpr; ctx.shadowOffsetY = 4 * dpr;
          ctx.fillStyle = light ? "#f9fbfffa" : "#202538fa";
          ctx.beginPath(); ctx.roundRect(left, -16, width, 32, 11); ctx.fill();
          ctx.shadowColor = "transparent";
          const sheen = ctx.createLinearGradient(left, -16, -left, 16);
          sheen.addColorStop(0, purple); sheen.addColorStop(.5, "#a2e3ff"); sheen.addColorStop(1, blue);
          ctx.strokeStyle = sheen; ctx.lineWidth = 1.3; ctx.stroke();
          ctx.translate(left + 17, 0);
          ctx.fillStyle = blue;
          ctx.beginPath(); ctx.moveTo(0, -8); ctx.quadraticCurveTo(1, -1, 8, 0);
          ctx.quadraticCurveTo(1, 1, 0, 8); ctx.quadraticCurveTo(-1, 1, -8, 0);
          ctx.quadraticCurveTo(-1, -1, 0, -8); ctx.fill();
          ctx.fillStyle = light ? "#132543" : "#f0f6ff";
          ctx.textBaseline = "middle"; ctx.fillText(title, 13, 0);
          ctx.restore();
        } else {
          if (!landed) { landed = true; void emit(done); }
          const fade = Math.min(1, (elapsed - duration) / 190);
          ctx.globalAlpha = (1 - fade) ** 2;
          ctx.strokeStyle = blue; ctx.lineWidth = 2 * dpr;
          ctx.beginPath(); ctx.arc(x, y, (5 + 22 * fade) * dpr, 0, 2 * Math.PI); ctx.stroke();
          for (let i = 0; i < 9; i++) {
            const r = (9 + (i % 3 + 2) * 10 * fade) * dpr;
            ctx.fillStyle = i % 2 ? purple : blue;
            ctx.beginPath(); ctx.arc(x + Math.cos(i * .698) * r, y + Math.sin(i * .698) * r, 2 * dpr, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        if (elapsed < duration + 190) frame = requestAnimationFrame(draw);
        else ctx.clearRect(0, 0, w, h);
      }
      frame = requestAnimationFrame(draw);
    });
    return () => { live = false; cancelAnimationFrame(frame); void off.then(f => f()); };
  }, []);
  return <canvas ref={canvas} className="pointer-events-none block h-full w-full" aria-hidden />;
}
