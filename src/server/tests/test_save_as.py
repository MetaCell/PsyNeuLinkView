"""Tests for Save As (APIHandler.saveModel): it writes the chosen file, never the open one.

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import os
import shutil
import sys
import tempfile
import unittest

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import api.psnl_api as psnl_api  # noqa: E402

MODELS = os.path.join(SERVER, "..", "..", "test_models")
STROOP = os.path.join(MODELS, "published", "Cohen_Huston1994_Stroop.py")
SIMPLE = os.path.join(MODELS, "working_tests", "pnlv-plotting-test.py")


class SaveAsTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)

    def open(self, model):
        path = os.path.join(self.folder, os.path.basename(model))
        shutil.copyfile(model, path)
        with open(path) as f:
            source = f.read()
        api = psnl_api.APIHandler()
        api.loadScript(path)
        return api, path, source

    def read(self, path):
        with open(path) as f:
            return f.read()

    def test_copies_the_script_as_written(self):
        api, path, source = self.open(STROOP)
        copy = os.path.join(self.folder, "copy.py")
        api.saveModel(copy, {"__edits": []})
        self.assertEqual(self.read(copy), source)
        self.assertEqual(self.read(path), source)          # the open file isn't touched
        self.assertEqual(api.filepath, copy)                # and the app now works on the copy

    def test_writes_parameter_changes_into_the_copy_only(self):
        api, path, source = self.open(STROOP)
        copy = os.path.join(self.folder, "copy.py")
        api.saveModel(copy, {"__edits": [{"node": "RESPONSE", "param": "integration_rate", "value": "0.2"}]})
        changed = [(a, b) for a, b in zip(source.splitlines(), self.read(copy).splitlines()) if a != b]
        self.assertEqual(changed, [("    integration_rate=rate,", "    integration_rate=0.2,")])
        self.assertEqual(self.read(path), source)

    def test_structural_changes_give_a_generated_copy_and_leave_the_original(self):
        # No "__edits" (the app sends null for structural changes): the copy is generated.
        api, path, source = self.open(SIMPLE)
        copy = os.path.join(self.folder, "copy.py")
        model = {"Composition": [{"id": "comp", "name": "comp", "graphPath": ["comp"],
                                  "class_inputs": {"pnlClass": "Composition"}}],
                 "Projection": [],
                 "ProcessingMechanism": [{"id": "only", "name": "only", "graphPath": ["comp", "only"],
                                          "class_inputs": {"pnlClass": "ProcessingMechanism"}}],
                 "__edits": None}
        api.saveModel(copy, model)
        self.assertIn("only = pnl.ProcessingMechanism(", self.read(copy))
        self.assertEqual(self.read(path), source)
        self.assertEqual(api.filepath, copy)


if __name__ == "__main__":
    unittest.main()
