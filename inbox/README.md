# The inbox: Cortana

During a swarm run the rider's real job is answering decisions quickly. `inbox/cortana.mjs` puts those decisions, and each agent's status, on Cortana (the TV and your phone), so you do not have to watch terminals.

## Set up once

1. In Cortana: **Settings → Agent keys → New key**. Leave the default permissions (report and ask). Copy the key; it is shown once.
2. On the machine where agents run, add it to your shell profile (not to any file in a project):

```
export CORTANA_KEY=csk_...            # your key
export CORTANA_URL=https://cortanatv.com   # optional; this is the default
```

3. Check it: `node inbox/cortana.mjs me` prints your household and what the key may do.

Treat the key like a password. Anyone holding it can post to your TV and ask you questions, but cannot answer them: only a person on the TV or phone can.

## Commands

```
node inbox/cortana.mjs report w3-billing running "wiring checkout" --progress 40 --cost 0.42
node inbox/cortana.mjs report w3-billing done "Finished: 12 tests green"
node inbox/cortana.mjs notify orchestrator "Scoreboard at 70%" --body "+3 since last run" --level success
node inbox/cortana.mjs ask orchestrator "Merge cortana-w3?" --detail "14 files. Tests green." --options "Merge,Hold" --wait
```

- **report** shows the agent on the Agents screen: status (`running`, `idle`, `error`, `stuck`; `done` and `failed` also work), a one-line task, progress, spend. `--cost` is what was spent **since the last report**; Cortana adds them up.
- **ask** puts a question with buttons on the TV and phone. With `--wait` it waits for your answer and prints the choice (`Merge`). Without `--wait` it prints the question's id; `wait <id>` picks it up later. Questions expire after a day unless you pass `--expires SECONDS`. Add `--phone-only` when a guest with the TV remote should not be able to answer.
- **notify** shows a short message. No answer needed.

For scripts, the exit code tells the outcome of `ask --wait` and `wait`:

| Code | Meaning |
|---|---|
| 0 | answered with a yes-type or neutral choice (Merge, Approve, Ship, …) |
| 1 | answered with a no-type choice (Hold, Reject, Cancel, No, Stop, Skip, …) |
| 3 | expired, cancelled, or `--timeout` ran out |
| 2 / 4 | wrong usage or missing key / Cortana unreachable or refused |

"No-type" is Cortana's own rule: the buttons it colours red. When the exact choice matters, compare the printed text, as `scripts/merge-with-approval.sh` does.

## Merge only when you say so

```
scripts/merge-with-approval.sh cortana-w3
```

Run from the project folder, on the branch you merge into. It scores the project before and after a trial merge in a temporary copy, runs the tests, then asks on Cortana: **"Merge cortana-w3? score 62%→70% (+8), tests green"** with **Merge** and **Hold**. Only "Merge" merges, and what gets merged is exactly what was scored. If the tests fail or the merge conflicts, it does not ask: it tells you why and you send the branch back to its agent. Nothing is pushed. `--local` asks in the terminal instead.

## Telling agents to use it

Add to a workstream prompt:

> Report progress with `node <kit>/inbox/cortana.mjs report <your id> running "<what you are doing>" --progress <0-100>` at each milestone, and `… report <your id> done "<one-line result>"` at the end. If you need a decision only the rider can make, ask with `… ask <your id> "<question>" --options "A,B" --wait` and act on the printed answer. Never ask for something you can decide from the plan.

On the devbox this is automatic for start, finish and cost (`devbox/README.md`).

## How it talks to Cortana

Three calls from Cortana's developer API (`/developers/` on your Cortana), each with `Authorization: Bearer <key>`:

- `POST /api/v1/agents/:slug/heartbeat` `{status, task, progress, cost_usd, tokens_in, tokens_out, model}`
- `POST /api/v1/approvals` `{agent, title, detail, options, expires_in, phone_only, dedupe_key}`, then `GET /api/v1/approvals/:id?wait=25` (held open until you answer)
- `POST /api/v1/notifications` `{agent, title, body, level}`

Titles are cut to 140 characters and details to 2,000, Cortana's limits. A short network failure is retried, and a retried question is not asked twice.
