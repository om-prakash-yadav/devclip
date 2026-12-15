import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BarApp } from "./components/bar/BarApp";
import { RewriteOverlay } from "./components/rewrite/RewriteOverlay";
import "./index.css";

// One frontend bundle serves every window; the window label picks the UI.
const label = getCurrentWebviewWindow().label;
const Root = label === "bar" ? BarApp : label === "rewrite" ? RewriteOverlay : App;

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
