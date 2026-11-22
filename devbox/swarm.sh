#!/usr/bin/env bash
# Launch a swarm: one headless Claude Code agent per prompt file, each in its own git worktree and tmux window.
# They keep running after you disconnect. Run this from the project's folder, as the unprivileged "swarm" user.
#
#   devbox/swarm.sh --prompts DIR [options] [id ...]
#
#   --prompts DIR        folder of prompt files: w1.md, w2.md, … One agent per file; the file name is the agent's id.
#                        (default: ./swarm-prompts)   Files starting with "_" are ignored.
#   id ...               launch only these (default: every prompt in the folder)
#   --base BRANCH        branch the worktrees start from (default: the current branch). Agent w1 works on BRANCH-w1.
#   --mode MODE          Claude Code permission mode: auto (default), acceptEdits, dontAsk, plan
#   --allow 'RULE'       pre-approve a tool rule, e.g. --allow 'Bash(npm test)'. Repeatable. Needed with acceptEdits/dontAsk.
#   --model NAME         model for every agent (default: your Claude Code default)
#   --max-budget-usd N   stop each agent when its estimated spend reaches N dollars
#   --max-turns N        stop each agent after N turns
#   --resume "MESSAGE"   continue the named agents' previous sessions with this message (after a usage-limit pause)
#   --dry-run            show what would run; start nothing
#   --no-push            don't push agents' branches to GitHub every 5 minutes (default: push, so the orchestrator can merge remotely)
#   --dangerously-skip-permissions
#                        turn OFF every permission check for these agents. Only on a machine with nothing else on it.
#                        Never the default; you must type this flag yourself each time.
#
# Watch: devbox/status.sh · tmux attach -t swarm (Ctrl-b then d to leave) · tail -f devbox/logs/<id>.log
# Stop:  devbox/stop.sh <id> | --all
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
prompts="./swarm-prompts"; base=""; mode="auto"; model=""; budget=""; turns=""; dry=0; skip=0; resume=""; allow=""; ids=()
while [ $# -gt 0 ]; do
  case "$1" in
    --prompts) prompts="${2:?--prompts needs a folder}"; shift 2 ;;
    --base) base="${2:?--base needs a branch}"; shift 2 ;;
    --mode) mode="${2:?--mode needs a value}"; shift 2 ;;
    --allow) allow="${allow:+$allow$'\n'}${2:?--allow needs a rule}"; shift 2 ;;
    --model) model="${2:?--model needs a name}"; shift 2 ;;
    --max-budget-usd) budget="${2:?--max-budget-usd needs a number}"; shift 2 ;;
    --max-turns) turns="${2:?--max-turns needs a number}"; shift 2 ;;
    --resume) resume="${2:?--resume needs a message}"; shift 2 ;;
    --dry-run) dry=1; shift ;;
    --no-push) nopush=1; shift ;;
    --dangerously-skip-permissions) skip=1; shift ;;
    -h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
    *) ids+=("$1"); shift ;;
  esac
done
case "$mode" in auto|acceptEdits|dontAsk|plan) ;; bypassPermissions) echo "To turn permission checks off you must pass --dangerously-skip-permissions yourself." >&2; exit 2 ;; *) echo "--mode must be auto, acceptEdits, dontAsk or plan" >&2; exit 2 ;; esac
if [ "$(id -u)" = 0 ] && [ "${SWARM_ALLOW_ROOT:-}" != 1 ]; then
  echo "Do not run agents as root. Switch to the swarm user first:  sudo -iu swarm" >&2; exit 2
fi
root="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "Run this from inside the project's git folder." >&2; exit 2; }
[ -d "$prompts" ] || { echo "No prompts folder at $prompts. Create it with one .md file per agent, or pass --prompts DIR." >&2; exit 2; }
prompts="$(cd "$prompts" && pwd)"; cd "$root"
base="${base:-$(git rev-parse --abbrev-ref HEAD)}"
wt_dir="${WT_DIR:-$(cd .. && pwd)/wt}"
CLAUDE="${CLAUDE_BIN:-claude}"
if [ "$dry" = 0 ]; then
  for tool in tmux node git; do command -v "$tool" >/dev/null || { echo "$tool is not installed. Run devbox/setup.sh first." >&2; exit 2; }; done
  command -v "$CLAUDE" >/dev/null || [ -x "$HOME/.local/bin/$CLAUDE" ] || { echo "Claude Code is not installed for this user. Run devbox/setup.sh first." >&2; exit 2; }
