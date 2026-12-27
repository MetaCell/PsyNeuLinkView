const fs = require('fs');
const os = require('os');
const psTree = require('ps-tree');
const kill  = require('tree-kill');
const path = require('path');
const log_stdout = process.stdout;

// One log per launch: ~/psyneulinkviewer.log, with the previous launches' logs kept as
// psyneulinkviewer.log.1 (the last one) to .5. This file is loaded by the main process and by the
// window (preload). Only the main process, which starts first, starts a new log; both add to it.
// Lines are written synchronously, so they're on disk even if the process then hangs or is killed.
const LOG_PATH = path.join(os.homedir(), 'psyneulinkviewer.log');
const KEPT_LOGS = 5;
const openLog = () => {
    if (process.type !== 'renderer') {
        for (let i = KEPT_LOGS - 1; i >= 0; i--) {
            const from = i === 0 ? LOG_PATH : `${LOG_PATH}.${i}`;
            try {
                fs.renameSync(from, `${LOG_PATH}.${i + 1}`);
            } catch (error) {
                // no such log yet
            }
        }
    }
    try {
        return fs.openSync(LOG_PATH, 'a');
    } catch (error) {
        return null;
    }
};
const log_fd = openLog();

const { exec, execSync, spawn, spawnSync } = require("child_process");

const executeCommand = (command) => {
    return new Promise((resolve, reject) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                console.warn(error);
            }
            resolve(stdout? stdout : stderr);
        });
    });
}

const executeSyncCommand = (command) => {
    try {
        const results = execSync(command).toString();
        return results;
    } catch (error) {
        return error.toString();
    }
}

const spawnCommand = (command, args, options) => {
    const { condaEnv, isWin, env } = options;
    if (condaEnv && condaEnv !== "") {
        const childProc = spawn("conda", ["run", "--no-capture-output", "-n", condaEnv, command, ...args], {
            shell: true,
            env: env || process.env,
            detached: !isWin,
            stdio: ["pipe", "pipe", "pipe"],
            encoding: 'utf-8'
        });
        return childProc;
    } else {
        const childProc = spawn(command, args, {
            shell: true,
            env: env || process.env,
            detached: !isWin,
            stdio: ["pipe", "pipe", "pipe"],
            encoding: 'utf-8'
        });
        return childProc;
    }
}


const spawnSyncCommand = (command, args, options) => {
    const { condaEnv, isWin } = options;
    if (condaEnv && condaEnv !== "") {
        const childProc = spawnSync("conda", ["run", "--no-capture-output", "-n", condaEnv, command, ...args], {
            shell: true,
            detached: !isWin
        });
        return childProc;
    } else {
        const childProc = spawnSync(command, args, {
            shell: true,
            detached: !isWin
        });
        return childProc;
    }
}

const killProcess = (pid) => {
    psTree(pid, function (err, children) {
        spawn('kill', ['-9'].concat(children.map(function (p) { return p.PID })));
    });
}

const logOutput = (data, isDev) => {
    if (isDev) {
        log_stdout.write(data);
    }
    if (log_fd !== null) {
        try {
            fs.writeSync(log_fd, data);
        } catch (error) {
            // e.g. disk full: logging must never break the app
        }
    }
}

// A timestamped line marking a step of starting up, e.g. logStage('main', 'window loaded').
const logStage = (where, message) => {
    logOutput(`${Date.now()} STAGE: [${where}] ${message}\n`, true);
}

// Logs whenever this process stops responding for more than 3 s (its event loop is blocked,
// e.g. by a synchronous command), which also freezes the window. `skip` returns true while a
// pause is expected, e.g. timers in a hidden window run less often.
const logStalls = (where, skip = () => false) => {
    let last = Date.now();
    const timer = setInterval(() => {
        const now = Date.now();
        if (now - last > 4000 && !skip()) {
            logOutput(`${now} WARN: [${where}] not responding for ${((now - last - 1000) / 1000).toFixed(1)} s\n`, true);
        }
        last = now;
    }, 1000);
    if (timer.unref) {
        timer.unref();
    }
}

const parseArguments = (args) => {
    const parsedArgs = {};
    args.forEach(arg => {
        const [key, value] = arg.split('=');
        parsedArgs[key] = value;
    });
    return parsedArgs;
}

const sleep = (ms) => {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

exports.sleep = sleep;
exports.logOutput = logOutput;
exports.logStage = logStage;
exports.logStalls = logStalls;
exports.killProcess = killProcess;
exports.spawnCommand = spawnCommand;
exports.executeCommand = executeCommand;
exports.parseArguments = parseArguments;
exports.spawnSyncCommand = spawnSyncCommand;
exports.executeSyncCommand = executeSyncCommand;
