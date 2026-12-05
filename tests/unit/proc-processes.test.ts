import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createTopProcessReader,
  parseCpuCount,
  parseProcStat,
  readProcSnapshot,
  topProcessesBetween,
} from "../../server/services/proc";

function makeStatLine(pid: number, comm: string, utime: number, stime: number, startTime: number, rssPages: number): string {
  // Fields 3..24 after "(comm)": state(0) ppid(1) pgrp(2) sess(3) tty(4) tpgid(5) flags(6)
  // minflt(7) cminflt(8) majflt(9) cmajflt(10) utime(11) stime(12) cutime(13) cstime(14)
  // prio(15) nice(16) threads(17) itreal(18) starttime(19) vsize(20) rss(21)
  const fields = [
    "S", 1, pid, pid, 0, -1, 0,
    0, 0, 0, 0, utime, stime, 0, 0,
    20, 0, 1, 0, startTime, 100000, rssPages,
  ];
  return `${pid} (${comm}) ${fields.join(" ")}\n`;
}

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  }
});

function writeProcTree(
  dir: string,
  opts: {
    totalBusy: number;
    totalIdle: number;
    cores?: number;
    memTotalKb?: number;
    procs: { pid: number; comm: string; utime: number; stime: number; startTime: number; rssPages: number }[];
  },
) {
  const cores = opts.cores ?? 4;
  const cpuLines = [
    `cpu  ${opts.totalBusy} 0 0 ${opts.totalIdle} 0 0 0 0`,
    ...Array.from({ length: cores }, (_, i) => `cpu${i} ${Math.floor(opts.totalBusy / cores)} 0 0 ${Math.floor(opts.totalIdle / cores)} 0 0 0 0`),
  ].join("\n");
  fs.writeFileSync(path.join(dir, "stat"), cpuLines + "\n");
  fs.writeFileSync(path.join(dir, "meminfo"), `MemTotal:       ${opts.memTotalKb ?? 1_048_576} kB\nMemAvailable:    524288 kB\n`);
  for (const p of opts.procs) {
    const pdir = path.join(dir, String(p.pid));
    fs.mkdirSync(pdir, { recursive: true });
    fs.writeFileSync(path.join(pdir, "stat"), makeStatLine(p.pid, p.comm, p.utime, p.stime, p.startTime, p.rssPages));
  }
}

describe("/proc top-process reader (WP5)", () => {
  it("parses comm names containing spaces and parentheses", () => {
    const entry = parseProcStat(makeStatLine(42, "Web (Content) Worker", 120, 30, 5000, 1024));
    expect(entry).toEqual({ pid: 42, name: "Web (Content) Worker", cpuTicks: 150, startTime: 5000, rssPages: 1024 });
    expect(parseProcStat("0 (swapper) S 0 0")).toBeNull();
    expect(parseCpuCount("cpu  1 2 3 4\ncpu0 1 0 0 1\ncpu1 1 0 0 1\n")).toBe(2);
  });

  it("computes CURRENT %CPU delta instead of lifetime average, ignores vanished and reused PIDs", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-proc-"));

    // Snapshot 1:
    //  pid 100 (old-heavy): huge lifetime ticks (50000), but idle during window (+0 ticks)
    //  pid 200 (active-worker): small lifetime ticks (10), busy during window (+100 ticks of 400 total on 4 cores = 100.0%)
    //  pid 300 (vanishes): disappears before snapshot 2
    //  pid 400 (reused): same PID with a DIFFERENT startTime in snapshot 2
    writeProcTree(tmpDir, {
      totalBusy: 1000,
      totalIdle: 3000,
      cores: 4,
      memTotalKb: 1_048_576, // 1 GiB
      procs: [
        { pid: 100, comm: "old-heavy", utime: 40000, stime: 10000, startTime: 10, rssPages: 26214 }, // ~10% RAM
        { pid: 200, comm: "active worker", utime: 10, stime: 0, startTime: 20, rssPages: 13107 }, // ~5% RAM
        { pid: 300, comm: "ephemeral", utime: 50, stime: 0, startTime: 30, rssPages: 1000 },
        { pid: 400, comm: "reused", utime: 10, stime: 0, startTime: 40, rssPages: 1000 },
      ],
    });
    const snap1 = await readProcSnapshot({ proc: tmpDir, now: () => 1000 });
    expect(snap1).not.toBeNull();

    // Remove pid 300 (vanished) and update snapshot 2: dTotal = 400 jiffies across 4 cores (100 jiffies/core)
    fs.rmSync(path.join(tmpDir, "300"), { recursive: true, force: true });
    writeProcTree(tmpDir, {
      totalBusy: 1150,
      totalIdle: 3250, // total delta = 400
      cores: 4,
      memTotalKb: 1_048_576,
      procs: [
        { pid: 100, comm: "old-heavy", utime: 40000, stime: 10000, startTime: 10, rssPages: 26214 }, // delta 0 -> 0% CPU
        { pid: 200, comm: "active worker", utime: 90, stime: 20, startTime: 20, rssPages: 13107 }, // delta 100 -> 100.0% CPU
        { pid: 400, comm: "new-proc", utime: 80, stime: 0, startTime: 999, rssPages: 1000 }, // different startTime -> 0% CPU
      ],
    });
    const snap2 = await readProcSnapshot({ proc: tmpDir, now: () => 2000 });
    expect(snap2).not.toBeNull();

    const top = topProcessesBetween(snap1!, snap2!, 5, 4096);
    expect(top[0]).toEqual({ pid: 200, name: "active worker", cpu: 100, mem: 5 });
    expect(top.find((p) => p.pid === 100)?.cpu).toBe(0);
    expect(top.find((p) => p.pid === 400)?.cpu).toBe(0);
    expect(top.find((p) => p.pid === 300)).toBeUndefined();
  });

  it("caps PIDs scanned via maxPids and supports stateful two-snapshot sampling", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pideck-proc-cap-"));
    const procs = Array.from({ length: 20 }, (_, i) => ({
      pid: i + 1,
      comm: `worker-${i + 1}`,
      utime: 10,
      stime: 0,
      startTime: 100 + i,
      rssPages: 512,
    }));
    writeProcTree(tmpDir, { totalBusy: 100, totalIdle: 900, procs });

    const capped = await readProcSnapshot({ proc: tmpDir, maxPids: 5 });
    expect(capped!.procs.size).toBe(5);

    let clock = 10_000;
    const reader = createTopProcessReader({
      proc: tmpDir,
      maxPids: 20,
      sampleDelayMs: 1,
      now: () => clock,
      sleep: async () => {
        clock += 200;
        writeProcTree(tmpDir!, {
          totalBusy: 150,
          totalIdle: 1050,
          procs: procs.map((p) => (p.pid === 7 ? { ...p, utime: 60 } : p)),
        });
      },
    });
    const top = await reader(3);
    expect(top).toHaveLength(3);
    expect(top[0].pid).toBe(7);
    expect(top[0].cpu).toBeGreaterThan(0);
  });
});
