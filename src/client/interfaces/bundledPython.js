const fs = require('fs');
const path = require('path');

// The macOS app ships its own Python environment (built from package/macos/environment.yml)
// in PsyNeuLinkViewer.app/Contents/Resources/python. When it is there, the viewer uses it
// directly and does not need conda on the user's machine.
//
// PSNLV_PYTHON_HOME points at a different environment with the same layout, e.g. to try a
// bundled environment while running the app in development.
const getBundledPythonHome = () => {
    const candidates = [];
    if (process.env.PSNLV_PYTHON_HOME) {
        candidates.push(process.env.PSNLV_PYTHON_HOME);
    }
    if (process.resourcesPath) {
        candidates.push(path.join(process.resourcesPath, 'python'));
    }
    return candidates.find((home) => fs.existsSync(path.join(home, 'bin', 'python3'))) || null;
};

const getBundledPython = () => {
    const home = getBundledPythonHome();
    return home ? path.join(home, 'bin', 'python3') : null;
};

// Environment for processes that run the bundled Python: its bin folder first on PATH (so the
// graphviz package finds the bundled `dot`), no user site-packages leaking in, and no .pyc
// files written into the app bundle.
const getBundledPythonEnv = () => {
    const home = getBundledPythonHome();
    if (!home) {
        return process.env;
    }
    return {
        ...process.env,
        PATH: path.join(home, 'bin') + path.delimiter + (process.env.PATH || ''),
        PYTHONNOUSERSITE: '1',
        PYTHONDONTWRITEBYTECODE: '1',
        // conda sets these when an env is activated; we run the env without activating it.
        // Without them fontconfig fails ("Cannot load default config file").
        FONTCONFIG_PATH: path.join(home, 'etc', 'fonts'),
        FONTCONFIG_FILE: 'fonts.conf',
    };
};

exports.getBundledPython = getBundledPython;
exports.getBundledPythonEnv = getBundledPythonEnv;
exports.getBundledPythonHome = getBundledPythonHome;
