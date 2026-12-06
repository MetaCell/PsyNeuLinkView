/**
 * A published model in the packaged app: the Cohen & Huston (1994) Stroop model from
 * PsyNeuLink's model library (test_models/published/Cohen_Huston1994_Stroop.py).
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

test.describe.serial('A published model: Cohen & Huston (1994) Stroop', () => {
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

  test('loads the model: every layer and every link, including recurrent ones', async () => {
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, model);
    const nodes = win.locator('.node[data-nodeid]:has(.primary-node)');
    await expect(nodes).toHaveCount(LAYERS.length, { timeout: 60_000 });
    expect(await nodes.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')).sort())).toEqual(LAYERS);
    await expect(win.locator('.treeViewer')).toContainText(COMPOSITION.slice(0, 18));
    // The composition's name chip, whose icon opens it, sits below the app's header (it used to
    // be drawn behind it, unreachable).
    const chip = (await win.locator('.node[data-nodeid] .MuiChip-root').first().boundingBox())!;
    const header = (await win.locator('.canvas-widget').first().boundingBox())!;
    expect(chip.y).toBeGreaterThanOrEqual(header.y);
    // 15 links: 11 between layers and each recurrent layer's link to itself, all drawn.
    const links = win.locator('path.link-hover-strip');
    await expect(links).toHaveCount(15);
    const paths = await links.evaluateAll((els) => els.map((e) => e.getAttribute('d') || ''));
    expect(paths.filter((d) => d.includes('NaN'))).toEqual([]);
    for (const layer of ['TASK', 'RESPONSE', 'COLORS HIDDEN', 'WORDS HIDDEN']) {
      await expect(win.locator(`path.link-hover-strip[data-sender="${layer}"][data-receiver="${layer}"]`)).toHaveCount(1);
    }
  });

  test('shows the values the script set', async () => {
    const node = win.locator('.node[data-nodeid="COLORS HIDDEN"]');
    await win.locator('.sidebar [role=button]').first().click();     // pointer (select) tool
    await node.click();
    await node.locator('.node-button').click();
    const field = (label: string) => node.locator(`label:has-text("${label}")`).locator('xpath=..').locator('input').first();
    // colors_hidden_layer = pnl.RecurrentTransferMechanism(function=pnl.Logistic(x_0=bias),
    //     hetero=inhibition, integration_rate=rate, ...) with bias 4.0, inhibition -2.0, rate 0.1
    await expect(field('Hetero')).toHaveValue('-2.0');
    await expect(field('Integration_rate')).toHaveValue('0.1');
    await expect(node).toContainText('pnl.Logistic(x_0=4.0)');
    await node.locator('.node-button').click();
  });

  test('shows a link\'s weights when hovering it', async () => {
    // Hover the middle of a link that's on screen (which ones are depends on the window size
    // and scrolling) and isn't under a layer.
    const target = await win.evaluate(() => {
      for (const el of Array.from(document.querySelectorAll('path.link-hover-strip')) as any[]) {
        const point = el.getPointAtLength(el.getTotalLength() / 2);
        const m = el.getScreenCTM();
        const x = point.x * m.a + point.y * m.c + m.e;
        const y = point.x * m.b + point.y * m.d + m.f;
        // Reachable there: the link is among what's under that point, and no layer or other
        // part of the window (header, sidebars) is above it.
        const under = document.elementsFromPoint(x, y);
        const linkIndex = under.indexOf(el);
        const blocked = under.slice(0, Math.max(linkIndex, 0)).some((e) => e.closest('.primary-node') || !e.closest('.canvas-widget, .react-draggable'));
        if (linkIndex >= 0 && !blocked) {
          return { x, y, sender: el.dataset.sender, receiver: el.dataset.receiver };
        }
      }
      return null;
    });
    expect(target, 'no link visible on screen').not.toBeNull();
    await win.mouse.move(target!.x, target!.y);
    const tooltip = win.getByRole('tooltip');
    await expect(tooltip).toContainText(`${target!.sender} → ${target!.receiver}`);
    await expect(tooltip).toContainText(/\d+ × \d+ weights/);
    await win.mouse.move(5, 300);
  });

  test('runs the model as written, with the same results as plain PsyNeuLink', async () => {
    const before = fs.readFileSync(model, 'utf8');
    const expected = plainRun(model);
    const first = await runInApp();
    expect(first.length).toBe(expected.length);
    first.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
    // Each run starts from the model as written, not from where the last run left off.
    const second = await runInApp();
    expect(second).toEqual(first);
    // Running doesn't touch the file.
    expect(fs.readFileSync(model, 'utf8')).toBe(before);
  });

  test('runs with a value changed in the app, written into the file as just that value', async () => {
    const before = fs.readFileSync(model, 'utf8');
    await setProperty('COLORS HIDDEN', 'Integration_rate', '0.2');
    const results = await runInApp();
    const after = fs.readFileSync(model, 'utf8');
    // Only that argument changes; the line's comment and the rest of the script stay.
    expect(changedLines(before, after)).toEqual(['    integration_rate=0.2,  # cohen-huston text says 0.01']);
    const expected = plainRun(model);
    results.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
  });

  test('Update Model writes only the changed value into the file', async () => {
    const before = fs.readFileSync(model, 'utf8');
    await setProperty('RESPONSE', 'Hetero', '-3.0');
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
      .toContain('python_model_updated');
    await expect.poll(() => changedLines(before, fs.readFileSync(model, 'utf8')), { timeout: 10_000 })
      .toEqual(['    hetero=-3.0,']);
  });
  test('Save As writes the script to the new file, and leaves the open one alone', async () => {
    const before = fs.readFileSync(model, 'utf8');
    const copy = path.join(work, 'Stroop copy.py');
    await win.evaluate(() => { (window as any).__rpc = []; });
    // What File > Save model sends once the user picked a file in the save dialog.
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'save_file_as', payload: p });
    }, copy);
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 60_000 })
      .toContain('python_model_updated');
    // The copy is the script itself (with the values changed in the app written in), not a
    // version regenerated from the diagram; the open file is untouched.
    expect(fs.readFileSync(copy, 'utf8')).toBe(before);
    expect(fs.readFileSync(model, 'utf8')).toBe(before);
    // The app now works on the copy: a value changed next goes into the copy only.
    await setProperty('TASK', 'Integration_rate', '0.3');
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 60_000 })
      .toContain('python_model_updated');
    await expect.poll(() => changedLines(before, fs.readFileSync(copy, 'utf8')), { timeout: 10_000 })
      .toEqual(['    integration_rate=0.3,']);
    expect(fs.readFileSync(model, 'utf8')).toBe(before);
    model = copy;
  });

  test('a layer added in the app is written into the file as new lines, and runs like plain PsyNeuLink', async () => {
    const before = fs.readFileSync(model, 'utf8');
    await win.getByText('Build', { exact: true }).click();
    const canvas = win.locator('.canvas-widget').first();
    const buttons = win.locator('.sidebar [role=button]');
    const tool = async (index: number) => {
      const column = await buttons.evaluateAll((els) =>
        els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
      return buttons.nth(column[index]);
    };
    // Drop a layer on the composition's box, on a free spot in view (the model is taller than the
    // screen), clear of the layer-type menu: the new layer is centred on it, and mustn't cover one.
    const layers = win.locator('.node[data-nodeid]:has(.primary-node)');
    const canvasBox = (await canvas.boundingBox())!;
    const panel = (await win.locator('.MuiDrawer-paperAnchorRight').boundingBox())!;
    const box = (await win.locator(`.node[data-nodeid="${COMPOSITION}"]`).boundingBox())!;
    const taken = await layers.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const size = taken[0].width;                        // a layer's size at this zoom
    const spots = [0.2, 0.4, 0.6, 0.8].flatMap((fx) => [0.1, 0.2, 0.3, 0.4, 0.5].map((fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy })));
    const free = spots.find((s) => s.x > canvasBox.x + 330 && s.x < panel.x - size && s.y > canvasBox.y + size
      && s.y < canvasBox.y + canvasBox.height - size
      && taken.every((r: any) => s.x < r.left - size || s.x > r.right + size || s.y < r.top - size || s.y > r.bottom + size));
    expect(free, 'no free spot in the composition on this screen').toBeDefined();
    await (await tool(2)).click();
    await win.locator('[draggable=true]').filter({ has: win.locator('[data-node-type="TransferMechanism"]') })
      .dragTo(canvas, { targetPosition: { x: free!.x - canvasBox.x, y: free!.y - canvasBox.y } });
    await expect(layers).toHaveCount(LAYERS.length + 1);
    const added = (await layers.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')!)))
      .find((n) => !LAYERS.includes(n))!;
    await win.keyboard.press('Escape');
    // Link it both ways with TASK, a recurrent layer.
    await (await tool(3)).click();
    for (const [from, to] of [['TASK', added], [added, 'TASK']]) {
      await win.locator(`.node[data-nodeid="${from}"]`).click();
      await win.locator(`.node[data-nodeid="${to}"]`).click();
      await expect(win.locator(`path.link-hover-strip[data-sender="${from}"][data-receiver="${to}"]`)).toHaveCount(1);
    }
    await (await tool(0)).click();

    const results = await runInApp();
    // Nothing to ask: adding doesn't rewrite the script.
    await expect(win.getByText('Rewrite the script?')).toHaveCount(0);
    const after = fs.readFileSync(model, 'utf8');
    // The script is as it was, plus the new lines, which use its own variables.
    expect(after.startsWith(before.trimEnd())).toBe(true);
    const lines = after.slice(before.trimEnd().length).split('\n').filter((l) => l.trim());
    expect(lines[0]).toBe('# Added in PsyNeuLink Viewer');
    expect(lines).toContain(`Bidirectional_Stroop.add_node(${added})`);
    expect(lines.some((l) => l.includes(`sender = task_layer, receiver = ${added}`))).toBe(true);
    expect(lines.some((l) => l.includes(`sender = ${added}, receiver = task_layer`))).toBe(true);
    const expected = plainRun(model);
    expect(results.length).toBe(expected.length);
    results.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
  });
  test('a layer dragged out of the composition: asks, then PsyNeuLink rewrites the script', async () => {
    const before = fs.readFileSync(model, 'utf8');
    const beforeCopy = path.join(work, 'before-rewrite.py');
    fs.writeFileSync(beforeCopy, before);
    await win.getByText('Build', { exact: true }).click();
    const buttons = win.locator('.sidebar [role=button]');
    const column = await buttons.evaluateAll((els) =>
      els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
    await buttons.nth(column[0]).click();                 // the select tool
    // Zoom out to see the whole model, then drag TASK_INPUT out of the composition's box, to its
    // right (left of the Model Hierarchy).
    await win.getByRole('button', { name: 'Fit to window' }).click();
    const box = (await win.locator(`.node[data-nodeid="${COMPOSITION}"]`).boundingBox())!;
    const panel = (await win.locator('.MuiDrawer-paperAnchorRight').boundingBox())!;
    const task = (await win.locator('.node[data-nodeid="TASK_INPUT"]').boundingBox())!;
    const target = { x: (box.x + box.width + panel.x) / 2, y: task.y + task.height / 2 };
    expect(target.x - (box.x + box.width), 'no room right of the composition on this screen').toBeGreaterThan(10);
    await win.mouse.move(task.x + task.width / 2, task.y + task.height / 2);
    await win.mouse.down();
    await win.mouse.move(target.x, target.y, { steps: 15 });
    await win.mouse.up();

    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
    await expect(win.getByText('Rewrite the script?')).toBeVisible();
    await expect(win.getByText(/a layer was moved to another composition/)).toBeVisible();
    await win.getByRole('button', { name: 'Rewrite the script' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
      .toContain('model_loaded');
    // The diagram is the new file's: TASK_INPUT is still there, without its links.
    await expect(win.locator('.node[data-nodeid="TASK_INPUT"]')).toHaveCount(1);
    await expect(win.locator('path.link-hover-strip[data-sender="TASK_INPUT"]')).toHaveCount(0);

    // The new script is the old model with TASK_INPUT taken out: same weights, same results.
    const python = path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');
    const describe = `
import json, runpy, sys, warnings
warnings.simplefilter("ignore")
import numpy as np
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition) and v.name == sys.argv[2])
if sys.argv[3] == "remove":
    comp.remove_node(next(n for n in comp.nodes if n.name == "TASK_INPUT"))
links = sorted([p.sender.owner.name, p.receiver.owner.name, np.round(np.asarray(p.parameters.matrix.get(), dtype=float), 9).tolist()]
               for p in comp.projections if "Interface" not in type(p.sender.owner).__name__ + type(p.receiver.owner).__name__)
nodes = {n.name: n for n in comp.nodes}
comp.run(inputs={nodes["COLORS_INPUT"]: [[1, 0, 0]], nodes["WORDS_INPUT"]: [[0, 1, 0]]})
print("RESULT " + json.dumps({"nodes": sorted(nodes), "links": links,
                              "results": [float(x) for v in comp.results[-1] for x in np.ravel(v)]}))
`;
    const plainDescribe = (file: string, remove: boolean) => JSON.parse(execFileSync(python, ['-c', describe, file, COMPOSITION, remove ? 'remove' : 'keep'],
      { encoding: 'utf8', timeout: 300_000 }).split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));
    const expected = plainDescribe(beforeCopy, true);
    const got = plainDescribe(model, false);
    expect(got.nodes).toEqual(expected.nodes);
    expect(got.links).toEqual(expected.links);
    got.results.forEach((v: number, i: number) => expect(v).toBeCloseTo(expected.results[i], 6));
    expect(fs.readFileSync(model, 'utf8')).not.toBe(before);
  });
});
