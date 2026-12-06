import keyword
import re

import psyneulink as pnl

from utils import PNLTypes, PNLPortTypes


class VariableNames:
    """The Python variable each component gets in generated code.

    Components are identified by their name, which needn't be a valid variable name ("WORDS
    HIDDEN", "ProcessingMechanism-0", "2nd layer"). A variable the loaded script already used for
    a component is kept (preferred: {name: variable}); otherwise the name is converted the way
    PsyNeuLink does (anything but letters, digits and _ becomes _, and a leading digit gets a
    leading _). Python keywords and the names the generated script itself relies on (pnl, np,
    psyneulink) are avoided, and a name that converts to a variable already in use gets a
    suffix (_2, _3, ...), so two components never share one."""

    RESERVED = set(keyword.kwlist) | {"pnl", "np", "psyneulink"}

    def __init__(self, preferred=None, reserved=()):
        # reserved: other names to keep clear of, e.g. every name a script uses when lines are
        # added to it (a new layer mustn't overwrite one of its variables).
        self.preferred = preferred or {}
        self.by_name = {}
        self.taken = set(self.RESERVED)
        self.reserved = set(reserved) - set(self.preferred.values())

    @staticmethod
    def from_name(name):
        variable = re.sub(r"[^a-zA-Z0-9_]", "_", re.sub(r"^([^a-zA-Z_])", r"_\1", str(name)))
        return variable or "_"

    def __call__(self, name):
        name = str(name)
        if name not in self.by_name:
            variable = self.preferred.get(name)
            if not (variable and variable.isidentifier() and variable not in self.taken):
                variable = self.from_name(name)
            base, n = variable, 2
            while variable in self.taken or variable in self.reserved:
                variable, n = f"{base}_{n}", n + 1
            self.taken.add(variable)
            self.by_name[name] = variable
        return self.by_name[name]


