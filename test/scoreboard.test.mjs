// The scoreboard runner, tested end to end on a tiny fixture project (test/fixture/project).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanTree, scanHistory } from '../scoreboard/lib/secrets.mjs';
import { judge } from '../scoreboard/lib/design-gate.mjs';
import { startServer, get } from '../scoreboard/lib/http.mjs';
import { runCommand } from '../scoreboard/lib/command.mjs';
import { available } from '../scoreboard/lib/browser.mjs';

const KIT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RUN = path.join(KIT, 'scoreboard', 'run.mjs');
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const run = (cwd, ...a) => spawnSync(process.execPath, [path.join(cwd, 'scoreboard', 'run.mjs'), '--quiet', ...a], { cwd, encoding: 'utf8', timeout: 180000 });
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const results = dir => JSON.parse(read(dir, 'scoreboard/results.json'));
const byId = (r, id) => r.results.find(x => x.id === id);

/** A fresh copy of the fixture as its own git repo, with the scoreboard installed by --init. */
function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-fixture-'));
  fs.cpSync(path.join(KIT, 'test', 'fixture', 'project'), dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  const init = spawnSync(process.execPath, [RUN, '--init=' + dir], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  for (const f of fs.readdirSync(path.join(dir, 'extra-checks'))) fs.renameSync(path.join(dir, 'extra-checks', f), path.join(dir, 'scoreboard', 'checks', f));
  fs.rmdirSync(path.join(dir, 'extra-checks'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'fixture');
  return dir;
}

test('--init installs the runner, helpers, example checks and keeps an existing config', () => {
  const dir = project();
  for (const f of ['scoreboard/run.mjs', 'scoreboard/lib/core.mjs', 'scoreboard/lib/browser.py', 'scoreboard/README.md', 'scoreboard/checks/01-tests.mjs', 'scoreboard/checks/04-secrets.mjs']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.match(read(dir, 'scoreboard.config.mjs'), /Fixture/, 'the project config was not overwritten');
  assert.match(read(dir, '.gitignore'), /scoreboard\/shots\//);
});

test('a full run scores honestly, writes the report, and a second run reports the delta', async () => {
  const dir = project();
  const first = run(dir);
  assert.equal(first.status, 0, first.stderr);
  const r1 = results(dir), browser = (await available()).available;
  assert.equal(byId(r1, 'tests-pass').pass, true);
  assert.equal(byId(r1, 'server-starts').pass, true);
  assert.equal(byId(r1, 'unknown-page-404').pass, true);
  assert.equal(byId(r1, 'no-secrets-in-files').pass, true, byId(r1, 'no-secrets-in-files').reason);
  assert.equal(byId(r1, 'no-secrets-in-history').pass, true);
  assert.equal(byId(r1, 'plain-true').pass, true);
  assert.equal(byId(r1, 'feature-built').pass, false);
  assert.match(byId(r1, 'feature-built').reason, /not built yet/);
  assert.match(byId(r1, 'slow-thing').reason, /timed out after 1 s/);
  assert.match(byId(r1, 'crashing-check').reason, /crashed/);
  assert.match(byId(r1, 'no-verdict').reason, /no verdict/);
  // environment notes are listed but never counted
  assert.equal(byId(r1, 'needs-docker').env, true);
  assert.equal(r1.total, r1.results.filter(x => !x.env).length);
  assert.equal(r1.percent, Math.round(100 * r1.passed / r1.total));
  assert.equal(r1.delta, null);
  if (browser) {
    assert.equal(byId(r1, 'home-page-renders').pass, true, byId(r1, 'home-page-renders').reason);
    assert.ok(fs.existsSync(path.join(dir, 'scoreboard/shots/home-phone.png')) && fs.existsSync(path.join(dir, 'scoreboard/shots/home-desktop.png')));
    assert.deepEqual(byId(r1, 'home-page-renders').shots.sort(), ['scoreboard/shots/home-desktop.png', 'scoreboard/shots/home-phone.png']);
    assert.match(byId(r1, 'design-home-desktop').reason, /not yet reviewed/);
  } else assert.equal(byId(r1, 'home-page-renders').env, true);

  const md1 = read(dir, 'SCOREBOARD.md');
  assert.match(md1, new RegExp(`\\*\\*${r1.percent}% done: ${r1.passed} of ${r1.total} checks pass\\.\\*\\*`));
  for (const h of ['## By area', '## Top 10 to fix next', '## Environment notes (not counted in the score)', '## Every check']) assert.ok(md1.includes(h), h);
  assert.match(md1, /\| Works \| \d+ of \d+ \| \d+% \|/);
  assert.match(md1, /1\. \*\*.+\*\* \(.+\): .+`[\w-]+`/);
  assert.ok(md1.includes('- The container builds: no Docker on this machine'));
  assert.ok(!md1.includes('since last run'));

  // "build" the feature, give the design a passing review, run again
  fs.writeFileSync(path.join(dir, 'feature.on'), '');
  fs.writeFileSync(path.join(dir, 'scoreboard/design-scores.json'), JSON.stringify({ reviewed_at: new Date(Date.now() + 60000).toISOString(), screens: { 'home-desktop': { score: 9 } } }));
  const second = run(dir);
  const r2 = results(dir), md2 = read(dir, 'SCOREBOARD.md');
  assert.equal(byId(r2, 'feature-built').pass, true);
  assert.ok(r2.delta.fixed.includes('feature-built'));
  assert.deepEqual(r2.delta.broken, []);
  const gained = browser ? 2 : 1;
  assert.equal(r2.delta.change, gained);
  assert.equal(r2.passed, r1.passed + gained);
  assert.match(md2, new RegExp(`\\+${gained} since last run \\(${r1.percent}% → ${r2.percent}%\\): now passing: The feature answers`));
  assert.match(second.stderr, new RegExp(`\\+${gained} since last run`));

  // a regression is called out, in bold
  fs.rmSync(path.join(dir, 'feature.on'));
  run(dir);
  const r3 = results(dir);
  assert.deepEqual(r3.delta.broken, ['feature-built']);
  assert.match(read(dir, 'SCOREBOARD.md'), /−1 since last run .*\*\*now failing: The feature answers\*\*/);
});

test('--only runs a subset and leaves the report alone; --fail-under sets the exit code', () => {
  const dir = project();
  run(dir);
  const md = read(dir, 'SCOREBOARD.md'), full = read(dir, 'scoreboard/results.json');
  const part = run(dir, '--only=secrets');
  assert.equal(part.status, 0);
  assert.equal(read(dir, 'SCOREBOARD.md'), md);
  assert.equal(read(dir, 'scoreboard/results.json'), full);
  const p = JSON.parse(read(dir, 'scoreboard/results.partial.json'));
  assert.deepEqual(p.results.map(x => x.id), ['no-secrets-in-files', 'no-secrets-in-history']);
  assert.equal(p.partial, true);
  assert.equal(run(dir, '--only=secrets', '--fail-under=100').status, 0);
  assert.equal(run(dir, '--only=feature-built', '--fail-under=50').status, 1);
});

test('a broken check file counts as a failure instead of vanishing', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'scoreboard/checks/99-broken.mjs'), 'export default { id: "x", title: "X", run() {} }; this is not javascript');
  fs.writeFileSync(path.join(dir, 'scoreboard/checks/98-empty.mjs'), 'export const nothing = 1;');
  run(dir, '--only=');
  const r = results(dir);
  assert.equal(byId(r, 'scoreboard-load-99-broken-mjs').pass, false);
  assert.match(byId(r, 'scoreboard-load-98-empty-mjs').reason, /exports no checks/);
});

test('the runner can score a project from outside it (--root) and says so when there are no checks', () => {
  const dir = project();
  const out = spawnSync(process.execPath, [RUN, '--root=' + dir, '--quiet', '--only=tests-pass'], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /100%  1\/1 pass/);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-empty-'));
  const none = spawnSync(process.execPath, [RUN, '--root=' + empty], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--init/);
});

test('secrets: found in files and in history, by kind and place, never printed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-secrets-'));
  git(dir, 'init', '-q', '-b', 'main');
  const aws = 'AKIA' + 'ABCDEFGHIJKLMNOP', stripe = 'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';
  fs.writeFileSync(path.join(dir, 'ok.env.example'), 'API_TOKEN=your-token-goes-here-please\nSTRIPE_SECRET_KEY=sk_test_standin\nDB_PASSWORD=$DB_PASSWORD\n');
  fs.writeFileSync(path.join(dir, 'config.js'), `// settings\nconst key = "${aws}";\n`);
  fs.writeFileSync(path.join(dir, '.env'), `SESSION_SECRET=9f8e7d6c5b4a39281706f5e4d3c2b1a0\n`);
  fs.writeFileSync(path.join(dir, 'allowed.js'), `const fake = "${stripe}"; // scoreboard:allow-secret\n`);
  const t = await scanTree(dir);
  assert.deepEqual(t.hits.sort(), ['AWS access key in config.js:2', 'secret in settings form in .env:1']);
  assert.ok(!JSON.stringify(t).includes(aws));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'oops');
  fs.rmSync(path.join(dir, 'config.js')); fs.rmSync(path.join(dir, '.env'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'remove secrets');
  assert.deepEqual((await scanTree(dir)).hits, []);
  const h = await scanHistory(dir);
  assert.equal(h.commits, 2);
  assert.equal(h.hits.length, 2);
  assert.match(h.hits.join('|'), /AWS access key in config\.js \(commit [0-9a-f]+\)/);
  assert.deepEqual((await scanHistory(dir, { ignore: ['config.js', '.env'] })).hits, []);
});

