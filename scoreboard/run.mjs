#!/usr/bin/env node
// The scoreboard: the referee for a swarm run. One command, one honest report.
//   node scoreboard/run.mjs                    run every check; write SCOREBOARD.md and scoreboard/results.json
//   node scoreboard/run.mjs --only=text        only checks whose id, group or title contains the text (SCOREBOARD.md is left alone)
//   node scoreboard/run.mjs --config=FILE      settings file (default: scoreboard.config.mjs in the project, optional)
//   node scoreboard/run.mjs --root=DIR         the project to score (default: the current folder)
//   node scoreboard/run.mjs --fail-under=80    exit with an error when the score is below 80%
//   node scoreboard/run.mjs --quiet            no per-check lines
//   node scoreboard/run.mjs --init[=DIR]       copy the runner, helpers and example checks into a project
// A check is a file in <project>/scoreboard/checks/ exporting { id, group, title, run(ctx) } (or a list of them).
// run(ctx) returns { pass: true|false, reason, shots? } or { env: true, reason } for an environment note. See README.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as core from './lib/core.mjs';
import * as command from './lib/command.mjs';
import * as http from './lib/http.mjs';
import * as browser from './lib/browser.mjs';
import * as secrets from './lib/secrets.mjs';
import * as designGate from './lib/design-gate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt = '') => { const a = args.find(a => a === '--' + name || a.startsWith('--' + name + '=')); return a === undefined ? dflt : a.includes('=') ? a.slice(a.indexOf('=') + 1) : true; };
const say = s => process.stderr.write(s + '\n');
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

