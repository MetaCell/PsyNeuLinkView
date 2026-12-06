from time import time
from queue import Queue
from os.path import expanduser
from xml.etree.cElementTree import fromstring
import ast
import os
import importlib.util
import shutil
import tempfile
import sys
import json
import threading
import numpy as np
import utils as utils
import psyneulink as pnl
import model.parser as ps

pnls_utils = utils.PNLUtils()


def write_file_safely(path, text):
    """Replaces the file at path with text, all at once: the text goes to a temporary file in the
    same folder, which then takes the place of the original. If anything fails or the app quits
    halfway, the original file is left as it was, never empty or half written."""
    folder = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(dir=folder, prefix="." + os.path.basename(path) + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        if os.path.exists(path):
            shutil.copymode(path, tmp)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class APIHandler():
    def __init__(self):
        self.pnl_objects = {
            'mechanisms': {},
            'projections': {},
            'compositions': {},
        }
        self._AST = None
        self._filepath = None
        self._modelParser = ps.ModelParser(pnl)
        # The last source written by regenerating the whole script from the app's model. A
        # loaded file with any other content was written by hand (see loadScript).
        self.generatedSource = None
        self.shared_queue = Queue()
        self.shared_queue_lock = threading.RLock()

    @property
    def modelParser(self):
        return self._modelParser

    @modelParser.setter
    def modelParser(self, modelParser):
        self._modelParser = modelParser

    @modelParser.deleter
    def modelParser(self):
        self._modelParser = None

    @property
    def filepath(self):
        return self._filepath
    
    @filepath.setter
    def filepath(self, filepath):
        self._filepath = filepath

    @filepath.deleter
    def filepath(self):
        self._filepath = None
    
    @property
    def ast(self):
        return self._AST
    
    @ast.setter
    def ast(self, ast):
        self._AST = ast

    @ast.deleter
    def ast(self):
        self._AST = None

    @property
    def hashable_pnl_objects(self):
        return {
            'mechanisms': [i for i in self.pnl_objects['mechanisms']],
            'projections': [i for i in self.pnl_objects['projections']],
            'compositions': [i for i in self.pnl_objects['compositions']],
        }
    
    @hashable_pnl_objects.setter
    def hashable_pnl_objects(self, pnl_objects):
        self.pnl_objects = pnl_objects

    @hashable_pnl_objects.deleter
    def hashable_pnl_objects(self):
        self.pnl_objects = {
            'mechanisms': {},
            'projections': {},
            'compositions': {},
        }

    def loadScript(self, filepath):
        # Expand and set the main filepath
        filepath = pnls_utils.expand_path(filepath)
        self.filepath = filepath

        # Preload modules from the same folder
        self.preload_dependencies(filepath)

        # Load and parse the main script
        with open(filepath, 'r') as f:
            f.seek(0)
            self.ast = f.read()

        # Parse the main script (without parsing the dependencies)
        self.modelParser.parse_model(self.ast)

        # Generate and return the model. "Script" tells the app whether the file was written by
        # hand: regenerating it from the app's model would lose what the app can't represent,
        # so the app asks first (ConfirmRegenerateDialog).
        model = dict(self.modelParser.get_graphviz())
        model[utils.PNLConstants.SCRIPT.value] = {'handwritten': self.ast != self.generatedSource}
        return model

    def preload_dependencies(self, filepath):
        folder = os.path.dirname(filepath)
        # Load the main file's AST and find imports
        with open(filepath, 'r') as f:
            script_ast = ast.parse(f.read())

        for node in ast.walk(script_ast):
            if isinstance(node, ast.ImportFrom) and node.level == 0:  # relative import
                module_name = node.module.lstrip()
                if module_name and module_name != "psyneulink" :  # Only process if the module is specified
                    self.load_module_from_same_folder(module_name, folder)
            elif isinstance(node, ast.Import) :  # relative import
                for alias in node.names:
                    if alias.name.lstrip() != "psyneulink":
                        self.load_module_from_same_folder(alias.name, folder)

    def load_module_from_same_folder(self, module_name, folder):
        # Convert module name to file path (relative imports)
        module_file = os.path.join(folder, module_name.replace('.', '/') + '.py')
        if os.path.exists(module_file):
            # Import the module dynamically without parsing it with modelParser
            spec = importlib.util.spec_from_file_location(module_name, module_file)
            module = importlib.util.module_from_spec(spec)
            sys.modules[module_name] = module
            spec.loader.exec_module(module)

    def pnlAPIcall(self, data):
        callData = json.loads(data)
        method = callData["method"] if 'method' in callData else None
        params = callData["params"] if 'params' in callData else None
        if method == "getType":
            return self.modelParser.get_type(params)
        elif method == "getInitialValues":
            response = {}
            response[utils.PNLConstants.DEFAULTS.value] = self.modelParser.get_defaults()
            response[utils.PNLConstants.LOGGABLES.value] = self.modelParser.get_loggables()
            return response
        return ""

    def scriptLoaded(self):
        return self.filepath is not None and self.modelParser.fst is not None

    def applyEdits(self, edits):
        """Writes the changes made in the app into the model's file (parameters one argument at a
        time, added layers and links as new lines) and rebuilds the model from it. The file is
        only written if the result builds."""
        write_file_safely(self.filepath, self.modelParser.apply_edits(edits))

    def updateModel(self, model):
        # Changed parameters and added layers and links ("__edits", from the app): write just
        # those into the script. Anything else (something removed or renamed, or a model not
        # loaded from a file) regenerates the script from the app's model, which loses what the
        # app can't represent.
        edits = model.pop('__edits', None) if isinstance(model, dict) else None
        if isinstance(edits, list) and self.scriptLoaded():
            self.applyEdits(edits)
            return True
        if self.filepath is None:
            self.filepath = expanduser("~") + "/.untitled-" + str(time()) + ".py"
        self.generatedSource = self.modelParser.update_model(model)
        write_file_safely(self.filepath, self.generatedSource)
        return True

    def runModel(self, input_data):
        results = False
        data = json.loads(input_data)
        # The app's own version of the model leaves out what it can't represent (weights,
        # functions, the script's own variables), so it isn't what runs, where avoidable:
        # - unchanged in the app: rebuild the model from its script, so every run starts fresh;
        # - parameters changed or layers and links added (data['edits']): write them into the
        #   script (one argument at a time, or as new lines), then rebuild;
        # - anything else (structural changes, or no script): updateModel regenerates the script.
        unedited = data.get('edited') is False and self.scriptLoaded()
        edits = data.get('edits') if self.scriptLoaded() and not unedited else None
        if unedited:
            self.modelParser.reload_model()
        elif isinstance(edits, list):
            self.applyEdits(edits)
        if unedited or isinstance(edits, list):
            self.modelParser.apply_log_conditions(data['model'])
        if unedited or isinstance(edits, list) or self.updateModel(data['model']):
            input_type = data['input_type']
            if input_type == utils.InputTypes.RAW.value:
                inputs = ast.literal_eval(data['input_data'])
                results = self.modelParser.run_model(data['executable'], inputs, data['model'])
            elif input_type == utils.InputTypes.FILE.value:
                filepath = pnls_utils.expand_path(data['input_data'])
                # TODO: extract variable input from file
                results = self.modelParser.run_model(data['executable'], filepath, data['model'])
            elif input_type == utils.InputTypes.OBJECT.value:
                results = self.modelParser.run_model(data['executable'], self.modelParser.get_input_object(data['input_data']))
        return results

    def saveModel(self, path, model):
        """Save As: writes the model to path, never to the open file, and works on path from
        then on. With a script open and only changed parameters or added layers and links in the
        app ("__edits"), the copy is that script with the changes written in, so nothing is
        lost. Otherwise (no script, or something removed or renamed) the copy is generated from
        the app's model."""
        edits = model.pop('__edits', None) if isinstance(model, dict) else None
        if isinstance(edits, list) and self.scriptLoaded():
            source = self.modelParser.apply_edits(edits) if edits else self.modelParser.fst.dumps()
        else:
            source = self.modelParser.save_model(model)
            self.generatedSource = source
        write_file_safely(path, source)
        self.filepath = path
        return True
