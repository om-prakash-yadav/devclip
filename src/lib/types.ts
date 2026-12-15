export type ContentType =
  | "code"
  | "json"
  | "sql"
  | "url"
  | "error_log"
  | "color"
  | "plain_text"
  | "image"
  | "files";

/** What a clip holds. */
export type ClipKind = "text" | "image" | "files";

/** How a search result matched: FTS5 keywords, local embeddings, or both. */
export type MatchKind = "keyword" | "semantic" | "both";

export type ModelState = "not_loaded" | "downloading" | "loading" | "ready" | "failed";

export interface IndexStatus {
  modelState: ModelState;
  /** Model files are on disk, so semantic search works offline. */
  modelCached: boolean;
  indexed: number;
  total: number;
  error: string | null;
}

export interface ClipSummary {
  id: number;
  /** Single-line preview with secrets masked. */
  preview: string;
  contentType: ContentType;
  isSensitive: boolean;
  /** Unix epoch milliseconds. */
  createdAt: number;
  charCount: number;
  /** Null when listing recent history (no query). */
  matchKind: MatchKind | null;
  pinned: boolean;
  kind: ClipKind;
  /** PNG data URL preview, image clips only. */
  thumb: string | null;
}

export interface ClipDetail {
  id: number;
  content: string;
  contentType: ContentType;
  isSensitive: boolean;
  createdAt: number;
  charCount: number;
  lineCount: number;
  /** True when `content` has secrets replaced by `[REDACTED:kind]`. */
  redacted: boolean;
  findings: string[];
  pinned: boolean;
  kind: ClipKind;
  /** Full PNG data URL, image clips only. */
  image: string | null;
}

// ───────────── Bar & general settings ─────────────

export type BarEdge = "top" | "bottom" | "left" | "right";
export type BarSize = "small" | "medium" | "large";

export interface GeneralSettings {
  historyLimit: number;
  captureProtection: boolean;
  barEnabled: boolean;
  barEdge: BarEdge;
  /** Monitor name; null = primary. */
  barMonitor: string | null;
  barSize: BarSize;
}

export interface BarLayout {
  edge: BarEdge;
  size: BarSize;
}

export interface MonitorInfo {
  name: string | null;
  width: number;
  height: number;
  primary: boolean;
}

// ───────────── Bar context ─────────────

export interface SelectedItem {
  path: string;
  name: string;
  /** Lower-case extension without the dot; empty for folders. */
  ext: string;
  isDir: boolean;
}

export interface MediaState {
  app: string;
  title: string;
  artist: string;
  playing: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canPlayPause: boolean;
  thumb: string | null;
  /** Position when this state was read; null if the player has no timeline. */
  positionMs: number | null;
  durationMs: number | null;
  canSeek: boolean;
  /** Playing in a browser whose video can be popped out into picture-in-picture. */
  canPip: boolean;
}

export interface BarContext {
  /** null when File Explorer isn't the active window. */
  selection: SelectedItem[] | null;
  media: MediaState | null;
  /** Editable text selected in the foreground app. */
  text: TextSelectionInfo | null;
}

export interface TextSelectionInfo {
  words: number;
  chars: number;
  tooLong: boolean;
}

export type RewriteOutcome = "rewritten" | "unchanged" | "cancelled";

/** Events for the rewrite overlay window. Rects are [x, y, w, h] in physical px. */
export type RewriteOverlayEvent =
  | { kind: "start"; id: number; rects: [number, number, number, number][]; pillBelow: boolean; scale: number }
  | { kind: "delta"; id: number; text: string }
  | { kind: "applying"; id: number }
  | { kind: "done"; id: number; changed: boolean }
  | { kind: "error"; id: number; message: string }
  | { kind: "cancelled"; id: number };

export type FileAction = "to_png" | "to_jpg" | "to_pdf" | "resize_half" | "zip";
export type MediaCommand =
  | "play_pause"
  | "next"
  | "previous"
  /** Jump to a position, in ms from the start of the track. */
  | { seek: number };

export interface ActionOutcome {
  message: string;
  outputs: string[];
}

// ───────────── AI ─────────────

export type AiAction = "explain_error" | "json_to_typescript" | "json_to_zod" | "format_sql" | "diff" | "custom";

export type Provider = "groq" | "openai" | "anthropic" | "gemini" | "openrouter";

export interface AiSettings {
  /** Provider AI actions go to. */
  provider: Provider;
  /** Chosen model per provider. */
  models: Record<Provider, string>;
}

export interface AiSettingsView {
  settings: AiSettings;
  /** Which providers have an API key stored (keys never reach the UI). */
  keys: Record<Provider, boolean>;
  keychainError: string | null;
}

export interface AiRequest {
  requestId: string;
  action: AiAction;
  clipIds: number[];
  customPrompt?: string;
  sendSecretsUnmasked: boolean;
}

export type AiStreamEvent =
  | {
      kind: "started";
      requestId: string;
      provider: Provider;
      model: string;
      notice: string | null;
      maskedSecrets: number;
    }
  | { kind: "delta"; requestId: string; text: string }
  | { kind: "done"; requestId: string }
  | { kind: "error"; requestId: string; message: string }
  | { kind: "cancelled"; requestId: string };
