#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: Fail if client code uses raw colors instead of theme tokens.
#              Light/dark only works when colors come from --pi-* tokens
#              (see client/src/index.css). Allowed: components/ui (shadcn),
#              explicit `dark:` pairs, solid -500+ hues, lines marked theme-ok.
#              Also fails if a widget body under components/widgets/ draws
#              its own card chrome (WidgetFrame owns border radius, shadow, width),
#              or uses the --pi-accent fill as a text colour (use text-pi-accent-text).
# Modified:    2026-12-14
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/client/src"

if [ -t 1 ]; then RED=$'\033[31m'; GRN=$'\033[32m'; RST=$'\033[0m'; else RED=""; GRN=""; RST=""; fi

# 1) neutrals + hex literals   2) pale hues (300/400) not prefixed by dark:
PAT_NEUTRAL='\b(text|bg|border|divide|ring|from|to)-(white|black)\b|\b(text|bg|border|divide|ring|from|to)-(gray|slate|zinc|neutral|stone)-[0-9]{2,3}\b|\[#[0-9a-fA-F]{3,8}\]|["'"'"']#[0-9a-fA-F]{3,8}["'"'"']'
PAT_PALE='(^|[^:a-z-])(text|border|divide)-(red|green|yellow|blue|purple|orange|cyan|violet|amber|emerald|sky|teal|indigo|pink|rose|lime)-(300|400)\b'

hits="$( { grep -rnE "$PAT_NEUTRAL" "$SRC" --include='*.tsx' --include='*.ts' --exclude-dir=ui || true
           grep -rnE "$PAT_PALE"    "$SRC" --include='*.tsx' --include='*.ts' --exclude-dir=ui || true; } \
         | grep -v 'theme-ok' | sort -u || true )"

# 3) card chrome inside widget bodies
PAT_CHROME='\brounded-(lg|xl|2xl|3xl)\b|\bshadow(-[a-z0-9]+)?\b|\bmax-w-'
chrome="$( { grep -rnE "$PAT_CHROME" "$SRC/components/widgets" --include='*.tsx' --include='*.ts' || true; } \
           | grep -v 'theme-ok' | sort -u || true )"

# 4) --pi-accent is a fill behind white text; as text it fails AA on dark cards
PAT_ACCENT='\btext-pi-accent\b(-(text|hover)\b)?'
accent="$( { grep -rnoE "$PAT_ACCENT" "$SRC" --include='*.tsx' --include='*.ts' --exclude-dir=ui || true; } \
           | grep -vE 'text-pi-accent-(text|hover)$' | sort -u || true )"

status=0

# 5) Tailwind 4 is CSS-first: the Vite plugin, class dark variant, legacy
#    plugins and all semantic color tokens must be declared in index.css.
CSS="$SRC/index.css"
required_css=(
  '@import "tailwindcss";'
  '@custom-variant dark'
  '@plugin "tailwindcss-animate";'
  '@plugin "@tailwindcss/typography";'
  '--font-sans:'
  '--shadow-sm:'
  '--color-background:'
  '--color-pi-card:'
  '--color-pi-text:'
  '--color-pi-accent:'
  '--color-pi-accent-text:'
  '--color-pi-success:'
  '--color-pi-warning:'
  '--color-pi-error:'
  '--color-pi-chart-1:'
  '--color-pi-chart-2:'
  '--color-pi-chart-3:'
  '--color-pi-chart-4:'
  '--color-pi-terminal-bg:'
  '--radius-lg:'
)
for marker in "${required_css[@]}"; do
  if ! grep -Fq -- "$marker" "$CSS"; then
    printf '%s\n' "${RED}Tailwind 4 declaration missing from client/src/index.css: $marker${RST}"
    status=1
  fi
done
if grep -nE '^@tailwind[[:space:]]' "$CSS"; then
  printf '%s\n' "${RED}Legacy @tailwind directives found; use @import \"tailwindcss\".${RST}"
  status=1
fi
if [ -e "$ROOT/tailwind.config.ts" ] || [ -e "$ROOT/tailwind.config.js" ] || [ -e "$ROOT/postcss.config.js" ]; then
  printf '%s\n' "${RED}Legacy Tailwind/PostCSS config remains; Tailwind 4 uses @theme and @tailwindcss/vite.${RST}"
  status=1
fi

if [ -n "$hits" ]; then
  printf '%s\n' "${RED}Raw colors found — use --pi-* tokens (bg-pi-card, text-pi-text, text-pi-success, …):${RST}"
  printf '%s\n' "${hits//$ROOT\//}"
  status=1
fi
if [ -n "$chrome" ]; then
  printf '%s\n' "${RED}Widget bodies must not draw card chrome (rounded-lg+, shadow, max-w-*) — WidgetFrame does:${RST}"
  printf '%s\n' "${chrome//$ROOT\//}"
  status=1
fi
if [ -n "$accent" ]; then
  printf '%s\n' "${RED}text-pi-accent is a fill colour (2.8:1 on dark cards) — use text-pi-accent-text for text and icons:${RST}"
  printf '%s\n' "${accent//$ROOT\//}"
  status=1
fi
[ "$status" -eq 0 ] || exit 1
printf '%s\n' "${GRN}check-theme-tokens: OK${RST}"