class CodeGenerator:
    def __init__(self, serialisedModel, fst=None, oldFST=None, comments=[], assigns=None, variables=None,
                 reserved=(), only=None):
        # variables: {component name: the variable the loaded script used for it}, kept as is.
        # only: the names of the components to write code for (None: all of them); the others are
        # only there to be referred to, e.g. the existing layers a new link connects.
        PythonNode.names = VariableNames(variables, reserved)
        self.only = only
        self.fst = fst
        self.prevFST = oldFST
        self.comments = comments
        self.all_assigns = assigns
        self.serialisedCompositions = serialisedModel[PNLTypes.COMPOSITIONS.value]
        del serialisedModel[PNLTypes.COMPOSITIONS.value]
        self.serialisedProjections = serialisedModel[PNLTypes.PROJECTIONS.value]
        del serialisedModel[PNLTypes.PROJECTIONS.value]
        self.serialisedMechanisms = serialisedModel
        self.mechanisms = []
        self.projections = []
        self.compositions = []
        self.instructions = []
        self.generate_model_source()

    def get_fst(self):
        return self.fst

    def generate_model_source(self):
        self.consume_compositions()
        self.consume_mechanisms()
        self.consume_projections()
        self.fill_instructions()
        self.build_model()
        if self.fst is not None:
            self.populate_fst()

    def writes(self, node):
        return self.only is None or node.get_name() in self.only

    def get_lines(self):
        """The generated code, one statement per line, without the blank lines between parts."""
        return [i for i in self.instructions if i.strip()]

    def populate_fst(self):
        src_index = len(self.fst.node_list)
        self.fst.insert(src_index, "from psyneulink import *")
        for instruction in self.instructions:
            src_index += 1
            self.fst.insert(src_index, instruction)
        for comment in self.comments:
            src_index += 1
            self.fst.insert(src_index, comment.dumps())

    def fill_instructions(self):
        self.add_new_lines()
        for mechanism in filter(self.writes, self.mechanisms):
            if len(mechanism.get_pre_src_instructions()) > 0:
                self.instructions.extend(mechanism.get_pre_src_instructions())
            self.instructions.append(mechanism.get_python_src())
            if len(mechanism.get_post_src_instructions()) > 0:
                self.instructions.extend(mechanism.get_post_src_instructions())
        for projection in filter(self.writes, self.projections):
            if len(projection.get_pre_src_instructions()) > 0:
                self.instructions.extend(projection.get_pre_src_instructions())
            self.instructions.append(projection.get_python_src())
            if len(projection.get_post_src_instructions()) > 0:
                self.instructions.extend(projection.get_post_src_instructions())
        for composition in filter(self.writes, self.compositions):
            if len(composition.get_pre_src_instructions()) > 0:
                self.instructions.extend(composition.get_pre_src_instructions())
            self.instructions.append(composition.get_python_src())

    def add_new_lines(self):
        self.instructions.extend(["\n"])

    def build_model(self):
        self.add_new_lines()
        for mechanism in filter(self.writes, self.mechanisms):
            if mechanism.get_parent() is not None:
                self.instructions.append(
                    PythonNode.names(mechanism.get_parent()) + ".add_node(" + mechanism.get_variable() + ")"
                )
        self.add_new_lines()
        for projection in filter(self.writes, self.projections):
            if projection.get_parent() is not None:
                self.instructions.append(
                    PythonNode.names(projection.get_parent())
                    + ".add_projection("
                    + projection.get_variable()
                    + ")"
                )
        self.add_new_lines()
        for composition in filter(self.writes, self.compositions):
            if composition.get_parent() is not None:
                self.instructions.append(
                    PythonNode.names(composition.get_parent())
                    + ".add_node("
                    + composition.get_variable()
                    + ")"
                )
        self.add_new_lines()
        for composition in filter(self.writes, self.compositions):
            if len(composition.get_post_src_instructions()) > 0:
                self.instructions.extend(composition.get_post_src_instructions())

    def consume_compositions(self):
        for node in self.serialisedCompositions:
            self.compositions.append(
                PythonComposition(node, PNLTypes.COMPOSITIONS.value)
            )

    def consume_projections(self):
        for node in self.serialisedProjections:
            self.projections.append(
                PythonProjection(node, PNLTypes.PROJECTIONS.value, self.mechanisms)
            )

    def consume_mechanisms(self):
        allMechanismClasses = list(self.serialisedMechanisms.keys())
        for mechanismClass in allMechanismClasses:
            for node in self.serialisedMechanisms[mechanismClass]:
                self.mechanisms.append(PythonMechanism(node, mechanismClass))


