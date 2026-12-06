/**
 * Building a model from scratch in the packaged app, the way a user does: drag a composition and
 * layers from the sidebar, link them with the link tool, save with Update Model, and run.
 *
 * Checks that the script the app writes runs in plain PsyNeuLink (with the app's bundled Python),
 * that every layer type the sidebar offers can be built and saved, and that runs in the app give
 * the same results as plain PsyNeuLink.
 *
 * With no file open, Update Model writes the script to ~/.untitled-<time>.py; the test removes it.
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e build-a-model
 */
import { test, expect, _electron, ElectronApplication, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
// What the sidebar offers, and what it must not.
const CREATABLE = [
  'TransferMechanism', 'ProcessingMechanism', 'ObjectiveMechanism', 'IntegratorMechanism',
  'RecurrentTransferMechanism', 'DDM', 'EpisodicMemoryMechanism', 'ComparatorMechanism',
  'PredictionErrorMechanism', 'ContrastiveHebbianMechanism', 'KWTAMechanism', 'LCAMechanism',
];
const NOT_AVAILABLE_YET = [
  'LearningMechanism', 'AutoAssociativeLearningMechanism', 'KohonenLearningMechanism', 'ControlMechanism',
  'GatingMechanism', 'AGTControlMechanism', 'OptimizationControlMechanism', 'LCControlMechanism', 'KohonenMechanism',
];
const NOT_OFFERED = ['ModulatoryMechanism_Base', 'DefaultProcessingMechanism_Base', 'CompositionInterfaceMechanism'];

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
const untitledFiles = () => fs.readdirSync(os.homedir()).filter((f) => f.startsWith('.untitled-') && f.endsWith('.py'));

// Runs a script in plain PsyNeuLink with the app's bundled Python; prints what the code says.
const plainPython = (code: string, ...args: string[]) => {
  const python = path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');
  const out = execFileSync(python, ['-c', `import warnings; warnings.simplefilter("ignore")\n${code}`, ...args],
    { encoding: 'utf8', timeout: 300_000 });
  return JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));
};

