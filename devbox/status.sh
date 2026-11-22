#!/usr/bin/env bash
# What every agent is doing: running or finished, turns, spend, when it last did something, and its last words.
# Usage: devbox/status.sh            (add "watch -n 10" in front to keep it on screen)
# For branches and commits per agent, run scripts/status.sh from the project folder.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
mapfile -t running < <(windows)
node "$KIT/devbox/logview.mjs" --status "$LOG_DIR" "${running[@]}"
