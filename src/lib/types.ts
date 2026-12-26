export type ContentType =
  | "code"
  | "json"
  | "sql"
  | "url"
  | "error_log"
  | "color"
  | "email"
  | "phone"
  | "path"
  | "markdown"
  | "command"
  | "plain_text"
  | "image"
  | "files";

export interface ClipFilters {
  types: ContentType[];
  pinned: boolean;
  sensitive: boolean;
  days: 0 | 1 | 7 | 30;
}

/** Windows app colour mode. */
export type Theme = "light" | "dark";

/** What a clip holds. */
export type ClipKind = "text" | "image" | "files";

export interface ClipSummary {
  id: number;
  /** Single-line preview with secrets masked. */
  preview: string;
  contentType: ContentType;
  isSensitive: boolean;
  /** Unix epoch milliseconds. */
  createdAt: number;
  charCount: number;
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
  barPet: boolean;
  companion: "murphy" | "rover";
  barEdge: BarEdge;
  /** Monitor name; null = primary. */
  barMonitor: string | null;
  barSize: BarSize;
}

export interface BarLayout {
  pet: boolean;
  companion: GeneralSettings["companion"];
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
  rateMilli: number;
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

export type RewriteMode = "polish" | "shorten" | "professional" | "bullets";
export type RewriteOutcome = "rewritten" | "unchanged" | "cancelled";

/** Events for the rewrite overlay window. Rects are [x, y, w, h] in physical px. */
export type RewriteOverlayEvent =
  | { kind: "start"; id: number; rects: [number, number, number, number][]; pillBelow: boolean; scale: number }
  | { kind: "delta"; id: number; text: string }
  | { kind: "applying"; id: number }
  | { kind: "done"; id: number; changed: boolean }
  | { kind: "error"; id: number; message: string }
  | { kind: "cancelled"; id: number };

export type FileAction = "to_pdf" | "zip" | { export: { format: string; percent: number } };
export type PaletteView = "clipboard" | "settings" | "events" | "focus" | { images: string[] };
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

export type AiAction = "summarize" | "draft_reply" | "tasks" | "translate" | "excel"
  | "explain_error" | "json_to_typescript" | "json_to_zod" | "format_sql" | "diff" | "custom";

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
