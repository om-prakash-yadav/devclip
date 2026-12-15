import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AiRequest,
  AiSettings,
  AiSettingsView,
  AiStreamEvent,
  ActionOutcome,
  BarContext,
  BarLayout,
  FileAction,
  MediaCommand,
  MediaState,
  RewriteOutcome,
  RewriteOverlayEvent,
  SelectedItem,
  TextSelectionInfo,
  ClipDetail,
  GeneralSettings,
  MonitorInfo,
  ClipSummary,
  IndexStatus,
  Provider,
} from "./types";

/** Typed wrappers around the Rust IPC commands in `src-tauri/src/commands.rs`. */
export const api = {
  searchClips: (query: string, limit = 100) =>
    invoke<ClipSummary[]>("search_clips", { query, limit }),
  getClip: (id: number, reveal = false) => invoke<ClipDetail>("get_clip", { id, reveal }),
  pasteClip: (id: number) => invoke<void>("paste_clip", { id }),
  copyClip: (id: number) => invoke<void>("copy_clip", { id }),
  deleteClip: (id: number) => invoke<boolean>("delete_clip", { id }),
  hidePalette: () => invoke<void>("hide_palette"),
  getIndexStatus: () => invoke<IndexStatus>("get_index_status"),
  pasteText: (text: string, paste: boolean) => invoke<void>("paste_text", { text, paste }),
  togglePin: (id: number) => invoke<boolean>("toggle_pin", { id }),
  listPinned: () => invoke<ClipSummary[]>("list_pinned"),

  getGeneralSettings: () => invoke<GeneralSettings>("get_general_settings"),
  saveGeneralSettings: (settings: GeneralSettings) => invoke<GeneralSettings>("save_general_settings", { settings }),
  listMonitors: () => invoke<MonitorInfo[]>("list_monitors"),
  getBarContext: () => invoke<BarContext>("get_bar_context"),
  mediaControl: (command: MediaCommand) => invoke<void>("media_control", { command }),
  mediaPip: () => invoke<void>("media_pip"),
  rewriteSelection: () => invoke<RewriteOutcome>("rewrite_selection"),
  cancelRewrite: () => invoke<void>("cancel_rewrite"),
  runFileAction: (action: FileAction, paths: string[]) =>
    invoke<ActionOutcome>("run_file_action", { action, paths }),
  copyPaths: (paths: string[]) => invoke<void>("copy_paths", { paths }),
  openPalette: (settings = false) => invoke<void>("open_palette", { settings }),

  getAiSettings: () => invoke<AiSettingsView>("get_ai_settings"),
  saveAiSettings: (settings: AiSettings) => invoke<AiSettings>("save_ai_settings", { settings }),
  setApiKey: (provider: Provider, key: string) =>
    invoke<{ removedClips: number }>("set_api_key", { provider, key }),
  deleteApiKey: (provider: Provider) => invoke<void>("delete_api_key", { provider }),
  testAiProvider: (provider: Provider) => invoke<string[]>("test_ai_provider", { provider }),
  runAiAction: (request: AiRequest) => invoke<void>("run_ai_action", { request }),
  cancelAiAction: (requestId: string) => invoke<void>("cancel_ai_action", { requestId }),
};

export const events = {
  onClipsChanged: (handler: (id: number) => void): Promise<UnlistenFn> =>
    listen<number>("clips-changed", (e) => handler(e.payload)),
  onPaletteShown: (handler: () => void): Promise<UnlistenFn> =>
    listen("palette-shown", () => handler()),
  onIndexStatus: (handler: () => void): Promise<UnlistenFn> => listen("index-status", () => handler()),
  onAiStream: (handler: (event: AiStreamEvent) => void): Promise<UnlistenFn> =>
    listen<AiStreamEvent>("ai-stream", (e) => handler(e.payload)),
  onOpenSettings: (handler: () => void): Promise<UnlistenFn> => listen("open-settings", () => handler()),
  onBarLayout: (handler: (layout: BarLayout) => void): Promise<UnlistenFn> =>
    listen<BarLayout>("bar-layout", (e) => handler(e.payload)),
  onSelectionChanged: (handler: (selection: SelectedItem[] | null) => void): Promise<UnlistenFn> =>
    listen<SelectedItem[] | null>("selection-changed", (e) => handler(e.payload)),
  onMediaChanged: (handler: (media: MediaState | null) => void): Promise<UnlistenFn> =>
    listen<MediaState | null>("media-changed", (e) => handler(e.payload)),
  onTextSelection: (handler: (text: TextSelectionInfo | null) => void): Promise<UnlistenFn> =>
    listen<TextSelectionInfo | null>("text-selection-changed", (e) => handler(e.payload)),
  onRewriteOverlay: (handler: (event: RewriteOverlayEvent) => void): Promise<UnlistenFn> =>
    listen<RewriteOverlayEvent>("rewrite-overlay", (e) => handler(e.payload)),
};

export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}