if (opt('help') || args.includes('-h')) { say(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }

// ---- --init: put the scoreboard into a project ------------------------------------------------------------
if (opt('init')) {
  const target = path.resolve(opt('init') === true ? process.cwd() : opt('init')), sb = path.join(target, 'scoreboard');
  const copy = (from, to) => { if (fs.existsSync(to)) { say(`kept     ${path.relative(target, to)} (already there)`); return; } fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true }); say(`created  ${path.relative(target, to)}`); };
  if (path.resolve(sb) !== HERE) { copy(path.join(HERE, 'run.mjs'), path.join(sb, 'run.mjs')); for (const f of fs.readdirSync(path.join(HERE, 'lib'))) if (!f.startsWith('__')) copy(path.join(HERE, 'lib', f), path.join(sb, 'lib', f)); copy(path.join(HERE, 'README.md'), path.join(sb, 'README.md')); }
  if (!fs.existsSync(path.join(sb, 'checks'))) for (const f of fs.readdirSync(path.join(HERE, 'examples'))) copy(path.join(HERE, 'examples', f), path.join(sb, 'checks', f));
  copy(path.join(HERE, 'scoreboard.config.example.mjs'), path.join(target, 'scoreboard.config.mjs'));
  const gi = path.join(target, '.gitignore'), want = ['scoreboard/shots/', 'scoreboard/results.partial.json'];
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  const missing = want.filter(w => !have.split('\n').includes(w));
  if (missing.length) fs.writeFileSync(gi, have + (have && !have.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
  say(`\nNext: edit scoreboard.config.mjs, then run  node scoreboard/run.mjs`);
  process.exit(0);
}

// ---- settings ----------------------------------------------------------------------------------------------
const t0 = Date.now();
const ROOT = path.resolve(opt('root') === true || !opt('root') ? process.cwd() : opt('root'));
const only = String(opt('only') === true ? '' : opt('only')).toLowerCase();
const cfgFile = path.resolve(ROOT, opt('config') === true || !opt('config') ? 'scoreboard.config.mjs' : opt('config'));
let cfg = {};
if (fs.existsSync(cfgFile)) { try { cfg = (await import(pathToFileURL(cfgFile).href)).default || {}; } catch (e) { say(`Could not read ${cfgFile}: ${e.message}`); process.exit(2); } }
else if (opt('config') && opt('config') !== true) { say(`No such settings file: ${cfgFile}`); process.exit(2); }
const SB = path.join(ROOT, 'scoreboard'), CHECKS = path.resolve(ROOT, cfg.checksDir || 'scoreboard/checks'), SHOTS = path.join(SB, 'shots');
const TIMEOUT = Number(cfg.timeout) || 60, CONCURRENCY = Math.max(1, Number(cfg.concurrency) || 6);
const NAME = cfg.name || path.basename(ROOT);

// ---- load checks -------------------------------------------------------------------------------------------
if (!fs.existsSync(CHECKS)) { say(`No checks folder at ${CHECKS}.\nStart one with:  node ${path.relative(process.cwd(), fileURLToPath(import.meta.url))} --init`); process.exit(2); }
const checks = [], loadErrors = [];
for (const f of fs.readdirSync(CHECKS).filter(f => /\.m?js$/.test(f)).sort()) {
  try {
    const mod = await import(pathToFileURL(path.join(CHECKS, f)).href);
    const list = mod.default !== undefined ? [mod.default].flat(Infinity) : mod.checks ? [mod.checks].flat(Infinity) : typeof mod.run === 'function' ? [{ id: mod.id, group: mod.group, title: mod.title, timeout: mod.timeout, run: mod.run }] : [];
    if (!list.length) loadErrors.push({ file: f, why: 'exports no checks (expected { id, group, title, run })' });
    for (const c of list) {
      if (!c || typeof c.run !== 'function' || !c.id || !c.title) { loadErrors.push({ file: f, why: `a check is missing ${!c?.id ? 'its id' : !c.title ? 'its title' : 'its run function'}` }); continue; }
      checks.push({ ...c, id: String(c.id), group: String(c.group ?? 'Other'), file: f });
    }
  } catch (e) { loadErrors.push({ file: f, why: 'could not be loaded: ' + String(e.message || e).split('\n')[0] }); }
}
const seen = new Set();
for (const c of checks) { if (seen.has(c.id)) loadErrors.push({ file: c.file, why: `the id "${c.id}" is used twice` }); seen.add(c.id); }
const groups = [...new Set([...(Array.isArray(cfg.groups) ? cfg.groups : Object.keys(cfg.groups || {})), ...checks.map(c => c.group), ...(loadErrors.length ? ['Scoreboard'] : [])])];
const groupName = g => (!Array.isArray(cfg.groups) && cfg.groups?.[g]) || g;
const wanted = c => !only || c.id.toLowerCase().includes(only) || groupName(c.group).toLowerCase().includes(only) || c.title.toLowerCase().includes(only);

// ---- what every check receives ----------------------------------------------------------------------------
if (!only) { fs.rmSync(SHOTS, { recursive: true, force: true }); }
fs.mkdirSync(SHOTS, { recursive: true });
let shared, stops = [];
const ctx = { root: ROOT, shots: SHOTS, config: cfg, only,
  ...core, command, http, browser, secrets, designGate,
  /** The project's own server, started once (server.command in the settings) and shared by all checks. */
  server() { return shared ||= http.startServer({ cwd: ROOT, ...(cfg.server || {}) }).then(s => { stops.push(s.stop); return s; }); },
  /** A private copy of the server for a check that needs its own (restart tests, different settings). Stopped at the end. */
  async startServer(o = {}) { const s = await http.startServer({ cwd: ROOT, ...(cfg.server || {}), ...o, env: { ...(cfg.server?.env || {}), ...(o.env || {}) } }); stops.push(s.stop); return s; },
  /** Run a shell command in the project folder. */
  run: (cmd, o = {}) => command.runCommand(cmd, { cwd: ROOT, ...o }),
};

// ---- run ----------------------------------------------------------------------------------------------------
const results = [];
function record(c, r, ms) {
  const res = { id: c.id, group: c.group, title: c.title, pass: r.pass === true && !r.env, env: !!r.env, reason: String(r.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), ms,
    ...(Array.isArray(r.shots) && r.shots.length ? { shots: r.shots.map(s => path.relative(ROOT, path.resolve(ROOT, s))) } : {}) };
  results.push(res);
  if (!opt('quiet')) say(`${res.env ? 'NOTE' : res.pass ? 'PASS' : 'FAIL'}  ${c.id}${res.reason ? '  - ' + res.reason.slice(0, 140) : ''}`);
}
async function runCheck(c) {
  const s = Date.now(), secs = Number(c.timeout) || TIMEOUT; let r, timer;
  try {
    r = await Promise.race([Promise.resolve().then(() => c.run(ctx)), new Promise((_, no) => { timer = setTimeout(() => no(new core.Fail(`timed out after ${secs} s`)), secs * 1000); })]);
    if (r === true) r = { pass: true }; else if (r === false) r = { pass: false, reason: 'failed' };
    if (!r || (typeof r.pass !== 'boolean' && !r.env)) r = { pass: false, reason: 'the check gave no verdict' };
  } catch (e) { r = { pass: false, reason: e instanceof core.Fail ? e.message : 'the check crashed: ' + String(e?.message || e).split('\n')[0] }; }
  clearTimeout(timer);
  record(c, r, Date.now() - s);
}
const pool = async list => { const q = [...list]; await Promise.all(Array.from({ length: CONCURRENCY }, async () => { for (let c; (c = q.shift());) await runCheck(c); })); };
const todo = checks.filter(wanted), isLate = c => c.late || c.after;
await pool(todo.filter(c => !c.serial && !isLate(c)));
for (const c of todo.filter(c => c.serial && !isLate(c))) await runCheck(c);
for (const c of todo.filter(isLate)) await runCheck(c); // design gate and anything else that reads what earlier checks left behind
if (!only) for (const e of loadErrors) record({ id: 'scoreboard-load-' + e.file.replace(/\W+/g, '-'), group: 'Scoreboard', title: `The check file ${e.file} loads` }, { pass: false, reason: e.why }, 0);
await Promise.all(stops.map(s => s().catch(() => {})));

// ---- score, and what changed since the last full run -----------------------------------------------------
const order = new Map(checks.map((c, i) => [c.id, i]));
results.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6));
const counted = results.filter(r => !r.env), passed = counted.filter(r => r.pass), notes = results.filter(r => r.env);
const percent = pct(passed.length, counted.length), secs = Math.round((Date.now() - t0) / 1000);
const git = async a => (await core.exec('git', a, { cwd: ROOT })).out.trim();
const commit = (await git(['rev-parse', '--short', 'HEAD'])) || 'no commits', branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])) || 'no branch';
const dirty = !!(await git(['status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude)SCOREBOARD.md', ':(exclude)scoreboard/results.json']));

