#!/usr/bin/env bash
# Prepare a Linux server (Ubuntu 24.04) to run swarm agents while your laptop is closed.
# Safe to run more than once: every step checks first and skips what is already done.
#
#   sudo bash devbox/setup.sh             do it
#   sudo bash devbox/setup.sh --dry-run   only say what it would do
#   sudo bash devbox/setup.sh --user NAME use another user name (default: swarm)
#
# What it does:
#   1. creates an unprivileged user "swarm" (no sudo, no password login)
#   2. installs git, tmux, curl and gh (GitHub's command line) from Ubuntu's own packages, only if missing
#   3. installs Node 22 inside the swarm user's home folder (the server's own Node is not changed)
#   4. installs Claude Code for the swarm user with Anthropic's official installer
#   5. creates an empty private settings file ~swarm/.swarm-env (for keys you add yourself)
# What it never does: touch Caddy, systemd units, firewall rules, existing services or their ports (8787, 8790, 80, 443),
# upgrade existing packages, restart anything, or open a port. Nothing here listens on the network.
# There are no secrets in this script, and it asks for none.
set -euo pipefail
USER_NAME="swarm"; DRY=0; NODE_MAJOR=22
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --user) USER_NAME="${2:?--user needs a name}"; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
run() { if [ "$DRY" = 1 ]; then say "   would run: $*"; else "$@"; fi; }
as_user() { if [ "$DRY" = 1 ]; then say "   would run as $USER_NAME: $1"; else runuser -u "$USER_NAME" -- bash -lc "$1"; fi; }
user_has() { id "$USER_NAME" >/dev/null 2>&1 && runuser -u "$USER_NAME" -- bash -lc "$1" >/dev/null 2>&1; }

[ "$DRY" = 1 ] && say "DRY RUN: nothing is changed. Lines starting with \"would run\" are what a real run does; ignore the \"created\" and \"installed\" notes."
[[ "$USER_NAME" =~ ^[a-z_][a-z0-9_-]{0,30}$ ]] || { echo "Not a valid user name: $USER_NAME" >&2; exit 2; }
[ "$(uname -s)" = Linux ] || { echo "This script is for a Linux server (Ubuntu 24.04). On a Mac you do not need it." >&2; exit 2; }
if [ "$DRY" = 0 ] && [ "$(id -u)" != 0 ]; then echo "Run with sudo:  sudo bash devbox/setup.sh" >&2; exit 2; fi
command -v apt-get >/dev/null || { echo "This script needs apt (Ubuntu or Debian)." >&2; exit 2; }
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) echo "Unsupported processor: $(uname -m)" >&2; exit 2 ;; esac

step "1. User \"$USER_NAME\""
if id "$USER_NAME" >/dev/null 2>&1; then say "   already exists"
else run useradd --create-home --shell /bin/bash --comment "Swarm agents" "$USER_NAME"; say "   created (no sudo rights, no password; you reach it with: sudo -iu $USER_NAME)"; fi
if [ "$DRY" = 0 ] && id -nG "$USER_NAME" | tr ' ' '\n' | grep -qxE 'sudo|admin|wheel|docker'; then
  say "   WARNING: $USER_NAME is in a privileged group ($(id -nG "$USER_NAME")). Agents should not have that. Remove it with: gpasswd -d $USER_NAME <group>"
fi

