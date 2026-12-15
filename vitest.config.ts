import { defineConfig, defaultExclude } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client/src"),
      "@shared": path.resolve(__dirname, "shared"),
    },
  },
  test: {
    environment: "node",
    restoreMocks: true,
    hookTimeout: 30_000,
    // Two projects so the pure-unit and the real-Postgres suites can run
    // separately (`vitest run --project unit` / `--project db`); a plain
    // `vitest run` executes both, exactly the same set of files as before.
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.{ts,tsx}"],
          exclude: [...defaultExclude, "tests/unit/**/*.db.test.ts"],
        },
      },
      {
        test: {
          name: "db",
          include: ["tests/unit/**/*.db.test.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        statements: 70,
        branches: 65,
        functions: 66,
        lines: 71,
      },
    },
  },
});
