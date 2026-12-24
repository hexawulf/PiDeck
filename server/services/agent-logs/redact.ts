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
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[^\n]*/g,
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

/** Longest line that is shown; the rest is cut off, after redaction. */
const MAX_LINE_CHARS = 8 * 1024;
/** Characters looked at past the cut: a secret that ends just after it is still recognised. */
const CUT_MARGIN = 4 * 1024;
/** Longest raw line (with colour codes) a reader has to keep. One character more says that it was longer. */
export const RAW_LINE_CHARS = 64 * 1024;
const LINE_CUT = " …[line cut]";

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
const stripAnsi = (line: string): string => line.replace(ANSI, "");

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
/** Does a key that began before end here? */
const closesKey = (line: string): boolean => {
  const end = line.search(PEM_END);
  return end >= 0 && !PEM_BEGIN.test(line.slice(0, end));
};
/** Does a key begin here that doesn't end here too? */
const opensKey = (line: string): boolean => {
  const after = line.split(PEM_BEGIN);
  return after.length > 1 && !PEM_END.test(after[after.length - 1]);
};
/** Longest key we look for: a 16384-bit RSA key has about 200 lines. */
export const MAX_PEM_LINES = 400;
/** Key material inside a BEGIN…END block (a line may carry a timestamp, unit or quotes around it). */
const PEM_RUN = /[A-Za-z0-9+/=]{16,}/g;
const PEM_LAST_WORD = /[A-Za-z0-9+/=]+(?=["',\\\s]*$)/;
/** A full body line (64 or 70 characters), recognisable when one end of the block is missing. */
const PEM_FULL_LINE = /[A-Za-z0-9+/=]{60,}/;
const BASE64_ONLY = /^[A-Za-z0-9+/=]+$/;

type Pending = { text: string; body: boolean; cut: boolean };
/** Where a reader stopped: the first `seen` lines it reads again were already looked at, and is the last of them key material? */
export type RedactorState = { seen: number; lastIsBody: boolean };

/** Is this a line that comes back shorter than it is? */
export const isCut = (r: Redacted): boolean => r.text.endsWith(LINE_CUT);

// What only a cut line has: a value whose closing quote, or a token whose end, is behind the cut.
const VALUE_START = /(?:password|passwd|passphrase|[_-]pass|pwd|token|secret|api[_-]?key|private[_-]?key|access[_-]?key|encryption[_-]?key|client-key-data|session[_-]?id)\\*["']?\s*(?:=>|[=:])\s*(\\*)(["'])/gi;
const OPEN_JWT = /(?<![\w-])eyJ[\w-]{8,}(?:\.[\w-]*)?$/;

/** Where the last quote stands that can end a value opened by `escapes` backslashes and this quote. */
function lastClosing(text: string, quote: string, escapes: number): number {
  for (let i = text.lastIndexOf(quote); i > 0; i = text.lastIndexOf(quote, i - 1)) {
    let from = i;
    while (from > 0 && text[from - 1] === "\\") from--;
    if (i - from <= escapes || (escapes === 0 && (i - from) % 2 === 0)) return i;
    if (from === 0) break;
  }
  return 0;
}
/** Looks once for each kind of quote, not once for each key: a long line can be made of keys. */
function redactOpen({ text, count }: Redacted): Redacted {
  const last = new Map<string, number>();
  let out = text;
  for (const m of text.matchAll(VALUE_START)) {
    const [, slashes, quote] = m;
    const kind = `${slashes.length}${quote}`;
    if (!last.has(kind)) last.set(kind, lastClosing(text, quote, slashes.length));
    const opened = m.index + m[0].length;
    if (last.get(kind)! >= opened) continue;
    out = `${text.slice(0, opened)}${REDACTED}`;
    break;
  }
  out = out.replace(OPEN_JWT, REDACTED);
  return { text: out, count: count + (out === text ? 0 : 1) };
}

const pending = (raw: string, body: boolean): Pending => {
  const text = stripAnsi(raw.slice(0, RAW_LINE_CHARS));
  const cut = raw.length > RAW_LINE_CHARS || text.length > MAX_LINE_CHARS + CUT_MARGIN;
  return { text: cut ? text.slice(0, MAX_LINE_CHARS + CUT_MARGIN) : text, body, cut };
};

const redactBody = (line: string): Redacted => {
  const hidden = line.replace(PEM_RUN, REDACTED);
  const text = hidden === line ? line.replace(PEM_LAST_WORD, REDACTED) : hidden;
  const rest = redactLine(text);
  return { text: rest.text, count: rest.count + (text === line ? 0 : 1) };
};

/** Key text right in front of END, without a line break between them. */
const KEY_CHAR = /[A-Za-z0-9+/=\r]/;
function redactBeforeEnd(line: string): string {
  if (!closesKey(line)) return line;
  const end = line.search(PEM_END);
  let from = end;
  while (from > 0 && KEY_CHAR.test(line[from - 1])) from--;
  return from === end ? line : `${line.slice(0, from)}${REDACTED}${line.slice(end)}`;
}

const redactPending = ({ text, body, cut }: Pending): Redacted => {
  const line = redactBeforeEnd(text);
  const whole = body ? redactBody(line) : redactLine(line);
  if (line !== text) whole.count++;
  const r = cut ? redactOpen(whole) : whole;
  // The end of a cut line may hold half a secret that no rule can recognise.
  const end = Math.min(MAX_LINE_CHARS, cut ? Math.max(r.text.length - CUT_MARGIN, 0) : Infinity);
  return r.text.length > end ? { text: `${r.text.slice(0, end)}${LINE_CUT}`, count: r.count } : r;
};

/**
 * Redact a log that arrives in pieces: the result does not depend on where the
 * pieces are cut. push() returns the lines no later line can change; the others
 * wait, normally only the last one, at most about 2 × MAX_PEM_LINES around a key.
 */
export function createLineRedactor(from: RedactorState = { seen: 0, lastIsBody: false }) {
  const buf: Pending[] = [];
  let next = from.seen; // the next line to look at; those before it are waiting for a possible END
  let scanned = 0; // how far the lines after an open BEGIN were searched

  /** Which lines are the body of a private key? Also when the log starts or stops inside one. */
  function settle(atEnd: boolean, hideOpen = false): void {
    while (next < buf.length) {
      const line = buf[next].text;
      if (next > 0 && closesKey(line)) {
        // Perhaps without its BEGIN: the (shorter) last line, and the full lines before it.
        buf[next - 1].body = true;
        // A line already in the body ends the walk, so many END markers in a row stay linear.
        for (let k = next - 2; k >= 0 && next - k <= MAX_PEM_LINES && !buf[k].body && PEM_FULL_LINE.test(buf[k].text); k--) buf[k].body = true;
      }
      if (opensKey(line)) {
        const limit = next + 1 + MAX_PEM_LINES;
        let end = Math.max(next + 1, scanned);
        while (end < limit && end < buf.length && !PEM_END.test(buf[end].text) && !PEM_BEGIN.test(buf[end].text)) end++;
        if (end === buf.length && end < limit) {
          if (!atEnd) {
            scanned = end;
            return; // the END may still come
          }
          if (hideOpen) {
            for (let k = next + 1; k < end; k++) buf[k].body = true;
            next = end;
            continue;
          }
        }
        scanned = 0;
        if (end < limit && end < buf.length && PEM_END.test(buf[end].text)) {
          for (let k = next + 1; k < end; k++) buf[k].body = true;
          next = opensKey(buf[end].text) ? end : end + 1; // the next key can begin on the same line
          continue;
        }
        // No END: take the full lines that follow, and a cut-off one after them.
        let k = next + 1;
        while (k < end && PEM_FULL_LINE.test(buf[k].text)) buf[k++].body = true;
        if (k < end && BASE64_ONLY.test(buf[k].text.trim())) buf[k].body = true;
      }
      next++;
    }
  }

  /** Lines before this one are final: an END without a BEGIN can't reach them any more. */
  function firstOpen(): number {
    let p = Math.max(next - 1, 0);
    while (p > 0 && next - (p - 1) <= MAX_PEM_LINES && !buf[p - 1].body && PEM_FULL_LINE.test(buf[p - 1].text)) p--;
    return p;
  }

  function take(n: number): Redacted[] {
    next -= n;
    scanned = Math.max(scanned - n, 0);
    return buf.splice(0, n).map(redactPending);
  }

  return {
    /** The next lines, oldest first (colour codes are removed here). */
    push(raw: readonly string[]): Redacted[] {
      for (const line of raw) buf.push(pending(line, from.lastIsBody && buf.length === from.seen - 1 && next === from.seen));
      settle(false);
      return next > buf.length ? [] : take(firstOpen());
    },
    /** The lines still waiting, and how to go on from the first of them (see RedactorState). */
    open(): { lines: number; state: RedactorState } {
      return { lines: buf.length, state: { seen: next, lastIsBody: next > 0 && buf[next - 1]?.body === true } };
    },
    /**
     * No more lines: what is still waiting. hideOpen is for a log that goes on
     * later: after a BEGIN without its END, every line counts as key material.
     */
    end({ hideOpen = false } = {}): Redacted[] {
      settle(true, hideOpen);
      return take(buf.length);
    },
  };
}

/** Redact consecutive log lines, oldest first: colour codes removed, multi-line private keys included. */
export function redactLines(raw: readonly string[]): Redacted[] {
  const redactor = createLineRedactor();
  return [...redactor.push(raw), ...redactor.end()];
}

/** The line of `raw` (all of it in front of what is redacted) that begins a key which didn't end there. */
export function openKeyBefore(raw: readonly string[]): string | undefined {
  for (let i = raw.length - 1; i >= 0 && raw.length - i <= MAX_PEM_LINES; i--) {
    const line = pending(raw[i], false).text;
    if (opensKey(line)) return raw[i];
    if (PEM_END.test(line)) return undefined;
  }
  return undefined;
}