fi
if [ ${#ids[@]} -eq 0 ]; then
  while IFS= read -r f; do ids+=("$(basename "$f" .md)"); done < <(find "$prompts" -maxdepth 1 -name '*.md' ! -name '_*' | sort)
fi
[ ${#ids[@]} -gt 0 ] || { echo "No prompt files (*.md) in $prompts." >&2; exit 2; }

if [ "$skip" = 1 ]; then
  echo "WARNING: --dangerously-skip-permissions: these agents will run ANY command without checks."
  echo "         Other services live on this server. Prefer the default (auto mode)."
fi
mkdir -p "$LOG_DIR"
started=0
for raw in "${ids[@]}"; do
  id="$(slug "$raw")"; prompt="$prompts/$raw.md"; [ -f "$prompt" ] || prompt="$prompts/$id.md"
  [ -f "$prompt" ] || { echo "skip $raw: no prompt file $prompts/$raw.md" >&2; continue; }
  wt="$wt_dir/$id"; log="$LOG_DIR/$id.log"
  if is_running "$id"; then echo "skip $id: already running (devbox/stop.sh $id to stop it)"; continue; fi
  session_id=""; run_prompt="$prompt"
  if [ -n "$resume" ]; then
    session_id="$(node "$KIT/devbox/logview.mjs" --summary "$log" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).session_id||""))')"
    [ -n "$session_id" ] || { echo "skip $id: no earlier session found in $log to resume" >&2; continue; }
    run_prompt="$LOG_DIR/$id.resume.md"; [ "$dry" = 1 ] || printf '%s\n' "$resume" >"$run_prompt"
  fi
  cmd="$(printf 'env SWARM_MODE=%q SWARM_MODEL=%q SWARM_BUDGET=%q SWARM_TURNS=%q SWARM_ALLOW=%q SWARM_SKIP_PERMISSIONS=%q SWARM_RESUME=%q bash %q %q %q %q %q' \
    "$mode" "$model" "$budget" "$turns" "$allow" "$([ "$skip" = 1 ] && echo 1 || true)" "$session_id" "$KIT/devbox/agent.sh" "$id" "$wt" "$run_prompt" "$log")"
  if [ "$dry" = 1 ]; then
    echo "would start $id: worktree $wt on branch $base-$id, prompt $prompt, log $log"
    echo "  claude -p \"\$(cat $(basename "$run_prompt"))\" --output-format stream-json --verbose $([ "$skip" = 1 ] && echo --dangerously-skip-permissions || echo "--permission-mode $mode")${model:+ --model $model}${budget:+ --max-budget-usd $budget}${turns:+ --max-turns $turns}${session_id:+ --resume $session_id}"
    continue
  fi
  bash "$KIT/scripts/worktrees.sh" -b "$base" -d "$wt_dir" "$id" >/dev/null
  [ -d "$wt" ] || { echo "skip $id: could not create the worktree $wt" >&2; continue; }
  if has_session; then tmx new-window -d -t "=$SESSION:" -n "$id" "$cmd"; else tmx new-session -d -s "$SESSION" -n "$id" -x 200 -y 50 "$cmd"; fi
  echo "started $id  ($base-$id, log devbox/logs/$id.log)"; started=$((started + 1))
done
[ "$dry" = 1 ] && exit 0
# Agents' branches go to GitHub every 5 minutes (agents never push themselves; the orchestrator merges from there).
if [ "${nopush:-0}" != 1 ] && [ "$started" -gt 0 ] && ! tmx list-windows -t "=$SESSION" -F '#W' 2>/dev/null | grep -qx pusher; then
  tmx new-window -d -t "=$SESSION:" -n pusher "while true; do for d in \"$wt_dir\"/*/; do git -C \"\$d\" push -q origin HEAD 2>/dev/null; done; sleep 300; done"
  echo "pushing agents' branches to GitHub every 5 minutes (window \"pusher\"; --no-push to skip)"
fi
grep -qE "^CORTANA_KEY=.+" "$ENV_FILE" 2>/dev/null || echo "Note: no CORTANA_KEY in $ENV_FILE, so agents won't show up in Cortana. Add one before the next launch (agents read it at start)."
echo
echo "$started agent(s) running in tmux session \"$SESSION\". They keep going if you disconnect."
echo "  Status:  $KIT/devbox/status.sh"
echo "  Watch:   tmux attach -t $SESSION     (leave with Ctrl-b then d; do not press Ctrl-c)"
echo "  Stop:    $KIT/devbox/stop.sh <id>   or   $KIT/devbox/stop.sh --all"
