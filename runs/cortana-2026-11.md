# Run report: Cortana (Nov 21–22, 2026)

**Rider:** Fitz (not an engineer). **Orchestrator:** Claude. **Agents:** Fable 5.2 workers and reviewers.
**Goal:** turn Battle Station (a personal LG TV dashboard) into Cortana, a consumer smart-TV command center for people who run AI agents, at a level a founder would demo to a16z speedrun or YC without changes. A second goal was to leave behind reusable swarm infrastructure.

## Outcome
- **Shipped:** https://cortanatv.com (Railway, auto-deploys from `cortana`), the LG TV app (installed on Fitz's TV, paired; he is user #1), the phone web app, an MCP server, REST API with webhooks, admin, waitlist with beta codes, and an X follower claim.
- **Final independent ship check:** one blocker (a CSS line), fixed and verified live. Every screen scores 8–9/10 from a reviewer who built none of it. 251 tests pass.
- **Cost:** $16 spent of a $200 build budget. Running costs are about $25/mo, under a $100/mo hard cap enforced at each provider.
- **Time:** about 30 hours of wall clock across two days, including a planning interview and overnight pauses.

## Rounds
| Round | Agents | What it did |
|---|---|---|
| Interview | — | Two interview passes; plan file (`CORTANA_PLAN.md`) supersedes the old AGENTS.md |
| W0–W9 | 10 workstreams | Scoreboard first, then core, agents/MCP, integrations, growth, billing, site, app UI, packaging |
| R1 → F1/F2 | 1 reviewer, 2 fixers | Two criticals (agent data missing on TV, hero ≠ demo) plus security |
| R2 | 1 reviewer | "Close": 3 High (account pre-hijack, recovery link, empty first-run) |
| Round 3 | s1, d1 on the **devbox** (launched by Fitz), early reviewer R3a, fixer f1 | Highs fixed; R3a's copy/reality gaps fixed; review overlapped with building |
| R3 → g1/g2 | 1 reviewer, 2 fixers | The pre-hijack fix wiped legitimate users (caught and fixed); design pass to 8.5+ |
| R4 | 1 reviewer | Ship check: one CSS blocker, fixed by the orchestrator |

## What worked
- **Interview, then a plan file with decisions recorded as they're made.** The plan stayed the source of truth across two context resets.
- **Independent reviewers every round.** Each found real problems the builders missed, including one introduced by the previous round's fix (R3 H1).
- **Overlapping review with building** (an early reviewer on untouched areas) cut round 3 roughly in half.
- **Tests as the merge gate.** Growing from 78 to 251 tests, no merge went red in production.
- **Provider-level caps.** The money stayed predictable.

## What didn't
- **The rider was asked to watch a terminal.** Wrong for a non-engineer. Fixed mid-run: agent progress went into Cortana, and the kit now insists the inbox be wired before launch.
- **Devbox setup friction:** SSH key mismatch, a rebuild, and pasted commands swallowed by the shell. Next time: check the rider's public key first and give one command per paste.
- **Self-graded design scores** inflated progress until a reviewer-only design gate was added (R2 M7).
- **Copy drift:** the site promised features that were off (live tracking). This is now a reviewer checklist item.

## For next time (now in the kit)
Inbox wired before the first launch · agents' branches auto-pushed · early reviewer on untouched areas · reviewers test signed-in and signed-out · "every claim on the site is true today" · monthly cap set at each provider.

## Open after ship (not blocking)
R4 lows (toast icon, a recovery-link bounce for accounts with no household, three stale scoreboard checks); off-site backups need a `BACKUP_PUT_URL`; Google verification before a public launch (100-user cap and an "unverified app" warning until then); speedrun pack deferred by Fitz.
