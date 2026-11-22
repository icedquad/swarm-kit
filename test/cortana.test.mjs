// inbox/cortana.mjs against a local stand-in of Cortana's API (fixtures/cortana-standin.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startStandin } from '../fixtures/cortana-standin.mjs';
import { main, parseArgs, slugify, client } from '../inbox/cortana.mjs';

const CLI = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'inbox', 'cortana.mjs');
/** Run the CLI in-process. Returns { code, out, err }. */
async function cli(s, ...argv) { const out = [], err = []; const code = await main(argv, { out: l => out.push(l), err: l => err.push(l), env: { CORTANA_URL: s?.url, CORTANA_KEY: s?.key } }); return { code, out: out.join('\n'), err: err.join('\n') }; }
/** Run the CLI as a real process (what scripts do). */
const proc = (env, ...argv) => new Promise(ok => { const c = spawn(process.execPath, [CLI, ...argv], { env: { PATH: process.env.PATH, ...env } }); let out = '', err = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => ok({ code, out: out.trim(), err })); });
const last = s => s.calls.at(-1);

test('report sends a heartbeat with status, task, progress and cost', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const r = await cli(s, 'report', 'W3 Billing', 'running', 'wiring', 'checkout', '--progress', '40', '--cost=0.42', '--tokens-in', '18200', '--tokens-out', '2100', '--model', 'claude-fable-5');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'ok: w3-billing is live');
  assert.equal(last(s).method + ' ' + last(s).path, 'POST /api/v1/agents/w3-billing/heartbeat');
  assert.equal(last(s).auth, 'Bearer ' + s.key);
  assert.deepEqual(last(s).body, { status: 'running', task: 'wiring checkout', progress: 40, cost_usd: 0.42, tokens_in: 18200, tokens_out: 2100, model: 'claude-fable-5' });
  // cost is a delta: two reports add up on the server
  await cli(s, 'report', 'w3-billing', 'done', 'Finished', '--cost', '0.08');
  assert.equal(Math.round(s.agents['w3-billing'].cost_usd * 100), 50);
  assert.equal(s.agents['w3-billing'].status, 'idle');
  assert.equal(s.agents['w3-billing'].task, 'Finished');
});

test('report refuses bad input before calling, and explains a missing or wrong key', async t => {
  const s = await startStandin(); t.after(() => s.close());
  assert.equal((await cli(s, 'report', 'a', 'dancing')).code, 2);
  assert.equal((await cli(s, 'report', 'a', 'running', '--progress', '140')).code, 2);
  assert.equal((await cli(s, 'report', 'a', 'running', '--cost', 'lots')).code, 2);
  assert.equal((await cli(s, 'report', 'a')).code, 2);
  assert.equal(s.calls.length, 0);
  const noKey = await cli({ url: s.url, key: '' }, 'report', 'a', 'running');
  assert.equal(noKey.code, 2); assert.match(noKey.err, /CORTANA_KEY is not set/);
  const wrong = await cli({ url: s.url, key: 'csk_wrong' }, 'report', 'a', 'running');
  assert.equal(wrong.code, 4); assert.match(wrong.err, /401 unauthorized/); assert.match(wrong.err, /Agent keys/);
  assert.ok(!wrong.err.includes('csk_wrong'), 'the key is never printed');
});

test('ask without --wait prints the approval id; the request matches the API', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const r = await cli(s, 'ask', 'orchestrator', 'Merge cortana-w3?', '--detail', '14 files. Tests green.', '--options', 'Merge, Hold', '--expires', '3600', '--phone-only');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^apr_\d+$/);
  const b = last(s).body;
  assert.equal(last(s).path, '/api/v1/approvals');
  assert.equal(b.agent, 'orchestrator'); assert.equal(b.title, 'Merge cortana-w3?'); assert.equal(b.detail, '14 files. Tests green.');
  assert.deepEqual(b.options, ['Merge', 'Hold']); assert.equal(b.expires_in, 3600); assert.equal(b.phone_only, true); assert.ok(b.dedupe_key);
  assert.deepEqual(s.approvals.get(r.out).options.map(o => o.style), ['primary', 'danger']);
  // then: wait <id>
  setTimeout(() => s.decide(r.out, 'Merge'), 40);
  const w = await cli(s, 'wait', r.out);
  assert.equal(w.code, 0); assert.equal(w.out, 'Merge');
});

