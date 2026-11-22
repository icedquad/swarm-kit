// Example 3: open the home page in a real (headless) browser on a phone and a desktop: no script errors, fast, steady,
// and keep the screenshots for the design review. On a machine without Chrome this becomes an environment note.
import { inspect, problems, VIEWPORTS } from '../lib/browser.mjs';
import { pass, fail, env } from '../lib/core.mjs';

export default {
  id: 'home-page-renders', group: 'Looks right', timeout: 90,
  title: 'The home page loads cleanly on a phone and a desktop',
  async run(ctx) {
    const srv = await ctx.server();
    const res = await inspect(srv.base + '/', { name: 'home', shotsDir: ctx.shots, viewports: [VIEWPORTS.phone, VIEWPORTS.desktop] });
    if (res.unavailable) return env('no browser on this machine: ' + res.error);
    const wrong = problems(res, { lcpMs: 2500, cls: 0.1 });
    return wrong.length ? fail(wrong.join('; '), { shots: res.shots }) : pass(`clean at ${res.views.map(v => v.viewport).join(' and ')}; main content in ${Math.max(...res.views.map(v => v.lcp_ms || 0))} ms`, { shots: res.shots });
  },
};