class PythonNode:
    # The variable of each component, shared by all nodes of one generation (see CodeGenerator).
    names = VariableNames()

    def __init__(self, node, pnlClass, params_to_skip=["pnlClass", "Loggables"]):
        self.node = node
        self.pnlClass = pnlClass
        self.nodeName = self.node["name"] if "name" in node else self.node["id"]
        self.params_to_skip = params_to_skip
        self.options = self.extract_options()
        self.pre_src_instructions = []
        self.post_src_instructions = []
        self.fill_pre_src_instructions()
        self.parent = self.compute_parent()
        self.pythonSrc = self.generate_python_src()
        self.fill_post_src_instructions()

    def extract_options(self):
        return list(self.node["class_inputs"].keys())

    def clean_trailing_comma(self, src):
        if src != "" and src[-2:] == ", ":
            return src[:-2]
        return src

    def get_variable(self):
        return PythonNode.names(self.nodeName)

    def generate_python_src(self):
        src = (
            self.get_variable()
            + " = "
            + "pnl."
            + self.pnlClass
            + "("
            + self.generate_params()
            + ")"
        )
        return src

    def fill_pre_src_instructions(self):
        pass

    def fill_post_src_instructions(self):
        if "Loggables" in self.node["class_inputs"]:
            for loggable in self.node["class_inputs"]["Loggables"]:
                if self.node["class_inputs"]["Loggables"][loggable] != "OFF":
                    self.post_src_instructions.append(
                        self.get_variable()
                        + ".log.set_log_conditions('"
                        + loggable
                        + "')"
                    )

    def get_post_src_instructions(self):
        return self.post_src_instructions

    def get_pre_src_instructions(self):
        return self.pre_src_instructions

    def extract_param(self, param):
        """The Python source for a value from the app's properties panel.

        The panel holds source text ("0.1", "pnl.Logistic(gain=2)"), numbers and booleans, but
        also plain text that PsyNeuLink gave as a value, e.g. a matrix's "HollowMatrix". Written
        as is, that text is an undefined name, so a bare name that isn't a Python keyword is
        written as a string ('HollowMatrix'), or, if psyneulink has it, as psyneulink's
        (pnl.SCALAR): a script the lines are added to may not import psyneulink's names."""
        try:
            if isinstance(param, bool):
                return str(param)
            if isinstance(param, (int, float)):
                return repr(param)
            if isinstance(param, str):
                text = param.strip()
                if text.isidentifier() and not keyword.iskeyword(text) and text not in ("True", "False", "None"):
                    return "pnl." + text if hasattr(pnl, text) else repr(text)
                return text
            return str(param)
        except Exception:
            return ''

    def generate_params(self):
        params_src = ""
        params = [a for a in self.options if a not in self.params_to_skip]
        for param in params:
            param_value = self.extract_param(self.node["class_inputs"][param])
            if param_value != "":
                params_src += param + " = " + param_value + ", "
        if "name" not in params:
            params_src += "name = " + repr(str(self.node["name"])) + ", "
        return params_src

    def compute_parent(self):
        try:
            return self.node["graphPath"][-2]
        except:
            return None

    def get_python_src(self):
        return self.pythonSrc

    def get_parent(self):
        return self.parent

    def get_name(self):
        return self.nodeName


# Mechanisms that don't take input_ports or output_ports as constructor arguments: the
# monitoring ones are defined by what they monitor ("must use 'monitor' instead"), and DDM by
# its input_format ("Only one of input_format and input_ports should be specified"), and
# ContrastiveHebbianMechanism makes its own output ports ("multiple values for 'output_ports'").
NO_PORT_ARGUMENTS = {"ObjectiveMechanism", "ComparatorMechanism", "PredictionErrorMechanism", "DDM",
                     "ContrastiveHebbianMechanism"}

# Constructor arguments PsyNeuLink requires, with the value written when the app has none.
# (ContrastiveHebbianMechanism fails to build unless all three sizes are given.)
REQUIRED_ARGUMENTS = {"ContrastiveHebbianMechanism": {"input_size": "1", "hidden_size": "1", "target_size": "1"}}


class PythonMechanism(PythonNode):
    def __init__(self, node, pnlClass):
        self.input_ports = []
        self.output_ports = []
        super(PythonMechanism, self).__init__(
            node, pnlClass, ["pnlClass", "Loggables", "ports", "graphPath"]
        )

    def fill_post_src_instructions(self):
        super().fill_post_src_instructions()

    def generate_params(self):
        params_src = super().generate_params()
        for argument, default in REQUIRED_ARGUMENTS.get(self.pnlClass, {}).items():
            if self.extract_param(self.node["class_inputs"].get(argument, "")) == "":
                params_src += argument + " = " + default + ", "
        if "ports" in self.node and self.pnlClass not in NO_PORT_ARGUMENTS:
            self.input_ports = [
                port
                for port in self.node["ports"]
                if port["type"] == PNLPortTypes.INPUT.value
            ]
            self.output_ports = [
                port
                for port in self.node["ports"]
                if port["type"] == PNLPortTypes.OUTPUT.value
            ]
            if len(self.output_ports) > 0:
                params_src += "output_ports = [" + self.generate_output_ports() + "], "
            if len(self.input_ports) > 0:
                params_src += "input_ports = [" + self.generate_input_ports() + "], "
        return self.clean_trailing_comma(params_src)

    def generate_input_ports(self):
        input_ports_src = ""
        for port in self.input_ports:
            input_ports_src += "'" + port["name"] + "', "
        return self.clean_trailing_comma(input_ports_src)

    def generate_output_ports(self):
        output_ports_src = ""
        for port in self.output_ports:
            output_ports_src += "'" + port["name"] + "', "
        return self.clean_trailing_comma(output_ports_src)