test('ask --wait: prints the choice; exits 0 on a yes, 1 on a no, 3 on expiry, cancel or timeout', async t => {
  const s = await startStandin(); t.after(() => s.close());
  s.autoDecide = 'Merge';
  const yes = await cli(s, 'ask', 'orchestrator', 'Merge w1?', '--options', 'Merge,Hold', '--wait');
  assert.equal(yes.code, 0, yes.err); assert.equal(yes.out, 'Merge'); assert.match(yes.err, /Fitz chose "Merge"/);
  assert.match(last(s).query, /\?wait=25/);
  s.autoDecide = 'Hold';
  const no = await cli(s, 'ask', 'orchestrator', 'Merge w2?', '--options', 'Merge,Hold', '--wait');
  assert.equal(no.code, 1); assert.equal(no.out, 'Hold');
  s.autoDecide = 'Reject'; // default buttons are Approve / Reject
  const rej = await cli(s, 'ask', 'orchestrator', 'Deploy?', '--wait');
  assert.equal(rej.code, 1); assert.equal(rej.out, 'Reject');
  s.autoDecide = 'Later'; // neither yes nor no: not a rejection
  const neutral = await cli(s, 'ask', 'orchestrator', 'When?', '--options', 'Now,Later', '--wait');
  assert.equal(neutral.code, 0); assert.equal(neutral.out, 'Later');
  s.autoDecide = null;
  const expired = await cli(s, 'ask', 'orchestrator', 'Anyone there?', '--wait', '--expires', '1');
  assert.equal(expired.code, 3); assert.equal(expired.out, ''); assert.match(expired.err, /expired without an answer/);
  const timedOut = await cli(s, 'ask', 'orchestrator', 'Still there?', '--wait', '--timeout', '1');
  assert.equal(timedOut.code, 3); assert.match(timedOut.err, /gave up waiting/);
  const pending = [...s.approvals.values()].at(-1);
  setTimeout(() => s.cancel(pending.id), 40);
  assert.equal((await cli(s, 'wait', pending.id)).code, 3);
  assert.equal((await cli(s, 'wait', 'apr_nope')).code, 4);
});

test('long titles and details are clipped to the API limits instead of being refused', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const r = await cli(s, 'ask', 'orchestrator', 'T'.repeat(300), '--detail', 'D'.repeat(5000));
  assert.equal(r.code, 0, r.err);
  assert.equal(last(s).body.title.length, 140); assert.equal(last(s).body.detail.length, 2000);
  assert.equal((await cli(s, 'ask', 'orchestrator', 'Pick', '--options', 'a,b,c,d,e,f,g')).code, 2);
});

test('notify posts a notification; me checks the key', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const n = await cli(s, 'notify', 'orchestrator', 'Scoreboard at 70%', '--body', '+3 since last run', '--level', 'success');
  assert.equal(n.code, 0, n.err);
  assert.deepEqual({ ...s.notifications[0], id: 0, at: 0 }, { id: 0, agent: 'orchestrator', title: 'Scoreboard at 70%', body: '+3 since last run', level: 'success', at: 0 });
  assert.equal((await cli(s, 'notify', 'orchestrator', 'x', '--level', 'loud')).code, 2);
  const me = await cli(s, 'me');
  assert.match(me.out, /Stand-in household \(pro plan\), key "swarm" may: agents:write, approvals:rw/);
});

test('a brief server failure is retried; a retried ask does not ask twice; scope errors are explained', async t => {
  const s = await startStandin(); t.after(() => s.close());
  s.failNext(503);
  assert.equal((await cli(s, 'report', 'a', 'running', '--quiet')).code, 0);
  assert.equal(s.calls.length, 2);
  const api = client({ url: s.url, key: s.key });
  const a = await api.ask('a', { title: 'Once?', dedupe_key: 'same' }), b = await api.ask('a', { title: 'Once?', dedupe_key: 'same' });
  assert.equal(a.id, b.id); assert.equal(b.duplicate, true);
  const ro = await startStandin({ scopes: ['agents:write'] }); t.after(() => ro.close());
  const denied = await cli(ro, 'ask', 'a', 'May I?');
  assert.equal(denied.code, 4); assert.match(denied.err, /approvals:rw/);
  const down = await cli({ url: 'http://127.0.0.1:9', key: 'csk_x' }, 'report', 'a', 'running', '--quiet');
  assert.equal(down.code, 4); assert.match(down.err, /did not answer/);
});

test('as a real process: stdout carries only the answer, the exit code carries the verdict', async t => {
  const s = await startStandin(); t.after(() => s.close());
  const env = { CORTANA_URL: s.url, CORTANA_KEY: s.key };
  s.autoDecide = a => (a.title.includes('good') ? 'Merge' : 'Hold');
  assert.deepEqual(await proc(env, 'ask', 'orchestrator', 'Merge good?', '--options', 'Merge,Hold', '--wait').then(r => [r.code, r.out]), [0, 'Merge']);
  assert.deepEqual(await proc(env, 'ask', 'orchestrator', 'Merge bad?', '--options', 'Merge,Hold', '--wait').then(r => [r.code, r.out]), [1, 'Hold']);
  assert.equal((await proc({}, 'report', 'a', 'running')).code, 2);
  assert.equal((await proc(env)).code, 2);
});

test('argument parsing and slugs', () => {
  assert.deepEqual(parseArgs(['ask', 'a', 'Title here', '--options=A,B', '--wait', '--detail', 'x y']), { pos: ['ask', 'a', 'Title here'], flags: { options: 'A,B', wait: true, detail: 'x y' } });
  assert.throws(() => parseArgs(['report', '--cost']), /needs a value/);
  assert.equal(slugify('  W3 / Billing!! '), 'w3-billing');
});
