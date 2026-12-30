import { verificationPage } from "./verification-page.mjs";
import { alertPage } from "./alert-page.mjs";
const page = document.querySelector("#page");
const dialog = document.querySelector("#dialog");
const fmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const names = {
  tasks: "任务台",
  alerts: "告警管理",
  verify: "告警验收",
  history: "执行历史",
  packages: "探针包管理",
  config: "配置数据",
  capacity: "吞吐验证",
};
const tasks = {
  probe: {
    title: "生成采集探针",
    sign: "＋",
    desc: "选择代理或应用日志，生成采集清单。",
    submit: "生成演示清单",
  },
  clone: {
    title: "探针克隆",
    sign: "⧉",
    desc: "复用区域模板，核对目标索引归属。",
    submit: "生成克隆清单",
  },
  update: {
    title: "探针配置更新",
    sign: "↻",
    desc: "为已有探针预览本次配置差异。",
    submit: "生成更新清单",
  },
  views: {
    title: "Kibana 数据视图",
    sign: "▦",
    desc: "检查索引匹配范围，预览视图差异。",
    submit: "记录检查结果",
  },
  alert: {
    title: "日志告警规则",
    sign: "⌁",
    desc: "回看窗口内的 404、504 与触发结果。",
    submit: "记录告警预览",
  },
  version: {
    title: "当前生效版本",
    sign: "≡",
    desc: "核对路由版本、候选批次与节点回执。",
    submit: "记录核对结果",
  },
};
const zones = {
  a: {
    name: "区域 A",
    host: "lab-a-agent-01",
    ip: "192.168.101.21",
    route: "checkout",
  },
  b: {
    name: "区域 B",
    host: "lab-b-agent-01",
    ip: "192.168.102.21",
    route: "catalog",
  },
};
const artifacts = ["probe", "clone", "update"];
let bench = null,
  benchFailed = false,
  recycled = false,
  historyFilter = "all";
