import { defineConfig } from 'playwright/test';

const runningConsole = process.env['TRUSTYCA_SMOKE_URL'];
const baseURL = runningConsole || 'http://localhost:4200';
if (
  !['localhost', '127.0.0.1', '[::1]', 'app.local.trustyca.io'].includes(new URL(baseURL).hostname)
) {
  throw new Error('Run the smoke test against a local development console only.');
}

export default defineConfig({
  testDir: './e2e',
  forbidOnly: true,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    channel: process.env['TRUSTYCA_SMOKE_CHANNEL'],
    // The dev API uses the local infrastructure CA.
    ignoreHTTPSErrors: true,
  },
  webServer: runningConsole
    ? undefined
    : {
        command: 'npm start',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
