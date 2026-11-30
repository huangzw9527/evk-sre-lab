"""Measure Vector routing and Bulk delivery on localhost with deterministic synthetic input."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess
import tempfile

from lab import run_vector, vector_binary

TOPIC = "lab-events"
ZONES = ("zone-a", "zone-b")
ROUTES = ("checkout", "catalog")


def write_fixture(stream, count, message_bytes):
    payload = "x" * message_bytes
    for seq in range(count):
        origin = {"cluster": ZONES[seq % 2], "topic": TOPIC, "partition": seq // 2 % 8, "offset": seq // 16}
        record = {"origin": origin, "index_id": ROUTES[seq % 2], "log_type": "proxy", "http_status": 200,
                  "event_time": "2025-01-15T12:00:00Z", "message": payload}
        stream.write(json.dumps(record, separators=(",", ":")).encode() + b"\n")
    stream.flush()
    return stream.tell()


class Verifier:
    retry_once = False

    def __init__(self, count):
        self.seen = bytearray(count)
        self.writes = self.requests = self.duplicates = self.invalid = 0

    def bulk(self, body):
        lines = body.splitlines()
        if len(lines) % 2:
            raise ValueError("incomplete Bulk request")
        items = []
        self.requests += 1
        for i in range(0, len(lines), 2):
            action = json.loads(lines[i])["index"]
            doc = json.loads(lines[i + 1])
            origin = doc["origin"]
            zone, topic, part, offset = (origin[k] for k in ("cluster", "topic", "partition", "offset"))
            zone_id = ZONES.index(zone)
            seq = (offset * 8 + part) * 2 + zone_id
            key = hashlib.sha256(json.dumps([zone, topic, part, offset], separators=(",", ":")).encode()).hexdigest()
            if (topic != TOPIC or not 0 <= part < 8 or not 0 <= seq < len(self.seen)
                    or action["_id"] != key or action["_index"] != "lab-logs-" + ROUTES[zone_id]):
                self.invalid += 1
            elif self.seen[seq]:
                self.duplicates += 1
            else:
                self.seen[seq] = 1
            self.writes += 1
            items.append({"index": {"status": 201, "_index": action["_index"], "_id": action["_id"]}})
        return {"errors": False, "took": 0, "items": items}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--events", type=int, default=1000000)
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--message-bytes", type=int, default=256)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    if args.events < 1 or args.runs < 1 or args.message_bytes < 0:
        p.error("events and runs must be positive; message-bytes must be nonnegative")
    binary = vector_binary()
    report = {
        "scope": "local Vector: stdin -> VRL -> HTTP Bulk verifier",
        "utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "environment": {"os": platform.system(), "arch": platform.machine(), "logical_cpus": os.cpu_count(),
                        "python": platform.python_version(), "vector": subprocess.check_output(
                            [binary, "--version"], text=True).split()[1]},
        "events_per_run": args.events, "message_bytes": args.message_bytes, "runs": [],
    }
    with tempfile.TemporaryFile("w+b") as fixture:
        size = write_fixture(fixture, args.events, args.message_bytes)
        report["input_bytes_per_run"] = size
        for trial in range(1, args.runs + 1):
            fixture.seek(0)
            receiver = Verifier(args.events)
            elapsed = run_vector(receiver, binary, input_file=fixture, timeout=1800)
            missing = receiver.seen.count(0)
            if missing or receiver.invalid or receiver.duplicates or receiver.writes != args.events:
                raise RuntimeError(f"verification failed: writes={receiver.writes}, missing={missing}, "
                                   f"duplicates={receiver.duplicates}, invalid={receiver.invalid}")
            row = {"trial": trial, "elapsed_s": round(elapsed, 4), "accepted": receiver.writes,
                   "requests": receiver.requests, "missing": missing, "duplicates": receiver.duplicates,
                   "invalid": receiver.invalid, "events_s": round(args.events / elapsed, 1),
                   "input_mib_s": round(size / (1024 ** 2) / elapsed, 2)}
            print(json.dumps(row), flush=True)
            report["runs"].append(row)
    report["median_events_s"] = statistics.median(r["events_s"] for r in report["runs"])
    if args.output:
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
