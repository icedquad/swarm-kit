#!/usr/bin/env bash
# Merge an agent's branch only after the rider says "Merge" on Cortana (TV or phone).
#   1. makes a temporary copy of the current branch (a git worktree; your folder is not touched)
#   2. runs the scoreboard there (the score before), merges the branch with scripts/merge.sh (which runs the tests),
#      and runs the scoreboard again (the score after)
#   3. asks on Cortana: "Merge <branch>? score X%→Y% (+Z), tests green"  [Merge] [Hold]
#   4. on "Merge": moves the current branch to exactly the merge that was scored. Anything else: nothing changes.
# Nothing is pushed. If the tests fail or the merge conflicts, it does not ask; it tells you (and Cortana) why.
#
# Usage: scripts/merge-with-approval.sh <branch> [--agent NAME] [--test "npm test"] [--timeout SECONDS] [--local]
#   --agent NAME     who is asking, as shown on Cortana (default: orchestrator)
#   --test "CMD"     the test command (default: npm test)
#   --timeout N      stop waiting after N seconds (default: wait until the question expires, one day)
#   --local          ask in this terminal instead of on Cortana
# Needs CORTANA_KEY in the environment (Cortana Settings → Agent keys) unless --local. See inbox/README.md.
# Exit: 0 merged · 1 held, rejected, tests failed or conflict · 2 wrong usage · 3 no answer in time
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
branch=""; agent="orchestrator"; test_cmd="npm test"; timeout=""; local_ask=0
while [ $# -gt 0 ]; do
  case "$1" in
    --agent) agent="${2:?--agent needs a name}"; shift 2 ;;
    --test) test_cmd="${2:?--test needs a command}"; shift 2 ;;
    --timeout) timeout="${2:?--timeout needs seconds}"; shift 2 ;;
    --local) local_ask=1; shift ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) [ -z "$branch" ] || { echo "one branch at a time" >&2; exit 2; }; branch="$1"; shift ;;
  esac
done
[ -n "$branch" ] || { echo "usage: $0 <branch> [--agent NAME] [--test \"npm test\"] [--timeout SECONDS] [--local]" >&2; exit 2; }
root="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "Run this inside the project's git folder." >&2; exit 2; }
cd "$root"
base="$(git rev-parse --abbrev-ref HEAD)"
git rev-parse -q --verify "$branch^{commit}" >/dev/null || { echo "No such branch: $branch" >&2; exit 2; }
[ "$base" != "HEAD" ] || { echo "You are not on a branch. Switch to the branch you merge into first." >&2; exit 2; }
if git merge-base --is-ancestor "$branch" HEAD; then echo "$branch is already merged into $base. Nothing to do."; exit 0; fi
if ! git diff --quiet HEAD -- . ':(exclude)SCOREBOARD.md' ':(exclude)scoreboard/results.json'; then echo "$base has uncommitted changes. Commit them first, so the merge that is scored is the merge you get." >&2; exit 2; fi
if [ "$local_ask" = 0 ] && [ -z "${CORTANA_KEY:-}" ]; then
  echo "CORTANA_KEY is not set, so there is nobody to ask. Create a key in Cortana Settings → Agent keys and run:" >&2
  echo "  export CORTANA_KEY=csk_...     (or pass --local to answer in this terminal)" >&2; exit 2
fi
cortana() { node "$KIT/inbox/cortana.mjs" "$@"; }
tell() { [ "$local_ask" = 1 ] || cortana notify "$agent" "$1" --body "${2:-}" --level "${3:-info}" --quiet >/dev/null 2>&1 || true; }

start="$(git rev-parse HEAD)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/merge-check.XXXXXX")"; wt="$tmp/tree"; log="$tmp/merge.log"
cleanup() { git worktree remove --force "$wt" >/dev/null 2>&1; rm -rf "$tmp"; git worktree prune >/dev/null 2>&1; }
trap cleanup EXIT
git worktree add -q --detach "$wt" HEAD || { echo "Could not make a temporary copy of $base." >&2; exit 1; }

score() { # runs the scoreboard in the temporary copy; prints "percent passed total"
  if [ -n "${SCOREBOARD_CMD:-}" ]; then (cd "$wt" && eval "$SCOREBOARD_CMD") >>"$log" 2>&1
  elif [ -f "$wt/scoreboard/run.mjs" ]; then (cd "$wt" && node scoreboard/run.mjs --quiet) >>"$log" 2>&1
  else node "$KIT/scoreboard/run.mjs" --quiet --root="$wt" >>"$log" 2>&1; fi
  node -e 'try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.percent, r.passed, r.total); } catch { process.exit(1); }' "$wt/scoreboard/results.json"
}
have_scoreboard=1; [ -d "$wt/scoreboard/checks" ] || [ -n "${SCOREBOARD_CMD:-}" ] || have_scoreboard=0

