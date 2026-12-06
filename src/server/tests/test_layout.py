"""Where the viewer places a model's top-level compositions (ModelParser.adjust_roots_positions):
side by side, without covering each other.

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import contextlib
import io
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


class LayoutTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)

    def boxes(self, script, compositions):
        path = os.path.join(self.folder, "model.py")
        with open(path, "w") as f:
            f.write(textwrap.dedent(script))
        with contextlib.redirect_stdout(io.StringIO()):
            result = psnl_api.APIHandler().loadScript(path)
        graphs = [json.loads(g) for g in result["Composition"]]
        if len(graphs) < compositions:
            # PsyNeuLink 0.21.1: Component.loggable_items raises a KeyError, which stops the
            # backend before it registers the second composition (to fix with the 0.21.1 bump).
            self.skipTest("only the first composition is loaded (PsyNeuLink 0.21.1's loggable_items KeyError)")
        return {g["name"]: [float(v) for v in g["bb"].split(",")] for g in graphs}

    def test_a_wide_composition_doesnt_cover_the_next(self):
        # Layers that aren't linked are laid out side by side: "wide" is about 2,500 wide, and
        # with a fixed 700 between compositions "small" was drawn on top of it.
        boxes = self.boxes("""\
            import psyneulink as pnl
            layers = [pnl.TransferMechanism(name=f'l{i}') for i in range(4)]
            l0, l1, l2, l3 = layers
            wide = pnl.Composition(name='wide', nodes=[l0, l1, l2, l3])
            a = pnl.TransferMechanism(name='a')
            b = pnl.TransferMechanism(name='b')
            small = pnl.Composition(name='small', pathways=[[a, b]])
            """, 2)
        wide, small = boxes["wide"], boxes["small"]
        self.assertGreater(wide[2] - wide[0], 700)
        self.assertGreaterEqual(small[0], wide[2] + 100)

    def test_narrow_compositions_keep_their_places(self):
        boxes = self.boxes("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            b = pnl.TransferMechanism(name='b')
            first = pnl.Composition(name='first', pathways=[[a, b]])
            c = pnl.TransferMechanism(name='c')
            d = pnl.TransferMechanism(name='d')
            second = pnl.Composition(name='second', pathways=[[c, d]])
            """, 2)
        self.assertEqual(boxes["second"][0] - boxes["first"][0], 700)


if __name__ == "__main__":
    unittest.main()
