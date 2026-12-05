// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// jsdom (the browser Jest simulates) lacks a few APIs that plotly.js uses as soon as it is
// imported. Stub them so modules that import charts can be loaded in unit tests.
if (typeof window.URL.createObjectURL !== 'function') {
  window.URL.createObjectURL = () => '';
}
HTMLCanvasElement.prototype.getContext = () => null;
