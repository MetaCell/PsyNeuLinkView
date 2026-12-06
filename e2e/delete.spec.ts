/**
 * Deleting layers and links with Delete (or Backspace), with the select tool.
 *
 * It used to blank the whole window: the diagram library removed the layer from the canvas only,
 * left its links behind without their ends, and drawing them threw. Now a selected link, or a
 * layer with its links, is removed from the app's model too, and Update Model writes it into the
 * script (PsyNeuLink rewrites it, after asking). Keys typed into a value field delete nothing.
 *
 *   PSNLV_APP="/path/to/PsyNeuLink Viewer.app" yarn test:e2e delete
 */
import { test, expect, _electron, ElectronApplication, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const APP = process.env.PSNLV_APP || '';
const SCRIPT = `import psyneulink as pnl

a = pnl.TransferMechanism(name='a')
b = pnl.TransferMechanism(name='b')
c = pnl.TransferMechanism(name='c')
comp = pnl.Composition(name='comp', pathways=[[a, b, c], [a, c]])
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

test.describe.serial('Deleting layers and links', () => {
  let app: ElectronApplication;
  let win: Page;
  let work: string;
  let model: string;
  const errors: string[] = [];

  const layers = () => win.locator('.node[data-nodeid]:has(.primary-node)');
  const link = (from: string, to: string) => win.locator(`path.link-hover-strip[data-sender="${from}"][data-receiver="${to}"]`);
  const selectTool = async () => {
    const buttons = win.locator('.sidebar [role=button]');
    const column = await buttons.evaluateAll((els) =>
      els.map((e, i) => [i, e.getBoundingClientRect().x] as [number, number]).filter(([, x]) => x < 45).map(([i]) => i));
    await buttons.nth(column[0]).click();
  };
  // Clicks a link where it's on screen and no layer (or panel) covers it: on a small screen
  // (CI's) its middle can be out of view.
  const clickLink = async (from: string, to: string) => {
    await win.getByRole('button', { name: 'Fit to window' }).click();
    // Measured once the canvas is drawn at the new zoom (on a small screen fitting changes it).
    const where = () => link(from, to).evaluate((el: any) => JSON.stringify(el.getBoundingClientRect()));
    let before = '';
    await expect.poll(async () => { const now = await where(); const same = now === before; before = now; return same; }).toBe(true);
    const point = await link(from, to).evaluate((el: any) => {
      const canvas = document.querySelector('.canvas-widget')!.getBoundingClientRect();
      const m = el.getScreenCTM();
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        const p = el.getPointAtLength(el.getTotalLength() * t);
        const x = p.x * m.a + p.y * m.c + m.e;
        const y = p.x * m.b + p.y * m.d + m.f;
        if (x < canvas.left || x > canvas.right || y < canvas.top || y > canvas.bottom) continue;
        const under = document.elementsFromPoint(x, y);
        const at = under.indexOf(el);
        if (at >= 0 && !under.slice(0, at).some((e) => e.closest('.primary-node') || !e.closest('.canvas-widget, .react-draggable'))) {
          return { x, y };
        }
      }
      return null;
    });
    expect(point, `no visible spot on the link ${from} → ${to}`).not.toBeNull();
    await win.mouse.click(point!.x, point!.y);
  };

  test.beforeAll(async () => {
    test.skip(!APP, 'Set PSNLV_APP to the packaged app (see e2e/README.md)');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'psnlv-delete-'));
    model = path.join(work, 'model.py');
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
    win.on('pageerror', (e) => errors.push(String(e)));
    await expect.poll(() => portIsOpen(50051), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await expect(win.locator('#pnl-wall').first()).toBeHidden({ timeout: 120_000 });
    await win.evaluate(() => {
      const w = window as any;
      w.__rpc = [];
      w.api.receive('fromRPC', (d: any) => w.__rpc.push(d));
    });
    await win.evaluate((p) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('electron').ipcRenderer.emit('fromMain', {}, { type: 'open_file', payload: p });
    }, model);
    await expect(layers()).toHaveCount(3, { timeout: 60_000 });
    await selectTool();
  });

  test.afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('Backspace typed into a value deletes nothing', async () => {
    const node = win.locator('.node[data-nodeid="b"]');
    await node.click();
    await node.locator('.node-button').click();
    const field = node.locator('label:has-text("Integration_rate")').locator('xpath=..').locator('input').first();
    const value = await field.inputValue();
    await field.click();
    await field.press('End');
    await field.press('Backspace');
    await field.fill(value);
    await field.press('Tab');
    await node.locator('.node-button').click();
    await expect(layers()).toHaveCount(3);
    await expect(link('a', 'b')).toHaveCount(1);
  });

  test('a selected link is deleted, and only it', async () => {
    // The select tool (clicking a link selects it, and only it). Not a click on an "empty" spot:
    // on a small screen (CI's) that can be the tool bar.
    await selectTool();
    await clickLink('a', 'b');
    await win.keyboard.press('Delete');
    await expect(link('a', 'b')).toHaveCount(0);
    await expect(link('b', 'c')).toHaveCount(1);
    await expect(link('a', 'c')).toHaveCount(1);
    await expect(layers()).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test('a selected layer is deleted with its links, and the window stays', async () => {
    await win.locator('.node[data-nodeid="b"]').click();
    await win.keyboard.press('Backspace');
    await expect(win.locator('.node[data-nodeid="b"]')).toHaveCount(0);
    await expect(link('b', 'c')).toHaveCount(0);
    await expect(link('a', 'c')).toHaveCount(1);
    expect((await layers().evaluateAll((els) => els.map((e) => e.getAttribute('data-nodeid')))).sort()).toEqual(['a', 'c']);
    await expect(win.getByRole('button', { name: 'Update Model' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Update Model asks, then the script no longer has the layer or the link', async () => {
    await win.evaluate(() => { (window as any).__rpc = []; });
    await win.getByRole('button', { name: 'Update Model' }).click();
    await expect(win.getByText('Rewrite the script?')).toBeVisible();
    await win.getByRole('button', { name: 'Rewrite the script' }).click();
    await expect.poll(() => win.evaluate(() => (window as any).__rpc.map((d: any) => d.type)), { timeout: 120_000 })
      .toContain('model_loaded');
    // The file, run as plain PsyNeuLink: comp has a and c, still linked, and there's no b.
    const python = path.join(APP, 'Contents', 'Resources', 'python', 'bin', 'python3');
    const out = execFileSync(python, ['-c', `
import json, runpy, sys, warnings
warnings.simplefilter("ignore")
import psyneulink as pnl
ns = runpy.run_path(sys.argv[1])
comp = next(v for v in ns.values() if isinstance(v, pnl.Composition) and v.name == 'comp')
names = sorted({str(v.name) for v in ns.values() if isinstance(v, pnl.Mechanism)})
links = sorted([p.sender.owner.name, p.receiver.owner.name] for p in comp.projections
               if 'Interface' not in type(p.sender.owner).__name__ + type(p.receiver.owner).__name__)
print("RESULT " + json.dumps({"nodes": sorted(str(n.name) for n in comp.nodes), "mechanisms": names, "links": links}))
`, model], { encoding: 'utf8', timeout: 300_000 });
    const got = JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));
    expect(got.nodes).toEqual(['a', 'c']);
    expect(got.mechanisms).toEqual(['a', 'c']);
    expect(got.links).toEqual([['a', 'c']]);
    // The app shows the new file.
    await expect(layers()).toHaveCount(2);
    expect(errors).toEqual([]);
  });
});
