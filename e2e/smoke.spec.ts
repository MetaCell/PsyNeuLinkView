/**
 * Smoke test for the packaged PsyNeuLink Viewer app: the basic things a user does.
 *
 * Run against a built app (see e2e/README.md):
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e
 *
 * The test works on temporary copies of the models in test_models/working_tests, because
 * the viewer writes layout changes back into the model's .py file.
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const MODELS_SRC = path.join(__dirname, '..', 'test_models', 'working_tests');

function appExecutable(app: string): string {
  // Accept either the .app bundle or the executable inside it.
  if (!app.endsWith('.app')) return app;
  const dir = path.join(app, 'Contents', 'MacOS');
  return path.join(dir, fs.readdirSync(dir)[0]);
}

function portIsOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

test.describe.serial('PsyNeuLink Viewer smoke test', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;

  // Equivalent of File > Open: the main process sends this message after the native dialog,
  // which Playwright can't click.
  const openModel = (file: string) =>
    win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, file);

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-e2e-'));
    fs.mkdirSync(path.join(work, 'models'));
    for (const f of fs.readdirSync(MODELS_SRC)) {
      fs.copyFileSync(path.join(MODELS_SRC, f), path.join(work, 'models', f));
    }
    expect(await portIsOpen(50051), 'another viewer backend is already running').toBe(false);

    app = await _electron.launch({
      executablePath: appExecutable(APP),
      // Keep Electron's data out of the real ~/Library.
      args: [`--user-data-dir=${path.join(work, 'userdata')}`],
      timeout: 60_000,
    });
    // 60 s for each click or check on the app window. playwright.config.ts can't set this: its
    // actionTimeout only reaches browser pages, not an Electron app's windows, which keep
    // Playwright's 30 s default. Right after a first launch the window is busy loading its code
    // (~5 s in an Intel VM, several times that on GitHub's Intel runners).
    app.context().setDefaultTimeout(60_000);
    // A splash window opens first; the main window loads index.html.
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('index.html')), { timeout: 60_000 }).toBe(true);
    win = app.windows().find((w) => w.url().endsWith('index.html'))!;
  });

  test.afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('starts PsyNeuLink and shows the startup message', async () => {
    // Either we catch the message, or startup was already done by the time we looked.
    const wall = win.locator('#pnl-wall');
    if (await wall.isVisible()) {
      await expect(wall).toContainText('Starting PsyNeuLink');
    }
    // Wait for the backend itself: on a slow machine the overlay may not even be rendered yet
    // when we first look, so "overlay hidden" alone isn't proof that startup finished.
    await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await expect(wall.first()).toBeHidden({ timeout: 120_000 });
    await expect(win.getByText('Build', { exact: true })).toBeVisible();
  });

  test('loads a model and draws its mechanisms', async () => {
    await openModel(path.join(work, 'models', 'pnlv-plotting-test.py'));
    const nodes = win.locator('.node[data-nodeid]:has(.primary-node)');
    await expect(nodes).toHaveCount(3, { timeout: 60_000 });
    expect(await nodes.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')).sort()))
      .toEqual(['input', 'mid', 'output']);
    await expect(win.locator('.treeViewer')).toContainText('comp');
  });

  test('selects a mechanism and shows its properties', async () => {
    await win.locator('.sidebar [role=button]').first().click();     // pointer (select) tool
    const mid = win.locator('.node[data-nodeid="mid"]');
    await mid.click();
    const toggle = mid.locator('.node-button');
    await expect(toggle).toContainText('Show properties');
    await toggle.click();
    await expect(toggle).toContainText('Hide properties');
    // mid is pnl.ProcessingMechanism(function=pnl.Linear(slope=2)) in the model file.
    await expect(mid).toContainText('pnl.Linear(slope=2');
    await test.info().attach('properties', { body: await win.screenshot(), contentType: 'image/png' });
  });

  test('runs the model and shows the Visualise view', async () => {
    await win.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(win.getByText('Run your model').first()).toBeVisible();
    // The dialog's two dropdowns (MUI selects): what to run, then how to give the input.
    const dropdowns = win.locator('[aria-haspopup="listbox"]');
    await dropdowns.nth(0).click();
    await win.getByRole('option', { name: 'comp', exact: true }).click();
    await dropdowns.nth(1).click();
    await win.getByRole('option', { name: 'Insert the PNL model input' }).click();
    await win.getByPlaceholder('Insert the PNL').fill('[1, 2, 3]');
    await win.getByRole('button', { name: 'Run your model' }).click();
    // On success the app switches to the Visualise view (its sidebar has a Search box);
    // on failure it shows an error dialog instead.
    await expect(win.getByPlaceholder('Search')).toBeVisible({ timeout: 120_000 });
    await expect(win.getByText(/^comp resul/)).toBeVisible();   // the run's results, ready to plot
    await test.info().attach('after run', { body: await win.screenshot(), contentType: 'image/png' });
    await win.getByText('Build', { exact: true }).click();
    await expect(win.locator('.node[data-nodeid="mid"]')).toBeVisible();
  });

  test('loading another model replaces the first', async () => {
    await openModel(path.join(work, 'models', 'ex_pnl_model_learning.py'));
    const nodes = win.locator('.node[data-nodeid]:has(.primary-node)');
    await expect(nodes).toHaveCount(5, { timeout: 60_000 });
    expect(await nodes.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')).sort()))
      .toEqual(['A', 'B', 'C', 'D', 'E']);
    await expect(win.locator('.treeViewer')).toContainText('comp1');
    await expect(win.locator('.node[data-nodeid="mid"]')).toHaveCount(0);
  });

  test('quitting stops the Python backend', async () => {
    await app.close();
    await expect.poll(() => portIsOpen(50051), { timeout: 20_000 }).toBe(false);
  });
});
