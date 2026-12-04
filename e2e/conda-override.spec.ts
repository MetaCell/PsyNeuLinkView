/**
 * Optional test: switching the app from its bundled Python to a conda environment the user
 * already has, through PNL Settings > Select Conda Environment.
 *
 * Runs only when PSNLV_CONDA_ENV names a conda environment with a PsyNeuLink version the viewer
 * supports. Create one from package/macos/environment.yml
 * (`conda env create -n psnl015 -f package/macos/environment.yml`). Don't use PsyNeuLink
 * 0.19.1-0.21.0: their graph output is broken (fixed upstream in 0.21.1), so the diagram is
 * empty. 0.21.1 needs the viewer fix in PR #184.
 *   PSNLV_APP=... PSNLV_CONDA_ENV=psnl015 yarn test:e2e conda-override
 * conda doesn't need to be on PATH: the app looks in the usual install locations, as it must
 * when opened from Finder.
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import { execSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const CONDA_ENV = process.env.PSNLV_CONDA_ENV || '';
const MODEL_SRC = path.join(__dirname, '..', 'test_models', 'working_tests', 'pnlv-plotting-test.py');

const appExecutable = (app: string) => {
  if (!app.endsWith('.app')) return app;
  const dir = path.join(app, 'Contents', 'MacOS');
  return path.join(dir, fs.readdirSync(dir)[0]);
};
const portIsOpen = (port: number) => new Promise<boolean>((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
// Whether a command line is the backend: a Python interpreter running src/server/rpc_server.py,
// either the app's own (".../bin/python3 -u .../src/server/rpc_server.py") or the one `conda run`
// starts ("python .../src/server/rpc_server.py"). Not `conda run` itself, and not any other
// process that only mentions the script, such as a shell running `pkill -f rpc_server.py`.
const isBackend = (command: string) =>
  /(^|\/)python[0-9.]*\s/.test(command) && command.includes('src/server/rpc_server.py') &&
  !command.includes('conda run');
// Executable of the running backend, or '' if none.
// `conda run` starts it as plain `python ...`, so read the binary path rather than the command line.
const serverCommand = () => {
  try {
    const pid = execSync('ps -axo pid,command', { encoding: 'utf8' }).split('\n')
      .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
      .find((m) => m && isBackend(m[2]))?.[1];
    if (!pid) return '';
    return execSync(`lsof -a -p ${pid} -d txt -Fn`, { encoding: 'utf8' })
      // Match the interpreter itself (".../bin/python3.11"), not other mapped files with "python"
      // in their name, e.g. Rosetta's translation cache when an Intel build runs on Apple Silicon.
      .split('\n').find((l) => l.startsWith('n') && /\/bin\/python[0-9.]*$/.test(l))?.slice(1) || '';
  } catch { return ''; }
};

// After force-killing a stuck app, also stop the Python backend it started (it runs detached), so
// it doesn't hold port 50051 for the next test.
const killBackends = () => {
  try { execSync('pkill -9 -f "src/server/rpc_server.py"'); } catch { /* none running */ }
};

