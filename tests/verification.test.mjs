import test from "node:test";
import assert from "node:assert/strict";
import { replay, rules, transition } from "../docs/verification.mjs";

test("two phrases and a replay still count two distinct documents", () => {
  const result = replay(rules[0], 900);
  assert.equal(result.count, 2);
  assert.equal(result.triggered, true);
  assert.deepEqual(result.rows.map(row => row.reason),
    ["计入", "计入", "重放去重", "短语未匹配", "尚未纳入"]);
  assert.equal(replay(rules[0], 960).count, 0);
});

test("the second rule only hits after the end boundary advances", () => {
  assert.equal(replay(rules[1], 900).triggered, false);
  assert.equal(replay(rules[1], 960).count, 1);
  assert.throws(() => replay(rules[0], 999), RangeError);
});

test("proxy duration and count both have strict boundaries", () => {
  const first = replay(rules[2], 900);
  assert.equal(first.rows[1].reason, "等于耗时门槛");
  assert.equal(first.count, 1);
  assert.equal(first.triggered, false);
  assert.equal(replay(rules[2], 960).triggered, true);
});

test("receipts stay bound to rule, recipient and current attempt", () => {
  const a = transition({}, "network", { type: "send" });
  const b = transition(a, "memory", { type: "send" });
  const event = { type: "confirm", group: "lab-ops", seq: 1 };
  assert.equal(transition(b, "memory", event).memory.phase, "accepted");
  const c = transition(b, "network", event);
  assert.equal(c.network.phase, "received");
  assert.equal(c.memory.phase, "accepted");
  const fresh = transition(c, "network", { type: "send" });
  assert.equal(transition(fresh, "network", event).network.phase, "accepted");
  assert.equal(fresh.network.seq, 2);
});

test("unknown response blocks retries and needs reconciliation", () => {
  const baseline = replay(rules[2], 900);
  const send = { type: "send", timeout: true };
  const s = transition({}, "slow", send);
  const id = { seq: 1, group: "lab-edge" };
  assert.deepEqual(transition(s, "slow", send), s);
  assert.deepEqual(transition(s, "slow", { ...id, type: "confirm" }), s);
  const a = transition(s, "slow", { ...id, type: "reconcile" });
  assert.equal(a.slow.phase, "accepted");
  assert.equal(transition(a, "slow", { ...id, type: "confirm" }).slow.phase, "received");
  assert.deepEqual(replay(rules[2], 900), baseline);
});
