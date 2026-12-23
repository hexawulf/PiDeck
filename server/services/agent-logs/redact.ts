// Redaction for remote logs (docs/plans/multi-host-h3.md › Track B). Runs on
// the agent, before a line leaves the host, and before the filter (so a
// filter can't be used to probe a secret's value). Always on.
//
//   Authorization: <anything to end of line>    → Authorization: [REDACTED]
//   Bearer <token>                              → Bearer [REDACTED]
//   <…password|passwd|token|secret|api_key> = / : <value>   (incl. JSON "key": "value")
//                                               → key=[REDACTED]
//   scheme://user:pass@host                     → scheme://user:[REDACTED]@host
//   -----BEGIN … PRIVATE KEY----- and its body  → [REDACTED], line by line (redactLines)
//
// Log readers use redactLines(): a private key spans lines, and terminal
// colour codes inside "token=…" would hide it from the rules above.
//
// Deliberately *not* matched (tests/unit/redact.test.ts): "Failed password
// for root" (no value), max_tokens=512 / token_count: 3 (the key doesn't
// end in a secret word), tokenizer=…, "secret: false|true|null" style flags.

export const REDACTED = "[REDACTED]";

type Rule = { name: string; re: RegExp; replace: (...m: string[]) => string };

// Values we never treat as secrets (flags and placeholders).
const HARMLESS = /^(true|false|null|none|nil|undefined|yes|no|on|off|\*+|x+|\[redacted\]|<redacted>|redacted|\$\{?[a-z_][a-z0-9_]*\}?|%s)$/i;

const RULES: Rule[] = [
  {
    // The whole header value (scheme + credentials), whatever the scheme.
    name: "authorization-header",
    re: /\b((?:proxy-)?authorization)(["']?\s*[:=]\s*["']?)([^\r\n"']+)/gi,
    replace: (_m, key, sep) => `${key}${sep}${REDACTED}`,
  },
  {
    // HTTP Cookie and Set-Cookie headers (e.g., session cookies).
    name: "cookie-header",
    re: /\b((?:set-)?cookie)(["']?\s*[:=]\s*["']?)([^\r\n"']+)/gi,
    replace: (_m, key, sep) => `${key}${sep}${REDACTED}`,
  },
  {
    // PEM private key markers and inline key blocks.
    name: "pem-private-key",
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[^\r\n]*(?:-----END [A-Z0-9 ]*PRIVATE KEY-----)?/g,
    replace: () => REDACTED,
  },
  {
    name: "bearer",
    re: /\b(bearer)(\s+)([A-Za-z0-9._~+/=-]{6,})/gi,
    replace: (_m, word, sp) => `${word}${sp}${REDACTED}`,
  },
  {
    name: "url-credentials",
    re: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi,
    replace: (_m, scheme, user) => `${scheme}${user}:${REDACTED}@`,
  },
  {
    // key (ending in a secret word) = or : value; the key may be quoted (JSON),
    // and a quoted value is redacted up to its closing quote (spaces included).
    name: "key-value",
    re: /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]*(?:password|passwd|passphrase|token|secret|api[_-]?key|private[_-]?key|session[_-]?id))(["']?\s*[=:]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;&}[\]]+)/gi,
    replace: (m, key, sep, value) => {
      const quote = value[0] === '"' || value[0] === "'" ? value[0] : "";
      const inner = quote ? value.slice(1, -1) : value;
      return inner === "" || HARMLESS.test(inner) ? m : `${key}${sep}${quote}${REDACTED}${quote}`;
    },
  },
];

export type Redacted = { text: string; count: number };

/** Redact one line. `count` = how many spans were replaced. */
export function redactLine(line: string): Redacted {
  let count = 0;
  let text = line;
  for (const rule of RULES) {
    text = text.replace(rule.re, (...args: unknown[]) => {
      const groups = args.slice(0, -2).map(String) as string[];
      const out = rule.replace(...groups);
      if (out !== groups[0]) count++;
      return out;
    });
  }
  return { text, count };
}

/** Terminal colour, cursor, title and charset sequences (docker and pm2 logs are full of them). */
// eslint-disable-next-line no-control-regex -- intentionally strip ANSI escape sequences
const ANSI = /\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]/g;
export const stripAnsi = (line: string): string => line.replace(ANSI, "");

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;
/** Longest key we look for: a 16384-bit RSA key has about 200 lines. */
const MAX_PEM_LINES = 400;
/** Key material inside a BEGIN…END block (a line may carry a timestamp, unit or quotes around it). */
const PEM_RUN = /[A-Za-z0-9+/=]{16,}/g;
const PEM_LAST_WORD = /[A-Za-z0-9+/=]+(?=["',\\\s]*$)/;
/** A full body line (64 or 70 characters), recognisable when one end of the block is missing. */
const PEM_FULL_LINE = /[A-Za-z0-9+/=]{60,}/;
const BASE64_ONLY = /^[A-Za-z0-9+/=]+$/;

/** Which lines are the body of a private key? Also when the tail starts or the log stops inside one. */
function pemBodyLines(lines: readonly string[]): Set<number> {
  const body = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const begin = PEM_BEGIN.exec(lines[i]);
    if (begin && !PEM_END.test(lines[i].slice(begin.index))) {
      const limit = Math.min(lines.length, i + 1 + MAX_PEM_LINES);
      let end = i + 1;
      while (end < limit && !PEM_END.test(lines[end]) && !PEM_BEGIN.test(lines[end])) end++;
      if (end < limit && PEM_END.test(lines[end])) {
        for (let k = i + 1; k < end; k++) body.add(k);
        i = end;
        continue;
      }
      // No END: take the full lines that follow, and a cut-off one after them.
      let k = i + 1;
      while (k < end && PEM_FULL_LINE.test(lines[k])) body.add(k++);
      if (k < end && BASE64_ONLY.test(lines[k].trim())) body.add(k);
    } else if (!begin && PEM_END.test(lines[i]) && i > 0) {
      // No BEGIN: the (shorter) last line, and the full lines before it.
      body.add(i - 1);
      // A line already in the body ends the walk, so many END markers in a row stay linear.
      for (let k = i - 2; k >= 0 && i - k <= MAX_PEM_LINES && !body.has(k) && PEM_FULL_LINE.test(lines[k]); k--) body.add(k);
    }
  }
  return body;
}

/** Redact consecutive log lines, oldest first: colour codes removed, multi-line private keys included. */
export function redactLines(raw: readonly string[]): Redacted[] {
  const lines = raw.map(stripAnsi);
  const body = pemBodyLines(lines);
  return lines.map((line, i) => {
    if (!body.has(i)) return redactLine(line);
    const hidden = line.replace(PEM_RUN, REDACTED);
    const text = hidden === line ? line.replace(PEM_LAST_WORD, REDACTED) : hidden;
    const rest = redactLine(text);
    return { text: rest.text, count: rest.count + (text === line ? 0 : 1) };
  });
}
