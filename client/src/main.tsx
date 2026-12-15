import React, { Profiler } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import App from "./App";
import "./index.css";

// Profiling builds only (PIDeck_PROFILE=1, see vite.config.ts): a React
// Profiler around the whole app logs every commit to window.__pideckCommits
// for scripts/perf/render-count.mjs. Normal builds define the flag false,
// so this block is dead code and minified away (check:bundle guards the size).
declare const __PIDeck_PROFILE__: boolean;

type CommitLog = { phase: string; actualDuration: number; baseDuration: number; startTime: number };
const commitWindow = window as unknown as { __pideckCommits?: CommitLog[] };
if (__PIDeck_PROFILE__) {
  commitWindow.__pideckCommits = [];
}
const onRender = (id: string, phase: string, actualDuration: number, baseDuration: number, startTime: number) => {
  const log = commitWindow.__pideckCommits;
  if (id === "app" && log && log.length < 20_000) {
    log.push({ phase, actualDuration: +actualDuration.toFixed(3), baseDuration: +baseDuration.toFixed(3), startTime: +startTime.toFixed(1) });
  }
};

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Router>
      {__PIDeck_PROFILE__ ? (
        <Profiler id="app" onRender={onRender}>
          <App />
        </Profiler>
      ) : (
        <App />
      )}
    </Router>
  </React.StrictMode>
);
