import hashlib
import io
import json
import unittest

import benchmark


def bulk_item(record, key=None):
    origin = record["origin"]
    coords = [origin[k] for k in ("cluster", "topic", "partition", "offset")]
    key = key or hashlib.sha256(json.dumps(coords, separators=(",", ":")).encode()).hexdigest()
    meta = {"index": {"_id": key, "_index": "lab-logs-" + record["index_id"]}}
    return (json.dumps(meta) + "\n" + json.dumps(record) + "\n").encode()


class VerificationTests(unittest.TestCase):
    def test_fixture_and_all_positions(self):
        stream = io.BytesIO()
        size = benchmark.write_fixture(stream, 35, 12)
        self.assertEqual(size, len(stream.getvalue()))
        capture = benchmark.Verifier(35)
        records = list(map(json.loads, stream.getvalue().splitlines()))
        self.assertEqual({len(r["message"]) for r in records}, {12})
        response = capture.bulk(b"".join(map(bulk_item, records)))
        self.assertFalse(response["errors"])
        self.assertEqual((capture.writes, capture.seen.count(0), capture.invalid), (35, 0, 0))

    def test_duplicates_do_not_hide_missing_positions(self):
        stream = io.BytesIO()
        benchmark.write_fixture(stream, 2, 1)
        first = json.loads(stream.getvalue().splitlines()[0])
        capture = benchmark.Verifier(2)
        capture.bulk(bulk_item(first) * 2)
        self.assertEqual((capture.writes, capture.duplicates, capture.seen.count(0)), (2, 1, 1))

    def test_wrong_document_id_and_wrong_index_are_rejected(self):
        stream = io.BytesIO()
        benchmark.write_fixture(stream, 1, 1)
        record = json.loads(stream.getvalue())
        capture = benchmark.Verifier(1)
        capture.bulk(bulk_item(record, key="incorrect"))
        record["index_id"] = "unexpected"
        capture.bulk(bulk_item(record))
        self.assertEqual((capture.invalid, capture.seen.count(0)), (2, 1))
