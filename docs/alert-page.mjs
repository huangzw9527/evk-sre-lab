import {
  views, faults, initial, evaluate, blocker, plan, pause, resume, canTest, sendTest, confirmTest,
} from "./alerts.mjs";

const key = "evk-alert-lab-v1";
const clock = minutes => "12:" + String(minutes).padStart(2, "0");
const ids = views.map(v => v.id);
function load() {
  try {
    const s = JSON.parse(sessionStorage.getItem(key));
    const valid = a => Array.isArray(a) && a.every(id => ids.includes(id)) && new Set(a).size === a.length;
    if (s && valid(s.enabled) && (s.snapshot === null || (!s.enabled.length && valid(s.snapshot))) &&
        Object.hasOwn(faults, s.fault) && Array.isArray(s.log) && s.log.every(x => typeof x === "string") &&
        s.checks && typeof s.checks === "object") return s;
  } catch { /* Private browsing may block storage. */ }
  return initial();
}

export function alertPage({ page, dialog, heading, section, table, escapeText, openDialog }) {
  let state = load();
  function refresh(message) {
    if (message) state.log = [message, ...state.log].slice(0, 10);
    try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* In-memory session. */ }
    page.innerHTML = renderAlerts();
  }
  const badge = (text, ok) => `<span class="status ${ok ? "" : "hold"}">${text}</span>`;
  const button = (action, label, disabled = false, style = "secondary") =>
    `<button type="button" class="${style}" data-lab="${action}" ${disabled ? "disabled" : ""}>${label}</button>`;

  function renderAlerts() {
    const maintenance = !!state.snapshot;
    const enabled = state.enabled.length;
    const options = Object.entries(faults).map(([id, label]) =>
      `<option value="${id}" ${id === state.fault ? "selected" : ""}>${label}</option>`).join("");
    const rows = views.map(v => {
      const on = state.enabled.includes(v.id);
      const reason = blocker(state, v.id);
      return [`<strong class="mono">${v.id}</strong>`, v.rules.map(r => r.code).join(" / "),
        v.robot + " · " + v.team, badge(on ? "已启用" : "已暂停", on),
        maintenance ? (state.snapshot.includes(v.id) ? "维护前启用" : "原已暂停") : "—",
        reason ? badge(reason, false) : on ? "正常" : maintenance ? "可启动" : button(v.id, "启动推送")];
    });
    const rules = views.flatMap(v => v.rules.map(r => {
      const result = evaluate(r);
      const checked = state.checks[v.id + "-" + r.code]?.verified;
      return [v.id, `<strong class="mono">${r.code}</strong>`,
        `${r.window} 分钟 / ≥ ${r.limit} 条`, r.every + " 分钟",
        badge(result.count + " 条 · " + (result.hit ? "命中" : "未达标"), result.hit),
        button("test-" + v.id + "-" + r.code, checked ? "已核对试发" : "验收并试发", !canTest(state, v.id, r.code))];
    }));
    return `<div class="alert-lab">
      ${heading("告警管理", "按数据视图管理推送，按 HTTP 状态码核对命中。所有事件、机器人与试发消息均为模拟数据。")}
      <div class="lab-banner"><div><span class="kicker">推送状态 · ${maintenance ? "维护中" : "日常运行"}</span>
      <h2>${enabled} 个视图启用　${views.length - enabled} 个暂停</h2></div>
      <label>故障模拟<select id="fault">${options}</select></label></div>
      ${section("推送状态与启动检查", button("reset", "重置演练"))}
      <div class="panel">${table(["数据视图", "HTTP", "接收机器人", "推送", "维护清单", "检查结果"], rows)}
      <div class="actions">
        ${button("pause", "暂停全部推送", maintenance || !enabled, "primary")}
        ${button("inspect", "检查启动条件")}
        ${button("snapshot", "仅恢复维护前启用项", !maintenance, maintenance ? "primary" : "secondary")}
        ${button("all", "启动全部符合条件项", enabled === views.length)}
      </div>
      <p class="lab-hint">暂停后试选「checkout · 502 已静音」，再仅恢复维护前启用项。观察哪些视图仍然暂停。</p>
      <div role="status" class="lab-result">${escapeText(state.log[0] || "暂停推送后规则继续运行，恢复时只处理新事件。")}</div></div>
      ${section("规则命中与试发", '<button class="secondary" data-task="alert">原始回放样本 ↗</button>')}
      <p class="sub">独立演练样本 · 12:15 UTC 评估，窗口含起点、不含终点。点击验收可对比下一次检查。</p>
      <div class="panel">${table(["数据视图", "HTTP", "窗口 / 阈值", "检查周期", "窗口计数", "模拟验收"], rules)}</div>
      <details><summary>操作记录 · 最近 ${state.log.length} 条</summary><ol>${state.log.map(x => "<li>" + escapeText(x) + "</li>").join("")}</ol></details>
    </div>`;
  }

  function testDialog(id, code, message = "") {
    const view = views.find(v => v.id === id);
    const rule = view.rules.find(r => r.code === code);
    const check = state.checks[id + "-" + code];
    const results = [15, 15 + rule.every].map(end => {
      const x = evaluate(rule, end);
      return [`[${clock(x.start)}, ${clock(end)})`, x.count + " / " + rule.limit, x.hit ? "命中" : "未达标"];
    });
    openDialog("模拟验收 · " + id + " / HTTP " + code,
      `<p>接收方　<strong>${view.robot}</strong> · ${view.team}</p>
      ${table(["窗口 UTC", "条数 / 阈值", "结果"], results)}
      <p>事件时间　${rule.times.map(clock).join("、")}</p>
      <p class="notice">试发绕过业务日志与规则计算。回填只验证模拟消息，不证明正式告警已送达。</p>
      ${check ? `<p>模拟群消息 · 验收码 <strong class="mono">${escapeText(check.pin)}</strong></p>
      ${check.verified ? badge("模拟收件已核对", true) :
        '<form id="pin-form" class="actions"><input aria-label="六位验收码" placeholder="六位验收码" pattern="[0-9]{6}" inputmode="numeric" maxlength="6" required><button class="primary">核对验收码</button></form>'}` : ""}
      <p role="status">${escapeText(message)}</p>
      <div class="actions"><button id="send-test" class="primary">${check ? "重新模拟试发" : "确认模拟试发"}</button>
      <button class="secondary" data-done>返回</button></div>
      <p class="sub">仅在本页生成。间隔 60 秒，15 分钟内最多核对 5 次。</p>`);
    const update = action => {
      try {
        const result = action();
        refresh(id + " · " + code + "　" + result);
        testDialog(id, code, result);
      } catch (error) { testDialog(id, code, error.message); }
    };
    dialog.querySelector("#send-test").onclick = () => update(() => {
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      sendTest(state, id, code, Date.now(), pin);
      return "已生成模拟群消息";
    });
    const form = dialog.querySelector("#pin-form");
    if (form) form.onsubmit = e => {
      e.preventDefault();
      update(() => confirmTest(state, id, code, Date.now(), form.querySelector("input").value)
        ? "验收码一致" : "验收码不匹配");
    };
  }

  function act(action) {
    if (action.startsWith("test-")) {
      const [, id, code] = action.split("-");
      return testDialog(id, Number(code));
    }
    if (action === "reset") {
      state = initial();
      return refresh();
    }
    const isPause = action === "pause";
    const inspect = action === "inspect";
    let preview;
    try {
      preview = isPause ? "将暂停 " + state.enabled.join("、") + "。维护期间保留清单，禁止试发。" :
        table(["暂停视图", "启动检查"], plan(state, inspect ? "all" : action)
          .map(x => [x.id, x.reason || "可启动"]));
    } catch (error) { return refresh(error.message); }
    const title = { pause: "暂停全部推送", snapshot: "仅恢复维护前启用项",
      all: "启动全部符合条件项", inspect: "只读检查 · 全部暂停视图" }[action] || "启动推送 · " + action;
    openDialog(title, `<p>${action === "all" ? "包含维护前已手工暂停的视图。" : ""}任一规则异常，整张视图跳过。</p>
      ${preview}<p class="notice">${inspect ? "本次检查不会修改推送状态。" : isPause ? "规则继续运行，恢复后不补发。" : "仅启动通过检查的视图。批量操作将结束维护，暂停期间的事件不补发。"}</p>
      <div class="actions">${inspect ? "" : '<button class="primary" id="execute">确认执行</button>'}<button class="secondary" data-done>返回</button></div>`);
    if (!inspect) dialog.querySelector("#execute").onclick = () => {
      dialog.close();
      try { refresh(isPause ? pause(state) : resume(state, action)); }
      catch (error) { refresh(error.message); }
    };
  }
  page.addEventListener("click", e => {
    const b = e.target.closest("[data-lab]");
    if (b) act(b.dataset.lab);
  });
  page.addEventListener("change", e => {
    if (e.target.id !== "fault") return;
    state.fault = e.target.value;
    for (const v of views) {
      if (state.fault !== "offline" && blocker(state, v.id)) for (const r of v.rules) delete state.checks[v.id + "-" + r.code];
    }
    refresh("故障模拟 · " + faults[state.fault]);
  });
  return renderAlerts;
}
