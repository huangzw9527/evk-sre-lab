import { rules, replay, transition } from "./verification.mjs";

const two = n => String(n).padStart(2, "0");
const time = seconds => `12:${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;

export function verificationPage({ page, heading, section, table }) {
  let selected = rules[0], end = 900, receipts = {}, timeout = false;
  function render() {
    const r = selected, trial = receipts[r.id];
    const { rows, count, triggered } = replay(r, end);
    const unknown = trial?.phase === "unknown";
    const accepted = trial?.phase === "accepted";
    const received = trial?.phase === "received";
    const view = r.terms ? "应用 · /demo/orders/app.log" : "代理 · /demo/edge/access.log";
    const condition = r.terms
      ? `${r.terms.join(" 或 ")} · 每条日志只计一次`
      : "耗时 > 1500 ms 且超限次数 > 1";
    const step = (ok, label) => `<li class="${ok ? "verified" : ""}">${ok ? "✓" : "○"} ${label}</li>`;
    return `<div class="proof alert-lab">
      ${heading("告警验收", "订单服务 · 合成事件回放。先算业务命中，再单独核对试发与收件。")}
      <div class="proof-switch">
        ${rules.map((item, i) => `<button data-case="${item.id}" aria-pressed="${r === item}">
          <small>${i < 2 ? "应用关键字 0" + (i+1) : "请求耗时"}</small>
          <strong>${item.label}</strong><span>${item.group}</span></button>`).join("")}
      </div>
      <div class="proof-grid">
        <section class="panel">
          <div class="proof-line"><h2>业务命中</h2>
            <select aria-label="检查时刻" id="check-at">
              ${[900,960].map(t => `<option value="${t}" ${end===t ? "selected" : ""}>${time(t).slice(0,5)} UTC</option>`).join("")}
            </select>
          </div>
          <div class="proof-result" role="status">
            <strong>${count} / ${r.minimum}</strong> 条
            <b class="${triggered ? "hit" : ""}">${triggered ? "达到阈值" : "未达阈值"}</b>
          </div>
          <p>${condition}</p>
          <p class="sub">[${time(end-300).slice(0,5)}, ${time(end).slice(0,5)}) UTC · 含起点，不含终点</p>
        </section>
        <section class="panel" aria-live="polite">
          <div class="proof-line"><h2>群收件演练</h2><code>${r.group}</code></div>
          <ul>${step(accepted || received, "接口已受理")}${step(received, "群内已确认")}</ul>
          <p>${trial ? `测试 ${r.id}-${trial.seq} · ` : ""}${unknown ? "响应超时，先对账再决定是否重试" : accepted ? "模拟群已收到，请核对测试编号与接收组" : received ? "已完成本次模拟收件" : "一次只试发当前规则，业务计数保持不变"}</p>
          <div class="actions">
            ${unknown ? `<button class="primary" data-proof="reconcile">核对本次回执</button>` :
              `<button class="${accepted ? "secondary" : "primary"}" data-proof="send">确认模拟试发</button>
              ${accepted ? `<button class="primary" data-proof="confirm">确认 ${r.group} 收件</button>` : ""}
              <label><input type="checkbox" id="trial-timeout" ${timeout ? "checked" : ""}> 模拟响应超时</label>`}
          </div>
        </section>
      </div>
      ${section("逐条复算", '<button class="secondary" data-proof="reset">重置演练</button>')}
      <p class="sub">${view} · 所有试发只在本页面模拟，刷新清空。</p>
      ${table(["时间 UTC", "事件 ID", r.terms ? "消息片段" : "请求耗时", "本轮判断"], rows.map(row =>
        [time(row.time), row.id, r.terms ? row.value : row.value + " ms",
          row.reason === "计入" ? '<span class="status">计入</span>' : row.reason]))}
    </div>`;
  }

  function refresh(selector) {
    page.innerHTML = render();
    page.querySelector(selector)?.focus({ preventScroll: true });
  }
  page.addEventListener("click", event => {
    const btn = event.target.closest(".proof button");
    if (!btn) return;
    const action = btn.dataset.proof;
    if (btn.dataset.case) {
      selected = rules.find(r => r.id === btn.dataset.case) || selected;
      timeout = false;
      return refresh(`[data-case="${selected.id}"]`);
    }
    if (action === "reset") {
      receipts = {};
      selected = rules[0];
      end = 900;
      timeout = false;
      return refresh("[data-case]");
    }
    const id = selected.id;
    receipts = transition(receipts, id, { type: action, timeout, group: selected.group, seq: receipts[id]?.seq });
    timeout = false;
    const follow = { accepted: "confirm", unknown: "reconcile", received: "send" }[receipts[id]?.phase];
    refresh(`[data-proof="${follow}"]`);
  });
  page.addEventListener("change", event => {
    if (event.target.id === "trial-timeout") timeout = event.target.checked;
    if (event.target.id === "check-at") {
      end = Number(event.target.value);
      refresh("#check-at");
    }
  });
  return render;
}
