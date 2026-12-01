import { defineConfig } from '@playwright/test';

// 이 프로젝트 전용 고정 포트(4791). 이미 떠 있는 다른 서버를 재사용하지 않는다.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 300_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:4791',
    channel: 'chrome',
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4791',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
