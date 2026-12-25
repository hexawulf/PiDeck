// Following a log (4.1): only new lines, rotation, truncation, half-written lines, keys in parts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { REDACTED, redactLines } from "../../server/services/agent-logs/redact";
import { followLog } from "../../server/services/log-follow";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pideck-follow-")));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, "app.log");
const add = (text: string) => fs.appendFileSync(file, text);
beforeEach(() => fs.writeFileSync(file, ""));

/** What the browser does with the answers. */
function reader(n = 1000) {
  let cursor: string | undefined;
  let lines: string[] = [];
  let pending: string[] = [];
  return {
    async poll() {
      const r = await followLog(file, "app", cursor, n);
      const text = r.lines.map((l) => l.text);
      if (!r.unchanged) {
        lines = [...(cursor === undefined || r.restarted ? [] : lines), ...text.slice(0, text.length - r.pending)];
        pending = text.slice(text.length - r.pending);
      }
      cursor = r.cursor;
      return r;
    },
    get text() { return [...lines, ...pending]; },
    get final() { return lines; },
    get cursor() { return cursor!; },
  };
}
const pem = (edge: "BEGIN" | "END") => `-----${edge} PRIVATE ${"KEY"}-----`;
const FULL = "FAKEKEYBODY00000".repeat(4);

describe("only what is new", () => {
  it("starts with the last lines, then sends each line once (the last one may be sent again)", async () => {
    add("1\n2\n3\n4\n");
    const r = reader(3);
    expect(await r.poll()).toMatchObject({ truncated: true, restarted: null });
    expect(r.text).toEqual(["2", "3", "4"]);
    add("5\n6\n");
    const next = await r.poll();
    expect(next.lines.map((l) => l.text)).toEqual(["4", "5", "6"]);
    expect(r.text).toEqual(["2", "3", "4", "5", "6"]);
  });
  it("a quiet log answers in under 1 kB, whatever its last line", async () => {
    add(`${"long ".repeat(1500)}\n`);
    const r = reader();
    await r.poll();
    const quiet = await r.poll();
    expect(quiet).toMatchObject({ lines: [], unchanged: true });
    expect(JSON.stringify(quiet).length).toBeLessThan(1000);
    expect(r.text).toHaveLength(1);
  });
  it("a half-written last line waits until it is whole", async () => {
    add("one\n");
    const r = reader();
    await r.poll();
    add("db=postgres://user:HALFpass");
    expect(await r.poll()).toMatchObject({ unchanged: true });
    add("word@db/x\nthree\n");
    await r.poll();
    expect(r.text).toEqual(["one", `db=postgres://user:${REDACTED}@db/x`, "three"]);
  });
  it("a line cut inside a character comes out whole", async () => {
    const r = reader();
    await r.poll();
    const bytes = Buffer.from("grüße 🔥\n");
    for (const b of bytes) {
      fs.appendFileSync(file, Buffer.from([b]));
      await r.poll();
    }
    expect(r.text).toEqual(["grüße 🔥"]);
  });
});

describe("the file changes", () => {
  it("rotated: starts again and says so", async () => {
    add("old 1\nold 2\n");
    const r = reader();
    await r.poll();
    fs.renameSync(file, path.join(dir, "app.log.1"));
    fs.writeFileSync(file, "new 1\n");
    expect(await r.poll()).toMatchObject({ restarted: "rotated" });
    expect(r.text).toEqual(["new 1"]);
    expect(await r.poll()).toMatchObject({ restarted: null, unchanged: true });
  });
  it("emptied: also when it is already longer than before", async () => {
    add("old 1\nold 2\n");
    const r = reader();
    await r.poll();
    fs.writeFileSync(file, "a\n");
    expect(await r.poll()).toMatchObject({ restarted: "shortened" });
    fs.writeFileSync(file, "quite different, and a lot longer than it was\nb\n");
    expect(await r.poll()).toMatchObject({ restarted: "shortened" });
    expect(r.text).toEqual(["quite different, and a lot longer than it was", "b"]);
  });
  it("grown by more than it catches up with: the end again", async () => {
    add("start\n");
    const r = reader(2);
    await r.poll();
    add("a line of thirty characters...\n".repeat(100_000));
    expect(await r.poll()).toMatchObject({ restarted: "behind", truncated: true });
    expect(r.text).toHaveLength(2);
  });
});

