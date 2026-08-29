import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Fixture repos contain their own *.test.ts files — those are DATA, not our tests.
    exclude: ["node_modules/**", "dist/**", "out/**", "tests/fixtures/**"],
    // The graph traversal + file IO in some tests is deliberately serial.
    fileParallelism: false,
    hookTimeout: 20_000,
    testTimeout: 20_000,
  },
});
