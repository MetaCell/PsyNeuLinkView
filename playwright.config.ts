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
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