test('design gate: unreviewed, low, stale and passing', () => {
  const now = Math.floor(Date.now() / 1000), at = s => new Date(s * 1000).toISOString();
  assert.match(judge({ scores: null, lastChange: now }, 'home').reason, /not yet reviewed/);
  assert.match(judge({ error: 'design-scores.json is not valid JSON' }, 'home').reason, /not valid JSON/);
  const low = judge({ scores: { reviewed_at: at(now), screens: { home: { score: 6, critique: 'Flat hierarchy.' } } }, lastChange: now - 10 }, 'home');
  assert.equal(low.pass, false); assert.equal(low.reason, '6/10: Flat hierarchy.');
  const stale = judge({ scores: { reviewed_at: at(now - 100), screens: { home: { score: 10 } } }, lastChange: now }, 'home');
  assert.equal(stale.pass, false); assert.equal(stale.stale, true); assert.match(stale.reason, /stale/);
  assert.equal(judge({ scores: { reviewed_at: at(now), screens: { home: 9 } }, lastChange: now - 10 }, 'home').pass, true);
  assert.equal(judge({ scores: { reviewed_at: at(now), screens: { home: 8 } }, lastChange: now - 10 }, 'home', { passAt: 8 }).pass, true);
});

test('helpers: a server on a random port, a command that fails, a server that never comes up', async () => {
  const srv = await startServer({ command: 'node server.mjs', cwd: path.join(KIT, 'test', 'fixture', 'project'), health: '/health' });
  assert.ok(srv.port >= 20000 && srv.port < 60000 && srv.port !== 8787 && srv.port !== 8790);
  assert.equal((await get(srv.base + '/health')).json.ok, true);
  await srv.stop();
  await assert.rejects(get(srv.base + '/health'), /did not answer/);
  await assert.rejects(startServer({ command: 'node -e "process.exit(3)"', waitSeconds: 3 }), /stopped right after starting/);
  const bad = await runCommand('echo boom >&2; exit 4');
  assert.equal(bad.ok, false); assert.equal(bad.code, 4); assert.match(bad.tail, /boom/);
  assert.equal((await runCommand('sleep 5', { timeout: 0.3 })).timedOut, true);
});
