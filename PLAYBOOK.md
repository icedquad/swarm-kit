# Swarm-riding playbook

Written from the Cortana run (2026-11-21/22): one night, about 15 Fable agents, the scoreboard went from 22% to 70%+, and a live product at cortanatv.com. Based on Georgios Konstantopoulos, "Effective Swarm Riding for Engineers" (Paradigm, 2026-11-20), adapted for a rider who doesn't read code.

## What swarm riding is
One person directs many AI coding agents working in parallel toward an ambitious goal that can be measured. The rider doesn't write or review code. The rider:
1. **sets a target the agents can't fake** (the scoreboard),
2. **prepares the environment** (repo rules, cloud agents, keys),
3. **prompts for outcomes** ("get these checks passing"), not steps,
4. **runs the loop**: launch → watch the metric → merge what moves it → send a fresh reviewer → fix → repeat,
5. **answers decisions quickly** (the inbox), and stays out of the code.

## The loop (what actually worked)

### 0. Interview before anything (15–30 min)
Run `prompts/00-interview.md`. Ask in batches, multiple choice, every question with a default, so "all defaults" is a valid answer. Cover: customer, definition of done, budget, authority (merge? deploy?), constraints (stack, things never to touch), design bar, accounts and keys, and what needs a human (codes, payments, pastes). **Ask "what does done mean" in founder terms**, not feature terms.

### 1. Write the plan file
`templates/PLAN.md.tmpl` → `<PROJECT>_PLAN.md` in the repo. It **supersedes older repo rules where they conflict** and says so at the top of `AGENTS.md`. Sections: mission, fixed decisions table, architecture, workstreams with **file ownership**, a shared API/contract, scoreboard spec, orchestrator-only tasks, guardrails. Agents read it first; it is their only shared memory.

### 2. Build the referee first (W0)
`prompts/10-scoreboard-agent.md`. One agent builds `scoreboard/`: honest plain-English pass/fail checks grouped by "done" criteria, screenshots for anything visual, and a stand-in for every external service so tests never touch the network. **Unbuilt features show as FAIL, not skipped.** A low first score (22% here) is correct.

### 3. Foundation agent, then fan out
If the work has a shared spine (here: multi-tenant core), run **one** foundation agent first, in parallel with W0. It must leave documented **extension points** so later agents add modules instead of editing the same files. Then launch the parallel workstreams (`prompts/20-workstream-agent.md`), each in its own **git worktree and branch** (`scripts/worktrees.sh`).

### 4. Merge loop (the rider's main job)
For each finished agent: `scripts/merge.sh <branch>` merges it, unions doc conflicts, runs the tests. If tests break, the cause is almost always a shared test helper or a duplicated job/route; fix it small or hand it back to the agent with the failing test name. Push. Re-align the scoreboard to real routes after each merge (`prompts/30-align-scoreboard.md`); the score is only meaningful once the referee knows the real API.

### 5. Independent review
A **fresh** agent with no build context (`prompts/40-reviewer.md`) reviews as a skeptical investor, a security engineer and a design director. It writes ranked findings (Critical/High/Medium/Low) with exact locations and fixes. Here it found the two things that mattered most: the hero feature wasn't wired into the UI, and the demo didn't match the landing page. Nothing else would have caught those.

### 6. Fix rounds
Split the findings into 2–3 fix agents by area (`prompts/50-fix-agent.md`), merge, re-run the scoreboard and the reviewer. **Stop rule:** the scoreboard is near 100% and a fresh reviewer finds no Critical or High issues.

