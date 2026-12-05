"""Tests for generating a script from a model built in the app (model/codeGenerator.py), and for
loading scripts with undefined names (model/parser.py).

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import os
import sys
import unittest

import psyneulink as pnl
from redbaron import RedBaron

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from model.codeGenerator import CodeGenerator, PythonNode  # noqa: E402
from model.parser import ModelParser  # noqa: E402

# The layer types the app's sidebar lets users add (the rest are greyed out or not offered).
CREATABLE = [
    "TransferMechanism", "ProcessingMechanism", "ObjectiveMechanism", "IntegratorMechanism",
    "RecurrentTransferMechanism", "DDM", "EpisodicMemoryMechanism", "ComparatorMechanism",
    "PredictionErrorMechanism", "ContrastiveHebbianMechanism", "KWTAMechanism", "LCAMechanism",
]


def app_model(mechanism_class, class_inputs=None):
    """A model as the app sends it: one composition holding one new layer with default ports."""
    name = mechanism_class + "1"
    return {
        "Composition": [{"id": "Comp", "name": "Comp", "graphPath": ["Comp"],
                         "class_inputs": {"pnlClass": "Composition"}}],
        "Projection": [],
        mechanism_class: [{
            "id": name, "name": name, "graphPath": ["Comp", name],
            "class_inputs": {"pnlClass": mechanism_class, **(class_inputs or {})},
            "ports": [{"id": "InputPort_0", "name": "InputPort_0", "type": "InputPort"},
                      {"id": "RESULT", "name": "RESULT", "type": "OutputPort"}],
        }],
    }


def generate(model):
    return CodeGenerator(model, RedBaron("import psyneulink as pnl")).get_fst().dumps()


def run(source):
    namespace = {}
    pnl.clear_registry() if hasattr(pnl, "clear_registry") else None
    exec(compile(source, "generated.py", "exec"), namespace)
    return namespace


class ValuesTest(unittest.TestCase):
    def value(self, v):
        return PythonNode.extract_param(None, v)

    def test_plain_text_from_psyneulink_is_written_as_a_string(self):
        # e.g. a recurrent layer's matrix, which the panel shows as HollowMatrix. Unquoted it
        # was an undefined name, and loading the generated script never finished.
        self.assertEqual(self.value("HollowMatrix"), "'HollowMatrix'")

    def test_source_text_stays_source(self):
        self.assertEqual(self.value("pnl.Logistic(gain=2.0)"), "pnl.Logistic(gain=2.0)")
        self.assertEqual(self.value("0.1"), "0.1")
        self.assertEqual(self.value("[[1.0, 0.0], [0.0, 1.0]]"), "[[1.0, 0.0], [0.0, 1.0]]")
        self.assertEqual(self.value("SCALAR"), "SCALAR")      # a psyneulink name
        self.assertEqual(self.value("None"), "None")

    def test_numbers_and_booleans(self):
        self.assertEqual(self.value(0.5), "0.5")
        self.assertEqual(self.value(3), "3")
        self.assertEqual(self.value(True), "True")


class GeneratedScriptsTest(unittest.TestCase):
    def test_every_creatable_layer_type_generates_a_script_that_runs(self):
        for mechanism_class in CREATABLE:
            with self.subTest(mechanism_class):
                namespace = run(generate(app_model(mechanism_class)))
                composition = namespace["Comp"]
                self.assertEqual([type(n).__name__ for n in composition.nodes], [mechanism_class])

    def test_some_layers_get_no_port_arguments(self):
        # PsyNeuLink rejects them for these ("must use 'monitor' instead", "Only one of
        # input_format and input_ports should be specified", "multiple values for 'output_ports'").
        for mechanism_class in ["ObjectiveMechanism", "ComparatorMechanism", "PredictionErrorMechanism", "DDM",
                                "ContrastiveHebbianMechanism"]:
            with self.subTest(mechanism_class):
                self.assertNotIn("input_ports", generate(app_model(mechanism_class)))

    def test_required_sizes_are_written_when_missing(self):
        source = generate(app_model("ContrastiveHebbianMechanism"))
        for argument in ["input_size = 1", "hidden_size = 1", "target_size = 1"]:
            self.assertIn(argument, source)

    def test_a_value_set_in_the_app_replaces_the_required_default(self):
        source = generate(app_model("ContrastiveHebbianMechanism", {"input_size": "3"}))
        self.assertIn("input_size = 3", source)
        self.assertNotIn("input_size = 1", source)

    def test_layers_and_links_in_a_composition(self):
        model = app_model("TransferMechanism")
        model["ProcessingMechanism"] = app_model("ProcessingMechanism")["ProcessingMechanism"]
        model["Projection"] = [{"id": "link", "name": "link", "source": "TransferMechanism1",
                                "target": "ProcessingMechanism1", "sourcePort": {"name": "RESULT"},
                                "targetPort": {"name": "InputPort_0"}}]
        namespace = run(generate(model))
        composition = namespace["Comp"]
        composition.run(inputs={namespace["TransferMechanism1"]: [[2.0]]})
        self.assertEqual(float(composition.results[-1][0][0]), 2.0)


class UndefinedNamesTest(unittest.TestCase):
    def test_an_undefined_name_fails_with_a_clear_error(self):
        # Used to retry the line forever: "maximum recursion depth exceeded".
        parser = ModelParser(pnl)
        parser.reset_env()
        parser.fst = RedBaron("import psyneulink as pnl\nm = pnl.TransferMechanism(name='M', noise=undefined_noise)\n")
        with self.assertRaises(NameError) as raised:
            parser.extract_data_from_model()
        self.assertIn("undefined_noise", str(raised.exception))

    def test_a_skipped_line_still_runs_when_needed(self):
        # The loader skips lines it doesn't recognise as part of the model (here a call to
        # abs), and runs them when a later line needs what they define.
        parser = ModelParser(pnl)
        parser.reset_env()
        parser.fst = RedBaron("import psyneulink as pnl\nlevel = abs(-0.5)\nm = pnl.TransferMechanism(name='M', noise=level)\n")
        parser.extract_data_from_model()
        self.assertAlmostEqual(float(parser.localvars["m"].defaults.noise), 0.5)

if __name__ == "__main__":
    unittest.main()
