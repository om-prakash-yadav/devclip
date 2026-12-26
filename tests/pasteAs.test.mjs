import test from "node:test";
import assert from "node:assert/strict";
import { pasteTools } from "../src/lib/pasteAs.ts";

const tools = (content, kind = "text") => Object.fromEntries(
  pasteTools({ content, kind, redacted: false, isSensitive: false }).map(t => [t.label, t.run])
);

test("Excel to CSV and back preserves quotes, Unicode, tabs and embedded lines", () => {
  const input = 'ID\tName\tNote\r\n001\tAb, 李\t"He said ""yes""\r\nnow"';
  const csv = tools(input).CSV();
  assert.equal(csv, 'ID,Name,Note\r\n001,"Ab, 李","He said ""yes""\r\nnow"');
  assert.equal(tools(csv)["Excel (tabs)"](), input);
  assert.equal(tools('a,b\n"x\ty",z')["Excel (tabs)"](), 'a\tb\r\n"x\ty"\tz');
  assert.equal(tools('"x\ty",z\n1,2')["Excel (tabs)"](), '"x\ty"\tz\r\n1\t2');
});

test("preserve string IDs and escape Markdown table separators", () => {
  const t = tools("\uFEFFID,Name\r\n001,A|B\r\n");
  assert.deepEqual(JSON.parse(t["JSON records"]()), [{ ID: "001", Name: "A|B" }]);
  assert.equal(t["Markdown table"](), "| ID | Name |\r\n| --- | --- |\r\n| 001 | A\\|B |");
});

test("omit lossy or excessive conversions", () => {
  for (const input of ["a,a\n1,2", "a,\n1,2", "x".repeat(6000) + ",y\n" + "1,2\n".repeat(100)]) {
    assert.equal(tools(input)["JSON records"], undefined);
  }
  for (const input of ['a,b\nx,"oops', 'a,b\n"x"z,y', 'a,b\n1', "x,y\n".repeat(13000)]) {
    assert.equal(tools(input)["Excel (tabs)"], undefined);
  }
});

test("spreadsheet exports neutralize formula prefixes and retain negative numbers", () => {
  assert.equal(tools("a,b,c\n =A1,+cmd,-12")["Excel (tabs)"](), "a\tb\tc\r\n' =A1\t'+cmd\t-12");
  assert.equal(tools("@x\t-abc").CSV(), "'@x,'-abc");
});

test("Windows paths preserve UNC prefixes, spaces and PowerShell quoting", () => {
  const t = tools("C:\\My Docs\\O'Brien.txt\n\\\\host\\share\\$file", "files");
  assert.equal(t["PowerShell array"](), "@('C:\\My Docs\\O''Brien.txt', '\\\\host\\share\\$file')");
  assert.equal(t["File names"](), "O'Brien.txt\r\n$file");
  assert.equal(t["Quoted paths"](), '"C:\\My Docs\\O\'Brien.txt" "\\\\host\\share\\$file"');
});

test("line tools are independent and use Windows newlines", () => {
  const t = tools(" 10\r\n2\n\n 10 ");
  assert.equal(t["Sorted lines"](), "2\r\n10\r\n10");
  assert.equal(t["Unique lines"](), "10\r\n2");
  assert.equal(t["Bullet list"](), "• 10\r\n• 2\r\n• 10");
  assert.equal(t["Single line"](), "10 2 10");
});

test("no tools on sensitive, redacted, image, oversized or blank clips", () => {
  for (const fields of [{ isSensitive: true }, { redacted: true }, { kind: "image" },
    { content: "x".repeat(100001) }, { content: "   " }]) {
    assert.deepEqual(pasteTools({ kind: "text", content: "secret", ...fields }), []);
  }
});
