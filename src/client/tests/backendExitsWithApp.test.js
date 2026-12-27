import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

/*
 * The Python backend must not outlive the app, however the app ends. After a Force Quit or a crash
 * nothing in the app gets to stop it, and a leftover backend holds port 50051, so the app can't
 * start again.
 *
 * A separate Node process plays the app: it starts the real rpc_server.py through the real
 * psyneulinkHandler, and the test kills it. PsyNeuLink isn't installed where these tests run, so a
 * fake `grpc` module holds the backend at its first import, as the slow import of PsyNeuLink does.
 */

const HANDLER = path.resolve(__dirname, '../interfaces/psyneulinkHandler.js');
const SERVER = path.resolve(__dirname, '../../server/rpc_server.py');

let home;
let app;
let backendPid;

const isRunning = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return false;
    }
};

const waitUntil = async (condition, ms) => {
    const end = Date.now() + ms;
    while (!condition() && Date.now() < end) {
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return Boolean(condition());
};

const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o755 });
};

beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-test-'));
    // The fake module reports its process id, then stays there like a long import.
    write(path.join(home, 'modules', 'grpc.py'),
        'import os, time\nprint("BACKEND PID %d" % os.getpid(), flush=True)\ntime.sleep(60)\n');
});

afterEach(() => {
    [app && app.pid, backendPid].filter(Boolean).forEach((pid) => {
        try {
            process.kill(pid, 'SIGKILL');
        } catch (error) {
            // already gone
        }
    });
    app = undefined;
    backendPid = undefined;
    fs.rmSync(home, { recursive: true, force: true });
});

// A Python that finds the fake module. Only the backend may find it: conda, which the handler also
// calls, is Python too and can load `grpc`.
const writePython = (file) => write(file,
    `#!/bin/sh\nPYTHONPATH="${path.join(home, 'modules')}" PATH="${process.env.PATH}" exec python3 "$@"\n`);

// Start `command` as the app, and wait until its backend is importing.
const start = async (command, args, env = {}) => {
    let output = '';
    app = spawn(command, args, {
        env: { ...process.env, HOME: home, PYTHONDONTWRITEBYTECODE: '1', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    app.stdout.on('data', (data) => { output += data; });
    app.stderr.on('data', (data) => { output += data; });
    await waitUntil(() => /BACKEND PID \d+/.test(output), 10000);
    const match = output.match(/BACKEND PID (\d+)/);
    if (!match) {
        throw new Error(`The backend didn't start:\n${output}`);
    }
    backendPid = Number(match[1]);
};

// condaEnv = '': don't use a conda environment, whatever this machine has.
const startApp = (env) => start(process.execPath, ['-e',
    `const handler = require(${JSON.stringify(HANDLER)}).psyneulinkHandlerFactory.getInstance();
    handler.condaEnv = '';
    handler.runServer();`], env);

test('the bundled Python exits when the app is killed', async () => {
    writePython(path.join(home, 'python', 'bin', 'python3'));
    await startApp({ PSNLV_PYTHON_HOME: path.join(home, 'python') });
    expect(isRunning(backendPid)).toBe(true);
    process.kill(app.pid, 'SIGKILL');
    expect(await waitUntil(() => !isRunning(backendPid), 3000)).toBe(true);
}, 20000);

test('a Python started through the shell (conda environments) exits when the app is killed', async () => {
    // No bundled Python and no conda environment: the handler runs plain `python`.
    writePython(path.join(home, 'bin', 'python'));
    await startApp({ PATH: path.join(home, 'bin') + path.delimiter + process.env.PATH });
    expect(isRunning(backendPid)).toBe(true);
    process.kill(app.pid, 'SIGKILL');
    expect(await waitUntil(() => !isRunning(backendPid), 3000)).toBe(true);
}, 20000);

test('a backend started by hand keeps running without any input', async () => {
    await start('python3', [SERVER], { PYTHONPATH: path.join(home, 'modules') });   // its input is /dev/null, which ends immediately
    expect(await waitUntil(() => !isRunning(backendPid), 1500)).toBe(false);
}, 20000);
