#!/usr/bin/env bash
# publish-guard.sh: refuse a hand publish (netlify deploy from this repo) unless what is
# about to go live is exactly what is on origin/main.
#
#   scripts/publish-guard.sh [SITE_DIR]     # default: the current directory
#
# Passes only when ALL of these hold:
#   1. SITE_DIR has no uncommitted changes: nothing modified, staged or untracked
#      (ignored files such as node_modules/, out/, .env.* do not count).
#   2. HEAD is on main: the branch is named main, or HEAD is detached at origin/main.
#   3. HEAD equals origin/main after a fresh `git fetch origin main` (not behind, not ahead).
#
# Why: client sites are deployed by hand from whatever folder you are in. A deploy from a
# feature branch or a parked worktree puts unmerged work live, and live drifts from main.
#
# Emergency escape hatch: PUBLISH_ANYWAY=1 prints every failed check as a loud warning and
# lets the publish go on. Use it only to fix a live outage, then merge to main right after.
#
# Exit 0 = go ahead, 1 = refused, 2 = usage / not a git checkout.
set -uo pipefail

SITE_DIR="${1:-.}"
if [ ! -d "$SITE_DIR" ]; then
  echo "publish-guard: no such folder: $SITE_DIR" >&2; exit 2
fi
SITE_DIR="$(cd "$SITE_DIR" && pwd)"
if ! TOP="$(git -C "$SITE_DIR" rev-parse --show-toplevel 2>/dev/null)"; then
  echo "publish-guard: $SITE_DIR is not inside a git checkout" >&2; exit 2
fi
REL="${SITE_DIR#"$TOP"}"; REL="${REL#/}"; REL="${REL:-.}"

problems=()

# 1. Clean site folder.
dirty="$(git -C "$TOP" status --porcelain --untracked-files=all -- "$REL")"
if [ -n "$dirty" ]; then
  n="$(printf '%s\n' "$dirty" | wc -l | tr -d ' ')"
  problems+=("$REL has $n uncommitted change(s):"$'\n'"$(printf '%s\n' "$dirty" | head -15 | sed 's/^/        /')"$'\n'"      Fix: commit them on a branch and merge to main, or discard them, then publish from main.")
fi

# 3 (first, so check 2 can use it). Fresh origin/main.
fetched=1
if ! git -C "$TOP" fetch -q origin main 2>/dev/null; then
  fetched=0
  problems+=("could not fetch origin/main, so cannot prove HEAD matches it."$'\n'"      Fix: get online (or fix the remote) and run again.")
fi
head_sha="$(git -C "$TOP" rev-parse HEAD)"
origin_sha="$(git -C "$TOP" rev-parse -q --verify refs/remotes/origin/main 2>/dev/null || true)"
if [ -z "$origin_sha" ]; then
  problems+=("there is no origin/main ref in this checkout."$'\n'"      Fix: git fetch origin main.")
fi

# 2. On main.
branch="$(git -C "$TOP" symbolic-ref -q --short HEAD 2>/dev/null || true)"
if [ -n "$branch" ]; then
  if [ "$branch" != "main" ]; then
    problems+=("this checkout is on branch '$branch', not main ($TOP)."$'\n'"      Fix: merge '$branch' to main and push, then publish from a checkout of main.")
  fi
elif [ -n "$origin_sha" ] && [ "$head_sha" != "$origin_sha" ]; then
  problems+=("HEAD is detached at ${head_sha:0:9}, which is not origin/main."$'\n'"      Fix: git checkout --detach origin/main (or switch to main), then publish.")
fi

# 3. HEAD == origin/main.
if [ -n "$origin_sha" ] && [ "$head_sha" != "$origin_sha" ]; then
  ahead="$(git -C "$TOP" rev-list --count "origin/main..HEAD")"
  behind="$(git -C "$TOP" rev-list --count "HEAD..origin/main")"
  msg="HEAD (${head_sha:0:9}) is not origin/main (${origin_sha:0:9}): $ahead commit(s) ahead, $behind behind."
  if [ "$behind" -gt 0 ] && [ "$ahead" -eq 0 ]; then
    msg+=$'\n'"      Fix: git pull --ff-only (live would lose what others already merged)."
  elif [ "$ahead" -gt 0 ] && [ "$behind" -eq 0 ]; then
    msg+=$'\n'"      Fix: push these commits to origin/main first (live would run ahead of main)."
  else
    msg+=$'\n'"      Fix: bring this checkout to origin/main (merge or rebase, push), then publish."
  fi
  [ "$fetched" -eq 0 ] && msg+=" (origin/main may be stale: the fetch failed)"
  problems+=("$msg")
fi

if [ "${#problems[@]}" -eq 0 ]; then
  echo "publish-guard: ok, $REL is clean and HEAD is origin/main (${head_sha:0:9})" >&2
  exit 0
fi

report() {
  for p in "${problems[@]}"; do printf '  - %s\n' "$p" >&2; done
}

if [ "${PUBLISH_ANYWAY:-}" = "1" ]; then
  {
    echo
    echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!"
    echo "!!  PUBLISH_ANYWAY=1: PUBLISHING DESPITE FAILED GUARD CHECKS               !!"
    echo "!!  Live will NOT match origin/main. Merge this exact state to main ASAP.  !!"
    echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!"
  } >&2
  report
  echo >&2
  exit 0
fi

echo "publish-guard: REFUSED. Live must equal origin/main; publishing from here would not:" >&2
report
echo "Publish from a clean checkout of main that matches origin/main. Emergency only: PUBLISH_ANYWAY=1." >&2
exit 1
