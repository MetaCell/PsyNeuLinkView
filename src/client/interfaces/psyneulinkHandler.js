const os = require('os');
const { spawn } = require("child_process");
const { resolve } = require("path");
const bundledPython = require("./bundledPython");
const sleep = require("./utils").sleep;
const logOutput = require("./utils").logOutput;
const killProcess = require("./utils").killProcess;
const spawnCommand = require("./utils").spawnCommand;
const executeCommand = require("./utils").executeCommand;
const executeSyncCommand = require("./utils").executeSyncCommand;
const parseArguments = require("./utils").parseArguments;
const grpcClient = require("../grpc/grpcClient").grpcClientFactory.getInstance();
const rpcAPIMessageTypes = require("../../nodeConstants").rpcAPIMessageTypes;

const environments = require("../../nodeConstants").environments;

// Name of the active conda environment, or "" if conda isn't available (e.g. an app opened
// from Finder gets a minimal PATH without conda).
const detectActiveCondaEnv = () => {
    const line = executeSyncCommand('conda info').split("\n").find((item) => item.includes("active environment"));
    return line ? line.split(":")[1].trim() : "";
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

        this.usesBundledPython = () => {
            return Boolean(this.bundledPython) && !this.condaEnv;
        }

        this.isPsyneulinkInstalled = () => {
            const pipPsyneuLink = this.runSyncCommand("pip show psyneulink");
            this.psyneulinkInstalled = pipPsyneuLink.includes("Name: psyneulink");
            return this.psyneulinkInstalled;
        }

        this.getCondaEnvs = async () => {
            const condaEnvList = await executeSyncCommand("conda env list");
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

        this.runSyncCommand = (command) => {
            const result = executeSyncCommand(this.wrapCommand(command));
            return result;
        }

        this.installViewerDependencies = () => {
            if (this.usesBundledPython()) {
                // The bundled environment already contains everything, and the app bundle
                // must not be modified at runtime.
                logOutput(Date.now() + " INFO: Using the bundled Python environment at " + this.bundledPython + "\n", true);
                return true;
            }
            try {
                // TODO: the below will be removed in favour of the pip packaging, since this entire step will
                // be removed and redbaron and graphviz will be installed as part of the pip install
                let result = this.runSyncCommand("pip install redbaron===0.9.2");
                logOutput(Date.now() + " INFO: " + result + "\n", true);
                result = this.runSyncCommand("pip install graphviz");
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

                if (this.serverProc) {
                    return true;   // already running
                }
                const serverScript = resolve(__dirname, "../../server/rpc_server.py");
                if (this.usesBundledPython()) {
                    // No shell, so paths with spaces work.
                    this.serverProc = spawn(this.bundledPython, ["-u", serverScript], {
                        env: bundledPython.getBundledPythonEnv(),
                        detached: true,
                        stdio: ["pipe", "pipe", "pipe"],
                    });
                } else {
                    // Quoted: the app lives in "/Applications/PsyNeuLink Viewer.app".
                    const pythonServer = "python " + quote(serverScript);
                    this.serverProc = spawnCommand(pythonServer, [], { condaEnv: this.condaEnv, isWin: os.platform() === "win32" });
                }
                let serverExited = false;
                this.serverProc.on('exit', (code) => {
                    serverExited = true;
                    logOutput(Date.now() + " INFO: Python RPC server exited with code " + code + "\n", true);
                    this.serverProc = null;
                });
                let serverStarted = false;
                while (!serverStarted) {
                    if (serverExited) {
                        // e.g. port 50051 already in use, or the environment is broken
                        logOutput(Date.now() + " ERROR: Python RPC server stopped before it was ready\n", true);
                        return false;
                    }
                    const buffer = this.serverProc.stdout.read();
                    if (buffer !== null && buffer.toString().includes("### PsyNeuLinkViewer Server UP ###")) {
                        serverStarted = true;
                    }
                    await sleep(2000);
                }
                logOutput(Date.now() + " START: Starting Python RPC server \n", true);

                this.serverProc.on('error', function (err) {
                    logOutput(Date.now() + " ERROR: " + err + "\n", true);
                });

                this.serverProc.stdout.on('data', function (data) {
                    logOutput(Date.now() + " INFO: " + data + "\n", true);
                    if (data.toString().includes("### PsyNeuLinkViewer Server UP ###")) {
                        serverStarted = true;
                    }
                });

                this.serverProc.stderr.on('data', function (data) {
                    logOutput(Date.now() + " ERROR: " + data + "\n", true);
                });
                return true;
            } catch (error) {
                logOutput(Date.now() + " ERROR: " + error + "\n", true);
                return false;
            }
        }

        this.stopServer = async () => {
            try {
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
                    killProcess(proc.pid);
                    proc.kill('SIGKILL');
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
