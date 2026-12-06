import {NodeFactory} from "./nodeFactory";
import pnlStore from '../../../../redux/store';
import ModelSingleton from "../../../../model/ModelSingleton";
import { updateMechanismCount, setModelTree } from '../../../../redux/actions/general';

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

  // Convert the client coordinates to the engine's relative coordinates
  const position = engine.getRelativeMousePoint({
    clientX: clientOffset.x - width / 4,
    clientY: clientOffset.y - height / 4,
  });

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
