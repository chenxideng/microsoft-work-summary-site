"""Focused readiness tests, without mocking Spark/archive/metric operations."""

import ast
import hashlib
import json
from pathlib import Path
import time
import unittest


APP = Path(__file__).resolve().parent.parent
SOURCE = APP / "fabric" / "consumption-analysis.py"
TREE = ast.parse(SOURCE.read_text(encoding="utf-8"))
FUNCTION = next(node for node in TREE.body if isinstance(node, ast.FunctionDef)
                and node.name == "wait_for_source_delta_tables")
NAMESPACE = {"json": json, "time": time}
exec(compile(ast.Module(body=[FUNCTION], type_ignores=[]), str(SOURCE), "exec"), NAMESPACE)
WAIT = NAMESPACE["wait_for_source_delta_tables"]


class ReadinessTests(unittest.TestCase):
    def setUp(self):
        self.elapsed = 0
        self.progress = []
        self.writes = []
        self.paths = {
            "alert_rules": "/source/alert_rules",
            "alert_events": "/source/alert_events",
            "alert_evaluations": "/source/alert_evaluations",
        }

    def sleep(self, seconds):
        self.elapsed += seconds

    def preflight_then_history(self, probe, timeout=600):
        WAIT(self.paths, probe, timeout_seconds=timeout, retry_seconds=5,
             clock=lambda: self.elapsed, sleep=self.sleep,
             report=lambda value: self.progress.append(json.loads(value)))
        self.writes.append("history-start")

    def test_delayed_replica_becomes_ready_before_history(self):
        self.preflight_then_history(
            lambda path: not path.endswith("alert_evaluations") or self.elapsed >= 38
        )
        self.assertEqual(self.elapsed, 40)
        self.assertEqual(self.writes, ["history-start"])
        self.assertEqual(self.progress[0]["missing_tables"], ["alert_evaluations"])
        self.assertEqual(self.progress[-1]["source_delta_readiness"], "ready")

    def test_timeout_is_actionable_and_starts_no_history_writes(self):
        with self.assertRaisesRegex(RuntimeError, "missing Delta tables: alert_evaluations"):
            self.preflight_then_history(lambda path: not path.endswith("alert_evaluations"), timeout=12)
        self.assertEqual(self.elapsed, 12)
        self.assertEqual(self.writes, [])
        self.assertTrue(all(item["source_delta_readiness"] == "waiting" for item in self.progress))

    def test_authorization_and_unexpected_errors_propagate_without_history(self):
        for error in [PermissionError("denied"), ValueError("unexpected Delta failure")]:
            def probe(_):
                raise error
            with self.assertRaises(type(error)):
                self.preflight_then_history(probe)
            self.assertEqual(self.writes, [])

    def test_preflight_is_before_the_original_loop_and_archive_math_ownership_ast_is_unchanged(self):
        preflight = next(i for i, node in enumerate(TREE.body)
                         if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)
                         and isinstance(node.value.func, ast.Name)
                         and node.value.func.id == "wait_for_source_delta_tables")
        first_loop = next(i for i, node in enumerate(TREE.body) if isinstance(node, ast.For))
        self.assertLess(preflight, first_loop)
        fixture = APP / "test" / "fixtures" / "consumption-analysis.live-v1.5.2.py"
        original_text = fixture.read_text(encoding="utf-8")
        # Original live file used CRLF; keep the fixture portable while proving
        # its text is the exact authoritative baseline, not a rewritten model.
        original_bytes = original_text.replace("\r\n", "\n").replace("\n", "\r\n").encode()
        self.assertEqual(hashlib.sha256(original_bytes).hexdigest(),
                         "ab293b3c1b6c93b3b70dd590610f1b9d4e4ddf2ddfe1d216ec41373bbdcef2fd")
        original = ast.parse(original_text)
        filtered = [
            node for i, node in enumerate(TREE.body)
            if node is not FUNCTION and i != preflight
            and not (isinstance(node, ast.Import) and any(alias.name == "time" for alias in node.names))
        ]
        self.assertEqual(ast.dump(ast.Module(body=filtered, type_ignores=[]), include_attributes=False),
                         ast.dump(original, include_attributes=False))


if __name__ == "__main__":
    unittest.main(verbosity=2)
