import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { fileURLToPath } from "url";
// Imported (not read from disk): server/vite.ts bundles this file into dist/index.js,
// where __dirname is dist/ and has no package.json.
import pkg from "./package.json" with { type: "json" };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// PIDeck_PROFILE=1 builds a profiling bundle (react-dom/profiling + a React
// Profiler around the app, commit log on window.__pideckCommits). Only ever
// built into throwaway dirs (dist-dev / a run folder) by the perf harness —
// never into dist/. Normal builds define the flag false and the minifier
// removes the instrumentation.
const PROFILE = process.env.PIDeck_PROFILE === "1";

export default defineConfig({
  appType: "spa",
  // package.json is the single source of truth for the version shown in About.
  // …and for its release date (package.json "releaseDate"; tests/unit/release.test.ts ties both to the changelog).
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __RELEASE_DATE__: JSON.stringify(pkg.releaseDate),
    __PIDeck_PROFILE__: JSON.stringify(PROFILE),
  },
  root: path.resolve(__dirname, "client"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      // The profiling build swaps react-dom/client for the profiling build so
      // <Profiler onRender> actually fires (it is a no-op in production react).
      // Only /client is aliased: the profiling build itself require()s bare
      // "react-dom" (a self-reference that must keep resolving normally).
      ...(PROFILE ? [{ find: /^react-dom\/client$/, replacement: "react-dom/profiling" }] : []),
      { find: "@", replacement: path.resolve(__dirname, "client", "src") },
      { find: "@shared", replacement: path.resolve(__dirname, "shared") },
    ],
  },
  publicDir: path.resolve(__dirname, "client", "public"),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
    manifest: true,
    // Do NOT set rollupOptions.input — let Vite auto-detect client/index.html
  },
  server: { fs: { strict: true, deny: ["**/.*"] } },
});
