#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: Installer tests without root. Each case gets a throwaway
#              checkout (a git clone of the real scripts/templates), a fake
#              $HOME, a fake /etc (PIDECK_ETC_DIR) and PATH stubs for sudo,
#              apt-get, psql, pg_lsclusters, pm2, systemctl, systemd-analyze,
#              visudo, npm, npx, curl, hostname, uname, ufw and id. The database is
#              faked by tests/install/fake-helper.mjs; an agent's
#              /api/agent/info by the curl stub (token checked against the
#              agent's PIDECK_AGENT_TOKEN_SHA256 or $W/state/agent-hash).
# Modified:    2027-01-01
# Usage:       tests/install/run.sh            (or: npm run test:install)
set -uo pipefail   # no -e: a failed check is counted, not fatal

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0; FAIL=0; FAILED=()
ok()   { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad()  { FAIL=$((FAIL + 1)); FAILED+=("$CASE: $1"); printf '  FAIL %s\n' "$1"; }
check() { local what="$1"; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }

REAL_VISUDO="$(command -v visudo || { [ -x /usr/sbin/visudo ] && echo /usr/sbin/visudo; } || true)"

# ── release keys ───────────────────────────────────────────────────────
# A throwaway key takes the place of the release key in every sandbox; a second
# one, with the same name, plays the attacker.
KEYS="$(mktemp -d /tmp/pideck-keys.XXXXXX)"; chmod 700 "$KEYS"
trap 'GNUPGHOME="$KEYS" gpgconf --kill gpg-agent 2>/dev/null; rm -rf "$KEYS"' EXIT
kgpg() { GNUPGHOME="$KEYS" gpg --batch --quiet --pinentry-mode loopback --passphrase '' "$@" 2>/dev/null; }
kgpg --quick-gen-key 'Release <release@example.com>' ed25519 sign never
GOOD_KEY="$(kgpg --with-colons --list-keys release@example.com | awk -F: '$1 == "fpr" {print $10; exit}')"
kgpg --quick-gen-key 'Release <evil@example.com>' ed25519 sign never
EVIL_KEY="$(kgpg --with-colons --list-keys evil@example.com | awk -F: '$1 == "fpr" {print $10; exit}')"
kgpg --armor --export "$GOOD_KEY" > "$KEYS/release-key.asc"
if [ -z "$GOOD_KEY" ] || [ -z "$EVIL_KEY" ] || [ "$GOOD_KEY" = "$EVIL_KEY" ]; then echo "could not make the test keys (gpg)" >&2; exit 1; fi
tgit() { GNUPGHOME="$KEYS" git -C "$W/src" -c user.name=t -c user.email=t@t "$@"; }
commit() { tgit commit -qam "$1"; }
sign_tag() { tgit tag -f -u "${2:-$GOOD_KEY}" -m "$1" "$1" "${3:-HEAD}" >/dev/null; }   # sign_tag TAG [KEY] [COMMIT]
# release MSG: commit the changes in src and tag them as the next release
release() { commit "$1"; sign_tag "v1.0.$(tgit tag -l 'v1.0.*' | wc -l)"; }

# ── sandbox ────────────────────────────────────────────────────────────
new_sandbox() {
  CASE="$1"
  printf '\n%s\n' "$CASE"
  W="$(mktemp -d "${TMPDIR:-/tmp}/pideck-install-test.XXXXXX")"
  mkdir -p "$W/bin" "$W/home" "$W/etc/sudoers.d" "$W/etc/systemd/system" "$W/state" "$W/tmp" "$W/src"
  touch "$W/state/pm2"
  # A minimal checkout with the real installer pieces, as a git clone so --update works.
  (
    cd "$W/src" || exit 1
    mkdir -p scripts deploy
    cp "$ROOT/scripts/install.sh" "$ROOT/scripts/uninstall.sh" scripts/
    cp -r "$ROOT/scripts/install" scripts/
    cp "$KEYS/release-key.asc" scripts/install/release-key.asc
    cp "$ROOT/tests/install/fake-helper.mjs" scripts/install-helper.mjs
    cp "$ROOT/tests/install/fake-migrate.mjs" scripts/migrate.mjs
    cp -r "$ROOT/deploy/." deploy/
    cp "$ROOT/.env.example" "$ROOT/ecosystem.config.cjs" "$ROOT/package.json" .
    printf '.env\nnode_modules/\ndist/\n' > .gitignore
    git init -q -b main . && git add -A && git -c user.name=t -c user.email=t@t commit -qm init
  )
  sign_tag v1.0.0
  git clone -q "$W/src" "$W/app"
  APP="$W/app"
  write_stubs
}
cleanup() { [ -n "${W:-}" ] && rm -rf "$W"; }

stub() { local name="$1"; cat > "$W/bin/$name"; chmod +x "$W/bin/$name"; }
write_stubs() {
  local S="$W/state"
  stub id <<EOF
#!/usr/bin/env bash
case "\${1:-}" in -u) echo "\${FAKE_UID:-1000}" ;; -un) echo tester ;; *) exec /usr/bin/id "\$@" ;; esac
EOF
  # sudo: record, drop options, run the command as-is (we are "root" in the fake /etc).
  stub sudo <<EOF
#!/usr/bin/env bash
echo "sudo \$*" >> "$S/calls"
while [ \$# -gt 0 ]; do case "\$1" in -n|-H) shift ;; -u) shift 2 ;; --) shift; break ;; *) break ;; esac; done
exec "\$@"
EOF
  stub apt-get <<EOF
#!/usr/bin/env bash
echo "apt-get \$*" >> "$S/calls"
EOF
  # psql: record the SQL; answer the installer's "created_*" marker SELECTs
  # unless the test says the role/db already exist ($S/pg_exists).
  stub psql <<EOF
#!/usr/bin/env bash
echo "psql \$*" >> "$S/calls"
sql="\$(cat)"; printf '%s\n' "\$sql" >> "$S/psql.sql"
if [ ! -e "$S/pg_exists" ] && grep -q "'created_role'" <<<"\$sql"; then echo created_role; echo created_db; fi
EOF
  stub pg_lsclusters <<'EOF'
#!/usr/bin/env bash
echo "16  main    5432 online postgres /var/lib/postgresql/16/main /var/log/postgresql/postgresql-16-main.log"
EOF
  stub pm2 <<EOF
#!/usr/bin/env bash
[ "\${1:-}" = describe ] || echo "pm2 \$*" >> "$S/calls"   # describe is read-only
case "\${1:-}" in
  # Like real pm2: any command without a running daemon starts one.
  describe) [ -f "\$HOME/.pm2/pm2.pid" ] || echo "pm2 describe SPAWNED-DAEMON" >> "$S/calls"; grep -qx pideck "$S/pm2" ;;
  start) mkdir -p "\$HOME/.pm2"; echo 1 > "\$HOME/.pm2/pm2.pid"; grep -qx pideck "$S/pm2" || echo pideck >> "$S/pm2" ;;
  delete) sed -i '/^pideck\$/d' "$S/pm2" ;;
  restart|save|startup) : ;;
esac
EOF
  stub systemctl <<EOF
#!/usr/bin/env bash
echo "systemctl \$*" >> "$S/calls"
case "\$*" in
  "is-active --quiet "*) [ -f "$S/unit-active-\$3" ] ;;
  "enable --now "*) touch "$S/unit-active-\$3" ;;
  "disable --now "*) rm -f "$S/unit-active-\$3" ;;
esac
EOF
  stub systemd-analyze <<EOF
#!/usr/bin/env bash
echo "systemd-analyze \$*" >> "$S/calls"
! grep -q '@[A-Z_]*@' "\${@: -1}"
EOF
  # visudo: the real one when available (it checks a file without root), else a syntax sniff.
  stub visudo <<EOF
#!/usr/bin/env bash
echo "visudo \$*" >> "$S/calls"
if [ -n "$REAL_VISUDO" ]; then exec "$REAL_VISUDO" "\$@"; fi
f="\${@: -1}"; ! grep -vE '^(#|$)' "\$f" | grep -vqE '^[a-z_][a-z0-9_-]* ALL=\(root\) NOPASSWD: /[^ ]+( .*)?$'
EOF
  stub npm <<EOF
#!/usr/bin/env bash
echo "npm \$*" >> "$S/calls"
case "\$1" in
  ci) mkdir -p node_modules/bcrypt; [ -e "$S/no-bcrypt" ] || echo > node_modules/bcrypt/index.js ;;
  rebuild) echo > node_modules/bcrypt/index.js ;;
  run) [ "\$2" = build ] && mkdir -p dist/public/assets && echo "build \$(date +%s%N)" > dist/index.js && echo fake > dist/public/assets/fake-1.js && echo gz > dist/public/assets/fake-1.js.gz && echo br > dist/public/assets/fake-1.js.br ;;
esac
EOF
  stub npx <<EOF
#!/usr/bin/env bash
echo "npx \$*" >> "$S/calls"
[ "\$1" = drizzle-kit ] && touch "$S/tables" && echo default > "$S/admin"
EOF
  # curl: /healthz 204; login checks the password against the fake DB;
  # /api/agent/info checks the bearer token (from -H @file) against the
  # agent's hash. \$S/agent-down makes the agent unreachable (000).
  stub curl <<EOF
