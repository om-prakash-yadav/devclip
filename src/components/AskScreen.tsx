import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { api, errorMessage } from "../lib/api";
import "./ask-screen.css";

type Point = { x: number; y: number };
type Rect = Point & { w: number; h: number };
const tasks = {
  Explain:
    "Explain the important details in this image and suggest useful next steps. If it is a coding problem, solve it. If it shows an error, explain the likely cause and a concrete fix.",
  "Solve code":
    "Read this programming problem or debugging error carefully. Give the solution, code, complexity, and a sample test. If key constraints are cut off, ask for them.",
  "Read text":
    "Transcribe the visible text only, preserving line breaks and indentation. Mark unreadable text as [unclear].",
};
type Task = keyof typeof tasks;

function point(e: PointerEvent<HTMLCanvasElement>): Point {
  const el = e.currentTarget,
    r = el.getBoundingClientRect();
  return {
    x: Math.round(
      el.width * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    ),
    y: Math.round(
      el.height * Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ),
  };
}
function rectangle(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

// Crop before filtering or JPEG encoding so no adjacent pixels enter the request.
function snapshot(canvas: HTMLCanvasElement, rect: Rect) {
  const crop = document.createElement("canvas");
  crop.width = rect.w;
  crop.height = rect.h;
  crop.getContext("2d")!.drawImage(canvas, -rect.x, -rect.y);
  const preview = document.createElement("canvas");
  const ratio = Math.min(
    1,
    2560 / Math.max(rect.w, rect.h),
    Math.sqrt(4_000_000 / (rect.w * rect.h)),
  );
  preview.width = Math.max(1, Math.round(rect.w * ratio));
  preview.height = Math.max(1, Math.round(rect.h * ratio));
  const ctx = preview.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(crop, 0, 0, preview.width, preview.height);
  crop.width = 0;
  const data = preview.toDataURL("image/jpeg", 0.93);
  return data.length < 4_900_000 ? data : preview.toDataURL("image/jpeg", 0.76);
}

function Copy({ text, label }: { text: string; label: string }) {
  const [status, set] = useState("");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await api.pasteText(text, false);
          set("Copied");
        } catch {
          set("Copy failed");
        }
        window.setTimeout(() => set(""), 1600);
      }}
    >
      {status || label}
    </button>
  );
}
function Answer({ text }: { text: string }) {
  return (
    <div className="ask-answer">
      {text.split("```").map((s, i) => {
        if (i % 2 === 0)
          return (
            <span key={i}>
              {s
                .split(/\*\*([^\n]+?)\*\*/g)
                .map((t, j) => (j % 2 ? <strong key={j}>{t}</strong> : t))}
            </span>
          );
        const match = s.match(/^([\w#+.-]*)\r?\n/);
        const code = s.slice(match?.[0].length ?? 0).trimEnd();
        return (
          <section key={i}>
            <div>
              <span>{match?.[1] || "Code"}</span>
              <Copy text={code} label="Copy code" />
            </div>
            <pre>
              <code>{code}</code>
            </pre>
          </section>
        );
      })}
    </div>
  );
}

const close = () => void invoke("screen_visible", { show: false });
export function AskScreen() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const anchor = useRef<Point | null>(null);
  const [rect, select] = useState<Rect>();
  const [drag, move] = useState<Rect>();
  const [choosing, choose] = useState(false);
  const [image, setImage] = useState("");
  const [task, setTask] = useState<Task>("Explain");
  const [language, setLanguage] = useState("Auto");
  const [question, ask] = useState("");
  const [answer, write] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [needsKey, setNeedsKey] = useState(false);
  function report(err: unknown) {
    if (err === "SCREEN_GROQ_SETUP") setNeedsKey(true);
    else fail(errorMessage(err));
  }
  const [zoomed, zoom] = useState(false);
  const turn = useRef(0);
  const [expanded, expand] = useState(false);

  function review(r: Rect) {
    select(r);
    choose(false);
    write("");
    fail("");
    expand(false);
    setImage(snapshot(canvas.current!, r));
  }
  function full() {
    const el = canvas.current!;
    review({ x: 0, y: 0, w: el.width, h: el.height });
  }
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      try {
        const bytes = await invoke<ArrayBuffer>("screen_frame");
        if (!live) return;
        const header = new DataView(bytes);
        const el = canvas.current!;
        el.width = header.getUint32(0, true);
        el.height = header.getUint32(4, true);
        el.getContext("2d")!.putImageData(
          new ImageData(new Uint8ClampedArray(bytes, 8), el.width, el.height),
          0,
          0,
        );
        full();
      } catch (err) {
        if (live) report(err);
      }
      if (live) void invoke("screen_visible", { show: true }).catch(close);
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (zoomed) zoom(false);
      else if (choosing) {
        anchor.current = null;
        move(undefined);
        choose(false);
      } else if (expanded) expand(false);
      else close();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zoomed, choosing, expanded]);
  async function send() {
    if (busy || !image) return;
    const id = ++turn.current;
    const output = new Channel<string>();
    output.onmessage = (chunk) => {
      if (turn.current === id) write((t) => t + chunk);
    };
    wait(true);
    write("");
    fail("");
    expand(false);
    const prompt = [
      tasks[task],
      task === "Solve code" && language !== "Auto"
        ? "Use " + language + "."
        : "",
      question.trim(),
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await invoke("ask_screen", { image, question: prompt, output });
    } catch (err) {
      if (turn.current === id) report(err);
    } finally {
      if (turn.current === id) wait(false);
    }
  }
  function stop() {
    turn.current++;
    wait(false);
    void api.cancelAiAction("screen").catch((err) => fail(errorMessage(err)));
  }
  const el = canvas.current;
  const area = drag ?? rect;
  const isFull = rect && rect.w === el?.width && rect.h === el.height;
  return (
    <main className="ask-screen" data-selecting={choosing}>
      <canvas
        ref={canvas}
        aria-label="Frozen screen. Drag to select an area."
        onPointerDown={(e) => {
          if (e.button !== 0 || busy || !image || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          anchor.current = point(e);
          choose(true);
          move(rectangle(anchor.current, anchor.current));
        }}
        onPointerMove={(e) => {
          if (anchor.current && e.isPrimary)
            move(rectangle(anchor.current, point(e)));
        }}
        onPointerCancel={() => {
          anchor.current = null;
          move(undefined);
        }}
        onPointerUp={(e) => {
          if (!anchor.current || !e.isPrimary) return;
          const r = rectangle(anchor.current, point(e));
          anchor.current = null;
          move(undefined);
          if (r.w >= 8 && r.h >= 8) review(r);
        }}
      />
      {el && area && (!choosing || drag) && (
        <div
          className="ask-selection"
          style={{
            left: (area.x / el.width) * 100 + "%",
            top: (area.y / el.height) * 100 + "%",
            width: (area.w / el.width) * 100 + "%",
            height: (area.h / el.height) * 100 + "%",
          }}
        />
      )}
      {choosing ? (
        <div className="ask-tip">
          {drag ? drag.w + " × " + drag.h : "Drag over an area · Esc to cancel"}
        </div>
      ) : (
        <aside
          className="ask-panel"
          aria-label="Ask screen"
          data-left={!!(rect && el && rect.x * 2 + rect.w > el.width)}
          data-expanded={expanded}
        >
          <header>
            <span className="ask-star">✦</span>
            <strong>Ask screen</strong>
            <small>Groq Vision</small>
            <button
              className="ask-close"
              onClick={close}
              data-tip="Close (Esc)"
              aria-label="Close"
            >
              ×
            </button>
          </header>
          {image && !expanded && (
            <>
              <div className="ask-controls">
                <div className="ask-tabs">
                  <button
                    aria-pressed={!!isFull}
                    disabled={busy}
                    onClick={full}
                  >
                    Full screen
                  </button>
                  <button
                    aria-pressed={!isFull}
                    disabled={busy}
                    onClick={() => choose(true)}
                  >
                    Select area
                  </button>
                </div>
                <button
                  className="ask-preview"
                  data-tip="Inspect the exact image sent to Groq"
                  onClick={() => zoom(true)}
                >
                  <img src={image} alt="Screenshot preview" />
                  <span>
                    {rect?.w} × {rect?.h} · Enlarge ↗
                  </span>
                </button>
                <div className="ask-tabs">
                  {(Object.keys(tasks) as Task[]).map((k) => (
                    <button
                      key={k}
                      aria-pressed={task === k}
                      disabled={busy}
                      onClick={() => setTask(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                {task === "Solve code" && (
                  <label>
                    Language
                    <select
                      value={language}
                      disabled={busy}
                      onChange={(e) => setLanguage(e.target.value)}
                    >
                      {[
                        "Auto",
                        "Python",
                        "C++",
                        "Java",
                        "JavaScript",
                        "TypeScript",
                        "C",
                        "C#",
                        "Go",
                        "Rust",
                        "SQL",
                        "Kotlin",
                        "Swift",
                      ].map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </select>
                  </label>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <input
                    aria-label="Optional question"
                    placeholder="Ask a specific question (optional)"
                    maxLength={650}
                    value={question}
                    onChange={(e) => ask(e.target.value)}
                    disabled={busy}
                  />
                  {busy ? (
                    <button key="stop" type="button" onClick={stop}>
                      Stop
                    </button>
                  ) : (
                    <button key="send" className="ask-send" type="submit">
                      {answer ? "Ask again" : "Ask Groq"} ↑
                    </button>
                  )}
                </form>
                <small>
                  Only the preview and prompt go to Groq when you ask. Crop out
                  private details first.
                </small>
              </div>
            </>
          )}
          {needsKey && (
            <div className="ask-error" role="status">
              Ask screen needs a Groq key for this Windows account. In Settings
              → AI, select Groq, save your own API key, then reopen Ask screen.
              <div>
                <button onClick={() => void api.openPalette("settings").then(close)
                  .catch(err => fail(errorMessage(err)))}>
                  Open Settings
                </button>
              </div>
            </div>
          )}
          {error && (
            <div className="ask-error" role="alert">
              {error}
            </div>
          )}
          {(busy || answer) && (
            <div className="ask-result" key={turn.current}>
              {busy && (
                <div className="ask-status" role="status">
                  Reading your capture…
                </div>
              )}
              <Answer text={answer} />
            </div>
          )}
          {answer && !busy && (
            <footer>
              <small>Verify before use.</small>
              <button onClick={() => expand(!expanded)}>
                {expanded ? "Back" : "Expand"}
              </button>
              <Copy text={answer} label="Copy answer" />
            </footer>
          )}
        </aside>
      )}
      {zoomed && (
        <button
          className="ask-zoom"
          aria-label="Close enlarged preview"
          onClick={() => zoom(false)}
        >
          <img src={image} alt="Reviewed screenshot" />
          <span>Click to return</span>
        </button>
      )}
    </main>
  );
}
