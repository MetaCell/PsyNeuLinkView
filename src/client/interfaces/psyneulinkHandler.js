const os = require('os');
const { spawn } = require("child_process");
const { resolve } = require("path");
const bundledPython = require("./bundledPython");
const sleep = require("./utils").sleep;
const logOutput = require("./utils").logOutput;
const logStage = require("./utils").logStage;
const killProcess = require("./utils").killProcess;
const spawnCommand = require("./utils").spawnCommand;
const executeCommand = require("./utils").executeCommand;
const executeSyncCommand = require("./utils").executeSyncCommand;
const parseArguments = require("./utils").parseArguments;
const grpcClient = require("../grpc/grpcClient").grpcClientFactory.getInstance();
const rpcAPIMessageTypes = require("../../nodeConstants").rpcAPIMessageTypes;

const environments = require("../../nodeConstants").environments;

// An app opened from Finder or the Dock gets a minimal PATH without conda, so the
// "Select Conda Environment" menu would find nothing. If conda isn't on PATH, look in the usual
// install locations and add the first one found.
const ensureCondaOnPath = () => {
    const fs = require('fs');
    const path = require('path');
    const dirs = (process.env.PATH || '').split(path.delimiter);
    if (dirs.some((d) => d && fs.existsSync(path.join(d, 'conda')))) {
        return;
    }
    const home = os.homedir();
    const bases = [
        process.env.CONDA_EXE ? path.dirname(path.dirname(process.env.CONDA_EXE)) : null,
        ...['miniconda3', 'anaconda3', 'miniforge3', 'mambaforge', 'opt/miniconda3', 'opt/anaconda3']
            .map((d) => path.join(home, d)),
        '/opt/miniconda3', '/opt/anaconda3', '/opt/miniforge3',
        '/opt/homebrew/Caskroom/miniconda/base', '/opt/homebrew/Caskroom/miniforge/base',
        '/usr/local/Caskroom/miniconda/base', '/usr/local/Caskroom/miniforge/base',
    ].filter(Boolean);
    for (const base of bases) {
        const condabin = path.join(base, 'condabin');
        if (fs.existsSync(path.join(condabin, 'conda'))) {
            process.env.PATH = condabin + path.delimiter + (process.env.PATH || '');
            return;
        }
    }
};
ensureCondaOnPath();

// Name of the active conda environment, or "" if conda isn't available.
const detectActiveCondaEnv = () => {
    const line = executeSyncCommand('conda info').split("\n").find((item) => item.includes("active environment"));
    return line ? line.split(":")[1].trim() : "";
};

// Stop a server process and everything it started. Servers are spawned detached, so each has its
// own process group: killing the group also gets the Python process under `conda run`, which the
// process-tree kill can miss.
const killServerProcess = (proc) => {
    try {
        process.kill(-proc.pid, 'SIGKILL');
    } catch (error) {
        // group already gone
    }
    killProcess(proc.pid);
    proc.kill('SIGKILL');
};

const quote = (arg) => `"${arg.replace(/(["\\$`])/g, '\\$1')}"`;

