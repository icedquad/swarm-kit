# Shared by swarm.sh, status.sh, stop.sh and agent.sh. Not run on its own.
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SESSION="${SWARM_SESSION:-swarm}"                 # the one tmux session these scripts ever touch
LOG_DIR="${SWARM_LOG_DIR:-$KIT/devbox/logs}"
ENV_FILE="${SWARM_ENV_FILE:-$HOME/.swarm-env}"    # optional private settings (CORTANA_KEY, an API key); see README
tmx() { if [ -n "${SWARM_TMUX_SOCKET:-}" ]; then tmux -L "$SWARM_TMUX_SOCKET" "$@"; else tmux "$@"; fi; }
has_session() { tmx has-session -t "=$SESSION" 2>/dev/null; }
windows() { has_session && tmx list-windows -t "=$SESSION" -F '#{window_name}' 2>/dev/null | grep -vx pusher; return 0; }  # agent windows (the branch pusher is not an agent)
is_running() { windows | grep -qxF -- "$1"; }
slug() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/^-+//; s/-+$//' | cut -c1-40; }
