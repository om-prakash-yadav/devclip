<div align="center">

# DevClip

**A clipboard manager and desktop bar for Windows 10 and 11**

[Download for Windows x64](https://github.com/om-prakash-yadav/devclip/releases/latest/download/DevClip-Setup.exe) · [Interactive tour](https://devclip-two.vercel.app/) · [MSI & checksums](https://github.com/om-prakash-yadav/devclip/releases/latest) · [Report an issue](https://github.com/om-prakash-yadav/devclip/issues)

[![Ask screen preview with a selected coding challenge and the Solve code controls](docs/images/ask-screen.png)](https://devclip-two.vercel.app/#screen)

**[Try Ask screen in your browser](https://devclip-two.vercel.app/#screen)** · [See quick paste](https://devclip-two.vercel.app/#paste)

**New in v0.3.5** · Hover over a URL on the bar to scan its QR code. Hover over album art or the track title for a larger preview.

[Get started](#get-started) · [Features](#features) · [Shortcuts](#shortcuts) · [Privacy](#privacy) · [Build](#build-from-source)

</div>

## Get started

1. Download the [Windows installer](https://github.com/om-prakash-yadav/devclip/releases/latest/download/DevClip-Setup.exe) or the MSI from [GitHub Releases](https://github.com/om-prakash-yadav/devclip/releases/latest). The installers are unsigned. Compare the SHA-256 hash with the published checksums before running the file.
2. Open DevClip and copy a few lines of text. The bar shows the last three items. Hover to preview one, then click to paste into a focused field. **Shift-click** copies without pasting.
3. Press **Ctrl + Shift + V** to open your full history. Search for a phrase or use **Ctrl + F** to filter by content type, age, pins and sensitive items.

The clipboard, image tools and focus timer work without an account. If another app has claimed the shortcut, use the clipboard button in the bar or the DevClip tray menu.

> **Upgrading from 0.1.0?** Quit DevClip from the tray before installing. Version 0.2.0 replaces semantic search with local text search and filters. The database migration removes old embeddings. Back up the app data directory first if you may need to roll back.

## Features

**Live Anime** · Under **Settings → Wallpaper**, choose **Live Anime**, preview **Neon Rain** or **Sunfall**, then click **Set live wallpaper**. Original AI-generated illustrations have animated weather, reflections, falling leaves or embers. These silent scenes use local files. Reduced motion disables preview effects. Starting a scene explicitly enables desktop animation and stops photo rotation. Click **Stop live wallpaper** or exit DevClip to reveal your Windows background. A scene spans the desktop and depends on Explorer's wallpaper layer. If unavailable, use a still image.

**Windows wallpaper** · Open **Settings → Wallpaper** and choose Landscapes, Abstract or Dark. Select a thumbnail or shuffle the preview, then choose **Set wallpaper**. To rotate within the category, choose 15 minutes, hourly or daily and click **Set & rotate**. **Stop rotation** or quit DevClip to stop changes. Windows keeps the last image. This replaces the desktop background across displays and may replace an existing slideshow. The nine [GNOME images and credits](public/licenses/gnome-backgrounds.txt) are bundled offline. The preview crops to fit and Windows uses its own desktop fit setting.

**Paste as** · Press **Ctrl + Shift + V**, select a clip, then choose **Paste as…** above the preview. Check the result and click **Copy** or **Paste**. The original history entry stays intact.

- Copy cells from Excel to create CSV, a Markdown table or JSON records. Copy multiline CSV to create tab-separated text for Excel. Markdown and JSON use the first row as headers. JSON preserves strings and requires unique, nonempty headers. Spreadsheet output prefixes potential formulas with an apostrophe.
- Copy files in Explorer to get their names, full paths, quoted paths or a PowerShell array. No files are opened or moved.
- Turn text into a single line or change case. For multiline text, trim and remove blank lines while sorting, removing duplicates or adding bullets.
- Processing runs locally. Tools skip sensitive clips and inputs over 100,000 characters. Table conversions require consistent rows, up to 256 columns and 25,000 cells. Parsing and formatting use adapted [D3 DSV v3.0.1](https://github.com/d3/d3-dsv/blob/v3.0.1/src/dsv.js) code under the [ISC license](public/licenses/d3-dsv.txt).

| When you want to… | Try this |
| --- | --- |
| Reuse an older clip | Search text, code, URLs, colors, images and file lists. Pin frequently used items. Sensitive previews stay hidden. |
| Edit a message | Select text in a supported editable field. Choose **Rewrite** to fix grammar, shorten a message, adjust its tone or turn it into bullet points. |
| Work with several clips | Mark clips and press **Tab** to summarize, draft replies, extract tasks, translate, create a table, compare versions or ask a question. Developer actions include error explanations, SQL formatting and JSON to TypeScript or Zod. |
| Ask about your screen | Click the sparkle inside the four corners on the bar. Use **Full screen** or drag over part of the frozen display. Choose **Explain**, **Solve code** or **Read text**, review the preview and select **Ask Groq**. |
| Prepare screenshots | Select files in Explorer and choose **Image tools**. Resize with the slider, export to 14 formats including PNG, WebP and AVIF, or make a PDF. New files are saved alongside the originals. |
| Protect time for focused work | Open **Focus Grove** from the sprout icon. Start a 5, 15, 25 or 50 minute timer. Pause and resume as needed. Each completed session adds a flowering tree and its minutes to today's totals. |
| Keep track of meetings | Open **Events** for your agenda and upcoming reminders. Connect [Google Calendar (beta)](docs/google-calendar.md) from Settings. |
| Control playback | Play, pause, skip or seek from the bar. Available controls depend on the active Windows media session. |
| Make the bar fit your desktop | Choose a monitor, edge and size in **Settings → Bar**. The bar follows Windows taskbar colors. The clipboard and other panels follow the app color mode. |

[Try the interactive demos](https://devclip-two.vercel.app/#features) with sample content.

### Local v0.3.0 build

- Select a URL in clipboard history to see its QR code. Encoding happens on this device. Reveal a masked link only if you want its contents visible to nearby cameras. Very long links can exceed QR capacity.
- Open **Settings → General → Windows storage** to scan the top level of your local Temp folder. Only empty folders and files ending in `.tmp`, `.temp` or `.cache` at least seven days old qualify. Review the counts before confirming permanent deletion. Scans expire after two minutes. For other caches, open the separate Windows Disk Cleanup dialog.
- Connect Google Calendar under **Settings → Calendar** to show Events on the bar. The button disappears within a few seconds of disconnecting.
- Enable **Settings → Bar → Companion** and choose Murphy or Rover. Murphy uses the original [Murphy Desktop Pet](https://github.com/mercydeez/murphy-desktop-pet) frames and [VS Code Pets](https://github.com/tonybaloney/vscode-pets) dog behavior. Tap unused space to call him over. Both companions respect reduced motion. [Sources and licenses](src/vendor/murphy/README.md)

### Ask screen on Windows

**Feature preview** · The [interactive tour](https://devclip-two.vercel.app/#screen) uses the desktop UI with a simulated screen and scripted replies. Try it without a key or screen access.

| Find the tool | Check the answer |
| --- | --- |
| [![Ask screen tooltip above the sparkle on the DevClip bar](docs/images/hover.png)](docs/images/hover.png) | [![Expanded Python answer with a worked example and Copy code](docs/images/solution.png)](docs/images/solution.png) |
| Hover over an icon for its name, helpful details and available shortcuts. Move to the next icon for a faster preview. | Expand a response to read the reasoning, check the example and copy a single code block. |

**Setting up another Windows account**

Each user needs their own key. Open **Settings → AI**, select **Groq**, save the key and test the connection. Reopen Ask screen from the bar. It takes one still image per launch. It does not watch the desktop continuously.

Rewrite uses the active writing provider. If you switch back to another provider after configuring Groq, save and test that provider's key too. In Windows 10 Notepad, select a few words in an editable document and wait for **Rewrite** on the bar. If the button appears but the request fails, check the provider test and model access. If the button never appears, check that the editor and DevClip run at the same privilege level. Password and read-only fields are excluded.

Use the Groq key saved in **Settings → AI**. Screen questions use a supported [Groq vision model](https://console.groq.com/docs/vision) independently of your normal writing model. The capture covers the monitor with the bar. To inspect something on another display, move the bar there in Settings.

For a programming exercise, select the statement, constraints and examples together. **Solve code** lets you choose a language. **Explain** also recognizes coding problems automatically. Use **Expand** for longer answers and **Copy code** to copy one block. Check generated solutions before running them. **Esc** cancels selection, exits an enlarged view or closes the capture.

## Shortcuts

| Keys | Action |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>V</kbd> | Toggle clipboard history from another app |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Open search filters |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Select a result |
| <kbd>Enter</kbd> / <kbd>Shift</kbd> + <kbd>Enter</kbd> | Paste / copy only |
| <kbd>Ctrl</kbd> + <kbd>P</kbd> | Pin or unpin |
| <kbd>Shift</kbd> + <kbd>Space</kbd> | Mark or unmark a clip |
| <kbd>Tab</kbd> | Open AI actions |
| <kbd>Alt</kbd> + <kbd>R</kbd> | Toggle a sensitive preview |
| <kbd>Shift</kbd> + <kbd>Delete</kbd> | Delete a clip |
| <kbd>Ctrl</kbd> + <kbd>,</kbd> | Open Settings |
| <kbd>Esc</kbd> | Dismiss the current panel |

## Privacy

**Clipboard history** lives in a local SQLite database at <code>%APPDATA%\dev.devclip.app\devclip.db</code>. DevClip keeps 5,000 unpinned clips by default. Change that limit under **Settings → General**, where you can also enable screen capture protection. The watcher skips text over 1 MiB and images over 40 megapixels.

**Sensitive content** can still be stored in the database. Masking a preview does not encrypt the original. Secret detection can miss values. Use the tray menu to pause capture before handling private information.

**Optional AI** uses a key you add in **Settings → AI** for Groq, OpenAI, Anthropic, Gemini or OpenRouter. Keys are stored in Windows Credential Manager. AI actions send the relevant content to the selected provider. Recognized secrets in clipboard text are masked by default. Check the input before choosing to send unmasked text. Provider charges may apply.

**Ask screen** holds the capture in memory. Only when you submit does DevClip send the preview image and prompt to Groq. Screenshot text and custom questions do not have automatic secret masking. Enlarge the preview and crop out private details before submitting. Closing the window discards the local capture. Stopping a request cannot recall content already sent. The screenshot is not copied to clipboard history. Answers you explicitly copy can enter history.

**Google Calendar (beta)** is optional. In the official Windows installers, go to **Settings → Calendar → Connect Google** and grant both read-only permissions. Google verification is pending, so sign-in may show a warning or be unavailable. Calendar events stay separate from clipboard history and AI actions. [Setup and troubleshooting](docs/google-calendar.md) · [Privacy policy](https://devclip-two.vercel.app/privacy.html)

## Build from source

Use Windows x64 with Node.js 24, Rust stable (MSVC), Visual Studio C++ Build Tools, the Windows SDK and WebView2.

~~~powershell
git clone https://github.com/om-prakash-yadav/devclip.git
cd devclip
npm ci
npm run tauri -- dev
~~~

Run checks and package both Windows installers from the repository root.

~~~powershell
npm run build
node --test tests/focus.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run tauri -- build --bundles nsis,msi
~~~

Installers are written to <code>src-tauri/target/release/bundle/</code>. Keep provider keys, OAuth JSON files and tokens outside the repo.

<details>
<summary><b>Troubleshooting</b></summary>

- **A clip was copied but did not paste.** DevClip checks the focused field before sending a paste. Click the destination and use **Ctrl + V**. Some fields only accept text.
- **Rewrite is missing.** Check the provider key and model. The selection must be in an editable field exposed through Windows UI Automation. Password fields and read-only content are skipped.
- **No Calendar reminders.** Check the last sync, reminder preferences and selected calendars. The app must be running and the PC awake.
- **Found a bug?** [Open an issue](https://github.com/om-prakash-yadav/devclip/issues) with your Windows version, DevClip version and steps to reproduce. Remove private clips and credentials from examples and screenshots.

</details>

---

Built with Tauri 2, Rust, React and TypeScript · [Website source](https://github.com/om-prakash-yadav/devclip-website)
