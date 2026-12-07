"""Writes parameter changes made in the app into the model's script, one argument at a time.

The app's own copy of a model leaves out much of what a script says (weights, functions, the
script's variables and helper code), so the model is never regenerated from it. Instead, each
changed parameter is written into the call that creates its component, e.g. changing RESPONSE's
integration_rate to 0.2 turns

    response_layer = pnl.RecurrentTransferMechanism(..., integration_rate=rate, ...)

into "integration_rate=0.2" in that call only. Everything else in the file stays byte for byte
as it was: the edits are spliced into the text at the positions Python's own parser (ast)
reports, so any formatting works (RedBaron can't edit argument lists spread over several lines).
"""
import ast


class ScriptEditError(Exception):
    pass


def to_source(param, value):
    """The Python source for a value from the app's properties panel, or None to remove it.
    The panel holds source text ("0.2", "pnl.Logistic(gain=2)"), booleans for switches, and
    "" for a cleared field."""
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return None
    if isinstance(value, bool):
        return "True" if value else "False"
    if isinstance(value, (int, float)):
        return repr(value)
    source = str(value).strip()
    try:
        ast.parse(source, mode="eval")
    except SyntaxError:
        raise ScriptEditError(f"{param}: '{source}' is not a valid Python value")
    return source


class _Text:
    """The script as bytes, addressed by ast positions (line numbers and UTF-8 byte columns)."""

    def __init__(self, source):
        self.data = source.encode("utf-8")
        self.line_starts = [0]
        for i, byte in enumerate(self.data):
            if byte == ord("\n"):
                self.line_starts.append(i + 1)

    def offset(self, line, column):
        return self.line_starts[line - 1] + column

    def start(self, node):
        return self.offset(node.lineno, node.col_offset)

    def end(self, node):
        return self.offset(node.end_lineno, node.end_col_offset)


def _called_name(call):
    func = call.func
    return func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", "")


def _creating_call(tree, variables, class_name):
    """The call that creates a component assigned to one of variables at the top level of the
    script, e.g. the pnl.RecurrentTransferMechanism(...) in "response_layer = ...". If a
    variable is assigned more than once, the last assignment calling class_name wins."""
    candidates = []
    for statement in tree.body:
        if not isinstance(statement, ast.Assign) or not isinstance(statement.value, ast.Call):
            continue
        names = {t.id for t in statement.targets if isinstance(t, ast.Name)}
        if names & variables:
            candidates.append(statement.value)
    matching = [c for c in candidates if _called_name(c) == class_name] or candidates
    return matching[-1] if matching else None


def _edit_call(text, call, param, source, names=None):
    """One splice (start, end, replacement) that sets, adds or, with source None, removes the
    keyword argument param of call. None if there is nothing to do. names: every name of the
    parameter (see same_parameter); an argument under any of them is the one edited."""
    names = names or {param}
    keyword = next((k for k in call.keywords if k.arg in names), None)
    if keyword is not None and source is not None:
        return (text.start(keyword.value), text.end(keyword.value), source.encode("utf-8"))

    arguments = sorted(list(call.args) + list(call.keywords), key=lambda n: (n.lineno, n.col_offset))
    call_end = text.end(call) - 1            # the closing parenthesis
    if keyword is not None:                  # remove it
        position = arguments.index(keyword)
        start = text.start(keyword)
        if position + 1 < len(arguments):    # up to the next argument
            return (start, text.start(arguments[position + 1]), b"")
        if position > 0:                     # last one: from the end of the previous argument
            previous_end = text.end(arguments[position - 1])
            tail = text.data[text.end(keyword):call_end]
            trailing_comma = b"," if tail.strip().startswith(b",") else b""
            return (previous_end, text.end(keyword) + (tail.index(b",") + 1 if trailing_comma else 0),
                    trailing_comma)
        return (start, call_end, b"")        # the only argument
    if source is None:
        return None

    addition = f"{param}={source}".encode("utf-8")
    if not arguments:
        return (call_end, call_end, addition)
    last = arguments[-1]
    last_end = text.end(last)
    between = text.data[last_end:call_end]
    if last.lineno != call.lineno:
        # One argument per line: add a line, indented like the last argument.
        line_start = text.line_starts[last.lineno - 1]
        indent = text.data[line_start:text.start(last)]
        indent = indent[:len(indent) - len(indent.lstrip())]
        if between.strip().startswith(b","):  # keeps the script's trailing comma style
            comma_end = last_end + between.index(b",") + 1
            return (comma_end, comma_end, b"\n" + indent + addition + b",")
        return (last_end, last_end, b",\n" + indent + addition)
    return (last_end, last_end, b", " + addition)


def same_parameter(component, param):
    """Every name PsyNeuLink gives the parameter param of component: some have aliases, e.g. an
    LCAMechanism's auto is also self_excitation, and its integration_rate is also leak. The app
    shows each name as a field of its own, so a script may set one and the app change another;
    writing both makes PsyNeuLink refuse ("Both self_excitation and auto are specified")."""
    try:
        parameter = getattr(component.parameters, param)
    except Exception:
        return {param}
    source = getattr(parameter, "source", None) or parameter
    return {param, source.name, *(getattr(source, "aliases", None) or [])}


