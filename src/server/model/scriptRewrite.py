"""Rewriting a loaded model's script, for changes that can't be written into it line by line
(a layer removed or moved to another composition, a link removed, ...).

The app's own copy of a model leaves out much of what a script says (weights, layer sizes, the
script's variables), so the new script isn't generated from it. Instead the changes are made to
the live PsyNeuLink model, which has all of that, and PsyNeuLink writes the script itself: it
exports the model to MDF and generates Python from that (get_mdf_serialized and
generate_script_from_mdf in psyneulink/core/globals/mdf.py).

What's kept: every layer with its parameters, sizes and functions, every link with its weights,
and the names. What's lost, as with any rewrite: comments, the script's own variable names and
helper code, and code that runs or plots the model. PsyNeuLink's exporter doesn't cover every
model (e.g. learning: comparators and learning mechanisms are left out), so the new script is
built and compared with the live model before anything is written; if they differ, nothing is
written (ScriptEditError).
"""
import re

import numpy as np
import psyneulink as pnl

from model.scriptEditor import ScriptEditError
from model.scriptParameters import link_weights


def valid_identifier(name):
    """The id PsyNeuLink's exporter gives a component named name ("COLORS HIDDEN" -> "COLORS_HIDDEN")."""
    return pnl.core.globals.utilities.parse_valid_identifier(str(name))


def top_level(compositions):
    """The compositions that aren't nodes of another one."""
    return [c for c in compositions if not any(c is not o and c in o.nodes for o in compositions)]


def describe(compositions, standalone=()):
    """What a model is, to compare a rewritten script with the model it was written from: each
    composition's nodes (type and size) and links (sender, receiver, weights), and the layers
    outside any composition."""
    result = {}
    for composition in compositions:
        nodes = sorted((str(n.name), type(n).__name__, np.shape(n.defaults.variable)) for n in composition.nodes
                       if not isinstance(n, pnl.CompositionInterfaceMechanism))
        links = sorted((w['sender'], w['receiver'], repr(w['matrix'])) for w in link_weights([composition]))
        result[str(composition.name)] = {'nodes': nodes, 'links': links}
    result[None] = sorted((str(m.name), type(m).__name__, np.shape(m.defaults.variable)) for m in standalone)
    return result


def differences(expected, got):
    """A short description of how two describe() results differ, or None if they don't."""
    problems = []
    for name in sorted(set(expected) | set(got), key=str):
        if name not in got:
            problems.append(f"composition '{name}' is missing")
            continue
        if name not in expected:
            problems.append(f"'{name}' appeared")
            continue
        if name is None:
            if expected[None] != got[None]:
                problems.append("the layers outside compositions differ")
            continue
        missing = {n[0] for n in expected[name]['nodes']} - {n[0] for n in got[name]['nodes']}
        if missing:
            problems.append(f"'{name}' would lose {', '.join(sorted(missing))}")
        elif expected[name]['nodes'] != got[name]['nodes']:
            problems.append(f"the layers of '{name}' would change (type or size)")
        if expected[name]['links'] != got[name]['links']:
            problems.append(f"the links of '{name}' or their weights would change")
    return "; ".join(problems) or None


def restore_names(script, components):
    """The exporter writes names as identifiers ("COLORS_HIDDEN"); put the real names back
    ("COLORS HIDDEN"), which the app and the user's inputs refer to. Raises ScriptEditError if two
    components would end up with the same identifier."""
    by_id = {}
    for component in components:
        name = str(component.name)
        ident = valid_identifier(name)
        if ident in by_id and by_id[ident] != name:
            raise ScriptEditError(f"'{by_id[ident]}' and '{name}' would get the same name in the script")
        by_id[ident] = name
    return re.sub(r"name='([^'\\]*)'",
                  lambda m: f"name={by_id[m.group(1)]!r}" if m.group(1) in by_id else m.group(0), script)


def standalone_lines(mechanisms):
    """Lines that create each mechanism as the exporter would, for layers that aren't in any
    composition (the exporter only writes compositions): each is exported in a composition of its
    own, and only the line creating it is kept."""
    lines = []
    for mechanism in mechanisms:
        holder = pnl.Composition(name=f"pnlv_holder_{valid_identifier(mechanism.name)}")
        holder.add_node(mechanism)
        script = pnl.generate_script_from_mdf(pnl.get_mdf_serialized(holder))
        ident = valid_identifier(mechanism.name)
        line = next((l for l in script.splitlines() if l.startswith(f"{ident} = pnl.")), None)
        holder.remove_node(mechanism)
        if line is None:
            raise ScriptEditError(f"PsyNeuLink can't write '{mechanism.name}' as a script")
        lines.append(line)
    return lines


def export_script(compositions, standalone):
    """The script PsyNeuLink writes for these compositions and standalone layers, with their
    real names."""
    script = pnl.generate_script_from_mdf(pnl.get_mdf_serialized(*compositions)) if compositions else \
        "import psyneulink as pnl\n"
    components = list(compositions) + list(standalone)
    for composition in compositions:
        components += [n for n in composition.nodes] + list(composition.projections)
    extra = standalone_lines(standalone)
    if extra:
        script = script.rstrip("\n") + "\n\n" + "\n".join(extra) + "\n"
    return restore_names(script, components)


def trial_results(compositions, input_names, trials=3):
    """{composition name: results} of running each composition for a few trials with every input
    layer at 1 (input_names: {composition name: [its input layers' names]}, from the model the
    script was written from, since a freshly built composition only knows its input layers once
    it has run). Values that depend on settings the structure doesn't show (rates, functions,
    resets between trials) then have to match too. None for a composition that can't run so."""
    results = {}
    for composition in compositions:
        nodes = {str(n.name): n for n in composition.nodes}
        names = input_names.get(str(composition.name), [])
        try:
            if not names or any(name not in nodes for name in names):
                raise ValueError("no input layers")
            inputs = {nodes[name]: [np.ones_like(np.asarray(nodes[name].defaults.variable, dtype=float)).tolist()] * trials
                      for name in names}
            composition.run(inputs=inputs)
            results[str(composition.name)] = [np.concatenate([np.ravel(np.asarray(v, dtype=float)) for v in r])
                                              for r in composition.results[-trials:]]
        except Exception:
            results[str(composition.name)] = None
    return results


def input_layer_names(compositions):
    names = {}
    for composition in compositions:
        try:
            composition._analyze_graph()
            names[str(composition.name)] = sorted(str(n.name) for n in composition.get_nodes_by_role(pnl.NodeRole.INPUT))
        except Exception:
            names[str(composition.name)] = []
    return names


def results_differ(expected, got):
    for name, values in expected.items():
        other = got.get(name)
        if values is None and other is None:
            continue
        if values is None or other is None or len(values) != len(other) or \
                any(a.shape != b.shape or not np.allclose(a, b, rtol=1e-6, atol=1e-9) for a, b in zip(values, other)):
            return f"running '{name}' would give different results"
    return None
