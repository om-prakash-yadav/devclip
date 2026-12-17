import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { ContentType } from "./types";

const languages = { bash, css, diff, go, java, javascript, json, python, rust, sql, typescript, xml, yaml };
for (const [name, def] of Object.entries(languages)) hljs.registerLanguage(name, def);

const CODE_LANGUAGES = ["typescript", "javascript", "python", "rust", "go", "java", "bash", "css", "xml", "yaml"];
/** Highlighting huge clips would stall the UI thread for little benefit. */
const MAX_HIGHLIGHT_CHARS = 60_000;

export interface Highlighted {
  /** HTML produced by highlight.js (input is escaped by the library). */
  html: string;
  language?: string;
}

export function highlight(code: string, type: ContentType): Highlighted | null {
  if (code.length > MAX_HIGHLIGHT_CHARS) return null;
  switch (type) {
    case "json":
      return { html: hljs.highlight(code, { language: "json", ignoreIllegals: true }).value, language: "json" };
    case "sql":
      return { html: hljs.highlight(code, { language: "sql", ignoreIllegals: true }).value, language: "sql" };
    case "command":
    case "code": {
      const result = hljs.highlightAuto(code, CODE_LANGUAGES);
      return { html: result.value, language: result.language };
    }
    default:
      return null;
  }
}

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", py: "python",
  rs: "rust", sh: "bash", shell: "bash", zsh: "bash", console: "bash", html: "xml", yml: "yaml",
};

/** Highlight a fenced code block from AI output; returns null if the language is unknown. */
export function highlightFenced(code: string, lang: string): string | null {
  const language = LANGUAGE_ALIASES[lang.toLowerCase()] ?? lang.toLowerCase();
  if (!language || !hljs.getLanguage(language) || code.length > MAX_HIGHLIGHT_CHARS) return null;
  return hljs.highlight(code, { language, ignoreIllegals: true }).value;
}

/** Pretty-print JSON for display; returns the input unchanged if it isn't valid JSON. */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
