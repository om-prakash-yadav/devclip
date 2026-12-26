import dsv from "../vendor/dsv.js";
import type { ClipDetail } from "./types";

type Source = Pick<ClipDetail, "content" | "kind" | "redacted" | "isSensitive">;
type Tool = { label: string; run: () => string };
const crlf = "\r\n";

function tableTools(text: string, delimiter: "," | "\t"): Tool[] {
  let rows: string[][];
  try {
    rows = dsv(delimiter).parseRows(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error instanceof SyntaxError) return [];
    throw error;
  }
  const [headers, ...body] = rows;
  if (!headers || headers.length < 2 || headers.length > 256 ||
      rows.length * headers.length > 25000 || rows.some(row => row.length !== headers.length)) return [];

  const excel = delimiter === ",";
  const tools: Tool[] = [{
    label: excel ? "Excel (tabs)" : "CSV",
    run: () => {
      // Quoting alone doesn't prevent Excel from evaluating a formula.
      const safe = rows.map(row => row.map(cell =>
        /^\s*[=+@＝＋＠－-]/u.test(cell) && !/^[+-]?\d+(\.\d+)?$/.test(cell) ? "'" + cell : cell));
      return dsv(excel ? "\t" : ",").formatRows(safe).replace(/\r\n?|\n/g, crlf);
    },
  }];
  if (body.length) {
    const line = (row: string[]) => "| " + row.map(cell =>
      cell.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\r\n?|\n/g, "<br>")
    ).join(" | ") + " |";
    tools.push({ label: "Markdown table", run: () =>
      [line(headers), line(headers.map(() => "---")), ...body.map(line)].join(crlf) });
    // Every record repeats the keys. Bound expansion for unusually long headers.
    if (headers.join("").length * body.length <= 500000 &&
        headers.every(h => h.trim()) && new Set(headers).size === headers.length) {
      tools.push({ label: "JSON records", run: () => JSON.stringify(body.map(row =>
        Object.fromEntries(headers.map((h, i) => [h, row[i]]))), null, 2) });
    }
  }
  return tools;
}

export function pasteTools(source: Source): Tool[] {
  const { content, kind, redacted, isSensitive } = source;
  if (kind === "image" || isSensitive || redacted || !content.trim() || content.length > 100000) return [];
  const lines = content.split(/\r\n?|\n/);
  if (kind === "files") {
    const paths = lines.filter(Boolean);
    return [
      { label: "File names", run: () => paths.map(p => p.split(/[\\/]/).pop() || p).join(crlf) },
      { label: "Full paths", run: () => paths.join(crlf) },
      { label: "Quoted paths", run: () => paths.map(p => '"' + p + '"').join(" ") },
      { label: "PowerShell array", run: () => "@(" + paths.map(p => "'" + p.replaceAll("'", "''") + "'").join(", ") + ")" },
    ];
  }
  const tools: Tool[] = [];
  // A tab inside a quoted CSV header is data, not a column boundary.
  const firstRow = lines[0].replace(/"(?:[^"]|"")*"/g, "");
  if (firstRow.includes("\t")) tools.push(...tableTools(content, "\t"));
  else if (firstRow.includes(",") && lines.length > 1) tools.push(...tableTools(content, ","));
  if (lines.length > 1) {
    const clean = lines.map(line => line.trim()).filter(Boolean);
    tools.push(
      { label: "Unique lines", run: () => [...new Set(clean)].join(crlf) },
      { label: "Sorted lines", run: () => [...clean].sort(new Intl.Collator(undefined, { numeric: true }).compare).join(crlf) },
      { label: "Bullet list", run: () => clean.map(line => "• " + line).join(crlf) },
    );
  }
  tools.push(
    { label: "Single line", run: () => content.trim().replace(/\s+/g, " ") },
    { label: "UPPERCASE", run: () => content.toUpperCase() },
    { label: "lowercase", run: () => content.toLowerCase() },
  );
  return tools;
}
