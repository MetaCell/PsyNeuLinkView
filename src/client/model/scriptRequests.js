import { rpcMessages } from '../../nodeConstants';
import { CANT_ADD_LINES } from '../../constants';
import { needsRewrite } from './scriptEdits';

/**
 * Run, Update Model and Save As send the changes made in the app ("edits") for the backend to
 * write into the model's script.
 *
 * If the backend can't place added layers and links in the script as new lines (e.g. what they
 * link to is set inside an if-block), it answers with an error starting with CANT_ADD_LINES; the
 * app can then ask and send the same request again asking for a rewrite (see Layout.js).
 *
 * After a rewrite the file is PsyNeuLink's new script, so the app opens it again: the diagram
 * then shows what's in the file (e.g. a layer moved out of a composition loses its links there).
 */
let last = null;

const editsOf = {
  [rpcMessages.RUN_MODEL]: (payload) => payload.edits,
  [rpcMessages.UPDATE_PYTHON_MODEL]: (payload) => payload.__edits,
  [rpcMessages.SAVE_MODEL_AS]: (payload) => JSON.parse(payload.model).__edits,
};

const withEdits = {
  [rpcMessages.RUN_MODEL]: (payload, edits) => ({ ...payload, edits }),
  [rpcMessages.UPDATE_PYTHON_MODEL]: (payload, edits) => ({ ...payload, __edits: edits }),
  [rpcMessages.SAVE_MODEL_AS]: (payload, edits) => ({ ...payload, model: JSON.stringify({ ...JSON.parse(payload.model), __edits: edits }) }),
};

/** Sends a request that may write the app's changes into the script, and remembers it. */
export function sendScriptRequest(type, payload) {
  const edits = editsOf[type] ? editsOf[type](payload) : undefined;
  last = { type, payload, rewrite: Array.isArray(edits) && needsRewrite(edits) };
  window.api.send('toRPC', { type, payload });
}

/**
 * If error is the backend saying it couldn't add the new layers and links to the script as new
 * lines, and the request that caused it is known: why, and whether it was a Save As.
 * Otherwise null.
 */
export function cantAddLines(error) {
  const message = String((error && (error.details || error.message)) || '');
  const at = message.indexOf(CANT_ADD_LINES);
  if (at < 0 || last === null || !withEdits[last.type]) return null;
  return { reason: message.slice(at + CANT_ADD_LINES.length).trim(), saveAs: last.type === rpcMessages.SAVE_MODEL_AS };
}

/** Sends the last request again, asking the backend to rewrite the script instead. */
export function resendAsRewrite() {
  if (last === null || !withEdits[last.type]) return;
  const edits = editsOf[last.type](last.payload) || [];
  sendScriptRequest(last.type, withEdits[last.type](last.payload, [...edits, { rewrite: true }]));
}

/** Whether the last request, now done, rewrote the script (once: it's then forgotten). */
export function takeRewritten() {
  const rewritten = !!(last && last.rewrite);
  last = null;
  return rewritten;
}
