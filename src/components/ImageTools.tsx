import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { CloseIcon, FluentButton } from "./fluent";

const formats = ["PNG", "JPG", "WebP", "AVIF", "GIF", "BMP", "TIFF", "ICO", "TGA", "QOI", "PAM", "FF", "HDR", "EXR"];
const close = () => void api.hidePalette();
type Preview = [number, number, string];

export function ImageTools({ paths }: { paths: string[] }) {
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const [previewError, setPreviewError] = useState("");
  const [format, setFormat] = useState("original");
  const [percent, setPercent] = useState(100);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const path = paths[index];
  const batch = paths.length > 1;
  const name = path.split(/[\\/]/).pop();
  const scale = (n: number) => Math.max(1, Math.round(n * percent / 100));
  const width = preview && scale(preview[0]);
  const height = preview && scale(preview[1]);
  const icon = format === "ico" || (format === "original" && /\.ico$/i.test(path));
  const oversized = width && height && (Math.max(width, height) > (icon ? 256 : 65535) || width * height > 64000000);
  const unchanged = percent === 100 && (format === "original" || paths.every(p =>
    p.split(".").pop()?.toLowerCase().replace(/^jpeg$/, "jpg").replace(/^tif$/, "tiff") === format));

  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);

  useEffect(() => {
    let live = true;
    setPreview(undefined);
    setPreviewError("");
    const timer = window.setTimeout(() => {
      void invoke<Preview>("image_preview", { path }).then(value => {
        if (live) setPreview(value);
      }).catch(e => { if (live) setPreviewError(errorMessage(e)); });
    }, 60);
    return () => { live = false; clearTimeout(timer); };
  }, [path]);

  function clearNotice() { setMessage(""); setError(""); }
  async function run(action: "export" | "to_pdf" | "zip" | "copy") {
    clearNotice();
    setBusy(true);
    try {
      if (action === "copy") {
        await api.copyPaths(paths);
        setMessage(batch ? "Paths copied" : "Path copied");
      } else {
        const result = await api.runFileAction(action === "export" ? { export: { format, percent } } : action, paths);
        setMessage(result.message + " · " + (result.outputs.length === 1 ? result.outputs[0] : "Beside originals"));
      }
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  return (
    <section className="fluent-pane absolute inset-0 flex flex-col text-sm text-zinc-100" role="dialog" aria-label="Image tools">
      <header className="glass-divider flex items-center gap-3 border-b px-6 py-4">
        <h1 className="text-xl font-semibold">Image tools</h1>
        <span className="text-zinc-300">{paths.length} selected</span>
        <button className="dismiss-button glass-hover ml-auto" aria-label="Close image tools" data-tip="Close (Esc)" onClick={close}><CloseIcon /></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[42%_1fr] gap-7 px-6 py-5">
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="settings-card grid min-h-0 flex-1 place-items-center overflow-hidden rounded-xl p-4">
            {preview ? <img key={path} className="anim-rise h-full min-h-0 w-full object-contain" style={{ maxWidth: preview[0], maxHeight: preview[1] }} src={"data:image/png;base64," + preview[2]} alt="Original preview" />
              : <p className="break-all text-zinc-300">{previewError || "Loading preview…"}</p>}
          </div>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium" data-tip={path}>{name}</p>
              <p className="text-xs tabular-nums text-zinc-300">{preview && preview[0] + " × " + preview[1] + " px"}</p>
            </div>
            {batch && <>
              <FluentButton title="Previous image" disabled={!index} onClick={() => setIndex(index - 1)}>‹</FluentButton>
              <span className="tabular-nums">{index + 1}/{paths.length}</span>
              <FluentButton title="Next image" disabled={index === paths.length - 1} onClick={() => setIndex(index + 1)}>›</FluentButton>
            </>}
          </div>
        </div>
        <div className="scroll-thin overflow-y-auto pr-1">
          <div className="flex items-center justify-between">
            <label className="font-semibold" htmlFor="image-format">Output format</label>
            <select id="image-format" className="glass-panel h-9 w-44 rounded-lg px-3" value={format} disabled={busy}
              onChange={e => { clearNotice(); setFormat(e.target.value); }}>
              <option value="original">{paths.some(p => /\.(ppm|pgm|pbm|pnm)$/i.test(p)) ? "Original (PNM → PAM)" : "Keep original"}</option>
              {formats.map(f => <option key={f} value={f.toLowerCase()}>{f === "FF" ? "Farbfeld (FF)" : f}</option>)}
            </select>
          </div>
          <div className="settings-card mt-4 rounded-xl p-4">
            <div className="flex items-center gap-3">
              <label className="font-semibold" htmlFor="resize-scale">Resize</label>
              <span className="text-xs text-zinc-300">{width && height ? width + " × " + height + " px" : ""}</span>
              <output className="ml-auto text-base font-semibold tabular-nums text-(--fluent-highlight)">{percent}%</output>
            </div>
            <input id="resize-scale" className="image-range my-3 w-full" type="range" min="1" max="400" step="1" value={percent}
              disabled={busy} aria-valuetext={percent + "%"} style={{ backgroundSize: ((percent - 1) / 399 * 100) + "% 4px" }}
              onChange={e => { clearNotice(); setPercent(Number(e.target.value)); }} />
            <div className="flex gap-2">
              {[25, 50, 75, 100, 200].map(n => <button className="scale-preset glass-hover flex-1 rounded-md py-1 text-xs"
                key={n} disabled={busy} aria-pressed={percent === n} onClick={() => { clearNotice(); setPercent(n); }}>{n}%</button>)}
            </div>
          </div>
          <p className="mt-3 text-xs text-zinc-300">{batch ? "Scale applies to every image. " : ""}Aspect ratio locked. Originals stay unchanged.</p>
          <p className="mt-1 text-xs text-zinc-300">Still images only. Animated files export their first frame.</p>
          <h2 className="mb-2 mt-4 font-semibold">Other actions on originals</h2>
          <div className="flex flex-wrap gap-2">
            <FluentButton disabled={busy} onClick={() => void run("to_pdf")}>{batch ? "Combine to PDF" : "Save as PDF"}</FluentButton>
            <FluentButton disabled={busy} onClick={() => void run("zip")}>Create ZIP</FluentButton>
            <FluentButton disabled={busy} onClick={() => void run("copy")}>{batch ? "Copy paths" : "Copy path"}</FluentButton>
          </div>
        </div>
      </div>
      <footer className="glass-divider flex items-center gap-5 border-t px-6 py-4">
        <p role="status" className="scroll-thin max-h-12 min-w-0 flex-1 overflow-auto break-words text-xs">
          {error || message || (busy ? "Working…" : oversized ? icon ? "Reduce the size to 256 × 256 px or smaller for ICO." : "Reduce the size to 64 megapixels or less." : unchanged ? "Choose a new format or adjust the size." : "Copies will be saved next to the originals.")}
        </p>
        <FluentButton accent disabled={busy || unchanged || !!oversized} onClick={() => void run("export")}>
          {busy ? "Working…" : batch ? "Export " + paths.length + " images" : "Export image"}
        </FluentButton>
      </footer>
    </section>
  );
}
