import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  use: {
    baseURL: "http://127.0.0.1:15173",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    viewport: { width: 375, height: 760 },
  },
});
