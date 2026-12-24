// Whole-file log reads (4.1): the same redaction however the bytes are cut, limits, slots.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { REDACTED, redactLines } from "../../server/services/agent-logs/redact";
import { searchFilter } from "../../server/services/log-filter";
import { lastLines, logText, MAX_MATCHES, redactPieces, searchLog, takeReadSlot } from "../../server/services/log-reader";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pideck-reader-")));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (name: string, data: string | Buffer) => {
  fs.writeFileSync(path.join(dir, name), data);
  return path.join(dir, name);
};
/** Put together here, so that secret scanners do not take the fake key for a real one. */
const pem = (edge: "BEGIN" | "END") => `-----${edge} PRIVATE ${"KEY"}-----`;
const FULL = "FAKEKEYBODY00000".repeat(4);
const collect = async (it: AsyncIterable<string>) => {
  let out = "";
  for await (const s of it) out += s;
  return out;
};
const pieces = async (list: Iterable<Uint8Array>) => {
  const out: string[] = [];
  for await (const lines of redactPieces(list)) out.push(...lines.map((l) => `${l.count}|${l.text}`));
  return out;
};

const SAMPLE = [
  "start ünïcödé 🔥 ok",
  "\u001b[32mtoken\u001b[0m=fakevalue123 \u001b]0;title\u0007end",
  pem("BEGIN"), FULL, `\u001b[2m${FULL}\u001b[0m`, "FAKEend=", pem("END"),
  "password: hunter2 🔥", "",
  FULL, "FAKEtail=", pem("END"),
  "postgres://u:p4ss@db/x\r",
  pem("BEGIN"), "not a key after all", "last line without a newline",
].join("\n");

describe("pieces of any size", () => {
  const whole = Buffer.from(SAMPLE);
  const expected = redactLines(SAMPLE.split("\n")).map((l) => `${l.count}|${l.text}`);
  it("a cut at every byte gives the same lines as one piece", async () => {
    expect(await pieces([whole])).toEqual(expected);
    expect(expected.join("\n")).not.toMatch(/FAKE|hunter2|p4ss|fakevalue/);
    for (let at = 1; at < whole.length; at++) expect(await pieces([whole.subarray(0, at), whole.subarray(at)]), `cut at byte ${at}`).toEqual(expected);
  });
  it.each([1, 2, 3, 7, 64])("pieces of %i bytes too", async (size) => {
    const cut = Array.from({ length: Math.ceil(whole.length / size) }, (_, i) => whole.subarray(i * size, (i + 1) * size));
    expect(await pieces(cut)).toEqual(expected);
  });
  it("a key of 390 lines, and the full lines before an END, wait for each other", async () => {
    const lines = ["a", pem("BEGIN"), ...Array<string>(390).fill(FULL), pem("END"), "b", ...Array<string>(500).fill(FULL), pem("END"), "c"];
    const buf = Buffer.from(lines.join("\n"));
    const cut = Array.from({ length: Math.ceil(buf.length / 1000) }, (_, i) => buf.subarray(i * 1000, (i + 1) * 1000));
    expect(await pieces(cut)).toEqual(redactLines(lines).map((l) => `${l.count}|${l.text}`));
  });
});

describe("cut lines", () => {
  const line = (secret: string, at: number) => `${"x ".repeat(at / 2)}${secret}`;
  it.each([
    ["a URL password", "postgres://user:HIDDENpass@db/x"],
    ["a quoted value", 'password="HIDDEN with spaces" next'],
    ["a token shape", `ghp_${"HIDDEN".repeat(5)}`],
  ])("%s on the 8 kB limit is not shown in part", (_name, secret) => {
    for (let at = 8192 - secret.length - 2; at <= 8194; at += 2) {
      for (const rest of ["", ` ${"y".repeat(100_000)}`]) {
        const [r] = redactLines([line(secret, at) + rest]);
        expect(r.text, `at ${at}`).not.toMatch(/HID/);
        expect(r.text.length).toBeLessThan(8300);
      }
    }
  });
  it("nor on the limit of what is looked at", () => {
    for (let at = 12_250; at <= 12_300; at += 2) expect(redactLines([line('password="HIDDEN with spaces" ', at) + "y".repeat(90_000)])[0].text).not.toMatch(/HID/);
  });
  it("a line of 5 MB doesn't fill the memory and says that it was cut", async () => {
    const f = write("wide.log", `${"w".repeat(5_000_000)}\nnext\n`);
    expect(await collect(logText(f))).toBe(`${"w".repeat(8192)} …[line cut]\nnext\n`);
  });
});

