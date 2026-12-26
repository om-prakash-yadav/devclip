import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../lib/api";
import { another, categories, pictures, isLive, type Picture } from "../lib/wallpapers";
import { LiveScene } from "./ScenePlayer";
import { ComboBox, FluentButton, InfoBar } from "./fluent";

const intervals = [
  { value: "0", label: "Once" },
  { value: "15", label: "Every 15 min" },
  { value: "60", label: "Hourly" },
  { value: "1440", label: "Daily" },
];

// Decode one original at a time. Keep only small previews in the settings UI,
// including when a 10K image appears in both the hero and the thumbnail list.
const previews = new Map<string, string>();
let queue = Promise.resolve();
function thumbnail(picture: Picture) {
  const image = new Image();
  image.src = `/wallpapers/${picture.id}.jpg`;
  return image.decode().then(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = Math.round(1280 * image.naturalHeight / image.naturalWidth);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not draw wallpaper preview");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    previews.set(picture.id, canvas.toDataURL("image/jpeg", 0.88));
    image.removeAttribute("src");
  });
}

function Preview({ picture, className }: { picture: Picture; className: string }) {
  const [src, setSrc] = useState(() => previews.get(picture.id));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    queue = queue.then(async () => {
      if (!active) return;
      if (!previews.has(picture.id)) await thumbnail(picture);
      if (active) setSrc(previews.get(picture.id));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [picture]);
  return src ? <img className={className} src={src} alt={picture.title} /> :
    <span className={`grid place-items-center text-xs ${className}`}>{failed ? "Preview unavailable" : picture.title}</span>;
}

// Keep scheduling in the main window so closing Settings doesn't cancel it.
function useWallpaper() {
  const [applied, setApplied] = useState<Picture>();
  const [minutes, setMinutes] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function apply(picture: Picture, interval: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await invoke(isLive(picture) ? "live_wallpaper" : "set_wallpaper", { id: picture.id });
      setApplied(picture);
      setMinutes(isLive(picture) ? "0" : interval);
    } catch (err) {
      setMinutes("0");
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!applied || minutes === "0" || busy) return;
    const timer = window.setTimeout(() => void apply(another(applied), minutes), Number(minutes) * 60000);
    return () => window.clearTimeout(timer);
  }, [applied, minutes, busy]);

  async function stop() {
    setMinutes("0");
    if (!isLive(applied)) return;
    setBusy(true);
    try {
      await invoke("live_wallpaper", {id:null});
      setApplied(undefined);
      setError("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return { applied, minutes, busy, error, apply, stop };
}

const Session = createContext<ReturnType<typeof useWallpaper> | null>(null);
export function WallpaperSession({ children }: { children: ReactNode }) {
  const value = useWallpaper();
  return <Session.Provider value={value}>{children}</Session.Provider>;
}

export function WallpaperPage() {
  const session = useContext(Session)!;
  const [preview, setPreview] = useState(session.applied ?? pictures[0]);
  const live = isLive(preview);
  const [interval, setIntervalChoice] = useState(session.minutes);
  const rotating = session.minutes !== "0";
  return (
    <section className="flex flex-col gap-3 pb-2">
      <div className="flex items-center gap-1">
        {categories.map(category => (
          <button key={category} aria-pressed={preview.category === category}
            className="glass-hover rounded-full px-3 py-1.5 text-xs text-zinc-300 aria-pressed:bg-accent aria-pressed:text-white"
            onClick={() => setPreview(pictures.find(p => p.category === category)!)}>
            {category}
          </button>
        ))}
        <button className="glass-hover ml-auto rounded-lg px-2 py-1 text-xs" onClick={() => setPreview(another(preview))}>Shuffle preview</button>
      </div>
      <div className="relative h-44 overflow-hidden rounded-xl bg-black">
        {live ? <LiveScene id={preview.id} /> : <Preview key={preview.id} className="size-full object-cover" picture={preview} />}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-4 pb-3 pt-10 text-white">
          <div className="text-base font-semibold">{preview.title}</div>
          <div className="text-[11px] opacity-90">{preview.by}{!live && ` · ${preview.license} · GNOME Backgrounds`}</div>
        </div>
      </div>
      <div className={live ? "grid grid-cols-2 gap-3" : "grid grid-cols-3 gap-3"}>
        {pictures.filter(p => p.category === preview.category).map(p => (
          <button key={p.id} aria-pressed={preview.id === p.id} onClick={() => setPreview(p)}
            className="overflow-hidden rounded-lg aria-pressed:ring-2 aria-pressed:ring-accent">
            {live ? <img className="h-14 w-full object-cover object-[65%_30%]" src={`/wallpapers/${p.id}.png`} alt={p.title} /> :
              <Preview className="h-14 w-full object-cover" picture={p} />}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isLive(session.applied) && <FluentButton disabled={session.busy} onClick={() => void session.stop()}>Stop live wallpaper</FluentButton>}
        {!live && <ComboBox<string> label="Change wallpaper" options={intervals} value={interval} onChange={setIntervalChoice} width={152} />}
        <FluentButton className="ml-auto" disabled={session.busy} accent onClick={() => void session.apply(preview, interval)}>
          {session.busy ? "Applying…" : live ? "Set live wallpaper" : interval !== "0" ? "Set & rotate" : "Set wallpaper"}
        </FluentButton>
      </div>
      <p className="text-xs text-zinc-400">{live ? "Animated effects run behind your icons until you stop them or exit DevClip. Your Windows wallpaper stays underneath." : "Applies to your Windows desktop. Rotation uses the selected category until DevClip exits. The last wallpaper stays in place."}</p>
      {session.applied && <div role="status" className="flex items-center justify-between gap-2 text-xs">
        Last set · {session.applied.title} {rotating && `· ${session.applied.category} · ${intervals.find(i => i.value === session.minutes)?.label}`}
        {rotating && <FluentButton disabled={session.busy} onClick={() => { session.stop(); setIntervalChoice("0"); }}>Stop rotation</FluentButton>}
      </div>}
      {session.error && <InfoBar tone="error">{session.error}</InfoBar>}
    </section>
  );
}
