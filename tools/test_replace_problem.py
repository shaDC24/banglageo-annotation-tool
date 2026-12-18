"""Offline regression tests. Run from annotation_site with python tools/test_replace_problem.py."""
import copy
import csv
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import replace_problem as rp


class ReplacementTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.raw = self.root / "raw"
        self.raw.mkdir()
        for d in ("DATASET/diagrams", rp.IMAGES):
            (self.root / d).mkdir(parents=True)
        questions = []
        responses = []
        self.png = b"\x89PNG\r\n\x1a\nfixture"
        self.main = dict(ID="21", Problem_Text_BN="প্রশ্ন ২১", Answer="42", Options="", Class="ssc",
                         Diagram_Image="diagrams/new.png", Type="plane geometry")
        self.write_csv(self.root / "DATASET/final_merged_full_dataset.csv", [self.main])
        (self.root / "DATASET/diagrams/new.png").write_bytes(self.png)
        for i in range(20):
            questions.append(dict(uid=str(i), problem=f"Q{i}", diagram="old.png", sort_order=i+1,
                                  class_level="ssc", topic="geometry", options="", gold_answer="1"))
            for m in range(12):
                for lang, prompt in rp.PROMPTS.items():
                    responses.append(dict(uid=str(i), model=f"model{m}", lang=lang, prompt_type=prompt,
                                          response_id=f"{i}::{lang}::model{m}", output="old",
                                          predicted_answer="1", text_hash=rp.digest("old")))
        (self.root / rp.IMAGES / "old.png").write_bytes(self.png)
        self.before = dict(problems=questions, responses=responses)
        self.write_bundle(self.before)
        for m in range(12):
            self.write_csv(self.raw / f"model{m}_visual_problem_raw.csv", [
                dict(source_id="999", problem=self.main["Problem_Text_BN"], prompt_type=prompt,
                     options="", diagram_image_path="diagrams/new.png", gold_answer="42",
                     model_raw_output="new\nanswer", predicted_answer="42", extraction_status="ok")
                for prompt in rp.PROMPTS.values()])
        self.last = self.raw / "model11_visual_problem_raw.csv"

    def write_bundle(self, site):
        (self.root / rp.JSON).write_bytes(rp.encode(site))
        (self.root / rp.LIST).write_text("\n".join(rp.selection(site))+"\n", encoding="utf8")

    def write_csv(self, path, data):
        with path.open("w", encoding="utf-8-sig", newline="") as fh:
            w = csv.DictWriter(fh, data[0].keys())
            w.writeheader()
            w.writerows(data)

    def prepare(self):
        return rp.prepare(self.root, self.root, "7", "21", [self.raw])

    def test_preview_no_writes(self):
        before, after, _ = self.prepare()
        self.assertEqual(before, rp.load(self.root / rp.JSON))
        self.assertEqual(after["problems"][7]["uid"], "21")
        self.assertEqual(len(rp.manifest(after)), 480)
        self.assertEqual(len(rp.manifest(before).keys() & rp.manifest(after).keys()), 456)

    def test_invalid_inputs(self):
        rows = list(rp.rows(self.last))
        for k, v, reason in [("gold_answer","99","Gold answer"), ("diagram_image_path","other.png","Incomplete"),
                             ("model_raw_output","[ERROR] test","failed generation")]:
            self.write_csv(self.last, [dict(rows[0], **{k:v}),rows[1]])
            with self.assertRaisesRegex(ValueError, reason):
                self.prepare()
        self.write_csv(self.last, rows+[dict(rows[0], model_raw_output="different")])
        with self.assertRaisesRegex(ValueError,"Conflicting"):
            self.prepare()
        self.last.unlink()
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            self.prepare()
        self.assertEqual(self.before, rp.load(self.root / rp.JSON))

    def test_partial_and_drift(self):
        before, after, _ = self.prepare()
        partial = copy.deepcopy(after)
        partial["responses"] = [r for r in partial["responses"] if not (r["uid"]=="21" and r["model"]=="model11")]
        self.write_bundle(partial)
        (self.root / rp.IMAGES / "new.png").write_bytes(self.png)
        staged, completed, _ = self.prepare()
        rp.check_start(before, staged, completed, "7","21")
        rp.check_start(partial, staged, completed, "7","21")
        self.assertEqual(rp.manifest(completed), rp.manifest(after))
        before["responses"][0]["output"]="other edit"
        with self.assertRaisesRegex(ValueError, "drift"):
            rp.check_start(before, staged, completed, "7","21")

    def test_apply_and_recovery(self):
        before, after, img = self.prepare()
        with patch.object(Path, "home", return_value=self.root), patch.object(rp, "ensure_image"), \
             patch.object(rp.supa, "_env", return_value=("mock", "")), \
             patch.object(rp.supa, "select_all", return_value=[{"mock":"saved"}]), \
             patch.object(rp.supa, "rpc", side_effect=["ready","replaced"]), \
             patch.object(rp, "read_remote", side_effect=[before,after,after]):
            rp.apply(self.root,before,after,img,"7","21")
            self.assertEqual(rp.load(self.root/rp.JSON),after)
            folder = next((self.root/".banglageo/replacements").iterdir())
            self.assertEqual(rp.load(folder/"before.json"),before)
            self.assertEqual(rp.load(folder/"annotation_history.json"),[{"mock":"saved"}])
            self.write_bundle(before)
            rp.install(self.root,before,after,folder,"7","21")
            self.assertEqual(rp.load(self.root/rp.JSON),after)

    def test_failed_rpc_keeps_original(self):
        before, after, img = self.prepare()
        with patch.object(rp, "read_remote", return_value=before), \
             patch.object(rp, "ensure_image"), patch.object(rp, "backup", return_value=self.root), \
             patch.object(rp.supa, "rpc", side_effect=["ready", ValueError("remote rejected")]):
            (self.root/"new.png").write_bytes(self.png)
            with self.assertRaisesRegex(ValueError,"remote rejected"):
                rp.apply(self.root,before,after,img,"7","21")
            self.assertEqual(rp.load(self.root/rp.JSON),before)


if __name__ == "__main__":
    unittest.main()
