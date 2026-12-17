import { test } from "node:test";
import assert from "node:assert/strict";
import { change, clock, initial, snapshot } from "../src/components/focus/session.ts";

const start = new Date(2026, 11, 17, 13).getTime();
const min = 60000;

test("paused time does not grow the tree, including after reopening", () => {
  const running = change(initial, "start", start);
  const paused = change(running, "pause", start + min);
  const restored = JSON.parse(JSON.stringify(paused));
  const later = snapshot(restored, start + 10 * min);
  assert.equal(later.status, "paused");
  assert.equal(clock(later.remaining), "24:00");
  const resumed = change(restored, "resume", start + 10 * min);
  assert.equal(snapshot(resumed, start + 34 * min - 1).status, "running");
  assert.equal(snapshot(resumed, start + 34 * min).status, "done");
});

test("only completed sessions count, once each", () => {
  const session = change(change(initial, 5, start), "start", start);
  const finish = start + 5 * min;
  const cancelled = change(session, "reset", finish - 1);
  assert.equal(snapshot(cancelled, finish).trees, 0);
  assert.equal(snapshot(session, finish).trees, 1);
  const next = change(change(session, 15, finish), "start", finish);
  assert.equal(snapshot(next, finish).trees, 1);
  const completed = snapshot(next, finish + 15 * min);
  assert.equal(completed.total, 20);
  assert.equal(completed.trees, 2);
  assert.equal(completed.progress, 1);
  assert.equal(clock(completed.remaining), "00:00");
});

test("overnight sessions count on the local completion day", () => {
  const late = new Date(2026, 11, 17, 23, 55).getTime();
  const session = change(initial, "start", late);
  assert.equal(snapshot(session, late + 30 * min).trees, 1);
  assert.equal(snapshot(session, late + 25 * 60 * min).total, 0);
});

test("a duration cannot change during a live session", () => {
  const running = change(initial, "start", start);
  assert.equal(change(running, 50, start + 1000), running);
  assert.equal(clock(snapshot(running, start + 999).remaining), "25:00");
});