## Rules that earned their place
- **Plan file + file ownership** prevents most merge pain. Unavoidable shared files get "minimal edit, say so in your report".
- **Branches and tests stay on**, unlike the article's "push to master, no CI". A rider who can't read diffs needs the tests as the gate.
- **Agents never push.** Only the orchestrator merges and pushes; production auto-deploys from one branch.
- **Ask agents for a short final report**: what was built, the commit hash, gaps, and which shared files they touched. That report is your inbox item.
- **Re-check reports against reality.** Agents say "I believe this failure isn't mine". Merge and run the tests yourself.
- **Usage limits are real.** A big fan-out on a $100 plan hit the 5-hour cap mid-run. Paused agents resume by message (`prompts/60-resume.md`). Budget the fan-out; launch the critical path first.
- **Humans-only steps:** verification codes, payment confirmations, API key pastes, browser pop-ups. Batch them into one list at the start of each session and keep the tabs ready so each takes seconds.
- **External changes happen.** A security bot merged a PR into the branch mid-run. Fetch before pushing and review anything you didn't launch.
- **Wire the inbox before the first launch, not after.** Agents read their settings once at start; a key added mid-round doesn't reach them. A rider who isn't an engineer should never be told to watch a terminal. Their whole view is Cortana (or any inbox) plus push notifications. Put `CORTANA_KEY` in `~/.swarm-env` during setup.
- **Make the agents' work reachable without the rider.** On a devbox the orchestrator usually can't SSH in. A small loop that pushes each worktree's branch to GitHub every few minutes lets the orchestrator merge, test and deploy remotely.
- **Overlap review and building.** Don't wait for every agent to finish: point an early reviewer at the areas no agent is touching, and start a fix agent on its findings while the others finish. This cut Cortana's round 3 roughly in half.
- **Review against the real product, signed in.** The rider found a bug no reviewer had: the demo showed a signed-in visitor their own empty account. Reviewers should test both signed-in and signed-out, and the rider's first real use is itself a review pass.
- **Copy must match reality.** The most damaging findings late in the project were promises the product didn't keep ("live package tracking" while it was switched off, a sample payload that didn't match the API). Make "every claim on the site is true today" a reviewer checklist item.
- **Set spending caps at the provider, not just in the plan.** Usage-billed services get hard limits in their own dashboards (Railway usage limits, an API spend cap in code), recorded in `BUDGET.md`, so the worst case is known.
- **Design bar must be explicit.** "Apple product pages" plus "screenshot every screen, critique harshly, three polish passes" produced far better work than "make it nice". Two agents designing in parallel will diverge; assign one owner of the design tokens or plan a unification pass.

## Tools
The kit turns the loop above into four commands. Each folder has a README written for a non-engineer.

- **Scoreboard** (`scoreboard/`). `node scoreboard/run.mjs` runs every check and writes `SCOREBOARD.md`, including "+3 since last run: …". Put it into a project with `--init`. You say what must be true; an agent writes the check. Environment notes (no Docker, no Chrome) are listed apart and never counted.
- **Devbox** (`devbox/`). `swarm.sh` launches one headless agent per prompt file on your own server, each in its own worktree and tmux window, as an unprivileged user with permission checks on. They keep working with your laptop closed. `status.sh` shows them; `stop.sh` stops them.
- **Inbox** (`inbox/cortana.mjs`). Agents `report` status and cost to Cortana; anything that needs you becomes an `ask` with buttons on the TV and phone. This is step 5 of the rider's job ("answer decisions quickly") without watching terminals.
- **Merge with approval** (`scripts/merge-with-approval.sh <branch>`). Scores a trial merge, runs the tests, and asks you on Cortana: "Merge <branch>? score X%→Y% (+Z), tests green". Only "Merge" merges. Failing tests are never put to you; they go back to the agent.

Still yours alone: the plan, the design bar, the human-only steps, and pushing.

## Roles (Cortana run, for reference)
W0 scoreboard · W1 core · W2 agents/MCP · W3 integrations · W4 growth · W5 billing · W6 website · W7 app UI · W8 packaging/docs · R reviewer · F1 product/design fixes · F2 security fixes.

## The rider's checklist per session
1. `git fetch`; read the latest `SCOREBOARD.md` and open findings.
2. Pick the 2–6 highest-value failing areas → one agent each (worktree + prompt).
3. Clear the human-only queue (codes, pastes) in one sitting.
4. Merge as reports arrive (`scripts/merge-with-approval.sh`); re-run the scoreboard after each.
5. When the score plateaus, run the reviewer; then the fix round.
6. Update the plan file's decisions table with anything you decided.
