# Resume an agent after a usage limit (send as a message to the same agent)

```
The usage limit has reset. Continue exactly where you stopped; commit what you have first. Since you paused, {{MAIN_BRANCH}} gained: {{WHAT_CHANGED}}. When you reach a clean point, `git merge {{MAIN_BRANCH}}` in your worktree, resolve conflicts keeping both sides' intent, then finish your brief and report as originally specified.
```

Notes:
- Message the paused agent; don't start a new one. Its context and worktree are intact.
- Tell it what changed on main, so it doesn't build against stale assumptions.