before=""; after=""
if [ "$have_scoreboard" = 1 ]; then
  echo "Scoring $base as it is now…"
  rm -f "$wt/scoreboard/results.json"
  before="$(score)" || { echo "The scoreboard did not run on $base. Last lines:" >&2; tail -5 "$log" >&2; exit 1; }
  cp "$wt/scoreboard/results.json" "$tmp/before.json"
  git -C "$wt" checkout -q -- . 2>/dev/null; rm -f "$wt/scoreboard/results.json" "$wt/SCOREBOARD.md"; git -C "$wt" checkout -q -- . 2>/dev/null
else
  echo "This project has no scoreboard (scoreboard/checks/), so only the tests are checked."
fi

echo "Merging $branch into a temporary copy of $base and running: $test_cmd"
if ! (cd "$wt" && bash "$KIT/scripts/merge.sh" "$branch" "$test_cmd") >"$tmp/merge.out" 2>&1; then
  why="$(grep -m1 -E '^(Code conflicts|Tests failed)' "$tmp/merge.out" || tail -1 "$tmp/merge.out")"
  echo "Not merged, and not asked: $why" >&2; tail -15 "$tmp/merge.out" >&2
  tell "Not merged: $branch" "$why Send it back to the agent." warning
  exit 1
fi
merged="$(git -C "$wt" rev-parse HEAD)"

title="Merge $branch? tests green"; detail=""
if [ "$have_scoreboard" = 1 ]; then
  echo "Scoring the merge…"
  cp "$tmp/before.json" "$wt/scoreboard/results.json" # so the scoreboard reports what this merge changed
  after="$(score)" || { echo "The scoreboard did not run on the merge. Last lines:" >&2; tail -5 "$log" >&2; exit 1; }
  read -r bp bpass btotal <<<"$before"; read -r ap apass atotal <<<"$after"
  diff=$((ap - bp)); sign="+"; [ "$diff" -lt 0 ] && sign="−" && diff=$((-diff))
  title="Merge $branch? score ${bp}%→${ap}% (${sign}${diff}), tests green"
  detail="Checks passing: ${bpass} of ${btotal} → ${apass} of ${atotal}. $(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), d = r.delta || {}, t = id => (r.results.find(x => x.id === id) || {}).title || id, l = (a, n = 5) => a.slice(0, n).map(t).join("; ") + (a.length > n ? "; and " + (a.length - n) + " more" : ""); console.log([d.fixed?.length ? "Now passing: " + l(d.fixed) + "." : "", d.broken?.length ? "NOW FAILING: " + l(d.broken) + "." : "", d.added?.length ? d.added.length + " new checks." : ""].filter(Boolean).join(" "))' "$wt/scoreboard/results.json")"
fi
commits="$(git rev-list --count "$start..$branch")"; files="$(git diff --name-only "$start...$branch" | wc -l | tr -d ' ')"
detail="${detail}
${commits} commits, ${files} files changed. Last: $(git log -1 --format='%s' "$branch" | cut -c1-120)"
echo; echo "$title"; echo "$detail"; echo

if [ "$local_ask" = 1 ]; then
  printf 'Type Merge to merge, anything else to hold: '; read -r choice || choice=""; rc=0; [ "$choice" = "Merge" ] || rc=1
else
  echo "Asking on Cortana. Answer on the TV or your phone…"
  choice="$(cortana ask "$agent" "$title" --detail "$detail" --options "Merge,Hold" --wait ${timeout:+--timeout "$timeout"})"; rc=$?
fi
if [ "$choice" != "Merge" ]; then
  case "$rc" in
    3) echo "No answer in time. Nothing was merged."; exit 3 ;;
    1) echo "Held. Nothing was merged."; exit 1 ;;
    *) echo "Could not get an answer (code $rc). Nothing was merged." >&2; exit 1 ;;
  esac
fi

if [ "$(git rev-parse HEAD)" != "$start" ] || ! git merge -q --ff-only "$merged" 2>"$tmp/ff.err"; then
  echo "$base changed while you were deciding, so the merge that was scored no longer applies. Nothing was merged; run this again." >&2
  cat "$tmp/ff.err" >&2 2>/dev/null; exit 1
fi
if [ "$have_scoreboard" = 1 ] && [ -f "$wt/SCOREBOARD.md" ]; then
  cp "$wt/SCOREBOARD.md" SCOREBOARD.md; cp "$wt/scoreboard/results.json" scoreboard/results.json
  if git ls-files --error-unmatch SCOREBOARD.md >/dev/null 2>&1; then
    git add SCOREBOARD.md; git ls-files --error-unmatch scoreboard/results.json >/dev/null 2>&1 && git add scoreboard/results.json
    git diff --cached --quiet || git commit -qm "Scoreboard after merging $branch: ${after%% *}%"
  fi
fi
echo "Merged $branch into $base${after:+ (scoreboard ${after%% *}%)}. Nothing was pushed; review, then push."
tell "Merged $branch into $base" "${after:+Scoreboard now ${after%% *}%. }Not pushed yet." success
exit 0
