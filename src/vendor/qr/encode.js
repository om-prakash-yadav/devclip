import QRCode from "./index.js";
import level from "./QRErrorCorrectLevel.js";

// The byte-mode encoder expects a binary string. Preserve escapes and query order.
export function encodeUrl(url) {
  const value = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : "https://" + url;
  if (value.length > 2953) return null;
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > 2953) return null;
  const code = new QRCode(0, bytes.length > 2331 ? level.L : level.M);
  code.addData(String.fromCharCode(...bytes));
  code.make();
  return code.modules;
}
