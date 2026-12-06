"""Opening models whose compositions have no links, or nothing in them. Graphviz leaves "edges"
(and, for an empty composition, "objects") out of such a composition's layout, which used to
break opening them (model/parser.py, adjust_roots_positions; the app's Interpreter.ts).

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import json
import os
import shutil
import sys
import tempfile
import textwrap
import unittest

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import api.psnl_api as psnl_api  # noqa: E402


class ModelsThatOpenTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)

    def open(self, script):
        path = os.path.join(self.folder, "model.py")
        with open(path, "w") as f:
            f.write(textwrap.dedent(script))
        result = psnl_api.APIHandler().loadScript(path)
        return {g["name"]: g for g in map(json.loads, result["Composition"])}

    def names(self, graph):
        return sorted(o["name"] for o in graph.get("objects", []))

    def test_one_layer(self):
        graphs = self.open("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            comp = pnl.Composition(name='comp')
            comp.add_node(a)
            """)
        self.assertIn("a", self.names(graphs["comp"]))

    def test_layers_not_linked(self):
        graphs = self.open("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            b = pnl.TransferMechanism(name='b')
            comp = pnl.Composition(name='comp', nodes=[a, b])
            """)
        self.assertTrue({"a", "b"} <= set(self.names(graphs["comp"])))

    def test_an_empty_composition(self):
        graphs = self.open("""\
            import psyneulink as pnl
            comp = pnl.Composition(name='comp')
            """)
        self.assertIn("comp", graphs)
        self.assertEqual(self.names(graphs["comp"]), [])


if __name__ == "__main__":
    unittest.main()
