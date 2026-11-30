# EVK · 跨网段日志平台 SRE 实验

两个区域各有一套 Kafka，中心区的 Vector 需要越过防火墙消费日志，再写入 Elasticsearch，供 Kibana 查询。这个仓库把三个值班问题做成了可复现的实验：为什么 Broker 连得上却消费不全？同一条日志重放后，告警会多算一次吗？搜索端短暂限流时，采集链路会怎样？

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

第一条命令让接收端只对首个请求返回一次 429。预期出现 `HTTP 429 injected=1  accepted actions after retry=10`。后两条命令分别检查双区域配置并运行 2 项 Vector 测试，再运行 9 项 Python 回归测试。

## 设计与代码入口

| 设计决定 | 实现和取舍 |
| --- | --- |
| 消费者确定事件来源 | [双区域 Kafka 配置](vector/regional.toml)在两个独立输入上设置区域标签。[解包逻辑](vector/unwrap.vrl)使用消费者拿到的 Topic、分区和位点构造来源坐标，消息正文无法改写这些字段。 |
| 白名单决定写入目标 | [路由转换](vector/classify.vrl)用规范化的 `index_id` 查表，`log_type` 选择格式校验。未登记路由、损坏负载或非法状态码进入隔离索引。 |
| 同一事件重放时覆盖同一文档 | 文档 ID 对集群标识、Topic、分区和位点组成的有序数组求摘要。该保证以来源坐标稳定且写入同一具体索引为前提。索引滚动、路由迁移或 Topic 重建需要另行处理。 |
| 告警按事件时间计数 | [10 条样本](fixtures/events.ndjson)覆盖窗口起止边界、重复投递和不同服务。固定窗口为 UTC 的 `[12:00, 12:05)`，按服务和 HTTP 状态码分别统计。刚好 3 条 checkout 504 触发，1 条 catalog 404 不触发。 |
| 组件健康与业务落地区分验收 | [值班手册](docs/operations.md)串起输入、Kafka lag、Bulk 写入、目标文档和查询。仓库提供 [ES\|QL 滚动窗口查询](queries/http-errors.esql)及[索引映射示例](queries/index-template.json)，供独立实验集群对接。 |

Kafka/TLS/SASL、Elasticsearch 索引模板、Kibana 查询及通知投递需要在独立集群联调。仓库中的验证结果覆盖本机 Vector、Bulk 协议交互、告警计数逻辑与策略清单。
