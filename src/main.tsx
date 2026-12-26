import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { LiveScene } from "./components/ScenePlayer";
import { liveScenes } from "./lib/wallpapers";
import { ClipFlight } from "./components/ClipFlight";
import { ClipPreview } from "./components/bar/ClipPreview";
import { ReminderWindow } from "./components/Calendar";
import { BarApp } from "./components/bar/BarApp";
import { AskScreen } from "./components/AskScreen";
import { RewriteOverlay } from "./components/rewrite/RewriteOverlay";
import { installGlass } from "./lib/glass";
import { followSystemTheme } from "./lib/theme";
import "./index.css";
import { Tooltips } from "./components/Tooltips";

const label = getCurrentWebviewWindow().label;
const scene = liveScenes.find(p => label === "live-" + p.id);
if (!scene) {
  followSystemTheme();
  installGlass();
}

// One frontend bundle serves every window; the window label picks the UI.
const Root = label === "screen" ? AskScreen : label === "clip-preview" ? ClipPreview : label === "flight" ? ClipFlight : label === "reminder" ? ReminderWindow : label === "bar" ? BarApp : label === "rewrite" ? RewriteOverlay : App;

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {scene ? <LiveScene id={scene.id} desktop /> : <Root />}
      {["bar", "main", "reminder", "screen"].includes(label) && <Tooltips bar={label === "bar"} />}
    </StrictMode>,
  );
}
