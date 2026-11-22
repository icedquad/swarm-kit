// Example 2: the product starts and answers. Uses the server from scoreboard.config.mjs (started once, shared by all checks).
import { get, need } from '../lib/http.mjs';
import { pass, must } from '../lib/core.mjs';

export default [
  { id: 'server-starts', group: 'Works',
    title: 'The server starts and says it is healthy',
    async run(ctx) {
      const srv = await ctx.server();                      // fails with a plain reason if it does not come up
      const r = need(await get(srv.base + (ctx.config.server?.health || '/')), 'Health check');
      return pass(`answered ${r.status} on a fresh start`);
    } },
  { id: 'unknown-page-404', group: 'Works',
    title: 'A page that does not exist answers "not found", not a crash',
    async run(ctx) {
      const srv = await ctx.server();
      const r = await get(srv.base + '/no-such-page-' + Date.now());
      must(r.status === 404, `expected 404 for a missing page, got ${r.status}`);
      return pass('404 for a missing page');
    } },
];
