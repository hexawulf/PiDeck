// Redaction on the agent before a log line leaves the host (H3 Track B).
import { describe, expect, it } from "vitest";
import { REDACTED, redactLine, redactLines } from "../../server/services/agent-logs/redact";

const R = REDACTED;

describe("redactLine: secrets are replaced", () => {
  it.each([
    // Authorization headers (whole value, any scheme)
    ["Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", `Authorization: ${R}`],
    ["> authorization: Basic dXNlcjpwYXNz", `> authorization: ${R}`],
    ['{"headers":{"Authorization":"Token abc123def456"}}', `{"headers":{"Authorization":"${R}"}}`],
    ["Proxy-Authorization: Digest username=x", `Proxy-Authorization: ${R}`],
    // Bearer anywhere
    ["curl -H 'x: Bearer ghp_1234567890abcdef' https://api", `curl -H 'x: Bearer ${R}' https://api`],
    ["token type bearer AbC.dEf-123_456", `token type bearer ${R}`],
    // key = / : value
    ["password=hunter22", `password=${R}`],
    ["DB_PASSWORD: s3cr3t!", `DB_PASSWORD: ${R}`],
    ["passwd = abc123", `passwd = ${R}`],
    ["login ok token=abcd1234 user=zk", `login ok token=${R} user=zk`],
    ["GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxx", `GITHUB_TOKEN=${R}`],
    ["access_token: ya29.a0AfH6SMB", `access_token: ${R}`],
    ["client_secret=AbC123&grant_type=x", `client_secret=${R}&grant_type=x`],
    ["api_key=12345abcdef", `api_key=${R}`],
    ["X-Api-Key: 0123456789", `X-Api-Key: ${R}`],
    ["apikey:abc", `apikey:${R}`],
    ['{"password": "p@ss word", "user": "zk"}', `{"password": "${R}", "user": "zk"}`],
    ["secret='xyz'", `secret='${R}'`],
    ["token=\"a b c\" next", `token="${R}" next`],
    ["GET /cb?code=1&state=2&token=QWERTY HTTP/1.1", `GET /cb?code=1&state=2&token=${R} HTTP/1.1`],
    // URL credentials
    ["postgres://pideck:CHANGE_ME@localhost:5432/pideck", `postgres://pideck:${R}@localhost:5432/pideck`],
    ["fetching https://user:p4ss@example.org/repo.git", `fetching https://user:${R}@example.org/repo.git`],
    // Cookie / Set-Cookie headers, private_key / session_id, PEM private keys (LOGGING-004)
    ["Cookie: pideck.sid=s%3Aabcdef123456; theme=dark", `Cookie: ${R}`],
    ["Set-Cookie: pideck.sid=s%3Axyz789; Path=/; HttpOnly; Secure", `Set-Cookie: ${R}`],
    ['{"Cookie":"pideck.sid=secret123"}', `{"Cookie":"${R}"}`],
    ["session_id=abc123def456 user=admin", `session_id=${R} user=admin`],
    ['{"private_key": "MIIEvQIBADANBgkqhkiG9w0"}', `{"private_key": "${R}"}`],
    ["key: -----BEGIN RSA PRIVATE KEY----- MIIEpAIBAAKCAQEA -----END RSA PRIVATE KEY-----", `key: ${R}`],
    ["-----BEGIN PRIVATE KEY-----", R],
    // audit 2026-12-23 (INJECTION-004)
    ['Authorization: Digest username="zk", response="6629fae49393a053"', `Authorization: ${R}`],
    ['{"headers":{"Authorization":["Bearer abc123def"],"Host":["x"]}}', `{"headers":{"Authorization":["${R}"],"Host":["x"]}}`],
    ["{ 'set-cookie': [ 'sid=abc; Path=/', 'csrf=def' ], ok: 1 }", `{ 'set-cookie': [ '${R}' ], ok: 1 }`],
    ["rawHeaders: ['Authorization', 'Basic dXNlcjpwYXNz', 'Host', 'x']", `rawHeaders: ['Authorization', '${R}', 'Host', 'x']`],
    ["curl -H 'Authorization: Digest a=\"b\", c=\"d\"' https://api", `curl -H 'Authorization: ${R}' https://api`],
    [String.raw`{"msg":"{\"Authorization\":\"Bearer abc123\",\"a\":1}"}`, String.raw`{"msg":"{\"Authorization\":\"` + R + String.raw`\",\"a\":1}"}`],
    ["redis://:s3cr3t@cache:6379/0", `redis://:${R}@cache:6379/0`],
    ["postgres://pideck:p@ss#w@rd@db:5432/x", `postgres://pideck:${R}@db:5432/x`],
    [String.raw`{"msg":"{\"password\":\"abc\",\"user\":\"zk\"}"}`, String.raw`{"msg":"{\"password\":\"` + R + String.raw`\",\"user\":\"zk\"}"}`],
    [String.raw`{"password":"ab\"cd","user":"zk"}`, `{"password":"${R}","user":"zk"}`],
    [":password => 'hunter2'", `:password => '${R}'`],
    ["password=ab&cd,ef]gh user=zk", `password=${R} user=zk`],
    // INJECTION-005
    [`aws_secret_access_key = ${"FAKE/".repeat(4)}`, `aws_secret_access_key = ${R}`],
    ["DB_PASS=hunter2 PWD=/home/pi", `DB_PASS=${R} PWD=/home/pi`],
    ["Server=db;Uid=sa;Pwd=hunter2;", `Server=db;Uid=sa;Pwd=${R};`],
    ["    client-key-data: LS0tLS1CRUdJTi", `    client-key-data: ${R}`],
    ["cloning https://abc123abc123abc123ab@example.org/x/y", `cloning https://${R}@example.org/x/y`],
    [`session eyJhbGciOiJI.eyJzdWIiOiIx.c2ln ok`, `session ${R} ok`],
    [`using ${"gh"}p_${"a1".repeat(18)}.`, `using ${R}.`],
    ["POST https://api.telegram.org/bot123456789:AAFakeFakeFakeFake/sendMessage", `POST https://api.telegram.org/bot${R}`],
    [`POST https://hooks.${"slack"}.com/services/T0000/B0000/abcdef 200`, `POST https://hooks.slack.com/services/${R} 200`],
    ["GET /b/o?X-Amz-Signature=abcdef0123&x=1", `GET /b/o?X-Amz-Signature=${R}&x=1`],
    [`-----BEGIN PGP PRIVATE ${"KEY"} BLOCK-----`, R],
    // CONTAINERS-002: the container's first-boot line (scripts/docker-bootstrap-admin.mjs)
    ["[pideck-entrypoint] Initial admin password: Ab-c_123", `[pideck-entrypoint] Initial admin password: ${R}`],
  ])("%s", (input, expected) => {
    expect(redactLine(input).text).toBe(expected);
  });

  it.each([
    ["header names", "Authorization:[\"".repeat(6000)],
    ["quoted headers", "\"cookie\":".repeat(10_000)],
    ["escaped quotes", "cookie:\"" + "\\\"".repeat(40_000)],
    ["token starts", "eyJ".repeat(30_000) + "-sk-".repeat(10_000)],
    ["jwt parts", "eyJabcdefgh.".repeat(8000)],
    ["separators", "password=a" + "&a".repeat(40_000)],
    ["separators and names", "password=a" + "&aaaa=".repeat(15_000)],
    ["url passwords", "a://b:c#".repeat(10_000)],
    ["ats", "a://b:" + "@".repeat(60_000)],
    ["backslashes", "token" + "\\".repeat(60_000)],
    ["webhooks", "/api/push/aaaaaaaa".repeat(5000)],
    ["spaces", "password ".repeat(9000) + " ".repeat(20_000)],
  ])("stays fast on repeated %s", (_name, evil) => {
    const start = performance.now();
    redactLine(evil);
    expect(performance.now() - start).toBeLessThan(400);
  });

  it("counts every replaced span", () => {
    const r = redactLine("password=a1 token=b2 postgres://u:p@h/db Authorization: Bearer zzzzzzzz");
    expect(r.count).toBe(4);
    expect(r.text).not.toMatch(/a1|b2|:p@|zzzzzzzz/);
  });

  it("a password without a URL user is caught when its key names it", () => {
    expect(redactLine("REDIS_PASSWORD=onlypass").text).toBe(`REDIS_PASSWORD=${R}`);
  });

  it("handles adversarial dot/hyphen strings in linear time (INJECTION-002)", () => {
    const evil = "a.".repeat(10_000) + "a-".repeat(10_000) + "x";
    const start = performance.now();
    const res = redactLine(evil);
    const elapsed = performance.now() - start;
    expect(res.count).toBe(0);
    expect(res.text).toBe(evil);
    expect(elapsed).toBeLessThan(100);
  });
});

