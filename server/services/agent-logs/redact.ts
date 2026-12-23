// Redaction for remote logs (docs/plans/multi-host-h3.md › Track B). Runs on
// the agent, before a line leaves the host, and before the filter (so a
// filter can't be used to probe a secret's value). Always on.
//
//   Authorization: <anything to end of line>    → Authorization: [REDACTED]
//   Bearer <token>                              → Bearer [REDACTED]
//   <…password|passwd|token|secret|api_key> = / : <value>   (incl. JSON "key": "value")
//                                               → key=[REDACTED]
//   scheme://user:pass@host                     → scheme://user:[REDACTED]@host
//   Cookie:, Set-Cookie:                        → as Authorization
//   scheme://token@host, /bot<token>, ghp_…, eyJ….….…  → [REDACTED]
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
    // PEM private key markers and inline key blocks.
    name: "pem-private-key",
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[^\r\n]*(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)?/g,
    replace: () => REDACTED,
  },
  {
    name: "bearer",
    re: /\b(bearer)(\s+)([A-Za-z0-9._~+/=-]{6,})/gi,
    replace: (_m, word, sp) => `${word}${sp}${REDACTED}`,
  },
  {
    // Up to the last @ before a space, slash or quote: a raw password can hold @ and #.
    // host:8080?x=a@b is a port, not a user.
    name: "url-credentials",
    re: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^\s:/@"']*):(?!\d{1,5}[?#])([^\s/"']+)@/gi,
    replace: (_m, scheme, user) => `${scheme}${user}:${REDACTED}@`,
  },
  {
    // scheme://<token>@host: long and with a digit, so ssh://git@host stays.
    name: "url-token",
    re: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^\s:/@"'?#]{16,})@/gi,
    replace: (m, scheme, token) => (/\d/.test(token) ? `${scheme}${REDACTED}@` : m),
  },
  {
    // key (ending in a secret word) = or : or => value; the key may be quoted (JSON),
    // and a quoted value is redacted up to its closing quote (spaces included).
    // An unquoted value goes on over a separator when more of it follows
    // (pass&word), but not when that starts the next name=value.
    name: "key-value",
    re: /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]*(?:password|passwd|passphrase|[_-]pass|pwd|token|secret|api[_-]?key|private[_-]?key|access[_-]?key|encryption[_-]?key|client-key-data|session[_-]?id))(\\*["']?\s*(?:=>|[=:])\s*)(\\+"[^"\\\r\n]*\\+"|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"',;&}[\]\\](?:[^\s"',;&}[\]]|["',;&}[\]](?=[^\s"',;&}[\]=:\\])(?![\w.-]*["']?\s*[=:]))*)/gi,
    replace: (m, key, sep, value) => {
      const quoted = /^(\\*["'])([\s\S]*?)(\\*["'])$/.exec(value);
      const inner = quoted ? quoted[2] : value;
      if (inner === "" || HARMLESS.test(inner)) return m;
      if (/pwd$/i.test(key) && /^[/~]/.test(inner)) return m; // PWD=/home/pi in sudo lines and environment dumps
      return quoted ? `${key}${sep}${quoted[1]}${REDACTED}${quoted[3]}` : `${key}${sep}${REDACTED}`;
    },
  },
  {
    // Signed URLs.
    name: "url-signature",
    re: /([?&](?:x-amz-signature|signature|sig)=)([^&\s"']+)/gi,
    replace: (_m, key) => `${key}${REDACTED}`,
  },
  {
    // Tokens in the path: Telegram bots, Slack and Discord webhooks, Uptime Kuma push.
    name: "path-token",
    re: /(\/bot(?=\d{6,}:)|hooks\.slack\.com\/(?:services|workflows|triggers)\/|discord(?:app)?\.com\/api\/webhooks\/|\/api\/push\/)([^\s"'?]{8,})/gi,
    replace: (_m, path) => `${path}${REDACTED}`,
  },
  {
    // Well-known token shapes, wherever they stand.
    name: "token-shape",
    re: /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abeprs]-[\w-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}(?!\w)|sk-[\w-]{20,}|[sr]k_live_\w{16,}|AIza[\w-]{30,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g,
    replace: (m) => (m.startsWith("sk-") && !/\d/.test(m) ? m : REDACTED),
  },
];

export type Redacted = { text: string; count: number };

const HEADER = /\b(?:(?:proxy-)?authorization|(?:set-)?cookie)(\\*["']?\s*(?:=>|[:=])\s*|\\*["']\s*,\s*(?=\\*["']))(\[\s*)?(\\*["'])?/gi;

/** First `quote` at or after `from`; a plain quote does not match an escaped one. -1 = none. */
function closingQuote(line: string, quote: string, from: number): number {
  let at = line.indexOf(quote, from);
  while (at > 0 && quote.length === 1 && line[at - 1] === "\\") at = line.indexOf(quote, at + 1);
  return at;
}

/**
 * Authorization and Cookie headers: the whole value, whatever the scheme. It
 * ends at the quote around the value (JSON) or around the header (curl -H
 * '…'), at the end of a [list], else at the end of the line. A quote *inside*
 * the value does not end it (Digest username="x", response="…").
 */
function redactHeaders(line: string): Redacted {
  let text = "";
  let done = 0;
  let count = 0;
  HEADER.lastIndex = 0;
  for (let m = HEADER.exec(line); m; m = HEADER.exec(line)) {
    const [, sep, list, open] = m;
    const start = HEADER.lastIndex;
    const before = line[m.index - 1];
    let end = -1;
    if (list && open) {
      const close = line.slice(start).search(/["']\s*\]/);
      end = close < 0 ? -1 : start + close;
    } else if (open) end = closingQuote(line, open, start);
    else if (/^\\*["']/.test(sep)) end = start + line.slice(start).search(/[\s,}\]]|$/);
    else if (before === '"' || before === "'") end = closingQuote(line, before, start);
    if (end < 0) end = line.length;
    HEADER.lastIndex = Math.max(end, start);
    if (end === start) continue;
    text += line.slice(done, start) + REDACTED;
    done = end;
    count++;
    if (end === line.length) break;
  }
  return { text: text + line.slice(done), count };
}

/** Redact one line. `count` = how many spans were replaced. */
export function redactLine(line: string): Redacted {
  let { text, count } = redactHeaders(line);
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

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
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
