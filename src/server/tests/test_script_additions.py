"""Tests for writing layers and links added in the app into the model's script as new lines
(ModelParser.apply_edits with additions, model/scriptEditor.py insert_lines).

The rest of the script must stay byte for byte as it was, the result must run in plain
PsyNeuLink, and a failed or repeated change must never leave the file half done.

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests
"""
import difflib
import os
import shutil
import sys
import tempfile
import textwrap
import unittest

import psyneulink as pnl

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import api.psnl_api as psnl_api  # noqa: E402
from model.scriptEditor import ScriptEditError, insert_lines  # noqa: E402

STROOP = os.path.join(SERVER, "..", "..", "test_models", "published", "Cohen_Huston1994_Stroop.py")
COMPOSITION = "Bidirectional Stroop Model"
METHODS = ["add_node", "add_projection", "add_linear_processing_pathway"]


def added_lines(before, after):
    """The lines after has that before hasn't; fails if any line of before changed or went."""
    diff = [line for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0)
            if line[:1] in "+-" and not line.startswith(("+++", "---"))]
    removed = [line for line in diff if line.startswith("-")]
    assert not removed, f"lines changed or removed: {removed}"
    return [line[1:] for line in diff]


def run_plain(path):
    """Runs a script the way plain Python would, returning its variables."""
    pnl.clear_registry() if hasattr(pnl, "clear_registry") else None
    namespace = {"__name__": "__main__"}
    with open(path) as f:
        exec(compile(f.read(), path, "exec"), namespace)
    return namespace


def layer(name, kind="TransferMechanism", parent=COMPOSITION, **class_inputs):
    """A layer as the app sends it when one is dropped from the sidebar."""
    return {"id": name, "name": name, "graphPath": ([parent] if parent else []) + [name],
            "class_inputs": {"pnlClass": kind, **class_inputs},
            "ports": [{"id": "InputPort_0", "name": "InputPort_0", "type": "InputPort"},
                      {"id": "RESULT", "name": "RESULT", "type": "OutputPort"}]}


def link(source, target, link_id):
    """A link as the app sends it. The ports are the ones the app shows, which for a loaded
    layer are named after its links, not after PsyNeuLink's ports."""
    return {"id": link_id, "type": "meta-link-type", "source": source, "target": target,
            "sourcePort": {"id": "p1", "name": f"{source}_RESULT"},
            "targetPort": {"id": "p2", "name": f"{target}_input_port_{target}_recurrent_projection"}}


class InsertLinesTest(unittest.TestCase):
    SCRIPT = textwrap.dedent("""\
        import psyneulink as pnl

        a = pnl.TransferMechanism(name='a')
        comp = pnl.Composition(name='comp')
        comp.add_node(a)  # the model

        # Run it
        comp.run(inputs={a: [[1]]})
        print(comp.results)
        """)

    def test_goes_after_the_model_is_built_and_before_it_runs(self):
        after = insert_lines(self.SCRIPT, ["b = pnl.TransferMechanism(name='b')", "comp.add_node(b)"],
                             {"comp"}, METHODS)
        self.assertEqual(after, textwrap.dedent("""\
            import psyneulink as pnl

            a = pnl.TransferMechanism(name='a')
            comp = pnl.Composition(name='comp')
            comp.add_node(a)  # the model

            # Added in PsyNeuLink Viewer
            b = pnl.TransferMechanism(name='b')
            comp.add_node(b)

            # Run it
            comp.run(inputs={a: [[1]]})
            print(comp.results)
            """))

    def test_a_variable_made_in_a_loop_is_refused(self):
        script = "import psyneulink as pnl\nfor i in range(2):\n    comp = pnl.Composition()\n"
        with self.assertRaises(ScriptEditError):
            insert_lines(script, ["comp.add_node(b)"], {"comp"}, METHODS)

    def test_a_variable_made_in_a_function_is_refused(self):
        script = "import psyneulink as pnl\ndef build():\n    comp = pnl.Composition()\n    return comp\n"
        with self.assertRaises(ScriptEditError):
            insert_lines(script, ["comp.add_node(b)"], {"comp"}, METHODS)

    def test_a_script_without_a_final_newline(self):
        after = insert_lines("import psyneulink as pnl\ncomp = pnl.Composition()", ["comp.add_node(b)"],
                             {"comp"}, METHODS)
        self.assertEqual(after, "import psyneulink as pnl\ncomp = pnl.Composition()\n\n"
                                "# Added in PsyNeuLink Viewer\ncomp.add_node(b)\n")


