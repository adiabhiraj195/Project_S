import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const SYSTEM_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const useSystemChrome = !process.env["CI"] && existsSync(SYSTEM_CHROME);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: process.env["APP_BASE_URL"] ?? "http://localhost:3101",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "pnpm --filter @story-engine/api start:e2e",
      url: "http://localhost:4101/ready",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        API_PORT: "4101",
        CORS_ORIGIN: "http://localhost:3101",
        APP_BASE_URL: "http://localhost:3101",
        COOKIE_SECURE: "false",
      },
    },
    {
      command: "pnpm --filter @story-engine/worker start:e2e",
      url: "http://127.0.0.1:4102/ready",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        E2E_WORKER_PORT: "4102",
      },
    },
    {
      command: "pnpm --filter @story-engine/web dev:e2e",
      url: "http://localhost:3101",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NEXT_PUBLIC_API_URL: "http://localhost:4101",
      },
    },
  ],
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(useSystemChrome ? { launchOptions: { executablePath: SYSTEM_CHROME } } : {}),
      },
    },
  ],
});
