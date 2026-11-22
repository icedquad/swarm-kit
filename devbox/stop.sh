#!/usr/bin/env bash
# Stop agents. Their work so far stays in their worktrees and branches; nothing is deleted.
# Usage: devbox/stop.sh <id> [id ...]     stop these agents
#        devbox/stop.sh --all             stop every agent and close the tmux session "swarm"
# Only the tmux session created by swarm.sh is touched: no other program or service on the machine.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ $# -gt 0 ] || { echo "usage: $0 <id> [id ...] | --all" >&2; exit 2; }
[ -f "$ENV_FILE" ] && { set -a; . "$ENV_FILE"; set +a; }
has_session || { echo "No agents are running (no tmux session \"$SESSION\")."; exit 0; }
if [ "$1" = "--all" ]; then mapfile -t ids < <(windows); else ids=("$@"); fi
for raw in "${ids[@]}"; do
  id="$(slug "$raw")"
  if ! is_running "$id"; then echo "$id is not running"; continue; fi
  echo stopped >"$LOG_DIR/$id.exit"
  tmx send-keys -t "=$SESSION:=$id" C-c 2>/dev/null     # asks Claude Code to end its turn cleanly
  for _ in 1 2 3 4 5 6 7 8 9 10; do is_running "$id" || break; sleep 1; done
  is_running "$id" && tmx kill-window -t "=$SESSION:=$id" 2>/dev/null
  [ -n "${CORTANA_KEY:-}" ] && node "$KIT/inbox/cortana.mjs" report "$id" idle "Stopped by the rider" --quiet >/dev/null 2>&1
  echo "stopped $id (its work is in its worktree; log: devbox/logs/$id.log)"
done
[ "$1" = "--all" ] && has_session && tmx kill-session -t "=$SESSION" 2>/dev/null
exit 0
