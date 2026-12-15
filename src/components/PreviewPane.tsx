import { useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { absoluteTime, formatCount } from "../lib/format";
import { highlight, prettyJson } from "../lib/highlight";
import type { ClipDetail, ClipSummary } from "../lib/types";
import { EyeIcon, LockIcon } from "./icons";
import { TypeBadge } from "./TypeBadge";

interface PreviewPaneProps {
  clip: ClipSummary | null;
  revealed: boolean;
  onToggleReveal: () => void;
}

export function PreviewPane({ clip, revealed, onToggleReveal }: PreviewPaneProps) {
  const [detail, setDetail] = useState<ClipDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clipId = clip?.id ?? null;

  useEffect(() => {
    if (clipId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setError(null);
    api
      .getClip(clipId, revealed)
      .then((d) => !cancelled && setDetail(d))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [clipId, revealed]);

  if (!clip) {
    return <div className="flex h-full items-center justify-center text-xs text-zinc-600">Nothing selected</div>;
  }
  if (error) {
    return <div className="flex h-full items-center justify-center px-6 text-xs text-rose-300">{error}</div>;
  }
  // Keep showing the previous clip until the new one arrives to avoid flicker.
  if (!detail) {
    return <div className="h-full" />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="scroll-thin selectable min-h-0 flex-1 overflow-auto px-4 py-3">
        <ClipBody detail={detail} />
      </div>
      <Metadata detail={detail} revealed={revealed} onToggleReveal={onToggleReveal} />
    </div>
  );
}

function ClipBody({ detail }: { detail: ClipDetail }) {
  const { content, contentType, redacted } = detail;
  if (detail.kind === "image" && detail.image) {
    return (
      <div className="flex h-full items-center justify-center">
        <img
          src={detail.image}
          alt={content}
          draggable={false}
          className="max-h-full max-w-full rounded-md object-contain ring-1 ring-zinc-800 [background:repeating-conic-gradient(#27272a_0_25%,#18181b_0_50%)_0_0/16px_16px]"
        />
      </div>
    );
  }
  if (detail.kind === "files") {
    return <FileList paths={content.split("\n").filter(Boolean)} />;
  }
  if (contentType === "color") {
    return (
      <div className="flex flex-col items-start gap-3">
        <div className="h-28 w-full rounded-lg ring-1 ring-inset ring-white/15" style={{ background: content.trim() }} />
        <code className="font-mono text-[14px] text-zinc-100">{content.trim()}</code>
      </div>
    );
  }

  const highlighted = useMemo(() => {
    // Masked content is shown as plain text so the redaction markers stay visible.
    if (redacted) return null;
    const source = contentType === "json" ? prettyJson(content) : content;
    return highlight(source, contentType);
  }, [content, contentType, redacted]);

  const pre = "whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-zinc-200";

  if (highlighted) {
    // highlight.js escapes its input, so this HTML contains only its own spans.
    return <pre className={pre} dangerouslySetInnerHTML={{ __html: highlighted.html }} />;
  }
  if (redacted) {
    return <pre className={pre}>{renderRedactions(content)}</pre>;
  }
  if (contentType === "error_log") {
    return <pre className={pre}>{renderErrorLog(content)}</pre>;
  }
  if (contentType === "url") {
    return <p className="break-all font-mono text-[13px] text-blue-300">{content}</p>;
  }
  return <pre className={pre}>{content}</pre>;
}

function FileList({ paths }: { paths: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {paths.map((path) => {
        const name = path.split(/[\\/]/).pop() || path;
        return (
          <li key={path} className="flex flex-col rounded-md bg-zinc-900/60 px-3 py-2 ring-1 ring-inset ring-zinc-800">
            <span className="text-[13px] text-zinc-100">{name}</span>
            <span className="truncate font-mono text-[11px] text-zinc-500" title={path}>
              {path}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function renderRedactions(text: string) {
  return text.split(/(\[REDACTED:[a-z_]+\])/g).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="rounded bg-amber-400/15 px-1 text-amber-300 ring-1 ring-inset ring-amber-400/30">
        {part}
      </span>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

const ERROR_LINE = /\b(error|exception|fatal|panic(ked)?|failed|traceback|caused by)\b|^\w*(Error|Exception):/i;
const FRAME_LINE = /^\s+(at\s|File\s"|#\d+\s)/;

function renderErrorLog(text: string) {
  return text.split("\n").map((line, i) => {
    const cls = FRAME_LINE.test(line) ? "text-zinc-500" : ERROR_LINE.test(line) ? "text-rose-300" : undefined;
    return (
      <span key={i} className={cls}>
        {line}
        {"\n"}
      </span>
    );
  });
}

function Metadata({
  detail,
  revealed,
  onToggleReveal,
}: {
  detail: ClipDetail;
  revealed: boolean;
  onToggleReveal: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-zinc-800/80 px-4 py-2.5 text-[11px] text-zinc-500">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TypeBadge type={detail.contentType} />
        {detail.kind === "text" && <span>{formatCount(detail.charCount, "char")}</span>}
        {detail.kind === "text" && <span>{formatCount(detail.lineCount, "line")}</span>}
        {detail.kind === "files" && <span>{formatCount(detail.lineCount, "file")}</span>}
        {detail.kind === "image" && <span>{detail.content.replace(/^Image /, "")}</span>}
        {detail.pinned && <span className="text-violet-300/80">Pinned</span>}
        <span className="ml-auto">{absoluteTime(detail.createdAt)}</span>
      </div>
      {detail.isSensitive && (
        <div className="flex items-center gap-2 rounded-md bg-amber-400/5 px-2 py-1.5 text-amber-300/90 ring-1 ring-inset ring-amber-400/15">
          <LockIcon />
          <span className="min-w-0 flex-1 truncate">
            Secret Guard: {detail.findings.length > 0 ? detail.findings.join(", ").replaceAll("_", " ") : "sensitive content"}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleReveal}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-amber-200 hover:bg-amber-400/10"
          >
            <EyeIcon off={revealed} />
            {revealed ? "Hide" : "Reveal"}
            <kbd className="ml-1 font-sans text-[10px] text-amber-300/60">Alt+R</kbd>
          </button>
        </div>
      )}
    </div>
  );
}
