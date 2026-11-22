# The devbox: agents that keep working when your laptop is closed

Agents started on your laptop stop when it sleeps. The devbox runs them on your own Linux server instead, inside `tmux` (a program that keeps terminal sessions alive after you disconnect). You launch them, close the laptop, and check in from Cortana or by logging back in.

| Script | What it does |
|---|---|
| `setup.sh` | One time, as root: creates the `swarm` user and installs git, gh, tmux, Node 22 and Claude Code |
| `swarm.sh` | Launches one agent per prompt file, each in its own worktree, branch and tmux window |
| `status.sh` | One table: who is running, turns, spend, last activity, last words |
| `stop.sh` | Stops one agent or all of them. Work so far is kept |

## Safety first (read once)

Your server already runs other things (a Caddy site, services on ports 8787 and 8790). The devbox is built to stay out of their way:

- **A separate, unprivileged user.** Everything runs as `swarm`, which has no sudo rights. It cannot edit Caddy, systemd units or other users' files, whatever an agent tries.
- **Nothing listens on the network.** No ports are opened. When agents test a server they use a random port between 20000 and 60000 (the scoreboard helpers do this), never 8787, 8790, 80 or 443.
- **`setup.sh` only adds.** It installs missing packages, never upgrades or restarts anything, and never touches Caddy, systemd or the firewall. Node 22 goes into the `swarm` user's home folder, so the server's own Node is unchanged.
- **Permission checks stay on.** Agents run in Claude Code's `auto` mode: a safety classifier reviews actions instead of you. `swarm.sh` turns checks off only if you type `--dangerously-skip-permissions` yourself, every time. Do not use it on this server: it shares the machine with real services, and that mode gives no protection against an agent being tricked by text it reads.
- **Agents cannot push.** `git push` is blocked for every agent. Only you merge and push.
- **Keys live in one private file**, `~swarm/.swarm-env`, readable only by `swarm`. Never in the kit, a project, or a prompt.
- **An agent can still spend money and fill the disk.** Set `--max-budget-usd` on every launch, and look at `status.sh`.
- **Only clone projects you trust.** A headless agent loads a project's own Claude settings and hooks without asking.

What `swarm` *can* do: anything a normal user can, inside its own home folder, plus reach the internet. Treat it like a contractor with a desk, not a key to the building.

## One-time setup

You need: the server's address, and a login that can use `sudo` (on a Hetzner box that is usually `root`).

**1. Copy the kit to the server and run setup.** On your laptop:

```
scp -r ~/swarm-kit root@YOUR.SERVER.IP:/tmp/swarm-kit
ssh root@YOUR.SERVER.IP
```

Then on the server:

```
bash /tmp/swarm-kit/devbox/setup.sh --dry-run     # shows what it will do; changes nothing
bash /tmp/swarm-kit/devbox/setup.sh               # does it (add sudo in front if you are not root)
```

It is safe to run again; it skips what is already done.

**2. Become the swarm user.** Every later step is done as `swarm`:

```
sudo -iu swarm
```

**3. Sign Claude Code in.** Pick one:

- Run `claude`. It prints a link; open it on your laptop, sign in, and paste the code it shows back into the terminal. Then type `/exit`.
- Or, on your laptop, run `claude setup-token`, and put the token it prints into `~/.swarm-env` on the server as `CLAUDE_CODE_OAUTH_TOKEN=...`. This uses your Claude subscription and lasts a year.
- Or put an API key from platform.claude.com into `~/.swarm-env` as `ANTHROPIC_API_KEY=...` (pay per use).

**4. Sign GitHub in:**

```
gh auth login        # GitHub.com → HTTPS → "Login with a web browser"; enter the code on your laptop
gh auth setup-git
git config --global user.name  "Your Name"
git config --global user.email "you@users.noreply.github.com"
```

**5. Get the kit and your project:**

```
git clone <swarm-kit repository> ~/swarm-kit
mkdir -p ~/work && git clone <your project repository> ~/work/myproject
```

**6. Cortana inbox (do this before your first launch).** `nano ~/.swarm-env`, remove the `#` in front of `CORTANA_KEY=` and paste a key from Cortana Settings → Agent keys. Each agent then shows up on Cortana when it starts and finishes, with its spend.

## Launch a swarm

**1. Write one prompt file per agent** in the project, in a folder called `swarm-prompts/`. The file name is the agent's id: `w1.md`, `w2.md`, `fix-security.md`. Fill them from `prompts/20-workstream-agent.md`. (Files starting with `_` are ignored, handy for notes.)

**2. Preview, then launch**, from the project folder:

```
cd ~/work/myproject
~/swarm-kit/devbox/swarm.sh --dry-run
~/swarm-kit/devbox/swarm.sh --max-budget-usd 25
```

Each agent gets a worktree in `~/work/wt/<id>` on branch `<current branch>-<id>`, and starts working. You can now disconnect.

Useful options:

```
~/swarm-kit/devbox/swarm.sh w1 w3                       # only these two
~/swarm-kit/devbox/swarm.sh --model fable --max-turns 200
~/swarm-kit/devbox/swarm.sh --base cortana              # branch the worktrees from "cortana"
~/swarm-kit/devbox/swarm.sh --resume "Limits are back. Continue from where you stopped." w2
```

`--resume` continues an agent's earlier session with a new message, for example after a usage-limit pause.

**3. Check on them:**

