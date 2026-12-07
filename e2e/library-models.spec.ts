/**
 * Published models from PsyNeuLink's model library (test_models/published, each the library's
 * script cut down to the model), put through the checks the Cohen & Huston Stroop model passes
 * (published-models.spec.ts): opening, values shown, link weights, running like plain PsyNeuLink,
 * changed values written into the file, Save As, an added layer, a layer dragged out of its
 * composition.
 *
 * Each check starts from a fresh copy of the model, so one failing doesn't hide the others.
 * Inputs: every input layer of the composition at 1, worked out by PsyNeuLink from the model. Expected
 * results come from the app's bundled Python running the file directly.
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e library-models
 *
 * CI runs it on Apple Silicon only (PSNLV_SKIP_LIBRARY_MODELS is set on Intel, whose runners are
 * too slow for it; see .github/workflows/macos-app.yml). It checks the viewer's own logic, which
 * is the same on both.
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const PUBLISHED = path.join(__dirname, '..', 'test_models', 'published');

// label: the field in the properties panel; param: the argument the change goes into.
type Value = { layer: string, label: string, param: string, value: string };
type Model = {
  file: string,
  composition: string,
  layers: string[],
  links: number,
  shown: Value[],         // values the script set, as the properties panel should show them
  change: Value,          // changed before a run
  update: Value,          // changed before Update Model, and (on another layer) after Save As
  linkWith: string,       // a new layer is linked both ways with this one
  dragOut: string,        // dragged out of the composition
  // PsyNeuLink's exporter writes a script for this model that doesn't build, even with nothing
  // changed, so the app can't rewrite it: it should say so and leave the file alone.
  cantRewrite?: string,
  // The model has noise, and the app's runs can't be seeded: runs are compared by their number of
  // results only (src/server/tests/test_published_models.py compares the values, seeded).
  noisy?: boolean,
};

const MODELS: Model[] = [
  {
    file: 'Botvinick2001_ConflictMonitoring.py',
    composition: 'CONFLICT MONITORING_SYSTEM',
    layers: ['COLOR HIDDEN', 'COLOR INPUT', 'RESPONSE', 'TASK DEMAND', 'TASK INPUT', 'WORD HIDDEN', 'WORD INPUT'],
    links: 15,
    shown: [{ layer: 'COLOR HIDDEN', label: 'Hetero', param: 'hetero', value: '-2.0' },
            { layer: 'COLOR HIDDEN', label: 'Integration_rate', param: 'integration_rate', value: '0.01' }],
    change: { layer: 'COLOR HIDDEN', label: 'Integration_rate', param: 'integration_rate', value: '0.02' },
    update: { layer: 'RESPONSE', label: 'Hetero', param: 'hetero', value: '-3.0' },
    linkWith: 'TASK DEMAND',
    dragOut: 'TASK INPUT',
    cantRewrite: 'the DECISION ENERGY output port (pnl.Stability)',
  },
  {
    file: 'Cohen_Huston1994_HorseRace.py',
    composition: 'FEEDFORWARD_STROOP_SYSTEM',
    layers: ['COLORS HIDDEN', 'COLORS_INPUT', 'RESPONSE', 'TASK', 'TASK_INPUT', 'WORDS HIDDEN', 'WORDS_INPUT'],
    links: 15,
    shown: [{ layer: 'COLORS HIDDEN', label: 'Hetero', param: 'hetero', value: '-2.0' },
            { layer: 'COLORS HIDDEN', label: 'Integration_rate', param: 'integration_rate', value: '0.1' }],
    change: { layer: 'COLORS HIDDEN', label: 'Integration_rate', param: 'integration_rate', value: '0.2' },
    update: { layer: 'RESPONSE', label: 'Hetero', param: 'hetero', value: '-3.0' },
    linkWith: 'TASK',
    dragOut: 'TASK_INPUT',
  },
  {
    file: 'Kalanthroff2018_PCTC.py',
    composition: 'PCTC_MODEL',
    layers: ['BIAS', 'COLORS_INPUT', 'COLOR_LAYER', 'PROACTIVE_CONTROL', 'RESPONSE_LAYER', 'TASK_LAYER', 'WORDS_INPUT', 'WORD_LAYER'],
    links: 16,
    shown: [{ layer: 'COLOR_LAYER', label: 'Hetero', param: 'hetero', value: '-1.3' },
            { layer: 'COLOR_LAYER', label: 'Integration_rate', param: 'integration_rate', value: '0.03' }],
    change: { layer: 'COLOR_LAYER', label: 'Integration_rate', param: 'integration_rate', value: '0.06' },
    update: { layer: 'RESPONSE_LAYER', label: 'Hetero', param: 'hetero', value: '-3.0' },
    linkWith: 'TASK_LAYER',
    dragOut: 'BIAS',
    cantRewrite: 'the custom functions on output ports',
  },
  {
    file: 'Gilzenrat2002_LC.py',
    composition: 'Composition-0',
    layers: ['DECISION LAYER', 'INPUT LAYER', 'LC', 'LC ObjectiveMechanism', 'RESPONSE'],
    links: 8,
    shown: [{ layer: 'DECISION LAYER', label: 'Competition', param: 'competition', value: '1.0' },
            { layer: 'DECISION LAYER', label: 'Time_step_size', param: 'time_step_size', value: '0.02' }],
    change: { layer: 'DECISION LAYER', label: 'Competition', param: 'competition', value: '2.0' },
    update: { layer: 'RESPONSE', label: 'Auto', param: 'self_excitation', value: '3.0' },
    linkWith: 'DECISION LAYER',
    dragOut: 'RESPONSE',
    cantRewrite: 'the LC\'s ObjectiveMechanism, built inline',
    noisy: true,
  },
  {
    file: 'Nieuwenhuis2005_AttentionalBlink.py',
    composition: 'Composition-0',
    layers: ['Combine values', 'DECISION LAYER', 'INPUT LAYER', 'LC', 'RESPONSE LAYER'],
    links: 8,
    shown: [{ layer: 'DECISION LAYER', label: 'Hetero', param: 'hetero', value: '-1.0' },
            { layer: 'DECISION LAYER', label: 'Time_step_size', param: 'time_step_size', value: '0.02' }],
    // An LCAMechanism's panel has no Integration_rate.
    change: { layer: 'DECISION LAYER', label: 'Competition', param: 'competition', value: '2.0' },
    // Auto is also self_excitation, which the script sets: the change goes into that argument.
    update: { layer: 'RESPONSE LAYER', label: 'Auto', param: 'self_excitation', value: '3.0' },
    linkWith: 'DECISION LAYER',
    dragOut: 'RESPONSE LAYER',
    cantRewrite: 'the LC\'s ObjectiveMechanism, built inline',
  },
];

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
const python = () => path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');

// Plain PsyNeuLink on a file: its composition's input layers (each at 1, as a trial), and every
// output unit's value after running that trial. remove: a layer to take out of the composition
// first (Composition.remove_node). Also the layers and the links with their weights.
const PLAIN = `
import json, runpy, sys, warnings
warnings.simplefilter("ignore")
import numpy as np
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition) and v.name == sys.argv[2])
if sys.argv[3]:
    comp.remove_node(next(n for n in comp.nodes if n.name == sys.argv[3]))
nodes = {n.name: n for n in comp.nodes}
if sys.argv[4]:
    trial = {k: v for k, v in json.loads(sys.argv[4]).items() if k in nodes}
else:
    comp._analyze_graph()
    trial = {str(n.name): np.ones_like(np.asarray(n.defaults.variable, dtype=float)).tolist()
             for n in comp.get_nodes_by_role(pnl.NodeRole.INPUT)}
# Control links (e.g. an LC's) have no weights.
links = sorted([p.sender.owner.name, p.receiver.owner.name,
                np.round(np.asarray(p.parameters.matrix.get(), dtype=float), 9).tolist() if hasattr(p.parameters, "matrix") else None]
               for p in comp.projections if "Interface" not in type(p.sender.owner).__name__ + type(p.receiver.owner).__name__)
comp.run(inputs={nodes[k]: [v] for k, v in trial.items()})
print("RESULT " + json.dumps({"trial": trial, "nodes": sorted(nodes), "links": links,
                              "results": [float(x) for v in comp.results[-1] for x in np.ravel(v)]}))
`;
type Plain = { trial: { [layer: string]: number[][] }, nodes: string[], links: any[], results: number[] };
const plain = (file: string, composition: string, remove = '', trial = ''): Plain => JSON.parse(
  execFileSync(python(), ['-c', PLAIN, file, composition, remove, trial], { encoding: 'utf8', timeout: 300_000 })
    .split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));

const changedLines = (before: string, after: string) => {
  const a = before.split('\n');
  const b = after.split('\n');
  expect(b.length).toBe(a.length);
  return b.filter((line, i) => line !== a[i]);
};
const assigns = (v: Value) => new RegExp(`\\b${v.param}\\s*=\\s*${v.value.replace(/[.\-]/g, (c) => `\\${c}`)}\\s*[,)]`);

let app: ElectronApplication;
let win: Page;
let work: string;

test.skip(!!process.env.PSNLV_SKIP_LIBRARY_MODELS, 'Library models run on Apple Silicon only in CI');

test.beforeAll(async () => {
  test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-library-'));
  // After a failure Playwright starts a new worker; wait for the previous app's backend to go.
  await expect.poll(() => portIsOpen(50051), { timeout: 60_000 }).toBe(false);
  app = await _electron.launch({
    executablePath: appExecutable(APP),
    args: [`--user-data-dir=${path.join(work, 'userdata')}`],
    timeout: 60_000,
  });
  app.context().setDefaultTimeout(30_000);
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('index.html')), { timeout: 60_000 }).toBe(true);
  win = app.windows().find((w) => w.url().endsWith('index.html'))!;
  await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
  await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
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

for (const m of MODELS) {
  test.describe(m.file, () => {
    // A fresh copy of the model, opened in the app.
    const open = async (check: string) => {
      const file = path.join(work, `${check} ${m.file}`);
      fs.copyFileSync(path.join(PUBLISHED, m.file), file);
      await win.keyboard.press('Escape');
      await win.evaluate(() => { (window as any).__rpc = []; });
      await win.evaluate((p) => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
      }, file);
      // Wait for the backend's reply, so it isn't taken for the reply to what the check does next.
      await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 60_000 })
        .toContain('model_loaded');
      await expect(win.locator(`.node[data-nodeid="${m.composition}"]`)).toHaveCount(1, { timeout: 60_000 });
      await expect(win.locator(`.node[data-nodeid="${m.linkWith}"]`)).toHaveCount(1);
      return file;
    };
    const tool = async (index: number) => {
      const buttons = win.locator('.sidebar [role=button]');
      const column = await buttons.evaluateAll((els) =>
        els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
      return buttons.nth(column[index]);
    };
    const runInApp = async (trial: object): Promise<number[]> => {
      await win.evaluate(() => { (window as any).__rpc = []; });
      await win.getByText('Build', { exact: true }).click();
      await win.getByRole('button', { name: 'Run', exact: true }).click();
      const dropdowns = win.locator('[aria-haspopup="listbox"]');
      await dropdowns.nth(0).click();
      await win.getByRole('option', { name: m.composition, exact: true }).click();
      await dropdowns.nth(1).click();
      await win.getByRole('option', { name: 'Insert the PNL model input' }).click();
      await win.getByPlaceholder('Insert the PNL').fill(JSON.stringify(trial));
      await win.getByRole('button', { name: 'Run your model' }).click();
      await expect.poll(() => win.evaluate(() => (window as any).__rpc.length), { timeout: 240_000 }).toBeGreaterThan(0);
      const reply = await win.evaluate(() => (window as any).__rpc[0]);
      expect(reply.type, `the run failed: ${JSON.stringify(reply.payload)}`).toBe('send_run_results');
      const results = JSON.parse(reply.payload).results;
      await win.getByText('Build', { exact: true }).click();
      return results.map((series: any) => series.info[series.info.length - 1].y);
    };
    const setProperty = async (v: Value) => {
      await win.getByText('Build', { exact: true }).click();
      await (await tool(0)).click();
      const node = win.locator(`.node[data-nodeid="${v.layer}"]`);
      await node.click();
      await node.locator('.node-button').click();
      const field = node.locator(`label:has-text("${v.label}")`).locator('xpath=..').locator('input').first();
      await field.fill(v.value);
      await field.press('Tab');
      await node.locator('.node-button').click();
    };
    const updateModel = async () => {
      await win.evaluate(() => { (window as any).__rpc = []; });
      await win.getByRole('button', { name: 'Update Model' }).click();
      await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
        .toContain('python_model_updated');
    };
    const expectSameResults = (got: number[], expected: number[]) => {
      expect(got.length).toBe(expected.length);
      if (m.noisy) return;
      got.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
    };

    test('1 opens: every layer and every link', async () => {
      await open('open');
      const nodes = win.locator('.node[data-nodeid]:has(.primary-node)');
      await expect.poll(async () => (await nodes.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')))).sort(),
        { timeout: 30_000 }).toEqual(m.layers);
      const drawn = win.locator('path.link-hover-strip');
      await expect.poll(async () => new Set(await drawn.evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-sender')} -> ${e.getAttribute('data-receiver')}`))).size).toBe(m.links);
      const paths = await drawn.evaluateAll((els) => els.map((e) => e.getAttribute('d') || ''));
      expect(paths.filter((d) => d.includes('NaN'))).toEqual([]);
    });

    test('2 shows the values the script set', async () => {
      await open('values');
      await (await tool(0)).click();
      for (const v of m.shown) {
        const node = win.locator(`.node[data-nodeid="${v.layer}"]`);
        await node.click();
        await node.locator('.node-button').click();
        const field = node.locator(`label:has-text("${v.label}")`).locator('xpath=..').locator('input').first();
        await expect(field, `${v.layer} ${v.label}`).toHaveValue(v.value);
        await node.locator('.node-button').click();
      }
    });

    test('3 shows a link\'s weights when hovering it', async () => {
      await open('weights');
      await win.getByRole('button', { name: 'Fit to window' }).click();
      const target = await win.evaluate(() => {
        for (const el of Array.from(document.querySelectorAll('path.link-hover-strip')) as any[]) {
          const point = el.getPointAtLength(el.getTotalLength() / 2);
          const mtx = el.getScreenCTM();
          const x = point.x * mtx.a + point.y * mtx.c + mtx.e;
          const y = point.x * mtx.b + point.y * mtx.d + mtx.f;
          const under = document.elementsFromPoint(x, y);
          const linkIndex = under.indexOf(el);
          const blocked = under.slice(0, Math.max(linkIndex, 0)).some((e) => e.closest('.primary-node') || !e.closest('.canvas-widget, .react-draggable'));
          if (linkIndex >= 0 && !blocked) return { x, y, sender: el.dataset.sender, receiver: el.dataset.receiver };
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

    test('4 runs like plain PsyNeuLink', async () => {
      const file = await open('run');
      const before = fs.readFileSync(file, 'utf8');
      const expected = plain(file, m.composition);
      const first = await runInApp(expected.trial);
      expectSameResults(first, expected.results);
      // Each run starts from the model as written.
      if (!m.noisy) expect(await runInApp(expected.trial)).toEqual(first);
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
    });

    test('5a runs with a value changed in the app, written into the file as just that value', async () => {
      const file = await open('change');
      const before = fs.readFileSync(file, 'utf8');
      const trial = plain(file, m.composition).trial;
      await setProperty(m.change);
      const results = await runInApp(trial);
      const lines = changedLines(before, fs.readFileSync(file, 'utf8'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(assigns(m.change));
      expectSameResults(results, plain(file, m.composition).results);
    });

    test('5b Update Model writes only the changed value into the file', async () => {
      const file = await open('update');
      const before = fs.readFileSync(file, 'utf8');
      await setProperty(m.update);
      await updateModel();
      const lines = changedLines(before, fs.readFileSync(file, 'utf8'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(assigns(m.update));
    });

    test('6 Save As writes the script to the new file, and leaves the open one alone', async () => {
      const file = await open('saveas');
      const before = fs.readFileSync(file, 'utf8');
      const copy = path.join(work, `saveas copy ${m.file}`);
      await win.evaluate(() => { (window as any).__rpc = []; });
      await win.evaluate((p) => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('electron').ipcRenderer.emit('fromMain', {}, { type: 'save_file_as', payload: p });
      }, copy);
      await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 60_000 })
        .toContain('python_model_updated');
      expect(fs.readFileSync(copy, 'utf8')).toBe(before);
      // The app now works on the copy.
      await setProperty(m.update);
      await updateModel();
      const lines = changedLines(before, fs.readFileSync(copy, 'utf8'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(assigns(m.update));
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
    });

    test('7 a layer added in the app is written as new lines, and runs like plain PsyNeuLink', async () => {
      const file = await open('add');
      const before = fs.readFileSync(file, 'utf8');
      const trial = plain(file, m.composition).trial;
      // Dropped at the zoom the model opens at (where the free spots below are worked out).
      const layers = win.locator('.node[data-nodeid]:has(.primary-node)');
      const count = await layers.count();
      // Drop a layer on the composition's box, on a spot no layer covers.
      const canvas = win.locator('.canvas-widget').first();
      const canvasBox = (await canvas.boundingBox())!;
      const panel = (await win.locator('.MuiDrawer-paperAnchorRight').boundingBox())!;
      const box = (await win.locator(`.node[data-nodeid="${m.composition}"]`).boundingBox())!;
      const taken = await layers.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
      const spots = [0.2, 0.4, 0.6, 0.8].flatMap((fx) => [0.2, 0.4, 0.6, 0.8].map((fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy })));
      const free = spots.find((s) => s.x > canvasBox.x + 110 && s.x < panel.x - 160 && s.y > canvasBox.y + 30
        && s.y < canvasBox.y + canvasBox.height - 30
        && taken.every((r: any) => s.x < r.left - 130 || s.x > r.right + 20 || s.y < r.top - 130 || s.y > r.bottom + 20));
      expect(free, 'test harness: no free spot in the composition on this screen').toBeDefined();
      await (await tool(2)).click();
      await win.locator('[draggable=true]').filter({ has: win.locator('[data-node-type="TransferMechanism"]') })
        .dragTo(canvas, { targetPosition: { x: free!.x - canvasBox.x, y: free!.y - canvasBox.y } });
      await expect(layers).toHaveCount(count + 1);
      const added = (await layers.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')!)))
        .find((n) => !m.layers.includes(n))!;
      await win.keyboard.press('Escape');
      // Both layers on screen to link them.
      await win.getByRole('button', { name: 'Fit to window' }).click();
      await (await tool(3)).click();
      for (const [from, to] of [[m.linkWith, added], [added, m.linkWith]]) {
        await win.locator(`.node[data-nodeid="${from}"]`).click();
        await win.locator(`.node[data-nodeid="${to}"]`).click();
        await expect(win.locator(`path.link-hover-strip[data-sender="${from}"][data-receiver="${to}"]`)).toHaveCount(1);
      }
      await (await tool(0)).click();

      const results = await runInApp(trial);
      await expect(win.getByText('Rewrite the script?')).toHaveCount(0);
      const after = fs.readFileSync(file, 'utf8');
      expect(after.startsWith(before.trimEnd())).toBe(true);
      const lines = after.slice(before.trimEnd().length).split('\n').filter((l) => l.trim());
      expect(lines[0]).toBe('# Added in PsyNeuLink Viewer');
      expect(lines.some((l) => l.endsWith(`.add_node(${added})`))).toBe(true);
      expect(lines.filter((l) => l.includes('pnl.MappingProjection(') && l.includes(added))).toHaveLength(2);
      expectSameResults(results, plain(file, m.composition).results);
    });

    test('8 a layer dragged out of the composition: asks, then PsyNeuLink rewrites the script (or says it can\'t)', async () => {
      const file = await open('dragout');
      const beforeCopy = path.join(work, `dragout before ${m.file}`);
      fs.copyFileSync(file, beforeCopy);
      const trial = JSON.stringify(plain(file, m.composition).trial);
      await (await tool(0)).click();
      await win.getByRole('button', { name: 'Fit to window' }).click();
      const box = (await win.locator(`.node[data-nodeid="${m.composition}"]`).boundingBox())!;
      const panel = (await win.locator('.MuiDrawer-paperAnchorRight').boundingBox())!;
      const layer = (await win.locator(`.node[data-nodeid="${m.dragOut}"]`).boundingBox())!;
      const target = { x: (box.x + box.width + panel.x) / 2, y: layer.y + layer.height / 2 };
      expect(target.x - (box.x + box.width), 'test harness: no room right of the composition on this screen').toBeGreaterThan(10);
      await win.mouse.move(layer.x + layer.width / 2, layer.y + layer.height / 2);
      await win.mouse.down();
      await win.mouse.move(target.x, target.y, { steps: 15 });
      await win.mouse.up();

      await win.evaluate(() => { (window as any).__rpc = []; });
      await win.getByRole('button', { name: 'Update Model' }).click();
      await expect(win.getByText('Rewrite the script?')).toBeVisible();
      await win.getByRole('button', { name: 'Rewrite the script' }).click();
      if (m.cantRewrite) {
        // Refused, with the file left alone, saying so briefly and what to do instead: undo, or
        // add the change to the script (a line using the script's own variables). PsyNeuLink's
        // error and the stack trace are there only when asked for.
        await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
          .toContain('backend_error');
        expect(fs.readFileSync(file, 'utf8')).toBe(fs.readFileSync(beforeCopy, 'utf8'));
        const title = win.locator('.error-dialog-title');
        await expect(title).toHaveText("Can't save this change to your script");
        await expect(win.locator('.error-dialog-explanation')).toContainText("it can't for this model");
        await expect(win.locator('.error-dialog-explanation')).toContainText('Undo it: reopen the file.');
        await expect(win.locator('.error-dialog-code')).toContainText('.remove_node(');
        await expect(win.locator('.error-dialog-details')).toHaveCount(0);
        await win.locator('.error-dialog-details-toggle').click();
        await expect(win.locator('.error-dialog-details')).toContainText("The script PsyNeuLink writes for this model doesn't build");
        expect(await title.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeLessThanOrEqual(20);
        // Nothing is cut off: the dialog's content fits, or scrolls.
        const content = await title.evaluate((e) => {
          const box = e.parentElement!;
          return { fits: box.scrollHeight <= box.clientHeight + 1, scrolls: getComputedStyle(box).overflowY === 'auto' };
        });
        expect(content.fits || content.scrolls).toBe(true);
        // Close the message, or it stays over the next check.
        await win.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(title).toHaveCount(0);
        return;
      }
      await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
        .toContain('model_loaded');
      await expect(win.locator(`.node[data-nodeid="${m.dragOut}"]`)).toHaveCount(1);
      // The new script is the old model with that layer taken out: same layers, weights, results.
      const expected = plain(beforeCopy, m.composition, m.dragOut, trial);
      const got = plain(file, m.composition, '', trial);
      expect(got.nodes).toEqual(expected.nodes);
      expect(got.links).toEqual(expected.links);
      expectSameResults(got.results, expected.results);
    });
  });
}
