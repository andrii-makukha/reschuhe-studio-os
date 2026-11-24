import { defineConfig, devices } from '@playwright/test';
const run = process.env.RS_BROWSER_RUN ?? '';
if (run && !/^[a-z0-9-]{1,60}$/.test(run)) throw new Error('Invalid browser evidence run tag');
const suffix = run ? `-${run}` : '';
export default defineConfig({
  testDir: './tests/browser', outputDir: `test-results/${process.env.RS_BROWSER_PROJECT ?? 'browser'}-${process.env.RS_BROWSER_SCOPE ?? 'selected'}${suffix}`, fullyParallel: false, workers: 1,
  reporter: [['list'], ['json', { outputFile: `test-results/browser-results-${process.env.RS_BROWSER_PROJECT ?? 'browser'}-${process.env.RS_BROWSER_SCOPE ?? 'selected'}${suffix}.json` }]],
  use: { baseURL: 'http://127.0.0.1:4318', trace: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }, { name: 'webkit', use: { ...devices['Desktop Safari'] } }],
  webServer: {
    ...(process.env.RS_WORKDAY_TEST_CLOCK==='1'?{env:{NODE_OPTIONS:[process.env.NODE_OPTIONS,'--import=./tests/support/workday-clock.mjs'].filter(Boolean).join(' ')}}:{}),
    command: 'npm run start -- --port 4318', url: 'http://127.0.0.1:4318', reuseExistingServer: false, timeout: 60000 },
});