```
~/swarm-kit/devbox/status.sh              # the table
tail -f ~/swarm-kit/devbox/logs/w1.log    # one agent's raw log (Ctrl-c stops watching, not the agent)
tmux attach -t swarm                      # watch live. Leave with Ctrl-b then d. Do NOT press Ctrl-c in there: it stops the agent
```

In tmux, `Ctrl-b` then `n` moves to the next agent's window.

**4. Stop:**

```
~/swarm-kit/devbox/stop.sh w2      # one agent
~/swarm-kit/devbox/stop.sh --all   # all of them
```

Their commits stay on their branches. When an agent finishes, its window closes by itself; its log and its line in `status.sh` remain.

**5. Merge** as each one finishes, from the project folder: `~/swarm-kit/scripts/merge-with-approval.sh <branch>` (asks you on Cortana) or `~/swarm-kit/scripts/merge.sh <branch>`.

## If something goes wrong

| You see | Do this |
|---|---|
| `Do not run agents as root` | `sudo -iu swarm`, then try again |
| An agent is `failed` right away | `tail -20 ~/swarm-kit/devbox/logs/<id>.log`. "Not logged in" means redo setup step 3 |
| Status says `[N actions refused]` | Auto mode blocked something. Usually fine. If the agent is stuck on it, name the command with `--allow 'Bash(the command)'` |
| Auto mode is not available on your plan or model | Launch with `--mode acceptEdits --allow 'Bash(npm test)' --allow 'Bash(node *)' --allow 'Bash(git *)'` |
| Usage limit reached | Wait for the reset, then `swarm.sh --resume "Continue." <id>` |
| `skip w1: already running` | It is. `stop.sh w1` first if you want to restart it |
| The server rebooted | tmux sessions do not survive a reboot. Run `swarm.sh --resume "The server restarted. Continue." ` for each agent |

## What `swarm.sh` runs, and where the flags come from

For each agent, inside its worktree:

```
claude -p "<the prompt file's text>" \
  --permission-mode auto --permission-prompts none \
  --output-format stream-json --verbose \
  --append-system-prompt "<who it is, where it works, never push, end with a report>" \
  --disallowedTools "Bash(git push)" "Bash(git push *)" \
  [--model …] [--max-budget-usd …] [--max-turns …] [--allowedTools …] [--resume <session id>]
```

Every flag is from Anthropic's documentation, read on 2026-11-22. Nothing here is guessed:

- `-p` / `--print` runs without the interactive screen and exits when done; exit code 0 means success. [Run Claude Code programmatically](https://code.claude.com/docs/en/headless), [CLI reference](https://code.claude.com/docs/en/cli-reference)
- `--permission-mode` accepts `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. `auto` is described as "Everything, with background safety checks", best for "Long tasks"; `dontAsk` denies anything that would prompt; `bypassPermissions` is for "Isolated containers and VMs only". A `-p` run with no mode set starts in Manual mode and denies whatever needs approval, which is why the mode is always passed. [Permission modes](https://code.claude.com/docs/en/permission-modes)
- `--permission-prompts none` is for runs where nobody can answer: anything that would have asked is denied and the agent is told not to retry. It needs Claude Code v2.1.259 or later, so `agent.sh` adds it only when `claude --help` lists it. [Headless: turn off permission prompts in unattended runs](https://code.claude.com/docs/en/headless)
- `--dangerously-skip-permissions` equals `--permission-mode bypassPermissions`, gives "no protection against prompt injection or unintended actions", and Claude Code refuses it under root or sudo. [Permission modes](https://code.claude.com/docs/en/permission-modes), [CLI reference](https://code.claude.com/docs/en/cli-reference)
- `--output-format stream-json --verbose` writes one JSON line per event; the last line is a `result` with the final text, the cost (`total_cost_usd`) and the session id. `status.sh` reads those. [Headless: stream responses](https://code.claude.com/docs/en/headless)
- `--allowedTools` and `--disallowedTools` take permission rules such as `Bash(git push *)`; a scoped deny rule blocks only matching calls. `--max-budget-usd` and `--max-turns` work in print mode only; the budget is Claude Code's own estimate and can overshoot a little. `--append-system-prompt`, `--model`, `--resume` are as described there. [CLI reference](https://code.claude.com/docs/en/cli-reference)
- Install command `curl -fsSL https://claude.ai/install.sh | bash`; it installs to `~/.local/bin/claude` and updates itself. Supported on Ubuntu 20.04 and later. [Advanced setup](https://code.claude.com/docs/en/setup)
- Sign-in: running `claude` and pasting the code works over SSH; `claude setup-token` makes a one-year token used through `CLAUDE_CODE_OAUTH_TOKEN`; `ANTHROPIC_API_KEY` is always used in `-p` mode when set. On Linux the login is stored in `~/.claude/.credentials.json`, readable only by that user. [Authentication](https://code.claude.com/docs/en/authentication)
- A `-p` run loads a project's hooks and MCP servers without a trust prompt, the reason for "only clone projects you trust". [Headless: bare mode](https://code.claude.com/docs/en/headless)

## Files

- `devbox/logs/<id>.log`: everything the agent printed, one JSON line per event (not committed).
- `devbox/logs/<id>.exit`: how it ended: `0` done, another number failed, `stopped` by you.
- `~/.swarm-env`: private keys, loaded by every agent.
- Settings for unusual cases: `SWARM_SESSION` (tmux session name, default `swarm`), `SWARM_LOG_DIR`, `WT_DIR` (where worktrees go), `CLAUDE_BIN`.
