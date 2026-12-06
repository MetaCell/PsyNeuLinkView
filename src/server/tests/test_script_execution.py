"""Which parts of a script the viewer runs when it opens it (ModelParser.execute_ast): the
statements that build the model, not the experiment that runs or plots it. And reading a run's
logs.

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

import numpy as np
import psyneulink as pnl

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import api.psnl_api as psnl_api  # noqa: E402


class ScriptExecutionTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)

    def open(self, script):
        path = os.path.join(self.folder, "model.py")
        with open(path, "w") as f:
            f.write(textwrap.dedent(script))
        api = psnl_api.APIHandler()
        with contextlib.redirect_stdout(io.StringIO()):
            api.loadScript(path)
        return api.modelParser.localvars

    def test_a_loop_over_a_layers_ports_runs(self):
        # As in Nieuwenhuis et al. (2005): each layer's starting output values.
        variables = self.open("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a', input_shapes=2)
            for output_port in a.output_ports:
                output_port.parameters.value.set(output_port.value * 0.0 + 0.5, override=True)
            comp = pnl.Composition(name='comp', nodes=[a])
            """)
        np.testing.assert_allclose(np.ravel(variables["a"].output_ports[0].parameters.value.get()), [0.5, 0.5])

    def test_the_experiment_loop_doesnt_run(self):
        variables = self.open("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            comp = pnl.Composition(name='comp', nodes=[a])
            for trial in range(3):
                comp.run(inputs={a: [[1.0]]})
            for stimulus in [[1.0], [2.0]]:
                comp.run(inputs={a: [stimulus]})
            """)
        self.assertEqual(len(variables["comp"].results), 0)

    def test_an_if_that_only_sets_values_runs(self):
        # As in Gilzenrat et al. (2002): the model's settings for one of two conditions.
        variables = self.open("""\
            import psyneulink as pnl
            high_C = True
            if high_C:
                C = 0.95
            else:
                C = 0.55
            a = pnl.TransferMechanism(name='a', noise=1 - C)
            comp = pnl.Composition(name='comp', nodes=[a])
            """)
        self.assertAlmostEqual(variables["C"], 0.95)
        self.assertAlmostEqual(float(variables["a"].defaults.noise), 0.05)

    def test_an_if_that_runs_or_reads_options_doesnt(self):
        variables = self.open("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            comp = pnl.Composition(name='comp', nodes=[a])
            PLOT = True
            if PLOT:
                comp.run(inputs={a: [[1.0]]})
            if args.verbose:          # command-line options the viewer doesn't have
                level = 2
            """)
        self.assertEqual(len(variables["comp"].results), 0)
        self.assertNotIn("level", variables)


class InlineLayersTest(unittest.TestCase):
    """Layers the script doesn't store in a variable: built inline in a pathway, or as an
    argument of another layer."""

    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)
        self.script = textwrap.dedent("""\
            import psyneulink as pnl
            a = pnl.TransferMechanism(name='a')
            comp = pnl.Composition(name='comp', pathways=[[a, pnl.TransferMechanism(name='inline b')]])
            """)
        self.path = os.path.join(self.folder, "model.py")
        with open(self.path, "w") as f:
            f.write(self.script)
        self.api = psnl_api.APIHandler()
        with contextlib.redirect_stdout(io.StringIO()):
            self.loaded = self.api.loadScript(self.path)

    def test_the_app_gets_their_summary(self):
        # The app types each layer from its summary, and left out the ones without one.
        summary = self.loaded["Summary"]["inline b"]
        summary = json.loads(summary) if isinstance(summary, str) else summary
        self.assertEqual(summary["inline_b"]["metadata"]["type"], "TransferMechanism")

    def test_a_value_changed_on_one_is_refused_saying_why(self):
        from model.scriptEditor import ScriptEditError
        with self.assertRaises(ScriptEditError) as raised:
            self.api.updateModel({"__edits": [{"node": "inline b", "param": "integration_rate", "value": "0.3"}]})
        self.assertIn("'inline b' isn't stored in a variable in your script", str(raised.exception))
        with open(self.path) as f:
            self.assertEqual(f.read(), self.script)


class RunLogsTest(unittest.TestCase):
    """Reading a layer's log after a run (ModelParser.parse_loggable_results), for the plots."""

    def test_entries_logged_outside_the_run_are_left_out(self):
        # A layer's RESULT log after one run of Nieuwenhuis et al. (2005), as PsyNeuLink writes it
        # (Log.csv, read with csv.reader). The script sets the layer's starting output value with
        # logging on, which PsyNeuLink logs under the context 'None'; that used to stop the run.
        rows = [["'Execution Context'", " 'Data'"],
                ["'Composition-0'", " 'Run'", " 'Trial'", " 'Pass'", " 'Time_step'", " 'RESULT'"],
                ["", " '0'", " '0'", " '0'", " '4'", " '0.22670703103228126 0.22670703103228126'"],
                ["'None'", " 'Index'", " 'RESULT'"],
                ["", " '0'", " '0.0 0.0'"]]
        parser = psnl_api.APIHandler().modelParser
        series = parser.parse_loggable_results(rows, "RESULT", "Composition-0")
        self.assertEqual([(e["x"], e["y"]) for e in series["info"]],
                         [("0", "0.22670703103228126 0.22670703103228126")])


if __name__ == "__main__":
    unittest.main()
