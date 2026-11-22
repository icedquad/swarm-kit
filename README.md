# swarm-kit

Fitz's kit for **swarm riding**: directing many AI coding agents in parallel toward a measurable goal, without writing code yourself. Read `PLAYBOOK.md` first.

## What's here
| Path | What it is |
|---|---|
| `PLAYBOOK.md` | The method, step by step, with the lessons from the Cortana run |
| `prompts/` | Copy-paste prompts: interview, scoreboard agent, workstream agent, scoreboard alignment, reviewer, fix agent, resume after a usage limit |
| `templates/` | `PLAN.md`, `AGENTS.md` header, `BUDGET.md` templates for a new project |
| `scoreboard/` | A generic plug-in scoreboard runner: drop checks in `checks/`, get `SCOREBOARD.md` |
| `scripts/` | `worktrees.sh` (one worktree per agent), `merge.sh` (merge, union doc conflicts, test), `status.sh` |
| `devbox/` | Running agents headless on your own server so they keep going while your laptop sleeps |
| `inbox/` | Agents report to Cortana (status, cost, "approve this merge?") so you can ride the swarm from the couch |

## Quick start on a new project
1. In Claude, run the `swarm-ride` skill (or paste `prompts/00-interview.md`) inside the project's repo.
2. It writes `<PROJECT>_PLAN.md` and adds the header from `templates/AGENTS.md.tmpl` to the repo's `AGENTS.md`.
3. Launch the scoreboard agent first (`prompts/10-scoreboard-agent.md`).
4. `scripts/worktrees.sh w1 w2 w3 …`, then one workstream agent per worktree (`prompts/20-workstream-agent.md`).
5. Merge with `scripts/merge.sh <branch>`; re-run `node scoreboard/run.mjs`.
6. Review (`prompts/40-reviewer.md`), fix (`prompts/50-fix-agent.md`), repeat until done.

Private. All rights reserved.