class StroopAdditionsTest(unittest.TestCase):
    """Adding to the Cohen & Huston (1994) Stroop model, as Run, Update Model and Save As do."""

    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)
        self.path = os.path.join(self.folder, "stroop.py")
        shutil.copyfile(STROOP, self.path)
        self.source = self.read()
        self.api = psnl_api.APIHandler()
        self.api.loadScript(self.path)

    def read(self, path=None):
        with open(path or self.path) as f:
            return f.read()

    def update(self, *edits, model=None):
        self.api.updateModel({**(model or {}), "__edits": list(edits)})

    def test_a_new_layer_linked_to_existing_ones(self):
        # Into TASK, a recurrent layer: the app shows its recurrent port as a target, which
        # PsyNeuLink refuses ("already has an identical Projection") if used.
        new = layer("Extra")
        self.update({"add": "node", "kind": "TransferMechanism", "node": new},
                    {"add": "link", "link": link("TASK_INPUT", "Extra", "link1")},
                    {"add": "link", "link": link("Extra", "TASK", "link2")})
        added = added_lines(self.source, self.read())
        self.assertIn("# Added in PsyNeuLink Viewer", added)
        # The script's own variables, not ones made from the layers' names.
        self.assertIn("Bidirectional_Stroop.add_node(Extra)", added)
        self.assertTrue(any("sender = task_input_layer, receiver = Extra" in line for line in added), added)
        self.assertTrue(any("sender = Extra, receiver = task_layer" in line for line in added), added)
        namespace = run_plain(self.path)
        composition = namespace["Bidirectional_Stroop"]
        extra = namespace["Extra"]
        self.assertIn(extra, composition.nodes)
        senders = {p.sender.owner.name for p in extra.path_afferents}
        receivers = {p.receiver.owner.name for p in extra.efferents}
        self.assertEqual((senders, receivers), ({"TASK_INPUT"}, {"TASK"}))
        composition.run(inputs={namespace["colors_input_layer"]: [[1, 0, 0]],
                                namespace["words_input_layer"]: [[0, 1, 0]],
                                namespace["task_input_layer"]: [[1, 0]]})

    def test_doing_it_again_adds_nothing(self):
        # e.g. Run wrote the lines but the run failed, so the app still has them as new.
        edits = [{"add": "node", "kind": "TransferMechanism", "node": layer("Extra")},
                 {"add": "link", "link": link("TASK_INPUT", "Extra", "link1")}]
        self.update(*edits)
        once = self.read()
        self.update(*edits)
        self.assertEqual(self.read(), once)

    def test_a_value_set_on_a_layer_already_written_goes_into_its_line(self):
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("Extra")})
        once = self.read()
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("Extra", integration_rate="0.3")})
        self.assertEqual(len(self.read().splitlines()), len(once.splitlines()))
        self.assertIn("integration_rate=0.3", self.read())

    def test_a_second_round_goes_after_the_first(self):
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("First")})
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("Second")},
                    {"add": "link", "link": link("First", "Second", "link1")})
        source = self.read()
        self.assertEqual(source.count("# Added in PsyNeuLink Viewer"), 2)
        self.assertLess(source.index("Bidirectional_Stroop.add_node(First)"), source.index("Second = pnl."))
        namespace = run_plain(self.path)
        self.assertEqual({p.sender.owner.name for p in namespace["Second"].path_afferents}, {"First"})

    def test_changed_values_and_new_layers_together(self):
        self.update({"node": "RESPONSE", "param": "integration_rate", "value": "0.2"},
                    {"add": "node", "kind": "TransferMechanism", "node": layer("Extra")})
        diff = [line for line in difflib.unified_diff(self.source.splitlines(), self.read().splitlines(),
                                                      lineterm="", n=0)
                if line[:1] in "+-" and not line.startswith(("+++", "---"))]
        self.assertEqual([line for line in diff if line.startswith("-")], ["-    integration_rate=rate,"])
        self.assertIn("+    integration_rate=0.2,", diff)
        self.assertIn("+Bidirectional_Stroop.add_node(Extra)", diff)

    def test_new_names_keep_clear_of_the_scripts_variables(self):
        # The script has a variable "rate": a new layer named "rate" mustn't overwrite it.
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("rate")})
        added = added_lines(self.source, self.read())
        self.assertIn("Bidirectional_Stroop.add_node(rate_2)", added)
        self.assertAlmostEqual(run_plain(self.path)["rate"], 0.1)

    def test_a_layer_outside_any_composition(self):
        self.update({"add": "node", "kind": "ProcessingMechanism", "node": layer("Loose", "ProcessingMechanism", parent=None)})
        added = added_lines(self.source, self.read())
        self.assertTrue(any(line.startswith("Loose = pnl.ProcessingMechanism(") for line in added), added)
        self.assertFalse(any("add_node" in line for line in added), added)

    def test_a_failed_change_leaves_the_file_and_the_model_as_they_were(self):
        bad = layer("Extra", integration_rate="not a value(")
        with self.assertRaises(Exception):
            self.update({"add": "node", "kind": "TransferMechanism", "node": bad})
        self.assertEqual(self.read(), self.source)
        # The model in the app's backend is still the file's, and still works.
        self.update({"add": "node", "kind": "TransferMechanism", "node": layer("Extra")})
        self.assertIn("Bidirectional_Stroop.add_node(Extra)", self.read())

    def test_save_as_writes_the_additions_into_the_copy_only(self):
        copy = os.path.join(self.folder, "copy.py")
        self.api.saveModel(copy, {"__edits": [{"add": "node", "kind": "TransferMechanism", "node": layer("Extra")}]})
        self.assertIn("Bidirectional_Stroop.add_node(Extra)", added_lines(self.source, self.read(copy)))
        self.assertEqual(self.read(), self.source)


class ScriptWithoutPnlTest(unittest.TestCase):
    def test_imports_psyneulink_as_pnl_when_the_script_did_not(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder)
        path = os.path.join(folder, "star.py")
        source = textwrap.dedent("""\
            from psyneulink import *

            a = TransferMechanism(name='a')
            comp = Composition(name='comp', pathways=[a])
            """)
        with open(path, "w") as f:
            f.write(source)
        api = psnl_api.APIHandler()
        api.loadScript(path)
        api.updateModel({"__edits": [{"add": "node", "kind": "TransferMechanism", "node": layer("b", parent="comp")},
                                     {"add": "link", "link": link("a", "b", "link1")}]})
        with open(path) as f:
            after = f.read()
        added = added_lines(source, after)
        self.assertIn("import psyneulink as pnl", added)
        namespace = run_plain(path)
        self.assertEqual({p.sender.owner.name for p in namespace["b"].path_afferents}, {"a"})


if __name__ == "__main__":
    unittest.main()
