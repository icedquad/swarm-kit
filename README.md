# swarm-kit

Fitz's kit for **swarm riding**: directing many AI coding agents in parallel toward a measurable goal, without writing code yourself. Read `PLAYBOOK.md` first.

## What's here
| Path | What it is |
|---|---|
| `PLAYBOOK.md` | The method, step by step, with the lessons from the Cortana run |
| `prompts/` | Copy-paste prompts: interview, scoreboard agent, workstream agent, scoreboard alignment, reviewer, fix agent, resume after a usage limit |
| `templates/` | `PLAN.md`, `AGENTS.md` header, `BUDGET.md` templates for a new project |
| `scoreboard/` | The referee. A runner that turns plain-English checks into `SCOREBOARD.md`: overall %, % per area, top 10 to fix, and what changed since the last run. Start at `scoreboard/README.md` |
| `scripts/` | `worktrees.sh` (one worktree per agent), `merge.sh` (merge, union doc conflicts, test), `merge-with-approval.sh` (asks you on Cortana first), `status.sh` |
| `devbox/` | Agents on your own server, so they keep going while your laptop sleeps: `setup.sh`, `swarm.sh`, `status.sh`, `stop.sh`. Start at `devbox/README.md` |
| `inbox/` | `cortana.mjs`: agents report status and cost to Cortana and ask you questions ("Merge w3?") that you answer from the TV or phone. Start at `inbox/README.md` |
| `test/` | Tests for the kit itself: `npm test` |

## Quick start on a new project
1. In Claude, run the `swarm-ride` skill (or paste `prompts/00-interview.md`) inside the project's repo.
2. It writes `<PROJECT>_PLAN.md` and adds the header from `templates/AGENTS.md.tmpl` to the repo's `AGENTS.md`.
3. Put the scoreboard in: `node ~/swarm-kit/scoreboard/run.mjs --init`, then launch the scoreboard agent (`prompts/10-scoreboard-agent.md`).
4. `scripts/worktrees.sh w1 w2 w3 …`, then one workstream agent per worktree (`prompts/20-workstream-agent.md`). On the devbox, `devbox/swarm.sh` does both from a folder of prompt files.
5. Merge with `scripts/merge-with-approval.sh <branch>` (or `scripts/merge.sh <branch>`); re-run `node scoreboard/run.mjs`.
6. Review (`prompts/40-reviewer.md`), fix (`prompts/50-fix-agent.md`), repeat until done.

## The tools in one line each
```
node scoreboard/run.mjs                                  # score the project → SCOREBOARD.md
~/swarm-kit/devbox/swarm.sh --max-budget-usd 25          # launch one agent per file in ./swarm-prompts, on the server
~/swarm-kit/devbox/status.sh                             # who is running, spend, last words
node ~/swarm-kit/inbox/cortana.mjs ask me "Ship it?" --options "Ship,Hold" --wait    # a question on your TV and phone
~/swarm-kit/scripts/merge-with-approval.sh main-w1       # "Merge main-w1? score 62%→70% (+8), tests green"
```
Needs Node 22+ and bash. No npm packages, no build step.

Private. All rights reserved.

## Past runs
- [Cortana, Nov 2026](runs/cortana-2026-11.md): consumer TV app taken from personal tool to demo-ready in two days; what worked and what didn’t.
