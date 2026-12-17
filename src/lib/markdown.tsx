import { type ReactNode } from "react";
import { highlightFenced } from "./highlight";

/**
 * Minimal Markdown renderer for streamed AI answers: fenced code, headings,
 * lists and paragraphs with inline code / bold. It is deliberately small and
 * tolerant of partial input (an unclosed ``` fence renders as code while the
 * answer is still streaming). Output is React elements only — no raw HTML
 * from the model is ever injected.
 */

type Block =
  | { type: "code"; lang: string; code: string }
  | { type: "heading"; level: number; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "paragraph"; text: string };

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*```\s*([\w+#.-]*)/);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      i++; // closing fence (or past the end while streaming)
      blocks.push({ type: "code", lang: fence[1] ?? "", code: code.join("\n") });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }
    const bullet = /^\s*[-*+]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const marker = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i])) {
        let item = lines[i++].replace(marker, "");
        // Indented continuation lines belong to the item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !bullet.test(lines[i]) && !numbered.test(lines[i])) {
          item += " " + lines[i++].trim();
        }
        items.push(item);
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s*```/.test(lines[i]) &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !bullet.test(lines[i]) &&
      !numbered.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    blocks.push({ type: "paragraph", text: para.join("\n") });
  }
  return blocks;
}

function renderInline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="rounded-md bg-(--glass-fill-hover) px-1 py-px font-mono text-[0.92em] text-zinc-100">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const html = highlightFenced(code, lang);
  return (
    <div className="glass-panel overflow-hidden rounded-xl">
      {lang && <div className="glass-divider border-b px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-500">{lang}</div>}
      {html !== null ? (
        // highlight.js escapes its input; the HTML contains only its own spans.
        <pre className="scroll-thin overflow-x-auto px-3 py-2 font-mono text-[12px] leading-relaxed text-zinc-200" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="scroll-thin overflow-x-auto px-3 py-2 font-mono text-[12px] leading-relaxed text-zinc-200">{code}</pre>
      )}
    </div>
  );
}

export function Markdown({ source }: { source: string }) {
  return (
    <div className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-zinc-300">
      {parseMarkdown(source).map((block, i) => {
        switch (block.type) {
          case "code":
            return <CodeBlock key={i} lang={block.lang} code={block.code} />;
          case "heading":
            return (
              <p key={i} className="font-semibold text-zinc-100">
                {renderInline(block.text)}
              </p>
            );
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag key={i} className={`flex flex-col gap-1 pl-5 ${block.ordered ? "list-decimal" : "list-disc"} marker:text-zinc-600`}>
                {block.items.map((item, j) => (
                  <li key={j}>{renderInline(item)}</li>
                ))}
              </Tag>
            );
          }
          default:
            return (
              <p key={i} className="whitespace-pre-wrap">
                {renderInline(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}

/**
 * What "copy result" should copy: when the answer is a single code block and
 * nothing else (the TS / Zod conversions), just the code; otherwise everything.
 */
export function copyableText(source: string): string {
  const blocks = parseMarkdown(source);
  if (blocks.length === 1 && blocks[0].type === "code") return blocks[0].code;
  return source.trim();
}
