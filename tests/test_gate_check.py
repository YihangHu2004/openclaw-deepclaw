import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


SPEC = importlib.util.spec_from_file_location("gate_check", Path("scripts/gate_check.py"))
gate_check = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(gate_check)


class GateCheckTests(unittest.TestCase):
    def test_review_gate_accepts_complete_review_without_crashing(self):
        from unittest.mock import patch
        text = '## 综述草稿\n' + '研究' * 200 + '\n[EV-001] [EV-002] [EV-003]\n## Research Gap\n1. a\n2. b\n3. c'
        with patch.object(gate_check, 'read_text', return_value=text):
            passed, _, _ = gate_check.gate_4(Path('/fixture'), False)
        self.assertTrue(passed)

    def test_all_gates_fail_on_empty_project(self):
        project = self.project()
        for stage, gate in gate_check.GATE_FUNCS.items():
            with self.subTest(stage=stage):
                passed, _, _ = gate(project, False)
                self.assertFalse(passed)

    def project(self, state=None):
        tmp = tempfile.TemporaryDirectory()
        path = Path(tmp.name)
        (path / "pipeline_state.json").write_text(
            json.dumps(state or {"current_stage": 1, "stage_status": {}}), encoding="utf-8"
        )
        self.addCleanup(tmp.cleanup)
        return path

    def test_search_gate_requires_opposing_literature(self):
        project = self.project()
        (project / "search_cache.json").write_text(json.dumps({
            "queries": {"main": {"hits": 5, "query": "retrieval augmented generation"}}
        }), encoding="utf-8")
        passed, _, blockers = gate_check.gate_1_2(project, False)
        self.assertFalse(passed)
        self.assertTrue(blockers)

    def test_reading_gate_requires_full_text_ratio(self):
        project = self.project()
        (project / "evidence.json").write_text(json.dumps({"items": [
            {"source_type": "abstract_only"} for _ in range(10)
        ]}), encoding="utf-8")
        (project / "project.md").write_text("\n".join(["| a | b | c | d |" for _ in range(5)]), encoding="utf-8")
        passed, _, _ = gate_check.gate_3(project, False)
        self.assertFalse(passed)

    def test_audit_gate_rejects_empty_evidence(self):
        project = self.project()
        (project / "evidence.json").write_text('{"items": []}', encoding="utf-8")
        (project / "report.md").write_text("## 引用忠实度审计", encoding="utf-8")
        passed, _, blockers = gate_check.gate_7(project, False)
        self.assertFalse(passed)
        self.assertIn("无 EV 记录", " ".join(blockers))

    def test_persist_never_skips_stages(self):
        project = self.project({"current_stage": 2, "stage_status": {}})
        gate_check.persist(project, "4", {"passed": True, "conditions": [], "blockers": [], "timestamp": "now"})
        state = json.loads((project / "pipeline_state.json").read_text(encoding="utf-8"))
        self.assertEqual(state["current_stage"], 2)


if __name__ == "__main__":
    unittest.main()
