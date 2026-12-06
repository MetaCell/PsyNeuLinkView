"""Tests for rewriting a loaded model's script (ModelParser.rewrite, model/scriptRewrite.py): for
changes that can't be written in line by line, the change is made to the live model and
PsyNeuLink writes the script, which must build the same model (weights, sizes, names, results).

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import json
import os
import runpy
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
from model.scriptEditor import CANT_REWRITE, ScriptEditError  # noqa: E402
from model.scriptParameters import link_weights  # noqa: E402

MODELS = os.path.join(SERVER, "..", "..", "test_models")
STROOP = os.path.join(MODELS, "published", "Cohen_Huston1994_Stroop.py")
LEARNING = os.path.join(MODELS, "working_tests", "ex_pnl_model_learning.py")
COMPOSITION = "Bidirectional Stroop Model"
TRIAL = {"COLORS_INPUT": [1, 0, 0], "WORDS_INPUT": [0, 1, 0]}


def plain(path):
    """The script's variables, run the way plain Python would."""
    pnl.clear_registry() if hasattr(pnl, "clear_registry") else None
    return runpy.run_path(path)


def composition(namespace, name=COMPOSITION):
    return next(v for v in namespace.values() if isinstance(v, pnl.Composition) and v.name == name)


def run(comp, trial=TRIAL, trials=3):
    nodes = {n.name: n for n in comp.nodes}
    comp.run(inputs={nodes[k]: [v] * trials for k, v in trial.items()})
    return np.concatenate([np.concatenate([np.ravel(v) for v in r]) for r in comp.results])


def weights(comp):
    return sorted((w["sender"], w["receiver"], repr(w["matrix"])) for w in link_weights([comp]))


def refused(error):
    """The parts of a refused rewrite's message (CANT_REWRITE, then JSON), which the app shows as
    a short explanation: {"reason", "instead"}."""
    message = str(error)
    assert message.startswith(CANT_REWRITE), message
    return json.loads(message[len(CANT_REWRITE):])


class RewriteTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)

    def open(self, model):
        path = os.path.join(self.folder, os.path.basename(model))
        shutil.copyfile(model, path)
        api = psnl_api.APIHandler()
        api.loadScript(path)
        with open(path) as f:
            return api, path, f.read()

    def read(self, path):
        with open(path) as f:
            return f.read()

    def test_a_layer_moved_out_of_the_stroop_composition(self):
        # What the app sends after TASK_INPUT is dragged out of the composition's box.
        api, path, _ = self.open(STROOP)
        api.updateModel({"__edits": [{"move": "node", "node": {"name": "TASK_INPUT"}, "from": COMPOSITION, "to": None}]})

        # Expected: the original model with TASK_INPUT taken out, in plain PsyNeuLink.
        original = plain(STROOP)
        expected = composition(original)
        expected.remove_node(original["task_input_layer"])
        expected_weights, expected_results = weights(expected), run(expected)

        rewritten = plain(path)
        comp = composition(rewritten)
        self.assertEqual(sorted(n.name for n in comp.nodes),
                         ["COLORS HIDDEN", "COLORS_INPUT", "RESPONSE", "TASK", "WORDS HIDDEN", "WORDS_INPUT"])
        # TASK_INPUT is still there, on its own, with its size.
        task_input = next(v for v in rewritten.values() if getattr(v, "name", None) == "TASK_INPUT")
        self.assertEqual(np.shape(task_input.defaults.variable), (1, 2))
        self.assertEqual(weights(comp), expected_weights)
        np.testing.assert_allclose(run(comp), expected_results, rtol=1e-9)

        # And the rewritten script can be rewritten again (here: a link removed).
        api.updateModel({"__edits": [{"remove": "link", "link": {"source": "TASK", "target": "COLORS HIDDEN"}}]})
        again = composition(plain(path))
        self.assertNotIn(("TASK", "COLORS HIDDEN"), [(w[0], w[1]) for w in weights(again)])
        self.assertEqual(len(weights(again)), len(expected_weights) - 1)

    def test_a_changed_value_with_a_move(self):
        api, path, _ = self.open(STROOP)
        api.updateModel({"__edits": [
            {"node": "RESPONSE", "param": "hetero", "value": "-3.0"},
            {"move": "node", "node": {"name": "TASK_INPUT"}, "from": COMPOSITION, "to": None}]})
        response = next(n for n in composition(plain(path)).nodes if n.name == "RESPONSE")
        self.assertAlmostEqual(float(np.ravel(response.defaults.hetero)[0]), -3.0)

    def test_a_model_psyneulink_cant_write_back_is_refused_and_the_file_left_alone(self):
        # PsyNeuLink's exporter leaves out learning (comparators, learning mechanisms).
        api, path, source = self.open(LEARNING)
        with self.assertRaises(ScriptEditError) as raised:
            api.updateModel({"__edits": [{"remove": "link", "link": {"source": "A", "target": "B"}}]})
        refusal = refused(raised.exception)
        self.assertIn("would lose", refusal["reason"])
        # What the user could add to the script instead: the link was made by a pathway.
        self.assertEqual(refusal["instead"], ["comp.remove_projection(next(p for p in comp.projections "
                                              "if p.sender.owner is A and p.receiver.owner is B))"])
        self.assertEqual(self.read(path), source)

    def test_a_model_whose_exported_script_doesnt_build_is_refused_and_the_file_left_alone(self):
        # PsyNeuLink's exporter writes a Stability output port (as in Botvinick et al. 2001, from
        # its model library) that doesn't build, even with nothing changed. The rewrite must say
        # so, not fail with PsyNeuLink's own error, and leave the file alone.
        script = textwrap.dedent("""\
            import numpy as np
            import psyneulink as pnl

            a = pnl.TransferMechanism(name='a', input_shapes=2)
            b = pnl.RecurrentTransferMechanism(
                name='b', input_shapes=2,
                output_ports=[pnl.RESULT,
                              {pnl.NAME: 'ENERGY',
                               pnl.VARIABLE: (pnl.OWNER_VALUE, 0),
                               pnl.FUNCTION: pnl.Stability(default_variable=np.array([0.0, 0.0]), metric=pnl.ENERGY,
                                                           matrix=np.array([[0.0, -4.0], [-4.0, 0.0]]))}])
            c = pnl.TransferMechanism(name='c', input_shapes=2)
            comp = pnl.Composition(name='comp', pathways=[[a, b], [c, b]])
            """)
        path = os.path.join(self.folder, "energy.py")
        with open(path, "w") as f:
            f.write(script)
        api = psnl_api.APIHandler()
        api.loadScript(path)
        with self.assertRaises(ScriptEditError) as raised:
            api.updateModel({"__edits": [{"move": "node", "node": {"name": "c"}, "from": "comp", "to": None}]})
        refusal = refused(raised.exception)
        self.assertIn("The script PsyNeuLink writes for this model doesn't build", refusal["reason"])
        self.assertEqual(refusal["instead"], ["comp.remove_node(c)"])
        self.assertEqual(self.read(path), script)
        # The model is still the one in the file: c is in the composition.
        self.assertIn("c", [n.name for n in composition(api.modelParser.localvars, "comp").nodes])

    def test_additions_that_cant_be_lines_are_rewritten_when_asked(self):
        # Layer b is set twice, once depending on an option: no line can refer to it, so the
        # app asks and sends the additions again with "rewrite".
        script = textwrap.dedent("""\
            import psyneulink as pnl

            USE_RECURRENT = False   # an option of the model

            a = pnl.TransferMechanism(name='a')
            b = pnl.TransferMechanism(name='b')
            if USE_RECURRENT:
                b = pnl.RecurrentTransferMechanism(name='b')
            comp = pnl.Composition(name='comp', pathways=[[a, b]])
            """)
        path = os.path.join(self.folder, "model.py")
        with open(path, "w") as f:
            f.write(script)
        api = psnl_api.APIHandler()
        api.loadScript(path)
        new = {"id": "c", "name": "c", "graphPath": ["comp", "c"],
               "class_inputs": {"pnlClass": "TransferMechanism"},
               "ports": [{"id": "InputPort_0", "name": "InputPort_0", "type": "InputPort"},
                         {"id": "RESULT", "name": "RESULT", "type": "OutputPort"}]}
        link = {"id": "link1", "source": "b", "target": "c", "sourcePort": {"name": "x"}, "targetPort": {"name": "y"}}
        api.updateModel({"__edits": [{"add": "node", "kind": "TransferMechanism", "node": new},
                                     {"add": "link", "link": link}, {"rewrite": True}]})
        comp = composition(plain(path), "comp")
        self.assertEqual(sorted(n.name for n in comp.nodes), ["a", "b", "c"])
        c = next(n for n in comp.nodes if n.name == "c")
        self.assertEqual([p.sender.owner.name for p in c.path_afferents], ["b"])


if __name__ == "__main__":
    unittest.main()
