#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: Guard against committing private LAN/tunnel IPs, personal home
#              paths, or non-allowlisted e-mail addresses to this public repo.
#              With no arguments, scans every tracked file (excluding lockfiles
#              and binary assets). With file paths, scans those files (used by
#              unit tests).
# Created:     2026-12-05
# Modified:    2026-12-23
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -t 1 ]; then RED=$'\033[31m'; GRN=$'\033[32m'; RST=$'\033[0m'; else RED=""; GRN=""; RST=""; fi

# Collect target files
FILES=()
if [ "$#" -gt 0 ]; then
  FILES=("$@")
else
  while IFS= read -r rel; do
    case "$rel" in
      package-lock.json|*.png|*.jpg|*.jpeg|*.gif|*.webp|*.ico|*.woff2|*.webm|*.mp4) continue ;;
      scripts/check-public-leaks.sh|tests/unit/public-leaks.test.ts) continue ;;
    esac
    [ -f "$ROOT/$rel" ] && FILES+=("$ROOT/$rel")
  done < <(git -C "$ROOT" ls-files)
fi

if [ "${#FILES[@]}" -eq 0 ]; then
  printf '%s\n' "${GRN}check-public-leaks: OK (0 files)${RST}"
  exit 0
fi

status=0

# Lines annotated with "leak-ok" are skipped (SSRF test tables). Every match is
# checked on its own: an allowed value does not excuse another one on the line.

# 1) Private addresses: RFC 1918, CGNAT and IPv6 ULA. Docs and tests use RFC 5737
#    (192.0.2.x) or one of the invented tunnel networks in ALLOWED_NETS below.
ALLOWED_NETS='^(10\.(0\.0|8\.0|20\.0|20\.30|30\.0|201\.0|202\.0)\.[0-9]+|100\.64\.0\.0|192\.168\.0\.0|172\.(16\.[04]\.[02]|17\.0\.1)|fd00:.*|fd12:3456.*|fc00:.*)$'
PRIVATE_NETS='(?<![0-9A-Za-z.:])((10\.[0-9]{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.[0-9]{1,3}\.[0-9]{1,3}|f[cd][0-9a-fA-F]{2}:[0-9a-fA-F:]+)'

# scan REGEX ALLOWED — prints file:line: match for every match of REGEX that ALLOWED does not cover
scan() {
  node - "$1" "$2" "${FILES[@]}" <<'NODE'
const fs = require("node:fs");
const [re, allowed, ...files] = process.argv.slice(2);
const pattern = new RegExp(re, "g");
const ok = new RegExp(allowed, "i");
for (const file of files) {
  fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (line.includes("leak-ok")) return;
    for (const [hit] of line.matchAll(pattern)) if (!ok.test(hit)) console.log(`${file}:${i + 1}: ${hit}`);
  });
}
NODE
}

ip_hits="$(scan "$PRIVATE_NETS" "$ALLOWED_NETS")"
if [ -n "$ip_hits" ]; then
  printf '%s\n' "${RED}Private network address found — use RFC 5737 (192.0.2.x) instead:${RST}"
  printf '%s\n' "${ip_hits//$ROOT\//}"
  status=1
fi

# 2) Personal /home/<user> paths, quoted or bare (neutral placeholders are allowed)
home_hits="$(scan '(?<![A-Za-z0-9_$}])/home/[a-z0-9_-]+' '^/home/(pi|user|demo|runner|ubuntu|you|pideck|op|logs|backups)$')"
if [ -n "$home_hits" ]; then
  printf '%s\n' "${RED}Personal /home/<user>/ path found — use /home/pi/ or ~/ instead:${RST}"
  printf '%s\n' "${home_hits//$ROOT\//}"
  status=1
fi

# 3) Forbidden deployment hostnames, stored only as salted SHA-256 fingerprints.
#    The guard reports the fingerprint and location, never the matched token.
hostname_hits="$(node - "$ROOT" "${FILES[@]}" <<'NODE'
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const salt = "pideck-public-hostname-guard-v1";
const forbidden = new Set([
  "1ef5c9bab90d888aec00b8385212e5655a00512188f27a861602c89746a8d737",
  "0e039269d05412f7b04de7702c1162f7121fef601cc8f937f712a1e82030a382",
  "c988018716ad57d9628b373b5e9cdab2308d74124afe3e058b4cbaffa1631032",
  "f49d14e9b35b860b34c69f987286ce82f51e43ecf613eb73ac70c56e6aacc71f",
  "622b21e0d87956bda0a472534764fa788231b16d69c1e0c2974127bd700bd635",
  "f5005dc1e5905f7e3733fa430b076e5eaacdaccc0e5d2a02a9c5f2f1adb2465f",
  "78490b0ff5b2db4872b7463c8b9edad9d4bdab9200be7afbf690d3e0a3cbe3a2",
  "3585f75f8d1e044295161e9aac06a1d3e4171cb04fad48104657c0459ef4c517",
  "3848c4e23313e931d762dbf57afba175b950e9cb6cd6857c4970075f746a9ecd",
  "c9e9b6ce128233d7258d63f0423805cbd683eb7294e539b78ca9163abce86489",
  "eb7baf0e77ad12f55be872daa5f2f671bb5950e20bf4adba48f1d3b00324ac9c",
  "244df23b2c9300e371de714f89df87240a4921c9db869e58991f8bddce76c7d4",
  "358365a99e1171a8f5be6e0bd51ba63965312a9b252b08fcd1f49d8f095f7ac9",
  "a84cd6cdd088d653b4d80cc8520220b393ff592d853c08be9b801003297a0ca3",
  "e33121a2f9bb263a0f78338c62b72742f813d98b5cf39f0b33cbef764b790de7",
  "9cae26370936ee231ae42a85a206668d24bb47ca9baf304ea696579b9574cabb",
  "c89b351c94e9d396c5ac04c05d85f1b8152911ec470ddd472237fdb32473b363",
]);
for (const file of process.argv.slice(3)) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    if (line.includes("leak-ok")) return;
    for (const match of line.matchAll(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g)) {
      const token = match[0].toLowerCase();
      const fingerprint = crypto.createHash("sha256").update(`${salt}:${token}`).digest("hex");
      if (forbidden.has(fingerprint)) {
        console.log(`${path.relative(root, file)}:${index + 1}: salted SHA-256 ${fingerprint}`);
      }
    }
  });
}
NODE
)"
if [ -n "$hostname_hits" ]; then
  printf '%s\n' "${RED}Forbidden hostname found (salted SHA-256 fingerprint shown; token suppressed):${RST}"
  printf '%s\n' "$hostname_hits"
  status=1
fi

# 4) Non-allowlisted e-mail addresses (ignore systemd unit@instance.service & package/digest refs)
email_hits="$(scan '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' \
  '^(git@github\.com|dev@0xwulf\.dev|noreply@anthropic\.com|.*@([A-Za-z0-9.-]+\.)?(example\.(com|org|net)|domain\.com|users\.noreply\.github\.com|test\.local)|.*@[A-Za-z0-9.-]+\.(service|socket|timer|target|mount|slice))$')"
if [ -n "$email_hits" ]; then
  printf '%s\n' "${RED}Non-allowlisted e-mail address found — use dev@0xwulf.dev or *@example.com:${RST}"
  printf '%s\n' "${email_hits//$ROOT\//}"
  status=1
fi

[ "$status" -eq 0 ] || exit 1
printf '%s\n' "${GRN}check-public-leaks: OK (${#FILES[@]} files)${RST}"
