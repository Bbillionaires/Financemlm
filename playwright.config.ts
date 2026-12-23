import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e", workers: 4, fullyParallel: false, timeout: 60_000, expect: { timeout: 8_000 }, reporter: process.env.CI ? "github" : "line",
  use: { baseURL: "http://localhost:3100", viewport: { width: 1280, height: 900 }, screenshot: "only-on-failure", actionTimeout: 10_000 },
  webServer: { command: "bash scripts/e2e-server.sh", url: "http://localhost:3100/api/health", timeout: 90_000, stdout: "ignore", reuseExistingServer: false, gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 } },
  projects: [
    { name: "sign-in", testMatch: /sign-in\.setup\.ts/ },
    { name: "desktop", testMatch: /\.spec\.ts/, testIgnore: /mobile\.spec\.ts/, dependencies: ["sign-in"] },
    { name: "mobile", testMatch: /mobile\.spec\.ts/, dependencies: ["sign-in"], use: { ...devices["Pixel 7"] } },
  ],
});
