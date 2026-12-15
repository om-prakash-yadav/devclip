<div align="center">

<img src="app-icon.svg" width="88" alt="DevClip logo" />

# DevClip

**The clipboard that understands what you copied.**

A local-first AI clipboard manager and context bar for Windows.
Find anything you copied by meaning, fix text in any app with one click,
and get things done with whatever is in front of you.

[![Download for Windows](https://img.shields.io/badge/Download-Windows%2010%20%26%2011-8b5cf6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/om-prakash-yadav/devclip/releases/latest/download/DevClip-Setup.exe)

[![Release](https://img.shields.io/github/v/release/om-prakash-yadav/devclip?style=flat-square&color=8b5cf6)](https://github.com/om-prakash-yadav/devclip/releases/latest)
![Platform](https://img.shields.io/badge/platform-Windows-0ea5e9?style=flat-square)
![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%202-24c8db?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-backend-dea584?style=flat-square&logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-UI-61dafb?style=flat-square&logo=react&logoColor=black)

<br />

<img src="docs/images/hero.png" alt="The DevClip palette finding an error by meaning, above the context bar" width="100%" />

<sub>Images in this README are UI previews from the DevClip website.</sub>

</div>

---

## Contents

- [Highlights](#highlights)
- [Rewrite with AI, anywhere](#-rewrite-with-ai-anywhere)
- [Clipboard palette](#-clipboard-palette)
- [AI actions](#-ai-actions)
- [Secret Guard](#-secret-guard)
- [The context bar](#-the-context-bar)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [AI providers](#ai-providers)
- [Privacy](#privacy)
- [Install](#install)
- [How it works](#how-it-works)
- [Build from source](#build-from-source)
- [Troubleshooting](#troubleshooting)

## Highlights

| | |
|---|---|
| 🔎 **Semantic search** | Find clips by what they mean ("that error from checkout"), not just by exact words. The embedding model runs on your machine. |
| ✍️ **Rewrite anywhere** | Select text in any app (WhatsApp, Chrome, Notepad, Word) and fix its spelling, grammar and clarity in place. |
| ⚡ **AI actions** | Explain errors, turn JSON into TypeScript or Zod, tidy SQL, diff two clips, or ask your own question. |
| 🛡️ **Secret Guard** | API keys, tokens and passwords are masked before anything leaves your machine. |
| 🧭 **Context bar** | A slim bar docked to a screen edge that offers file actions, media controls and Rewrite, based on what you're doing. |
| 🔒 **Local-first** | History, settings and search live in a local SQLite database. AI is optional, and you bring your own key. |

---

## ✨ Rewrite with AI, anywhere

Select text in any editable field and the context bar offers **Rewrite**, along with the word count. Click it and the selection fixes itself while you watch: the AI's suggestion streams in above the text, then replaces your selection. **Ctrl+Z** undoes it.

<table>
<tr>
<td width="33%" align="center"><img src="docs/images/rewrite-1-select.png" alt="Selecting text shows a Rewrite button in the bar" /><br /><b>1. Select text</b><br /><sub>The bar notices the selection</sub></td>
<td width="33%" align="center"><img src="docs/images/rewrite-2-thinking.png" alt="The text shimmers while the AI rewrites it" /><br /><b>2. Click Rewrite</b><br /><sub>The suggestion streams in live</sub></td>
<td width="33%" align="center"><img src="docs/images/rewrite-3-done.png" alt="The corrected text replaces the selection" /><br /><b>3. Done</b><br /><sub>Replaced in place. Ctrl+Z undoes it</sub></td>
</tr>
</table>

- Works in browsers, WhatsApp (including its WebView2 desktop app), Notepad, Word, mail clients and most text fields that support Windows UI Automation.
- Keeps your tone, language and formatting. It fixes the text; it doesn't rewrite your voice.
- Click the button again while it's running to cancel.
- Safe by design. If you change the selection while it's rewriting, DevClip copies the result instead of pasting it over the wrong text. Your clipboard is restored afterwards, and the temporary copy never shows up in your history.
- It refuses selections that contain secrets, and selections longer than 6,000 characters.

## 📋 Clipboard palette

Press **Ctrl+Shift+V** in any app to open your history. Type the way you remember it: DevClip combines keyword search with on-device semantic search, so *"the error from the checkout page"* finds the `PaymentError` you copied an hour ago.

<img src="docs/images/palette.png" alt="The palette searching by meaning, with an error explained by AI" width="100%" />

- Keeps **text, images and files**, with up to 5,000 clips by default (adjustable from 50 to 50,000). Pinned clips are kept forever.
- Clips are **classified automatically** as code, JSON, SQL, URL, error/stack trace, color or plain text, with a preview for each.
- **Enter** pastes straight into the app you came from. **Shift+Enter** only copies.
- **Mark** several clips with Shift+Space to run AI on them together, for example to diff two versions.

## ⚡ AI actions

Press **Tab** on a clip to see the actions that fit it. Results stream in next to the clip and can be pasted with one key.

<img src="docs/images/ai-actions.png" alt="AI actions: explain errors, JSON to TypeScript, JSON to Zod, SQL, diff and ask anything" width="100%" />

| Action | What you get |
|---|---|
| **Explain error** | What happened, the likely cause and a fix, from a stack trace or error log |
| **JSON → TypeScript** | Exported interfaces, with optional fields inferred |
| **JSON → Zod** | A ready-to-use Zod schema plus its inferred type |
| **Format & optimize SQL** | A readable query, with notes on indexes and slow patterns |
| **Diff two clips** | A summary of what changed, plus a unified diff |
| **Ask anything** | Your own prompt about any clip: summarize, translate, write tests… |

## 🛡️ Secret Guard

Before anything is sent to an AI provider, DevClip scans it for API keys, access tokens, passwords, connection strings and private keys, and replaces them with placeholders.

<img src="docs/images/secret-guard.png" alt="Secret Guard masking API keys in a .env file" width="100%" />

- Clips that contain secrets are flagged in the palette and hidden until you press **Alt+R**.
- Rewrite won't send a selection that contains a secret at all.

## 🧭 The context bar

A slim bar docked to the edge of your screen that changes with what you're doing. It hides itself automatically when an app goes fullscreen.

<img src="docs/images/context-bar.png" alt="File quick actions and media controls in the context bar" width="100%" />

**File quick actions:** select files in File Explorer and the bar offers what makes sense for them:
convert images (PNG, JPG, BMP, GIF, WebP, TIFF) to **PNG** or **JPG**, **combine them into a PDF**, **resize** to half size, **zip** them, or **copy their paths**.

**Media controls:** play/pause, next and previous for whatever is playing (Spotify, YouTube in a browser, any player that uses Windows media controls).
- Expand the player for a full **seek bar** you can drag or click.
- **Picture-in-picture:** pops a browser video out into a floating window with one click. DevClip finds the video's tab for you and works in the background, so you stay in the app you were using. Supported in Chrome, Edge, Brave, Opera and Firefox.

You can dock the bar to the **top, bottom, left or right** of any monitor, in three sizes.

---

## Keyboard shortcuts

| Shortcut | Where | Action |
|---|---|---|
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>V</kbd> | Anywhere | Open or close the palette |
| <kbd>↑</kbd> <kbd>↓</kbd> / <kbd>PgUp</kbd> <kbd>PgDn</kbd> | Palette | Move through clips |
| <kbd>Enter</kbd> | Palette | Paste into the previous app |
| <kbd>Shift</kbd> <kbd>Enter</kbd> | Palette | Copy only |
| <kbd>Tab</kbd> | Palette | AI actions for the clip |
| <kbd>Shift</kbd> <kbd>Space</kbd> | Palette | Mark a clip (multi-clip AI) |
| <kbd>Ctrl</kbd> <kbd>P</kbd> | Palette | Pin / unpin |
| <kbd>Shift</kbd> <kbd>Del</kbd> | Palette | Delete the clip |
| <kbd>Alt</kbd> <kbd>R</kbd> | Palette | Reveal a clip flagged as sensitive |
| <kbd>Ctrl</kbd> <kbd>,</kbd> | Palette | Settings |
| <kbd>Esc</kbd> | Palette | Clear search, then close |
| <kbd>Ctrl</kbd> <kbd>Z</kbd> | Any app | Undo a Rewrite |

## AI providers

AI features are optional. Paste an API key for the provider you prefer in **Settings → AI**; DevClip stores it in the **Windows Credential Manager**, never in a file.

| Provider | Default model | Notes |
|---|---|---|
| **Groq** | `openai/gpt-oss-120b` | Has a free tier, a good place to start |
| **OpenAI** | `gpt-6.1-terra` | |
| **Anthropic** | `claude-opus-5-5` | |
| **Google Gemini** | `gemini-3.8-flash` | |
| **OpenRouter** | `openrouter/free` | Routes to OpenRouter's free models |

You can choose any other model your key has access to: **Settings → AI → Test** lists them.

## Privacy

- 📦 **Stays on your machine:** clipboard history, settings and the semantic search index (SQLite plus a local all-MiniLM-L6-v2 model). Nothing is uploaded, and there's no account or telemetry.
- 🤖 **AI only when you ask:** text is sent to the AI provider you configured only when you run an action or Rewrite, and only after Secret Guard has masked it.
- 🙈 **Hidden from screen capture:** DevClip's windows don't appear in screenshots, recordings or screen sharing. You can turn this off in settings.
- 🚫 **Respects other apps:** content that password managers mark as private is never recorded.

## Install

1. Download **[DevClip-Setup.exe](https://github.com/om-prakash-yadav/devclip/releases/latest/download/DevClip-Setup.exe)** (or the `.msi`) from the [latest release](https://github.com/om-prakash-yadav/devclip/releases/latest).
2. Run the installer. The app isn't code-signed yet, so Windows SmartScreen may warn you: click **More info → Run anyway**.
3. Press **Ctrl+Shift+V** to open DevClip. To turn on Rewrite and AI actions, add an API key in Settings.

**Requires:** Windows 10 or 11 (x64). The WebView2 runtime comes with Windows 11 and recent versions of Windows 10.

## How it works

```mermaid
flowchart LR
    subgraph Windows
        CB[Clipboard] --> W[Watcher]
        UIA[UI Automation] --> TS[Text selection]
        EX[File Explorer] --> FA[File actions]
        SMTC[Media controls] --> M[Media + PiP]
    end
    W --> C[Classifier] --> DB[(SQLite)]
    W --> E[Local embedder<br/>MiniLM] --> VI[(Vector index)]
    DB & VI --> H[Hybrid search] --> P[Palette UI]
    TS --> R[Rewrite]
    P --> SG[Secret Guard] --> AI[AI provider]
    R --> SG
    TS & FA & M --> BAR[Context bar UI]
```

DevClip is a [Tauri 2](https://tauri.app) app: a Rust backend that does the system work, and a React + TypeScript + Tailwind frontend for the palette, the bar and the Rewrite overlay.

| Module | What it does |
|---|---|
| `clipboard/` | Watches the clipboard, classifies clips, detects secrets, and writes without recording its own writes |
| `ai/` | Provider clients (streaming), prompts, the local embedder, the vector index and hybrid search |
| `db/` | SQLite schema and queries for history, pins and settings |
| `bar/` | Docks the bar as a Windows app bar and detects fullscreen apps |
| `context/explorer.rs`, `file_actions.rs`, `pdf.rs` | Reads the File Explorer selection; converts, resizes, zips and combines into PDF |
| `context/media.rs`, `pip.rs` | Media session and timeline, seeking, picture-in-picture through the browser's media controls |
| `context/text_selection.rs`, `rewrite.rs` | Reads the selection through UI Automation (including WebView2 apps); streams the rewrite and pastes it safely |

## Build from source

**Requirements:** Node.js 20+, Rust (stable), and the [Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/).

```sh
git clone https://github.com/om-prakash-yadav/devclip.git
cd devclip
npm install

npm run tauri dev      # run with hot reload
npm run tauri build    # installers in src-tauri/target/release/bundle/{nsis,msi}
```

Tests:

```sh
cd src-tauri
cargo test --lib                    # unit tests
cargo test --lib -- --ignored       # live probes (need a real desktop, media and browser)
```

<details>
<summary><b>Project structure</b></summary>

```
devclip/
├─ src/                      React frontend
│  ├─ components/            Palette, preview, AI results, settings
│  │  ├─ bar/                Context bar
│  │  └─ rewrite/            Rewrite overlay and animations
│  └─ lib/                   Typed API and event bindings
├─ src-tauri/
│  ├─ src/
│  │  ├─ ai/                 Providers, embedder, hybrid search
│  │  ├─ bar/                App bar docking, fullscreen detection
│  │  ├─ clipboard/          Watcher, classifier, secrets, writer
│  │  ├─ context/            Explorer, files, media, PiP, selection, rewrite
│  │  ├─ db/                 SQLite
│  │  └─ commands.rs         Tauri commands
│  └─ tauri.conf.json
└─ docs/images/              README images
```

</details>

## Troubleshooting

<details>
<summary><b>Windows says "Windows protected your PC"</b></summary>

The installer isn't code-signed yet. Click **More info → Run anyway**. The source and the release build are both in this repo.
</details>

<details>
<summary><b>The Rewrite button doesn't appear when I select text</b></summary>

Rewrite needs an **editable** field that exposes its text through Windows UI Automation, which most apps do. Read-only text (a web page, a PDF) and password fields are skipped on purpose. If one particular app doesn't work, please open an issue and name the app.
</details>

<details>
<summary><b>Picture-in-picture didn't open</b></summary>

DevClip uses the browser's own media controls. In Chrome-based browsers it falls back to Google's Picture-in-Picture extension: if the extension isn't installed, DevClip opens its Web Store page so you can add it, then press PiP again.
</details>

<details>
<summary><b>AI actions say the key is missing or rate-limited</b></summary>

Open **Settings → AI**, paste a key and press **Test**. Free tiers (Groq, OpenRouter) have low request limits, so wait a minute or choose another model.
</details>

## Contributing

Ideas and bug reports are welcome in [Issues](https://github.com/om-prakash-yadav/devclip/issues). If an app doesn't work with Rewrite or the context bar, please name the app.

<div align="center">
<br />
<sub>Built with Rust, Tauri and React.</sub>
</div>
