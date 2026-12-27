import fs from 'fs';
import os from 'os';
import path from 'path';

/*
 * runServer must always finish. While it waits, the window shows "Starting PsyNeuLink…", and the
 * error dialog only appears once it returns false. These tests start real processes, with a small
 * script in place of the bundled Python.
 */

jest.mock('../grpc/grpcClient', () => ({
    grpcClientFactory: { getInstance: () => ({ reset: () => {}, stopServer: () => {} }) },
}));

let home;
let handler;

const isRunning = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return false;
    }
};

// A killed process stays listed for a moment, until Node has collected its exit code.
const stopsRunning = async (pid) => {
    for (let i = 0; i < 20 && isRunning(pid); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return !isRunning(pid);
};

// Make `script` the bundled Python, and create a handler that uses it.
const createHandler = (script, mode = 0o755) => {
    const python = path.join(home, 'python', 'bin', 'python3');
    fs.mkdirSync(path.dirname(python), { recursive: true });
    fs.writeFileSync(python, script);
    fs.chmodSync(python, mode);
    process.env.PSNLV_PYTHON_HOME = path.join(home, 'python');
    handler = require('../interfaces/psyneulinkHandler').psyneulinkHandlerFactory.getInstance();
    return handler;
};

beforeEach(() => {
    jest.resetModules();
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-test-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);   // the app's log goes here, not in the real home
});

afterEach(() => {
    const proc = handler && handler.serverProc;
    if (proc && proc.pid) {
        try {
            process.kill(-proc.pid, 'SIGKILL');
        } catch (error) {
            // already gone
        }
    }
    handler = undefined;
    delete process.env.PSNLV_PYTHON_HOME;
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
});

test('reports a backend that starts', async () => {
    createHandler('#!/bin/sh\necho "### PsyNeuLinkViewer Server UP ###"\nexec sleep 60\n');
    expect(await handler.runServer()).toBe(true);
    expect(isRunning(handler.serverProc.pid)).toBe(true);
});

test('gives up when the backend cannot be launched at all', async () => {
    createHandler('#!/bin/sh\n', 0o644);   // not executable: Node reports 'error' and never 'exit'
    expect(await handler.runServer()).toBe(false);
    expect(handler.serverProc).toBeNull();   // so a later attempt starts a new one
});

test('gives up on a backend that hangs while starting, and stops it', async () => {
    createHandler('#!/bin/sh\nexec sleep 60\n');
    handler.startTimeout = 1000;
    const started = handler.runServer();
    const { pid } = handler.serverProc;
    expect(isRunning(pid)).toBe(true);
    expect(await started).toBe(false);
    expect(handler.serverProc).toBeNull();
    expect(await stopsRunning(pid)).toBe(true);
});
