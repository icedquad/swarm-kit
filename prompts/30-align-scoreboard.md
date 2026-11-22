# Align the scoreboard after each merge (send to the W0 agent)

```
Next alignment pass in `{{W0_WORKTREE}}`: `git merge {{MAIN_BRANCH}}` (it now includes {{WHAT_MERGED}}). Align `scoreboard/contract.json` and the checks for {{GROUPS}} to the real routes (read their READMEs, tests and stand-ins), fix check bugs, and keep genuine product gaps failing. Keep the stand-in API stable (additive changes only). Commit, re-run, and report the new score and what changed in under 150 words, with the commit hash. Don't push.
```

Why: the referee is written before the code exists, so its route guesses drift. Each alignment pass usually raises the score 5–15 points without any product change. That's the referee catching up, not progress, so read the deltas accordingly.
