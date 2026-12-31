import { defineConfig } from '@playwright/test'
import defaults from '../playwright.config'

export default defineConfig({
  testDir: '../tests/research-ui',
  testMatch: 'p32.spec.ts',
  use: defaults.use,
  workers: 1,
})
