/**
 * Adding to a hand-written script where it isn't clear where the new lines would go: layer b is
 * set in two places, once depending on an option, so the app can't write a link to it as a new
 * line (which b would it be?).
 *
 * Checks that the app then asks before regenerating the script from the diagram, that Cancel
 * leaves the file untouched, and that agreeing (from Run) regenerates it with the new layer and
 * link, in a script that runs in plain PsyNeuLink. Also that a new layer doesn't get the name
 * of one the script already has (TransferMechanism1).
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e hand-written-scripts
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const SCRIPT = `import psyneulink as pnl

USE_RECURRENT = False   # an option of the model

a = pnl.TransferMechanism(name='TransferMechanism1')
b = pnl.TransferMechanism(name='b')
if USE_RECURRENT:
    b = pnl.RecurrentTransferMechanism(name='b')
comp = pnl.Composition(name='comp', pathways=[[a, b]])
`;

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

test.describe.serial('Adding to a hand-written script', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;
  let model: string;
  let added = '';

  const tool = async (index: number) => {
    const buttons = win.locator('.sidebar [role=button]');
    const column = await buttons.evaluateAll((els) =>
      els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
    return buttons.nth(column[index]);
  };
  const updateModel = async () => {
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
  };

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-handwritten-'));
    model = path.join(work, 'model_with_option.py');
    fs.writeFileSync(model, SCRIPT);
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
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('a layer linked to one set inside an if: asks before regenerating, and Cancel keeps the file', async () => {
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, model);
    const layers = win.locator('.node[data-nodeid]:has(.primary-node)');
    await expect(layers).toHaveCount(2, { timeout: 60_000 });
    // Drop a layer on the composition's box, on a spot no layer covers.
    const canvas = win.locator('.canvas-widget').first();
    const canvasBox = (await canvas.boundingBox())!;
    const box = (await win.locator('.node[data-nodeid="comp"]').boundingBox())!;
    const taken = await layers.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const spots = [0.25, 0.5, 0.75].flatMap((fx) => [0.3, 0.6, 0.85].map((fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy })));
    const free = spots.find((s) => s.x > canvasBox.x + 110 && s.x < canvasBox.x + canvasBox.width - 260
      && s.y < canvasBox.y + canvasBox.height - 30
      && taken.every((r: any) => s.x < r.left - 130 || s.x > r.right + 20 || s.y < r.top - 130 || s.y > r.bottom + 20));
    expect(free, 'no free spot in the composition on this screen').toBeDefined();
    await (await tool(2)).click();
    await win.locator('[draggable=true]').filter({ has: win.locator('[data-node-type="TransferMechanism"]') })
      .dragTo(canvas, { targetPosition: { x: free!.x - canvasBox.x, y: free!.y - canvasBox.y } });
    await expect(layers).toHaveCount(3);
    const names = await layers.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')!));
    added = names.find((n) => !['TransferMechanism1', 'b'].includes(n))!;
    // The first new TransferMechanism would be TransferMechanism1, which the script already has.
    expect(added).toMatch(/^TransferMechanism\d+$/);
    expect(names.filter((n) => n === 'TransferMechanism1')).toHaveLength(1);
    await win.keyboard.press('Escape');
    await (await tool(3)).click();
    await win.locator('.node[data-nodeid="b"]').click();
    await win.locator(`.node[data-nodeid="${added}"]`).click();
    await expect(win.locator(`path.link-hover-strip[data-sender="b"][data-receiver="${added}"]`)).toHaveCount(1);
    await (await tool(0)).click();

    await updateModel();
    await expect(win.getByText('Rewrite the script?')).toBeVisible({ timeout: 60_000 });
    // It says why: b is set inside a block of code.
    await expect(win.getByText(/can't be written into your script as new lines \('b' is set inside a block of code/)).toBeVisible();
    await win.getByRole('button', { name: 'Cancel' }).click();
    await expect(win.getByText('Rewrite the script?')).toHaveCount(0);
    await win.waitForTimeout(1000);
    expect(await win.evaluate(() => (window as any).__rpc.map((d: any) => d.type))).toEqual(['backend_error']);
    expect(fs.readFileSync(model, 'utf8')).toBe(SCRIPT);
  });

  test('agreeing (here from Run) regenerates the script, with the new layer and link, and runs it', async () => {
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByText('Build', { exact: true }).click();
    await win.getByRole('button', { name: 'Run', exact: true }).click();
    const dropdowns = win.locator('[aria-haspopup="listbox"]');
    await dropdowns.nth(0).click();
    await win.getByRole('option', { name: 'comp', exact: true }).click();
    await dropdowns.nth(1).click();
    await win.getByRole('option', { name: 'Insert the PNL model input' }).click();
    await win.getByPlaceholder('Insert the PNL').fill('[[1.0], [2.0]]');
    await win.getByRole('button', { name: 'Run your model' }).click();
    await expect(win.getByText('Rewrite the script?')).toBeVisible({ timeout: 60_000 });
    await win.getByRole('button', { name: 'Rewrite the script' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
      .toContain('send_run_results');
    const python = path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');
    const out = execFileSync(python, ['-c', `
import json, runpy, sys, warnings
warnings.simplefilter("ignore")
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition))
new = next(n for n in comp.nodes if n.name == sys.argv[2])
print("RESULT " + json.dumps([p.sender.owner.name for p in new.path_afferents]))
`, model, added], { encoding: 'utf8', timeout: 300_000 });
    expect(JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7))).toEqual(['b']);
  });
});
