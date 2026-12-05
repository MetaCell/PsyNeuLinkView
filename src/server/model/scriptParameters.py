"""The parameter values a model's script set, read from the live PsyNeuLink objects.

The viewer's properties panel used to read values out of PsyNeuLink's json_summary, which keeps
many of them somewhere else or not at all: a RecurrentTransferMechanism's integration_rate and
hetero come out as None, its function as the first internal function (not the Logistic the
script chose), and projections have no summary at all. The live objects have the real values,
and PsyNeuLink records which ones the script set (Parameter._user_specified), the same way in
0.15.3 and 0.21.1.

Only those values are sent, never PsyNeuLink's own defaults: the panel's values also go into the
code the viewer generates on Run and Update Model, so filling in defaults would change models.
Each value is a string of Python source, e.g. "0.1", "[[1.5, 0.0], [0.0, 1.5]]" or
"pnl.Logistic(x_0=4.0)". A value that can't be written as source is left out.
"""
import numpy as np

# Set by the script, but not something the properties panel edits: shapes and ports are shown
# by the diagram itself, and "variable" is the input template PsyNeuLink derives from them.
SKIP = {'variable', 'value', 'input_ports', 'output_ports', 'input_shapes', 'size', 'default_variable', 'name'}


def to_source(value, depth=0):
    """Python source for value, or None if it can't be written as source."""
    if depth > 2:
        return None
    if value is None or isinstance(value, (bool, np.bool_)):
        return repr(bool(value)) if value is not None else 'None'
    if isinstance(value, (int, float, np.integer, np.floating)):
        return repr(value.item() if isinstance(value, np.generic) else value)
    if isinstance(value, str):
        return repr(value)
    if isinstance(value, np.ndarray):
        if value.dtype == object:
            return None
        return repr(value.tolist())
    if isinstance(value, (list, tuple)):
        try:
            return repr(np.asarray(value, dtype=float).tolist())
        except (TypeError, ValueError):
            return None
    if isinstance(value, type):
        return 'pnl.' + value.__name__
    if hasattr(value, 'parameters') and hasattr(value, 'componentType'):
        # A PsyNeuLink function, e.g. Logistic(x_0=4.0): write it with the arguments the
        # script gave it.
        args = []
        for name, arg in script_parameters(value, depth + 1).items():
            args.append(f'{name}={arg}')
        return f'pnl.{type(value).__name__}({", ".join(args)})'
    return None


def script_parameters(component, depth=0):
    """{parameter name: Python source} for the values the script set on component."""
    result = {}
    try:
        names = component.parameters.names()
    except Exception:
        return result
    for name in names:
        if name in SKIP:
            continue
        try:
            parameter = getattr(component.parameters, name)
            # Skip aliases such as Linear's multiplicative_param (= slope): same value, other name.
            if type(parameter).__name__ == 'ParameterAlias':
                continue
            if not getattr(parameter, '_user_specified', False):
                continue
            source = to_source(getattr(component.defaults, name), depth)
        except Exception:
            continue
        if source is not None:
            result[name] = source
    return result


def numeric_matrix(value):
    """value as a list of rows of numbers, or None if it isn't a numeric matrix."""
    try:
        array = np.asarray(value, dtype=float)
    except (TypeError, ValueError):
        return None
    if array.ndim == 0:
        array = array.reshape(1, 1)
    return array.tolist() if array.ndim == 2 and np.all(np.isfinite(array)) else None


def link_weights(compositions):
    """[{sender, receiver, matrix}] for the links drawn in the diagram, from the live objects.

    Includes each recurrent layer's self-connection and leaves out the composition's own input
    and output links (to and from its CompositionInterfaceMechanisms), which aren't drawn.
    matrix is a list of rows (one per sending unit) of numbers, or None if it isn't numeric.
    """
    seen, result = set(), []
    for composition in compositions:
        try:
            projections = list(composition.projections)
        except Exception:
            continue
        for projection in projections:
            if id(projection) in seen:
                continue
            seen.add(id(projection))
            try:
                sender, receiver = projection.sender.owner, projection.receiver.owner
                if 'CompositionInterfaceMechanism' in (type(sender).__name__, type(receiver).__name__):
                    continue
                matrix = numeric_matrix(projection.defaults.matrix)
                if matrix is None:
                    # The script gave a rule rather than numbers (e.g. AutoAssignMatrix or a
                    # random matrix, common with learning): the actual starting weights are
                    # on the projection's function.
                    matrix = numeric_matrix(projection.function.defaults.matrix)
                result.append({'sender': str(sender.name), 'receiver': str(receiver.name), 'matrix': matrix})
            except Exception:
                continue
    return result
