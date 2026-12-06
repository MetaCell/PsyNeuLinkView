import { rpcMessages } from '../../nodeConstants';
import { CANT_ADD_LINES } from '../../constants';

/**
 * Run, Update Model and Save As send the changes made in the app ("edits") for the backend to
 * write into the model's script. If the backend can't place added layers and links in the
 * script (e.g. what they link to isn't in a variable), it answers with an error starting with
 * CANT_ADD_LINES; the app can then ask and send the same request again without the edits, so
 * the script is regenerated from the app's model instead (see Layout.js).
 */
let last = null;

const withoutEdits = {
  [rpcMessages.RUN_MODEL]: (payload) => ({ ...payload, edits: null }),
  [rpcMessages.UPDATE_PYTHON_MODEL]: (payload) => ({ ...payload, __edits: null }),
  [rpcMessages.SAVE_MODEL_AS]: (payload) => ({ ...payload, model: JSON.stringify({ ...JSON.parse(payload.model), __edits: null }) }),
};

/** Sends a request that may write the app's changes into the script, and remembers it. */
export function sendScriptRequest(type, payload) {
  last = { type, payload };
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
  if (at < 0 || last === null || !withoutEdits[last.type]) return null;
  return { reason: message.slice(at + CANT_ADD_LINES.length).trim(), saveAs: last.type === rpcMessages.SAVE_MODEL_AS };
}

/** Sends the last request again without the edits: the backend regenerates the script. */
export function resendWithoutEdits() {
  if (last === null || !withoutEdits[last.type]) return;
  sendScriptRequest(last.type, withoutEdits[last.type](last.payload));
}
