# 跨网段访问策略

中心聚合器是两个 Kafka 集群的客户端。它先访问 bootstrap 地址获取元数据，再按返回的 advertised listeners 连接分区 Leader 或组协调器。只放通一台 Broker 时，取决于当前分区和协调器位置，可能表现为某些分区可以消费，另一些超时。两个区域不需要互相访问。[Apache Kafka Broker 配置](https://kafka.apache.org/42/configuration/broker-configs/)

## 地址簿

| 区域 | 实验主机 | IPv4 | 用途 |
| --- | --- | --- | --- |
| 中心 | lab-agg-01 | 192.168.100.20 | Vector 聚合消费 |
| 中心 | lab-es-01 | 192.168.100.30 | Elasticsearch |
| 中心 | lab-ui-01 | 192.168.100.40 | Kibana |
| 中心 | lab-ops-01 | 192.168.100.50 | 运维浏览器 |
| A | lab-a-agent-01 | 192.168.101.21 | 区域 Agent |
| A | lab-a-broker-01 / lab-a-broker-02 | 192.168.101.11 / 192.168.101.12 | Kafka A 客户端端点 |
| B | lab-b-agent-01 | 192.168.102.21 | 区域 Agent |
| B | lab-b-broker-01 / lab-b-broker-02 | 192.168.102.11 / 192.168.102.12 | Kafka B 客户端端点 |

## 申请矩阵

每一行的源都是连接发起端。表中列出这一实验的客户端路径；Broker 复制、控制器选举和 ES 节点内通信由各服务自己的部署设计确定。对于有状态防火墙，响应流量沿已建立的会话返回。

| 源 | 目的 | TCP 目的端口 | 协议 / 用途 |
| --- | --- | ---: | --- |
| 192.168.101.21 | 192.168.101.11、192.168.101.12 | 9093 | SASL_SSL，本区 Agent 生产 |
| 192.168.102.21 | 192.168.102.11、192.168.102.12 | 9093 | SASL_SSL，本区 Agent 生产 |
| **192.168.100.20** | **192.168.101.11、192.168.101.12** | **9093** | **跨区消费 Kafka A** |
| **192.168.100.20** | **192.168.102.11、192.168.102.12** | **9093** | **跨区消费 Kafka B** |
| 192.168.100.20 | 192.168.100.30 | 9200 | HTTPS，Bulk 写入 |
| 192.168.100.40 | 192.168.100.30 | 9200 | HTTPS，Kibana 查询 ES |
| 192.168.100.50 | 192.168.100.40 | 5601 | HTTPS，浏览器访问 Kibana |

可执行清单收录在 [topology.json](../network/topology.json)。从仓库根目录运行 `python lab.py policy` 展开全部 11 条主机级流向。实验 DNS 或 hosts 记录应将别名解析到表内地址，服务端证书 SAN 使用客户端实际连接的别名。

## 复现少放通一台 Broker

```bash
python lab.py policy --simulate-missing lab-b-broker-02
```

```text
MISSING: lab-agg-01 -> lab-b-broker-02 (192.168.102.12) TCP/9093
central consumer: 1 missing broker rule(s)
```

演练只从内存中的清单移除一条规则。现实排查还要在消费者侧读取 Kafka 元数据，逐个比较 Broker 公告的主机名、端口、客户端解析结果和策略条目；随后再验证 TLS、SASL 和 Topic/Group 权限。增减 Broker 或变更公告地址时，应同步复核清单。
