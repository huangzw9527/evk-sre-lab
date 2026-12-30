// All times are relative to 12:00 UTC. No external services or stored data.
export const rules = [
  { id: "network", label: "连接异常", group: "lab-ops", terms: ["Connection refused", "TimeoutException"], minimum: 2 },
  { id: "memory", label: "内存不足", group: "lab-runtime", terms: ["OutOfMemoryError"], minimum: 1 },
  { id: "slow", label: "代理超时", group: "lab-edge", limit: 1500, minimum: 2 },
];

const application = [
  [600, "a", "TimeoutException · Connection refused"],
  [639, "b", "Connection refused"],
  [639, "b", "Connection refused"],
  [780, "c", "Request completed"],
  [900, "d", "OutOfMemoryError"],
];
const proxy = [
  [598, "p1", 1800],
  [600, "p2", 1500],
  [721, "p3", 1501],
  [849, "p4", 1350],
  [900, "p5", 1750],
];

export function replay(rule, end) {
  if (!rules.includes(rule) || ![900, 960].includes(end)) throw new RangeError("invalid scenario");
  const seen = new Set();
  const rows = (rule.terms ? application : proxy).map(([time, id, value]) => {
    const matches = rule.terms ? rule.terms.some(term => value.includes(term)) : value > rule.limit;
    let reason;
    if (time < end - 300) reason = "早于窗口";
    else if (time >= end) reason = "尚未纳入";
    else if (seen.has(id)) reason = "重放去重";
    else if (matches) reason = "计入";
    else reason = rule.terms ? "短语未匹配" : value === rule.limit ? "等于耗时门槛" : "低于耗时门槛";
    seen.add(id);
    return { time, id, value, reason };
  });
  const count = rows.filter(row => row.reason === "计入").length;
  return { rows, count, triggered: count >= rule.minimum };
}

// Each rule has its own receipt. An unknown outcome blocks retries until reconciled.
export function transition(state, id, event) {
  const rule = rules.find(r => r.id === id);
  if (!rule) return state;
  const current = state[id];
  const next = { ...state };
  if (event.type === "send" && current?.phase !== "unknown") {
    const seq = (current?.seq || 0) + 1;
    next[id] = { seq, group: rule.group, phase: event.timeout ? "unknown" : "accepted" };
  } else if (event.seq === current?.seq && event.group === current?.group) {
    if (event.type === "reconcile" && current?.phase === "unknown")
      next[id] = { ...current, phase: "accepted" };
    else if (event.type === "confirm" && current?.phase === "accepted")
      next[id] = { ...current, phase: "received" };
  }
  return next;
}
