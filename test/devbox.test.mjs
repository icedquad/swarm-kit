// devbox/swarm.sh, status.sh and stop.sh with a pretend `claude` (fixtures/bin/claude) on a private tmux server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startStandin } from '../fixtures/cortana-standin.mjs';
import { summarize } from '../devbox/logview.mjs';

const KIT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const haveTmux = spawnSync('tmux', ['-V']).status === 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v || Date.now() > end) return v; await sleep(100); } };

/** A project with three prompts, its own log folder, worktree folder and tmux server. */
function setup(t, { envFile = '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-devbox-')), proj = path.join(tmp, 'proj'), sock = 'sk-test-' + process.pid + '-' + Math.random().toString(36).slice(2, 7);
  fs.mkdirSync(path.join(proj, 'swarm-prompts'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'README.md'), '# proj\n');
  fs.writeFileSync(path.join(proj, 'swarm-prompts', 'w1.md'), 'Build workstream one.\n');
  fs.writeFileSync(path.join(proj, 'swarm-prompts', 'w2.md'), 'Build workstream two. It has "quotes" and $dollars.\n');
  fs.writeFileSync(path.join(proj, 'swarm-prompts', '_notes.md'), 'not a prompt\n');
  const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...a], { cwd: proj, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-qm', 'start');
  fs.writeFileSync(path.join(tmp, 'env'), envFile);
  const env = { ...process.env, CLAUDE_BIN: path.join(KIT, 'fixtures', 'bin', 'claude'), SWARM_ALLOW_ROOT: '1', SWARM_TMUX_SOCKET: sock, SWARM_LOG_DIR: path.join(tmp, 'logs'), WT_DIR: path.join(tmp, 'wt'), SWARM_ENV_FILE: path.join(tmp, 'env'), CORTANA_KEY: '', CORTANA_URL: '' };
  const sh = (script, ...args) => { const r = spawnSync('bash', [path.join(KIT, 'devbox', script), ...args], { cwd: proj, env, encoding: 'utf8', timeout: 60000 }); return { code: r.status, out: r.stdout + r.stderr }; };
  t.after(() => { spawnSync('tmux', ['-L', sock, 'kill-server']); });
  const args = id => fs.readFileSync(path.join(tmp, 'wt', id, '.claude-args'), 'utf8').split('\n');
  const done = id => until(() => fs.existsSync(path.join(tmp, 'logs', id + '.exit')));
  return { sock, tmp, proj, env, sh, g, args, done, logs: path.join(tmp, 'logs'), windows: () => spawnSync('tmux', ['-L', sock, 'list-windows', '-t', 'swarm', '-F', '#{window_name}'], { encoding: 'utf8' }).stdout.trim().split('\n').filter(w => w && w !== 'pusher') };
}

test('--dry-run shows the plan and starts nothing', { skip: !haveTmux }, t => {
  const s = setup(t);
  const r = s.sh('swarm.sh', '--dry-run', '--max-budget-usd', '20');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /would start w1: worktree .*\/wt\/w1 on branch main-w1/);
  assert.match(r.out, /claude -p .* --output-format stream-json --verbose --permission-mode auto --max-budget-usd 20/);
  assert.ok(!r.out.includes('_notes') && !r.out.includes('dangerously'));
  assert.ok(!fs.existsSync(path.join(s.tmp, 'wt')) && s.windows().length === 0);
});

test('launches one agent per prompt in its own worktree, branch, tmux window and log; never skips permissions by default', { skip: !haveTmux }, async t => {
  const cortana = await startStandin(); t.after(() => cortana.close());
  const s = setup(t, { envFile: `CORTANA_URL=${cortana.url}\nCORTANA_KEY=${cortana.key}\n` });
  const r = s.sh('swarm.sh', '--model', 'fable', '--max-turns', '50', '--allow', 'Bash(npm test)', '--allow', 'Bash(node --test *)');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /started w1 /); assert.match(r.out, /started w2 /); assert.match(r.out, /2 agent\(s\) running in tmux session "swarm"/);
  assert.ok(await s.done('w1') && await s.done('w2'), 'both agents finished');
  for (const id of ['w1', 'w2']) {
    const wt = path.join(s.tmp, 'wt', id), a = s.args(id);
    assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wt, encoding: 'utf8' }).trim(), 'main-' + id);
    assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: wt, encoding: 'utf8' }).trim(), 'Build the thing');
    assert.equal(a[0], '-p');
    assert.equal(a[a.indexOf('--permission-mode') + 1], 'auto');
    assert.equal(a[a.indexOf('--permission-prompts') + 1], 'none');
    assert.ok(!a.includes('--dangerously-skip-permissions'));
    assert.deepEqual(a.slice(a.indexOf('--output-format'), a.indexOf('--output-format') + 3), ['--output-format', 'stream-json', '--verbose']);
    assert.equal(a[a.indexOf('--model') + 1], 'fable'); assert.equal(a[a.indexOf('--max-turns') + 1], '50');
    assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1, a.indexOf('--allowedTools') + 3), ['Bash(npm test)', 'Bash(node --test *)']);
    assert.deepEqual(a.slice(a.indexOf('--disallowedTools') + 1, a.indexOf('--disallowedTools') + 3), ['Bash(git push)', 'Bash(git push *)']);
    assert.match(a[a.indexOf('--append-system-prompt') + 1], new RegExp(`You are agent "${id}".*Never push`));
    assert.equal(fs.readFileSync(path.join(s.logs, id + '.exit'), 'utf8').trim(), '0');
  }
  assert.equal(s.args('w2')[1], 'Build workstream two. It has "quotes" and $dollars.', 'the prompt arrives intact');
  assert.equal(s.g('rev-parse', '--abbrev-ref', 'HEAD'), 'main'); assert.ok(!fs.existsSync(path.join(s.proj, 'built.txt')), 'the main checkout is untouched');
  const sum = summarize(path.join(s.logs, 'w1.log'));
  assert.equal(sum.cost_usd, 1.25); assert.equal(sum.turns, 7); assert.equal(sum.session_id, 'sess-123'); assert.match(sum.result, /Tests green/);

  await until(() => s.windows().length === 0);
  const st = s.sh('status.sh');
  assert.match(st.out, /AGENT\s+STATE\s+TURNS\s+COST/);
  assert.match(st.out, /w1\s+done\s+7\s+\$1\.25\s+\d+s ago\s+Built the thing\. Tests green/);
  assert.match(st.out, /Spent by finished runs: \$2\.50/);

  // Cortana heard about it: started, then finished with the cost (keys came from the private env file)
  await until(() => cortana.agents.w1?.status === 'idle' && cortana.agents.w2?.status === 'idle');
  assert.equal(cortana.agents.w1.status, 'idle'); assert.equal(cortana.agents.w1.cost_usd, 1.25);
  assert.match(cortana.agents.w1.task, /Built the thing/);
  assert.ok(cortana.calls.some(c => c.body?.task === 'Started on main-w1'));

  // resume continues the same session with a new message
  const again = s.sh('swarm.sh', '--resume', 'Limits are back. Continue from where you stopped.', 'w1');
  assert.equal(again.code, 0, again.out);
  await until(() => s.args('w1').includes('--resume'));
  const a = s.args('w1');
  assert.equal(a[a.indexOf('--resume') + 1], 'sess-123'); assert.equal(a[1], 'Limits are back. Continue from where you stopped.');
});

