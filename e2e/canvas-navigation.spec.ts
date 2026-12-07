/**
 * Moving around the canvas, with the Cohen & Huston (1994) Stroop model, which is much taller
 * than the window: it opens zoomed out to fit (down to 50%), scrolling pans, pinching or ⌘/Ctrl
 * + scroll zooms around the pointer, and the zoom buttons zoom, reset and fit.
 *
 * Below, the original description of the setup this file shares with published-models.spec.ts:
 *
 * Checks that what the viewer shows and runs is the model in the file, the way a researcher would
 * use it: the diagram (recurrent layers, names with spaces), the values the script set, the link
 * weights, and runs whose results match plain PsyNeuLink on the same file, before and after a
 * parameter is changed in the app. Expected results come from the app's own bundled Python running
 * the model directly, so the test keeps working when PsyNeuLink is upgraded.
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e published-models
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const MODEL_SRC = path.join(__dirname, '..', 'test_models', 'published', 'Cohen_Huston1994_Stroop.py');
const COMPOSITION = 'Bidirectional Stroop Model';
const LAYERS = ['COLORS HIDDEN', 'COLORS_INPUT', 'RESPONSE', 'TASK', 'TASK_INPUT', 'WORDS HIDDEN', 'WORDS_INPUT'];
// Color naming, incongruent: red ink, the word GREEN.
const TRIAL = "{'COLORS_INPUT': [1, 0, 0], 'WORDS_INPUT': [0, 1, 0], 'TASK_INPUT': [1, 0]}";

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

// One run of the model file in plain PsyNeuLink, with the app's bundled Python: every output
// unit's value after the trial, in the order of the composition's results.
const plainRun = (file: string): number[] => {
  const python = path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');
  const script = `
import json, runpy, sys, warnings
warnings.simplefilter("ignore")
import numpy as np
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if getattr(v, "name", None) == sys.argv[2])
comp.run(inputs=eval(sys.argv[3]))
print("RESULT " + json.dumps([float(x) for value in comp.results[-1] for x in np.ravel(value)]))
`;
  const out = execFileSync(python, ['-c', script, file, COMPOSITION, TRIAL], { encoding: 'utf8', timeout: 300_000 });
  return JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));
};

const changedLines = (before: string, after: string) => {
  const a = before.split('\n');
  const b = after.split('\n');
  expect(b.length).toBe(a.length);
  return b.filter((line, i) => line !== a[i]);
};

test.describe.serial('Moving around the canvas', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;
  let model: string;

  // Run the model from the Run dialog and return each output unit's value for the trial, as the
  // app received them (in the order of the composition's results).
  const runInApp = async (): Promise<number[]> => {
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByText('Build', { exact: true }).click();
    await win.getByRole('button', { name: 'Run', exact: true }).click();
    const dropdowns = win.locator('[aria-haspopup="listbox"]');
    await dropdowns.nth(0).click();
    await win.getByRole('option', { name: COMPOSITION, exact: true }).click();
    await dropdowns.nth(1).click();
    await win.getByRole('option', { name: 'Insert the PNL model input' }).click();
    await win.getByPlaceholder('Insert the PNL').fill(TRIAL);
    await win.getByRole('button', { name: 'Run your model' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.length), { timeout: 240_000 }).toBeGreaterThan(0);
    const reply = await win.evaluate(() => (window as any).__rpc[0]);
    expect(reply.type, `the run failed: ${JSON.stringify(reply.payload)}`).toBe('send_run_results');
    // The results are in the Visualise view, one series per output unit.
    await expect(win.getByText(`${COMPOSITION} results: RESPONSE [0]`)).toBeVisible();
    const results = JSON.parse(reply.payload).results;
    return results.map((series: any) => series.info[series.info.length - 1].y);
  };

  // Change a value in a layer's properties panel, as a user would.
  const setProperty = async (layer: string, label: string, value: string) => {
    await win.getByText('Build', { exact: true }).click();
    const node = win.locator(`.node[data-nodeid="${layer}"]`);
    await node.click();
    await node.locator('.node-button').click();
    const field = node.locator(`label:has-text("${label}")`).locator('xpath=..').locator('input').first();
    await field.fill(value);
    await field.press('Tab');
    await node.locator('.node-button').click();
  };

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-published-'));
    // The viewer writes changes made in the app into the file, so work on a copy.
    model = path.join(work, 'Cohen_Huston1994_Stroop.py');
    fs.copyFileSync(MODEL_SRC, model);
    expect(await portIsOpen(50051), 'another viewer backend is already running').toBe(false);
    app = await _electron.launch({
      executablePath: appExecutable(APP),
      args: [`--user-data-dir=${path.join(work, 'userdata')}`],
      timeout: 60_000,
    });
    // See smoke.spec.ts: an Electron window keeps Playwright's 30 s default otherwise.
    app.context().setDefaultTimeout(60_000);
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('index.html')), { timeout: 60_000 }).toBe(true);
    win = app.windows().find((w) => w.url().endsWith('index.html'))!;
    await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
    // Record what the backend sends back (run results, errors), to compare numbers.
    await win.evaluate(() => {
      const w = window as any;
      w.__rpc = [];
      w.api.receive('fromRPC', (d: any) => w.__rpc.push(d));
    });
  });

  test.afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });


  const zoomLabel = () => win.getByRole('button', { name: 'Zoom level' });
  const zoom = async () => parseInt((await zoomLabel().textContent()) || '', 10);
  const box = async (id: string) => (await win.locator(`.node[data-nodeid="${id}"]`).boundingBox())!;
  // The part of the canvas between the tool bar and the Model Hierarchy panel.
  const visible = async () => {
    const canvas = (await win.locator('.canvas-widget').first().boundingBox())!;
    const tools = (await win.locator('.sidebar').first().boundingBox())!;
    const panel = (await win.locator('.MuiDrawer-paperAnchorRight').boundingBox())!;
    return { left: tools.x + tools.width, right: panel.x, top: canvas.y, bottom: canvas.y + canvas.height };
  };
  const open = async (file: string, layers: number) => {
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, file);
    await expect(win.locator('.node[data-nodeid]:has(.primary-node)')).toHaveCount(layers, { timeout: 60_000 });
  };

  test('a model taller than the window opens zoomed out, its top and full width in view', async () => {
    await open(model, LAYERS.length);
    await expect.poll(zoom).toBeLessThan(100);
    expect(await zoom()).toBeGreaterThanOrEqual(50);
    const area = await visible();
    const composition = await box(COMPOSITION);
    expect(composition.y).toBeGreaterThanOrEqual(area.top);
    // Fully in view across, unless even 50% is too wide for this screen.
    if (await zoom() > 50) {
      expect(composition.x).toBeGreaterThanOrEqual(area.left);
      expect(composition.x + composition.width).toBeLessThanOrEqual(area.right + 1);
    }
  });

  test('scrolling pans; Ctrl (or ⌘) + scroll zooms around the pointer', async () => {
    const area = await visible();
    const before = await box('TASK');
    const level = await zoom();
    await win.mouse.move((area.left + area.right) / 2, (area.top + area.bottom) / 2);
    // How far the page is told to scroll depends on the screen (×2 on a Retina display).
    await win.evaluate(() => {
      document.addEventListener('wheel', (e) => { (window as any).__scrolled = e.deltaY; }, { capture: true, once: true });
    });
    await win.mouse.wheel(0, 50);
    await expect.poll(() => win.evaluate(() => (window as any).__scrolled)).toBeGreaterThan(0);
    const scrolled = await win.evaluate(() => (window as any).__scrolled);
    await expect.poll(async () => Math.round((await box('TASK')).y)).toBe(Math.round(before.y - scrolled));
    expect((await box('TASK')).width).toBeCloseTo(before.width, 1);
    expect(await zoom()).toBe(level);
    // Zoom in with the pointer on TASK's centre: TASK stays under the pointer and gets bigger.
    const task = await box('TASK');
    const centre = { x: task.x + task.width / 2, y: task.y + task.height / 2 };
    await win.mouse.move(centre.x, centre.y);
    await win.keyboard.down('Control');
    await win.mouse.wheel(0, -100);
    await win.keyboard.up('Control');
    await expect.poll(zoom).toBeGreaterThan(level);
    const after = await box('TASK');
    expect(after.width).toBeGreaterThan(task.width);
    expect(after.x + after.width / 2).toBeCloseTo(centre.x, 0);
    expect(after.y + after.height / 2).toBeCloseTo(centre.y, 0);
  });

  test('the zoom buttons zoom in and out, go back to 100%, and fit the whole model', async () => {
    const level = await zoom();
    // (The label shows whole percentages.)
    const near = async (expected: number) => Math.abs((await zoom()) - expected) <= 1;
    await win.getByRole('button', { name: /^Zoom in/ }).click();
    await expect.poll(() => near(level * 1.25)).toBe(true);
    await win.getByRole('button', { name: /^Zoom out/ }).click();
    await expect.poll(() => near(level)).toBe(true);
    await zoomLabel().click();
    await expect.poll(zoom).toBe(100);
    await win.getByRole('button', { name: 'Fit to window' }).click();
    await expect.poll(zoom).toBeLessThan(50);
    const area = await visible();
    for (const layer of LAYERS) {
      const b = await box(layer);
      expect(b.x, layer).toBeGreaterThanOrEqual(area.left);
      expect(b.x + b.width, layer).toBeLessThanOrEqual(area.right + 1);
      expect(b.y, layer).toBeGreaterThanOrEqual(area.top);
      expect(b.y + b.height, layer).toBeLessThanOrEqual(area.bottom + 1);
    }
  });

  test('an opened composition is fitted in its window; coming back keeps the view', async () => {
    const level = await zoom();
    const before = await box('TASK');
    await win.locator('.node[data-nodeid] .MuiChip-root img').first().click();
    await expect(win.getByText('Return to parent')).toBeVisible();
    // Its layers are zoomed out to fit, the top ones in view, and the zoom controls work there.
    const dialog = (await win.locator('.MuiDialog-container .canvas-widget').first().boundingBox())!;
    await expect.poll(zoom).toBeLessThan(100);
    for (const layer of ['TASK_INPUT', 'TASK']) {
      const b = (await win.locator(`.MuiDialog-container .node[data-nodeid="${layer}"]`).boundingBox())!;
      expect(b.x, layer).toBeGreaterThanOrEqual(dialog.x);
      expect(b.x + b.width, layer).toBeLessThanOrEqual(dialog.x + dialog.width + 1);
      expect(b.y, layer).toBeGreaterThanOrEqual(dialog.y);
      expect(b.y + b.height, layer).toBeLessThanOrEqual(dialog.y + dialog.height + 1);
    }
    const inDialog = await zoom();
    await win.getByRole('button', { name: /^Zoom in/ }).click();
    await expect.poll(zoom).toBeGreaterThan(inDialog);
    await win.getByText('Return to parent').click();
    await expect.poll(zoom).toBe(level);
    const after = await box('TASK');
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
  });

  test('a layer dropped from the sidebar lands centred under the pointer, at any zoom', async () => {
    // It used to land a fixed 112 screen pixels up and to the left of the pointer, which at a small
    // zoom could put it outside the composition it was dropped on.
    await open(model, LAYERS.length);
    const buttons = win.locator('.sidebar [role=button]');
    const column = await buttons.evaluateAll((els) =>
      els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
    const canvas = win.locator('.canvas-widget').first();
    const added: string[] = [];
    for (const fit of [false, true]) {
      if (fit) await win.getByRole('button', { name: 'Fit to window' }).click();
      else await zoomLabel().click();                                   // 100%
      const area = await visible();
      const canvasBox = (await canvas.boundingBox())!;
      const drop = { x: area.left + (area.right - area.left) * 0.6, y: area.top + (area.bottom - area.top) * 0.4 };
      await buttons.nth(column[2]).click();                              // the layer types
      await win.locator('[draggable=true]').filter({ has: win.locator('[data-node-type="TransferMechanism"]') })
        .dragTo(canvas, { targetPosition: { x: drop.x - canvasBox.x, y: drop.y - canvasBox.y } });
      await win.keyboard.press('Escape');
      const layers = win.locator('.node[data-nodeid]:has(.primary-node)');
      await expect(layers).toHaveCount(LAYERS.length + added.length + 1);
      const name = (await layers.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')!)))
        .find((n) => !LAYERS.includes(n) && !added.includes(n))!;
      added.push(name);
      const layer = await box(name);
      expect(Math.abs(layer.x + layer.width / 2 - drop.x), `zoom ${await zoom()}%`).toBeLessThan(3);
      expect(Math.abs(layer.y + layer.height / 2 - drop.y), `zoom ${await zoom()}%`).toBeLessThan(3);
    }
  });


});
