#!/usr/bin/env python3
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from local_store import LocalStore, StoreConflict


class LocalStoreTests(unittest.TestCase):
    def test_put_get_and_version(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            first = store.put("creators", "creator-a", {"name": "A"})
            self.assertEqual(first["store_version"], 1)
            self.assertEqual(store.get("creators", "creator-a"), {"name": "A"})
            second = store.put("creators", "creator-a", {"name": "B"}, expected_version=1)
            self.assertEqual(second["store_version"], 2)
            self.assertEqual(second["created_at"], first["created_at"])

    def test_conflict_blocks_stale_write(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            store.put("references", "ref-1", {"x": 1})
            with self.assertRaises(StoreConflict):
                store.put("references", "ref-1", {"x": 2}, expected_version=0)

    def test_list_returns_metadata_not_documents(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            store.put("specs", "b", {"secret": "payload-b"})
            store.put("specs", "a", {"secret": "payload-a"})
            rows = store.list("specs")
            self.assertEqual([row["id"] for row in rows], ["a", "b"])
            self.assertNotIn("document", rows[0])

    def test_delete_can_be_version_guarded(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            store.put("jobs", "job-1", {"status": "planned"})
            with self.assertRaises(StoreConflict):
                store.delete("jobs", "job-1", expected_version=2)
            self.assertTrue(store.delete("jobs", "job-1", expected_version=1))
            self.assertIsNone(store.get("jobs", "job-1"))

    def test_rejects_path_like_ids(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            with self.assertRaises(ValueError):
                store.put("artifacts", "../escape", {"x": 1})

    def test_concurrent_writers_with_same_expected_version_only_one_wins(self) -> None:
        import threading
        with tempfile.TemporaryDirectory() as temp:
            store = LocalStore(temp)
            store.put("jobs", "j", {"v": 0})
            barrier = threading.Barrier(8)
            results: list[str] = []

            def writer(n: int) -> None:
                barrier.wait()
                try:
                    LocalStore(temp).put("jobs", "j", {"v": n}, expected_version=1)
                    results.append("ok")
                except StoreConflict:
                    results.append("conflict")

            threads = [threading.Thread(target=writer, args=(n,)) for n in range(1, 9)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
            self.assertEqual(results.count("ok"), 1)
            self.assertEqual(results.count("conflict"), 7)
            self.assertEqual(store.get_envelope("jobs", "j")["store_version"], 2)

    def test_concurrent_delete_and_put_with_same_version_conflict(self) -> None:
        import threading
        for _ in range(20):
            with tempfile.TemporaryDirectory() as temp:
                store = LocalStore(temp)
                store.put("jobs", "j", {"v": 0})
                barrier = threading.Barrier(2)
                outcomes: dict[str, str] = {}

                def put() -> None:
                    barrier.wait()
                    try:
                        LocalStore(temp).put("jobs", "j", {"v": 1}, expected_version=1)
                        outcomes["put"] = "ok"
                    except StoreConflict:
                        outcomes["put"] = "conflict"

                def delete() -> None:
                    barrier.wait()
                    try:
                        LocalStore(temp).delete("jobs", "j", expected_version=1)
                        outcomes["delete"] = "ok"
                    except StoreConflict:
                        outcomes["delete"] = "conflict"

                ts = [threading.Thread(target=put), threading.Thread(target=delete)]
                for t in ts:
                    t.start()
                for t in ts:
                    t.join()
                self.assertEqual(sorted(outcomes.values()), ["conflict", "ok"], outcomes)


if __name__ == "__main__":
    unittest.main()
