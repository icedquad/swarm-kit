// Optional: inbox/cortana.mjs against the REAL Cortana server code, started locally with its own stand-in services.
//   CORTANA_REPO=/path/to/battlestation node --test test/cortana-real.test.mjs
// Skipped when CORTANA_REPO is not set. Reads that repo only; all data goes to a temp folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { main } from '../inbox/cortana.mjs';

const REPO = process.env.CORTANA_REPO || '';
const have = REPO && fs.existsSync(path.join(REPO, 'scoreboard', 'lib.mjs'));

test('the CLI works against the real Cortana server', { skip: have ? false : 'set CORTANA_REPO to run' }, async t => {
  const lib = await import(pathToFileURL(path.join(REPO, 'scoreboard', 'lib.mjs')).href);
  const { createStandin } = await import(pathToFileURL(path.join(REPO, 'scoreboard', 'standin.mjs')).href);
  const standin = await createStandin().listen();
  const srv = await lib.startServer({ standin: standin.url });
  t.after(async () => { await srv.stop(); await standin.close(); fs.rmSync(srv.dataDir, { recursive: true, force: true }); });
  const ctx = lib.makeCtx({ main: srv, standin });
  const person = await ctx.account();
  const key = await ctx.apiKey(person, ['agents:write', 'approvals:rw']);
  const cli = async (...argv) => { const out = [], err = []; const code = await main(argv, { out: l => out.push(l), err: l => err.push(l), env: { CORTANA_URL: srv.base, CORTANA_KEY: key } }); return { code, out: out.join('\n'), err: err.join('\n') }; };
  const decide = (id, choice) => person.call('approvalDecide', { choice }, { id });

  const me = await cli('me');
  assert.equal(me.code, 0, me.err); assert.match(me.out, /agents:write, approvals:rw/);

  const rep = await cli('report', 'W1 Core', 'running', 'building accounts', '--progress', '30', '--cost', '0.25', '--model', 'claude-fable-5');
  assert.equal(rep.code, 0, rep.err); assert.equal(rep.out, 'ok: w1-core is live');
  const state = await ctx.state(person), agent = state.agents.find(a => a.id === 'w1-core');
  assert.equal(agent.task, 'building accounts'); assert.equal(agent.progress, 30); assert.equal(agent.cost.today, 0.25);

  const asked = await cli('ask', 'W1 Core', 'Merge cortana-w1? score 40%→55% (+15), tests green', '--detail', '3 commits', '--options', 'Merge,Hold');
  assert.equal(asked.code, 0, asked.err); assert.match(asked.out, /^apr_/);
  const shown = (await ctx.state(person)).approvals.find(a => a.id === asked.out);
  assert.equal(shown.title, 'Merge cortana-w1? score 40%→55% (+15), tests green');
  assert.deepEqual(shown.options.map(o => [o.id, o.style]), [['Merge', 'primary'], ['Hold', 'danger']]);
  setTimeout(() => decide(asked.out, 'Merge'), 150);
  const waited = await cli('wait', asked.out);
  assert.equal(waited.code, 0, waited.err); assert.equal(waited.out, 'Merge');

  const pending = cli('ask', 'W1 Core', 'Merge the risky one?', '--options', 'Merge,Hold', '--wait');
  let id; for (let i = 0; i < 50 && !id; i++) { await new Promise(r => setTimeout(r, 50)); id = (await ctx.state(person)).approvals.find(a => a.title === 'Merge the risky one?')?.id; }
  await decide(id, 'Hold');
  const held = await pending;
  assert.equal(held.code, 1); assert.equal(held.out, 'Hold');

  const gone = await cli('ask', 'W1 Core', 'Nobody home?', '--wait', '--expires', '1');
  assert.equal(gone.code, 3, gone.err);

  const note = await cli('notify', 'W1 Core', 'Scoreboard at 55%', '--body', '+15 since last run', '--level', 'success');
  assert.equal(note.code, 0, note.err);
  // the next heartbeat hands back what was decided, once
  const again = await cli('report', 'W1 Core', 'idle', 'Done', '--json');
  assert.ok(JSON.parse(again.out).decisions.some(d => d.choice === 'Merge'));
  const bad = await main(['report', 'x', 'running'], { out() {}, err() {}, env: { CORTANA_URL: srv.base, CORTANA_KEY: 'csk_' + 'x'.repeat(43) } });
  assert.equal(bad, 4);
});