step "2. System packages: git, tmux, curl, gh"
missing=()
for pkg in git tmux curl ca-certificates xz-utils gh; do dpkg -s "$pkg" >/dev/null 2>&1 || missing+=("$pkg"); done
if [ ${#missing[@]} -eq 0 ]; then say "   all present"
else
  say "   installing: ${missing[*]}  (new packages only; nothing is upgraded or restarted)"
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 NEEDRESTART_MODE=l
  run apt-get update -q
  run apt-get install -y -q --no-install-recommends --no-upgrade "${missing[@]}" || {
    say "   Could not install: ${missing[*]}. If only gh failed, follow https://github.com/cli/cli/blob/trunk/docs/install_linux.md and run this script again."; exit 1; }
fi

step "3. Node $NODE_MAJOR for $USER_NAME (in its home folder; the server's own Node stays as it is)"
if user_has "node -v | grep -qE '^v(2[2-9]|[3-9][0-9])\.'"; then say "   already there: $(runuser -u "$USER_NAME" -- bash -lc 'node -v')"
else
  as_user "set -euo pipefail
    mkdir -p ~/.local/bin ~/.local/lib && cd \"\$(mktemp -d)\"
    base=https://nodejs.org/dist/latest-v$NODE_MAJOR.x
    curl -fsSL \$base/SHASUMS256.txt -o SHASUMS256.txt
    file=\$(grep -oE 'node-v[0-9.]+-linux-$ARCH\.tar\.xz' SHASUMS256.txt | head -1)
    [ -n \"\$file\" ] || { echo 'Could not find a Node $NODE_MAJOR download for this machine' >&2; exit 1; }
    curl -fsSL \$base/\$file -o \$file
    grep \" \$file\$\" SHASUMS256.txt | sha256sum -c - >/dev/null || { echo 'Node download failed its checksum' >&2; exit 1; }
    tar -xJf \$file -C ~/.local/lib
    ln -sfn ~/.local/lib/\${file%.tar.xz} ~/.local/lib/node
    for b in node npm npx; do ln -sfn ~/.local/lib/node/bin/\$b ~/.local/bin/\$b; done"
  say "   installed"
fi

step "4. PATH for $USER_NAME"
line='export PATH="$HOME/.local/bin:$PATH"  # swarm-kit'
for rc in .profile .bashrc; do
  if user_has "grep -qF '# swarm-kit' ~/$rc"; then say "   ~/$rc already set"; else as_user "printf '%s\n' '$line' >> ~/$rc"; say "   added to ~/$rc"; fi
done

step "5. Claude Code for $USER_NAME (official installer: https://claude.ai/install.sh)"
if user_has "test -x ~/.local/bin/claude"; then say "   already there: $(runuser -u "$USER_NAME" -- bash -lc 'claude --version' 2>/dev/null || echo installed)"
else as_user "curl -fsSL https://claude.ai/install.sh | bash"; say "   installed"; fi

step "6. Private settings file ~$USER_NAME/.swarm-env"
if user_has "test -f ~/.swarm-env"; then say "   already exists (left as it is)"
else
  as_user "umask 077; cat > ~/.swarm-env <<'ENV'
# Private settings for swarm agents. Only the swarm user can read this file. Never copy it into a project.
# Remove the leading # from a line and fill it in. devbox/agent.sh loads this file for every agent.

# Cortana inbox (Cortana Settings -> Agent keys):
#CORTANA_KEY=
#CORTANA_URL=https://cortanatv.com

# Claude Code sign-in WITHOUT a browser on the server (pick at most one; not needed if you ran 'claude' and logged in):
#CLAUDE_CODE_OAUTH_TOKEN=
#ANTHROPIC_API_KEY=
ENV"
  say "   created (empty; you add keys yourself)"
fi

cat <<NEXT

== Done. What YOU do next (none of this can be automated, and none of it goes in a script):

  1. Become the swarm user:
       sudo -iu $USER_NAME

  2. Sign Claude Code in, one of:
       a) run   claude   and follow the link it prints (open it on your laptop, paste the code back). Then type /exit.
       b) or, on your laptop, run   claude setup-token   and put the token it prints into ~/.swarm-env as CLAUDE_CODE_OAUTH_TOKEN=...
       c) or put an API key from platform.claude.com into ~/.swarm-env as ANTHROPIC_API_KEY=...  (pay per use)

  3. Sign GitHub in (so agents' branches can be fetched and you can push):
       gh auth login          choose GitHub.com, HTTPS, "Login with a web browser", and enter the code on your laptop
       gh auth setup-git

  4. Tell git who is committing:
       git config --global user.name  "Your Name"
       git config --global user.email "you@users.noreply.github.com"

  5. Get the kit and your project (as the swarm user):
       git clone <the swarm-kit repository> ~/swarm-kit
       git clone <your project repository>  ~/work/<project>

  6. Optional, for the Cortana inbox: add CORTANA_KEY=csk_... to ~/.swarm-env   (edit with: nano ~/.swarm-env)

  Then see devbox/README.md, "Launch a swarm".
NEXT
