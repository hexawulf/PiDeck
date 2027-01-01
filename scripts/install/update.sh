# shellcheck shell=bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: Update mode (--update): finds the newest release, checks its
#              signature, moves the checkout to it and re-executes a changed
#              installer. Sourced by scripts/install.sh.
# Modified:    2027-01-01

# The only key whose release tags are followed. It comes from the installed
# code, never from the network: who controls the repository can't replace it.
# A new key has to ship in a release that the old key signed.
RELEASE_KEY="$SCRIPT_DIR/install/release-key.asc"
# Fetched tags go here, so they neither read nor change the tags of the checkout.
RELEASE_REFS=refs/pideck/releases
RELEASE_TAG=""; RELEASE_COMMIT=""

# No replace refs: they could show other content than the signed object.
rgit() { git --no-replace-objects -C "$APP_DIR" "$@"; }

# verify_release_tag TAG OBJECT: a tag object, signed by RELEASE_KEY, that
# itself says it is TAG and points to a commit. Prints that commit, or the
# reason why not.
verify_release_tag() {
  local tag="$1" object="$2" home="$TMP_DIR/gnupg" fpr sig head
  [ "$(rgit cat-file -t "$object")" = tag ] || { echo "$tag is not a signed tag"; return 1; }
  mkdir -m 700 "$home"
  fpr="$(GNUPGHOME="$home" gpg --batch --with-colons --show-keys "$RELEASE_KEY" 2>/dev/null | awk -F: '$1 == "fpr" {print $10; exit}')"
  [[ "$fpr" =~ ^[0-9A-F]{40}$ ]] || { echo "cannot read the release key $RELEASE_KEY"; return 1; }
  GNUPGHOME="$home" gpg --batch --quiet --import "$RELEASE_KEY" 2>/dev/null || { echo "cannot import the release key $RELEASE_KEY"; return 1; }
  # gpg.program: a wrapper from the user's git config has no say here. GOODSIG
  # excludes expired and revoked keys; VALIDSIG names the key (last field).
  sig="$(GNUPGHOME="$home" git --no-replace-objects -C "$APP_DIR" -c gpg.program=gpg -c gpg.openpgp.program=gpg verify-tag --raw "$object" 2>&1)" \
    || { echo "$tag has no valid signature of the release key $fpr"; return 1; }
  if ! grep -q '^\[GNUPG:\] GOODSIG ' <<<"$sig" || ! grep -qE "^\[GNUPG:\] VALIDSIG .* $fpr\$" <<<"$sig"; then
    echo "$tag is not signed with the release key $fpr"; return 1
  fi
  # The name of a ref is not signed, the header of the tag object is: an old
  # signed tag that was pushed again as a newer version stops here.
  head="$(rgit cat-file tag "$object" | sed '/^$/q')"
  if ! [[ "$head" =~ ^object\ ([0-9a-f]{40,64})$'\n'type\ commit$'\n'tag\ ([^$'\n']+)$'\n' ]] || [ "${BASH_REMATCH[2]}" != "$tag" ]; then
    echo "the signed tag behind $tag is for something else"; return 1
  fi
  echo "${BASH_REMATCH[1]}"
}

# find_release: fetch the release tags and check the newest one. Sets
# RELEASE_TAG and RELEASE_COMMIT, or stops. Changes no file of the checkout.
find_release() {
  if [ -n "$(git -C "$APP_DIR" status --porcelain --untracked-files=no)" ]; then
    die "the checkout has local changes; commit or stash them first (git status)"
  fi
  if [ "$DRY_RUN" = 1 ]; then dry "fetch the release tags and check the signature of the newest one"; return 0; fi
  have gpg || die "gpg is needed to check the signature of a release: sudo apt-get install gnupg"
  info "fetch the release tags"
  rgit fetch --quiet --no-tags --prune origin "+refs/tags/v*:$RELEASE_REFS/v*" || die "could not fetch the release tags; nothing was changed"
  RELEASE_TAG="$(rgit for-each-ref --format='%(refname)' --sort=-v:refname "$RELEASE_REFS" | sed "s|^$RELEASE_REFS/||" | grep -xE 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)" || true
  [ -n "$RELEASE_TAG" ] || die "origin has no release tag (vX.Y.Z); nothing was changed"
  RELEASE_COMMIT="$(verify_release_tag "$RELEASE_TAG" "$(rgit rev-parse "$RELEASE_REFS/$RELEASE_TAG")")" \
    || die "$RELEASE_COMMIT. Nothing was changed. Do not install this version; please report it (SECURITY.md)"
  ok "$RELEASE_TAG is signed with the release key"
  if ! rgit merge-base --is-ancestor HEAD "$RELEASE_COMMIT"; then
    die "the checkout has commits that are not in the newest release $RELEASE_TAG, and --update only goes forward to a release. Nothing was changed"
  fi
}

# Forward to the checked commit. The branch moves along; a checkout on a tag
# (detached HEAD) works too.
move_to_release() {
  if [ "$DRY_RUN" = 1 ]; then dry "fast-forward the checkout to that release"; return 0; fi
  run "fast-forward to $RELEASE_TAG" git --no-replace-objects -C "$APP_DIR" merge --quiet --ff-only "$RELEASE_COMMIT"
  [ "$(rgit rev-parse HEAD)" = "$RELEASE_COMMIT" ] || die "the checkout is not at $RELEASE_TAG"
}

