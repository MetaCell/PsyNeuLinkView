import re
import csv
import json
import graphviz
import numpy as np
import utils as utils
import psyneulink as pnl
from io import StringIO
from utils import PNLTypes, PNLConstants, extract_defaults, PNLCompositions
from redbaron import RedBaron
from model.scriptParameters import script_parameters, link_weights
from model.scriptEditor import apply_parameter_edits, insert_lines, script_names, ScriptEditError, CANT_REWRITE, \
    CANT_ADD_LINES
from model.modelGraph import ModelGraph
from model.codeGenerator import CodeGenerator, PythonNode, VariableNames
from model.scriptRewrite import describe, differences, export_script, top_level, trial_results, \
    input_layer_names, results_differ
import traceback

pnls_utils = utils.PNLUtils()


class ModelParser:
    def __init__(self, psyneulink_instance):
        self.psyneulink_instance = psyneulink_instance
        self.psyneulink_composition_manipulation_methods = [
            "add_node",
            "add_nodes",
            "add_projection",
            "add_projections",
            "add_pathway",
            "add_linear_processing_pathway",
            "add_linear_learning_pathway",
            "add_reinforcement_learning_pathway",
            "add_td_learning_pathway",
            "add_backpropagation_learning_pathway",
            "add_controller",
            "add_required_node_role",
            "set_log_conditions",
        ]

        print("composition psyneulink_instance ",psyneulink_instance)
        self.psyneulink_composition_classes = self.get_class_hierarchy(
            self.psyneulink_instance.Composition
        )
        self.psyneulink_mechanism_classes = self.get_class_hierarchy(
            self.psyneulink_instance.Mechanism
        )
        self.psyneulink_projection_classes = self.get_class_hierarchy(
            self.psyneulink_instance.Projection
        )
        self.psyneulink_function_classes = self.get_class_hierarchy(
            self.psyneulink_instance.Function
        )
        self.psyneulink_calls = (
            self.psyneulink_composition_classes
            + self.psyneulink_mechanism_classes
            + self.psyneulink_projection_classes
            + self.psyneulink_function_classes
            + self.psyneulink_composition_manipulation_methods
        )
        self.reset_env()
        self.all_loggable_items, self.all_default_values = self.get_initials()


    def get_initials(self):
        all_loggable_items = {}
        all_default_values = {}
        temp_instance = getattr(pnl, 'Composition')()
        all_loggable_items['Composition'] = temp_instance.loggable_items
        all_default_values['Composition'] = temp_instance.json_summary
        for key in self.psyneulink_mechanism_classes:
            try:
                temp_instance = getattr(pnl, key)()
                all_loggable_items[key] = temp_instance.loggable_items
                all_default_values[key] = temp_instance.json_summary
            except Exception as e:
                all_loggable_items[key] = {}
                all_default_values[key] = {}
        pnl.clear_registry()
        return all_loggable_items, all_default_values


    def get_loggables(self):
        return self.all_loggable_items


    def get_defaults(self):
        return self.all_default_values


    def reset_env(self):
        self.index = {}
        self.localvars = locals()
        self.globalvars = globals()
        self.fst = None
        self.all_assigns = None
        self.all_assigns_dict = {}
        self.comments = []
        self.all_imports = None
        self.src_executed = ""
        self.compositions = []
        self.model_nodes = {
            PNLTypes.MECHANISMS.value: {},
            PNLTypes.PROJECTIONS.value: {},
            PNLTypes.COMPOSITIONS.value: {},
        }
        self.model_tree = ModelGraph()
        self.graphviz_graph = {
            PNLTypes.MECHANISMS.value: [],
            PNLTypes.COMPOSITIONS.value: [],
            PNLConstants.SUMMARY.value: {},
            PNLConstants.LOGGABLES.value: {},
            PNLConstants.PARAMETERS.value: {},
            PNLConstants.WEIGHTS.value: []
        }
        pnl.clear_registry()


    def get_graphviz(self):
        return self.graphviz_graph


    def extract_data_from_model(self):
        self.execute_script()
        self.get_model_nodes()
        self.compute_model_tree()

    def execute_script(self):
        """Runs the script's model-building statements, without reading anything from the model
        (extract_data_from_model also reads each component's summary)."""
        self.all_assigns = self.fst.find_all("assign", recursive=False)
        self.comments = self.fst.find_all("comment", recursive=False)
        self.all_imports = self.fst.find_all("import", recursive=False)
        self.all_assigns_dict = {}
        for i in self.all_assigns:
            if i.name.value not in self.all_assigns_dict:
                self.all_assigns_dict[i.name.value] = []
            self.all_assigns_dict[i.name.value].append(i)
        self.psyneulink_instance.clear_registry()
        self.execute_ast()


    def parse_model(self, src):
        self.reset_env()
        self.fst = RedBaron(src)
        self.extract_data_from_model()
        return self.get_graphviz_graph()


    def add_to_type(self, node):
        if node.componentType in self.psyneulink_composition_classes:
            self.model_nodes[PNLTypes.COMPOSITIONS.value][str(node.name)] = node
            comp_type = node.__class__.__name__
            if comp_type == PNLCompositions.EMComposition.value and PNLCompositions.EMComposition.value in self.psyneulink_composition_classes:
                pnls_utils.logInfo("\n\n\nError: EMComposition is not supported yet.\n\n\n")
                # Uncomment the following line when EMComposition support is complete
                # self.get_em_nodes(node)
        elif node.componentType in self.psyneulink_mechanism_classes:
            self.model_nodes[PNLTypes.MECHANISMS.value][str(node.name)] = node
        elif node.componentType in self.psyneulink_projection_classes:
            self.model_nodes[PNLTypes.PROJECTIONS.value][str(node.name)] = node


    def add_to_summary(self, node):
        if hasattr(node, "json_summary"):
            self.graphviz_graph[PNLConstants.SUMMARY.value][str(node.name)] = node.json_summary
        else:
            self.graphviz_graph[PNLConstants.SUMMARY.value][str(node.name)] = '{}'

        if hasattr(node, "loggable_items"):
            self.graphviz_graph[PNLConstants.LOGGABLES.value][str(node.name)] = node.loggable_items
        else:
            self.graphviz_graph[PNLConstants.LOGGABLES.value][str(node.name)] = '{}'

        # The values the script set, from the live object (see scriptParameters.py). Never let
        # this stop a model from loading.
        try:
            self.graphviz_graph[PNLConstants.PARAMETERS.value][str(node.name)] = script_parameters(node)
        except Exception as e:
            pnls_utils.logError(f"Could not read the parameters of {node.name}: {e}")


    def get_em_nodes(self, em):
        for node in em.nodes:
            self.add_to_type(node)
            self.add_to_summary(node)
        for link in em.projections:
            self.add_to_type(link)
            self.add_to_summary(link)


    def get_model_nodes(self):
        try:
            for node in self.all_assigns:
                if str(node.target) in self.localvars:
                    if hasattr(self.localvars[str(node.target)], "componentType"):
                        self.add_to_type(self.localvars[str(node.target)])
                        self.add_to_summary(self.localvars[str(node.target)])
        except Exception as e:
            print("Error parsing node ", e)
            print(traceback.format_exc())
        self.add_unassigned_nodes()

    def add_unassigned_nodes(self):
        """Registers the layers of each composition that the script didn't assign to a variable,
        so the app draws them too: layers built inline, in pathways=[pnl.TransferMechanism(...)]
        or as an argument (Nieuwenhuis et al. 2005's LC gets its ObjectiveMechanism as
        objective_mechanism=pnl.ObjectiveMechanism(...)). The app types each layer from its
        summary; without one, it left the layer and its links out."""
        mechanisms = self.model_nodes[PNLTypes.MECHANISMS.value]
        for composition in list(self.model_nodes[PNLTypes.COMPOSITIONS.value].values()):
            for node in composition.nodes:
                if str(node.name) in mechanisms or node.componentType not in self.psyneulink_mechanism_classes:
                    continue
                try:
                    self.add_to_type(node)
                    self.add_to_summary(node)
                except Exception as e:
                    pnls_utils.logError(f"Could not read {node.name}: {e}")


    def compute_model_tree(self):
        _model_map = {
            PNLTypes.MECHANISMS.value: list(self.model_nodes[PNLTypes.MECHANISMS.value]),
            PNLTypes.PROJECTIONS.value: list(self.model_nodes[PNLTypes.PROJECTIONS.value]),
            PNLTypes.COMPOSITIONS.value: list(self.model_nodes[PNLTypes.COMPOSITIONS.value]),
        }
        # Consume all the compositions first in order to build the tree
        for key in list(self.model_nodes[PNLTypes.COMPOSITIONS.value]):
            if key in _model_map[PNLTypes.COMPOSITIONS.value]:
                composition = self.model_nodes[PNLTypes.COMPOSITIONS.value][key]
                children = composition.nodes
                self.model_tree.add_node(composition, None)
                for child in children:
                    if child.componentType in self.psyneulink_mechanism_classes:
                        if self.model_tree.add_node(child, composition):
                            if child.name in _model_map[PNLTypes.MECHANISMS.value]:
                                _model_map[PNLTypes.MECHANISMS.value].remove(child.name)
                        else:
                            raise Exception("Error adding Mechanism to model tree")
                    elif child.componentType in self.psyneulink_composition_classes:
                        if self.model_tree.add_node(child, composition) is False:
                            self.model_tree.move_node(child, composition)
                _model_map[PNLTypes.COMPOSITIONS.value].remove(key)
        # Consume all the mechanisms
        for key in list(_model_map[PNLTypes.MECHANISMS.value]):
            if key in _model_map[PNLTypes.MECHANISMS.value]:
                mechanism = self.model_nodes[PNLTypes.MECHANISMS.value][key]
                self.model_tree.add_node(mechanism, None)
                _model_map[PNLTypes.MECHANISMS.value].remove(key)
        return self.model_tree


    def generate_graphviz(self):
        self.graphviz_graph[PNLTypes.MECHANISMS.value] = []
        self.graphviz_graph[PNLTypes.COMPOSITIONS.value] = []
        orphan_nodes = None
        for key in list(self.model_tree.get_graph()):
            node = self.model_tree.get_graph()[key].get_node()
            if node.componentType in self.psyneulink_composition_classes:
                gv_node = None
                node._analyze_graph()
                gv_node = node.show_graph(show_node_structure=pnl.ALL, output_fmt="gv")
                if gv_node is not None :
                    try:
                        self.graphviz_graph[PNLTypes.COMPOSITIONS.value].append(gv_node.pipe('json', quiet=True).decode())
                    except Exception as e:
                        print("Error with pipe ", e)
                        # orphan_nodes.node(node.name, gv_node)
            elif node.componentType in self.psyneulink_mechanism_classes:
                if orphan_nodes is None:
                    orphan_nodes = graphviz.Digraph('mechanisms')
                gv_node = node._show_structure(output_fmt="struct")
                orphan_nodes.node(node.name, gv_node)
        if orphan_nodes is not None:
            orphans_json = json.loads(orphan_nodes.pipe('json').decode())
            [self.graphviz_graph[PNLTypes.MECHANISMS.value].append(json.dumps(i)) for i in orphans_json['objects']]


    def get_graphviz_graph(self):
        self.generate_graphviz()
        self.adjust_roots_positions()
        # Each link's weights, for the tooltip on its arrow (see scriptParameters.py).
        try:
            self.graphviz_graph[PNLConstants.WEIGHTS.value] = link_weights(
                self.model_nodes[PNLTypes.COMPOSITIONS.value].values())
        except Exception as e:
            pnls_utils.logError(f"Could not read the link weights: {e}")
        return self.graphviz_graph


    # Room above each top-level composition for its name chip, which the app draws 1.75rem
    # (28px) above the composition's box. At y=0 the chip ended up behind the app's header,
    # with the icon that opens the composition unreachable.
    TOP_MARGIN = 60
    # Room between two top-level compositions placed side by side.
    COMPOSITION_GAP = 100

    @staticmethod
    def shift_coordinates(coordinates, dx, dy):
        """Shifts a Graphviz "x,y" or "x1,y1,x2,y2" string by (dx, dy)."""
        values = [float(v) for v in coordinates.split(',')]
        return ','.join(str(v + (dx if i % 2 == 0 else dy)) for i, v in enumerate(values))

    def adjust_roots_positions(self):
        spacing = 100
        dy = self.TOP_MARGIN
        # space the compositions first
        for (idx, comp_string) in enumerate(self.graphviz_graph[PNLTypes.COMPOSITIONS.value]):
            composition = json.loads(comp_string)
            composition['bb'] = self.shift_coordinates(composition['bb'], spacing, dy)
            # Graphviz leaves out 'objects' for an empty composition.
            for (cidx, child) in enumerate(composition.get('objects', [])):
                # if it's a nested composition has a bounding box
                if 'bb' in child:
                    composition['objects'][cidx]['bb'] = self.shift_coordinates(child['bb'], spacing, dy)
                # if it's a mechanism it has a position
                elif 'pos' in child:
                    composition['objects'][cidx]['pos'] = self.shift_coordinates(child['pos'], spacing, dy)
            # The next one starts 700 to the right, or past this one if it's wider: a fixed 700
            # let a wide composition (e.g. several unlinked layers side by side) cover the next.
            llx, _, urx, _ = (float(v) for v in composition['bb'].split(','))
            spacing += max(700, urx - llx + self.COMPOSITION_GAP)
            self.graphviz_graph[PNLTypes.COMPOSITIONS.value][idx] = json.dumps(composition)

        # space the mechanisms
        for (idx, mech_string) in enumerate(self.graphviz_graph[PNLTypes.MECHANISMS.value]):
            mechanism = json.loads(mech_string)
            if 'pos' in mechanism:
                mechanism['pos'] = self.shift_coordinates(mechanism['pos'], spacing, dy)
                spacing += 700
                self.graphviz_graph[PNLTypes.MECHANISMS.value][idx] = json.dumps(mechanism)


    def get_class_hierarchy(self, root_class, class_hierarchy=None):
        if class_hierarchy is None:
            class_hierarchy = [root_class.__name__]
        subclasses = root_class.__subclasses__()
        if subclasses:
            class_hierarchy.extend([i.__name__ for i in subclasses])
            for subclass in subclasses:
                self.get_class_hierarchy(subclass, class_hierarchy=class_hierarchy)
        return class_hierarchy


    def execute_node(self, node):
        try:
            if not node in self.index:
                self.index[node] = {"executed": False}
            if not self.index[node]["executed"]:
                pnls_utils.logInfo('\n\n\n### Executing Node ' + node.dumps() + ' ###')
                exec(node.dumps(), self.globalvars, self.localvars)
                self.index[node]["executed"] = True
                self.src_executed += node.dumps() + "\n"
        except NameError as err:
            var_name = re.search(r"(?<=').*(?=')", err.args[0]).group()
            if var_name in self.all_assigns_dict:
                for dependency in self.all_assigns_dict[var_name]:
                    if (
                        dependency.absolute_bounding_box.top_left.line
                        < node.absolute_bounding_box.top_left.line
                    ):
                        self.execute_node(dependency)
                    else:
                        assert True
            else:
                assignment_deep_search = self.all_assigns.find("name", var_name)
                if assignment_deep_search and assignment_deep_search.parent is not node:
                    self.execute_node(assignment_deep_search.parent)
            # Retry only if that defined the name; otherwise this would retry forever (it did,
            # ending in "maximum recursion depth exceeded", e.g. for matrix = HollowMatrix).
            if var_name not in self.localvars and var_name not in self.globalvars:
                raise NameError(f"name '{var_name}' is not defined, in: {node.dumps().strip()[:200]}") from err
            self.execute_node(node)


    def skip_node(self, node):
        pnls_utils.logInfo('\n\n\n### Skipping Node ' + node.dumps() + ' ###')


    def check_list_node_for_types(self, list_node, acceptable_types):
        types = set(acceptable_types)
        for i in list_node.value:
            if not i.type in types:
                return False
        return True


    def execute_ast(self):
        for i in self.fst:
            if i.type == "for":
                # Loops are skipped (they're usually the experiment: for trial in range(...):
                # comp.run(...)), except one over a part of a model object, which sets the model up
                # (e.g. Nieuwenhuis et al. 2005 sets each layer's starting output values in
                # "for output_port in decision_layer.output_ports:").
                if self.loops_over_a_component(i):
                    self.execute_node(i)
            elif i.type == "ifelseblock":
                # Skipped too (if args.plot: ...), except one that only sets values, which picks
                # the model's settings (Gilzenrat et al. 2002: if high_C: C = 0.95 ... else: ...).
                # If its condition can't be worked out (e.g. it reads command-line options the
                # viewer doesn't have), it's skipped as before.
                if self.only_sets_values(i):
                    try:
                        self.execute_node(i)
                    except Exception as e:
                        pnls_utils.logInfo(f"Skipping {i.dumps().splitlines()[0]} ({e})")
            elif i.find(["import", "from_import", "dotted_as_name", "name_as_name"]):
                self.execute_node(i)
            elif i.find("def"):
                if i.find("name", self.psyneulink_calls):
                    self.psyneulink_calls.append(i.name)
                self.execute_node(i)
            elif i.find("assign") or i.find("call"):
                acceptable_types = [
                    "int",
                    "float",
                    "binary",
                    "string",
                    "raw_string",
                    "binary_string",
                    "string_chain",
                ]
                if (
                    hasattr(i.value, "type")
                    and i.value.type in acceptable_types
                    or hasattr(i.value, "type")
                    and i.value.type == "list"
                    and self.check_list_node_for_types(i, acceptable_types)
                    or i.find("name", self.psyneulink_calls)
                ):
                    self.execute_node(i)
            elif i.find("call"):
                if i.find("name", self.psyneulink_calls):
                    self.execute_node(i)
        gdict = self.fst.find("assign", lambda x: x.find("name", "pnlv_graphics_spec"))
        if gdict:
            self.execute_node(gdict)
        else:
            self.globalvars["pnlv_graphics_spec"] = {}


    def only_sets_values(self, block):
        """Whether every branch of a top-level if/elif/else only assigns values, with no call
        anywhere (in the condition either), so running it can't run or plot anything."""
        if block.find("call") is not None:
            return False
        return all(statement.type in ("assignment", "comment", "endl", "pass")
                   for branch in block.value for statement in branch.value)


    def loops_over_a_component(self, loop):
        """Whether a top-level for loop goes over part of a PsyNeuLink component the script made
        (decision_layer.output_ports, comp.nodes), rather than over a range or a list of trials."""
        target = loop.target
        if target.type != "atomtrailers" or len(target.value) < 2 or target.value[0].type != "name":
            return False
        owner = self.localvars.get(target.value[0].value)
        return isinstance(owner, pnl.core.components.component.Component)


    def getType(self, params):
        # TODO: improve api to filter in advance by type rather than checking the entire dictionary
        response = {'type': 'unknown'}
        for key in self.model_nodes:
            if params in self.model_nodes[key]:
                response = {
                    'type': str(self.model_nodes[key][params].componentType),
                }
                return response
        return response


    def script_variables(self):
        """{component name: the variable the loaded script assigned it to}, so code generated from
        the app's model keeps the script's variable names (colors_hidden_layer, not one made
        from the name "COLORS HIDDEN"). The first top-level assignment of each component wins."""
        variables = {}
        for variable in (self.all_assigns_dict or {}):
            component = self.localvars.get(variable) if isinstance(self.localvars, dict) else None
            if hasattr(component, "componentType"):
                variables.setdefault(str(component.name), variable)
        return variables


    def update_model(self, modelJson):
        """Regenerates the model's source from the diagram and loads it. Returns the new source.
        The caller writes it to the file, so a failure here never leaves the file half written."""
        oldFST = self.fst
        try:
            newFst = RedBaron("import psyneulink as pnl")
            codeGenerator = CodeGenerator(modelJson, newFst, self.fst, self.comments, self.all_assigns,
                                          variables=self.script_variables())
            self.reset_env()
            self.fst = codeGenerator.get_fst()
            self.extract_data_from_model()
            return self.fst.dumps()
        except Exception as e:
            self.restore_model(oldFST)
            raise Exception(f"Error updating the model\n{e}") from e


    def save_model(self, modelJson):
        """Like update_model, but generates the source from the diagram alone."""
        oldFST = self.fst
        try:
            newFst = RedBaron("import psyneulink as pnl")
            codeGenerator = CodeGenerator(modelJson, newFst, variables=self.script_variables())
            self.reset_env()
            self.fst = codeGenerator.get_fst()
            self.extract_data_from_model()
            return self.fst.dumps()
        except Exception as e:
            self.restore_model(oldFST)
            raise Exception(f"Error saving the model\n{e}") from e


    def reload_model(self):
        """Rebuilds the model from the loaded script, as loading it does, so a run starts from
        fresh objects (no results or state left over from an earlier run)."""
        fst = self.fst
        self.reset_env()
        self.fst = fst
        self.extract_data_from_model()


    def apply_edits(self, edits):
        """Writes the changes made in the app into the loaded script and rebuilds the model from
        it. Returns the new source, for the caller to save. If the edited script doesn't build,
        the previous model is restored and the error raised, so the file is never written then.

        edits: parameter changes, {"node", "param", "value"}, written into the call that creates
        each component (see scriptEditor.py), and additions, {"add": "node", "kind", "node"} or
        {"add": "link", "link"}, written as new lines (see add_to_script). Changes that can't be
        written line by line ({"remove": "node" | "link", ...}, {"move": "node", ...}, or
        {"rewrite": True} to ask for it) rewrite the whole script instead (see rewrite)."""
        if any("remove" in e or "move" in e or e.get("rewrite") for e in edits):
            return self.rewrite(edits)
        old_fst = self.fst
        components = self.script_components()
        changes = [e for e in edits if "add" not in e]
        additions = [e for e in edits if "add" in e]
        # An addition already in the script was written by an earlier Run whose results never
        # made it back to the app (e.g. the run failed), so the app still has it as new: only its
        # values may have changed since. (The app gives new layers names no other component has,
        # and new links ids, which the projections written for them are named after.) Values are
        # written the way the lines were, so writing them again changes nothing; empty ones were
        # left out of the line (or given a required default), so they're left alone.
        new_nodes = []
        for addition in additions:
            node = addition.get("node") if addition["add"] == "node" else None
            if node is not None and str(node.get("name")) in components:
                values = {param: PythonNode.extract_param(None, value)
                          for param, value in node.get("class_inputs", {}).items()
                          if param not in ("pnlClass", "Loggables")}
                changes += [{"node": str(node["name"]), "param": param, "value": value}
                            for param, value in values.items() if value != ""]
            elif node is not None:
                new_nodes.append(addition)
        new_links = [a for a in additions if a["add"] == "link" and not self.link_written(a["link"])]
        source = apply_parameter_edits(old_fst.dumps(), changes, components, self.localvars)
        if new_nodes or new_links:
            try:
                source = self.add_to_script(source, new_nodes, new_links)
            except ScriptEditError as e:
                # The app then offers to regenerate the script instead (see Layout.js).
                raise ScriptEditError(f"{CANT_ADD_LINES} {e}") from e
        try:
            self.reset_env()
            self.fst = RedBaron(source)
            self.extract_data_from_model()
            for addition in new_nodes:
                name = str(addition["node"]["name"])
                if name not in self.script_components():
                    raise ScriptEditError(f"{CANT_ADD_LINES} '{name}' isn't in the model after adding it")
            for addition in new_links:
                if not self.link_written(addition["link"]):
                    link = addition["link"]
                    raise ScriptEditError(f"{CANT_ADD_LINES} the link from '{link['source']}' to "
                                          f"'{link['target']}' isn't in the model after adding it")
        except ScriptEditError:
            self.restore_model(old_fst)
            raise
        except Exception as e:
            self.restore_model(old_fst)
            raise Exception(f"The model doesn't build with these changes: {e}") from e
        return source

    def rewrite(self, edits):
        """Makes the changes to the live model and has PsyNeuLink write the script for it (see
        scriptRewrite.py): values are written into the script first, then the model is built,
        layers and links are added, moved and removed in it, and it's exported. Returns the new
        source, which builds the same model (checked); otherwise nothing changes and
        ScriptEditError says why."""
        old_fst = self.fst
        # What the user could add to the script instead, if PsyNeuLink can't rewrite it (from the
        # script's own variables, before the model is rebuilt).
        instead = self.lines_for(edits)

        def cant_rewrite(reason):
            return ScriptEditError(CANT_REWRITE + " " + json.dumps({"reason": reason, "instead": instead}))

        try:
            changes = [e for e in edits if "param" in e]
            source = apply_parameter_edits(old_fst.dumps(), changes, self.script_components(), self.localvars)
            # Built afresh and exported once: PsyNeuLink 0.21.1 writes a broken script for a model
            # it has serialized before (json_summary, which loading reads, does), referring to
            # input ports the new script doesn't have.
            self.reset_env()
            self.fst = RedBaron(source)
            self.execute_script()

            additions = [e for e in edits if "add" in e]
            new_nodes = [a for a in additions if a["add"] == "node" and str(a["node"]["name"]) not in self.script_components()]
            new_links = [a for a in additions if a["add"] == "link" and not self.link_written(a["link"])]
            if new_nodes or new_links:
                lines, _ = self.addition_lines(source, new_nodes, new_links, self.name_every_component())
                exec("\n".join(lines), self.globalvars, self.localvars)

            removed = set()
            for edit in edits:
                if edit.get("move") == "node":
                    self.move_node(edit)
                elif edit.get("remove") == "node":
                    removed.add(str(edit["node"]["name"]))
                    self.remove_node(str(edit["node"]["name"]))
            for edit in edits:
                if edit.get("remove") == "link" and not {str(edit["link"].get("source")), str(edit["link"].get("target"))} & removed:
                    self.remove_link(edit["link"])

            compositions = top_level(self.all_compositions())
            standalone = self.standalone_mechanisms(exclude=removed)
            expected = describe(self.all_compositions(), standalone)
            script = export_script(compositions, standalone)
            inputs = input_layer_names(compositions)
            expected_results = trial_results(compositions, inputs)

            self.reset_env()
            self.fst = RedBaron(script)
            try:
                self.extract_data_from_model()
            except Exception as e:
                # PsyNeuLink's exporter doesn't cover every model: for some, the script it writes
                # doesn't build (e.g. a Stability output port, a custom function on an output port,
                # an ObjectiveMechanism built inline), even with nothing changed.
                raise cant_rewrite(f"The script PsyNeuLink writes for this model doesn't build: {e}") from e
            problem = differences(expected, describe(self.all_compositions(), self.standalone_mechanisms())) or \
                results_differ(expected_results, trial_results(top_level(self.all_compositions()), inputs))
            # The checks ran the new model: build it again, so runs start fresh.
            self.reload_model()
            if problem:
                raise cant_rewrite(f"The script PsyNeuLink writes for this model isn't the same model: {problem}")
        except ScriptEditError:
            self.restore_model(old_fst)
            raise
        except Exception as e:
            self.restore_model(old_fst)
            raise Exception(f"The model can't be rewritten with these changes: {e}") from e
        return script

    def all_compositions(self):
        """Every composition in the model: those in the script's variables and those inside them."""
        found, stack = [], [c for c in self.script_components().values() if isinstance(c, pnl.Composition)]
        while stack:
            composition = stack.pop()
            if any(composition is f for f in found):
                continue
            found.append(composition)
            stack.extend(n for n in composition.nodes if isinstance(n, pnl.Composition))
        return found

    def standalone_mechanisms(self, exclude=()):
        """The script's layers that aren't in any composition."""
        members = [n for c in self.all_compositions() for n in c.nodes]
        return [m for name, m in self.script_components().items()
                if isinstance(m, pnl.Mechanism) and name not in exclude
                and not isinstance(m, pnl.CompositionInterfaceMechanism)
                and not any(m is n for n in members)]

    def name_every_component(self):
        """{name: variable} for every component in the model. Those the script didn't assign to a
        variable (e.g. made inside a composition's call) get one in the model's namespace, so
        lines added to the live model can refer to them."""
        variables = self.script_variables()
        for composition in self.all_compositions():
            for component in [composition] + list(composition.nodes):
                name = str(component.name)
                if name not in variables:
                    variable = "_pnlv_" + VariableNames.from_name(name)
                    self.localvars[variable] = component
                    variables[name] = variable
        return variables

    def component_named(self, name):
        for composition in self.all_compositions():
            if str(composition.name) == name:
                return composition
            for node in composition.nodes:
                if str(node.name) == name:
                    return node
        return self.script_components().get(name)

    def lines_for(self, edits):
        """Lines that make the structural changes in edits (layers moved or removed, links
        removed), using the script's variables, for the user to add to the script themselves when
        PsyNeuLink can't rewrite it: e.g. Bidirectional_Stroop.remove_node(task_input_layer). A
        change whose components the script doesn't store in variables gets no line."""
        variables = self.script_variables()
        lines = []
        for edit in edits:
            if edit.get("move") == "node":
                layer = variables.get(str(edit["node"]["name"]))
                old = variables.get(str(edit["from"])) if edit.get("from") else None
                new = variables.get(str(edit["to"])) if edit.get("to") else None
                if layer and old:
                    lines.append(f"{old}.remove_node({layer})")
                if layer and new:
                    lines.append(f"{new}.add_node({layer})")
            elif edit.get("remove") == "node":
                name = str(edit["node"]["name"])
                layer = variables.get(name)
                composition = variables.get(self.composition_of(self.component_named(name)) or "")
                if layer and composition:
                    lines.append(f"{composition}.remove_node({layer})")
            elif edit.get("remove") == "link":
                sender = self.component_named(str(edit["link"].get("source")))
                receiver = self.component_named(str(edit["link"].get("target")))
                for composition in self.all_compositions():
                    for projection in composition.projections:
                        if getattr(projection.sender, "owner", None) is sender and \
                                getattr(projection.receiver, "owner", None) is receiver:
                            link = variables.get(str(projection.name))
                            owner = variables.get(str(composition.name))
                            source, target = variables.get(str(sender.name)), variables.get(str(receiver.name))
                            if owner and link:
                                lines.append(f"{owner}.remove_projection({link})")
                            elif owner and source and target:
                                # Made by a pathway, so not in a variable of its own.
                                lines.append(f"{owner}.remove_projection(next(p for p in {owner}.projections "
                                             f"if p.sender.owner is {source} and p.receiver.owner is {target}))")
        return lines

    def move_node(self, edit):
        """Takes a layer out of the composition it was in ("from") and puts it in "to" (either may
        be None: not in a composition). Its links in the old composition go with it."""
        node = self.component_named(str(edit["node"]["name"]))
        if node is None:
            raise ScriptEditError(f"Can't find '{edit['node']['name']}' in the model")
        old = self.component_named(str(edit["from"])) if edit.get("from") else None
        new = self.component_named(str(edit["to"])) if edit.get("to") else None
        if old is not None and node in old.nodes:
            old.remove_node(node)
        if new is not None and node not in new.nodes:
            new.add_node(node)

    def remove_node(self, name):
        node = self.component_named(name)
        for composition in self.all_compositions():
            if node is not None and node in composition.nodes:
                composition.remove_node(node)

    def remove_link(self, link):
        """Removes the projections from the link's source layer to its target layer."""
        sender = self.component_named(str(link.get("source")))
        receiver = self.component_named(str(link.get("target")))
        for composition in self.all_compositions():
            for projection in list(composition.projections):
                if getattr(projection.sender, "owner", None) is sender and getattr(projection.receiver, "owner", None) is receiver:
                    composition.remove_projection(projection)

    def script_components(self):
        """{name: component} for every component the script assigned to a variable."""
        components = {}
        for value in (self.localvars.values() if isinstance(self.localvars, dict) else []):
            if hasattr(value, "componentType"):
                components.setdefault(str(value.name), value)
        return components

    def composition_of(self, component):
        """The name of the composition that has component as one of its nodes, if any."""
        for name, composition in self.script_components().items():
            if isinstance(composition, pnl.Composition) and component in composition.nodes:
                return name
        return None

    @staticmethod
    def link_name(link):
        """The name the projection written for a link added in the app gets: "TASK to Extra"."""
        return f"{link.get('source')} to {link.get('target')}"

    def link_written(self, link):
        """Whether the script has the projection written for the app's link: named after it
        (link_name, or the app's id for the link, as earlier versions named it), from its source
        layer to its target layer."""
        components = self.script_components()
        for name in (self.link_name(link), link.get("name"), link.get("id")):
            projection = components.get(str(name)) if name else None
            if (projection is not None
                    and str(getattr(getattr(getattr(projection, "sender", None), "owner", None), "name", None)) == str(link.get("source"))
                    and str(getattr(getattr(getattr(projection, "receiver", None), "owner", None), "name", None)) == str(link.get("target"))):
                return True
        return False

    def add_to_script(self, source, new_nodes, new_links):
        """source with lines that create the new components and links, placed after the model
        is built (see scriptEditor.insert_lines)."""
        lines, refers_to = self.addition_lines(source, new_nodes, new_links, self.script_variables())
        return insert_lines(source, lines, refers_to, self.psyneulink_composition_manipulation_methods)

    def addition_lines(self, source, new_nodes, new_links, variables):
        """(lines, variables they refer to): the lines that create the new components and links,
        generated the same way as a whole new script (codeGenerator.py), using variables
        ({component name: variable}) for what the model already has. Links connect layers, not
        the ports the app shows for them: the app names a loaded layer's ports after its links,
        not after PsyNeuLink's ports."""
        new_names = {str(a["node"]["name"]) for a in new_nodes}
        generated = {PNLTypes.COMPOSITIONS.value: [], PNLTypes.PROJECTIONS.value: []}
        refers_to = set()

        def existing(name):
            if name not in variables:
                raise ScriptEditError(f"'{name}' isn't assigned to a variable in the script, so it can't be referred to")
            refers_to.add(variables[name])

        for addition in new_nodes:
            node = addition["node"]
            kind = addition.get("kind") or node.get("class_inputs", {}).get("pnlClass")
            kind = PNLTypes.COMPOSITIONS.value if "Composition" in str(kind) else kind
            generated.setdefault(kind, []).append(node)
            parent = (node.get("graphPath") or [])[-2:-1]
            if parent and parent[0] not in new_names:
                existing(parent[0])
        for addition in new_links:
            link = addition["link"]
            for end in (str(link.get("source")), str(link.get("target"))):
                if end in new_names:
                    continue
                component = self.script_components().get(end)
                if not isinstance(component, pnl.Mechanism):
                    raise ScriptEditError(f"Links can only be added between layers ('{end}')")
                existing(end)
                kind = type(component).__name__
                parent = self.composition_of(component)
                if parent is not None:
                    existing(parent)
                if not any(n.get("name") == end for n in generated.get(kind, [])):
                    # Only there to be referred to: no ports, so the link connects the layer.
                    generated.setdefault(kind, []).append(
                        {"id": end, "name": end, "graphPath": ([parent] if parent else []) + [end],
                         "class_inputs": {"pnlClass": kind}, "ports": []})
            generated[PNLTypes.PROJECTIONS.value].append({**link, "name": self.link_name(link)})
        lines = CodeGenerator(generated, variables=variables, reserved=script_names(source),
                              only=new_names | {self.link_name(a["link"]) for a in new_links}).get_lines()
        # The lines say pnl.TransferMechanism(...): import psyneulink as pnl, unless the script did.
        if self.localvars.get("pnl") is not pnl:
            if "pnl" in script_names(source):
                raise ScriptEditError("the script uses the name 'pnl' for something other than psyneulink")
            lines = ["import psyneulink as pnl"] + lines
        return lines, refers_to


    def apply_log_conditions(self, modelJson):
        """Turns on the logging the user chose in the app (each node's Loggables) on the
        model's mechanisms, which updateModel otherwise does by writing it into the code."""
        for nodes in (modelJson or {}).values():
            for node in nodes if isinstance(nodes, list) else []:
                loggables = node.get('class_inputs', {}).get('Loggables') if isinstance(node, dict) else None
                mechanism = self.find_component(node.get('id', ''), PNLTypes.MECHANISMS.value) if loggables else None
                if mechanism is None:
                    continue
                for loggable, condition in loggables.items():
                    if condition != 'OFF':
                        try:
                            mechanism.set_log_conditions(loggable)
                        except Exception as e:
                            pnls_utils.logError(f"Could not log {loggable} of {mechanism.name}: {e}")


    def restore_model(self, oldFST):
        """After a failed update, load the previous model again so the app keeps working with it."""
        self.reset_env()
        if oldFST is None:
            return
        try:
            self.fst = oldFST
            self.extract_data_from_model()
        except Exception as e:
            pnls_utils.logError(f"Could not restore the previous model: {e}")


    def get_input_object(self):
        return {}

    def find_component(self, name, kind):
        """The model's component called name (its PsyNeuLink name, as the app shows it), falling
        back to a Python variable of that name. The app identifies components by their name,
        which often differs from the script's variable, e.g. name='Bidirectional Stroop Model'
        for the variable Bidirectional_Stroop."""
        component = self.model_nodes[kind].get(name)
        if component is None and name in self.localvars and hasattr(self.localvars[name], "componentType"):
            component = self.localvars[name]
        return component

    def run_model(self, target, inputs, model=None):
        all_results = {}
        all_results['raw_output'] = []
        composition = self.find_component(target, PNLTypes.COMPOSITIONS.value)
        if composition is None:
            raise Exception(f"Can't run '{target}': no composition with that name in the model. "
                            "Execution for non-composition targets is not yet supported")
        composition.run(inputs=inputs)
        all_results['target'] = str(composition.name)
        all_results['raw_output'].append("Results = " + str(composition.results))
        all_results['results'] = self.parse_results(composition, inputs)
        all_results['logs'] = {}
        for innerType in (model or {}):
            for node in model[innerType]:
                if not isinstance(node, dict) or 'id' not in node:
                    continue
                mechanism = self.find_component(node['id'], PNLTypes.MECHANISMS.value)
                if mechanism is None or 'Loggables' not in node.get('class_inputs', {}):
                    continue
                for loggable in mechanism.loggable_items:
                    if mechanism.loggable_items[loggable] != 'OFF':
                        all_results['logs'].setdefault(node['id'], {})
                        jsonArray = []
                        csv_result = mechanism.log.csv(entries=loggable)
                        all_results['raw_output'].append("Log condition: " + str(loggable))
                        all_results['raw_output'].append(str(csv_result))
                        buffer = StringIO(csv_result)
                        reader = csv.reader(buffer)
                        for row in reader:
                            jsonArray.append(row)
                        all_results['logs'][node['id']][loggable] = self.parse_loggable_results(jsonArray, loggable, target)
        return all_results

    def parse_loggable_results(self, results, loggable, parent):
        plotting_key = 'Trial'
        key_index = None
        loggable_index = None
        start_parsing = False
        processed_results = {
            'id': str(loggable) + " log entries",
            'name': str(loggable) + " log entries",
            'info': []
        }
        for row in results:
            if start_parsing is False:
                if parent == self.cleanup_loggable(row[0]):
                    for i,s in enumerate(row):
                        if self.cleanup_loggable(s) == plotting_key:
                            key_index = i
                        if self.cleanup_loggable(s) == loggable:
                            loggable_index = i
                    start_parsing = True
                    if key_index is None or loggable_index is None:
                        raise Exception("Error: unable to parse loggable results for " + str(loggable) + " in " + str(results))
            elif row and self.cleanup_loggable(row[0]) != '':
                # Another execution context's entries: e.g. values set outside a run, which
                # PsyNeuLink logs under 'None' (Nieuwenhuis et al. 2005 sets each layer's starting
                # output values with logging on). Only the run's entries are plotted.
                start_parsing = parent == self.cleanup_loggable(row[0])
            else:
                key = None
                value = None
                for i,s in enumerate(row):
                    if i == key_index:
                        key = self.cleanup_loggable(s)
                    elif i == loggable_index:
                        value = self.cleanup_loggable(s)
                if key is not None and value is not None:
                    processed_results['info'].append({
                        'x': key,
                        'y': value,
                        'text': str(plotting_key) + " / x" + " = " + str(key) + ", " + str(loggable) + " / y = " + str(value)
                    })
                else:
                    raise Exception("Error: unable to parse loggable results for " + str(loggable) + " in " + str(results))
        return processed_results

    def cleanup_loggable(self, loggable):
        return loggable.replace(" '", "").replace("'", "")

    def parse_results(self, composition, inputs):
        """The composition's results as series for the Visualise view: one per output, or one per
        unit of an output with several units (e.g. RESPONSE [0], RESPONSE [1]), each with one
        point per trial."""
        target = str(composition.name)
        results = self.check_array(composition.results)
        output_names = self.output_names(composition)
        series = {}
        for trial, outputs in enumerate(results):
            for index, value in enumerate(outputs):
                values = np.ravel(np.asarray(value, dtype=float)).tolist()
                label = self.output_label(output_names, index)
                for unit, number in enumerate(values):
                    name = f"{target} results: {label}" + (f" [{unit}]" if len(values) > 1 else "")
                    if name not in series:
                        series[name] = {'id': name, 'name': name, 'info': []}
                    series[name]['info'].append({
                        'x': trial,
                        'y': number,
                        'text': f"trial {trial}, input = {self.trial_input(inputs, trial)}, output = {number}",
                    })
        return list(series.values())

    def output_names(self, composition):
        """Names for the composition's outputs, in the order of its results: the output node's
        name, plus the port's name when that node has more than one output port."""
        names = []
        try:
            by_cim_port = {cim_out: node_port for node_port, (_, cim_out) in composition.output_CIM_ports.items()}
            for cim_port in composition.output_CIM.output_ports:
                node_port = by_cim_port.get(cim_port)
                if node_port is None:
                    names.append(str(cim_port.name))
                elif len(node_port.owner.output_ports) > 1:
                    names.append(f"{node_port.owner.name} {node_port.name}")
                else:
                    names.append(str(node_port.owner.name))
        except Exception:
            pass
        return names

    def output_label(self, output_names, index):
        return output_names[index] if index < len(output_names) else str(index + 1)

    def trial_input(self, inputs, trial):
        """What was given as input on a trial, for the chart's hover text. Inputs are a list
        (one entry per trial) or a dict {input node: value or list of values}."""
        try:
            if isinstance(inputs, dict):
                return {str(getattr(k, "name", k)): v for k, v in inputs.items()}
            return inputs[trial] if trial < len(inputs) else ""
        except Exception:
            return ""

    def extract_primitive(self, item):
        if isinstance(item, list) and len(item) == 1:
            return self.extract_primitive(item[0])
        elif isinstance(item, np.ndarray) and item.size == 1:
            return self.extract_primitive(item.tolist()[0])
        elif isinstance(item, str) or isinstance(item, int) or isinstance(item, float):
            return item
        else:
            raise Exception("Error: unable to extract primitive from " + str(item))

    def check_array(self, array):
        if isinstance(array, list):
            for i,s in enumerate(array):
                array[i] = self.check_array(array[i])
            return array
        elif isinstance(array, np.ndarray):
            array = array.tolist()
            for i,s in enumerate(array):
                array[i] = self.check_array(array[i])
            return array
        else:
            return array
