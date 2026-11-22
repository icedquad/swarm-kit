# The scoreboard

The scoreboard is the referee for a swarm run. It is a list of plain-English checks ("A new user can sign up", "The home page loads on a phone") that a program runs against the real product. One command produces one honest number:

```
node scoreboard/run.mjs
```

That writes `SCOREBOARD.md` at the top of the project: the overall percentage, a score per area, the top 10 things to fix next, and what changed since the last run ("+3 since last run: …"). You read that file. Agents read it too, and their job is to make the number go up without cheating.

## The rule

A check passes only when the behaviour really works. Something that is not built yet is a **FAIL** with a one-line reason, never a skip. So the first score is low, and that is correct.

The only thing kept out of the score is an **environment note**: something the machine running the checks is missing (no Docker, no Chrome). Notes are listed in their own section so they cannot hide a real failure or flatter the number.

Never let an agent weaken a check to make it pass. If a check is wrong, the agent fixes the check and says so in its report.

## What a check is

One small file in `scoreboard/checks/`. It has four parts:

| Part | Meaning | Example |
|---|---|---|
| `id` | a short name that never changes | `signup-works` |
| `group` | the area of the report it belongs to | `Accounts` |
| `title` | one sentence you could read out loud | `A new user can sign up with an email` |
| `run` | the code that tries it and answers pass or fail, with the reason | (an agent writes this) |

You never write `run` yourself. You decide **what must be true** and an agent turns it into checks.

## Put the scoreboard into a project

From the project's folder (the path is wherever this kit lives on your machine):

```
node ~/swarm-kit/scoreboard/run.mjs --init
```

