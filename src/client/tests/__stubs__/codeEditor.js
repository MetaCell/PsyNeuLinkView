// Unit-test stand-in for @uiw/react-textarea-code-editor (mapped in config-overrides.js).
// The real editor depends on ES-module-only packages (rehype, unified, ...) that Jest can't
// load, and unit tests don't need a working code editor.
const React = require('react');

const CodeEditor = React.forwardRef((props, ref) =>
  React.createElement('textarea', { ref, value: props.value, onChange: props.onChange, readOnly: !props.onChange }));

module.exports = CodeEditor;
module.exports.default = CodeEditor;
