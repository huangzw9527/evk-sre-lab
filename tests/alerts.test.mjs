import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initial, views, evaluate, plan, pause, resume, canTest, sendTest, confirmTest,
} from "../docs/alerts.mjs";

test("each code has its own half-open window, threshold and cadence", () => {
  const [a, b] = views[0].rules;
  assert.deepEqual(evaluate(a), { start: 10, end: 15, count: 5, hit: false });
  assert.equal(evaluate({ ...a, times: [...a.times, 10] }).hit, true);
  assert.deepEqual(evaluate(b), { start: 0, end: 15, count: 4, hit: true });
  assert.deepEqual(evaluate(b, 15 + b.every), { start: 2, end: 17, count: 4, hit: true });
});

test("preview is read-only and resume rechecks every view", () => {
  const s = initial();
  pause(s);
  const before = structuredClone(s);
  assert.deepEqual(plan(s, "snapshot").map(row => row.id), ["checkout", "catalog"]);
  assert.deepEqual(s, before);
  s.fault = "muted";
  assert.match(resume(s, "snapshot"), /502/);
  assert.deepEqual(s.enabled, ["catalog"]);
  assert.equal(s.snapshot, null);
  assert.equal(canTest(s, "checkout", 404), false);
  assert.equal(canTest(s, "catalog", 504), true);
  s.fault = "none";
  resume(s, "checkout");
  assert.deepEqual(s.enabled, ["catalog", "checkout"]);
});

test("restore skips previously paused views, explicit start-all includes them", () => {
  const s = initial();
  pause(s);
  assert.throws(() => pause(s));
  assert.throws(() => resume(s, "inventory"));
  resume(s, "snapshot");
  assert.deepEqual(s.enabled, initial().enabled);
  assert.throws(() => resume(s, "snapshot"));
  resume(s, "all");
  resume(s, "all");
  assert.deepEqual(s.enabled, views.map(v => v.id));
});

test("a missing inventory or in-flight notifications cannot cause a partial change", () => {
  const s = initial();
  for (const fault of ["busy", "offline"]) {
    s.fault = fault;
    assert.throws(() => pause(s));
    assert.deepEqual(s.enabled, initial().enabled);
  }
  s.fault = "none";
  pause(s);
  s.fault = "offline";
  const before = structuredClone(s);
  assert.throws(() => resume(s, "all"));
  assert.deepEqual(s, before);
});

test("a stale recipient or broken connector blocks its own view", () => {
  for (const [fault, good] of [["robot", "catalog"], ["connector", "checkout"]]) {
    const s = initial();
    pause(s);
    s.fault = fault;
    resume(s, "snapshot");
    assert.deepEqual(s.enabled, [good]);
  }
});

test("a test message requires an enabled rule but no prior trigger", () => {
  const s = initial();
  assert.equal(canTest(s, "inventory", 503), false);
  assert.equal(canTest(s, "checkout", 503), false);
  const rule = views[0].rules[0];
  sendTest(s, "checkout", 404, 0, "123456");
  assert.throws(() => confirmTest(s, "checkout", 502, 1, "123456"));
  assert.ok(confirmTest(s, "checkout", 404, 2, "123456"));
  assert.equal(evaluate(rule).hit, false);
  pause(s);
  assert.throws(() => sendTest(s, "checkout", 404, 70000, "987654"));
  assert.deepEqual(s.checks, {});
});

test("per-rule cooldown, attempt limit, replacement and expiry", () => {
  const s = initial();
  const send = (time, pin) => sendTest(s, "checkout", 502, time, pin);
  const confirm = (time, pin) => confirmTest(s, "checkout", 502, time, pin);
  send(0, "111111");
  assert.throws(() => send(59999, "222222"));
  for (let i = 1; i <= 5; i++) assert.equal(confirm(i, "333333"), false);
  assert.throws(() => confirm(6, "111111"));
  send(60000, "222222");
  assert.equal(confirm(60001, "111111"), false);
  assert.throws(() => confirm(960000, "222222"));
});
