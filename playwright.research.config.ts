import { defineConfig } from '@playwright/test'
import base from './playwright.config'
const port = Number(process.env.AIS_RESEARCH_TEST_PORT || 4479)
const baseURL = 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: 'tests/research-ui',
  workers: process.env.GITHUB_ACTIONS ? 2 : 1,
  timeout: 30000,
  use: { ...base.use, baseURL, actionTimeout: 8000 },
  webServer: {
    command: 'node scripts/serve.mjs',
    env: { AIS_PREVIEW_PORT: String(port) },
    url: baseURL,
    reuseExistingServer: false,
  },
})
