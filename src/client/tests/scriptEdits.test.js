import { scriptEdits, needsRewrite } from '../model/scriptEdits';

/*
 * Which changes made in the app can be written into a model's script line by line (changed
 * values, added layers and links), which mean rewriting it from the live model (layers or links
 * removed, a layer moved to another composition), and which mean regenerating it from the app's
 * model (renamed, or ports changed).
 */

const layer = (name, extra = {}) => ({
  id: name, name, graphPath: ['comp', name],
  class_inputs: { pnlClass: 'TransferMechanism', integration_rate: '0.1', Loggables: {} },
  ports: [{ id: 'in', name: 'InputPort_0', type: 'InputPort' }, { id: 'out', name: 'RESULT', type: 'OutputPort' }],
  ...extra,
});
const link = (source, target) => ({
  id: `${source}-${target}`, source, target, sourcePort: { name: 'RESULT' }, targetPort: { name: 'InputPort_0' },
});
const model = (layers, links) => ({
  Composition: [{ id: 'comp', name: 'comp', graphPath: ['comp'], class_inputs: { pnlClass: 'Composition' } }],
  TransferMechanism: layers,
  Projection: links,
});
const saved = model([layer('a'), layer('b')], [link('a', 'b')]);

describe('scriptEdits', () => {
  test('nothing changed: nothing to write', () => {
    expect(scriptEdits(saved, model([layer('b'), layer('a')], [link('a', 'b')]))).toEqual([]);
  });

  test('a changed value', () => {
    const b = layer('b');
    b.class_inputs.integration_rate = '0.2';
    expect(scriptEdits(saved, model([layer('a'), b], [link('a', 'b')])))
      .toEqual([{ node: 'b', param: 'integration_rate', value: '0.2' }]);
  });

  test('logging choices are not written into the script', () => {
    const b = layer('b');
    b.class_inputs.Loggables = { value: 'EXECUTION' };
    expect(scriptEdits(saved, model([layer('a'), b], [link('a', 'b')]))).toEqual([]);
  });

  test('an added layer and link, after the changed values', () => {
    const a = layer('a');
    a.class_inputs.integration_rate = '0.3';
    const edits = scriptEdits(saved, model([a, layer('b'), layer('c')], [link('a', 'b'), link('b', 'c')]));
    expect(edits).toEqual([
      { node: 'a', param: 'integration_rate', value: '0.3' },
      { add: 'node', kind: 'TransferMechanism', node: layer('c') },
      { add: 'link', link: link('b', 'c') },
    ]);
  });

  test('a second link between the same layers is an addition', () => {
    expect(scriptEdits(saved, model([layer('a'), layer('b')], [link('a', 'b'), link('a', 'b')])))
      .toEqual([{ add: 'link', link: link('a', 'b') }]);
  });

  test('a removed layer or link means rewriting', () => {
    const removedLayer = scriptEdits(saved, model([layer('a')], []));
    expect(removedLayer).toEqual([{ remove: 'node', node: layer('b') }, { remove: 'link', link: link('a', 'b') }]);
    expect(needsRewrite(removedLayer)).toBe(true);
    expect(scriptEdits(saved, model([layer('a'), layer('b')], []))).toEqual([{ remove: 'link', link: link('a', 'b') }]);
  });

  test('a layer moved out of its composition means rewriting', () => {
    const moved = layer('b', { graphPath: ['b'] });
    const edits = scriptEdits(saved, model([layer('a'), moved], [link('a', 'b')]));
    expect(edits).toEqual([{ move: 'node', node: moved, from: 'comp', to: null }]);
    expect(needsRewrite(edits)).toBe(true);
  });

  test('values and additions alone are written line by line', () => {
    const edits = scriptEdits(saved, model([layer('a'), layer('b'), layer('c')], [link('a', 'b'), link('b', 'c')]));
    expect(needsRewrite(edits)).toBe(false);
    expect(needsRewrite([...edits, { rewrite: true }])).toBe(true);
  });

  test('a renamed layer, or changed ports, mean regenerating', () => {
    expect(scriptEdits(saved, model([layer('a'), layer('b', { name: 'B' })], [link('a', 'b')]))).toBeNull();
    expect(scriptEdits(saved, model([layer('a'), layer('b', { ports: [] })], [link('a', 'b')]))).toBeNull();
    expect(needsRewrite(null)).toBe(true);
  });

  test('a layer added and removed again before saving: nothing to write', () => {
    expect(scriptEdits(saved, model([layer('a'), layer('b')], [link('a', 'b')]))).toEqual([]);
  });
});
