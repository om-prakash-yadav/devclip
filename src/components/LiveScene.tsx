import { useEffect, useRef } from "react";

/** Both original paintings use the same composition and coordinate space. */
export default function LiveScene({ id, desktop = false }: { id: string; desktop?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const rain = id === "neon-rain";
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const leaf = new Path2D("M0 9 L-1 4 -8 3 -6 1 -11 -4 -5 -3 -6 -7 -2 -4 0 -12 3 -4 7 -7 6 -2 11 -3 7 1 9 3 1 4 Z");
    const particles = Array.from({length:rain ? 340 : 90}, () => ({
      x:Math.random(), y:Math.random(), depth:.2+Math.random()*.8, phase:Math.random()*6.28,
    }));
    let request = 0, last = 0;
    function paint(c: CanvasRenderingContext2D, t: number) {
      c.clearRect(0, 0, 1672, 941);
      for (const [i, p] of particles.entries()) {
        const d = p.depth;
        const wave = Math.sin(t * 1.6 + p.phase);
        if (rain) {
          if (i < 24) {
            const age = (p.y + t * .9) % 1;
            c.strokeStyle = `rgba(180,225,255,${.45 * (1-age)})`;
            c.lineWidth = 1;
            c.beginPath();
            c.ellipse(360+p.x*480, 785+p.depth*145, age*34, age*4, -.06, 0, 6.29);
            c.stroke();
            continue;
          }
          const y = (p.y*1050 + t*(640+950*d))%1050;
          const x = (p.x*1720 + 60 - y*.055)%1720;
          c.strokeStyle = `rgba(185,225,255,${.08+.26*d})`;
          c.lineWidth = .4+d;
          c.beginPath(); c.moveTo(x,y); c.lineTo(x+2*d,y-36*d); c.stroke();
        } else {
          const falling = i < 20;
          const progress = (p.y + t*(.033+d*.048)) % 1;
          const y = falling ? progress*1050-50 : 980-progress*780;
          const x = ((p.x*1800 + progress*720 + 28*wave + 1800)%1800)-60;
          c.save();
          c.translate(x,y);
          c.globalAlpha = Math.min(1, Math.sin(progress*Math.PI)*3)*d;
          if (falling) {
            c.rotate(p.phase + wave + t*.55);
            c.scale(d*1.6, d*1.6*Math.cos(t*2+p.phase));
            c.fillStyle = i%2 ? "#db361e" : "#922134";
            c.fill(leaf);
          } else {
            c.fillStyle = "#ffde85";
            c.shadowColor = "#ff6200"; c.shadowBlur = 7;
            c.rotate(-.6); c.fillRect(0,0,6*d,2*d);
          }
          c.restore();
        }
      }
    }
    function frame(now: number) {
      if (now - last >= 1000/30 - 1) {
        paint(ctx!, now/1000);
        last = now;
      }
      request = requestAnimationFrame(frame);
    }
    function sync() {
      cancelAnimationFrame(request);
      ctx!.clearRect(0,0,1672,941);
      if (!document.hidden && (desktop || !motion.matches)) request = requestAnimationFrame(frame);
    }
    ctx.scale(el.width/1672, el.height/941);
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    sync();
    return () => {
      cancelAnimationFrame(request);
      document.removeEventListener("visibilitychange", sync);
      motion.removeEventListener("change", sync);
    };
  }, [id, desktop]);
  return <div className="pointer-events-none absolute inset-0 overflow-hidden bg-black">
    <img className="absolute inset-0 size-full object-cover object-[65%_40%]" src={`/wallpapers/${id}.png`} alt="" />
    <canvas ref={canvas} className="absolute inset-0 size-full object-cover object-[65%_40%]"
      width={desktop ? 1672 : 836} height={desktop ? 941 : 471} />
  </div>;
}
