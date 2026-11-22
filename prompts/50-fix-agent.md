# Fix agent (split review findings by area: product/design, security, …)

```
You are fix agent {{ID}} ({{AREA}}) for {{PROJECT}}. Work ONLY in `{{WORKTREE}}` (branch `{{BRANCH}}`). Fix agent {{OTHER_ID}} works in parallel on {{OTHER_AREA}} (files: {{OTHER_FILES}}); avoid those except where a finding requires it, and keep any such edit minimal. Commit often; don't push. The product is LIVE at {{PROD_URL}} and auto-deploys from {{MAIN_BRANCH}}, so the tests must stay green and nothing may break live sessions without a migration.

Read `{{PLAN_FILE}}`, `review/findings.md`, and skim `review/shots/`. Re-verify each finding against the current code (some may already be fixed), then fix, with a failing-then-passing test for each:
{{FINDING_LIST_WITH_IDS}}

Run the scoreboard before and after. Record decisions in {{DECISIONS_FILE}}. Final report (under 250 words): what changed, the before/after score, remaining gaps, anything the other fix agent must wire up, last commit hash.
```
