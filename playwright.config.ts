import { defineConfig } from "@playwright/test";

/**
 * Browser click-through (npm run e2e). Needs a running app (npm run dev, or BASE_URL) and the
 * Supabase keys in .env.local: tests create their own temporary users and E2E-* shipments and
 * delete them afterwards. Set E2E_REMOVE_DEMO=1 to also test "Remove demo data" (it deletes it).
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: {
    baseURL: (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, ""),
    viewport: { width: 1360, height: 900 },
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
});
