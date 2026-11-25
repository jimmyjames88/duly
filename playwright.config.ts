import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  use: {
    baseURL: process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5174',
    channel: process.env.TEST_BROWSER_CHANNEL ?? 'msedge',
    viewport: { width: 1440, height: 1000 },
    headless: true,
  },
});
