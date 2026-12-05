#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: Guard against committing private LAN/tunnel IPs, personal home
#              paths, or non-allowlisted e-mail addresses to this public repo.
#              With no arguments, scans every tracked file (excluding lockfiles
#              and binary assets). With file paths, scans those files (used by
#              unit tests).
# Created:     2026-12-05
# Modified:    2026-12-05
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

# 1) Private RFC1918 LAN range 192.168.x.x (use RFC 5737 192.0.2.x in docs/tests)
#    Note: egress-guard SSRF test tables may explicitly annotate lines with "leak-ok".
ip_hits="$(grep -rnE '\b192\.168\.[0-9]{1,3}\.[0-9]{1,3}\b' "${FILES[@]}" 2>/dev/null | grep -v 'leak-ok' || true)"
if [ -n "$ip_hits" ]; then
  printf '%s\n' "${RED}Private LAN IPv4 (192.168.*) found — use RFC 5737 (192.0.2.x) instead:${RST}"
  printf '%s\n' "${ip_hits//$ROOT\//}"
  status=1
fi

# 2) Personal /home/<user>/ paths (allow neutral placeholders: pi, user, demo, runner, ubuntu, you, pideck, op)
home_hits="$(grep -rnE '(^|[^A-Za-z0-9_$"'\''])/home/[a-z0-9_-]+/' "${FILES[@]}" 2>/dev/null \
  | grep -vE '/home/(pi|user|demo|runner|ubuntu|you|pideck|op)/' \
  | grep -v 'leak-ok' || true)"
if [ -n "$home_hits" ]; then
  printf '%s\n' "${RED}Personal /home/<user>/ path found — use /home/pi/ or ~/ instead:${RST}"
  printf '%s\n' "${home_hits//$ROOT\//}"
  status=1
fi

# 3) Non-allowlisted e-mail addresses (ignore systemd unit@instance.service & package/digest refs)
email_hits="$(grep -rnE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' "${FILES[@]}" 2>/dev/null \
  | grep -vE '@[A-Za-z0-9.-]+\.(service|socket|timer|target|mount|slice)\b' \
  | grep -vE 'dev@0xwulf\.dev' \
  | grep -vE '@(example\.(com|org|net)|domain\.com|users\.noreply\.github\.com|test\.local)\b' \
  | grep -vE 'noreply@anthropic\.com' \
  | grep -v 'leak-ok' || true)"
if [ -n "$email_hits" ]; then
  printf '%s\n' "${RED}Non-allowlisted e-mail address found — use dev@0xwulf.dev or *@example.com:${RST}"
  printf '%s\n' "${email_hits//$ROOT\//}"
  status=1
fi

[ "$status" -eq 0 ] || exit 1
printf '%s\n' "${GRN}check-public-leaks: OK (${#FILES[@]} files)${RST}"
