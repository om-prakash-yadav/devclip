import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gallery, categories, another, pictures, liveScenes, isLive } from "../src/lib/wallpapers.ts";

test("every gallery entry has a local JPEG, attribution and native allowlist entry", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url));
  const native = read("src-tauri/src/wallpaper.rs").toString().split("#[tauri::command]")[0];
  const credits = read("public/licenses/gnome-backgrounds.txt").toString();
  assert.equal(new Set(gallery.map(p => p.id)).size, 9);
  for (const {id, by} of gallery) {
    const jpeg = read("public/wallpapers/" + id + ".jpg");
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9);
    assert.ok(credits.includes(id + ".jpg") && credits.includes(by));
    assert.ok(native.includes('"' + id + '"'));
  }
});

test("shuffle and rotation stay in category and avoid immediate repeats", () => {
  assert.equal(categories.length, 4);
  for (const current of pictures) {
    const next = another(current);
    assert.equal(next.category, current.category);
    assert.notEqual(next.id, current.id);
  }
});

test("live scene IDs match bundled original art and dedicated native windows", () => {
  const native = readFileSync(new URL("../src-tauri/src/live.rs", import.meta.url), "utf8");
  assert.equal(liveScenes.length, 2);
  assert.ok(gallery.every(p => !isLive(p)));
  for (const scene of liveScenes) {
    assert.ok(isLive(scene));
    assert.ok(native.includes('"live-' + scene.id + '"'));
    const png = readFileSync(new URL("../public/wallpapers/" + scene.id + ".png", import.meta.url));
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    assert.equal(png.readUInt32BE(16), 1672);
    assert.equal(png.readUInt32BE(20), 941);
  }
});
