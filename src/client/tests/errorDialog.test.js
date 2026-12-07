import { cantRewrite } from '../components/common/ErrorDialog';
import { CANT_REWRITE } from '../../constants';

/*
 * The error dialog explains a refused rewrite (PsyNeuLink can't write the model back as a
 * script) from the backend's message: CANT_REWRITE, then JSON with the reason and the lines the
 * user could add to the script instead (see parser.rewrite).
 */

test('a refused rewrite: its reason and the lines to add instead', () => {
  const message = `13 INTERNAL: ${CANT_REWRITE} ${JSON.stringify({
    reason: "The script PsyNeuLink writes for this model doesn't build: ...",
    instead: ['System_Conflict_Monitoring.remove_node(task_input_layer)'],
  })}`;
  expect(cantRewrite(message)).toEqual({
    reason: "The script PsyNeuLink writes for this model doesn't build: ...",
    instead: ['System_Conflict_Monitoring.remove_node(task_input_layer)'],
  });
});

test('any other error is shown as it is', () => {
  expect(cantRewrite('13 INTERNAL: Error: unable to parse loggable results')).toBeNull();
  expect(cantRewrite(undefined)).toBeNull();
  // The marker without the JSON after it isn't taken for a refusal.
  expect(cantRewrite(`13 INTERNAL: ${CANT_REWRITE} something else`)).toBeNull();
});
