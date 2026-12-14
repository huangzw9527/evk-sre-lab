// Independent synthetic alert lab. Times are minutes after 12:00 UTC.
export const views = [
  {
    id: "checkout", robot: "lab-ops", team: "交易组",
    rules: [
      { code: 404, window: 5, limit: 6, every: 5, times: [9, 10, 11, 12, 13, 14] },
      { code: 502, window: 15, limit: 3, every: 2, times: [0, 6, 9, 14, 15] },
    ],
  },
  {
    id: "catalog", robot: "lab-catalog", team: "商品组",
    rules: [{ code: 504, window: 5, limit: 3, every: 1, times: [10, 11, 14] }],
  },
  {
    id: "inventory", robot: "lab-stock", team: "库存组",
    rules: [{ code: 503, window: 10, limit: 4, every: 5, times: [6, 8] }],
  },
];

export function evaluate(rule, end = 15) {
  const start = end - rule.window;
  const count = rule.times.filter(t => start <= t && t < end).length;
  return { start, end, count, hit: count >= rule.limit };
}

export const faults = {
  none: "全部正常",
  muted: "checkout · 502 已静音",
  robot: "checkout · 机器人身份变化",
  connector: "catalog · 连接器失效",
  busy: "有在途投递",
  offline: "清单读取失败",
};

export function initial() {
  return { enabled: ["checkout", "catalog"], snapshot: null, fault: "none", checks: {}, log: [] };
}

export function blocker(state, id) {
  if (state.fault === "offline") return "无法读取清单";
  if (id === "checkout" && state.fault === "muted") return "502 已静音，整张视图跳过";
  if (id === "checkout" && state.fault === "robot") return "机器人身份变化";
  if (id === "catalog" && state.fault === "connector") return "连接器失效";
  return "";
}

export function plan(state, scope) {
  if (scope === "snapshot" && !state.snapshot) throw Error("没有维护清单");
  const single = views.some(v => v.id === scope);
  if (single && state.snapshot) throw Error("请先结束维护");
  if (!single && !["snapshot", "all"].includes(scope)) throw Error("启动范围无效");
  if (state.fault === "offline") throw Error("无法读取清单，保留全部状态");
  const targets = views.filter(({ id }) => !state.enabled.includes(id) &&
    (single ? id === scope : scope === "all" || state.snapshot.includes(id)));
  return targets.map(({ id }) => ({ id, reason: blocker(state, id) }));
}

export function pause(state) {
  if (state.snapshot) throw Error("维护期间不可覆盖原清单");
  if (state.fault === "busy") throw Error("等待在途投递完成后再暂停");
  if (state.fault === "offline") throw Error("无法读取清单，保留全部状态");
  if (!state.enabled.length) throw Error("当前没有启用的视图");
  state.snapshot = [...state.enabled];
  state.enabled = [];
  state.checks = {};
  return "暂停 " + state.snapshot.join("、") + "，规则继续运行";
}

export function resume(state, scope) {
  // Re-evaluate at execution time; never trust a previously rendered preview.
  const items = plan(state, scope);
  const ok = items.filter(x => !x.reason).map(x => x.id);
  const skipped = items.filter(x => x.reason).map(x => x.id + " · " + x.reason);
  state.enabled.push(...ok);
  state.snapshot = null;
  return ["启动 " + (ok.join("、") || "0 项"), ...skipped].join(" ｜ ");
}

export function canTest(state, id, code) {
  const view = views.find(v => v.id === id);
  return !!view?.rules.some(r => r.code === code) && !state.snapshot &&
    state.enabled.includes(id) && !blocker(state, id);
}

export function sendTest(state, id, code, now, pin) {
  if (!canTest(state, id, code)) throw Error("请先核对规则和推送状态");
  const key = id + "-" + code;
  const last = state.checks[key];
  if (last && now - last.at < 60000) throw Error("同一规则两次试发需间隔 60 秒");
  state.checks[key] = { at: now, pin, attempts: 0, verified: false };
}

export function confirmTest(state, id, code, now, input) {
  const check = state.checks[id + "-" + code];
  if (!canTest(state, id, code) || !check) throw Error("试发记录不可用");
  if (check.verified) throw Error("已完成模拟验收");
  if (now - check.at >= 900000) throw Error("验收码已过期，请重新试发");
  if (check.attempts >= 5) throw Error("已达 5 次上限，请重新试发");
  check.attempts++;
  check.verified = input === check.pin;
  return check.verified;
}