#!/usr/bin/env bash
hdr="" body="" url="" out="" hfile=""
while [ \$# -gt 0 ]; do
  case "\$1" in
    -D) hdr="\$2"; shift ;;
    --data-binary) body="\${2#@}"; shift ;;
    -o) out="\$2"; shift ;;
    -H) case "\$2" in @*) hfile="\${2#@}" ;; esac; shift ;;
    -w|-X|--max-time) shift ;;
    http*) url="\$1" ;;
  esac
  shift
done
case "\$url" in
  */api/agent/info)
    [ -e "$S/agent-down" ] && { printf 000; exit 7; }
    want="\$(cat "$S/agent-hash" 2>/dev/null || sed -n 's/^PIDECK_AGENT_TOKEN_SHA256=//p' "$W/app/.env" 2>/dev/null)"
    got=""
    [ -n "\$hfile" ] && got="\$(sed -n 's/^Authorization: Bearer //p' "\$hfile" | tr -d '\n' | sha256sum | cut -d' ' -f1)"
    if [ -n "\$got" ] && [ "\$got" = "\$want" ]; then
      printf '{"version":"2.4.0","hostname":"agent-box","capabilities":{"read":true}}' > "\${out:-/dev/stdout}"; printf 200
    else printf '{"message":"Unauthorized"}' > "\${out:-/dev/stdout}"; printf 401; fi ;;
  */healthz) printf 204 ;;
  */api/auth/login)
    if [ "\$(node -e 'const c=require("crypto");const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).password;process.stdout.write(c.createHash("sha256").update(p).digest("hex"))' "\$body")" = "\$(cat "$S/admin")" ]; then
      printf 'HTTP/1.1 200 OK\r\nSet-Cookie: pideck.sid=s%%3Atest; Path=/; HttpOnly\r\n' > "\$hdr"; printf 200
    else printf 401; fi ;;
  */api/auth/me) printf '{"authenticated":true}' ;;
esac
EOF
  stub pg_dump <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
  stub smartctl <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
  stub ufw <<EOF
#!/usr/bin/env bash
echo "ufw \$*" >> "$S/calls"
EOF
  # hostname -I: the LAN address plus whatever $S/addrs holds (a tunnel address that is up).
  stub hostname <<EOF
#!/usr/bin/env bash
[ "\${1:-}" = -I ] && [ -n "\${FAKE_NO_HOSTNAME_I:-}" ] && { echo "hostname: invalid option -- 'I'" >&2; exit 64; }
case "\${1:-}" in -I) echo "\${FAKE_LAN_IP:-10.20.30.10} fd00::10 \$(cat "$S/addrs" 2>/dev/null)" ;; -s) echo "Agent-Box" ;; *) echo agent-box ;; esac
EOF
  stub ip <<EOF
#!/usr/bin/env bash
[ "\$*" = "-o addr show scope global" ] || exit 1
echo "2: eth0    inet 10.20.30.11/24 brd 10.20.30.255 scope global eth0"
echo "2: eth0    inet6 fd00::11/64 scope global"
EOF
  # uname -m: the real machine unless $S/arch says otherwise (x86_64 runs on a Pi).
  stub uname <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = -m ] && [ -s "$S/arch" ]; then cat "$S/arch"; else exec /usr/bin/uname "\$@"; fi
EOF
}

# Run the installer/uninstaller in the sandbox (stdin closed = non-interactive).
# setsid: no controlling terminal, exactly like CI — the installer must take
# its non-interactive paths (an interactive /dev/tty prompt would hang here).
inst() { (cd "$APP" && setsid env -i PATH="$W/bin:$PATH" HOME="$W/home" TMPDIR="$W/tmp" TERM=dumb \
  PIDECK_ETC_DIR="$W/etc" PIDECK_TEST_STATE="$W/state" FAKE_UID="${FAKE_UID:-1000}" \
  FAKE_LAN_IP="${FAKE_LAN_IP:-}" FAKE_NO_HOSTNAME_I="${FAKE_NO_HOSTNAME_I:-}" \
  PIDECK_ADD_HOST_TOKEN="${PIDECK_ADD_HOST_TOKEN:-}" PIDECK_CHECK_LOGIN_FILE="${PIDECK_CHECK_LOGIN_FILE:-}" \
  PIDECK_DB_NAME="${PIDECK_DB_NAME:-}" PIDECK_DB_USER="${PIDECK_DB_USER:-}" \
  "$APP/scripts/install.sh" "$@" </dev/null > "$W/out" 2>&1); }
uninst() { (cd "$APP" && setsid env -i PATH="$W/bin:$PATH" HOME="$W/home" TMPDIR="$W/tmp" TERM=dumb \
  PIDECK_ETC_DIR="$W/etc" PIDECK_TEST_STATE="$W/state" FAKE_UID="${FAKE_UID:-1000}" \
  PIDECK_PURGE_CONFIRM="${PIDECK_PURGE_CONFIRM:-}" \
  "$APP/scripts/uninstall.sh" "$@" </dev/null > "$W/out" 2>&1); }

# Checksum of everything the installer could touch (checkout, $HOME, fake /etc, fake DB).
# shellcheck disable=SC2016  # the sh -c body is expanded by sh, per file
tree_sum() { (cd "$W" && find app home etc state -path app/.git -prune -o -print0 | sort -z \
  | xargs -0 -I{} sh -c 'if [ -f "{}" ]; then echo "{} $(stat -c %a "{}") $(sha256sum < "{}")"; else echo "{} $(stat -c %a "{}")"; fi') | sha256sum; }
