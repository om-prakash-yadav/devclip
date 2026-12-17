import { api, events } from "./api";
import type { Theme } from "./types";

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

/**
 * Windows resolves the bar's shell mode separately from each app window.
 * Other platforms follow the WebView's colour preference.
 */
export function followSystemTheme() {
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const fromMedia = () => apply(media.matches ? "light" : "dark");

  // Best guess until the backend answers, so the first paint is usually right.
  fromMedia();

  // Subscribe before reading so a startup change wins over a stale reply.
  let changed = false;
  void events.onThemeChanged(theme => {
    changed = true;
    apply(theme);
  }).catch(console.error).then(async () => {
    const theme = await api.getSystemTheme().catch(() => null);
    if (changed) return;
    if (theme) apply(theme);
    else media.addEventListener("change", fromMedia);
  });
}
