import test from "node:test";
import assert from "node:assert/strict";
import {encodeUrl} from "../src/vendor/qr/encode.js";
test("QR preserves URLs and prefixes bare domains", () => {
  assert.deepEqual(encodeUrl("example.org"), encodeUrl("https://example.org"));
  assert.notDeepEqual(encodeUrl("example.org/ā"), encodeUrl("example.org/ȁ"));
  assert.equal(encodeUrl("https://a.co").length,21);
});
test("QR limits apply to encoded bytes", () => {
  assert.equal(encodeUrl("https://"+"a".repeat(2945)).length,177);
  assert.equal(encodeUrl("https://"+"ā".repeat(1473)),null);
});