test('permission checks go off only with the explicit flag; root and bad modes are refused', { skip: !haveTmux }, async t => {
  const s = setup(t);
  assert.equal(s.sh('swarm.sh', '--mode', 'bypassPermissions').code, 2);
  assert.equal(s.sh('swarm.sh', '--mode', 'yolo').code, 2);
  assert.equal(s.sh('swarm.sh', '--prompts', 'nowhere').code, 2);
  if (process.getuid() === 0) { const r = spawnSync('bash', [path.join(KIT, 'devbox', 'swarm.sh')], { cwd: s.proj, env: { ...s.env, SWARM_ALLOW_ROOT: '' }, encoding: 'utf8' }); assert.equal(r.status, 2); assert.match(r.stderr, /Do not run agents as root/); }
  const r = s.sh('swarm.sh', '--dangerously-skip-permissions', 'w1');
  assert.equal(r.code, 0, r.out); assert.match(r.out, /WARNING: --dangerously-skip-permissions/);
  assert.ok(await s.done('w1'));
  const a = s.args('w1');
  assert.ok(a.includes('--dangerously-skip-permissions') && !a.includes('--permission-mode'));
  assert.ok(!fs.existsSync(path.join(s.tmp, 'wt', 'w2')), 'only the named agent ran');
});

test('status shows running and failed agents; stop ends one agent or all, and nothing else', { skip: !haveTmux }, async t => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.proj, 'swarm-prompts', 'w1.md'), 'SLOW work\n');
  fs.writeFileSync(path.join(s.proj, 'swarm-prompts', 'w2.md'), 'SLOW work too\n');
  fs.writeFileSync(path.join(s.proj, 'swarm-prompts', 'w3.md'), 'This will FAIL\n');
  assert.equal(s.sh('swarm.sh').code, 0);
  assert.ok(await s.done('w3'));
  await until(() => fs.existsSync(path.join(s.tmp, 'wt', 'w2', '.claude-args')) && s.windows().length === 2);
  assert.deepEqual(s.windows().sort(), ['w1', 'w2']);
  const again = s.sh('swarm.sh', 'w1');
  assert.match(again.out, /skip w1: already running/);
  const st = s.sh('status.sh').out;
  assert.match(st, /w1\s+running\s+1\s+\d+s ago\s+Reading the plan\./);
  assert.match(st, /w3\s+failed \(1\)\s+3\s+\$0\.50/);
  const one = s.sh('stop.sh', 'w1');
  assert.match(one.out, /stopped w1/);
  assert.deepEqual(s.windows(), ['w2']);
  assert.match(s.sh('status.sh').out, /w1\s+stopped/);
  assert.match(s.sh('stop.sh', '--all').out, /stopped w2/);
  assert.deepEqual(s.windows(), []);
  assert.match(s.sh('stop.sh', '--all').out, /No agents are running/);
  assert.ok(fs.existsSync(path.join(s.tmp, 'wt', 'w1')), 'worktrees are kept');
});

test('swarm.sh starts one branch pusher window (skippable with --no-push) and warns when no Cortana key is set', { skip: !haveTmux }, async t => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.proj, 'swarm-prompts', 'p1.md'), 'SLOW work\n');
  const r = s.sh('swarm.sh');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /pushing agents' branches to GitHub every 5 minutes/);
  assert.match(r.out, /no CORTANA_KEY/);
  const all = spawnSync('tmux', ['-L', s.sock, 'list-windows', '-t', 'swarm', '-F', '#{window_name}'], { encoding: 'utf8' }).stdout;
  assert.match(all, /^pusher$/m);
  s.sh('stop.sh', '--all');
});
