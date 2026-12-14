# EVK 日志平台 · 运维控制台与跨区域采集

EVK 将探针交付、路由核对、Kibana 数据视图和日志告警集中到一个运维控制台。业务主机的日志由 Vector Agent 写入区域 Kafka，再由中心 Aggregator 批量写入 Elasticsearch。增加采集主机或扩大日志流量时，控制台任务与数据写入可以独立扩展。

**[打开 EVK 控制台演示 ↗](https://huangzw9527.github.io/evk-sre-lab/)**　·　[控制台功能与设计](docs/console-design.md)　·　[容量与压测报告](docs/capacity.md)

[![EVK 控制台公开演示，显示探针任务、版本检查与最近执行回执](docs/console-preview.png)](https://huangzw9527.github.io/evk-sre-lab/)

## 用控制台完成一次探针交付

1. 打开「生成采集探针」，选择区域 B 和应用日志。核对采集主机、所属区域和目标索引后，生成演示清单。
2. 在「执行历史」打开回执，在「探针包管理」下载 JSON。清单可回收和恢复，任务记录独立保留。
3. 打开「配置数据」区分候选批次与已发布版本，或在任务台预览 Kibana 数据视图和 HTTP 告警命中情况。

原项目的 Python 后端负责探针出包、任务协调、历史与产物管理。这个公开交互版使用合成主机、路由和回执，在浏览器内重现操作流程。

### HTTP 状态码如何触发告警

原项目的控制台支持为同一代理视图的不同 HTTP 错误码（400–599）分别设置统计窗口、触发次数和检查周期。以实验服务 `lab-catalog` 为例：

| 状态码 | 统计窗口 | 触发次数 | 检查周期 | 模拟结果 |
| --- | --- | --- | --- | --- |
| 404 | 5 分钟 | ≥ 6 | 5 分钟 | 5 条不触发，6 条触发 |
| 502 | 15 分钟 | ≥ 3 | 2 分钟 | 4 条触发，计数不与 404 合并 |

原项目在同一表单中选择数据视图、设置各状态码的参数并指定一个接收机器人，确认后统一发布。检查周期短于窗口时，相邻窗口会重叠；持续达标可能连续通知。修改阈值前核对已发布配置，遇到外部修改先对照，不覆盖。暂停推送不会停用规则。

配置接收人时，原项目从只读目录同步可用机器人，按名称和团队选择。以合成机器人 `lab-ops` 为例，若它被停用或同名重建，投递前的核对会阻止旧绑定继续发送。运维人员要重新核对身份再绑定。目录同步不读取机器人的 Webhook 密钥。公开演示不连接真实目录。

例如，订单服务视图的 `404` 和 `502` 可以有不同的统计窗口和阈值，但都发给 `lab-ops`。系统名称取视图名，位置根据环境和索引标识生成，团队优先取机器人目录，缺失时沿用视图团队。更换机器人前先暂停整张视图的通知；旧配置有多个接收人时由运维人员确认唯一目标。这是原项目的操作流程，公开页面只演示规则命中，不执行发布。

中文团队名也参与身份核对。原项目用合成样例验证：若源端的「测试」在传输中变成 `??`，字节校验不通过，旧快照保留且暂停使用。重新读取正确名称后，原先绑定了错误名称的接收人需要重新确认，其他一致的绑定保留。

控制台后台线程读取事件索引，用规则 ID 和评估时间去重。关闭网页后轮询继续。接口返回 HTTP 200 表示已受理，实际收件要另行核对。如果请求超时或进程在发送过程中退出，先凭通知编号查下游记录，避免自动重发产生重复通知。

上述边界在原项目用模拟事件和下游响应验证。公开网页仅预览合成数据，公开实验的 504 阈值仍为 3。两者均不能证明真实通知送达。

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

## 设计与代码入口

| 设计决定 | 实现和取舍 |
| --- | --- |
| 消费者确定事件来源 | [双区域 Kafka 配置](vector/regional.toml)在两个独立输入上设置区域标签。[解包逻辑](vector/unwrap.vrl)使用消费者拿到的 Topic、分区和位点构造来源坐标，消息正文无法改写这些字段。 |
| 白名单决定写入目标 | [路由转换](vector/classify.vrl)用规范化的 `index_id` 查表，`log_type` 选择格式校验。未登记路由、损坏负载或非法状态码进入隔离索引。 |
| 同一事件重放时覆盖同一文档 | 文档 ID 对集群标识、Topic、分区和位点组成的有序数组求摘要。该保证以来源坐标稳定且写入同一具体索引为前提。索引滚动、路由迁移或 Topic 重建需要另行处理。 |
| 告警按事件时间计数 | [10 条样本](fixtures/events.ndjson)覆盖窗口起止边界、重复投递和不同服务。固定窗口为 UTC 的 `[12:00, 12:05)`，按服务和 HTTP 状态码分别统计。刚好 3 条 checkout 504 触发，1 条 catalog 404 不触发。 |
| 组件健康与业务落地区分验收 | [值班手册](docs/operations.md)串起输入、Kafka lag、Bulk 写入、目标文档和查询。仓库提供 [ES\|QL 滚动窗口查询](queries/http-errors.esql)及[索引映射示例](queries/index-template.json)，供独立实验集群对接。 |

Kafka/TLS/SASL、Elasticsearch 索引模板、Kibana 查询及通知投递需要在独立集群联调。仓库中的验证结果覆盖本机 Vector、Bulk 协议交互、告警计数逻辑与策略清单。
