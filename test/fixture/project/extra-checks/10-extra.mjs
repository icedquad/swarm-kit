// Checks that exercise every verdict the runner knows: fail, time out, crash, environment note, plain true.
import { get, need } from '../lib/http.mjs';
import { pass, env, sleep } from '../lib/core.mjs';

export default [
  { id: 'feature-built', group: 'Works', title: 'The feature answers',
    async run(ctx) { const srv = await ctx.server(); need(await get(srv.base + '/api/feature'), 'Feature'); return pass('answered'); } },
  { id: 'slow-thing', group: 'Works', title: 'A slow thing finishes in time', timeout: 1, async run() { await sleep(5000); return pass('done'); } },
  { id: 'crashing-check', group: 'Works', title: 'A check with a bug in it', run() { return undefinedThing.nope; } },
  { id: 'no-verdict', group: 'Works', title: 'A check that forgets to answer', run() {} },
  { id: 'plain-true', group: 'Works', title: 'A check may simply return true', run: () => true },
  { id: 'needs-docker', group: 'Works', title: 'The container builds', run: () => env('no Docker on this machine') },
];
