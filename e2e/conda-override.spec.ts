/**
 * Optional test: switching the app from its bundled Python to a conda environment the user
 * already has, through PNL Settings > Select Conda Environment.
 *
 * Runs only when PSNLV_CONDA_ENV names a conda environment with a PsyNeuLink version the viewer
 * supports. Create one from package/macos/environment.yml
 * (`conda env create -n psnl015 -f package/macos/environment.yml`). PsyNeuLink 0.21 changed its
 * logging API and the viewer can't load models with it yet.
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
// Executable of the running backend (the Python running rpc_server.py), or '' if none.
// `conda run` starts it as plain `python ...`, so read the binary path rather than the command line.
const serverCommand = () => {
  try {
    const pid = execSync('ps -axo pid,command', { encoding: 'utf8' }).split('\n')
      .find((l) => l.includes('rpc_server.py') && !l.includes('conda run'))?.trim().split(/\s+/)[0];
    if (!pid) return '';
    return execSync(`lsof -a -p ${pid} -d txt -Fn`, { encoding: 'utf8' })
      .split('\n').find((l) => l.startsWith('n') && /python/.test(l))?.slice(1) || '';
  } catch { return ''; }
};

test.describe.serial('Switching to a conda environment', () => {
  let app: ElectronApplication;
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
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('index.html')), { timeout: 60_000 }).toBe(true);
    win = app.windows().find((w) => w.url().endsWith('index.html'))!;
    // Wait for the backend itself: on a slow machine the startup overlay may not be rendered yet
    // when we first look, so "overlay hidden" alone isn't proof that startup finished.
    await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
  });

  test.afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('starts on the bundled Python', async () => {
    await expect.poll(serverCommand, { timeout: 30_000 }).toContain('.app/Contents/Resources/python/bin/python3');
  });

  test('lists conda environments and switches to the chosen one', async () => {
    // What PNL Settings > Select Conda Environment does.
    await win.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'select_conda_env' });
    });
    await win.locator('[aria-haspopup="listbox"]').first().click();
    await win.getByRole('option', { name: CONDA_ENV, exact: true }).click();
    await win.getByRole('button', { name: 'Save conda environment' }).click();
    // The old server stops and one from the conda env starts; wait for the new one to be serving.
    await expect.poll(serverCommand, { timeout: 240_000, intervals: [1_000] }).toContain(`/envs/${CONDA_ENV}/`);
    await expect.poll(() => portIsOpen(50051), { timeout: 120_000, intervals: [1_000] }).toBe(true);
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
    await app.close();
    await expect.poll(() => portIsOpen(50051), { timeout: 20_000 }).toBe(false);
  });
});
