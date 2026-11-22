#!/usr/bin/env bash
# One-screen swarm status: each worktree's branch, commits ahead of base, last commit, dirty state.
# Usage: scripts/status.sh [base branch]
base="${1:-$(git rev-parse --abbrev-ref HEAD)}"
printf "%-28s %-26s %6s  %-5s %s\n" "WORKTREE" "BRANCH" "AHEAD" "DIRTY" "LAST COMMIT"
git worktree list --porcelain | awk '/^worktree /{print $2}' | while read -r wt; do
  br="$(git -C "$wt" rev-parse --abbrev-ref HEAD 2>/dev/null)"
  ahead="$(git rev-list --count "$base..$br" 2>/dev/null || echo -)"
  dirty="$([ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ] && echo yes || echo no)"
  last="$(git -C "$wt" log -1 --format='%cr: %s' 2>/dev/null | cut -c1-60)"
  printf "%-28s %-26s %6s  %-5s %s\n" "$(basename "$wt")" "$br" "$ahead" "$dirty" "$last"
done
[ -f SCOREBOARD.md ] && echo && grep -m1 -iE "overall|score" SCOREBOARD.md
