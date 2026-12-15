// ESLint (flat config): recommended rule sets + architectural import boundaries.
//   all TypeScript   @eslint/js recommended + typescript-eslint recommended
//   client/src       + eslint-plugin-react-hooks recommended + no server imports
//   shared           + no client or server imports
//   agent            + no DB, storage, or hub runtime imports
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default defineConfig([
  {
    ignores: [
      "dist/",
      "dist-dev/",
      "dist-e2e/",
      ".e2e/",
      "coverage/",
      "test-results/",
      "playwright-report/",
      "**/*.js",
      "**/*.mjs",
      "**/*.cjs",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // File-size budget for hand-written source. Excluded (with reasons):
    //   shared/schema.ts       — single-file Drizzle schema by design (shared/AGENTS.md)
    //   shared/api-schemas.ts  — one Zod schema per API field, kept co-located with the registry
    //   server/config-schema.ts— machine-readable env schema; also the generated-docs source
    files: ["client/src/**/*.{ts,tsx}", "server/**/*.{ts,tsx}", "shared/**/*.{ts,tsx}"],
    ignores: ["shared/schema.ts", "shared/api-schemas.ts", "server/config-schema.ts"],
    rules: {
      "max-lines": ["error", { max: 400, skipBlankLines: false, skipComments: false }],
    },
  },
  {
    // Type-aware rules for the code the tsconfig project covers (client/src,
    // server, shared — tests/ and scripts/ are not in tsconfig.json).
    files: ["client/src/**/*.{ts,tsx}", "server/**/*.{ts,tsx}", "shared/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    files: ["client/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/server", "**/server/*", "**/server/**", "server/*"],
              message: "Client code must not import from server/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/client/**", "**/server/**", "@/*"],
              message: "Shared modules must stay pure and not import from client/ or server/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/agent.ts", "server/services/agent-logs/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "drizzle-orm", message: "Agent code must not depend on database libraries." },
            { name: "pg", message: "Agent code must not depend on PostgreSQL drivers." },
          ],
          patterns: [
            {
              group: ["./db", "../db", "../../db", "./storage", "../storage", "../../storage", "./runtime", "../runtime", "../../runtime"],
              message: "Agent code must stay DB-free and never import hub storage/db/runtime.",
            },
          ],
        },
      ],
    },
  },
]);