describe("redactLine: false positives stay untouched", () => {
  it.each([
    "Sep 29 08:12:01 pi-media sshd[123]: Failed password for invalid user admin from 1.2.3.4 port 22",
    "Sep 29 08:12:01 pi-media sshd[123]: Accepted publickey for pi from 192.0.2.10",
    "pam_unix(sshd:auth): authentication failure; logname= uid=0",
    "openai usage: max_tokens=512 prompt_tokens: 12 completion_tokens: 30",
    "token_count: 3, tokens=7",
    "tokenizer=bert-base loaded",
    "password changed for user zk",
    "secret: false",
    "require_password=true",
    "api_key: null",
    "token=${GITHUB_TOKEN}",
    'password=""',
    "password: ********",
    "The bearer of this letter",
    "Bearer ok", // too short to be a token
    "http://example.org:8080/path?q=1",
    "ssh pi@192.0.2.20",
    "email dev@0xwulf.dev sent",
    "[sonarr] Info: Series refresh complete (token bucket: 5/10)",
    "sudo: pi : TTY=pts/0 ; PWD=/home/pi ; USER=root ; COMMAND=/usr/bin/apt",
    "ssh://git@github.com/x/y.git",
    "http://localhost:5173?to=a@b",
    "tests: 2 passed, 0 failed; pass: 2",
    "bad signature: key expired",
    "disk-usage-and-memory-usage-report-written",
    "2026-09-29T08:12:01Z INFO radarr: Import complete, keys=3",
  ])("%s", (line) => {
    const r = redactLine(line);
    expect(r.text).toBe(line);
    expect(r.count).toBe(0);
  });
});

