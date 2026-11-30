import contextlib
import io
import ipaddress
import json
import tomllib
import unittest
from collections import Counter
from copy import deepcopy

import lab


class ReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = [json.loads(line) for line in lab.FIXTURE.read_bytes().splitlines()]
        cls.result = lab.replay(lab.FIXTURE.read_bytes())
        cls.docs = cls.result.documents

    def test_replay_and_parallel_clusters(self):
        self.assertEqual(self.result.writes, 10)
        self.assertEqual(len(self.docs), 9)
        same_coordinates = [(key, doc["origin"]["cluster"]) for (index, key), doc in self.docs.items()
                            if doc["origin"]["offset"] == 10 and index == "lab-logs-checkout"]
        self.assertEqual({cluster for _, cluster in same_coordinates}, {"zone-a", "zone-b"})
        self.assertEqual(len({key for key, _ in same_coordinates}), 2)

    def test_replaying_full_input_twice_retains_document_keys(self):
        sample = lab.FIXTURE.read_bytes().strip() + b"\n"
        repeated = lab.replay(sample * 2)
        self.assertEqual(repeated.writes, 20)
        self.assertEqual(repeated.documents, self.docs)

    def test_route_is_independent_of_log_type(self):
        types = {doc["log_type"] for (index, _), doc in self.docs.items()
                 if index == "lab-logs-checkout" and doc["index_id"] == "checkout"}
        self.assertEqual(types, {"proxy", "application"})
        quarantine = [doc for (index, _), doc in self.docs.items() if index == "lab-quarantine"]
        self.assertEqual([doc["quarantine_reason"] for doc in quarantine], ["unknown_route"])

    def test_vector_retries_http_429(self):
        recovered = lab.replay(lab.FIXTURE.read_bytes(), retry_once=True)
        self.assertEqual(recovered.rejections, 1)
        self.assertEqual(recovered.writes, 10)
        self.assertEqual(recovered.documents, self.docs)

    def test_bad_inputs_leave_business_indices(self):
        modifications = [{"http_status": "504"}, {"http_status": 99}, {"event_time": "bad-time"},
                         {"origin": {"offset": 7}}, {"origin": {"cluster": "zone-a",
                          "topic": "lab-events", "partition": 0, "offset": -1}}]
        rows = []
        for offset, changes in enumerate(modifications):
            row = deepcopy(self.rows[0])
            row["origin"]["offset"] = offset
            row.update(changes)
            rows.append(json.dumps(row))
        result = lab.replay(("\n".join(rows) + "\n").encode())
        self.assertEqual({index for index, _ in result.documents}, {"lab-quarantine"})
        reasons = Counter(doc["quarantine_reason"] for doc in result.documents.values())
        self.assertEqual(reasons, {"invalid_origin": 2, "invalid_timestamp": 1, "invalid_http_status": 2})

    def test_alert_uses_time_bounds_and_separate_groups(self):
        self.assertEqual(lab.evaluate(self.docs), [("checkout", 504, 3)])
        self.assertEqual(lab.evaluate(self.docs, threshold=4), [])
        self.assertEqual(lab.evaluate(self.docs, threshold=1),
                         [("catalog", 404, 1), ("checkout", 504, 3)])
        start_doc = next(doc for (_, _key), doc in self.docs.items()
                         if doc["event_time"].endswith("12:00:00Z"))
        end_doc = next(doc for (_, _key), doc in self.docs.items()
                       if doc["event_time"].endswith("12:05:00Z"))
        self.assertEqual(len(lab.evaluate({("lab-logs-checkout", "a"): start_doc}, threshold=1)), 1)
        self.assertEqual(lab.evaluate({("lab-logs-checkout", "b"): end_doc}, threshold=1), [])


class NetworkTests(unittest.TestCase):
    def test_regional_vector_config_uses_the_hosts_in_the_policy(self):
        topo = lab.load_topology()
        with (lab.ROOT / "vector" / "regional.toml").open("rb") as config:
            regional = tomllib.load(config)
        for suffix in ("a", "b"):
            source = regional["sources"]["kafka_" + suffix]
            expected = {f"{host}:9093" for host in topo["listeners"]["zone-" + suffix]}
            self.assertEqual(set(source["bootstrap_servers"].split(",")), expected)
            self.assertTrue(source["tls"]["verify_hostname"])
            self.assertTrue(source["sasl"]["enabled"])
        sink = regional["sinks"]["search"]
        self.assertEqual(sink["endpoints"], ["https://lab-es-01:9200"])
        self.assertTrue(sink["tls"]["verify_certificate"])

    def test_address_plan(self):
        topo = lab.load_topology()
        self.assertEqual(len(set(topo["hosts"].values())), len(topo["hosts"]))
        networks = {zone: ipaddress.ip_network(cidr) for zone, cidr in topo["zones"].items()}
        self.assertEqual(set(map(str, networks.values())),
                         {"192.168.100.0/24", "192.168.101.0/24", "192.168.102.0/24"})
        for host, raw in topo["hosts"].items():
            zone = "zone-a" if host.startswith("lab-a-") else "zone-b" if host.startswith("lab-b-") else "core"
            address = ipaddress.ip_address(raw)
            self.assertIn(address, networks[zone])
            self.assertNotIn(address, (networks[zone].network_address, networks[zone].broadcast_address))
        for zone, brokers in topo["listeners"].items():
            for broker in brokers:
                self.assertIn(ipaddress.ip_address(topo["hosts"][broker]), networks[zone])

    def test_each_advertised_broker_requires_a_cross_zone_rule(self):
        topo = lab.load_topology()
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(lab.policies(topo), 0)
        for host in sum(topo["listeners"].values(), []):
            with self.subTest(host=host), contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(lab.policies(topo, host), 1)
                self.assertIn(f"MISSING: lab-agg-01 -> {host}", output.getvalue())


if __name__ == "__main__":
    unittest.main()
