const webpack = require('webpack');

function overrideWebpack(config, env) {
  //do stuff with the webpack config...
  config.resolve.fallback = {
    ...config.resolve.fallback,
    stream: require.resolve('stream-browserify'),
    buffer: require.resolve('buffer'),
    'process/browser': require.resolve('process/browser'),
    'react/jsx-runtime': require.resolve('react/jsx-runtime.js'),
    'react/jsx-dev-runtime': require.resolve('react/jsx-dev-runtime.js'),
    assert: require.resolve('assert/'),
  };
  config.resolve.extensions = [...config.resolve.extensions, '.ts', '.js'];
  config.plugins = [
    ...config.plugins,
    new webpack.ProvidePlugin({
      process: 'process/browser',
      Buffer: ['buffer', 'Buffer'],
    }),
  ];
  config.module.rules = [...config.module.rules];
  return config;
};

// Jest (yarn test): react-dnd and its helpers ship only as ES modules, and meta-diagram imports
// them, so Jest has to transpile them too. Replaces CRA's default, which skips all of node_modules.
function overrideJest(config) {
  config.transformIgnorePatterns = [
    '[/\\\\]node_modules[/\\\\](?!(react-dnd|react-dnd-html5-backend|dnd-core|@react-dnd)[/\\\\]).+\\.(js|jsx|mjs|cjs|ts|tsx)$',
    '^.+\\.module\\.(css|sass|scss)$',
  ];
  // The code editor pulls in a family of ES-module-only packages (rehype, unified, ...); unit
  // tests use a plain textarea instead.
  config.moduleNameMapper = {
    ...config.moduleNameMapper,
    '^@uiw/react-textarea-code-editor$': '<rootDir>/src/client/tests/__stubs__/codeEditor.js',
  };
  return config;
}

module.exports = {
  webpack: overrideWebpack,
  jest: overrideJest,
};