describe("download text", () => {
  it("is the same for a log and its .gz", async () => {
    const want = `${redactLines(SAMPLE.split("\n")).map((l) => l.text).join("\n")}\n`;
    expect(await collect(logText(write("a.log", SAMPLE)))).toBe(want);
    expect(await collect(logText(write("a.log.1.gz", zlib.gzipSync(SAMPLE))))).toBe(want);
    expect(await collect(logText(write("empty.log", "")))).toBe("");
  });
  it("a damaged or unfinished .gz says so", async () => {
    const gz = zlib.gzipSync("line\n".repeat(50_000));
    const flipped = Buffer.from(gz);
    flipped.fill(0xff, 20, 60);
    for (const [name, data] of [["cut.log.gz", gz.subarray(0, gz.length - 20)], ["bad.log.gz", flipped], ["text.log.gz", Buffer.from("not gzip at all")]] as const) {
      await expect(collect(logText(write(name, data))), name).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/damaged/) });
    }
  });
  it("a .gz bomb stops at the limit on unpacked bytes, and a slow read at the time limit", async () => {
    const bomb = write("bomb.log.gz", zlib.gzipSync(Buffer.alloc(30_000_000, "a line\n")));
    expect(fs.statSync(bomb).size).toBeLessThan(100_000);
    await expect(collect(logText(bomb, { limits: { maxBytes: 1_000_000, maxMs: 60_000 } }))).rejects.toMatchObject({ status: 413, message: /too large/ });
    await expect(collect(logText(bomb, { limits: { maxBytes: 1e9, maxMs: -1 } }))).rejects.toMatchObject({ status: 413, message: /too long/ });
    expect(await searchLog(bomb, "nothing", { limits: { maxBytes: 1_000_000, maxMs: 60_000 } })).toMatchObject({ matches: [], more: false, stopped: "size" });
  });
  it("refuses a symlink and a pipe put where the log was", async () => {
    fs.symlinkSync(write("target.log", "x\n"), path.join(dir, "link.log"));
    await expect(collect(logText(path.join(dir, "link.log")))).rejects.toThrow();
    await expect(collect(logText(dir))).rejects.toMatchObject({ status: 404 });
  });
  it("stops reading when the browser is gone", async () => {
    const ctrl = new AbortController();
    const f = write("long.log", "some line of a log\n".repeat(500_000));
    const it = logText(f, { signal: ctrl.signal });
    await it.next();
    ctrl.abort();
    await expect(collect(it)).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("search", () => {
  it("line numbers count from the start of the file; colour codes and case don't matter", async () => {
    const r = await searchLog(write("s.log", SAMPLE), "TOKEN");
    expect(r).toEqual({ matches: [{ line: 2, text: `token=${REDACTED} end` }], more: false, scanned: SAMPLE.split("\n").length, stopped: null });
  });
  it("no part of a secret is found", async () => {
    const f = write("s2.log", SAMPLE);
    for (const q of ["fakevalue", "hunter2", "hunt", "p4ss", "FAKEKEY", "FAKEend", "FAKEtail", "/FAKE/", "/hunter\\d/"]) expect((await searchLog(f, q)).matches, q).toEqual([]);
  });
  it("up to 1,000 matches, and says when there are more", async () => {
    const f = write("many.log", Array.from({ length: 3000 }, (_, i) => `hit ${i + 1}`).join("\n"));
    const r = await searchLog(f, "hit");
    expect(r.matches).toHaveLength(MAX_MATCHES);
    expect(r).toMatchObject({ more: true, scanned: 1000 });
    expect(r.matches.at(-1)).toEqual({ line: 1000, text: "hit 1000" });
    expect(await searchLog(write("exact.log", "hit\n".repeat(1000)), "hit")).toMatchObject({ more: false, scanned: 1000 });
  });
  it("needs something to look for", async () => {
    await expect(searchLog(write("q.log", "x"), " ")).rejects.toMatchObject({ status: 400 });
    await expect(searchLog(write("q.log", "x"), "/(a+)+/")).rejects.toMatchObject({ status: 400 });
  });
  it("the time limit of a regex counts for the whole search", () => {
    const slow = searchFilter("/a.*b[^c]/", 40)!;
    const lines = ["a".repeat(1000)];
    let calls = 0;
    expect(() => {
      for (; calls < 10_000; calls++) slow(lines);
    }).toThrow(/too slow/);
    expect(calls).toBeGreaterThan(0); // a single piece was within the limit
  });
});

describe("end of a .gz", () => {
  it("keeps the last lines, by number and by size", async () => {
    const f = write("t.log.gz", zlib.gzipSync(Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join("\n")));
    const r = await lastLines(f, 3);
    expect(r.lines.map((l) => l.text)).toEqual(["line 4998", "line 4999", "line 5000"]);
    expect(r.truncated).toBe(true);
    expect((await lastLines(f, 5000)).truncated).toBe(false);
    const small = await lastLines(f, 5000, { maxChars: 100 });
    expect(small.lines).toHaveLength(11);
    expect(small.truncated).toBe(true);
  });
});

it("two reads at once for the whole hub, then 429", () => {
  const a = takeReadSlot();
  const b = takeReadSlot();
  expect(() => takeReadSlot()).toThrow(expect.objectContaining({ status: 429 }));
  a();
  a(); // a second call frees nothing
  const c = takeReadSlot();
  expect(() => takeReadSlot()).toThrow();
  b();
  c();
});
