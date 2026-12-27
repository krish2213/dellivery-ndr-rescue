import { defineConfig } from "vitest/config";

// Tests that need several real connections. They use a temporary schema in DATABASE_URL's database.
export default defineConfig({
  test: { include: ["tests/neon/*.test.ts"], setupFiles: ["tests/setup.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
