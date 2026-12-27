"""A composition whose loggable items can't be read must not hide the rest of the script.

PsyNeuLink 0.21.1 raises KeyError for the loggable_items of any composition with projections. The
viewer used to stop reading the script there, so whatever was defined after that composition was
missing from the diagram. The error is simulated, so this also tests it with other versions.

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import json
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "src", "server"))
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import psyneulink as pnl  # noqa: E402
import api.psnl_api as psnl_api  # noqa: E402

NESTED_MODEL = os.path.join(ROOT, "test_models", "working_tests", "nested-composition-test.py")


def loggable_items(composition):
    if composition.projections:
        raise KeyError("'a projection' is not in Component.")
    return {}


class UnreadableLoggablesTest(unittest.TestCase):
    def test_everything_after_the_composition_is_still_there(self):
        with mock.patch.object(pnl.Composition, "loggable_items", property(loggable_items)):
            model = psnl_api.APIHandler().loadScript(NESTED_MODEL)
        graphs = {g["name"]: g for g in map(json.loads, model["Composition"])}
        self.assertEqual(list(graphs), ["outer"])
        names = {o["name"] for o in graphs["outer"]["objects"]}
        self.assertLessEqual({"cluster_inner", "stim", "hidden_in", "hidden_out", "response"}, names)
        self.assertLessEqual({"inner", "outer", "stim", "response"}, set(model["Summary"]))
        self.assertEqual(model["Loggables"]["outer"], {})
        self.assertTrue(model["Loggables"]["stim"])   # the others keep theirs


if __name__ == "__main__":
    unittest.main()
