"""Tests for writing parameter changes from the app into a model's script (model/scriptEditor.py).

Uses the Cohen & Huston (1994) Stroop model from test_models/published. Run with the app's
Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import difflib
import os
import sys
import unittest

import numpy as np
import psyneulink as pnl

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
from model.scriptEditor import ScriptEditError, apply_parameter_edits  # noqa: E402

MODEL = os.path.join(SERVER, "..", "..", "test_models", "published", "Cohen_Huston1994_Stroop.py")


def load(source):
    """Runs a model script, returning its variables and its components by name."""
    namespace = {}
    pnl.clear_registry() if hasattr(pnl, "clear_registry") else None
    exec(compile(source, "model.py", "exec"), namespace)
    components = {str(v.name): v for v in namespace.values() if hasattr(v, "componentType")}
    return namespace, components


def changed_lines(before, after):
    return [line for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0)
            if line[:1] in "+-" and not line.startswith(("+++", "---"))]


class ScriptEditorTest(unittest.TestCase):
    def setUp(self):
        with open(MODEL) as f:
            self.source = f.read()
        self.namespace, self.components = load(self.source)

    def edit(self, *edits):
        return apply_parameter_edits(self.source, list(edits), self.components, self.namespace)

    def test_changes_only_that_argument(self):
        after = self.edit({"node": "RESPONSE", "param": "integration_rate", "value": "0.2"})
        self.assertEqual(changed_lines(self.source, after),
                         ["-    integration_rate=rate,", "+    integration_rate=0.2,"])
        namespace, _ = load(after)
        self.assertAlmostEqual(float(namespace["response_layer"].defaults.integration_rate), 0.2)
        # Only RESPONSE changed: the other layers still use the script's rate.
        self.assertAlmostEqual(float(namespace["task_layer"].defaults.integration_rate), 0.1)

    def test_replaces_a_function(self):
        after = self.edit({"node": "COLORS HIDDEN", "param": "function", "value": "pnl.Logistic(x_0=4.0, gain=2.0)"})
        namespace, _ = load(after)
        function = namespace["colors_hidden_layer"].function
        self.assertEqual(type(function).__name__, "Logistic")
        self.assertAlmostEqual(float(function.defaults.gain), 2.0)

    def test_adds_an_argument_the_script_did_not_set(self):
        after = self.edit({"node": "RESPONSE", "param": "noise", "value": "0.5"})
        # A new line after the last argument, in the script's style (no trailing comma).
        self.assertEqual(changed_lines(self.source, after),
                         ["-    name='RESPONSE'", "+    name='RESPONSE',", "+    noise=0.5"])
        namespace, _ = load(after)
        self.assertAlmostEqual(float(namespace["response_layer"].defaults.noise), 0.5)

    def test_clearing_a_field_removes_the_argument(self):
        after = self.edit({"node": "RESPONSE", "param": "hetero", "value": ""})
        self.assertEqual(changed_lines(self.source, after), ["-    hetero=inhibition,"])
        namespace, _ = load(after)
        # Back to PsyNeuLink's default.
        self.assertNotAlmostEqual(float(np.ravel(namespace["response_layer"].defaults.hetero)[0]), -2.0)

    def test_adds_to_a_call_written_on_one_line(self):
        source = "import psyneulink as pnl\nm = pnl.TransferMechanism(name='M', integrator_mode=True)\n"
        namespace, components = load(source)
        after = apply_parameter_edits(source, [{"node": "M", "param": "integration_rate", "value": "0.3"},
                                               {"node": "M", "param": "integrator_mode", "value": ""}],
                                      components, namespace)
        self.assertEqual(after.splitlines()[1], "m = pnl.TransferMechanism(name='M', integration_rate=0.3)")

    def test_switches_are_written_as_booleans(self):
        after = self.edit({"node": "TASK", "param": "integrator_mode", "value": False})
        self.assertIn("+    integrator_mode=False,", changed_lines(self.source, after))
        namespace, _ = load(after)
        self.assertFalse(namespace["task_layer"].defaults.integrator_mode)

    def test_several_edits_at_once(self):
        after = self.edit({"node": "RESPONSE", "param": "integration_rate", "value": "0.3"},
                          {"node": "WORDS HIDDEN", "param": "hetero", "value": "-3.0"})
        self.assertEqual(len(changed_lines(self.source, after)), 4)
        namespace, _ = load(after)
        self.assertAlmostEqual(float(namespace["response_layer"].defaults.integration_rate), 0.3)
        self.assertAlmostEqual(float(np.ravel(namespace["words_hidden_layer"].defaults.hetero)[0]), -3.0)

    def test_rejects_a_value_that_is_not_python(self):
        with self.assertRaises(ScriptEditError):
            self.edit({"node": "RESPONSE", "param": "integration_rate", "value": "0.2 0.3"})

    def test_rejects_an_unknown_component(self):
        with self.assertRaises(ScriptEditError):
            self.edit({"node": "NOT THERE", "param": "integration_rate", "value": "0.2"})

    def test_keeps_comments_and_the_rest_of_the_script(self):
        after = self.edit({"node": "RESPONSE", "param": "integration_rate", "value": "0.2"})
        self.assertIn("# Cohen & Huston (1994) bidirectional Stroop model", after)
        self.assertIn("rate = 0.1", after)
        self.assertEqual(len(after.splitlines()), len(self.source.splitlines()))


class AliasesTest(unittest.TestCase):
    """Parameters PsyNeuLink knows under two names (an LCAMechanism's auto is also self_excitation,
    its integration_rate also leak). The app shows each as a field of its own."""
    SOURCE = (
        "import psyneulink as pnl\n"
        "layer = pnl.LCAMechanism(\n"
        "    input_shapes=2,\n"
        "    self_excitation=2.0,   # as Nieuwenhuis et al. (2005) set it\n"
        "    leak=0.5,\n"
        "    name='layer')\n")

    def edit(self, param, value):
        namespace, components = load(self.SOURCE)
        return apply_parameter_edits(self.SOURCE, [{"node": "layer", "param": param, "value": value}],
                                     components, namespace)

    def test_a_change_goes_into_the_name_the_script_uses(self):
        # Writing auto=3.0 next to self_excitation=2.0 made PsyNeuLink refuse the script.
        after = self.edit("auto", "3.0")
        self.assertEqual(changed_lines(self.SOURCE, after),
                         ["-    self_excitation=2.0,   # as Nieuwenhuis et al. (2005) set it",
                          "+    self_excitation=3.0,   # as Nieuwenhuis et al. (2005) set it"])
        namespace, _ = load(after)
        self.assertAlmostEqual(float(np.ravel(namespace["layer"].defaults.auto)[0]), 3.0)

    def test_the_other_way_round(self):
        after = self.edit("integration_rate", "0.25")
        self.assertEqual(changed_lines(self.SOURCE, after), ["-    leak=0.5,", "+    leak=0.25,"])
        namespace, _ = load(after)
        self.assertAlmostEqual(float(np.ravel(namespace["layer"].defaults.integration_rate)[0]), 0.25)


if __name__ == "__main__":
    unittest.main()
