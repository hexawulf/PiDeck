#!/usr/bin/env bash
# Author:      0xWulf (dev@0xwulf.dev)
# Description: First job of the release workflow. A release may only come from a
#              commit on main whose version matches the tag and whose required
#              CI checks passed (waits for running ones). Writes newest=true to
#              GITHUB_OUTPUT when no higher stable version is tagged.
#              Read-only. Needs a full clone and gh with a token.
#              Env: GITHUB_SHA, RELEASE_TAG, GITHUB_REPOSITORY;
#              VERIFY_WAIT_SECONDS (default 30), VERIFY_TRIES (default 80).
# Modified:    2026-12-23
set -euo pipefail

fail() { printf '::error::%s\n' "$*"; exit 1; }
REQUIRED=(check-and-test e2e docker) # the required checks of main

[[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || fail "tag $RELEASE_TAG is not vX.Y.Z"
git merge-base --is-ancestor "$GITHUB_SHA" origin/main || fail "$GITHUB_SHA is not on main"
version="$(git show "$GITHUB_SHA:package.json" | jq -r .version)"
[ "$RELEASE_TAG" = "v$version" ] || fail "tag $RELEASE_TAG does not match version $version in package.json"

# The newest run of one check on this commit: success, waiting, or its conclusion.
state_of() {
  jq -rs --arg name "$1" '[.[].check_runs[] | select(.name == $name and .app.slug == "github-actions")]
    | sort_by(.started_at) | last | if . == null or .status != "completed" then "waiting" else .conclusion end' <<<"$2"
}
for ((try = 1; ; try++)); do
  runs="$(gh api --paginate "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/check-runs?per_page=100")"
  waiting=()
  for name in "${REQUIRED[@]}"; do
    case "$(state_of "$name" "$runs")" in
      success) ;;
      waiting) waiting+=("$name") ;;
      *) fail "CI check $name did not pass on $GITHUB_SHA" ;;
    esac
  done
  [ ${#waiting[@]} -gt 0 ] || break
  [ "$try" -lt "${VERIFY_TRIES:-80}" ] || fail "CI checks still missing on $GITHUB_SHA: ${waiting[*]}"
  echo "waiting for: ${waiting[*]}"
  sleep "${VERIFY_WAIT_SECONDS:-30}"
done

newest=false
[ "$(git tag -l 'v*' --sort=-v:refname | grep -xE 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)" != "$RELEASE_TAG" ] || newest=true
echo "newest=$newest" >> "${GITHUB_OUTPUT:-/dev/stdout}"
echo "$RELEASE_TAG: on main, version and CI checks OK (newest: $newest)"