describe("secrets", () => {
  it("a key that arrives in parts is never shown", async () => {
    add("before\n");
    const r = reader();
    for (const part of [`${pem("BEGIN")}\n`, `${FULL}\n`, `${FULL}\nFAKEshort`, `=\n`, `${pem("END")}\n`, "after\n"]) {
      await r.poll();
      add(part);
      expect(r.text.join("\n")).not.toMatch(/FAKE/);
    }
    await r.poll();
    expect(r.text).toEqual(["before", REDACTED, REDACTED, REDACTED, REDACTED, pem("END"), "after"]);
  });
  it("nor when only few lines are shown and its BEGIN is not one of them", async () => {
    add(`${pem("BEGIN")}\n${`${FULL}\n`.repeat(30)}`);
    const r = reader(5);
    await r.poll();
    add(`${FULL}\n`);
    await r.poll();
    expect(r.text.join("\n")).not.toMatch(/FAKE/);
  });
  it("lines after a BEGIN that isn't a key come back once that is clear", async () => {
    const r = reader();
    add(`${pem("BEGIN")}\n${"x".repeat(20)} no key\n`);
    await r.poll();
    expect(r.text.join("\n")).not.toContain("xxxx");
    add("GET / 200\n".repeat(401));
    await r.poll();
    expect(r.text[1]).toBe(`${"x".repeat(20)} no key`);
  });
  it("a line longer than what is read: neither its end nor its rest is shown, the next line is", async () => {
    const secret = "FAKEsecret";
    add(`start password="${secret.repeat(300_000)}`);
    const r = reader(10);
    expect(await r.poll()).toMatchObject({ truncated: true, restarted: null });
    expect(r.text).toEqual([]);
    add(secret);
    expect((await r.poll()).unchanged).toBe(true);
    add(`${secret}" end\nnext\nhalf`);
    await r.poll();
    expect(r.text).toEqual(["next"]);
    add(" whole\n");
    await r.poll();
    expect(r.text).toEqual(["next", "half whole"]);
  });
  it("the same when a log that is followed grows such a line", async () => {
    add("one\n");
    const r = reader(10);
    await r.poll();
    add(`password="${"FAKEsecret".repeat(300_000)}`);
    expect(await r.poll()).toMatchObject({ restarted: "behind", truncated: true });
    expect(r.text).toEqual([]);
  });
  it("a cursor that was changed, or is for another log, just starts again", async () => {
    add("password=\nhunter2\nnext\n");
    const r = reader();
    await r.poll();
    const [ino, pos, ...rest] = r.cursor.split(".");
    for (const forged of [[ino, "12", ...rest].join("."), `${ino}.${pos}.12.0.0.x.y`, "", ".", "a.b.c.d.e.f.g", "é".repeat(43)]) {
      expect(await followLog(file, "app", forged, 10), forged).toMatchObject({ restarted: "expired" });
    }
    expect(await followLog(file, "other", r.cursor, 10)).toMatchObject({ restarted: "expired" });
  });
  it("random logs written in random steps end up as if read in one piece", async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pool = [pem("BEGIN"), pem("END"), FULL, FULL, "FAKEcut=", "plain text", "token=abc123", "", `\u001b[31m${FULL}\u001b[0m`, "ü 🔥 password: x1"];
    for (let run = 0; run < 150; run++) {
      fs.writeFileSync(file, "");
      const all = Array.from({ length: 1 + rnd(25) }, () => pool[rnd(pool.length)]);
      const bytes = Buffer.from(all.map((l) => `${l}\n`).join(""));
      const r = reader();
      for (let at = 0; at < bytes.length; ) {
        const to = Math.min(at + 1 + rnd(150), bytes.length);
        fs.appendFileSync(file, bytes.subarray(at, to));
        at = to;
        await r.poll();
      }
      const want = redactLines(all).map((l) => l.text);
      expect(r.final, `run ${run}`).toEqual(want.slice(0, r.final.length));
      expect(r.text).toHaveLength(want.length);
      // What is still open is shown as in one piece, or hidden: never more.
      for (const [i, line] of r.text.entries()) if (line !== want[i]) expect(line).toMatch(/\[REDACTED\]/);
    }
  });
});