mode() { stat -c %a "$1"; }
latest_log() { find "$W/home/logs" -name 'pideck-install-*.log' 2>/dev/null | sort | tail -n 1; }
secrets_absent() { # secrets_absent FILE… — none of the secrets appear in any FILE
  local s f
  local list=("$(sed -n 's/^SESSION_SECRET=//p' "$APP/.env")" "$(cat "$W/adminpw")")
  local dbpw; dbpw="$(sed -n "s/.*PASSWORD '\([^']*\)'.*/\1/p" "$W/state/psql.sql" 2>/dev/null | head -n 1)"
  [ -n "$dbpw" ] && list+=("$dbpw")
  for s in "${list[@]}"; do
    [ ${#s} -ge 8 ] || return 1
    for f in "$@"; do grep -qF -- "$s" "$f" && return 1; done
  done
  return 0
}

STD=(--yes --service pm2 --port 5099)

# ── cases ──────────────────────────────────────────────────────────────
new_sandbox "refuses to run as root"
if FAKE_UID=0 inst --dry-run; then bad "exit status"; else ok "exits non-zero"; fi
check "says why" grep -q "not as root" "$W/out"
check "creates nothing (no log dir in \$HOME)" test ! -e "$W/home/logs"
if FAKE_UID=0 uninst --dry-run; then bad "uninstall exit status"; else ok "uninstall refuses root too"; fi
cleanup

new_sandbox "sudoers rules only name root's own tools"
# shellcheck disable=SC2016  # expanded by the inner bash
probe() { PATH="$W/bin:$PATH" ETC=/etc bash -c '. "$1"; shift; "$@"' _ "$ROOT/scripts/install/common.sh" "$@"; }
check "a tool that only exists on the user's PATH is not used" test -z "$(printf '#!/bin/sh\n' > "$W/bin/pideck-tool"; chmod +x "$W/bin/pideck-tool"; probe root_tool pideck-tool)"
check "PATH does not win over the system directories" test "$(probe root_tool env)" = "$(for d in /usr/sbin /usr/bin /sbin /bin; do [ -x "$d/env" ] && { echo "$d/env"; break; }; done)"
if probe root_owned "$W/bin/sudo"; then bad "a user-owned file is refused"; else ok "a user-owned file is refused"; fi
ln -s "$W/bin" "$W/link"
if probe root_owned "$W/link/sudo"; then bad "also through a link"; else ok "also through a link"; fi
cleanup

new_sandbox "--dry-run changes nothing"
before="$(tree_sum)"
inst --dry-run "${STD[@]}" --sudoers --lan-http --nvme-device /dev/nvme0 || bad "dry run exit $?"
check "tree + \$HOME + /etc unchanged" test "$before" = "$(tree_sum)"
check "prints what it would do" grep -q '\[dry-run\] would' "$W/out"
check "no sudo/apt/psql/pm2 calls" test ! -s "$W/state/calls"
check "prompts go to /dev/tty, never to a silenced stderr" bash -c "! grep -nE 'read -r[^|]*-p .*2>/dev/null' '$ROOT/scripts/install.sh' '$ROOT/scripts/install/'*.sh '$ROOT/scripts/uninstall.sh'"
check "dry-run log kept out of \$HOME" test ! -e "$W/home/logs"
uninst --dry-run --purge || bad "uninstall dry run exit $?"
check "uninstall --dry-run --purge changes nothing" test "$before" = "$(tree_sum)"
cleanup

new_sandbox "fresh install, then idempotent re-run"
inst "${STD[@]}" --sudoers --nvme-device /dev/nvme0 || { bad "install exit $?"; tail -n 20 "$W/out"; }
check ".env is 0600" test "$(mode "$APP/.env")" = 600
# The generated password is shown once on the terminal and never stored (CRYPTO-002).
grep 'shown once' "$W/out" | awk '{print $NF}' | tr -d '\n' > "$W/adminpw"
check "generated password is 20 chars" test "$(wc -c < "$W/adminpw")" = 20
check "no admin password file on disk" bash -c "test ! -e '$W/home/.config/pideck/admin-password' && ! grep -rqF \"\$(cat '$W/adminpw')\" '$W/home' '$APP/.env'"
check ".env has the installer keys" grep -qE '^SESSION_SECRET=[0-9a-f]{64}$' "$APP/.env"
check ".env keeps the example as comments only" bash -c "! grep -q CHANGE_ME '$APP/.env' || ! grep -qE '^[A-Z_]+=.*CHANGE_ME' '$APP/.env'"
check "DATABASE_URL points at the created role/db" grep -qE '^DATABASE_URL=postgresql://pideck:[0-9a-f]{48}@localhost:5432/pideck$' "$APP/.env"
check "role + db created through sudo -u postgres psql" grep -q '^sudo -u postgres psql' "$W/state/calls"
check "install-db marker records role+db as created (0600)" bash -c "test \"\$(stat -c %a '$W/home/.config/pideck/install-db')\" = 600 && grep -qx CREATED_ROLE=1 '$W/home/.config/pideck/install-db' && grep -qx CREATED_DB=1 '$W/home/.config/pideck/install-db'"
check "schema via db:migrate (once), never drizzle-kit push" bash -c "test \"\$(grep -cx migrate '$W/state/calls')\" = 1 && ! grep -q '^npx drizzle-kit' '$W/state/calls'"
check "admin no longer on the seeded password" test "$(cat "$W/state/admin")" != default
check "one pm2 app" test "$(grep -cx pideck "$W/state/pm2")" = 1
check "sudoers installed 0440" test "$(mode "$W/etc/sudoers.d/pideck")" = 440
check "sudoers has exactly the four commands" test "$(grep -c NOPASSWD "$W/etc/sudoers.d/pideck")" = 4
check "sudoers smartctl rule uses the device" grep -qE "^tester ALL=\(root\) NOPASSWD: $W/bin/smartctl -a /dev/nvme0$" "$W/etc/sudoers.d/pideck"
check "sudoers validates (visudo -cf)" bash -c "\"$W/bin/visudo\" -cf \"$W/etc/sudoers.d/pideck\" >/dev/null"
check "health check logged in" grep -q 'login round-trip' "$W/out"
check "password shown once on the terminal" test "$(grep -cF "$(cat "$W/adminpw")" "$W/out")" = 1
log="$(latest_log)"
check "run logged to ~/logs/pideck-install-*.log" test -s "$log"
check "no secret in the log" secrets_absent "$log"
grep -vF 'shown once' "$W/out" > "$W/out.rest" || true
check "no secret elsewhere on the terminal" secrets_absent "$W/out.rest"
sums="$(sha256sum "$APP/.env" "$W/etc/sudoers.d/pideck" "$W/state/admin")"
: > "$W/state/calls"
inst "${STD[@]}" --sudoers --nvme-device /dev/nvme0 || bad "re-run exit $?"
check "re-run: .env, sudoers, DB admin unchanged" test "$sums" = "$(sha256sum "$APP/.env" "$W/etc/sudoers.d/pideck" "$W/state/admin")"
check "re-run: password not known → login skipped with a warning" grep -q 'skipping the login round-trip' "$W/out"
check "re-run: no backups made" bash -c "! ls '$APP'/.env.bak.* '$W'/etc/sudoers.d/*.bak.* 2>/dev/null | grep -q ."
check "re-run: still one pm2 app (restarted, not started)" bash -c "test \"\$(grep -cx pideck '$W/state/pm2')\" = 1 && grep -q '^pm2 restart pideck' '$W/state/calls' && ! grep -q '^pm2 start' '$W/state/calls'"
check "re-run: no psql; db:migrate is a no-op (up to date)" bash -c "! grep -qE '^(psql|npx)' '$W/state/calls' && grep -q 'up to date' '$W/out'"
check "re-run: no password printed" bash -c "! grep -q 'shown once' '$W/out'"
check "re-run with --service systemd refuses (single instance)" bash -c "! (cd '$APP' && env -i PATH='$W/bin:$PATH' HOME='$W/home' TMPDIR='$W/tmp' PIDECK_ETC_DIR='$W/etc' PIDECK_TEST_STATE='$W/state' '$APP/scripts/install.sh' --yes --service systemd </dev/null >/dev/null 2>&1)"
# Legacy (<= 2.14.0) plaintext password file: used for this run's login, then deleted.
mkdir -p "$W/home/.config/pideck" && ( umask 077; cp "$W/adminpw" "$W/home/.config/pideck/admin-password" )
inst "${STD[@]}" || bad "re-run with legacy password file exit $?"
check "legacy password file deleted" test ! -e "$W/home/.config/pideck/admin-password"
check "…says so" grep -q 'deleted the stored plaintext admin password file' "$W/out"
check "…and still did the login round-trip with it" grep -q 'login round-trip: /api/auth/me 200' "$W/out"
# UI password change → kept; --reset-password replaces it.
echo "changed-in-ui" > "$W/state/admin"
inst "${STD[@]}" || bad "re-run after UI change exit $?"
check "UI-changed password is kept" test "$(cat "$W/state/admin")" = changed-in-ui
check "…and the health login is skipped, not failed" grep -q 'skipping the login round-trip' "$W/out"
check "…but not silently: it says so and names --check-login" bash -c "grep -q 'NOT verified' '$W/out' && grep -q -- '--check-login' '$W/out'"
# --check-login: ask for the UI password (no terminal here → the 0600 file form).
UIPW="Changed-In-The-UI-42!"
printf '%s' "$UIPW" | sha256sum | cut -d' ' -f1 | tr -d '\n' > "$W/state/admin"
if inst "${STD[@]}" --check-login; then bad "--check-login without a terminal or file accepted"; else ok "--check-login without a terminal stops"; fi
check "…and says why" grep -q 'needs a terminal' "$W/out"
( umask 077; printf '%s' "$UIPW" > "$W/uipw" )
PIDECK_CHECK_LOGIN_FILE="$W/uipw" inst "${STD[@]}" --check-login || { bad "--check-login exit $?"; tail -n 5 "$W/out"; }
check "--check-login with the UI password: login round-trip done" grep -q 'login round-trip: /api/auth/me 200' "$W/out"
check "…password never printed or logged" bash -c "! grep -qF '$UIPW' '$W/out' && ! grep -qF '$UIPW' \"\$(ls '$W'/home/logs/pideck-install-*.log | sort | tail -n 1)\""
check "…and the temporary copy is gone" bash -c "! find '$W/tmp' -name check-login | grep -q ."
( umask 077; printf 'wrong-password-123' > "$W/badpw" )
if PIDECK_CHECK_LOGIN_FILE="$W/badpw" inst "${STD[@]}" --check-login; then bad "a wrong --check-login password passed"; else ok "a wrong --check-login password fails the health check"; fi
check "…with the login status" grep -q 'login returned 401' "$W/out"
chmod 644 "$W/uipw"
if PIDECK_CHECK_LOGIN_FILE="$W/uipw" inst "${STD[@]}" --check-login; then bad "0644 --check-login file accepted"; else ok "refuses a group/world-readable --check-login file"; fi
echo "changed-in-ui" > "$W/state/admin"
inst "${STD[@]}" --reset-password || bad "--reset-password exit $?"
check "--reset-password replaces it and logs in" bash -c "test \"\$(cat '$W/state/admin')\" != changed-in-ui && grep -q 'login round-trip' '$W/out'"
# Uninstall keeps data; --purge removes it.
uninst --yes || bad "uninstall exit $?"
check "uninstall: pm2 app and sudoers gone" bash -c "! grep -qx pideck '$W/state/pm2' && test ! -e '$W/etc/sudoers.d/pideck'"
check "uninstall: .env kept" test -f "$APP/.env"
check "uninstall: pm2 save --force (boot won't resurrect it)" grep -q '^pm2 save --force' "$W/state/calls"
mkdir -p "$W/home/backups/pideck-dist-20260101-000000"
uninst --yes --purge || bad "purge without confirmation exit $?"
check "purge --yes alone does NOT purge (typed confirmation required)" bash -c "test -e '$APP/.env' && ! grep -q 'DROP ' '$W/state/psql.sql'"
check "uninstall --purge-backups without --purge is refused" bash -c "! (cd '$APP' && env -i PATH='$W/bin:$PATH' HOME='$W/home' '$APP/scripts/uninstall.sh' --purge-backups </dev/null >/dev/null 2>&1)"
PIDECK_PURGE_CONFIRM=purge uninst --yes --purge || bad "purge exit $?"
check "purge: .env, password dir gone; created DB and role dropped" bash -c "test ! -e '$APP/.env' -a ! -e '$W/home/.config/pideck' && grep -q 'DROP DATABASE IF EXISTS \"pideck\"' '$W/state/psql.sql' && grep -q 'DROP ROLE IF EXISTS \"pideck\"' '$W/state/psql.sql'"
check "purge keeps ~/backups/pideck-dist-* without --purge-backups" test -d "$W/home/backups/pideck-dist-20260101-000000"
cleanup

new_sandbox "purge never drops a database the installer didn't create"
touch "$W/state/pg_exists"
inst "${STD[@]}" || bad "install exit $?"
check "marker says nothing was created" bash -c "grep -qx CREATED_ROLE=0 '$W/home/.config/pideck/install-db' && grep -qx CREATED_DB=0 '$W/home/.config/pideck/install-db'"
: > "$W/state/psql.sql"
mkdir -p "$W/home/backups/pideck-dist-20260101-000000"
touch "$W/home/backups/pideck-db-20260101-000000.dump"
PIDECK_PURGE_CONFIRM=purge uninst --yes --purge --purge-backups || bad "purge exit $?"
check "--purge-backups deletes the database dumps" test ! -e "$W/home/backups/pideck-db-20260101-000000.dump"
check "pre-existing role/db left alone" bash -c "! grep -q 'DROP ' '$W/state/psql.sql' && grep -q 'already existed before install.sh' '$W/out'"
check "--purge-backups deletes ~/backups/pideck-dist-*" test ! -e "$W/home/backups/pideck-dist-20260101-000000"
cleanup

new_sandbox "existing .env is only appended to"
printf '# my settings\nPORT=7000\nSESSION_SECRET=keep-this-session-secret-value\nDATABASE_URL=postgresql://me:mine@localhost:5432/mydb\nFOO=bar\n' > "$APP/.env"
chmod 644 "$APP/.env"; cp "$APP/.env" "$W/orig.env"; touch "$W/state/no-bcrypt"
inst --yes --service pm2 --lan-http || bad "install exit $?"
check "a readable .env and its backup become 0600" bash -c "test \"\$(stat -c %a '$APP/.env' '$APP'/.env.bak.* | sort -u)\" = 600 && grep -q 'can be read by other users' '$W/out'"
check "npm ci runs no install scripts; bcrypt alone is built when there is no prebuilt" bash -c "grep -q '^npm ci --ignore-scripts' '$W/state/calls' && grep -qx 'npm rebuild bcrypt' '$W/state/calls'"
mkdir -p "$W/home/backups"; touch "$W/home/backups/pideck-db-20260101-000000.dump"
check "original lines are an untouched prefix" cmp -s "$W/orig.env" <(head -n "$(wc -l < "$W/orig.env")" "$APP/.env")
check "missing keys appended" bash -c "grep -q '^PIDECK_INSECURE_HTTP=1$' '$APP/.env' && grep -q '^TRUST_PROXY=false$' '$APP/.env' && grep -q '^CSP_ENFORCE=true$' '$APP/.env'"
check "existing values win (PORT 7000, one SESSION_SECRET)" bash -c "test \"\$(grep -c '^PORT=' '$APP/.env')\" = 1 && grep -q '^PORT=7000$' '$APP/.env' && test \"\$(grep -c '^SESSION_SECRET=' '$APP/.env')\" = 1"
check "no role/db created (DATABASE_URL was set)" bash -c "! grep -q psql '$W/state/calls'"
check "timestamped .bak of the old .env" bash -c "cmp -s '$W/orig.env' $APP/.env.bak.*"
check "one-line diff summary" grep -qE '\.env: \+[0-9]+ / -0 lines \(backup: ' "$W/out"
check "health check used plain HTTP (LAN mode)" grep -q 'login round-trip' "$W/out"
check "no install-db marker (installer created no database)" test ! -e "$W/home/.config/pideck/install-db"
PIDECK_PURGE_CONFIRM=purge uninst --yes --purge || bad "purge exit $?"
check "purge deletes the .env copies, keeps and names the database dump" bash -c "! ls '$APP'/.env.bak.* 2>/dev/null | grep -q . && test -e '$W/home/backups/pideck-db-20260101-000000.dump' && grep -q 'kept .*pideck-db-20260101-000000.dump: a database dump' '$W/out'"
check "purge leaves an operator's own database alone" bash -c "! grep -q 'DROP ' '$W/state/psql.sql' 2>/dev/null && grep -q 'not created by install.sh' '$W/out'"
cleanup

new_sandbox "systemd service"
inst --yes --service systemd --port 5098 || bad "install exit $?"
unit="$W/etc/systemd/system/pideck.service"
check "unit installed 0644" test "$(mode "$unit")" = 644
check "unit rendered (no placeholders)" bash -c "! grep -q '@[A-Z_]*@' '$unit' && grep -q '^User=tester$' '$unit' && grep -q \"^WorkingDirectory=$APP\$\" '$unit'"
check "hub unit omits NoNewPrivileges (preserves --sudoers setuid sudo)" bash -c "! grep -qiE '^[[:space:]]*NoNewPrivileges[[:space:]]*=' '$unit'"
check "verified before install" grep -q '^systemd-analyze verify' "$W/state/calls"
check "enabled and started" grep -q '^systemctl enable --now pideck' "$W/state/calls"
check "systemd install never starts a pm2 daemon" bash -c "! grep -q SPAWNED-DAEMON '$W/state/calls' && test ! -e '$W/home/.pm2'"
: > "$W/state/calls"
inst --yes --port 5098 || bad "re-run exit $?"
check "re-run detects systemd and restarts (no second instance)" bash -c "grep -q '^systemctl restart pideck' '$W/state/calls' && ! grep -q '^pm2 start' '$W/state/calls'"
uninst --yes || bad "uninstall exit $?"
check "uninstall: unit removed, copy kept in ~/backups" bash -c "test ! -e '$unit' && ls '$W'/home/backups/pideck-uninstall-*/pideck.service >/dev/null"
check "re-run + uninstall never start a pm2 daemon either" bash -c "! grep -q SPAWNED-DAEMON '$W/state/calls' && test ! -e '$W/home/.pm2'"
# /etc/sudoers.d is 0750 root on real hosts: existence must be asked via sudo.
chmod 000 "$W/etc/sudoers.d"; : > "$W/state/calls"
uninst --dry-run || bad "uninstall dry run exit $?"
check "unsearchable sudoers.d → existence checked with sudo -n test -e" grep -q '^sudo -n test -e .*/sudoers.d/pideck' "$W/state/calls"
chmod 755 "$W/etc/sudoers.d"
cleanup

new_sandbox "--update"
inst "${STD[@]}" || bad "install exit $?"
( cd "$W/src" && echo "// v2" >> ecosystem.config.cjs ); release v2
: > "$W/state/calls"
inst --update || { bad "update exit $?"; tail -n 20 "$W/out"; }
check "moved to the new release" grep -q '// v2' "$APP/ecosystem.config.cjs"
check "dist backed up to ~/backups/pideck-dist-<ts>" bash -c "ls '$W'/home/backups/pideck-dist-*/dist/index.js >/dev/null"
check "S4: precompressed asset copies (.gz/.br) are backed up with dist/" bash -c "ls '$W'/home/backups/pideck-dist-*/dist/public/assets/fake-1.js.br >/dev/null && ls '$W'/home/backups/pideck-dist-*/dist/public/assets/fake-1.js.gz >/dev/null"
check "npm ci + build + pm2 restart" bash -c "grep -q '^npm ci' '$W/state/calls' && grep -q '^npm run build' '$W/state/calls' && grep -q '^pm2 restart pideck' '$W/state/calls'"
check "prints the rollback command" grep -q 'git reset --keep' "$W/out"
line() { grep -nx "$1" "$W/state/calls" | head -n 1 | cut -d: -f1; }
check "order: npm ci → pg_dump → db:migrate → build → restart" bash -c "a=\$(grep -n '^npm ci' '$W/state/calls' | cut -d: -f1); b=\$(grep -nx 'helper db-dump' '$W/state/calls' | cut -d: -f1); c=\$(grep -nx migrate '$W/state/calls' | cut -d: -f1); d=\$(grep -n '^npm run build' '$W/state/calls' | cut -d: -f1); e=\$(grep -n '^pm2 restart pideck' '$W/state/calls' | cut -d: -f1); [ -n \"\$a\" ] && [ \"\$a\" -lt \"\$b\" ] && [ \"\$b\" -lt \"\$c\" ] && [ \"\$c\" -lt \"\$d\" ] && [ \"\$d\" -lt \"\$e\" ]"
check "database dump in ~/backups (0600) and the restore command printed" bash -c "f=\$(ls '$W'/home/backups/pideck-db-*.dump) && test \"\$(stat -c %a \"\$f\")\" = 600 && grep -q 'install-helper.mjs db-restore' '$W/out'"
check "the build records its commit in dist/.build-commit" bash -c "test \"\$(cat '$APP/dist/.build-commit')\" = \"\$(git -C '$APP' rev-parse HEAD)\""
# Someone pulls by hand before --update: the rollback must target the commit that built dist/.
built="$(git -C "$APP" rev-parse --short HEAD)"
( cd "$W/src" && echo "// v2b" >> ecosystem.config.cjs ); release v2b
git -C "$APP" pull -q --ff-only
pulled="$(git -C "$APP" rev-parse --short HEAD)"
: > "$W/state/calls"
inst --update || { bad "update after a manual pull exit $?"; tail -n 20 "$W/out"; }
check "manual pull first: says the running build is older" grep -q "running build is from $built" "$W/out"
check "…and the rollback goes to the built commit, not the pulled HEAD" bash -c "grep -q 'git reset --keep $built ' '$W/out' && ! grep -q 'git reset --keep $pulled ' '$W/out'"
check "…then dist/.build-commit moves to the new build" bash -c "test \"\$(git -C '$APP' rev-parse --short \"\$(cat '$APP/dist/.build-commit')\")\" = '$pulled'"
echo "not-a-commit" > "$APP/dist/.build-commit"
inst --update || bad "update with a bad .build-commit exit $?"
check "a bad dist/.build-commit falls back to HEAD" grep -q "git reset --keep $pulled " "$W/out"
# The pull brings a new install.sh: the run continues with it (one re-exec), no second backup or pull.
built="$(git -C "$APP" rev-parse --short HEAD)"
( cd "$W/src" && printf '\n# installer v3\n' >> scripts/install.sh ); release "installer v3"
: > "$W/state/calls"
inst --update || { bad "update with a new installer exit $?"; tail -n 20 "$W/out"; }
log="$(find "$W/home/logs" -name 'pideck-install-*.log' -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)"
check "a pulled install.sh takes over the run (re-exec once)" bash -c "grep -q 'the release changed scripts/install.sh' '$W/out' && grep -q 'continuing with the updated installer (rollback target $built)' '$W/out' && [ \"\$(grep -c 'continuing with the updated installer' '$W/out')\" = 1 ]"
check "…the new script is what finished the update" grep -q '# installer v3' "$APP/scripts/install.sh"
check "…one dist backup and one move, then build and restart" bash -c "[ \"\$(grep -c 'back up dist/ to ' '$W/out')\" = 1 ] && [ \"\$(grep -c 'fast-forward to v' '$W/out')\" = 1 ] && grep -q '^npm run build' '$W/state/calls' && grep -q '^pm2 restart pideck' '$W/state/calls'"
check "…rollback still targets the build that was running" grep -q "git reset --keep $built " "$W/out"
check "…one log file, no line written twice" bash -c "[ \"\$(grep -c 'the release changed scripts/install.sh' '$log')\" = 1 ] && [ \"\$(grep -c 'continuing with the updated installer' '$log')\" = 1 ]"
check "…no temp dir left behind" bash -c "! ls -d '$W'/tmp/pideck-install.* >/dev/null 2>&1"
# A pulled change inside scripts/install/*.sh also triggers re-exec once.
( cd "$W/src" && printf '\n# module v4\n' >> scripts/install/update.sh ); release "installer module v4"
: > "$W/state/calls"
inst --update || { bad "update with a changed installer module exit $?"; tail -n 20 "$W/out"; }
check "a pulled scripts/install/*.sh module also re-execs once" bash -c "grep -q 'the release changed scripts/install.sh' '$W/out' && [ \"\$(grep -c 'continuing with the updated installer' '$W/out')\" = 1 ] && grep -q '# module v4' '$APP/scripts/install/update.sh'"
( cd "$W/src" && echo "// v3" >> ecosystem.config.cjs ); release v3
touch "$W/state/migrate-fail"; : > "$W/state/calls"
if inst --update; then bad "a failing migration was accepted"; else ok "a failing migration stops the update"; fi
check "…before the build and without any restart (old build keeps running)" bash -c "grep -qx migrate '$W/state/calls' && ! grep -q '^npm run build' '$W/state/calls' && ! grep -qE '^(pm2 (restart|start)|systemctl)' '$W/state/calls'"
check "…and says how to restore / go back" bash -c "grep -q 'keeps running its current build' '$W/out' && grep -q 'db-restore' '$W/out' && grep -q 'git reset --keep' '$W/out'"
rm -f "$W/state/migrate-fail"; : > "$W/state/calls"
inst --update --no-db-backup || bad "update --no-db-backup exit $?"
check "--no-db-backup: migrates without a dump" bash -c "grep -qx migrate '$W/state/calls' && ! grep -qx 'helper db-dump' '$W/state/calls'"
echo "local edit" >> "$APP/package.json"
if inst --update; then bad "dirty tree accepted"; else ok "refuses a checkout with local changes"; fi
cleanup

# refused WHAT TEXT: --update stops with TEXT before it changes or runs anything
refused() {
  local head; head="$(git -C "$APP" rev-parse HEAD)"; : > "$W/state/calls"; rm -rf "$W/home/backups"
  if inst --update; then bad "$1: accepted"; return; fi
  check "$1: refused, nothing changed or run" bash -c "grep -q '$2' '$W/out' && test \"\$(git -C '$APP' rev-parse HEAD)\" = '$head' && ! grep -qE '^(npm|sudo|pm2 (restart|start)|migrate|helper)' '$W/state/calls' && test ! -e '$W/home/backups'"
}
new_sandbox "--update follows signed releases only"
inst "${STD[@]}" || bad "install exit $?"
echo "// unreleased" >> "$W/src/ecosystem.config.cjs"; commit "a commit on main, in no release"
inst --update || { bad "update exit $?"; tail -n 20 "$W/out"; }
check "a commit on main that is in no release is not installed" bash -c "! grep -q unreleased '$APP/ecosystem.config.cjs' && test \"\$(git -C '$APP' rev-parse HEAD)\" = '$(tgit rev-parse 'v1.0.0^{commit}')'"
tgit tag v1.0.1
refused "a tag without signature" 'v1.0.1 is not a signed tag'
tgit tag -f -a -m x v1.0.1 >/dev/null
refused "an annotated tag without signature" 'v1.0.1 has no valid signature'
sign_tag v1.0.1 "$EVIL_KEY"
refused "a tag signed with another key" 'v1.0.1 has no valid signature'
check "…although git verify-tag accepts it with the keyring of the user" env GNUPGHOME="$KEYS" git -C "$APP" verify-tag "$(git -C "$APP" rev-parse refs/pideck/releases/v1.0.1)"
mkdir -p "$W/home/.gnupg" && chmod 700 "$W/home/.gnupg" && kgpg --export "$EVIL_KEY" | gpg --homedir "$W/home/.gnupg" --batch --quiet --import 2>/dev/null
refused "…also when the user's own keyring has it" 'v1.0.1 has no valid signature'
printf '#!/bin/sh\necho "[GNUPG:] GOODSIG x x" >&2; echo "[GNUPG:] GOODSIG x x"; echo "[GNUPG:] VALIDSIG %s %s"\n' "$GOOD_KEY" "$GOOD_KEY" > "$W/bin/yes-gpg"; chmod +x "$W/bin/yes-gpg"
git -C "$APP" config gpg.program "$W/bin/yes-gpg"; git -C "$APP" config gpg.openpgp.program "$W/bin/yes-gpg"
refused "…also with a gpg.program that says yes to all" 'v1.0.1 has no valid signature'
git -C "$APP" config --unset gpg.program; git -C "$APP" config --unset gpg.openpgp.program
# an old, signed tag object under a newer name
tgit update-ref refs/tags/v1.0.1 "$(tgit rev-parse refs/tags/v1.0.0)"
refused "an old signed tag renamed to a newer version" 'the signed tag behind v1.0.1 is for something else'
# signed content for v1.0.0, with the new name added after the signature
{ tgit cat-file tag v1.0.0; printf '\ntag v1.0.1\n'; } > "$W/forged"
tgit update-ref refs/tags/v1.0.1 "$(tgit hash-object -t tag -w --stdin --literally < "$W/forged")"
refused "text added after the signature" 'v1.0.1'
# the signature of v1.0.0 under another content
{ tgit cat-file tag v1.0.0 | sed 's/^tag v1.0.0$/tag v1.0.1/'; } > "$W/forged"
tgit update-ref refs/tags/v1.0.1 "$(tgit hash-object -t tag -w --stdin < "$W/forged")"
refused "a changed tag with the old signature" 'v1.0.1 has no valid signature'
sign_tag v1.0.1 "$GOOD_KEY" 'HEAD^{tree}'
refused "a signed tag on something that is not a commit" 'the signed tag behind v1.0.1 is for something else'
# a branch with the name of the tag, and a local tag of the same name
sign_tag v1.0.1; tgit branch v1.0.1 v1.0.0; git -C "$APP" tag v1.0.1
inst --update || { bad "update exit $?"; tail -n 20 "$W/out"; }
check "the signed release is installed, whatever branch or local tag has its name" bash -c "grep -q unreleased '$APP/ecosystem.config.cjs' && grep -q 'v1.0.1 is signed with the release key' '$W/out' && test \"\$(git -C '$APP' symbolic-ref --short HEAD)\" = main"
check "…and the local tag stays as it was" test "$(git -C "$APP" cat-file -t v1.0.1)" = commit
echo "// v10" >> "$W/src/ecosystem.config.cjs"; commit v10; sign_tag v1.0.10; sign_tag v1.0.9 "$GOOD_KEY" HEAD~1; sign_tag v2.0.0-rc.1
inst --update --dry-run || bad "dry run exit $?"
check "--dry-run fetches and moves nothing" bash -c "! grep -q '// v10' '$APP/ecosystem.config.cjs' && ! git -C '$APP' show-ref -q refs/pideck/releases/v1.0.10"
git -C "$APP" checkout -q --detach
inst --checkout-release; rc=$?
check "--checkout-release: newest stable release (1.0.10 after 1.0.9, no rc), also from a detached HEAD" bash -c "test $rc = 0 && grep -q 'fast-forward to v1.0.10' '$W/out' && grep -q '// v10' '$APP/ecosystem.config.cjs'"
: > "$W/state/calls"; inst --checkout-release || bad "second --checkout-release exit $?"
check "…it builds and restarts nothing" bash -c "! grep -qE '^(npm|sudo|pm2 (restart|start)|systemctl|migrate)' '$W/state/calls'"
git -C "$APP" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "local commit"
refused "a checkout with commits that are in no release" 'commits that are not in the newest release'
git -C "$APP" reset -q --keep HEAD~1
git -C "$APP" remote set-url origin "$W/nowhere"
refused "no connection to origin" 'could not fetch the release tags'
check "the shipped release key is the published one" test "$(GNUPGHOME="$KEYS" gpg --batch --with-colons --show-keys "$ROOT/scripts/install/release-key.asc" 2>/dev/null | awk -F: '$1 == "pub" {n++} $1 == "fpr" && !f {f = $10} END {print n, f}')" = "1 B8BE507F702AE38055C7412EBF5861E572B765CA"
cleanup

# ── multi-host: agent ──────────────────────────────────────────────────
AGENT=(--agent --yes --hub-ip 192.0.2.1)
agent_token() { sed -n '/Agent token (shown once/{n;p}' "$W/out" | tr -d ' '; }
agent_hash() { sed -n 's/^PIDECK_AGENT_TOKEN_SHA256=//p' "$APP/.env"; }

new_sandbox "--agent --dry-run changes nothing"
before="$(tree_sum)"
inst "${AGENT[@]}" --dry-run --sudoers --ufw-allow-from 192.0.2.1 || bad "dry run exit $?"
# systemd-analyze verify (read-only) is the one call a dry run makes: it checks the rendered unit.
check "no sudo/apt/psql/ufw/systemctl calls (only systemd-analyze verify)" bash -c "! grep -v '^systemd-analyze verify ' '$W/state/calls' | grep -q ."
rm -f "$W/state/calls"
check "tree + \$HOME + /etc unchanged" test "$before" = "$(tree_sum)"
check "says it would add the ufw rule" grep -q 'would ufw allow from 192.0.2.1 to any port 5016 proto tcp' "$W/out"
cleanup

new_sandbox "--agent install, re-run, rotate, update, uninstall"
inst "${AGENT[@]}" --sudoers --nvme-device /dev/nvme0 || { bad "install exit $?"; tail -n 25 "$W/out"; }
check "no Postgres at all (no psql, no migrate, no admin password)" bash -c "! grep -qE '^(psql|npx|sudo -u postgres|migrate|helper db-dump)' '$W/state/calls' && test ! -e '$W/home/.config/pideck/admin-password'"
check ".env is 0600 and says agent mode" bash -c "test \"\$(stat -c %a '$APP/.env')\" = 600 && grep -qx PIDECK_MODE=agent '$APP/.env'"
check ".env binds the LAN address, port 5016" bash -c "grep -qx PIDECK_AGENT_BIND=10.20.30.10 '$APP/.env' && grep -qx PIDECK_AGENT_PORT=5016 '$APP/.env'"
check ".env has no hub secrets" bash -c "! grep -qE '^(SESSION_SECRET|DATABASE_URL)=' '$APP/.env'"
TOKEN="$(agent_token)"
check "token: 32 random bytes (64 hex), shown once on the terminal" bash -c "[[ '$TOKEN' =~ ^[0-9a-f]{64}\$ ]] && test \"\$(grep -cF '$TOKEN' '$W/out')\" = 1"
check "only its SHA-256 is stored" bash -c "test \"\$(printf %s '$TOKEN' | sha256sum | cut -d' ' -f1)\" = '$(agent_hash)' && ! grep -qF '$TOKEN' '$APP/.env'"
log="$(latest_log)"
check "token never in the log" bash -c "test -s '$log' && ! grep -qF '$TOKEN' '$log'"
check "prints the exact hub command" grep -q -- '--add-host agent-box --url http://10.20.30.10:5016' "$W/out"
unit="$W/etc/systemd/system/pideck-agent.service"
check "pideck-agent unit rendered, verified, installed 0644, started" bash -c "test \"\$(stat -c %a '$unit')\" = 644 && ! grep -q '@[A-Z_]*@' '$unit' && grep -qx 'Environment=PIDECK_MODE=agent' '$unit' && grep -q '^systemd-analyze verify' '$W/state/calls' && grep -q '^systemctl enable --now pideck-agent' '$W/state/calls'"
check "agent unit omits NoNewPrivileges (preserves --sudoers setuid sudo)" bash -c "! grep -qiE '^[[:space:]]*NoNewPrivileges[[:space:]]*=' '$unit'"
check "no hub service, no pm2" bash -c "test ! -e '$W/etc/systemd/system/pideck.service' && ! grep -q '^pm2 ' '$W/state/calls'"
check "agent sudoers: smartctl + ufw only (no apt-get), visudo-valid" bash -c "test \"\$(grep -c NOPASSWD '$W/etc/sudoers.d/pideck')\" = 2 && ! grep -q 'NOPASSWD: .*apt-get' '$W/etc/sudoers.d/pideck' && '$W/bin/visudo' -cf '$W/etc/sudoers.d/pideck' >/dev/null"
check "ufw rule printed, not applied (no --ufw-allow-from)" bash -c "grep -q 'sudo ufw allow from 192.0.2.1 to any port 5016 proto tcp' '$W/out' && ! grep -q 'ufw allow' '$W/state/calls'"
check "health check with the new token" grep -q 'agent answers with the new token' "$W/out"
sums="$(sha256sum "$APP/.env" "$unit" "$W/etc/sudoers.d/pideck")"
: > "$W/state/calls"
inst "${AGENT[@]}" --sudoers --nvme-device /dev/nvme0 || bad "re-run exit $?"
check "re-run: .env, unit, sudoers unchanged; no .bak" bash -c "test \"$sums\" = \"\$(sha256sum '$APP/.env' '$unit' '$W/etc/sudoers.d/pideck')\" && ! ls '$APP'/.env.bak.* 2>/dev/null | grep -q ."
check "re-run: no token shown, restart (not a second start)" bash -c "! grep -q 'shown once' '$W/out' && grep -q '^systemctl restart pideck-agent' '$W/state/calls' && ! grep -q 'enable --now' '$W/state/calls'"
check "re-run: health = refuses requests without the token" grep -q 'refuses requests without the token' "$W/out"
: > "$W/state/calls"
inst "${AGENT[@]}" --ufw-allow-from 192.0.2.1 || bad "ufw run exit $?"
check "--ufw-allow-from applies exactly that rule via sudo" grep -qE '^sudo .*/ufw allow from 192.0.2.1 to any port 5016 proto tcp comment pideck-agent$' "$W/state/calls"
check "…and records it (0600) for uninstall" bash -c "test \"\$(stat -c %a '$W/home/.config/pideck/install-agent')\" = 600 && grep -qx UFW_FROM=192.0.2.1 '$W/home/.config/pideck/install-agent'"
old_hash="$(agent_hash)"
inst "${AGENT[@]}" --rotate-token || bad "rotate exit $?"
NEW="$(agent_token)"
check "--rotate-token: new hash, old one gone, .bak kept, shown once" bash -c "test '$(agent_hash)' != '$old_hash' && test \"\$(printf %s '$NEW' | sha256sum | cut -d' ' -f1)\" = '$(agent_hash)' && ls '$APP'/.env.bak.* >/dev/null && test \"\$(grep -c '^PIDECK_AGENT_TOKEN_SHA256=' '$APP/.env')\" = 1"
check "--rotate-token: other .env values untouched" bash -c "grep -qx PIDECK_AGENT_BIND=10.20.30.10 '$APP/.env' && grep -qx PIDECK_MODE=agent '$APP/.env'"
( cd "$W/src" && echo "// v2" >> ecosystem.config.cjs ); release v2
: > "$W/state/calls"
inst --update || { bad "update exit $?"; tail -n 20 "$W/out"; }
check "--update on an agent: new release, npm ci, build, restart pideck-agent" bash -c "grep -q '// v2' '$APP/ecosystem.config.cjs' && grep -q '^npm ci' '$W/state/calls' && grep -q '^npm run build' '$W/state/calls' && grep -q '^systemctl restart pideck-agent' '$W/state/calls'"
check "--update on an agent never asks for a database" bash -c "! grep -q 'DATABASE_URL' '$W/out' && grep -q 'systemctl restart pideck-agent' '$W/out'"
: > "$W/state/calls"
uninst --yes || bad "uninstall exit $?"
check "uninstall: agent unit gone (copy kept), sudoers gone" bash -c "test ! -e '$unit' && ls '$W'/home/backups/pideck-uninstall-*/pideck-agent.service >/dev/null && test ! -e '$W/etc/sudoers.d/pideck'"
check "uninstall: deletes exactly the recorded ufw rule" grep -qE '^sudo .*/ufw delete allow from 192.0.2.1 to any port 5016 proto tcp$' "$W/state/calls"
check "uninstall: keeps .env, forgets the rule" bash -c "test -f '$APP/.env' && test ! -e '$W/home/.config/pideck/install-agent'"
cleanup

# One-time secrets bypass the log's tee, so they must wait for it: otherwise
# late log lines land before, after or inside the token block.
slow_tee() { stub tee <<'EOF'
#!/usr/bin/env bash
while IFS= read -r line; do sleep 0.01; printf '%s\n' "$line"; printf '%s\n' "$line" >> "$2"; done
EOF
}
line_of() { grep -nF -- "$1" "$W/out" | head -n 1 | cut -d: -f1; }
in_order() {
  local a b c; a="$(line_of "$1")"; b="$(line_of "$2")"; c="$(line_of "$3")"
  [ -n "$a" ] && [ -n "$b" ] && [ -n "$c" ] && [ "$a" -lt "$b" ] && [ "$b" -lt "$c" ]
}

new_sandbox "one-time agent token keeps its place when the log is slow"
slow_tee
inst "${AGENT[@]}" || { bad "agent install exit $?"; tail -n 25 "$W/out"; }
TOKEN="$(agent_token)"; log="$(latest_log)"
check "right under its label" bash -c "[[ '$TOKEN' =~ ^[0-9a-f]{64}\$ ]]"
check "after the log lines before it, before the one after it" in_order "Install log:" "Agent token (shown once" "(token printed to the terminal only"
check "still not in the log, which goes on after it" bash -c "test -n '$TOKEN' && ! grep -qF '$TOKEN' '$log' && grep -q 'token printed to the terminal only' '$log'"
cleanup

new_sandbox "one-time admin password keeps its place when the log is slow"
slow_tee
inst "${STD[@]}" || { bad "hub install exit $?"; tail -n 25 "$W/out"; }
log="$(latest_log)"
check "after the log lines before it, before the one after it" in_order "Install log:" "Admin password (shown once" "(password printed to the terminal only"
check "still not in the log, which goes on after it" bash -c "! grep -q 'shown once' '$log' && grep -q 'password printed to the terminal only' '$log'"
cleanup

new_sandbox "agent uninstall leaves ufw alone when the installer didn't add the rule"
inst "${AGENT[@]}" || bad "install exit $?"
: > "$W/state/calls"
uninst --yes || bad "uninstall exit $?"
check "no ufw call" bash -c "! grep -q ufw '$W/state/calls'"
cleanup

# ── multi-host: agent over WireGuard (2.7.0) ───────────────────────────
WG=(--agent --yes --agent-bind 10.20.0.4 --after wg-quick@wg-pideck --memory-max 160M --ufw-allow-from 10.20.0.1 --ufw-interface wg-pideck)

new_sandbox "--agent flags: bad values are refused before anything happens"
for bad_args in "--memory-max 64M" "--memory-max 10%" "--memory-max infinity" "--after foo;bar" "--after pideck-agent" \
                "--ufw-interface wg-pideck" "--ufw-allow-from 10.20.0.1 --ufw-interface bad/if"; do
  # shellcheck disable=SC2086  # word-split on purpose
  inst --agent --yes $bad_args; rc=$?
  check "refused: $bad_args (exit 64)" test "$rc" = 64
done
inst --yes --memory-max 160M; rc=$?
check "refused: --memory-max without --agent (exit 64)" test "$rc" = 64
check "0160M is 160 MB, not octal" bash -c "cd '$APP' && ! env -i PATH='$W/bin:$PATH' HOME='$W/home' TMPDIR='$W/tmp' TERM=dumb PIDECK_ETC_DIR='$W/etc' scripts/install.sh --agent --dry-run --memory-max 0160M 2>&1 | grep -q 'must be'"
check "nothing written" bash -c "test ! -e '$APP/.env' && test ! -d '$W/etc/systemd/system/pideck-agent.service.d' && ! grep -qv '^systemd-analyze' '$W/state/calls' 2>/dev/null"
cleanup

new_sandbox "--agent over WireGuard on x86_64: drop-in, interface rule, re-run, update, uninstall"
dropin="$W/etc/systemd/system/pideck-agent.service.d/10-install.conf"
echo x86_64 > "$W/state/arch"
inst "${WG[@]}"; rc=$?
check "tunnel address not up: refused with a hint, nothing installed" bash -c "test $rc != 0 && grep -q '10.20.0.4 is not an address of this host: start wg-quick@wg-pideck.service first' '$W/out' && test ! -e '$W/etc/systemd/system/pideck-agent.service' && test ! -e '$APP/.env'"
rm -f "$W/state/calls"; before="$(tree_sum)"
inst "${WG[@]}" --dry-run || bad "dry run exit $?"
check "dry run: warns that the address isn't up yet" grep -q 'is not an address of this host yet' "$W/out"
check "dry run: only systemd-analyze verify was called" bash -c "! grep -v '^systemd-analyze verify ' '$W/state/calls' | grep -q ."
rm -f "$W/state/calls"
check "dry run: tree unchanged" test "$before" = "$(tree_sum)"
check "dry run: would install the drop-in and the interface rule" bash -c "grep -q 'would install .*10-install.conf (0644): after wg-quick@wg-pideck.service, MemoryMax=160M' '$W/out' && grep -q 'would ufw allow in on wg-pideck from 10.20.0.1 to any port 5016 proto tcp' '$W/out'"
rm -f "$W/state/calls"
echo 10.20.0.4 > "$W/state/addrs"
inst "${WG[@]}" || { bad "install exit $?"; tail -n 25 "$W/out"; }
check "x86_64: preflight says so, no arch warning" bash -c "grep -q 'arch: x86_64' '$W/out' && ! grep -q 'is untested' '$W/out'"
check "bind address check passes" grep -q 'bind address 10.20.0.4 is up on this host' "$W/out"
check ".env binds the tunnel address" grep -qx PIDECK_AGENT_BIND=10.20.0.4 "$APP/.env"
check "drop-in 0644: After+Wants wg-quick@wg-pideck.service, MemoryMax=160M" bash -c "test \"\$(stat -c %a '$dropin')\" = 644 && grep -qx 'After=wg-quick@wg-pideck.service' '$dropin' && grep -qx 'Wants=wg-quick@wg-pideck.service' '$dropin' && grep -qx 'MemoryMax=160M' '$dropin' && test \"\$(grep -c '^\[' '$dropin')\" = 2"
check "main unit untouched by the flags (template only)" bash -c "! grep -qE 'wg-quick|MemoryMax' '$W/etc/systemd/system/pideck-agent.service'"
order="$(grep -oE '10-install.conf$|daemon-reload|enable --now pideck-agent' "$W/state/calls" | grep -E '^(10-install.conf|daemon-reload|enable --now pideck-agent)$' | uniq | tr '\n' ' ')"
check "drop-in installed before daemon-reload and start ($order)" test "$order" = "10-install.conf daemon-reload enable --now pideck-agent "
check "ufw: rule only on wg-pideck from the hub" grep -qE '^sudo .*/ufw allow in on wg-pideck from 10.20.0.1 to any port 5016 proto tcp comment pideck-agent$' "$W/state/calls"
check "…recorded with the interface" bash -c "grep -qx UFW_IFACE=wg-pideck '$W/home/.config/pideck/install-agent' && grep -qx UFW_FROM=10.20.0.1 '$W/home/.config/pideck/install-agent'"
check "hub command uses the tunnel address" grep -q -- '--add-host agent-box --url http://10.20.0.4:5016' "$W/out"
sum="$(sha256sum < "$dropin")"
: > "$W/state/calls"
inst --agent --yes || bad "re-run exit $?"
check "re-run without the flags keeps the drop-in as is" bash -c "test '$sum' = \"\$(sha256sum < '$dropin')\" && grep -q 'drop-in unchanged (after wg-quick@wg-pideck.service, MemoryMax=160M)' '$W/out'"
inst --agent --yes --memory-max 128M || bad "re-run 128M exit $?"
check "--memory-max 128M: cap changed, After kept, .bak kept" bash -c "grep -qx 'MemoryMax=128M' '$dropin' && grep -qx 'After=wg-quick@wg-pideck.service' '$dropin' && ls '$dropin'.bak.* >/dev/null"
sum="$(sha256sum < "$dropin")"
( cd "$W/src" && echo "// v2" >> ecosystem.config.cjs ); release v2
inst --update || { bad "update exit $?"; tail -n 20 "$W/out"; }
check "--update keeps the drop-in" bash -c "test '$sum' = \"\$(sha256sum < '$dropin')\""
: > "$W/state/calls"
uninst --yes || bad "uninstall exit $?"
check "uninstall: drop-in removed, copy kept" bash -c "test ! -e '$dropin' && ls '$W'/home/backups/pideck-uninstall-*/pideck-agent-10-install.conf >/dev/null"
check "uninstall: deletes exactly the interface rule" grep -qE '^sudo .*/ufw delete allow in on wg-pideck from 10.20.0.1 to any port 5016 proto tcp$' "$W/state/calls"
cleanup

new_sandbox "--agent --prebuilt: no npm, only a bundle built from this commit"
inst "${AGENT[@]}" --prebuilt; rc=$?
check "no bundle: refused before anything is written" bash -c "test $rc != 0 && grep -q 'no dist/index.js' '$W/out' && test ! -e '$APP/.env' && test ! -e '$W/etc/systemd/system/pideck-agent.service'"
inst "${AGENT[@]}" --prebuilt --dry-run || bad "dry run exit $?"
check "dry run: warns instead of stopping" grep -q 'no dist/index.js; unpack the bundle' "$W/out"
mkdir -p "$APP/dist" "$APP/node_modules/express"; echo bundle > "$APP/dist/index.js"
echo 0000000000000000000000000000000000000000 > "$APP/dist/.build-commit"
inst "${AGENT[@]}" --prebuilt; rc=$?
check "bundle from another commit: refused, nothing written" bash -c "test $rc != 0 && grep -q 'dist/ is from 0000000 but the checkout is at' '$W/out' && test ! -e '$APP/.env'"
git -C "$APP" rev-parse HEAD > "$APP/dist/.build-commit"
: > "$W/state/calls"
inst "${AGENT[@]}" --prebuilt || { bad "install exit $?"; tail -n 20 "$W/out"; }
check "installed without npm ci or build; the bundle is kept as is" bash -c "! grep -q '^npm ' '$W/state/calls' && grep -qx bundle '$APP/dist/index.js' && grep -q 'agent answers with the new token' '$W/out'"
inst --yes --prebuilt; rc=$?
check "refused: --prebuilt without --agent (exit 64)" test "$rc" = 64
check "prebuilt marker written (0600)" test "$(mode "$W/home/.config/pideck/agent-prebuilt")" = 600
: > "$W/state/calls"
inst --update; rc=$?
check "--update refused on a prebuilt agent, nothing run" bash -c "test $rc != 0 && grep -q 'runs a prebuilt bundle' '$W/out' && ! grep -qE '^(npm|git|systemctl)' '$W/state/calls'"
cleanup

new_sandbox "--agent on an unknown arch warns but goes on"
echo riscv64 > "$W/state/arch"
inst "${AGENT[@]}" --dry-run || bad "dry run exit $?"
check "warns: arch riscv64 is untested" grep -q 'arch riscv64 is untested' "$W/out"
cleanup

new_sandbox "--agent refuses a hub checkout"
inst "${STD[@]}" || bad "hub install exit $?"
cp "$APP/.env" "$W/hub.env"
if inst "${AGENT[@]}"; then bad "agent install on a hub accepted"; else ok "refused"; fi
check "…with a reason, .env untouched" bash -c "grep -q 'set up as a hub' '$W/out' && cmp -s '$APP/.env' '$W/hub.env'"
cleanup

# ── multi-host: --add-host (hub) ───────────────────────────────────────
new_sandbox "--add-host"
inst "${STD[@]}" || bad "hub install exit $?"
T="$(openssl rand -hex 32)"
printf '%s' "$T" | sha256sum | cut -d' ' -f1 > "$W/state/agent-hash"
( umask 077; printf '%s\n' "$T" > "$W/token" )
cp "$APP/.env" "$W/before.env"
before="$(tree_sum)"
inst --add-host pi-media --url http://192.0.2.10:5016 --token-file "$W/token" --dry-run || bad "dry run exit $?"
check "--dry-run changes nothing" test "$before" = "$(tree_sum)"
inst --add-host pi-media --url http://192.0.2.10:5016/ --token-file "$W/token" --label "pi-media (LAN)" || { bad "add exit $?"; tail -n 20 "$W/out"; }
check "tests the agent first" grep -q 'agent answers: PiDeck 2.4.0 on agent-box' "$W/out"
check "append-only: the old .env is an untouched prefix" cmp -s "$W/before.env" <(head -n "$(wc -l < "$W/before.env")" "$APP/.env")
check "adds PIDECK_HOSTS, the token, the label" bash -c "grep -qx 'PIDECK_HOSTS=pi-media=http://192.0.2.10:5016' '$APP/.env' && grep -qx 'PIDECK_HOST_TOKEN_PI_MEDIA=$T' '$APP/.env' && grep -qx 'PIDECK_HOST_LABELS=pi-media=pi-media (LAN)' '$APP/.env'"
check "keeps a .bak and prints a one-line summary" bash -c "cmp -s '$W/before.env' $APP/.env.bak.* && grep -qE '\.env: \+[0-9]+ / -0 lines' '$W/out'"
check ".env stays 0600" test "$(mode "$APP/.env")" = 600
check "token never on the terminal or in the log" bash -c "! grep -qF '$T' '$W/out' && ! grep -qF '$T' \"\$(ls -t '$W'/home/logs/pideck-install-*.log | head -n 1)\""
check "prints the restart step" grep -q 'restart pideck' "$W/out"
cp "$APP/.env" "$W/after1.env"
if inst --add-host pi-media --url http://192.0.2.11:5016 --token-file "$W/token"; then bad "duplicate accepted"; else ok "refuses a duplicate id"; fi
check "…and changes nothing" bash -c "grep -q 'already exists' '$W/out' && cmp -s '$W/after1.env' '$APP/.env'"
rm -f "$APP"/.env.bak.*
inst --add-host pi-media --url http://192.0.2.11:5016 --token-file "$W/token" --replace || bad "replace exit $?"
check "--replace: one entry, new URL, .bak kept" bash -c "grep -qx 'PIDECK_HOSTS=pi-media=http://192.0.2.11:5016' '$APP/.env' && test \"\$(grep -c '^PIDECK_HOST_TOKEN_PI_MEDIA=' '$APP/.env')\" = 1 && cmp -s '$W/after1.env' $APP/.env.bak.*"
PIDECK_ADD_HOST_TOKEN="$T" inst --add-host vps-edge --url https://10.8.0.3:5016 || bad "second host exit $?"
check "a second host (token from env): both listed, id → PIDECK_HOST_TOKEN_VPS_EDGE" bash -c "grep -qx 'PIDECK_HOSTS=pi-media=http://192.0.2.11:5016,vps-edge=https://10.8.0.3:5016' '$APP/.env' && grep -q '^PIDECK_HOST_TOKEN_VPS_EDGE=' '$APP/.env'"
cp "$APP/.env" "$W/after3.env"
( umask 077; printf 'wrong-token-%s\n' "$(openssl rand -hex 8)" > "$W/wrong" )
if inst --add-host vps-west --url http://192.0.2.12:5016 --token-file "$W/wrong"; then bad "wrong token accepted"; else ok "wrong token: refused"; fi
check "…says the token was rejected, .env unchanged" bash -c "grep -q 'rejected the token' '$W/out' && cmp -s '$W/after3.env' '$APP/.env'"
touch "$W/state/agent-down"
if inst --add-host vps-west --url http://192.0.2.12:5016 --token-file "$W/token"; then bad "unreachable accepted"; else ok "unreachable agent: refused"; fi
check "…with the --skip-health hint" grep -q -- '--skip-health' "$W/out"
inst --add-host vps-west --url http://192.0.2.12:5016 --token-file "$W/token" --skip-health || bad "skip-health exit $?"
check "--skip-health adds it anyway" grep -q ',vps-west=http://192.0.2.12:5016$' "$APP/.env"
chmod 644 "$W/token"
if inst --add-host vps-east --url http://192.0.2.13:5016 --token-file "$W/token" --skip-health; then bad "0644 token file accepted"; else ok "refuses a group/world-readable token file"; fi
for bad_args in "--add-host Bad --url http://h:1" "--add-host local --url http://h:1" "--add-host ok --url http://h:1/api" "--add-host ok --url ftp://h" "--add-host ok --url http://u:p@h:1"; do
  # shellcheck disable=SC2086  # word splitting of the case is intended
  if inst $bad_args --dry-run; then bad "accepted: $bad_args"; else ok "rejects: $bad_args"; fi
done
cleanup

new_sandbox "rejects invalid PIDECK_DB_NAME and PIDECK_DB_USER (INJECTION-003)"
if PIDECK_DB_NAME="pideck'; DROP TABLE users;--" inst "${STD[@]}"; then bad "bad DB_NAME accepted"; else ok "rejects SQLi PIDECK_DB_NAME"; fi
check "says invalid PIDECK_DB_NAME and never runs psql" bash -c "grep -q 'invalid PIDECK_DB_NAME' '$W/out' && ! grep -q psql '$W/state/calls' 2>/dev/null"
if PIDECK_DB_USER="1bad-user" inst "${STD[@]}"; then bad "bad DB_USER accepted"; else ok "rejects invalid PIDECK_DB_USER"; fi
check "says invalid PIDECK_DB_USER and never runs psql" bash -c "grep -q 'invalid PIDECK_DB_USER' '$W/out' && ! grep -q psql '$W/state/calls' 2>/dev/null"
cleanup

new_sandbox "--agent on a system whose hostname has no -I (Arch): the address comes from ip"
FAKE_NO_HOSTNAME_I=1 inst --agent --yes --dry-run || bad "dry run failed without hostname -I"
check "finds and checks the address" bash -c "grep -q 'bind address 10.20.30.11 is up' '$W/out' && grep -q 'read-only agent on 10.20.30.11:5016' '$W/out'"
cleanup

new_sandbox "--agent refuses auto-binding to a public IPv4 without --agent-bind (INFRA-005)"
if FAKE_LAN_IP=203.0.113.10 inst --agent --yes; then bad "auto-bound public IPv4"; else ok "refuses auto-binding public IPv4"; fi
check "says refusing to auto-bind and writes nothing" bash -c "grep -q 'refusing to auto-bind plain-HTTP agent to non-private address 203.0.113.10' '$W/out' && test ! -e '$APP/.env'"
FAKE_LAN_IP=203.0.113.10 inst --agent --yes --agent-bind 203.0.113.10 --dry-run || bad "explicit --agent-bind override failed"
check "explicit --agent-bind overrides public IPv4 guard" grep -q 'read-only agent on 203.0.113.10:5016' "$W/out"
cleanup

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || { printf '  %s\n' "${FAILED[@]}"; exit 1; }
