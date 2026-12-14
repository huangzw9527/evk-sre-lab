"""Replay synthetic Kafka envelopes through Vector and inspect its actual bulk requests."""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import ipaddress
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from time import perf_counter
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
FIXTURE = ROOT / "fixtures" / "events.ndjson"
WINDOW_END = datetime(2025, 1, 15, 12, 5, tzinfo=timezone.utc)


class Capture:
    """Implements the index action's replacement semantics for a single lab run."""

    def __init__(self, retry_once=False):
        self.documents = {}
        self.writes = 0
        self.retry_once = retry_once
        self.rejections = 0

    def bulk(self, body):
        lines = body.splitlines()
        if not lines or len(lines) % 2:
            raise ValueError("expected bulk action/document pairs")
        items = []
        for pos in range(0, len(lines), 2):
            action = json.loads(lines[pos])
            doc = json.loads(lines[pos + 1])
            index, key = action["index"]["_index"], action["index"]["_id"]
            if not isinstance(doc, dict) or not key or not index.startswith("lab-"):
                raise ValueError("invalid lab bulk record")
            address = (index, key)
            status = 200 if address in self.documents else 201
            self.documents[address] = doc
            self.writes += 1
            items.append({"index": {"_index": index, "_id": key, "status": status}})
        return {"errors": False, "took": 0, "items": items}


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, obj):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if urlsplit(self.path).path in ("/", "/_cluster/health"):
            try:
                self.reply(200, {"status": "green", "version": {"number": "8.0.0"}})
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                # Vector can cancel its health probe when a short replay exits.
                # Bulk responses must still surface any transport errors.
                return
        else:
            self.reply(404, {})

    def do_POST(self):
        if urlsplit(self.path).path != "/_bulk":
            self.reply(404, {})
            return
        try:
            size = int(self.headers["Content-Length"])
            body = self.rfile.read(size)
            capture = self.server.capture
            if capture.retry_once and capture.rejections == 0:
                capture.rejections += 1
                self.reply(429, {"error": "synthetic backpressure", "status": 429})
                return
            result = capture.bulk(body)
        except (KeyError, TypeError, ValueError) as exc:
            self.reply(400, {"error": str(exc)})
            return
        self.reply(200, result)


def vector_binary(binary=None):
    binary = binary or os.environ.get("VECTOR_BIN") or shutil.which("vector")
    if not binary:
        raise RuntimeError("Vector is required. Put vector on PATH or set VECTOR_BIN.")
    return binary


def check_config():
    binary = vector_binary()
    env = os.environ.copy()
    for prefix in ("A", "B", "ES"):
        for field in ("USER", "PASSWORD"):
            env[f"LAB_{prefix}_{field}"] = "offline-validation"
    for command in (["validate", "--no-environment"], ["test"]):
        subprocess.run([binary, *command, "vector/regional.toml"], cwd=ROOT,
                       env=env, check=True, timeout=35)


def replay(rows, binary=None, retry_once=False):
    capture = Capture(retry_once=retry_once)
    run_vector(capture, vector_binary(binary), input_bytes=rows)
    return capture


def run_vector(capture, binary, *, input_bytes=None, input_file=None, timeout=35):
    with tempfile.TemporaryDirectory() as state, HTTPServer(("localhost", 0), Receiver) as server:
        server.capture = capture
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        env = dict(os.environ, LAB_DATA_DIR=Path(state).as_posix(),
                   LAB_BULK_ENDPOINT=f"http://localhost:{server.server_port}",
                   NO_PROXY="localhost", no_proxy="localhost")
        try:
            start = perf_counter()
            result = subprocess.run(
                [binary, "--config", "vector/lab.toml"], cwd=ROOT, env=env,
                stdin=input_file, input=input_bytes, capture_output=True, timeout=timeout, check=False,
            )
            elapsed = perf_counter() - start
        finally:
            server.shutdown()
            worker.join()
        if result.returncode or capture.writes == 0:
            raise RuntimeError("Vector failed to deliver the bulk requests.\n"
                               + result.stderr.decode(errors="replace")[-3000:])
    return elapsed


def evaluate(documents, end=WINDOW_END, minutes=5, threshold=3):
    counts = Counter()
    for (index, _), doc in documents.items():
        if not index.startswith("lab-logs-") or doc.get("log_type") != "proxy":
            continue
        status = doc.get("http_status")
        timestamp = datetime.fromisoformat(doc["@timestamp"].replace("Z", "+00:00"))
        if end - timedelta(minutes=minutes) <= timestamp < end and status in (404, 504):
            counts[(doc["index_id"], status)] += 1
    return [(route, status, count) for (route, status), count in sorted(counts.items())
            if count >= threshold]


def load_topology():
    return json.loads((ROOT / "network" / "topology.json").read_text(encoding="utf-8"))


def policies(topology, missing=None):
    hosts = topology["hosts"]
    networks = {zone: ipaddress.ip_network(cidr) for zone, cidr in topology["zones"].items()}

    def zone(host):
        return next(name for name, network in networks.items() if ipaddress.ip_address(hosts[host]) in network)

    allowed = set()
    for flow in topology["flows"]:
        origin = flow["from"]
        for target in flow["to"]:
            # The drill removes one cross-zone rule only.
            if origin == "lab-agg-01" and target == missing and flow["tcp"] == 9093:
                continue
            allowed.add((origin, target, flow["tcp"]))
            print(f"{origin:16} -> {target:16} {hosts[target]:15} TCP/{flow['tcp']}  "
                  f"{zone(origin)} -> {zone(target)}")
    gaps = []
    for brokers in topology["listeners"].values():
        for host in brokers:
            if ("lab-agg-01", host, 9093) not in allowed:
                gaps.append(host)
    for host in gaps:
        print(f"MISSING: lab-agg-01 -> {host} ({hosts[host]}) TCP/9093")
    print(f"central consumer: {len(gaps)} missing broker rule(s)")
    return int(bool(gaps))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check-config", help="validate the regional reference and run its VRL tests offline")
    demo = commands.add_parser("demo", help="run Vector and verify the fixed fixture")
    demo.add_argument("--vector", help="path to the Vector executable")
    demo.add_argument("--retry-once", action="store_true", help="reject the first bulk request with HTTP 429")
    policy = commands.add_parser("policy", help="inspect the planned client-side flows")
    topo = load_topology()
    policy.add_argument("--simulate-missing", choices=sum(topo["listeners"].values(), []))
    args = parser.parse_args()
    if args.command == "check-config":
        check_config()
        return 0
    if args.command == "policy":
        return policies(topo, args.simulate_missing)
    captured = replay(FIXTURE.read_bytes(), args.vector, retry_once=args.retry_once)
    indices = Counter(index for index, _ in captured.documents)
    print(f"bulk actions={captured.writes}  unique documents={len(captured.documents)}")
    for index, count in sorted(indices.items()):
        print(f"  {index}: {count}")
    if args.retry_once:
        print(f"HTTP 429 injected={captured.rejections}  accepted actions after retry={captured.writes}")
    alerts = evaluate(captured.documents)
    for route, status, count in alerts:
        print(f"ALERT route={route} status={status} count={count} window=5m threshold=3")
    expected = {"lab-logs-catalog": 1, "lab-logs-checkout": 7, "lab-quarantine": 1}
    if (captured.writes != 10 or indices != expected or alerts != [("checkout", 504, 3)]
            or captured.rejections != int(args.retry_once)):
        raise RuntimeError("fixture acceptance criteria failed")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