class PythonProjection(PythonNode):
    def __init__(self, node, pnlClass, mechanisms):
        self.sender = None
        self.receiver = None
        self.sender_port = None
        self.receiver_port = None
        self.mechanisms = mechanisms
        super(PythonProjection, self).__init__(node, pnlClass)

    def extract_options(self):
        return list()

    def fill_pre_src_instructions(self):
        self.sender = next(
            filter(lambda x: x.get_name() == self.node["source"], self.mechanisms), None
        )
        self.receiver = next(
            filter(lambda x: x.get_name() == self.node["target"], self.mechanisms), None
        )
        if (
            self.sender is not None
            and hasattr(self.sender, "output_ports")
            and len(self.sender.output_ports) > 1
        ):
            self.sender_port = next(
                filter(
                    lambda x: x["name"] == self.node["sourcePort"]["name"],
                    self.sender.output_ports,
                ),
                None,
            )
            if self.sender_port is not None:
                self.pre_src_instructions.append(
                    self.port_variable(self.sender_port)
                    + " = next(filter(lambda x: x.name == "
                    + repr(self.sender_port["name"])
                    + ", "
                    + self.sender.get_variable()
                    + ".ports()), None)"
                )
        if (
            self.receiver is not None
            and hasattr(self.receiver, "input_ports")
            and len(self.receiver.input_ports) > 1
        ):
            self.receiver_port = next(
                filter(
                    lambda x: x["name"] == self.node["targetPort"]["name"],
                    self.receiver.input_ports,
                ),
                None,
            )
            if self.receiver_port is not None:
                self.pre_src_instructions.append(
                    self.port_variable(self.receiver_port)
                    + " = next(filter(lambda x: x.name == "
                    + repr(self.receiver_port["name"])
                    + ", "
                    + self.receiver.get_variable()
                    + ".ports()), None)"
                )

    @staticmethod
    def port_variable(port):
        return PythonNode.names("port " + str(port["name"]))

    def generate_python_src(self):
        src = (
            self.get_variable()
            + " = "
            + "pnl.MappingProjection("
            + self.generate_params()
            + ")"
        )
        return src

    def generate_params(self):
        params_src = ""
        # check if sender is a port or the mechanism
        if self.sender_port is not None:
            params_src += "sender = " + self.port_variable(self.sender_port) + ", "
        else:
            params_src += "sender = " + self.sender.get_variable() + ", "
        # check if receiver is a port or the mechanism
        if self.receiver_port is not None:
            params_src += "receiver = " + self.port_variable(self.receiver_port) + ", "
        else:
            params_src += "receiver = " + self.receiver.get_variable() + ", "
        # return params with trailing comma removed
        if hasattr(self, "nodeName") and self.nodeName is not None:
            params_src += "name = " + repr(str(self.nodeName)) + ", "
        return self.clean_trailing_comma(params_src)

    def compute_parent(self):
        if self.sender is not None and self.sender.parent is not None:
            return self.sender.parent
        elif self.receiver is not None and self.receiver.parent is not None:
            return self.receiver.parent
        return None

    def fill_post_src_instructions(self):
        pass


class PythonComposition(PythonNode):
    def __init__(self, node, pnlClass):
        super(PythonComposition, self).__init__(
            node, pnlClass, ["pnlClass", "Loggables", "ports", "graphPath"]
        )

    def generate_params(self):
        params_src = super().generate_params()
        return self.clean_trailing_comma(params_src)