def apply_parameter_edits(source, edits, components, namespace):
    """Returns source with edits written in.

    edits: [{"node": component name, "param": parameter, "value": new value from the panel}]
    components: {component name: the live PsyNeuLink object}
    namespace: the variables the script defined, to find which one holds each component
    """
    for edit in edits:
        name, param = edit["node"], edit["param"]
        component = components.get(name)
        if component is None:
            # components only has what the script stored in variables: this one was built inside
            # another call (e.g. objective_mechanism=pnl.ObjectiveMechanism(...)).
            raise ScriptEditError(f"'{name}' isn't stored in a variable in your script (it's made inside "
                                  f"another call), so its {param} can't be written into the script")
        variables = {var for var, value in namespace.items() if value is component}
        # Re-parse after every edit: each one moves the positions of what follows.
        text = _Text(source)
        call = _creating_call(ast.parse(source), variables, type(component).__name__)
        if call is None:
            raise ScriptEditError(
                f"Can't find where the script creates '{name}', so its {param} can't be changed there")
        splice = _edit_call(text, call, param, to_source(param, edit["value"]), same_parameter(component, param))
        if splice is not None:
            start, end, replacement = splice
            source = (text.data[:start] + replacement + text.data[end:]).decode("utf-8")
    return source


# Adding to a script ----------------------------------------------------------------------------
# Layers and links added in the app are written into the script as new lines, e.g.
#
#     # Added in PsyNeuLink Viewer
#     TransferMechanism1 = pnl.TransferMechanism(name = 'TransferMechanism1', ...)
#     Bidirectional_Stroop.add_node(TransferMechanism1)
#
# placed right after the last top-level line that builds what they refer to (creates the
# composition or a layer they link to, or adds to the composition), so before any code that runs
# or plots the model. The rest of the file stays byte for byte as it was. When that spot isn't
# clear, e.g. a layer is made inside a function or a loop, nothing is written (ScriptEditError).

ADDED_HEADER = "# Added in PsyNeuLink Viewer"
# Starts the message when additions can't be written as new lines: the app looks for it to offer
# regenerating the script instead (CANT_ADD_LINES in src/constants.ts).
CANT_ADD_LINES = "Can't add these to the script line by line:"
# Starts the message when PsyNeuLink can't rewrite the script for a change (see parser.rewrite),
# followed by JSON: {"reason": PsyNeuLink's error or what would change, "instead": lines the user
# could add to the script to make the change themselves}. The app shows it as a short explanation
# (CANT_REWRITE in src/constants.ts, ErrorDialog.js).
CANT_REWRITE = "Can't save this change to your script:"


def _stored_names(node):
    """The names a statement assigns, not counting those local to functions it defines."""
    names = set()
    stack = [node]
    while stack:
        current = stack.pop()
        if isinstance(current, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(current.name)
            continue
        if isinstance(current, ast.Lambda):
            continue
        if isinstance(current, ast.Name) and isinstance(current.ctx, (ast.Store, ast.Del)):
            names.add(current.id)
        elif isinstance(current, ast.alias):
            names.add((current.asname or current.name).split(".")[0])
        stack.extend(ast.iter_child_nodes(current))
    return names


def _builds_on(statement, variables, methods):
    """Whether statement is a call like comp.add_node(...) on one of variables."""
    if not isinstance(statement, ast.Expr) or not isinstance(statement.value, ast.Call):
        return False
    func = statement.value.func
    return (isinstance(func, ast.Attribute) and func.attr in methods
            and isinstance(func.value, ast.Name) and func.value.id in variables)


def script_names(source):
    """Every name the script uses or assigns anywhere, for new variables to keep clear of."""
    nodes = list(ast.walk(ast.parse(source)))
    return {n.id for n in nodes if isinstance(n, ast.Name)} | {n.arg for n in nodes if isinstance(n, ast.arg)} | \
        {(n.asname or n.name).split(".")[0] for n in nodes if isinstance(n, ast.alias)}


def insert_lines(source, lines, refers_to, methods):
    """Returns source with lines added after the last top-level statement that assigns one of
    refers_to (the variables the lines use) or builds on one (a call to one of methods, like
    add_node). Raises ScriptEditError if one of refers_to is assigned anywhere but in a plain
    top-level statement, since then where (or whether) it exists isn't clear."""
    tree = ast.parse(source)
    anchor = None
    for statement in tree.body:
        stored = _stored_names(statement) & refers_to
        if stored and not isinstance(statement, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            raise ScriptEditError(
                f"'{sorted(stored)[0]}' is set inside a block of code (a loop, a function, an if...), "
                "so it isn't clear where to add to it")
        if stored or _builds_on(statement, refers_to, methods):
            anchor = statement
    if refers_to and anchor is None:
        raise ScriptEditError(f"Can't find where the script creates '{sorted(refers_to)[0]}'")
    text = _Text(source)
    if anchor is None:
        position = len(text.data)
    else:
        line = anchor.end_lineno            # the line after the statement (and any comment on it)
        position = text.line_starts[line] if line < len(text.line_starts) else len(text.data)
    before, after = text.data[:position], text.data[position:]
    block = "\n".join([ADDED_HEADER] + list(lines)) + "\n"
    # A blank line before and after, as a section of its own.
    if before and not before.endswith(b"\n"):
        block = "\n\n" + block
    elif before and not before.endswith(b"\n\n"):
        block = "\n" + block
    if after.strip() and not after.startswith(b"\n"):
        block += "\n"
    return (before + block.encode("utf-8") + after).decode("utf-8")