const resultsFile = path.join(SB, 'results.json');
let prev = null; try { prev = JSON.parse(fs.readFileSync(resultsFile, 'utf8')); } catch {}
let delta = null;
if (prev && !only && Array.isArray(prev.results)) {
  const was = new Map(prev.results.filter(r => !r.env).map(r => [r.id, r])), now = new Map(counted.map(r => [r.id, r]));
  delta = { since: prev.at, from_commit: prev.commit, percent_was: prev.percent, passed_was: prev.passed, total_was: prev.total, change: passed.length - prev.passed,
    fixed: counted.filter(r => r.pass && was.has(r.id) && !was.get(r.id).pass).map(r => r.id),
    broken: counted.filter(r => !r.pass && was.get(r.id)?.pass).map(r => r.id),
    added: counted.filter(r => !was.has(r.id)).map(r => r.id),
    removed: [...was.keys()].filter(id => !now.has(id)) };
}
const titleOf = id => counted.find(r => r.id === id)?.title || prev?.results?.find(r => r.id === id)?.title || id;
const signed = n => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '±0');
const listTitles = (ids, n = 6) => ids.slice(0, n).map(titleOf).join('; ') + (ids.length > n ? `; and ${ids.length - n} more` : '');
function deltaLine() {
  if (!delta) return '';
  const parts = [];
  if (delta.fixed.length) parts.push(`now passing: ${listTitles(delta.fixed)}`);
  if (delta.broken.length) parts.push(`**now failing: ${listTitles(delta.broken)}**`);
  if (delta.added.length) parts.push(`${delta.added.length} new check${delta.added.length === 1 ? '' : 's'} (${delta.added.filter(id => counted.find(r => r.id === id).pass).length} passing)`);
  if (delta.removed.length) parts.push(`${delta.removed.length} check${delta.removed.length === 1 ? '' : 's'} removed`);
  return `${signed(delta.change)} since last run (${delta.percent_was}% → ${percent}%)` + (parts.length ? ': ' + parts.join('. ') + '.' : ': no check changed.');
}

