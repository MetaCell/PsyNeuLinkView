import { Action, DeleteItemsAction, InputType } from '@projectstorm/react-canvas-core';
import ModelSingleton from '../../../model/ModelSingleton';
import { PNLClasses } from '../../../../constants';

/*
 * Delete (or Backspace) removes the selected layers and links, as in most editors.
 *
 * projectstorm's own DeleteItemsAction removed them from the canvas only: the app's model (the
 * MetaGraph, which the script edits are worked out from) kept them, and a deleted layer's links
 * stayed behind without their ends, so drawing them threw and the whole window went blank.
 * Here each removal is made in the MetaGraph too; the next Run or Update Model then writes it
 * into the script (a removal rewrites it, after asking: see scriptEdits and parser.rewrite).
 *
 * Links are selected with the select tool by clicking them (see selectLinkUnderPointer).
 * Compositions aren't deleted this way (the backend can't remove a composition from a script
 * yet). Keys typed into a text field (a value in a properties panel) never delete anything.
 */

const KEYS = ['Delete', 'Backspace'];
const COMPOSITIONS = [PNLClasses.COMPOSITION, PNLClasses.EM_COMPOSITION, PNLClasses.AUTODIFF_COMPOSITION];

const typingInto = (target) => !!target && (
  ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

const ends = (link) => [link.getSourcePort()?.getParent(), link.getTargetPort()?.getParent()];

/** Removes a link from the app's model and the canvas. */
function removeLink(link, metaGraph) {
  if (metaGraph.getLinks().includes(link)) metaGraph.removeLink(link, true);
  link.remove();
}

/** The selected layers and links removed, in the app's model and on the canvas. */
export function deleteSelection(engine) {
  const metaGraph = ModelSingleton.getInstance().getMetaGraph();
  const selected = engine.getModel().getSelectedEntities().filter((entity) => !entity.isLocked());
  const layers = selected.filter((entity) => entity.getOption && entity.getOption('pnlClass') !== undefined
    && !COMPOSITIONS.includes(entity.getOption('pnlClass')) && !entity.getSourcePort);
  const links = new Set(selected.filter((entity) => typeof entity.getSourcePort === 'function'));
  // A layer's links go with it.
  engine.getModel().getLinks().forEach((link) => {
    if (ends(link).some((end) => layers.includes(end))) links.add(link);
  });
  links.forEach((link) => removeLink(link, metaGraph));
  layers.forEach((layer) => {
    metaGraph.removeNode(layer, true);
    layer.remove();
  });
  if (links.size || layers.length) engine.repaintCanvas();
  return { layers: layers.length, links: links.size };
}

// Selecting a link with the select tool. A link inside a composition is drawn under the
// composition's box, so a click on it went to the box (selecting the composition) and the link
// couldn't be selected, so not deleted either. With the select tool, a click on a link that no
// layer covers now selects the link.
let current = null;

function selectLinkUnderPointer(event) {
  const engine = current;
  const canvas = engine && engine.getCanvas();
  if (!canvas || !canvas.contains(event.target) || event.button !== 0) return;
  if (!engine.getStateMachine().getCurrentState()?.isSelection) return;
  for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
    if (element.closest('.primary-node')) return;            // a layer is on top: it's the layer
    if (element.classList && element.classList.contains('link-hover-strip')) {
      const { sender, receiver } = element.dataset;
      const link = engine.getModel().getLinks().find((l) =>
        l.getSourcePort()?.getParent()?.getID() === sender && l.getTargetPort()?.getParent()?.getID() === receiver);
      if (!link) return;
      engine.getModel().clearSelection();
      link.setSelected(true);
      engine.repaintCanvas();
      event.stopPropagation();
      event.preventDefault();
      return;
    }
  }
}

/** Replaces projectstorm's Delete action on engine with deleteSelection. */
export function installDelete(engine) {
  if (current === null) document.addEventListener('mousedown', selectLinkUnderPointer, true);
  current = engine;
  const bus = engine.getActionEventBus();
  bus.getActionsForType(InputType.KEY_DOWN)
    .filter((action) => action instanceof DeleteItemsAction)
    .forEach((action) => bus.deregisterAction(action));
  bus.registerAction(new Action({
    type: InputType.KEY_DOWN,
    fire: ({ event }) => {
      const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
      if (!KEYS.includes(key) || ctrlKey || metaKey || altKey || shiftKey || typingInto(event.target)) return;
      deleteSelection(engine);
    },
  }));
}
