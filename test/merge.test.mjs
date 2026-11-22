// scripts/merge-with-approval.sh end to end: a real git repo with the fixture scoreboard, and the Cortana stand-in as the rider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startStandin } from '../fixtures/cortana-standin.mjs';

const KIT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ID = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, ...ID } }).trim();
const sh = (cwd, env, ...args) => new Promise(ok => { const c = spawn('bash', [path.join(KIT, 'scripts', 'merge-with-approval.sh'), ...args], { cwd, env: { ...process.env, ...ID, CORTANA_URL: '', CORTANA_KEY: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.stdin.end(env.STDIN || ''); c.on('close', code => ok({ code, out })); });

/** The fixture project on `main`, plus a branch `main-w1` that builds the missing feature and `main-bad` whose tests fail. */
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-merge-'));
  fs.cpSync(path.join(KIT, 'fixtures', 'project'), dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  execFileSync(process.execPath, [path.join(KIT, 'scoreboard', 'run.mjs'), '--init=' + dir], { stdio: 'ignore' });
  fs.renameSync(path.join(dir, 'extra-checks', '10-extra.mjs'), path.join(dir, 'scoreboard', 'checks', '10-extra.mjs'));
  fs.rmSync(path.join(dir, 'extra-checks'), { recursive: true });
  fs.rmSync(path.join(dir, 'scoreboard', 'checks', '03-page.mjs')); // no browser needed here: keeps this test quick
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'fixture');
  git(dir, 'checkout', '-q', '-b', 'main-w1');
  fs.writeFileSync(path.join(dir, 'feature.on'), ''); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'Build the feature');
  git(dir, 'checkout', '-q', '-b', 'main-bad', 'main');
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "fixture", "private": true, "type": "module", "scripts": { "test": "echo 1 test failed; exit 1" } }\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'Break the tests');
  git(dir, 'checkout', '-q', 'main');
  return dir;
}

test('asks with the score before and after, and merges only on "Merge"', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const dir = repo(), env = { CORTANA_URL: s.url, CORTANA_KEY: s.key }, before = git(dir, 'rev-parse', 'HEAD');

  s.autoDecide = 'Hold';
  const held = await sh(dir, env, 'main-w1');
  assert.equal(held.code, 1, held.out);
  assert.match(held.out, /Held\. Nothing was merged\./);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.ok(!fs.existsSync(path.join(dir, 'feature.on')));
  const asked = [...s.approvals.values()][0];
  assert.match(asked.title, /^Merge main-w1\? score (\d+)%→(\d+)% \(\+(\d+)\), tests green$/);
  const [, x, y, z] = asked.title.match(/score (\d+)%→(\d+)% \(\+(\d+)\)/).map(Number);
  assert.ok(y > x); assert.equal(z, y - x);
  assert.deepEqual(asked.options.map(o => o.label), ['Merge', 'Hold']);
  assert.match(asked.detail, /Now passing: The feature answers\./);
  assert.match(asked.detail, /1 commits, 1 files changed\. Last: Build the feature/);
  assert.equal(asked.agent, 'orchestrator');
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1, 'the temporary copy is gone');

  s.autoDecide = 'Merge';
  const merged = await sh(dir, env, 'main-w1', '--agent', 'Rider');
  assert.equal(merged.code, 0, merged.out);
  assert.match(merged.out, /Merged main-w1 into main \(scoreboard \d+%\)\. Nothing was pushed/);
  assert.ok(fs.existsSync(path.join(dir, 'feature.on')));
  assert.equal(git(dir, 'merge-base', '--is-ancestor', 'main-w1', 'HEAD'), '');
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'scoreboard/results.json'), 'utf8')).percent, y);
  assert.equal(s.notifications.at(-1).title, 'Merged main-w1 into main');
  assert.equal([...s.approvals.values()].at(-1).agent, 'rider');

  const again = await sh(dir, env, 'main-w1');
  assert.equal(again.code, 0); assert.match(again.out, /already merged/);
});

test('failing tests are never put to the rider; no key, a dirty folder and --local are handled', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const dir = repo(), env = { CORTANA_URL: s.url, CORTANA_KEY: s.key }, before = git(dir, 'rev-parse', 'HEAD');
  s.autoDecide = 'Merge';
  const bad = await sh(dir, env, 'main-bad');
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /Not merged, and not asked: Tests failed after merging main-bad/);
  assert.equal(s.approvals.size, 0);
  assert.equal(s.notifications[0].title, 'Not merged: main-bad'); assert.equal(s.notifications[0].level, 'warning');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);

  const noKey = await sh(dir, {}, 'main-w1');
  assert.equal(noKey.code, 2); assert.match(noKey.out, /CORTANA_KEY is not set/);
  assert.equal((await sh(dir, env, 'no-such-branch')).code, 2);
  assert.equal((await sh(dir, env)).code, 2);

  fs.appendFileSync(path.join(dir, 'server.mjs'), '\n// edited\n');
  const dirty = await sh(dir, env, 'main-w1');
  assert.equal(dirty.code, 2); assert.match(dirty.out, /uncommitted changes/);
  git(dir, 'checkout', '--', 'server.mjs');

  const no = await sh(dir, { STDIN: 'nah\n' }, 'main-w1', '--local');
  assert.equal(no.code, 1); assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  const yes = await sh(dir, { STDIN: 'Merge\n' }, 'main-w1', '--local');
  assert.equal(yes.code, 0, yes.out); assert.ok(fs.existsSync(path.join(dir, 'feature.on')));
  assert.equal(s.approvals.size, 0, '--local never calls Cortana');
});
