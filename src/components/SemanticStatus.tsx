import { useIndexStatus } from "../hooks/useIndexStatus";
import type { IndexStatus } from "../lib/types";
import { SparkleIcon } from "./icons";

type Tone = "ok" | "busy" | "idle" | "error";

const TONES: Record<Tone, string> = {
  ok: "text-violet-300/80",
  busy: "text-amber-300/90 animate-pulse",
  idle: "text-zinc-600",
  error: "text-rose-300/80",
};

function describe(status: IndexStatus): { tone: Tone; label: string; title: string } {
  const pending = Math.max(0, status.total - status.indexed);
  switch (status.modelState) {
    case "downloading":
      return {
        tone: "busy",
        label: "Downloading model…",
        title: "One-time download of the on-device search model (~90 MB). Keyword search works meanwhile.",
      };
    case "loading":
      return { tone: "busy", label: "Loading model…", title: "Loading the on-device search model from disk." };
    case "failed":
      return {
        tone: "error",
        label: "Keyword only",
        title: `Semantic search unavailable: ${status.error ?? "model failed to load"}. Retrying automatically.`,
      };
    default:
      break;
  }
  if (!status.modelCached && status.indexed === 0) {
    return {
      tone: "idle",
      label: "Keyword only",
      title: "Semantic search starts after the on-device search model downloads (~90 MB) on your first copy.",
    };
  }
  if (pending > 0) {
    return {
      tone: "busy",
      label: `Indexing ${status.indexed}/${status.total}`,
      title: "Embedding clips locally for semantic search.",
    };
  }
  return {
    tone: "ok",
    label: "Semantic",
    title: `Hybrid search: keywords + local embeddings · ${status.indexed.toLocaleString()} clips indexed, 100% offline.`,
  };
}

export function SemanticStatus() {
  const status = useIndexStatus();
  if (!status) return null;
  const { tone, label, title } = describe(status);
  return (
    <span title={title} className={`flex shrink-0 items-center gap-1 text-[11px] ${TONES[tone]}`}>
      <SparkleIcon className="h-3 w-3" />
      {label}
    </span>
  );
}
