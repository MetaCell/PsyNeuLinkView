import { PNLClasses, PNLMechanisms, PNLSummary, PNLLoggables } from '../../constants';
import ModelSingleton from '../model/ModelSingleton';

/*
 * Regression test: models from newer PsyNeuLink versions must load.
 *
 * Fixture: the LoadModel response the backend sends for test_models/working_tests/pnlv-plotting-test.py
 * (comp: input -> mid -> output) when running PsyNeuLink 0.21.1. Its graph has two things older
 * versions' graphs don't: rank=source/sink subgraphs and invisible edges, both only there to steer
 * the layout. The viewer used to take the rank subgraphs for nested compositions and crash, so the
 * model never appeared (stuck on "Loading...").
 */

// Parse the response the way Layout.loadModel does, then build the model.
function loadResponse(response) {
    ModelSingleton.getInstance(); // in the app the singleton already exists when a model is loaded
    const parsedModel = JSON.parse(JSON.stringify(response));
    const summary = parsedModel[PNLSummary];
    const loggables = parsedModel[PNLLoggables];
    delete parsedModel[PNLSummary];
    delete parsedModel[PNLLoggables];
    for (const key in parsedModel) {
        parsedModel[key] = parsedModel[key].map((node) => JSON.parse(node));
    }
    for (const node in summary) {
        summary[node] = JSON.parse(summary[node]);
    }
    ModelSingleton.flushModel(parsedModel, summary, loggables);
    return ModelSingleton.getInstance();
}

const asArray = (v) => (v instanceof Map ? [...v.values()] : v || []);
const names = (v) => asArray(v).map((item) => item.getName()).sort();

test('a PsyNeuLink 0.21 model loads', () => {
    const model = loadResponse(require('../resources/loadModel_pnl021.json')).getModel();
    // only the real composition, not the two rank subgraphs
    expect(names(model[PNLClasses.COMPOSITION])).toEqual(['comp']);
    expect(names(model[PNLMechanisms.PROCESSING_MECH])).toEqual(['input', 'mid', 'output']);
    // only the two real projections, not the four invisible layout edges
    expect(names(model[PNLClasses.PROJECTION])).toEqual(['link_input_to_mid', 'link_mid_to_output']);
});

test('a PsyNeuLink 0.21 model draws three mechanisms and two links', () => {
    const graph = loadResponse(require('../resources/loadModel_pnl021.json')).getMetaGraph();
    // 1 composition + 3 mechanisms
    expect(graph.getNodes()).toHaveLength(4);
    expect(graph.getLinks()).toHaveLength(2);
});

/*
 * The same for a composition inside another: outer: stim -> inner(hidden_in -> hidden_out) -> response.
 * Fixture: the LoadModel response for test_models/working_tests/nested-composition-test.py with
 * PsyNeuLink 0.21.1. Nested models get more layout-only parts: six rank subgraphs, two of them
 * inside the nested composition, and ten invisible edges, some between the two compositions.
 */
const nested = () => JSON.parse(JSON.stringify(require('../resources/loadModel_pnl021_nested.json')));

// Change the graph of the fixture's composition (each one is stored as a string).
const withGraph = (change) => {
    const response = nested();
    const graph = JSON.parse(response[PNLClasses.COMPOSITION][0]);
    change(graph);
    response[PNLClasses.COMPOSITION][0] = JSON.stringify(graph);
    return response;
};

const expectNestedModel = (instance) => {
    const model = instance.getModel();
    const parents = (items) => Object.fromEntries(asArray(items).map((item) => [item.getName(), item.getParent()?.getName()]));
    expect(parents(model[PNLClasses.COMPOSITION])).toEqual({ inner: 'outer', outer: undefined });
    expect(parents(model[PNLMechanisms.PROCESSING_MECH])).toEqual({
        stim: 'outer', hidden_in: 'inner', hidden_out: 'inner', response: 'outer',
    });
    expect(names(model[PNLClasses.PROJECTION])).toEqual([
        'link_hidden_in_to_hidden_out', 'link_hidden_out_to_response', 'link_stim_to_hidden_in',
    ]);
    // 2 compositions + 4 mechanisms
    expect(instance.getMetaGraph().getNodes()).toHaveLength(6);
    expect(instance.getMetaGraph().getLinks()).toHaveLength(3);
};

test('a PsyNeuLink 0.21 nested composition keeps its place and its nodes', () => {
    expectNestedModel(loadResponse(nested()));
});

test('a rank subgraph without nodes is not taken for a composition', () => {
    expectNestedModel(loadResponse(withGraph((graph) => { delete graph.objects[0].nodes; })));
});

test('an invisible edge with more than one style is not taken for a projection', () => {
    expectNestedModel(loadResponse(withGraph((graph) => {
        graph.edges.filter((edge) => edge.style === 'invis').forEach((edge) => { edge.style = 'dashed, invis'; });
    })));
});

test('a nested composition that lists an unknown node still loads, with a warning', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expectNestedModel(loadResponse(withGraph((graph) => {
        graph.objects.find((object) => object.name === 'cluster_inner').nodes.push(999);
    })));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/inner.*999/));
    warn.mockRestore();
});