describe("redactLines: across lines", () => {
  const FULL = "FAKEKEYBODY00000".repeat(4);
  /** Put together here, so that secret scanners do not take the fake keys below for real ones. */
  const pem = (edge: "BEGIN" | "END", type = "") => `-----${edge} ${type}PRIVATE ${"KEY"}-----`;
  const text = (lines: string[]) => redactLines(lines).map((r) => r.text);

  it("private keys with timestamps, quotes or colour codes around each line", () => {
    const out = text([
      `2026-12-23T08:00:00Z ${pem("BEGIN", "RSA ")}`,
      `2026-12-23T08:00:00Z ${FULL}`,
      `\u001b[2m2026-12-23T08:00:00Z\u001b[0m "${FULL}\\n"`,
      "2026-12-23T08:00:00Z FAKE",
      `2026-12-23T08:00:00Z ${pem("END", "RSA ")}`,
      "2026-12-23T08:00:01Z server started",
    ]);
    expect(out.join("\n")).not.toMatch(/FAKE/);
    expect(out[1]).toBe(`2026-12-23T08:00:00Z ${R}`);
    expect(out[5]).toBe("2026-12-23T08:00:01Z server started");
  });
  it("a key without its first or last line", () => {
    expect(text(["ok", FULL, "FAKE=", pem("END")])).toEqual(["ok", R, R, pem("END")]);
    expect(text([pem("BEGIN"), FULL, "FAKEcut", "next line"])).toEqual([R, R, R, "next line"]);
  });
  it("a lone BEGIN line doesn't hide the log after it", () => {
    const rest = ["error: could not parse key", "GET /health 200", "stopped"];
    expect(text([pem("BEGIN"), ...rest])).toEqual([R, ...rest]);
  });
  it("certificates and public keys are not secrets", () => {
    const cert = ["-----BEGIN CERTIFICATE-----", FULL, "-----END CERTIFICATE-----"];
    expect(text(cert)).toEqual(cert);
  });
  it("colour codes can't split a key from its value", () => {
    expect(text(["\u001b[32mtoken\u001b[0m=abc123", "pass\u001b(Bword\u001b[m: abc123"])).toEqual([`token=${R}`, `password: ${R}`]);
  });
  it("a key whose lines end with CR only, and a second key on the line where the first ends", () => {
    const [begin, end] = ["BEGIN", "END"].map((e) => `-----${e} PRIVATE ${"KEY"}-----`);
    const body = "FAKEKEYBODY00000".repeat(4);
    expect(redactLines([`${begin}\r${body}\rFAKEshort=\r${end}`]).map((r) => r.text).join()).not.toContain("FAKE");
    const two = redactLines([begin, body, "FAKEcut=", `${end}${begin}`, body, "FAKEcut=", end, "after"]).map((r) => r.text);
    expect(two.join("\n")).not.toContain("FAKE");
    expect(two.at(-1)).toBe("after");
    // The last line of a key without a line break before END, alone or before the next key.
    for (const line of [`${body}${end}`, `${body}${end}${begin}`]) {
      const glued = redactLines([begin, body, line, body, end]);
      expect(glued.map((r) => r.text).join("\n"), line).not.toContain("FAKE");
    }
    expect(redactLines([`${body}${end}`])[0].text).not.toContain("FAKE");
    expect(redactLines([`12:00 host app: ${end}`])[0].text).toBe(`12:00 host app: ${end}`);
  });
  it("a secret that goes on behind the cut of a long line", () => {
    const lead = "x ".repeat(3990);
    for (const [open, value, close] of [['client-key-data: "', "FAKE".repeat(1100), '"'], ["password='", "FAKE two words ".repeat(400), "'"], ['\\"token\\":\\"', "FAKE".repeat(1500), '\\"'], ["", `eyJ${"FAKE".repeat(9)}.${"FAKE".repeat(1500)}.sig`, ""]]) {
      const [r] = redactLines([`${lead}${open}${value}${close} end`]);
      expect(r.text, open).not.toContain("FAKE");
      expect(r.text).toMatch(/\[line cut\]$/);
      expect(r.count).toBe(1);
    }
    // JSON in JSON: what is closed doesn't hide the rest of the line.
    const nested = `{"m":"{\\"token\\":\\"FAKE\\",\\"n\\":1}"} ${"y ".repeat(9000)}`;
    expect(redactLines([nested])[0].text.startsWith(`{"m":"{\\"token\\":\\"${REDACTED}\\",\\"n\\":1}"} y y `)).toBe(true);
    // One that is closed is replaced, and the text after it stays.
    expect(redactLines([`password="FAKE" ${"y ".repeat(9000)}`])[0].text).toMatch(/^password="\[REDACTED\]" y y /);
  });
  it("stays fast on a cut line full of open values", () => {
    for (const s of [`token="`, `token="\\`, "eyJaaaaaaaa.", `password='"`, `pwd=\\"\r`, `pwd=\\\\\\"`, "pwd= ", `secret\\`]) for (const last of ["", '"', "'"]) {
      const line = s.repeat(Math.floor(12_250 / s.length)) + last;
      const lines = Array.from({ length: 40 }, () => line + "x".repeat(9000));
      const t = performance.now();
      redactLines(lines);
      expect(performance.now() - t, `${s} ${last}`).toBeLessThan(700); // the fifth took 2.4 s
    }
  });
  it("stays fast on 5000 END markers with long base64 before them (INJECTION-003)", () => {
    const start = performance.now();
    redactLines(Array.from({ length: 5000 }, () => `${"A".repeat(1000)} ${pem("END")}`));
    expect(performance.now() - start).toBeLessThan(500);
  });
  it("stays fast on 5000 unclosed BEGIN lines", () => {
    const start = performance.now();
    redactLines(Array.from({ length: 5000 }, (_, i) => (i % 2 ? FULL : pem("BEGIN"))));
    expect(performance.now() - start).toBeLessThan(500);
  });
});
