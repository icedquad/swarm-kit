// Look for passwords, keys and tokens in the project files and in the whole git history.
//   const t = await scanTree(ctx.root);      // { hits: ['Stripe live key in src/pay.js:12'], files: 214 }
//   const h = await scanHistory(ctx.root);   // { hits: [...], commits: 87 }
// A line containing "scoreboard:allow-secret" is skipped. Pass { allow: [/regex/] } to skip known fakes, { ignore: ['dir/'] } to skip paths.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { exec } from './core.mjs';

export const SECRET_PATTERNS = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{32,}/],
  ['OpenAI API key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/],
  ['xAI API key', /\bxai-[A-Za-z0-9]{40,}\b/],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9]{24,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Google client secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ['Cortana API key', /\bcsk_[A-Za-z0-9_-]{40,60}\b/],
  ['password in a URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]{1,40}:(?!\$|<|\{|x{3,}|\*{3,}|pass(?:word)?\b|secret\b|example|changeme)[^\s@/]{8,}@[a-z0-9.-]+/i],
  ['secret in settings form', /^[+\s]*(?:export\s+)?[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|DATA_KEY)\s*=\s*["']?(?!\$|<|\{|your|changeme|example|x{3,}|\.\.\.|test|fake|dummy|standin|placeholder|secret\b|none\b|null\b)[A-Za-z0-9_\/+.=-]{16,}["']?\s*$/],
];
const SKIP_FILE = /\.(png|jpe?g|gif|webp|ico|pdf|mp4|mov|mp3|woff2?|ttf|otf|zip|gz|lock)$|(^|\/)(node_modules|\.git|scoreboard\/shots)\//i;

function scanLine(line, allow) {
  if (line.length > 4000 || line.includes('scoreboard:allow-secret')) return null;
  for (const [name, re] of SECRET_PATTERNS) { const m = re.exec(line); if (m && !allow.some(a => a.test(line))) return name; }
  return null;
}

/** Files git knows about (tracked, plus untracked ones that are not ignored). Falls back to walking the folder. */
async function listFiles(root) {
  const r = await exec('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root });
  if (r.code === 0) return r.out.split('\n').filter(Boolean);
  const out = [];
  (function walk(dir) { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.name === '.git' || e.name === 'node_modules') continue; if (e.isDirectory()) walk(p); else out.push(p); } })('');
  return out;
}

export async function scanTree(root, { allow = [], ignore = [] } = {}) {
  const files = (await listFiles(root)).filter(f => !SKIP_FILE.test(f) && !ignore.some(i => f.startsWith(i)));
  const hits = [];
  for (const f of files) {
    let text; try { const st = fs.statSync(path.join(root, f)); if (!st.isFile() || st.size > 2e6) continue; text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) { const name = scanLine(lines[i], allow); if (name) hits.push(`${name} in ${f}:${i + 1}`); }
  }
  return { hits, files: files.length };
}

/** Every line ever added in any commit on any branch. Reported by kind and the commit that added it; the secret itself is never printed. */
export function scanHistory(root, { allow = [], ignore = [] } = {}) {
  return new Promise(resolve => {
    const child = spawn('git', ['log', '--all', '-p', '--no-color', '--unified=0', '--format=commit %h'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    const hits = new Set(); let commits = 0, commit = '', file = '', rest = '';
    const line = l => {
      if (l.startsWith('commit ')) { commit = l.slice(7).trim(); commits++; return; }
      if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); return; }
      if (!l.startsWith('+') || SKIP_FILE.test(file) || ignore.some(i => file.startsWith(i))) return;
      const name = scanLine(l.slice(1), allow); if (name) hits.add(`${name} in ${file} (commit ${commit})`);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { const parts = (rest + d).split('\n'); rest = parts.pop(); parts.forEach(line); });
    child.on('error', () => resolve({ hits: [], commits: 0, error: 'git is not available' }));
    child.on('close', code => { if (rest) line(rest); resolve({ hits: [...hits], commits, ...(code ? { error: 'this folder has no git history' } : {}) }); });
  });
}
