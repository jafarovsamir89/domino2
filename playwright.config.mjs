import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./qa-artifacts/playwright",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {
      launchOptions: {
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
        args: ["--host-resolver-rules=MAP *.simplesoft.az ~NOTFOUND"]
      }
    } : {}),
    viewport: { width: 390, height: 844 },
    locale: "ru-RU",
    colorScheme: "dark"
  },
  webServer: {
    command: "node e2e/static-server.cjs",
    port: 4173,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000
  }
});
