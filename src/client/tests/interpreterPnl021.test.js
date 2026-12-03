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
