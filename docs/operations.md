# 从“查不到日志”定位到故障环节

先确定区域、索引、事件时间和一条带唯一标记的实验事件。沿 Agent、区域 Kafka、中心 Aggregator、Elasticsearch、Kibana 依次核对。同名 Topic 在 A、B 两个区域可以同时存在，每条证据都应标明所属集群。

## B 区部分分区没有新数据

| 在哪里看 | 需要的证据 | 如何缩小范围 |
| --- | --- | --- |
| 区域 Agent | 文件新增行、读取进度、发送错误、缓冲量的变化 | 文件增长而读取停滞，先查文件匹配、权限、轮转；读取正常而发送错误增长，再查区域 Kafka |
| 中心 Aggregator | 每台 advertised Broker 的解析、TCP 和 TLS 结果 | 一台通、一台超时，先核对具体目的地址和网络策略；证书校验失败则核对 CA、SAN 和实际连接名 |
| 区域 Kafka | 消费组成员、每个分区的 CURRENT-OFFSET、LOG-END-OFFSET 和 LAG，间隔采两次 | 只有个别分区 lag 增长时，关联 Leader 所在 Broker；所有分区一起增长时，同时核对消费端和下游写入 |
| Elasticsearch | Bulk 响应中逐项的状态、目标索引的写入量、磁盘水位和拒绝计数 | 429 优先检查下游容量与重试节奏；400 查 mapping 和数据类型；403 查索引写入权限 |
| Kibana | 同一集群、Space、数据视图、时间字段、时间范围和索引中的目标文档 | ES 已找到且 Kibana 看不到，再定位查询视图、时间过滤或读取权限 |

以下命令用于已搭建的独立实验环境。从 `lab-agg-01` 的 Bash 运行，使用管理员预置的公共 CA 和只读客户端配置。端口检测、证书校验、元数据和消费组状态分别记录。

```bash
for broker in lab-b-broker-01 lab-b-broker-02; do
  getent hosts "$broker"
  nc -vz -w 3 "$broker" 9093
  timeout 8 openssl s_client -connect "$broker:9093" -servername "$broker" \
    -verify_hostname "$broker" -verify_return_error \
    -CAfile /etc/evk-lab/ca/zone-b.pem -brief </dev/null
done

kcat -F /etc/evk-lab/client-b.conf -b lab-b-broker-01:9093 -L -t lab-events
kafka-consumer-groups.sh --bootstrap-server lab-b-broker-01:9093 \
  --command-config /etc/evk-lab/client-b.properties --describe --group lab-b-indexer
```

`kcat` 和 Kafka CLI 使用各自格式的配置文件。元数据应列出区域 B 的所有客户端端点。验收时向专用实验 Topic 写一条带唯一标记的消息，记录分区和位点，再到目标索引及 Kibana 找回该标记。遇到积压时保留原消费进度，先核实恢复后的消费速率能否超过生产速率。

## 验证 HTTP 告警是否会重复触发

`fixtures/events.ndjson` 包含一条重复的 504、一条刚好在窗口起点的 504 和一条刚好在窗口终点的 504。运行 `python lab.py demo`，接收端按目标索引和文档 ID 保存数据，再按事件时间统计。窗口左闭右开，checkout 得到 3 条 504。重复跑完整输入时，测试还会验证 20 次 Bulk 操作与第一次留下的 9 份文档内容相同。

独立 Elasticsearch 实验集群应在首次创建索引前加载[业务模板](../queries/index-template.json)和[隔离模板](../queries/quarantine-template.json)。业务字段使用 keyword、date、integer；隔离索引只建立少量固定字段的映射，损坏字段随原文保存在 `_source`。查询最近五分钟时使用 [ES|QL 查询](../queries/http-errors.esql)。若用固定样本时间联调，把查询起止改为样本对应的 UTC 时间。计划任务连续两个窗口都命中时，还需在告警平台按服务与状态码维护触发、恢复和重复通知间隔。本机演示只输出命中结果。

## 搜索端限流后的恢复与回退

1. 运行 `python lab.py demo --retry-once`。接收端完整读入首个 Bulk 请求，返回 HTTP 429；下一次请求恢复正常。对比正常运行，成功写入数、唯一文档数和窗口计数应相同。这一演练覆盖整个 HTTP 请求遭拒的情况。
2. 在真实测试集群，分别记录请求级响应和 Bulk 每个 item 的结果。批次返回 200 仍可能含有失败的 item。观察消费组 lag、Vector 的错误和丢弃计数、磁盘缓冲量及 ES 写入拒绝趋势。持续限流时估算缓冲耗尽时间：剩余可用字节除以最近一段时间的净增长字节/秒。
3. 变更前保留上版配置及摘要，先做配置校验和隔离样本回放，再切单台 Aggregator。用各区域的唯一标记核对目标文档，观察分区积压能否回落，再扩到其余节点。
4. 如果隔离量突增、写错索引或积压持续上升，暂停扩面并恢复变更节点的前一版配置。保留消费组、位点和磁盘缓冲。配置回退后重新验证各区标记；已写入的文档与已提交的消费进度需单独核对。

区域参考配置启用消费确认、TLS 主机名校验和磁盘缓冲。配置中的 `earliest` 适用于新建的实验消费组；复用既有消费组时应先核对已提交位点、保留窗口与可用写入容量。区域凭据和 CA 由实验环境独立提供。[Vector Kafka source](https://vector.dev/docs/reference/configuration/sources/kafka/) · [Vector Elasticsearch sink](https://vector.dev/docs/reference/configuration/sinks/elasticsearch/)