const sampleRows = [
  {
    id: 3,
    kind: "version",
    zone: "a",
    mode: "proxy",
    time: "样例 · 09:24",
    bin: false,
  },
  {
    id: 2,
    kind: "probe",
    zone: "b",
    mode: "application",
    time: "样例 · 09:16",
    bin: false,
  },
  {
    id: 1,
    kind: "update",
    zone: "a",
    mode: "proxy",
    time: "样例 · 09:08",
    bin: false,
  },
];
let rows = sampleRows;
const storageKey = "evk-public-console-v1";
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  if (
    Array.isArray(saved) &&
    saved.length &&
    saved.every(
      (r) =>
        Number.isSafeInteger(r.id) &&
        Object.hasOwn(tasks, r.kind) &&
        Object.hasOwn(zones, r.zone) &&
        typeof r.time === "string",
    )
  )
    rows = saved;
} catch {
  /* A storage restriction still allows the demo to run in memory. */
}
function save() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(rows));
  } catch {
    /* in-memory session */
  }
}
function escapeText(value) {
  return String(value).replace(
    /[&<>"']/g,
    (x) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        x
      ],
  );
}
function route() {
  const key = location.hash.slice(1);
  return Object.hasOwn(names, key) ? key : "tasks";
}
function heading(title, desc) {
  return `<div class="heading"><h1>${title}</h1><p>${desc}</p></div>`;
}
function section(title, link = "") {
  return `<div class="section-head"><h2>${title}</h2>${link}</div>`;
}
function table(cols, data) {
  return `<div class="tablewrap"><table><thead><tr>${cols.map((c) => "<th>" + c + "</th>").join("")}</tr></thead><tbody>${data.length ? data.map((row) => "<tr>" + row.map((x, i) => '<td data-label="' + escapeText(cols[i]) + '">' + x + "</td>").join("") + "</tr>").join("") : `<tr><td colspan="${cols.length}">当前列表为空</td></tr>`}</tbody></table></div>`;
}
function status(s) {
  return `<span class="status">${s}</span>`;
}
function taskId(id) {
  return "LAB-" + String(id).padStart(3, "0");
}
function history(items) {
  return table(
    ["任务编号", "任务", "区域", "记录时间", "回执"],
    items.map((r) => [
      `<span class="mono">${taskId(r.id)}</span>`,
      tasks[r.kind].title,
      zones[r.zone].name,
      escapeText(r.time),
      `<button class="secondary" data-receipt="${r.id}">查看回执</button>`,
    ]),
  );
}
function showTasks() {
  const rate = bench ? fmt.format(bench.median_events_s) : "—";
  return (
    heading(
      "运维任务台",
      "管理采集探针、路由版本和日志告警，查看每次操作的执行回执。",
    ) +
    `<div class="hero"><div class="hero-main"><span class="kicker">日志采集链路</span><h2>双区域汇聚写入</h2><div class="flow"><span>Vector Agent</span><b>→</b><span>Kafka A / B</span><b>→</b><span>Aggregator</span><b>→</b><span>ES</span></div></div>
  <div class="hero-stat"><span class="kicker">本地 Vector 回放 · 吞吐中位数</span><div><strong>${rate}</strong><small>events/s</small></div><a href="#capacity">查看压测条件与逐轮数据 ↗</a></div></div>` +
    section("运维任务库", '<a href="#alerts">告警管理 · 试发与维护恢复 ↗</a>') +
    `<div class="cards">${Object.entries(tasks)
      .map(
        ([k, t]) =>
          `<button class="card" data-task="${k}"><span class="card-top"><span class="icon" aria-hidden="true">${t.sign}</span><span class="arrow" aria-hidden="true">↗</span></span><strong>${t.title}</strong><span class="desc">${t.desc}</span></button>`,
      )
      .join("")}</div>` +
    section("最近执行", '<a href="#history">全部历史 →</a>') +
    history(rows.slice(0, 3))
  );
}
function packages() {
  const list = rows.filter(
    (r) => artifacts.includes(r.kind) && r.bin === recycled,
  );
  return (
    heading(
      "探针包管理",
      "管理本次会话的演示清单，可以下载 JSON、回收和恢复。",
    ) +
    `<div class="actions"><button class="${recycled ? "secondary" : "primary"}" data-bin="active">可用清单</button><button class="${recycled ? "primary" : "secondary"}" data-bin="trash">回收区</button></div>` +
    '<div class="panel">' +
    table(
      ["清单", "类型", "目标", "操作"],
      list.map((r) => [
        taskId(r.id),
        tasks[r.kind].title,
        zones[r.zone].host,
        (recycled
          ? ""
          : `<button class="secondary" data-download="${r.id}">下载 JSON</button> `) +
          `<button class="secondary" data-toggle="${r.id}">${recycled ? "恢复" : "回收"}</button>`,
      ]),
    ) +
    "</div>"
  );
}
function config() {
  return (
    heading(
      "配置数据",
      "查看两个实验区域的已发布路由，核对 Kafka 消费来源和写入目标。",
    ) +
    '<div class="panel">' +
    table(
      ["区域", "采集主机", "路由标识", "目标索引", "版本"],
      Object.values(zones).map((z) => [
        z.name,
        z.host,
        z.route,
        "lab-logs-" + z.route,
        status("lab-r3"),
      ]),
    ) +
    "</div>" +
    section("批次与回执") +
    table(
      ["批次", "状态", "用途"],
      [
        ["lab-r3", status("已发布"), "聚合器当前读取的路由"],
        ["lab-r4", "待审核", "候选路由快照"],
      ],
    ) +
    '<div class="actions"><button class="primary" data-task="version">核对当前版本</button></div>'
  );
}
function historyPage() {
  const list = rows.filter(
    (r) => historyFilter === "all" || r.kind === historyFilter,
  );
  return (
    heading("执行历史", "按任务类型查阅回执。回收清单后，记录仍然可查。") +
    `<label class="formlabel">任务筛选<select id="filter"><option value="all">全部任务</option>${Object.entries(
      tasks,
    )
      .map(
        ([k, t]) =>
          `<option value="${k}" ${k === historyFilter ? "selected" : ""}>${t.title}</option>`,
      )
      .join("")}</select></label><div class="panel">${history(list)}</div>`
  );
}
function metric(title, value) {
  return `<div class="metric"><small>${title}</small><strong>${value}</strong></div>`;
}
function capacity() {
  let measured = bench
    ? `<div class="numbers">${metric("吞吐中位数 · events/s", fmt.format(bench.median_events_s))}${metric("每轮输入 · 条", fmt.format(bench.events_per_run))}${metric("消息正文字节", bench.message_bytes + " B")}</div>` +
      table(
        ["轮次", "耗时 / s", "events/s", "输入 MiB/s", "已核验条数"],
        bench.runs.map((r) => [
          r.trial,
          r.elapsed_s.toFixed(2),
          fmt.format(r.events_s),
          r.input_mib_s.toFixed(2),
          fmt.format(r.accepted),
        ]),
      )
    : "<p>" +
      (benchFailed
        ? "压测报告暂时无法加载，请查看仓库中的 benchmark.json。"
        : "正在读取压测报告…") +
      "</p>";
  return (
    heading("吞吐验证", "按实测条件比较单机回放，再估算跨区积压的恢复预算。") +
    measured +
    '<p class="notice">实测链路为标准输入 → Vector 路由 → 本机 Bulk 校验端。Kafka 网络、ES 建索引和副本写入需要另行联测。<a href="benchmark.json">原始 JSON ↗</a></p>' +
    section("积压恢复预算") +
    '<div class="panel"><div class="fields">' +
    [
      ["eps", "目标流量（条/秒）", 200000],
      ["bytes", "平均完整事件（字节）", 1024],
      ["pause", "下游中断（分钟）", 10],
      ["recover", "清空积压时限（分钟）", 20],
    ]
      .map(
        ([id, label, val]) =>
          `<label>${label}<input id="${id}" type="number" min="1" value="${val}"></label>`,
      )
      .join("") +
    '</div><div id="estimate" aria-live="polite"></div><p class="sub">按恒定输入计算原始载荷。Kafka 副本、压缩、协议开销及 ES 索引膨胀需另行计入。</p></div>'
  );
}
function estimate() {
  const values = ["eps", "bytes", "pause", "recover"].map((k) =>
    Number(document.getElementById(k).value),
  );
  const out = document.querySelector("#estimate");
  if (values.some((v) => !Number.isFinite(v) || v <= 0)) {
    out.textContent = "请输入大于零的数值。";
    return;
  }
  const [rate, bytes, pause, recover] = values;
  out.innerHTML =
    '<div class="numbers">' +
    metric("入口带宽", ((rate * bytes) / 2 ** 20).toFixed(1) + " MiB/s") +
    metric(
      "中断积压",
      ((rate * bytes * pause * 60) / 2 ** 30).toFixed(1) + " GiB",
    ) +
    metric("恢复吞吐要求", fmt.format(rate * (1 + pause / recover)) + " EPS") +
    "</div>";
}
const renderVerify = verificationPage({ page, heading, section, table });
const renderAlerts = alertPage({ page, dialog, heading, section, table, escapeText, openDialog });
function render() {
  const k = route();
  document.querySelector("#where").textContent = names[k];
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === "#" + k) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  page.innerHTML = {
    tasks: showTasks,
    alerts: renderAlerts,
    verify: renderVerify,
    history: historyPage,
    packages,
    config,
    capacity,
  }[k]();
  if (k === "capacity") estimate();
}
function openDialog(title, body) {
  document.querySelector("#dialog-title").textContent = title;
  document.querySelector("#dialog-body").innerHTML = body;
  if (!dialog.open) dialog.showModal();
}
function detail(kind, zone, mode) {
  const z = zones[zone];
  if (kind === "probe")
    return [
      "目标主机 " + z.host + " · " + z.ip,
      "采集类型 " + (mode === "application" ? "应用日志" : "代理日志"),
      "绑定区域 " + z.name + "，目标索引 lab-logs-" + z.route,
    ];
  if (kind === "clone")
    return [
      "源模板 template-" + zone + " · 路由版本 lab-r3",
      "目标主机 " + z.host + " · " + z.ip,
      "源模板与目标登记索引一致：" + z.route,
    ];
  if (kind === "update")
    return [
      "已安装主机 " + z.host,
      "采集路径由单文件扩展为同目录轮转文件",
      "保留检查点与磁盘缓冲，生成配置差异清单",
    ];
  if (kind === "views")
    return [
      "数据视图 lab-logs-" + z.route + "*",
      "核对目标索引 lab-logs-" + z.route,
      "时间字段 @timestamp，预览完成",
    ];
  if (kind === "alert")
    return [
      "固定样本窗口 12:00–12:05 UTC",
      "按索引与状态码分组，阈值为 3 次",
      zone === "a"
        ? "checkout · HTTP 504 × 3，命中阈值"
        : "catalog · HTTP 404 × 1，低于阈值",
    ];
  return [
    "当前路由版本 lab-r3，候选批次 lab-r4",
    "已发布清单和模拟聚合器回执均为 lab-r3",
    "候选批次仍待审核",
  ];
}
function detailsList(kind, zone, mode) {
  return (
    "<ul>" +
    detail(kind, zone, mode)
      .map((x) => "<li>" + x + "</li>")
      .join("") +
    "</ul>"
  );
}
function start(kind) {
  const t = tasks[kind];
  openDialog(
    t.title,
    `<form id="task-form" data-kind="${kind}"><div class="fields"><label>实验区域<select name="zone"><option value="a">区域 A · checkout</option><option value="b">区域 B · catalog</option></select></label>${kind === "probe" ? '<label>日志类型<select name="mode"><option value="proxy">代理日志</option><option value="application">应用日志</option></select></label>' : ""}</div><div id="preview"></div><div class="actions"><button class="primary" type="submit">${t.submit}</button></div></form>`,
  );
  const form = document.querySelector("#task-form");
  function preview() {
    document.querySelector("#preview").innerHTML = detailsList(
      kind,
      form.elements.zone.value,
      form.elements.mode?.value || "proxy",
    );
  }
  preview();
  form.onchange = preview;
  form.onsubmit = (e) => {
    e.preventDefault();
    const r = {
      id: Math.max(...rows.map((x) => x.id)) + 1,
      kind,
      zone: form.elements.zone.value,
      mode: form.elements.mode?.value || "proxy",
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      bin: false,
    };
    rows = [r, ...rows];
    save();
    render();
    receipt(r);
  };
}
function receipt(r) {
  openDialog(
    "执行回执 · " + taskId(r.id),
    `<p>${status("演示完成")}　${tasks[r.kind].title}</p>${detailsList(r.kind, r.zone, r.mode)}<div class="actions">${artifacts.includes(r.kind) && !r.bin ? `<button class="primary" data-download="${r.id}">下载演示清单</button>` : ""}<button class="secondary" data-done>返回控制台</button></div>`,
  );
}
function download(r) {
  const data = {
    demo: true,
    receipt: taskId(r.id),
    task: tasks[r.kind].title,
    host: zones[r.zone].host,
    details: detail(r.kind, r.zone, r.mode),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = taskId(r.id) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.task) start(d.task);
  else if (d.receipt) receipt(rows.find((r) => r.id === Number(d.receipt)));
  else if (d.download) download(rows.find((r) => r.id === Number(d.download)));
  else if (d.bin) {
    recycled = d.bin === "trash";
    render();
  } else if (d.toggle) {
    const r = rows.find((x) => x.id === Number(d.toggle));
    r.bin = !r.bin;
    save();
    render();
  } else if ("done" in d) dialog.close();
});
document.addEventListener("input", (e) => {
  if (e.target.closest("#estimate") || !document.querySelector("#estimate"))
    return;
  if (e.target.type === "number") estimate();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "filter") {
    historyFilter = e.target.value;
    render();
  }
});
window.addEventListener("hashchange", () => {
  if (dialog.open) dialog.close();
  render();
  window.scrollTo(0, 0);
});
render();
fetch("benchmark.json")
  .then((r) => {
    if (!r.ok) throw Error(r.status);
    return r.json();
  })
  .then((b) => {
    bench = b;
    if (["tasks", "capacity"].includes(route())) render();
  })
  .catch(() => {
    benchFailed = true;
    if (route() === "capacity") render();
  });
