import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', outputDir: `test-results/${process.env.RS_BROWSER_PROJECT ?? 'browser'}-${process.env.RS_BROWSER_SCOPE ?? 'selected'}`, fullyParallel: false, workers: 1,
  reporter: [['list'], ['json', { outputFile: `test-results/browser-results-${process.env.RS_BROWSER_PROJECT ?? 'browser'}-${process.env.RS_BROWSER_SCOPE ?? 'selected'}.json` }]],
  use: { baseURL: 'http://127.0.0.1:4318', trace: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }, { name: 'webkit', use: { ...devices['Desktop Safari'] } }],
  webServer: { command: 'npm run start -- --port 4318', url: 'http://127.0.0.1:4318', reuseExistingServer: false, timeout: 60000 },
});
