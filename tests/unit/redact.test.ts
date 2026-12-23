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
  ])("%s", (input, expected) => {
    expect(redactLine(input).text).toBe(expected);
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
