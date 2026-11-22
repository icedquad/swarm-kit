#!/usr/bin/env bash
# One git worktree + branch per agent, so parallel agents never step on each other.
# Usage: scripts/worktrees.sh [-b base] [-d dir] w1 w2 w3 ...
#   creates <dir>/<id> on branch <base>-<id>, from <base> (default: current branch)
set -euo pipefail
base="$(git rev-parse --abbrev-ref HEAD)"; dir="${WT_DIR:-$(cd .. && pwd)/wt}"
while getopts "b:d:" o; do case "$o" in b) base="$OPTARG";; d) dir="$OPTARG";; *) exit 2;; esac; done
shift $((OPTIND-1))
[ $# -gt 0 ] || { echo "usage: $0 [-b base] [-d dir] w1 w2 ..." >&2; exit 2; }
mkdir -p "$dir"
for id in "$@"; do
  path="$dir/$id"; branch="$base-$id"
  if [ -e "$path" ]; then echo "exists: $path (skipped)"; continue; fi
  git worktree add -q -b "$branch" "$path" "$base"
  echo "ready: $path on $branch"
done
git worktree list
