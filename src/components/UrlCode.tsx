import { useMemo } from "react";
import { encodeUrl } from "../vendor/qr/encode.js";

export function UrlCode({ url, compact = false }: { url: string; compact?: boolean }) {
  const code = useMemo(() => {
    const matrix = encodeUrl(url);
    if (!matrix) return null;
    const size = matrix.length + 8;
    const path = matrix.map((row, y) => row.map((dark, x) =>
      dark ? "M" + (x+4) + " " + (y+4) + "h1v1h-1z" : ""
    ).join("")).join("");
    return { path, size };
  }, [url]);
  const side = code && (compact ? 196 : code.size * Math.max(2, Math.ceil(180 / code.size)));
  return <div className={`flex min-w-0 flex-col items-center ${compact ? "gap-2" : "gap-3"}`}>
    {code ? <>
      <svg role="img" aria-label="QR code for copied link" className="max-w-full rounded-lg bg-white"
        width={side ?? undefined} height={side ?? undefined}
        viewBox={"0 0 " + code.size + " " + code.size} shapeRendering="crispEdges">
        <path d={code.path} fill="black" />
      </svg>
      {!compact && <span className="text-xs text-zinc-300">Scan to open on your phone</span>}
    </> : <span className="text-xs text-amber-300">Link exceeds QR capacity.</span>}
    <p className={compact ? "w-full truncate text-center font-sans text-xs text-zinc-200" :
      "w-full break-all font-sans text-[13px] text-blue-300"}>{url}</p>
  </div>;
}
