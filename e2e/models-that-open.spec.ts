/**
 * Models whose compositions have no links, or nothing in them: one layer, layers not linked, a
 * nested composition with no links, an empty composition. Graphviz leaves "edges" (and for an
 * empty composition "objects") out of such a composition's layout, and the app used to fail to
 * open them.
 *
 * Checks that each opens, with its compositions and layers on the canvas.
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e models-that-open
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const MODELS: { [file: string]: { script: string, compositions: string[], layers: string[] } } = {
  'one_layer.py': {
    script: `import psyneulink as pnl
a = pnl.TransferMechanism(name='a')
comp = pnl.Composition(name='comp')
comp.add_node(a)
`,
    compositions: ['comp'],
    layers: ['a'],
  },
  'layers_not_linked.py': {
    script: `import psyneulink as pnl
a = pnl.TransferMechanism(name='a')
b = pnl.TransferMechanism(name='b')
comp = pnl.Composition(name='comp', nodes=[a, b])
`,
    compositions: ['comp'],
    layers: ['a', 'b'],
  },
  'nested_not_linked.py': {
    script: `import psyneulink as pnl
a = pnl.TransferMechanism(name='a')
b = pnl.TransferMechanism(name='b')
inner = pnl.Composition(name='inner', nodes=[a])
outer = pnl.Composition(name='outer', nodes=[inner, b])
`,
    compositions: ['outer', 'inner'],
    layers: ['a', 'b'],
  },
  'empty_composition.py': {
    script: `import psyneulink as pnl
comp = pnl.Composition(name='comp')
`,
    compositions: ['comp'],
    layers: [],
  },
};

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

test.describe.serial('Models with compositions that have no links', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-open-'));
    for (const [file, { script }] of Object.entries(MODELS)) fs.writeFileSync(path.join(work, file), script);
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
      w.__errors = [];
      window.addEventListener('error', (e) => w.__errors.push(String(e.message)));
    });
  });

  test.afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  for (const [file, { compositions, layers }] of Object.entries(MODELS)) {
    test(`${file} opens with its compositions and layers`, async () => {
      await win.evaluate((p) => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
      }, path.join(work, file));
      for (const name of compositions) {
        await expect(win.locator(`.node[data-nodeid="${name}"]`)).toHaveCount(1, { timeout: 60_000 });
      }
      const shown = win.locator('.node[data-nodeid]:has(.primary-node)');
      await expect.poll(async () => (await shown.evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')))).sort(),
        { timeout: 60_000 }).toEqual([...layers].sort());
      if (!layers.length) {
        // Graphviz draws an empty composition as a sliver; it should be big enough to drop layers in.
        const box = (await win.locator(`.node[data-nodeid="${compositions[0]}"]`).boundingBox())!;
        expect(box.width).toBeGreaterThan(200);
        expect(box.height).toBeGreaterThan(200);
      }
      expect(await win.evaluate(() => (window as any).__errors)).toEqual([]);
    });
  }
});
