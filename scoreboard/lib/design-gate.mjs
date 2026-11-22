// Design gate: looks cannot be measured by code, so a fresh design-review agent scores each key screen out of 10 and the
// scoreboard holds the line. The scoreboard takes the screenshots; the reviewer writes scoreboard/design-scores.json:
//   { "reviewed_at": "2026-11-22T12:00:00Z", "reviewer": "design-review agent",
//     "screens": { "landing-desktop": { "score": 7, "critique": "One or two sentences on what holds it back." } } }
// A screen passes at `passAt` (default 9) or more. A score older than the last commit touching `sourcePaths` is stale and fails.
//   export default designChecks({ group: 'Design', screens: { 'landing-desktop': 'Landing page (desktop)' }, sourcePaths: ['site'] });
import fs from 'node:fs';
import path from 'node:path';
import { exec, pass, fail } from './core.mjs';

export async function readDesign(root, { scoresFile = 'scoreboard/design-scores.json', sourcePaths = ['.'] } = {}) {
  const f = path.resolve(root, scoresFile);
  let scores = null, error = '';
  if (fs.existsSync(f)) { try { scores = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { error = `${scoresFile} is not valid JSON`; } }
  const r = await exec('git', ['log', '-1', '--format=%ct', '--', ...sourcePaths, `:(exclude)${scoresFile}`], { cwd: root });
  return { scores, error, lastChange: +r.out.trim() || 0 };
}

/** One verdict for one screen: { pass, reason, stale?, score? }. */
export function judge(design, id, { passAt = 9 } = {}) {
  if (design.error) return fail(design.error);
  const s = design.scores?.screens?.[id];
  if (!design.scores || s === undefined) return fail('not yet reviewed');
  const score = typeof s === 'number' ? s : Number(s.score);
  if (!Number.isFinite(score)) return fail('the review gives no score for this screen');
  const at = Date.parse((typeof s === 'object' && s.reviewed_at) || design.scores.reviewed_at || '') / 1000;
  if (!at) return fail('design-scores.json has no reviewed_at date');
  if (at < design.lastChange) return fail(`review is stale: scored ${score}/10 before the latest change to this screen's code`, { stale: true, score });
  return score >= passAt ? pass(`${score}/10`, { score }) : fail(`${score}/10` + (s.critique ? ': ' + s.critique : ''), { score });
}

/** One scoreboard check per key screen. They run last, once the screenshots exist. screens: { id: 'Plain name' } or ['id']. */
export function designChecks({ group = 'Design', screens, sourcePaths = ['.'], passAt = 9, scoresFile = 'scoreboard/design-scores.json', bar = 'the design bar in the plan' }) {
  const names = Array.isArray(screens) ? Object.fromEntries(screens.map(s => [s, s])) : screens;
  let prepared;
  const prepare = async ctx => {
    const design = await readDesign(ctx.root, { scoresFile, sourcePaths });
    const shots = fs.existsSync(ctx.shots) ? fs.readdirSync(ctx.shots).filter(f => f.endsWith('.png')) : [];
    let md = `# Design review input\n\nWritten by the scoreboard on every full run. A design-review agent looks at each screenshot below (in \`scoreboard/shots/\`), judges it against ${bar}, and writes \`${scoresFile}\`:\n\n`;
    md += '```json\n{ "reviewed_at": "' + new Date().toISOString().slice(0, 19) + 'Z", "reviewer": "design-review agent",\n  "screens": { "' + Object.keys(names)[0] + '": { "score": 7, "critique": "One or two sentences on what holds it back." } } }\n```\n\n';
    md += `A screen passes at ${passAt} or more. Scores older than the last commit touching ${sourcePaths.map(p => '`' + p + '`').join(', ')} are stale and fail. Be a hard marker: an average-looking screen that works is a failing screen.\n\n| Screen | Screenshot | Captured |\n|---|---|---|\n`;
    for (const [id, name] of Object.entries(names)) md += `| ${name} (\`${id}\`) | \`shots/${id}.png\` | ${shots.includes(id + '.png') ? 'yes' : 'no'} |\n`;
    try { fs.writeFileSync(path.join(ctx.root, 'scoreboard', 'design-input.md'), md); } catch {}
    return { design, shots };
  };
  return Object.entries(names).map(([id, name]) => ({ id: 'design-' + id, group, late: true, title: `Design review: ${name} scores ${passAt}/10 or better`,
    async run(ctx) {
      const p = await (prepared ||= prepare(ctx));
      if (!p.shots.includes(id + '.png')) return fail(`no screenshot named ${id}.png: this screen is not built yet, or no check captures it`);
      return judge(p.design, id, { passAt });
    } }));
}
