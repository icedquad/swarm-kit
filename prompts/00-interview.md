# Interview (orchestrator ↔ rider), before any agent starts

Use multiple-choice questions in batches of up to 4. Every question has a recommended default so the rider can answer "all defaults". Ask for unknowns in plain words, never jargon. When the rider skips a question, take the default and say which default you took.

## Round 1: goal and authority
- What is "done", in founder terms? (e.g. "I would demo it to YC today without changing anything")
- Who is the customer, in one line?
- How much authority do agents and the orchestrator get? (merge to main freely if tests pass / branches only / merge + auto-deploy)
- What's the budget, in money and in usage? (go hard until the limit / about half / light) And the hard monthly cap on running costs once it is live (hosting, servers, APIs)?

## Round 2: product shape
- Must-have features vs nice-to-haves (multi-select)
- Platforms, integrations, pricing model
- Brand and name (check trademark conflicts and say so plainly)

## Round 3: constraints
- Stack rules (keep lean / allow dependencies)
- Things never to touch (production servers, live devices, other services)
- Legal owner, support channel, analytics, accessibility, language

## Round 4: the design bar
- References (e.g. Apple product pages, Linear, Teenage Engineering)
- Motion intensity, light or dark, sound
- Write the rider's own words about the bar into the plan verbatim

## Round 5: accounts and the human-only queue
- Which accounts exist (GitHub, host, payments, OAuth providers, domain registrar)?
- Spending cap and what may be bought without asking
- List every step only the rider can do: verification codes, payment confirmations, key pastes, browser pop-ups. Schedule them in one sitting with tabs pre-opened.

## Output
Write `<PROJECT>_PLAN.md` from `templates/PLAN.md.tmpl`, put the header from `templates/AGENTS.md.tmpl` at the top of the repo's `AGENTS.md`, create `BUDGET.md`, commit, and show the rider a 10-line summary before launching agents.
