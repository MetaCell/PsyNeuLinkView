import { defineConfig } from '@playwright/test';

// End-to-end smoke tests that drive the packaged desktop app. See e2e/README.md.
export default defineConfig({
  testDir: './e2e',
  timeout: 5 * 60 * 1000,          // first launch starts Python and PsyNeuLink
  expect: { timeout: 30 * 1000 },
  workers: 1,                       // one app at a time: the backend uses a fixed port (50051)
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]],
  outputDir: 'e2e-results',
  use: {
    // One click or check. Once the window answers these are instant, but right after a first
    // launch the window can be busy loading for a while: ~5 s in an Intel (Rosetta) VM, and
    // GitHub's Intel runners are a few times slower. 60 s leaves room for that and still
    // catches a window that has really stopped answering. (Waits for the Python backend have
    // their own, longer limits in the tests.)
    actionTimeout: 60 * 1000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
