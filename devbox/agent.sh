#!/usr/bin/env bash
# Runs ONE agent to the end. swarm.sh starts this inside a tmux window; you do not run it yourself.
#   agent.sh <id> <worktree> <prompt file> <log file>
# Settings arrive as environment variables from swarm.sh: SWARM_MODE, SWARM_MODEL, SWARM_BUDGET, SWARM_TURNS,
# SWARM_ALLOW (one permission rule per line), SWARM_SKIP_PERMISSIONS=1, SWARM_RESUME=<session id>, CLAUDE_BIN.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
id="${1:?agent id}"; wt="${2:?worktree}"; prompt_file="${3:?prompt file}"; log="${4:?log file}"
exit_file="${LOG_DIR:?}/${id:?}.exit"
[ -f "$ENV_FILE" ] && { set -a; . "$ENV_FILE"; set +a; }   # private keys live here, never in the kit or the project
export PATH="$HOME/.local/bin:$PATH"
CLAUDE="${CLAUDE_BIN:-claude}"
cd "$wt" || { echo "worktree missing: $wt" | tee -a "$log"; echo 1 >"$exit_file"; exit 1; }
branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
cortana() { [ -n "${CORTANA_KEY:-}" ] && node "$KIT/inbox/cortana.mjs" "$@" --quiet >/dev/null 2>&1; return 0; }
summary() { node "$KIT/devbox/logview.mjs" --summary "$log" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o=JSON.parse(s);console.log(String(o[process.argv[1]]??""))})' "$1"; }

rules="You are agent \"$id\", running unattended on a server in the git worktree $wt on branch $branch. Nobody can answer questions or approve actions while you work, so decide from the plan and note your assumptions. Work only in this worktree. Commit often with clear messages. Never push, never merge into another branch, and never touch services, ports or files outside this worktree. End with a short final report: what you built, the last commit hash, gaps, and which shared files you touched."
args=(-p "$(cat "$prompt_file")" --output-format stream-json --verbose --append-system-prompt "$rules" --disallowedTools "Bash(git push)" "Bash(git push *)")
if [ "${SWARM_SKIP_PERMISSIONS:-}" = 1 ]; then args+=(--dangerously-skip-permissions)
else
  args+=(--permission-mode "${SWARM_MODE:-auto}")
  "$CLAUDE" --help 2>/dev/null | grep -q -- '--permission-prompts' && args+=(--permission-prompts none)
fi
[ -n "${SWARM_ALLOW:-}" ] && { mapfile -t allow <<<"$SWARM_ALLOW"; args+=(--allowedTools "${allow[@]}"); }
[ -n "${SWARM_MODEL:-}" ] && args+=(--model "$SWARM_MODEL")
[ -n "${SWARM_BUDGET:-}" ] && args+=(--max-budget-usd "$SWARM_BUDGET")
[ -n "${SWARM_TURNS:-}" ] && args+=(--max-turns "$SWARM_TURNS")
[ -n "${SWARM_RESUME:-}" ] && args+=(--resume "$SWARM_RESUME")

[ -e "$exit_file" ] && mv -f "$exit_file" "$exit_file.previous"
echo "== $(date -u +%FT%TZ) agent $id · $wt · branch $branch · $([ "${SWARM_SKIP_PERMISSIONS:-}" = 1 ] && echo 'ALL PERMISSION CHECKS OFF' || echo "mode ${SWARM_MODE:-auto}")${SWARM_RESUME:+ · resuming $SWARM_RESUME}" | tee -a "$log"
cortana report "$id" running "Started on $branch" --role "Swarm agent on the devbox"
( while sleep "${SWARM_HEARTBEAT_SECONDS:-300}"; do cortana report "$id" running "$(summary last_text | cut -c1-180)"; done ) & beat=$!
trap 'kill $beat 2>/dev/null' EXIT

"$CLAUDE" "${args[@]}" </dev/null 2>&1 | tee -a "$log" | node "$KIT/devbox/logview.mjs"
code="${PIPESTATUS[0]}"
kill "$beat" 2>/dev/null
[ -f "$exit_file" ] || echo "$code" >"$exit_file"     # stop.sh writes "stopped" first when you stop an agent
echo "== $(date -u +%FT%TZ) agent $id ended with code $code" | tee -a "$log"
cost="$(summary cost_usd)"; result="$(summary result | cut -c1-180)"
if [ "$code" = 0 ] && [ "$(summary is_error)" != true ]; then cortana report "$id" done "${result:-Finished}" ${cost:+--cost "$cost"}
else cortana report "$id" error "${result:-Stopped with code $code; see devbox/logs/$id.log}" ${cost:+--cost "$cost"}; fi
exit "$code"
