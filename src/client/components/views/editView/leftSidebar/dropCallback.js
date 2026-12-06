import {NodeFactory} from "./nodeFactory";
import pnlStore from '../../../../redux/store';
import ModelSingleton from "../../../../model/ModelSingleton";
import { updateMechanismCount, setModelTree } from '../../../../redux/actions/general';
import { PNLClasses } from '../../../../../constants';

const COMPOSITION_TYPES = [PNLClasses.COMPOSITION, PNLClasses.EM_COMPOSITION, PNLClasses.AUTODIFF_COMPOSITION];
// A layer's size on the canvas at 100% (its circle, drawn by the mechanism node's styles); e2e
// canvas-navigation.spec.ts checks a dropped layer is centred under the pointer.
const LAYER_SIZE = 160;

export function onNodeDrop(monitor, node, engine) {
  // A name no other component in the model has. The count starts again in each session, so a
  // model opened from a file may already have a "TransferMechanism1", and two components can't
  // share a name (the app tells them apart by it, and so does writing them into the script).
  const used = new Set(Object.values(ModelSingleton.getInstance().serializeModel()).flat().map((n) => n.id));
  let name;
  do {
    pnlStore.dispatch(updateMechanismCount());
    name = `${node.type}${pnlStore.getState().general.mechanismCount}`;
  } while (used.has(name));
  const height = 450;
  const width = 450;
  const nodeType = node.type;

  // Get the client offset (mouse coordinates)
  const clientOffset = monitor?.getClientOffset();

  // Where the new node goes (its top left corner, in the model's coordinates). A layer is centred
  // under the pointer, at any zoom: it used to be placed a fixed 112 screen pixels up and to the
  // left of it (a quarter of a composition's size), which at a small zoom could put it outside
  // the composition it was dropped on. A composition keeps that offset.
  const isComposition = COMPOSITION_TYPES.includes(nodeType);
  const pointer = engine.getRelativeMousePoint({ clientX: clientOffset.x, clientY: clientOffset.y });
  const position = isComposition
    ? engine.getRelativeMousePoint({ clientX: clientOffset.x - width / 4, clientY: clientOffset.y - height / 4 })
    : { x: pointer.x - LAYER_SIZE / 2, y: pointer.y - LAYER_SIZE / 2 };

  // Set the position as an extra property
  let extra = {
    position: {
      x: position.x,
      y: position.y,
    },
    width: width,
    height: height,
  };

  const newNode = NodeFactory.createNode(nodeType, name, extra, engine);
  const newNodeModel = newNode.getMetaNode().toModel();
  const modelHander = ModelSingleton.getInstance();
  const metaGraph = modelHander.getMetaGraph();


  if (pnlStore.getState().general.compositionOpened !== undefined) {
    // let parent = pnlStore.getState().general.compositionOpened;
    newNodeModel.setParent(pnlStore.getState().general.compositionOpened);
    let parentPath = pnlStore.getState().general.compositionOpened.getOption("graphPath")
    newNodeModel.setOption("graphPath", parentPath.concat(newNodeModel.getOption('name')));
  }

  metaGraph.addNode(newNodeModel);

  // Dropped on a composition's box in the main canvas: make it part of that composition (the
  // deepest one under the pointer), as when a node is moved into one (issue #36: a composition
  // contains the nodes inside its box). It used to stay a loose node that only looked inside,
  // so the composition stayed empty and couldn't run.
  if (pnlStore.getState().general.compositionOpened === undefined && clientOffset) {
    const dropPoint = engine.getRelativeMousePoint({ clientX: clientOffset.x, clientY: clientOffset.y });
    modelHander.updateModel(newNodeModel, dropPoint.x, dropPoint.y);
  }
  // The below does not seems it is needed, if uncommented it breaks the composition dialog
  // try to drag and drop a new node and you will see updates are not responsive
  // pnlStore.dispatch(addNodeToModel());
  modelHander.updateTreeModel();
  const modelTree = modelHander.getTreeModel();
  pnlStore.dispatch(setModelTree(modelTree));
}
