import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  "server-only": fileURLToPath(new URL("./tests/empty.ts", import.meta.url)),
};
const env = {
  APP_ENV: "test", APP_MODE: "sandbox", APP_URL: "http://localhost:3000", REQUIRE_STAFF_MFA: "false",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://app:app@localhost:5432/marketplace_test",
  BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-0001", SIGNING_SECRET: "test-only-secret-test-only-secret-0002",
  STORAGE_PROVIDER: "local", LOCAL_STORAGE_DIR: ".data/test-storage", SCANNER_PROVIDER: "dev-signature", EMAIL_PROVIDER: "dev",
};
export default defineConfig({
  test: {
    maxWorkers: 6,
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"], env } },
      // Each file gets its own database cloned from a migrated template, so files run in parallel safely.
      { resolve: { alias }, test: { name: "integration", include: ["tests/integration/**/*.test.ts"], env, globalSetup: ["tests/integration/global-setup.ts"], setupFiles: ["tests/integration/setup.ts"], testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
  },
});
