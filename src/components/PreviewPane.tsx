import { useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { absoluteTime, formatCount } from "../lib/format";
import { highlight, prettyJson } from "../lib/highlight";
import type { ClipDetail, ClipSummary } from "../lib/types";
import { EyeIcon, LockIcon } from "./icons";
import { UrlCode } from "./UrlCode";
import { TypeBadge } from "./TypeBadge";
import { ComboBox } from "./fluent";
import { pasteTools } from "../lib/pasteAs";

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
    return <div className="flex h-full items-center justify-center text-xs text-zinc-500">Nothing selected</div>;
  }
  if (error) {
    return <div className="flex h-full items-center justify-center px-6 text-xs text-rose-300">{error}</div>;
  }
  // Never leave a stale QR code or a revealed secret visible during a fetch.
  if (!detail || detail.id !== clipId || (detail.isSensitive && !revealed && !detail.redacted)) {
    return <div className="h-full" />;
  }

  return (
    <div key={detail.id} className="anim-fade flex h-full min-h-0 flex-col">
      <PastePreview detail={detail} />
      <Metadata detail={detail} revealed={revealed} onToggleReveal={onToggleReveal} />
    </div>
  );
}

function PastePreview({ detail }: { detail: ClipDetail }) {
  const tools = useMemo(() => pasteTools(detail), [detail]);
  const [choice, setChoice] = useState("");
  const [error, setError] = useState("");
  const tool = tools.find(t => t.label === choice);
  const result = useMemo(() => tool?.run(), [tool]);
  async function send(paste: boolean) {
    if (!result) return;
    try {
      await api.pasteText(result, paste);
      setChoice("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <>
      {tools.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3 text-xs text-zinc-300">
          <ComboBox<string> label="Paste as" width={168} value={tool?.label ?? ""}
            options={[{ value: "", label: choice ? "Show original" : "Paste as…" },
              ...tools.map(t => ({ value: t.label, label: t.label }))]}
            onChange={value => { setChoice(value); setError(""); }} />
          {tool && <>
            <button className="glass-panel glass-hover rounded-lg px-3 py-2" onClick={() => void send(false)}>Copy</button>
            <button className="rounded-lg bg-violet-600 px-3 py-2 text-white hover:bg-violet-500" onClick={() => void send(true)}>Paste</button>
          </>}
          {error && <span role="alert" className="text-rose-300">{error}</span>}
        </div>
      )}
      <div key={choice} className="scroll-thin selectable min-h-0 flex-1 overflow-auto px-5 py-4">
        {result !== undefined
          ? <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-relaxed text-zinc-200">{result}</pre>
          : <ClipBody detail={detail} />}
      </div>
    </>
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
          className="max-h-full max-w-full rounded-xl object-contain shadow-[0_12px_30px_-12px_rgba(0,0,0,0.5)] ring-1 ring-(--glass-rim) [background:repeating-conic-gradient(var(--color-zinc-800)_0_25%,var(--color-zinc-900)_0_50%)_0_0/16px_16px]"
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
        <div
          className="h-28 w-full rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.35),inset_0_0_0_1px_rgba(255,255,255,0.12),0_12px_30px_-14px_rgba(0,0,0,0.5)]"
          style={{ background: content.trim() }}
        />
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

  const pre = `whitespace-pre-wrap break-words leading-relaxed text-zinc-200 ${
    ["plain_text", "email", "phone", "markdown"].includes(contentType) ? "font-sans text-[14px]" : "font-mono text-[13px]"
  }`;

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
    return <UrlCode url={content.trim()} />;
  }
  return <pre className={pre}>{content}</pre>;
}

function FileList({ paths }: { paths: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {paths.map((path) => {
        const name = path.split(/[\\/]/).pop() || path;
        return (
          <li key={path} className="glass-panel glass-hover flex flex-col rounded-xl px-3.5 py-2.5">
            <span className="text-[13px] text-zinc-100">{name}</span>
            <span className="truncate font-sans text-[12px] text-zinc-500" data-tip={path}>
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
    <div className="flex shrink-0 flex-col gap-2 px-5 pb-4 text-[11px] text-zinc-400">
      <details>
        <summary onMouseDown={(e) => e.preventDefault()} className="ml-auto w-fit cursor-pointer text-zinc-300 hover:text-zinc-50">Details</summary>
        <div className="anim-fade mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <TypeBadge type={detail.contentType} />
          {detail.kind === "text" && <span>{formatCount(detail.charCount, "char")}</span>}
          {detail.kind === "text" && <span>{formatCount(detail.lineCount, "line")}</span>}
          {detail.kind === "files" && <span>{formatCount(detail.lineCount, "file")}</span>}
          {detail.kind === "image" && <span>{detail.content.replace(/^Image /, "")}</span>}
          {detail.pinned && <span className="text-violet-300/80">Pinned</span>}
          <span className="ml-auto">{absoluteTime(detail.createdAt)}</span>
        </div>
      </details>
      {detail.isSensitive && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-400/[0.07] px-2.5 py-1.5 text-amber-300/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ring-1 ring-inset ring-amber-400/20">
          <LockIcon />
          <span className="min-w-0 flex-1 truncate">
            Secret Guard: {detail.findings.length > 0 ? detail.findings.join(", ").replaceAll("_", " ") : "sensitive content"}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            data-tip={revealed ? "Hide (Alt+R)" : "Reveal (Alt+R)"}
            onClick={onToggleReveal}
            className="glass-hover glass-lift flex items-center gap-1 rounded-lg px-2 py-0.5 text-amber-200 hover:bg-amber-400/10"
          >
            <EyeIcon off={revealed} />
            {revealed ? "Hide" : "Reveal"}
          </button>
        </div>
      )}
    </div>
  );
}