test.describe.serial('Building a model from scratch', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;
  let untitledBefore: Set<string>;
  let script = '';

  // The sidebar's own tools are its left column: select, pan, layer types, link, composition.
  // (The open layer-type menu adds a second column of buttons.)
  const tool = async (index: number): Promise<Locator> => {
    const buttons = win.locator('.sidebar [role=button]');
    const column = await buttons.evaluateAll((els) =>
      els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
    return buttons.nth(column[index]);
  };
  const openTypes = async () => {
    if (!(await win.locator('[data-node-type]').first().isVisible().catch(() => false))) {
      await (await tool(2)).click();
    }
  };
  const layerNames = () => win.locator('.node[data-nodeid]:has(.primary-node)')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')!));
  // The script Update Model writes (new on the first save, then the same file each time).
  const untitledScript = () => {
    const created = untitledFiles().filter((f) => !untitledBefore.has(f));
    return created.length ? path.join(os.homedir(), created[0]) : '';
  };
  const updateModel = async () => {
    const before = untitledScript() ? fs.readFileSync(untitledScript(), 'utf8') : null;
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
      .toContain('python_model_updated');
    await expect.poll(() => untitledScript() !== '' && fs.readFileSync(untitledScript(), 'utf8') !== before,
      { timeout: 10_000 }).toBe(true);
    return untitledScript();
  };

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-build-'));
    untitledBefore = new Set(untitledFiles());
    expect(await portIsOpen(50051), 'another viewer backend is already running').toBe(false);
    app = await _electron.launch({
      executablePath: appExecutable(APP),
      args: [`--user-data-dir=${path.join(work, 'userdata')}`],
      timeout: 60_000,
    });
    app.context().setDefaultTimeout(60_000);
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
    for (const f of untitledFiles().filter((f) => !untitledBefore?.has(f))) fs.rmSync(path.join(os.homedir(), f), { force: true });
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('the sidebar offers the layer types that can be built', async () => {
    await openTypes();
    const offered = await win.locator('[data-node-type]').evaluateAll((els) => els.map((e) => ({
      type: e.getAttribute('data-node-type')!, draggable: !!e.closest('[draggable=true]'),
    })));
    expect(offered.filter((o) => o.draggable).map((o) => o.type).sort()).toEqual([...CREATABLE].sort());
    expect(offered.filter((o) => !o.draggable).map((o) => o.type).sort()).toEqual([...NOT_AVAILABLE_YET].sort());
    for (const type of NOT_OFFERED) expect(offered.map((o) => o.type)).not.toContain(type);
    // Types that can be added come first, then the ones not available yet.
    const lastAvailable = offered.map((o) => o.draggable).lastIndexOf(true);
    const firstUnavailable = offered.map((o) => o.draggable).indexOf(false);
    expect(lastAvailable).toBeLessThan(firstUnavailable);
    // The tooltip names the type and its group.
    await win.locator('[data-node-type="GatingMechanism"]').hover();
    await expect(win.getByRole('tooltip')).toContainText('Control · Gating Mechanism (not available yet)');
  });

  test('builds a composition with two linked layers', async () => {
    const canvas = win.locator('.canvas-widget').first();
    await (await tool(4)).locator('[draggable=true]').dragTo(canvas, { targetPosition: { x: 400, y: 150 } });
    await expect(win.locator('.node[data-nodeid]')).toHaveCount(1);
    // Layers go into a composition from its own canvas (the icon on its name opens it).
    await win.locator('.node[data-nodeid] .MuiChip-root img').first().click();
    const inside = win.locator('.MuiDialog-container .canvas-widget').first();
    for (const [type, y] of [['TransferMechanism', 120], ['ProcessingMechanism', 420]] as [string, number][]) {
      await openTypes();
      await win.locator('[draggable=true]').filter({ has: win.locator(`[data-node-type="${type}"]`) })
        .dragTo(inside, { targetPosition: { x: 400, y } });
    }
    await expect(win.locator('.node[data-nodeid]:has(.primary-node)')).toHaveCount(2);
    const [first, second] = await layerNames();
    await win.keyboard.press('Escape');
    await (await tool(3)).click();          // link tool
    await win.locator(`.node[data-nodeid="${first}"]`).click();
    await win.locator(`.node[data-nodeid="${second}"]`).click();
    await expect(win.locator(`path.link-hover-strip[data-sender="${first}"][data-receiver="${second}"]`)).toHaveCount(1);
    await (await tool(0)).click();          // back to the select tool
    await win.getByText('Return to parent').click();
  });

  test('Update Model writes a script that runs in plain PsyNeuLink', async () => {
    script = await updateModel();
    // No question asked: the model was built in the app, there's no hand-written script to lose.
    await expect(win.getByText('Rewrite the script?')).toHaveCount(0);
    const built = plainPython(`
import json, runpy, sys
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition))
print("RESULT " + json.dumps({"nodes": sorted(type(n).__name__ for n in comp.nodes),
                              "links": len([p for p in comp.projections if type(p).__name__ == "MappingProjection"
                                            and "Interface" not in type(p.sender.owner).__name__
                                            and "Interface" not in type(p.receiver.owner).__name__])}))
`, script);
    expect(built).toEqual({ nodes: ['ProcessingMechanism', 'TransferMechanism'], links: 1 });
  });

  test('runs, with the same results as plain PsyNeuLink', async () => {
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByText('Build', { exact: true }).click();
    await win.getByRole('button', { name: 'Run', exact: true }).click();
    const dropdowns = win.locator('[aria-haspopup="listbox"]');
    await dropdowns.nth(0).click();
    await win.getByRole('option', { name: 'Composition1', exact: true }).click();
    await dropdowns.nth(1).click();
    await win.getByRole('option', { name: 'Insert the PNL model input' }).click();
    await win.getByPlaceholder('Insert the PNL').fill('[[1.0], [2.0], [3.0]]');
    await win.getByRole('button', { name: 'Run your model' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.length), { timeout: 120_000 }).toBeGreaterThan(0);
    const reply = await win.evaluate(() => (window as any).__rpc[0]);
    expect(reply.type, JSON.stringify(reply.payload)).toBe('send_run_results');
    const inApp = JSON.parse(reply.payload).results[0].info.map((i: any) => i.y);
    const expected = plainPython(`
import json, runpy, sys
import numpy as np
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition))
comp.run(inputs=[[1.0], [2.0], [3.0]])
print("RESULT " + json.dumps([float(np.ravel(r)[0]) for r in comp.results]))
`, script);
    expect(inApp).toEqual(expected);
    await expect(win.getByText(/^Composition1 results: /).first()).toBeVisible();
  });

  test('a layer dropped on a composition\'s box joins it; one dropped outside doesn\'t', async () => {
    // Issue #36: a composition contains the nodes inside its box. This used to need opening the
    // composition first; dropped on the box in the main canvas, a layer only looked inside.
    await win.getByText('Build', { exact: true }).click();
    const canvas = win.locator('.canvas-widget').first();
    const box = (await win.locator('.node[data-nodeid="Composition1"]').boundingBox())!;
    const canvasBox = (await canvas.boundingBox())!;
    const before = await layerNames();
    const drop = async (type: string, x: number, y: number) => {
      await openTypes();
      await win.locator('[draggable=true]').filter({ has: win.locator(`[data-node-type="${type}"]`) })
        .dragTo(canvas, { targetPosition: { x: x - canvasBox.x, y: y - canvasBox.y } });
      await expect.poll(async () => (await layerNames()).length).toBe(before.length + (type === 'IntegratorMechanism' ? 1 : 2));
      return (await layerNames()).find((n) => !before.includes(n) && n.startsWith(type))!;
    };
    const inside = await drop('IntegratorMechanism', box.x + box.width / 2, box.y + box.height / 2);
    // Outside: a free spot on the canvas away from the composition's box (where depends on the
    // screen size: CI's screens are smaller), to the right of it or else below it.
    // (Only the pointer has to be outside the box: that's what decides membership.)
    const margin = 50;
    const candidates = [
      { x: box.x + box.width + margin, y: box.y + box.height / 2 },
      { x: box.x + box.width / 2, y: box.y + box.height + margin },
      { x: box.x - margin, y: box.y + box.height / 2 },
    ];
    const toolsRight = 110;      // the tool column and the open layer-type menu
    const panelWidth = 260;      // the Model Hierarchy panel on the right
    const spot = candidates.find((c) => c.x > canvasBox.x + toolsRight && c.x < canvasBox.x + canvasBox.width - panelWidth
      && c.y > canvasBox.y + 30 && c.y < canvasBox.y + canvasBox.height - 30);
    expect(spot, 'no free space outside the composition on this screen').toBeDefined();
    const outside = await drop('TransferMechanism', spot!.x, spot!.y);
    await win.keyboard.press('Escape');
    const saved = fs.readFileSync(script, 'utf8');
    script = await updateModel();
    // The script was saved before: the new layers are added to it as new lines.
    expect(fs.readFileSync(script, 'utf8').startsWith(saved.trimEnd())).toBe(true);
    expect(fs.readFileSync(script, 'utf8')).toContain('# Added in PsyNeuLink Viewer');
    const added = plainPython(`
import json, runpy, sys
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = ns["Composition1"]
print("RESULT " + json.dumps(sorted(n.name for n in comp.nodes)))
`, script);
    expect(added).toContain(inside);
    expect(added).not.toContain(outside);
  });

  test('every layer type the sidebar offers can be built and saved', async () => {
    await win.getByText('Build', { exact: true }).click();
    await win.locator('.node[data-nodeid] .MuiChip-root img').first().click();
    const inside = win.locator('.MuiDialog-container .canvas-widget').first();
    const toAdd = CREATABLE.filter((t) => t !== 'TransferMechanism' && t !== 'ProcessingMechanism');
    const alreadyInside = (await layerNames()).length;
    // Drop on a grid inside the composition's canvas, sized to it: CI's screens are smaller than
    // a laptop's, and a drop outside the canvas lands on the dialog around it instead.
    const area = (await inside.boundingBox())!;
    for (const [i, type] of toAdd.entries()) {
      await openTypes();
      await win.locator('[draggable=true]').filter({ has: win.locator(`[data-node-type="${type}"]`) })
        .dragTo(inside, { targetPosition: {
          // Away from the layer-type menu on the left: the hovered icon's tooltip, shown to its
          // right, would otherwise catch the drop.
          x: area.width * (0.45 + 0.13 * (i % 4)),
          y: area.height * (0.3 + 0.25 * Math.floor(i / 4)),
        } });
    }
    await expect(win.locator('.node[data-nodeid]:has(.primary-node)')).toHaveCount(alreadyInside + toAdd.length);
    await win.keyboard.press('Escape');
    await win.getByText('Return to parent').click();
    script = await updateModel();
    await expect(win.getByText('Rewrite the script?')).toHaveCount(0);
    const built = plainPython(`
import json, runpy, sys
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition))
print("RESULT " + json.dumps(sorted(set(type(n).__name__ for n in comp.nodes))))
`, script);
    expect(built).toEqual([...CREATABLE].sort());
  });
});
