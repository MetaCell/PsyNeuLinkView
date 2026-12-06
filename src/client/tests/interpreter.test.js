import { MetaLink, MetaLinkModel, MetaNode, MetaNodeModel } from '@metacell/meta-diagram';
import { PNLClasses, PNLMechanisms } from '../../constants';
import ModelSingleton from '../model/ModelSingleton';
const { mockModel, mockSummary, mockLoggables } = require('../resources/model');

/*
 * Unit tests for turning a PsyNeuLink model (graphviz JSON + summaries from the backend) into the
 * viewer's model and diagram. Fixtures: src/client/resources/model.json and summaries.json.
 *
 * The fixture has two top-level compositions:
 *   outerComp: outerInput -> [comp1: input1 -> mid1 -> ProcessingMechanism-0] -> outerOutput
 *   comp2:     input2 -> mid2 -> output2
 * i.e. 3 compositions, 8 ProcessingMechanisms and 6 projections.
 */

// Load the fixture the way the app does when it opens a model: summaries first, then the model.
function testModelSingleton() {
    ModelSingleton.setSummaries(mockSummary);
    ModelSingleton.initInstance(mockModel, mockLoggables);
    return ModelSingleton.getInstance();
}

const asArray = (v) => (v instanceof Map ? [...v.values()] : v || []);
const names = (v) => asArray(v).map((item) => item.getName()).sort();
const find = (type, name) => asArray(testModelSingleton().getModel()[type]).find((item) => item.getName() === name);
const mechanism = (name) => find(PNLMechanisms.PROCESSING_MECH, name);
const projection = (name) => find(PNLClasses.PROJECTION, name);

// The singleton, its diagram graph and its tree can be created and retrieved.
test('model singleton instantiation and retrieval', () => {
    expect(testModelSingleton()).toBeDefined();
});

test('model singleton metagraph retrieval', () => {
    expect(testModelSingleton().getMetaGraph()).toBeDefined();
});

test('model singleton metatree retrieval', () => {
    expect(testModelSingleton().getTreeModel()).toBeDefined();
});

// The model has the compositions, mechanisms and projections of the fixture.
test('compositions, including the nested one', () => {
    expect(names(testModelSingleton().getModel()[PNLClasses.COMPOSITION]))
        .toEqual(['comp1', 'comp2', 'outerComp']);
});

test('named mechanisms', () => {
    expect(names(testModelSingleton().getModel()[PNLMechanisms.PROCESSING_MECH]))
        .toEqual(expect.arrayContaining(['input1', 'input2', 'mid1', 'mid2', 'outerInput', 'outerOutput', 'output2']));
});

test('projections', () => {
    expect(names(testModelSingleton().getModel()[PNLClasses.PROJECTION])).toEqual([
        'link_ProcessingMechanism-0_to_outerOutput',
        'link_input1_to_mid1',
        'link_input2_to_mid2',
        'link_mid1_to_ProcessingMechanism-0',
        'link_mid2_to_output2',
        'link_outerInput_to_input1',
    ]);
});

// PsyNeuLink names unnamed mechanisms like "ProcessingMechanism-0" and stores them in the summaries
// as "ProcessingMechanism_0" (see summaryKey). They used to be dropped from the diagram, with their
// projections.
test('auto-named mechanisms (ProcessingMechanism-0) are kept', () => {
    expect(names(testModelSingleton().getModel()[PNLMechanisms.PROCESSING_MECH])).toHaveLength(8);
    expect(mechanism('ProcessingMechanism-0')).toBeDefined();
    expect(testModelSingleton().getMetaGraph().getNodes()).toHaveLength(11);
    expect(testModelSingleton().getMetaGraph().getLinks()).toHaveLength(6);
});

// Compositions and mechanisms are both nodes of the diagram graph.
test('diagram graph nodes', () => {
    // 3 compositions + 8 mechanisms
    expect(testModelSingleton().getMetaGraph().getNodes()).toHaveLength(11);
});

// Ports come from the summaries.
test('ports of a mechanism', () => {
    expect(mechanism('input1').getPorts()).toEqual({
        InputPort: ['input1_InputPort_0'],
        OutputPort: ['input1_OutputPort_0'],
        ParameterPort: [],
    });
});

// Model objects convert to the diagram library's (meta-diagram) objects.
test('a projection converts to a MetaLink and a MetaLinkModel', () => {
    const link = projection('link_input1_to_mid1');
    expect(link.getMetaLink()).toBeInstanceOf(MetaLink);
    expect(link.getMetaLink().toModel()).toBeInstanceOf(MetaLinkModel);
});

test('a mechanism converts to a MetaNode and a MetaNodeModel', () => {
    const node = mechanism('input1');
    expect(node.getMetaNode()).toBeInstanceOf(MetaNode);
    expect(node.getMetaNode().toModel()).toBeInstanceOf(MetaNodeModel);
});

// Graphviz leaves "edges" out of a composition with no links (one layer, or layers not linked)
// and "objects" out of an empty one. Such models used to fail to open.
describe('compositions without links or layers', () => {
    const load = (change) => {
        const model = JSON.parse(JSON.stringify(mockModel));
        model[PNLClasses.COMPOSITION].forEach(change);
        ModelSingleton.flushModel(model, mockSummary, mockLoggables);   // as the app opens a model
        return ModelSingleton.getInstance();
    };
    const linkNames = (instance) => names(instance.getModel()[PNLClasses.PROJECTION]);

    test('a composition with no links opens with its layers', () => {
        const instance = load((c) => { if (c.name === 'comp2') delete c.edges; });
        expect(names(instance.getModel()[PNLMechanisms.PROCESSING_MECH]))
            .toEqual(expect.arrayContaining(['input2', 'mid2', 'output2']));
        expect(linkNames(instance)).not.toContain('link_input2_to_mid2');
        expect(linkNames(instance)).toContain('link_input1_to_mid1');
        expect(instance.getMetaGraph().getNodes()).toHaveLength(11);
    });

    test('an empty composition opens', () => {
        // The box Graphviz gives an empty composition (PsyNeuLink 0.15.3).
        const instance = load((c) => { if (c.name === 'comp2') { delete c.objects; delete c.edges; c.bb = '100.0,60.0,146.75,84.5'; } });
        expect(names(instance.getModel()[PNLClasses.COMPOSITION])).toContain('comp2');
        expect(names(instance.getModel()[PNLMechanisms.PROCESSING_MECH])).not.toContain('mid2');
        // Graphviz gives it a sliver of a box; it gets the size of a new composition instead.
        const comp2 = find(PNLClasses.COMPOSITION, 'comp2');
        const options = comp2.getOptionsFromType(ModelSingleton.getSummaries(), {});
        expect(options.get('width')).toBe(450);
        expect(options.get('height')).toBe(450);
    });
});

// Removing a link the graph doesn't have (e.g. removed already) leaves the others: it used to
// remove the last one (splice(-1, 1)).
test('removing a link the graph does not have leaves the others', () => {
    const metaGraph = testModelSingleton().getMetaGraph();
    const links = [...metaGraph.getLinks()];
    const removed = links[0];
    metaGraph.removeLink(removed, false);
    metaGraph.removeLink(removed, false);
    expect(metaGraph.getLinks()).toEqual(links.slice(1));
});