test.describe.serial('Switching to a conda environment', () => {
  let app: ElectronApplication;
  let appPid: number | undefined;
  let appClosed = false;
  let win: Page;
  let work: string;

  test.beforeAll(async () => {
    test.skip(!APP || !CONDA_ENV, 'Set PSNLV_APP and PSNLV_CONDA_ENV to run this test');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-conda-'));
    fs.copyFileSync(MODEL_SRC, path.join(work, 'model.py'));
    // Start from a minimal PATH without conda, like an app opened from Finder.
    app = await _electron.launch({
      executablePath: appExecutable(APP),
      args: [`--user-data-dir=${path.join(work, 'userdata')}`],
      env: { HOME: os.homedir(), USER: os.userInfo().username, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      timeout: 60_000,
    });
    // 60 s for each click or check on the app window. playwright.config.ts can't set this: its
    // actionTimeout only reaches browser pages, not an Electron app's windows, which keep
    // Playwright's 30 s default. Right after a first launch the window is busy loading its code
    // (~5 s in an Intel VM, several times that on GitHub's Intel runners).
    app.context().setDefaultTimeout(60_000);
    appPid = app.process().pid;
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('index.html')), { timeout: 60_000 }).toBe(true);
    win = app.windows().find((w) => w.url().endsWith('index.html'))!;
    // Wait for the backend itself: on a slow machine the startup overlay may not be rendered yet
    // when we first look, so "overlay hidden" alone isn't proof that startup finished.
    await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
  });

  test.afterAll(async () => {
    if (app && !appClosed) {
      // Don't let a hung app block teardown: give it 30 s, then kill it.
      const closed = await Promise.race([
        app.close().then(() => true, () => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), 30_000)),
      ]);
      if (!closed && appPid) {
        try { process.kill(appPid, 'SIGKILL'); } catch { /* already gone */ }
      }
    }
    // Whatever happened, don't leave a conda backend holding port 50051 for the next test file.
    killBackends();
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('starts on the bundled Python', async () => {
    await expect.poll(serverCommand, { timeout: 30_000 }).toContain('.app/Contents/Resources/python/bin/python3');
  });

  test('lists conda environments and switches to the chosen one', async () => {
    // The first start of a conda env can be slow, e.g. under Rosetta, which translates every
    // Intel binary the first time it runs.
    test.setTimeout(10 * 60 * 1000);
    // What PNL Settings > Select Conda Environment does.
    await win.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'select_conda_env' });
    });
    await win.locator('[aria-haspopup="listbox"]').first().click();
    await win.getByRole('option', { name: CONDA_ENV, exact: true }).click();
    await win.getByRole('button', { name: 'Save conda environment' }).click();
    // The old server stops and one from the conda env starts; wait for the new one to be serving.
    await expect.poll(serverCommand, { timeout: 480_000, intervals: [1_000] }).toContain(`/envs/${CONDA_ENV}/`);
    // First start of a conda env can be slow (font cache, imports), especially on Intel runners.
    await expect.poll(() => portIsOpen(50051), { timeout: 480_000, intervals: [1_000] }).toBe(true);
    await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
  });

  test('loads a model with the conda environment', async () => {
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, path.join(work, 'model.py'));
    await expect(win.locator('.node[data-nodeid]:has(.primary-node)')).toHaveCount(3, { timeout: 120_000 });
  });

  test('quitting stops the conda backend too', async () => {
    // Once on GitHub's Intel runner, quitting after a conda switch hung until the test timeout.
    // If it takes over 90 s, record what is still running before failing, so the cause shows
    // up in the CI log.
    const electronPid = appPid;
    const quit = await Promise.race([
      app.close().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 90_000)),
    ]);
    appClosed = quit;
    if (!quit) {
      const sh = (cmd: string) => { try { return execSync(cmd, { encoding: 'utf8' }); } catch (e) { return String(e); } };
      console.log('--- processes still running:\n' +
        sh('ps -axo pid,ppid,stat,etime,command | grep -E "PsyNeuLink|rpc_server|conda|python" | grep -v grep'));
      console.log(`--- files held open by the app (pid ${electronPid}):\n` +
        sh(`lsof -p ${electronPid} 2>/dev/null | grep -vE " (REG|DIR) " | head -40`));
      console.log('--- end of ~/psyneulinkviewer.log:\n' + sh('tail -40 ~/psyneulinkviewer.log'));
      if (electronPid) {
        try { process.kill(electronPid, 'SIGKILL'); } catch { /* already gone */ }
        killBackends();
      }
      appClosed = true;
      throw new Error('The app did not quit within 90 s after switching to the conda environment');
    }
    await expect.poll(() => portIsOpen(50051), { timeout: 20_000 }).toBe(false);
  });
});
