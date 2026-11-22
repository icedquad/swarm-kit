#!/usr/bin/env bash
# Merge an agent's branch into the current branch, the way the Cortana run did it:
#  - documentation conflicts (*.md, .gitignore) are resolved by keeping both sides
#  - generated reports (SCOREBOARD.md) keep ours (re-run the scoreboard after)
#  - code conflicts stop the merge and are listed for you (or hand them back to the agent)
#  - the test command runs at the end; nothing is pushed
# Usage: scripts/merge.sh <branch> [test command, default "npm test"]
set -uo pipefail
branch="${1:?usage: $0 <branch> [test cmd]}"; test_cmd="${2:-npm test}"
git merge --no-ff -q "$branch" -m "Merge $branch" 2>/dev/null
conflicts="$(git diff --name-only --diff-filter=U)"
if [ -n "$conflicts" ]; then
  code=""
  for f in $conflicts; do
    case "$f" in
      SCOREBOARD.md|*/results.json) git checkout --ours -- "$f" ;;
      *.md|.gitignore|.dockerignore) sed -i.bak '/^<<<<<<< /d;/^=======$/d;/^>>>>>>> /d' "$f" && rm -f "$f.bak" ;;
      *) code="$code $f" ;;
    esac
  done
  if [ -n "$code" ]; then
    echo "Code conflicts need a decision:$code"
    echo "Resolve them (or 'git merge --abort' and send the agent: 'merge <main> into your branch and resolve'), then rerun the tests."
    exit 1
  fi
  git add -A && git commit -qm "Merge $branch"
fi
echo "Merged $branch. Running: $test_cmd"
if eval "$test_cmd"; then echo "OK. Review, then push."; else echo "Tests failed after merging $branch. Fix small, or send the failing test names back to the agent."; exit 1; fi