# --checkout-release: only the code, for agents that run a prebuilt bundle.
checkout_release() {
  step "Newest release"
  find_release
  move_to_release
  [ "$DRY_RUN" = 1 ] || info "the checkout is at $RELEASE_TAG ($(git -C "$APP_DIR" rev-parse --short HEAD)); nothing was built or restarted"
}

# After the move to a release: when it changed this script or any of its
# modules, continue with the new one (exec, same arguments) so its fixes apply
# in this very run. The rollback target, the dist backup and the timestamp/log
# are handed over; the second run neither backs up nor moves again, and never
# re-execs.
reexec_after_move() { # reexec_after_move OLD_HEAD PREV_BUILD BACKUP_DIR
  [ "$DRY_RUN" = 1 ] && return 0
  [ "${PIDECK_INSTALL_REEXEC:-}" = 1 ] && return 0
  git -C "$APP_DIR" diff --quiet "$1" HEAD -- scripts/install.sh scripts/install && return 0
  info "the release changed scripts/install.sh: continuing with the new version"
  rm -rf "$TMP_DIR"                 # exec skips the EXIT trap
  log_stop                          # the new run starts its own tee on the same log
  exec env PIDECK_INSTALL_REEXEC=1 PIDECK_INSTALL_PREV="$2" PIDECK_INSTALL_BACKUP="$3" PIDECK_INSTALL_TS="$TS" \
    bash "$APP_DIR/scripts/install.sh" "${ORIG_ARGS[@]}"
}

update() {
  [ -f "$ENV_FILE" ] || die "no .env — run the installer first (without --update)"
  local agent=0
  if [ "$(env_get PIDECK_MODE)" = agent ]; then
    agent=1; MODE=agent
    AGENT_PORT="$(env_get PIDECK_AGENT_PORT)"; AGENT_PORT="${AGENT_PORT:-5016}"
    AGENT_BIND="$(env_get PIDECK_AGENT_BIND)"; AGENT_BIND="${AGENT_BIND:-127.0.0.1}"
    SERVICE=systemd
    if [ -f "$AGENT_PREBUILT_MARKER" ]; then
      die "this agent runs a prebuilt bundle ($AGENT_PREBUILT_MARKER): --update would npm ci + build here. Update it with install.sh --checkout-release, the new bundle, then install.sh --agent --prebuilt (docs/INSTALL.md › Agents over WireGuard)"
    fi
  fi
  PORT="${PORT:-$(env_get PORT)}"; PORT="${PORT:-5006}"
  detect_service
  step "Update ($([ "$agent" = 1 ] && echo "agent, $AGENT_UNIT_NAME, port $AGENT_PORT" || echo "$SERVICE, port $PORT"))"
  local prev backup="$HOME/backups/pideck-dist-$TS"
  if [ "${PIDECK_INSTALL_REEXEC:-}" = 1 ]; then
    # Second run (see reexec_after_move): backup and move are done already.
    prev="${PIDECK_INSTALL_PREV:-}"; backup="${PIDECK_INSTALL_BACKUP:-}"
    [[ "$prev" =~ ^[0-9a-f]{7,40}$ ]] || die "re-exec: bad PIDECK_INSTALL_PREV"
    [[ "$backup" == "$HOME/backups/pideck-dist-"* ]] || die "re-exec: bad PIDECK_INSTALL_BACKUP"
    info "continuing with the updated installer (rollback target $prev)"
  else
    prev="$(build_commit)"
    local head; head="$(git -C "$APP_DIR" rev-parse --short HEAD)"
    if [ "$prev" != "$head" ]; then
      info "the running build is from $prev (dist/.build-commit) but the checkout is at $head (pulled by hand?): rollback goes to $prev"
    fi
    find_release
    if [ -d "$APP_DIR/dist" ]; then run "back up dist/ to $backup" bash -c "mkdir -p \"\$1\" && cp -a \"\$2/dist\" \"\$1/\"" _ "$backup" "$APP_DIR"; fi
    local before; before="$(git -C "$APP_DIR" rev-parse HEAD)"
    move_to_release
    reexec_after_move "$before" "$prev" "$backup"
  fi
  deps
  if [ "$agent" != 1 ]; then
    # Migrate after npm ci and before the build/restart: if it fails, the
    # running PiDeck keeps its current build and nothing is restarted.
    step "Database"
    db_backup
    if [ "$DRY_RUN" = 1 ]; then dry "npm run db:migrate (baseline mark first on a pre-2.5 database)"
    elif ! db_migrate; then
      step "Migration failed — update stopped"
      warn "The failing migration was rolled back. PiDeck was NOT rebuilt or restarted: it keeps running its current build."
      restore_hint
      info "Back to the previous code: cd $APP_DIR && git reset --keep $prev && npm ci --ignore-scripts"
      die "migration failed"
    fi
  fi
  build
  if [ "$agent" = 1 ]; then agent_service; agent_health; else service; health; fi
  local restart
  if [ "$agent" = 1 ]; then restart="sudo systemctl restart $AGENT_UNIT_NAME"
  elif [ "$SERVICE" = pm2 ]; then restart="$(pm2_bin) restart pideck"
  else restart="sudo systemctl restart pideck"; fi
  step "Rollback, if needed"
  info "cd $APP_DIR && git reset --keep $prev && npm ci --ignore-scripts && rm -rf dist && cp -a $backup/dist dist && $restart"
  [ "$agent" = 1 ] || restore_hint
}
