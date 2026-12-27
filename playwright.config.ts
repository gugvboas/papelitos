import { defineConfig } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 3999)
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 390, height: 844 }, locale: 'pt-BR', trace: 'off', actionTimeout: 8000 },
  webServer: {
    command: process.env.E2E_SERVER ?? 'node server/index.ts',
    url: `http://localhost:${PORT}/api/health`,
    env: { PORT: String(PORT), DATA_DIR: 'memory', NODE_ENV: 'test' },
    reuseExistingServer: false,
  },
})