const psyneulinkHandlerFactory = (function(){
    function PsyneulinkHandler() {
        // Python bundled inside the macOS app, if any. It is used unless the user picks a conda
        // environment from the "Select Conda Environment" menu.
        this.bundledPython = bundledPython.getBundledPython();
        this.condaEnv = this.bundledPython ? "" : detectActiveCondaEnv();
        // this.serverProc = null;
        this.psyneulinkInstalled = false;
        this.environment = parseArguments(process.argv)['--mode'] || environments.PROD;
        // How long the backend may take to start (ms) before the app gives up on it. A first launch
        // took about 1 min in an Intel VM, and the smoke test allows 4 min on CI's slow Intel Macs.
        this.startTimeout = 5 * 60 * 1000;

        this.usesBundledPython = () => {
            return Boolean(this.bundledPython) && !this.condaEnv;
        }

        // Async, like the other commands run at startup: this runs in the main process, and while
        // a synchronous command runs the window freezes too (with a conda env, `conda run ...`
        // took 4-7 s on an Intel Mac).
        this.isPsyneulinkInstalled = async () => {
            const pipPsyneuLink = await this.runCommand("pip show psyneulink");
            this.psyneulinkInstalled = pipPsyneuLink.includes("Name: psyneulink");
            return this.psyneulinkInstalled;
        }

        this.getCondaEnvs = async () => {
            // Not executeSyncCommand: this also runs in the window (preload), and a blocking
            // `conda env list` freezes the whole window until conda answers, which can take
            // many seconds (e.g. a cold conda on an Intel Mac).
            const condaEnvList = await executeCommand("conda env list");
            if (!condaEnvList.includes("# conda environments")) {
                // conda isn't installed or isn't on PATH
                return [];
            }
            const allEnvs = condaEnvList.split("\n").slice(2, -1).filter(
                (item) => { return item !== "" }).map(
                    (item) => { return item.split(" ")[0] });
            return allEnvs;
        }

        this.getCondaEnv = () => {
            return this.condaEnv;
        }

        this.getRunningEnv = () => {
            const results = executeSyncCommand("conda info");
            const env = results.split("\n").filter((item) => { return item.includes("active environment") })[0].split(":")[1].trim();
            return env;
        }

        // Runs a `pip ...` or `python ...` command in the Python the viewer is using.
        this.wrapCommand = (command) => {
            if (this.condaEnv) {
                return `conda run -n ${this.condaEnv} ${command}`;
            }
            if (this.usesBundledPython()) {
                if (command.startsWith("pip ")) {
                    return `${quote(this.bundledPython)} -m ${command}`;
                }
                if (command.startsWith("python ")) {
                    return `${quote(this.bundledPython)} ${command.slice("python ".length)}`;
                }
            }
            return command;
        }

        this.runCommand = async (command) => {
            const result = await executeCommand(this.wrapCommand(command));
            return result;
        }

        this.installViewerDependencies = async () => {
            if (this.usesBundledPython()) {
                // The bundled environment already contains everything, and the app bundle
                // must not be modified at runtime.
                logOutput(Date.now() + " INFO: Using the bundled Python environment at " + this.bundledPython + "\n", true);
                return true;
            }
            try {
                // TODO: the below will be removed in favour of the pip packaging, since this entire step will
                // be removed and redbaron and graphviz will be installed as part of the pip install
                // Async (see isPsyneulinkInstalled): together these took 13 s on an Intel Mac.
                let result = await this.runCommand("pip install redbaron===0.9.2");
                logOutput(Date.now() + " INFO: " + result + "\n", true);
                result = await this.runCommand("pip install graphviz");
                logOutput(Date.now() + " INFO: " + result + "\n", true);
                return true;
            } catch (error) {
                logOutput(Date.now() + " ERROR: " + error + "\n", true);
                return false;
            }
        }

        this.installPsyneulink = async () => {
            let result = await this.runCommand("pip install psyneulink");
            logOutput(Date.now() + " INFO: " + result + "\n", true);
        }

        this.installPsyneulinkDev = async (folder) => {
            let result = await this.runCommand("cd " + folder + " && pip install -e .");
            logOutput(Date.now() + " INFO: " + result + "\n", true);
        }


        this.setCondaEnv = async (condaEnv) => {
            const condaEnvList = await this.getCondaEnvs();
            if (condaEnvList.includes(condaEnv)) {
                this.condaEnv = condaEnv;
            } else {
                this.condaEnv = "";
                console.error("The conda environment " + condaEnv + " does not exist.");
            }
        }

        this.runServer = async () => {
            try {
                if (this.environment === environments.DEV) {
                    this.serverProc = 'DEVELOPMENT MODE';
                    logOutput(Date.now() + " START: Starting Python RPC server IN DEVELOPMENT MODE\n", true);
                    return true;
                }

                if (this.serverProc && this.stopRequested) {
                    // e.g. switching conda environment: wait for the old server to exit first.
                    for (let i = 0; i < 20 && this.serverProc; i++) {
                        await sleep(500);
                    }
                    // On slow machines the gRPC stop request may not have ended it; otherwise
                    // the app would keep using the old server (or end up with none).
                    const oldProc = this.serverProc;
                    if (oldProc && typeof oldProc !== 'string') {
                        logOutput(Date.now() + " INFO: Old Python RPC server still running, stopping it\n", true);
                        killServerProcess(oldProc);
                        for (let i = 0; i < 20 && this.serverProc === oldProc; i++) {
                            await sleep(500);
                        }
                        this.serverProc = null;
                    }
                }
                if (this.serverProc) {
                    return true;   // already running
                }
                this.stopRequested = false;
                const serverScript = resolve(__dirname, "../../server/rpc_server.py");
                // New server on the same port: talk to it over a fresh gRPC connection.
                grpcClient.reset();
                // The backend stops by itself if the app is force-quit or crashes (exit_with_app.py).
                const exitWithApp = { PSNLV_EXIT_WITH_APP: "1" };
                if (this.usesBundledPython()) {
                    // No shell, so paths with spaces work.
                    this.serverProc = spawn(this.bundledPython, ["-u", serverScript], {
                        env: { ...bundledPython.getBundledPythonEnv(), ...exitWithApp },
                        detached: true,
                        stdio: ["pipe", "pipe", "pipe"],
                    });
                } else {
                    // Quoted: the app lives in "/Applications/PsyNeuLink Viewer.app".
                    const pythonServer = "python " + quote(serverScript);
                    this.serverProc = spawnCommand(pythonServer, [], {
                        condaEnv: this.condaEnv,
                        isWin: os.platform() === "win32",
                        env: { ...process.env, ...exitWithApp },
                    });
                }
                let serverExited = false;
                let serverStarted = false;
                const proc = this.serverProc;
                const spawnedAt = Date.now();
                logStage('main', `backend started (pid ${proc.pid})`);
                proc.on('exit', (code) => {
                    serverExited = true;
                    logOutput(Date.now() + " INFO: Python RPC server exited with code " + code + "\n", true);
                    // Only forget this process: an old server can exit after a new one started.
                    if (this.serverProc === proc) {
                        this.serverProc = null;
                    }
                });
                proc.on('error', (err) => {
                    logOutput(Date.now() + " ERROR: " + err + "\n", true);
                    // No pid: it couldn't be launched (e.g. a damaged copy of the app), and then
                    // 'exit' never comes.
                    if (proc.pid === undefined) {
                        serverExited = true;
                        if (this.serverProc === proc) {
                            this.serverProc = null;
                        }
                    }
                });
                // Read both outputs from the start. A pipe nobody reads fills up, and then the
                // backend blocks on its next write (to stderr, warnings) and never starts.
                // `seen` keeps the end of the output, in case the message arrives in two pieces.
                let seen = "";
                proc.stdout.on('data', function (data) {
                    logOutput(Date.now() + " INFO: " + data + "\n", true);
                    seen = (seen + data.toString()).slice(-200);
                    if (seen.includes("### PsyNeuLinkViewer Server UP ###")) {
                        serverStarted = true;
                    }
                });
                proc.stderr.on('data', function (data) {
                    logOutput(Date.now() + " ERROR: " + data + "\n", true);
                });
                let lastReport = spawnedAt;
                while (!serverStarted) {
                    if (serverExited) {
                        // e.g. port 50051 already in use, or the environment is broken
                        logOutput(Date.now() + " ERROR: Python RPC server stopped before it was ready\n", true);
                        return false;
                    }
                    if (Date.now() - spawnedAt >= this.startTimeout) {
                        logOutput(Date.now() + " ERROR: Python RPC server not ready after " +
                            Math.round(this.startTimeout / 1000) + " s, stopping it\n", true);
                        killServerProcess(proc);
                        if (this.serverProc === proc) {
                            this.serverProc = null;
                        }
                        return false;
                    }
                    if (Date.now() - lastReport >= 30000) {
                        lastReport = Date.now();
                        logStage('main', `still waiting for the backend after ${Math.round((lastReport - spawnedAt) / 1000)} s`);
                    }
                    await sleep(500);
                }
                logStage('main', `backend up after ${((Date.now() - spawnedAt) / 1000).toFixed(1)} s`);
                return true;
            } catch (error) {
                logOutput(Date.now() + " ERROR: " + error + "\n", true);
                return false;
            }
        }

        this.stopServer = async () => {
            try {
                if (this.serverProc && typeof this.serverProc !== 'string') {
                    this.stopRequested = true;
                }
                grpcClient.stopServer(undefined, () => {
                    console.log('Server closed');
                }, (error) => {
                    console.error(error);
                });
                return true;
            } catch (error) {
                logOutput(Date.now() + " ERROR: " + error + "\n", true);
                return false
            }
        }

        // Called when the app quits: ask the server to stop, and kill it if it is still running
        // shortly after, so no Python process outlives the app (it would hold port 50051 and
        // keep files in the app bundle open).
        this.shutdownServer = async () => {
            const proc = this.serverProc;
            if (!proc || typeof proc === 'string') {
                return true;
            }
            try {
                await this.stopServer();
                await sleep(1000);
                if (this.serverProc === proc && proc.exitCode === null) {
                    killServerProcess(proc);
                }
                return true;
            } catch (error) {
                logOutput(Date.now() + " ERROR: " + error + "\n", true);
                return false
            }
        }
    }

    var instance;
    return {
        getInstance: function(){
            if (instance == null || instance === undefined) {
                instance = new PsyneulinkHandler();
                instance.constructor = null;
            }
            return instance;
        }
    };
})();

exports.psyneulinkHandlerFactory = psyneulinkHandlerFactory;
