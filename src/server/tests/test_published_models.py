"""Opening published models from PsyNeuLink's model library (test_models/published, each the
library's script cut down to the model): the app must get every layer and every link that
PsyNeuLink builds, and the model the viewer builds must run like the script run as plain Python.

The Cohen & Huston (1994) Stroop model has its own tests (test_script_additions.py,
test_script_rewrite.py, e2e/published-models.spec.ts).

Run with the app's Python (it needs psyneulink and redbaron), from the repository root:

    python -m unittest discover -s src/server/tests

CI runs these on Apple Silicon only (PSNLV_SKIP_LIBRARY_MODELS is set on Intel, whose runners are
too slow for them; see .github/workflows/macos-app.yml). They check the viewer's own logic, which
is the same on both.
"""
import contextlib
import io
import json
import os
import runpy
import sys
import unittest

import numpy as np
import psyneulink as pnl
from psyneulink.core.globals.utilities import set_global_seed

SERVER = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, SERVER)
# Graphviz's dot, which loading a model uses, is installed next to the app's Python.
os.environ["PATH"] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", "")
import api.psnl_api as psnl_api  # noqa: E402

PUBLISHED = os.path.join(SERVER, "..", "..", "test_models", "published")
MODELS = {
    # Botvinick et al. (2001): conflict monitoring; a layer with a 'DECISION ENERGY' output port.
    "Botvinick2001_ConflictMonitoring.py": 7,
    # Cohen & Huston (1994), horse-race version: pathways added after the composition is made.
    "Cohen_Huston1994_HorseRace.py": 7,
    # Kalanthroff et al. (2018): output ports with custom functions, a link from a second port.
    "Kalanthroff2018_PCTC.py": 8,
    # Gilzenrat et al. (2002): an LC control layer with an inline ObjectiveMechanism, and its
    # settings picked in an if block (if high_C: ... else: ...). Noisy: runs are compared seeded.
    "Gilzenrat2002_LC.py": 5,
    # Nieuwenhuis et al. (2005): an LC control layer with its ObjectiveMechanism built inline, and
    # loops over each layer's output ports that set their starting values.
    "Nieuwenhuis2005_AttentionalBlink.py": 5,
}


def links_between_layers(composition):
    """(sender layer, receiver layer) for every link, including control links, between the
    composition's layers."""
    layers = {n for n in composition.nodes if not isinstance(n, pnl.CompositionInterfaceMechanism)}
    links = set()
    for layer in layers:
        for projection in list(layer.path_afferents) + list(layer.mod_afferents):
            if projection.sender.owner in layers:
                links.add((str(projection.sender.owner.name), str(layer.name)))
    return links


def one_trial(composition):
    """Each output unit's value after one trial with every input layer at 1."""
    composition._analyze_graph()
    inputs = {n: [np.ones_like(np.asarray(n.defaults.variable, dtype=float))]
              for n in composition.get_nodes_by_role(pnl.NodeRole.INPUT)}
    composition.run(inputs=inputs)
    return np.concatenate([np.ravel(np.asarray(v, dtype=float)) for v in composition.results[-1]])


@unittest.skipIf(os.environ.get("PSNLV_SKIP_LIBRARY_MODELS"), "library models run on Apple Silicon only in CI")
class PublishedModelsTest(unittest.TestCase):
    def check_run(self, file, seed=None):
        """The model the viewer builds from the file (it runs only part of a script) runs like the
        file run as plain Python. seed: for a model with noise, PsyNeuLink's global seed, set
        before each is built."""
        path = os.path.join(PUBLISHED, file)
        pnl.clear_registry()
        if seed is not None:
            set_global_seed(seed)
        expected = one_trial(next(v for v in runpy.run_path(path).values() if isinstance(v, pnl.Composition)))
        api = psnl_api.APIHandler()
        pnl.clear_registry()
        if seed is not None:
            set_global_seed(seed)
        with contextlib.redirect_stdout(io.StringIO()):
            api.loadScript(path)
        built = next(v for v in api.modelParser.localvars.values() if isinstance(v, pnl.Composition))
        np.testing.assert_allclose(one_trial(built), expected, rtol=1e-9)

    def check(self, file, layers):
        path = os.path.join(PUBLISHED, file)
        # What PsyNeuLink builds from the script, run as plain Python.
        pnl.clear_registry()
        namespace = runpy.run_path(path)
        compositions = [v for v in namespace.values() if isinstance(v, pnl.Composition)]
        self.assertEqual(len(compositions), 1)
        expected_layers = sorted(str(n.name) for n in compositions[0].nodes
                                 if not isinstance(n, pnl.CompositionInterfaceMechanism))
        self.assertEqual(len(expected_layers), layers)
        expected_links = links_between_layers(compositions[0])
        self.assertTrue(expected_links)

        # What the app gets when it opens the file.
        result = psnl_api.APIHandler().loadScript(path)
        graphs = [json.loads(g) for g in result["Composition"]]
        self.assertEqual([g["name"] for g in graphs], [str(compositions[0].name)])
        objects = {o["_gvid"]: o["name"] for o in graphs[0].get("objects", []) if not o.get("rankdir")}
        self.assertTrue(set(expected_layers) <= set(objects.values()),
                        f"missing in the app: {set(expected_layers) - set(objects.values())}")
        shown_links = {(objects.get(e["tail"]), objects.get(e["head"])) for e in graphs[0].get("edges", [])
                       if e.get("style") != "invis"}
        self.assertEqual(shown_links, expected_links)

    def test_botvinick_2001(self):
        self.check("Botvinick2001_ConflictMonitoring.py", MODELS["Botvinick2001_ConflictMonitoring.py"])

    def test_botvinick_2001_runs_like_plain_psyneulink(self):
        self.check_run("Botvinick2001_ConflictMonitoring.py")

    def test_cohen_huston_1994_horse_race(self):
        self.check("Cohen_Huston1994_HorseRace.py", MODELS["Cohen_Huston1994_HorseRace.py"])

    def test_cohen_huston_1994_horse_race_runs_like_plain_psyneulink(self):
        self.check_run("Cohen_Huston1994_HorseRace.py")

    def test_kalanthroff_2018(self):
        self.check("Kalanthroff2018_PCTC.py", MODELS["Kalanthroff2018_PCTC.py"])

    def test_kalanthroff_2018_runs_like_plain_psyneulink(self):
        self.check_run("Kalanthroff2018_PCTC.py")

    def test_gilzenrat_2002(self):
        self.check("Gilzenrat2002_LC.py", MODELS["Gilzenrat2002_LC.py"])

    def test_gilzenrat_2002_runs_like_plain_psyneulink(self):
        self.check_run("Gilzenrat2002_LC.py", seed=7)

    def test_nieuwenhuis_2005(self):
        self.check("Nieuwenhuis2005_AttentionalBlink.py", MODELS["Nieuwenhuis2005_AttentionalBlink.py"])

    def test_nieuwenhuis_2005_runs_like_plain_psyneulink(self):
        self.check_run("Nieuwenhuis2005_AttentionalBlink.py")


if __name__ == "__main__":
    unittest.main()
