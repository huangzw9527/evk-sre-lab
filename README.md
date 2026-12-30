# EVK 日志平台 · 运维控制台与跨区域采集

EVK 将探针交付、路由核对、Kibana 数据视图和日志告警集中到一个运维控制台。业务主机的日志由 Vector Agent 写入区域 Kafka，再由中心 Aggregator 批量写入 Elasticsearch。增加采集主机或扩大日志流量时，控制台任务与数据写入可以独立扩展。

**[打开 EVK 控制台演示 ↗](https://huangzw9527.github.io/evk-sre-lab/)**　·　[关键字与超时验收](https://huangzw9527.github.io/evk-sre-lab/#verify)　·　[告警管理演练](https://huangzw9527.github.io/evk-sre-lab/#alerts)　·　[控制台功能与设计](docs/console-design.md)　·　[容量与压测报告](docs/capacity.md)

[![EVK 控制台公开演示，显示探针任务、版本检查与最近执行回执](docs/console-preview.png)](https://huangzw9527.github.io/evk-sre-lab/)

## 用控制台完成一次探针交付

1. 打开「生成采集探针」，选择区域 B 和应用日志。核对采集主机、所属区域和目标索引后，生成演示清单。
2. 在「执行历史」打开回执，在「探针包管理」下载 JSON。清单可回收和恢复，任务记录独立保留。
3. 打开「配置数据」区分候选批次与已发布版本，或在任务台预览 Kibana 数据视图和 HTTP 告警命中情况。

原项目的 Python 后端负责探针出包、任务协调、历史与产物管理。这个公开交互版使用合成主机、路由和回执，在浏览器内重现操作流程。

## 告警验收演练

[打开关键字与超时演练](https://huangzw9527.github.io/evk-sre-lab/#verify)。同一份合成日志可以回答三个问题。

1. **两条短语是否算两次？** 在 12:15 UTC 选择「连接异常」。事件 a 同时出现两个短语，事件 b 又被重放一次。按文档去重后，两个事件达到阈值。
2. **为什么收到了试发，业务却没有命中？** 切换到「内存不足」。此时命中数为 0。勾选「模拟响应超时」，确认模拟试发，先核对本次回执，再确认目标群收件。切回「连接异常」，核对两个接收组的状态相互独立。
3. **等于耗时门槛会计数吗？** 选择「代理超时」。1500 ms 不计入，1501 ms 计入。把检查时刻切换到 12:16，12:15 的事件进入窗口，超限次数从 1 增至 2。

演练仅在浏览器内运行。模拟试发不会修改样本、联系机器人或产生业务日志。刷新可清空本次状态。

[![关键字、超时与模拟群收件演练](docs/verification-preview.png)](https://huangzw9527.github.io/evk-sre-lab/#verify)

## 告警演练：升级后，哪些推送可以恢复？

[打开告警管理](https://huangzw9527.github.io/evk-sre-lab/#alerts)。三个合成视图中，订单和商品已启用，库存由值班人员提前暂停。目标是恢复维护前的推送，保留原有暂停项，并找出异常规则。

1. 点「暂停全部推送」并确认。查看维护清单，刷新页面后仍可在同一标签页继续。
2. 在「故障模拟」中选「checkout · 502 已静音」，点「检查启动条件」。检查只读，不改变推送状态。
3. 选择「仅恢复维护前启用项」。只有商品视图恢复。订单视图的 502 未通过检查，404 也保持暂停。库存视图原本就不在清单中。
4. 将故障改为「全部正常」，单独启动订单视图。对比「启动全部符合条件项」，后者会把库存视图也启动。

[![告警管理演练，展示按视图启停、按状态码计数和模拟验收](docs/alerts-preview.png)](https://huangzw9527.github.io/evk-sre-lab/#alerts)

### 同一接收人，按状态码分别计算

订单视图 `checkout` 的两条规则共用机器人 `lab-ops`。打开「验收并试发」，可以对照具体事件时间，复算当前与下一次检查结果。

| HTTP | 12:15 UTC 的窗口 | 阈值 | 周期 | 样本结果 |
| --- | --- | --- | --- | --- |
| 404 | [12:10, 12:15) | ≥ 6 条 | 5 分钟 | 5 条，未命中。即使模拟试发成功，业务计数仍为 5 |
| 502 | [12:00, 12:15) | ≥ 3 条 | 2 分钟 | 4 条，命中。12:15 的事件到下一次检查才计入 |

**如何核对通知？** 选择已启用规则，确认模拟试发，回填页面生成的六位验收码。试发不写业务日志。正式验收还要核对业务命中、事件写入、对应版本的投递记录和群内收件。[操作步骤与故障场景](docs/operations.md#alert-lab)

本页只在浏览器中使用合成数据，不调用 Kibana、机器人或真实通知接口。任务台的「日志告警规则」仍可查看原始 Vector 回放样本，固定窗口中的 `checkout` 504 阈值保持 3 条。两组样本独立。

### 只删除 checkout 的 404，502 会怎样？

原控制台可以在状态码旁或对照结果中选择一条匹配的受管告警。以合成订单视图为例，预览列出目标 404 和保留项 502。取消后两条规则都保留。确认后，控制台保存快照、暂停 404、更新源记录，再按固定 ID 核对和删除对应的受管规则。502 的阈值、周期、推送状态和机器人保持原值。删除最后一条时，源记录标为作废，数据视图、日志与投递历史仍保留。

点组头的「删除告警对象」会同时移除该对象的 404 和 502 规则及推送绑定，保留 Kibana 数据视图。其他告警对象不受影响。

如果删除请求发出后没有收到回执，先核对源记录和规则实际状态。已消失的规则无需再次删除，身份或参数发生变化时停止操作。这些路径在原项目中使用模拟数据测试，公开网页只提供演练，不执行删除。下方的只读核对也不会自动清理多余规则。

### 只读核对：哪些告警少了，哪些多了？

内部控制台按「源配置记录 ID + HTTP 状态码」核对当前 Kibana Space 中的受管规则，而不是为每个索引强制要求一条告警。下面是可以手工复算的合成样例；公开网页不连接数据库或 Kibana。

| 源端意图 | 同一 Space 的现场规则 | 核对结论 |
| --- | --- | --- |
| 样例 21，要求 404、502 | 404 已启用，502 没有对应规则 | 一致 1，缺少 1 |
| 样例 22，要求 504 | 有相同身份的规则，但已停用 | 缺少生效规则 1；应检查停用原因，不必新建 |
| 样例 23 已移除 | 固定 ID 与归属标签均匹配的 503 规则仍启用 | 多余 1；只报告，不删除 |
| 无对应源记录 | 另一团队的手工规则 | 不在管理范围，不计多余 |

这组样例的合计是**缺少 2、多余 1**；若规则分页不完整或权限不足，则不能得出这两个数字。启用状态也不能证明规则已经命中、事件已经写入或通知已经送达。

## 大流量设计与实测结果

| 拿什么验证 | 结果与边界 |
| --- | --- |
| 单机真实 Vector 回放 | 每轮 100 万条，连续执行 3 轮。真实 VRL 路由与 Elasticsearch sink 向本机 HTTP Bulk 校验端发出写入请求。中位数 **17,604 条/秒**，每轮均完整核对 100 万个来源坐标、文档 ID 与目标索引。 |
| 跨区域扩展 | 区域 Kafka 削峰，中心 Aggregator 按消费组和分区扩展，ES 通过 Bulk 写入。端到端容量还要实测跨区带宽、热点分区、ES 拒绝率及可搜索延迟。 |
| 高峰恢复预算 | 示例目标为每秒 20 万条、平均 1 KiB，下游停止 10 分钟约积压 114.4 GiB；若要在 20 分钟内追平，恢复期需处理每秒 30 万条。此行用于容量规划。 |

[逐轮实测与复跑命令](docs/capacity.md) · [原始 JSON](docs/benchmark.json) · [交互容量计算器](https://huangzw9527.github.io/evk-sre-lab/#capacity)

## 可复现的故障演练

| 演示 | 可以看到什么 |
| --- | --- |
| 缺一条跨区策略 | 指出中心消费者到具体 Broker 缺少的目的地址、端口和方向 |
| 两地位点相同，另有一条消息重复投递 | 真实 Vector 发出 10 次 Bulk 写入，接收端留下 9 份文档，两个区域的日志都在 |
| 首个 Bulk 请求返回 HTTP 429 | 真实 Vector 重试，恢复后仍得到相同的文档和 504 告警 |

## 参考架构

```mermaid
flowchart LR
  subgraph A["区域 A · 192.168.101.0/24"]
    AA["Vector Agent A"] --> KA["Kafka A · 两个 Broker 端点"]
  end
  subgraph B["区域 B · 192.168.102.0/24"]
    AB["Vector Agent B"] --> KB["Kafka B · 两个 Broker 端点"]
  end
  subgraph C["中心区 · 192.168.100.0/24"]
    AG["Vector Aggregator"] -->|HTTPS Bulk| ES["Elasticsearch"]
    OP["运维浏览器"] --> UI["Kibana"]
    UI -->|HTTPS 查询| ES
  end
  AG -->|发起消费连接 TCP 9093| KA
  AG -->|发起消费连接 TCP 9093| KB
```

箭头表示连接发起方向。日志随消费者的响应从区域 Kafka 流向中心。主机别名、地址和事件均为这个公开实验专门构造。每个客户端所需的最小访问范围见[网络策略矩阵](docs/network.md)。

## 本地复现

Python 3.11 及以上，使用标准库。日志演示和配置测试还需要 Vector 0.55.0。将可执行文件放在 `PATH` 中，或将环境变量 `VECTOR_BIN` 设为它的绝对路径。已使用 Windows、Python 3.12 和 Vector 0.55.0 验证。[Vector 0.55.0 官方发布](https://github.com/vectordotdev/vector/releases/tag/v0.55.0)

```bash
git clone https://github.com/huangzw9527/evk-sre-lab.git
cd evk-sre-lab
python lab.py policy
python lab.py demo
```

```text
bulk actions=10  unique documents=9
  lab-logs-catalog: 1
  lab-logs-checkout: 7
  lab-quarantine: 1
ALERT route=checkout status=504 count=3 window=5m threshold=3
```

演示启动真实 Vector 进程，将合成事件从标准输入送入 VRL 转换和 Elasticsearch sink。一个只监听本机的临时 HTTP 服务接收实际 Bulk 请求，按 `(_index, _id)` 保存本次运行的最终文档。Kafka 的来源坐标由样本提供，告警窗口由 Python 在固定时刻计算。整个演示可以离线运行，无需启动 Kafka、Elasticsearch 或 Kibana。

## 故障演练

```bash
python lab.py policy --simulate-missing lab-b-broker-02
```

预期退出码为 `1`。输出定位到 `lab-agg-01 → lab-b-broker-02 (192.168.102.12) TCP/9093`。这是对策略清单的静态检查。要区分真实网络、TLS、权限和积压问题，可按[值班排查手册](docs/operations.md)逐层验证。

```bash
python lab.py demo --retry-once
python lab.py check-config
python -m unittest discover -s tests -v
```

第一条命令让接收端只对首个请求返回一次 429。预期出现 `HTTP 429 injected=1  accepted actions after retry=10`。后两条命令分别检查双区域配置并运行 2 项 Vector 测试，再运行 12 项 Python 回归测试。

浏览器演练的规则与状态转换可用 Node.js 20 及以上单独验证，无需安装 npm 依赖。浏览网页无需 Node.js。

```bash
node --test tests/alerts.test.mjs tests/verification.test.mjs
```

## 设计与代码入口

| 设计决定 | 实现和取舍 |
| --- | --- |
| 消费者确定事件来源 | [双区域 Kafka 配置](vector/regional.toml)在两个独立输入上设置区域标签。[解包逻辑](vector/unwrap.vrl)使用消费者拿到的 Topic、分区和位点构造来源坐标，消息正文无法改写这些字段。 |
| 白名单决定写入目标 | [路由转换](vector/classify.vrl)用规范化的 `index_id` 查表，`log_type` 选择格式校验。未登记路由、损坏负载或非法状态码进入隔离索引。 |
| 同一事件重放时覆盖同一文档 | 文档 ID 对集群标识、Topic、分区和位点组成的有序数组求摘要。该保证以来源坐标稳定且写入同一具体索引为前提。索引滚动、路由迁移或 Topic 重建需要另行处理。 |
| 告警按事件时间计数 | [10 条样本](fixtures/events.ndjson)覆盖窗口起止边界、重复投递和不同服务。固定窗口为 UTC 的 `[12:00, 12:05)`，按服务和 HTTP 状态码分别统计。刚好 3 条 checkout 504 触发，1 条 catalog 404 不触发。 |
| 组件健康与业务落地区分验收 | [值班手册](docs/operations.md)串起输入、Kafka lag、Bulk 写入、目标文档和查询。仓库提供 [ES\|QL 滚动窗口查询](queries/http-errors.esql)及[索引映射示例](queries/index-template.json)，供独立实验集群对接。 |

Kafka/TLS/SASL、Elasticsearch 索引模板、Kibana 查询及通知投递需要在独立集群联调。仓库中的验证结果覆盖本机 Vector、Bulk 协议交互、告警计数逻辑与策略清单。
