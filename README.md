# DevClip

A local-first AI clipboard and context bar for Windows, built with Tauri (Rust + React).

## Features

**Clipboard palette** (`Ctrl+Shift+V`)
- Searchable history of text, images and files, with pins.
- Semantic search: a small embedding model (all-MiniLM-L6-v2) runs on your machine, so you can find clips by meaning.
- Clips are classified automatically: code, JSON, SQL, URLs, error logs, colors.
- AI actions on clips: explain an error or stack trace, JSON → TypeScript, JSON → Zod, format and optimize SQL, diff two clips, or a custom prompt.
- Bring your own key: Groq, OpenAI, Anthropic, Google Gemini or OpenRouter. Keys are stored in the Windows Credential Manager.
- Secret Guard: API keys, tokens and passwords are detected and masked before anything is sent to AI.

**Context bar**, docked to any screen edge
- **Rewrite with AI:** select text in any editable field (browsers, WhatsApp, Notepad, Word…) and fix it in place, with an animated overlay. Ctrl+Z undoes it.
- **File quick actions:** select files in File Explorer to convert images to PNG/JPG, combine into a PDF, resize, zip or copy paths.
- **Media controls:** for whatever is playing (Spotify, YouTube, …), with a seek bar and picture-in-picture for browser videos.
- Hides itself when an app goes fullscreen.

**Privacy**
- History, settings and the search model stay on your machine (SQLite).
- DevClip's windows are hidden from screenshots and screen sharing (can be turned off).

## Development

Requirements: Node.js 20+, Rust (stable), and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```sh
npm install
npm run tauri dev      # run in development
npm run tauri build    # build the installer (src-tauri/target/release/bundle)
```

Rust tests: `cd src-tauri && cargo test`.
