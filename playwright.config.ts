import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 150000,
  use: { baseURL: 'http://127.0.0.1:5186', channel: 'chromium' },
  webServer: {
    command: 'npm run dev -- --mode e2e --host 127.0.0.1 --port 5186 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5186',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'mobile',
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
    },
  ],
})