This copies the runner, the helpers and four example checks into `scoreboard/`, and creates `scoreboard.config.mjs` (the settings: the project's name, the order of the areas, and the command that starts the product). Then hand the rest to the scoreboard agent with `prompts/10-scoreboard-agent.md`.

## How to ask an agent to add a check

Say what must be true, in your own words, and which area it belongs to. Copy and adapt:

> Add scoreboard checks for these, in the group "Accounts". Read `scoreboard/README.md` first and follow the example checks.
> 1. A new user can sign up with an email and a password.
> 2. A wrong password is refused, with a message that does not say whether the email exists.
> 3. Signing out really ends the session.
>
> Each check must exercise the real running product, not read the code. If the feature is not built, the check must FAIL with a clear reason. Do not change the product to make a check pass; that is another agent's job. Run `node scoreboard/run.mjs --only=accounts` and show me the lines for your new checks.

For how something **looks**, ask for a screenshot check plus the design gate (below). For anything that talks to an outside service (payments, Google, email), ask for a **stand-in**: a small local fake of that service, so checks never touch the real one.

## Commands

```
node scoreboard/run.mjs                  # everything; rewrites SCOREBOARD.md and scoreboard/results.json
node scoreboard/run.mjs --only=accounts  # only checks whose id, group or title contains the text; the report is left alone
node scoreboard/run.mjs --fail-under=80  # also exit with an error when the score is under 80% (for scripts)
node scoreboard/run.mjs --quiet          # no line per check
node ~/swarm-kit/scoreboard/run.mjs --root=/path/to/project   # score a project without copying the runner into it
```

Needs Node 22 or newer. Screenshot checks also need `python3` with Playwright and Chrome; without them they become environment notes. No npm packages.

## What comes out

- `SCOREBOARD.md`: the report for people. Commit it, so the history of the score is in git.
- `scoreboard/results.json`: the same for scripts (`percent`, `passed`, `total`, `groups`, `delta`, every result). `scripts/merge-with-approval.sh` reads it.
- `scoreboard/shots/*.png`: screenshots, re-created on every run, not committed.
- `scoreboard/results.partial.json`: the result of the last `--only` run.

---

## For the agent writing checks

A check file exports one check or a list:

```js
import { post, need } from '../lib/http.mjs';
import { pass, must } from '../lib/core.mjs';

export default [
  { id: 'signup-works', group: 'Accounts', title: 'A new user can sign up with an email',
    async run(ctx) {
      const srv = await ctx.server();                       // the product, started once on a random port
      const r = need(await post(srv.base + '/api/signup', { email: 'a@example.com', password: 'correct horse' }), 'Sign-up');
      must(r.json?.user?.email === 'a@example.com', 'sign-up answered but returned no user');
      return pass('account created and returned');
    } },
];
```

`run(ctx)` returns `{ pass: true|false, reason, shots? }`, or `{ env: true, reason }` for an environment note. Throwing `new Fail('why')` (or `must(condition, 'why')`) fails the check with that reason; any other exception fails it as "the check crashed". Reasons are for a non-engineer: say what a person would see, not a stack trace.

Optional fields on a check: `timeout` (seconds; default from the settings, 60), `serial: true` (never run alongside others), `late: true` (run after everything else, for checks that read what earlier ones left behind).

`ctx` gives you:

| | |
|---|---|
| `ctx.root`, `ctx.shots`, `ctx.config` | project folder, screenshot folder, the settings file |
| `ctx.server()` | the shared server from `server.command` in the settings: `{ base, port, log(), stop() }` |
| `ctx.startServer({ env, command })` | a private copy, for restart tests or different settings; stopped for you at the end |
| `ctx.run('npm test')` | run a shell command in the project: `{ ok, code, out, err, tail }` |
| `ctx.pass`, `ctx.fail`, `ctx.env`, `ctx.must`, `ctx.Fail`, `ctx.until`, `ctx.sleep` | the same helpers as `lib/core.mjs` |
| `ctx.http`, `ctx.browser`, `ctx.secrets`, `ctx.command`, `ctx.designGate` | the helper libraries, if you prefer not to import them |

Helpers in `scoreboard/lib/`:

- `command.mjs`: `commandCheck({ id, group, title, command })` makes a whole check that passes when the command exits 0. `runCommand(cmd)` for use inside a check.
- `http.mjs`: `startServer({ command, health, env })` starts a command on a random free port between 20000 and 60000 and waits for the health path. `get`, `post`, `put`, `del`, `request` return `{ status, ok, json, text, headers }`. `need(response, 'what')` fails with a readable reason; 404 and 405 read as "not built yet".
- `browser.mjs` (with `browser.py`): `inspect(url, { name, shotsDir: ctx.shots, viewports: [VIEWPORTS.phone, VIEWPORTS.desktop] })` opens the page in headless Chrome and returns, per viewport, the screenshot path, script errors, failed requests, `lcp_ms` (time until the main content shows), `cls` (how much the layout jumps) and whether the page scrolls sideways. `problems(result, { lcpMs, cls })` turns that into plain-English complaints. If `result.unavailable`, return `env(...)`. Screenshots are named `<name>-<viewport>.png`.
- `secrets.mjs`: `scanTree(root)` and `scanHistory(root)` look for about a dozen kinds of credential in the files and in every commit. They report the kind and the place, never the secret.
- `design-gate.mjs`: `designChecks({ group, screens: { 'home-desktop': 'Home page (desktop)' }, sourcePaths: ['site'] })` makes one check per key screen. A fresh design-review agent looks at `scoreboard/shots/` and writes `scoreboard/design-scores.json` (format in `scoreboard/design-input.md`, which the run writes). A screen passes at 9/10; a score older than the last commit touching `sourcePaths` is **stale** and fails, so a redesign always needs a new review.

The four examples (`scoreboard/examples/`, copied to `checks/` by `--init`): the tests pass, the server starts, the home page renders cleanly on phone and desktop, no secrets in files or history.

Rules: exercise the running product, not the source code. Use a stand-in for every outside service. Keep each check independent (its own user, its own data). Keep a full run under a few minutes.