// ---- report -------------------------------------------------------------------------------------------------
const esc = s => String(s).replace(/\|/g, '\\|');
const fixOrder = (cfg.fixOrder || groups).filter(g => groups.includes(g)).concat(groups.filter(g => !(cfg.fixOrder || groups).includes(g)));
const fails = counted.filter(r => !r.pass), top = [];
for (let round = 0; top.length < 10 && round < fails.length; round++) for (const g of fixOrder) { const f = fails.filter(r => r.group === g)[round]; if (f && top.length < 10) top.push(f); }
let md = `# ${NAME} scoreboard\n\n**${percent}% done: ${passed.length} of ${counted.length} checks pass.**\n\n`;
if (delta) md += deltaLine() + '\n\n';
md += `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC on \`${branch}\` at \`${commit}\`${dirty ? ' + uncommitted changes' : ''}, in ${secs} s. Regenerate with \`node scoreboard/run.mjs\`; do not edit by hand.\n\n`;
md += `A check passes only when the behaviour really works. Anything not built yet is a FAIL with the reason, never a skip.\n\n`;
md += `## By area\n\n| Area | Passing | Score |\n|---|---|---|\n`;
for (const g of groups) { const rs = counted.filter(r => r.group === g); if (rs.length) md += `| ${esc(groupName(g))} | ${rs.filter(r => r.pass).length} of ${rs.length} | ${pct(rs.filter(r => r.pass).length, rs.length)}% |\n`; }
md += `\n## Top 10 to fix next\n\n` + (top.length ? top.map((f, i) => `${i + 1}. **${f.title}** (${groupName(f.group)}): ${f.reason || 'failed'} \`${f.id}\``).join('\n') + '\n' : 'Nothing is failing.\n');
if (notes.length) md += `\n## Environment notes (not counted in the score)\n\nThings this machine could not check. They are not failures of the product.\n\n` + notes.map(n => `- ${n.title}: ${n.reason}`).join('\n') + '\n';
md += `\n## Every check\n`;
for (const g of groups) {
  const rs = counted.filter(r => r.group === g); if (!rs.length) continue;
  md += `\n### ${groupName(g)}: ${rs.filter(r => r.pass).length} of ${rs.length}\n\n| | Check | Why |\n|---|---|---|\n`;
  for (const r of rs) md += `| ${r.pass ? 'PASS' : '**FAIL**'} | ${esc(r.title)} | ${esc(r.reason)} |\n`;
}
const shots = fs.existsSync(SHOTS) ? fs.readdirSync(SHOTS).filter(f => /\.(png|jpe?g)$/.test(f)).sort() : [];
if (shots.length) md += `\n## Screenshots\n\n${shots.length} in \`scoreboard/shots/\` (re-created on every run): ` + shots.map(s => '`' + s + '`').join(', ') + '.\n';

const byGroup = Object.fromEntries(groups.map(g => { const rs = counted.filter(r => r.group === g); return [g, { name: groupName(g), passed: rs.filter(r => r.pass).length, total: rs.length, percent: pct(rs.filter(r => r.pass).length, rs.length) }]; }).filter(([, v]) => v.total));
const outJson = { name: NAME, at: new Date().toISOString(), commit, branch, dirty, seconds: secs, percent, passed: passed.length, total: counted.length, notes: notes.length, partial: !!only, groups: byGroup, delta, summary: delta ? deltaLine().replace(/\*\*/g, '') : '', results };
fs.mkdirSync(SB, { recursive: true });
if (only) { fs.writeFileSync(path.join(SB, 'results.partial.json'), JSON.stringify(outJson, null, 1) + '\n'); say(`\npartial run (--only=${only}): SCOREBOARD.md and results.json left as they were`); }
else { fs.writeFileSync(resultsFile, JSON.stringify(outJson, null, 1) + '\n'); fs.writeFileSync(path.join(ROOT, 'SCOREBOARD.md'), md); }
say(`\n${percent}%  ${passed.length}/${counted.length} pass${notes.length ? `, ${notes.length} environment note${notes.length === 1 ? '' : 's'}` : ''}  in ${secs} s`);
if (delta) say(deltaLine().replace(/\*\*/g, ''));
const floor = Number(opt('fail-under'));
process.exit(floor && percent < floor ? 1 : 0);
