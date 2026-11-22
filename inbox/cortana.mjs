#!/usr/bin/env node
// cortana.mjs: tell Cortana what an agent is doing, and ask the rider a question that shows up on the TV and phone.
// No dependencies. Settings come from the environment:
//   CORTANA_KEY   an API key from Cortana Settings → Agent keys (starts with csk_). Never put it in a file that is committed.
//   CORTANA_URL   where Cortana lives (default https://cortanatv.com)
//
//   cortana.mjs report <agent> <status> [task] [--progress n] [--cost usd] [--tokens-in n] [--tokens-out n] [--model m] [--name "Shown name"] [--role "what it does"]
//       status: running | idle | error | stuck (also done, failed, blocked, working).  --cost is what was spent SINCE the last report.
//   cortana.mjs ask <agent> "<title>" [--detail "…"] [--options "Merge,Hold"] [--wait] [--timeout seconds] [--expires seconds] [--phone-only] [--dedupe key]
//       Without --wait: prints the approval id.  With --wait: waits for the answer and prints the choice.
//   cortana.mjs wait <approval-id> [--timeout seconds]
//   cortana.mjs notify <agent> "<title>" [--body "…"] [--level info|success|warning|error]
//   cortana.mjs me                       check the key: prints the household and what the key may do
//   Add --json to print the server's full answer.
//
// Exit codes: 0 done (for ask/wait: a yes-type choice) · 1 the rider chose a no-type option (Reject, Hold, Cancel, …)
//             2 wrong usage or missing CORTANA_KEY · 3 the question expired, was cancelled, or --timeout ran out · 4 Cortana could not be reached or refused
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const BOOL = new Set(['wait', 'json', 'phone-only', 'help', 'quiet']);
export function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), k = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags[k] = a.slice(eq + 1);
      else if (BOOL.has(k)) flags[k] = true;
      else { if (i + 1 >= argv.length) throw new Usage(`--${k} needs a value`); flags[k] = argv[++i]; }
    } else pos.push(a);
  }
  return { pos, flags };
}
export class Usage extends Error {}
export class ApiError extends Error { constructor(message, { status = 0, code = '' } = {}) { super(message); this.status = status; this.code = code; } }
/** The same rule Cortana uses to turn a name into an agent id. */
export const slugify = raw => String(raw ?? '').toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const number = (v, name) => { if (v === undefined) return undefined; const n = Number(v); if (v === '' || !Number.isFinite(n) || n < 0) throw new Usage(`--${name} must be a number, got "${v}"`); return n; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Cortana marks no-type choices "danger" (Reject, No, Hold, Cancel, Stop, Skip, …). That is what "rejected" means here. */
export const isRejection = a => (a.options || []).find(o => o.id === a.choice)?.style === 'danger';

export function client({ url = process.env.CORTANA_URL || 'https://cortanatv.com', key = process.env.CORTANA_KEY || '', retries = 3, log = () => {} } = {}) {
  const base = String(url).replace(/\/+$/, '');
  async function call(method, path, body, { timeout = 20000, tries = retries } = {}) {
    if (!key) throw new Usage('CORTANA_KEY is not set. Create a key in Cortana Settings → Agent keys, then: export CORTANA_KEY=csk_...');
    let last;
    for (let attempt = 1; attempt <= tries; attempt++) {
      let r;
      try {
        r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + key, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
      } catch (e) { last = new ApiError(`Cortana at ${base} did not answer (${e.cause?.code || e.name || e.message})`); if (attempt < tries) { log(`${last.message}; trying again`); await sleep(500 * 2 ** (attempt - 1)); } continue; }
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
      if (r.ok) return json ?? {};
      const err = json?.error, code = (typeof err === 'object' ? err?.code : '') || '', message = (typeof err === 'object' ? err?.message : err) || text.slice(0, 120) || r.statusText;
      last = new ApiError(`Cortana answered ${r.status}${code ? ' ' + code : ''}: ${message}`, { status: r.status, code });
      const retryable = r.status >= 500 || (r.status === 429 && code !== 'too_many_pending');
      if (!retryable || attempt >= tries) break;
      const waitS = Math.min(30, Number(r.headers.get('retry-after')) || 2 ** (attempt - 1));
      log(`${last.message}; trying again in ${waitS} s`); await sleep(waitS * 1000);
    }
    throw last;
  }
  return {
    base, call,
    me: () => call('GET', '/api/v1/me'),
    /** POST /api/v1/agents/:slug/heartbeat. Returns { ok, agent: { id, state }, decisions: [...] }. */
    report(agent, fields) { const slug = slugify(agent); if (!slug) throw new Usage('the agent name must contain letters or digits'); return call('POST', `/api/v1/agents/${encodeURIComponent(slug)}/heartbeat`, fields); },
    /** POST /api/v1/approvals. Returns the approval: { id, status: 'pending', options, expires_at, ... }. */
    ask(agent, { title, detail, options, expires_in, phone_only, dedupe_key }) {
      const body = { title: clip(title, 140), dedupe_key: dedupe_key || 'sk-' + crypto.randomBytes(9).toString('base64url') };
      if (agent) body.agent = slugify(agent);
      if (detail) body.detail = clip(detail, 2000);
      if (options?.length) body.options = options.map(o => clip(o, 40));
      if (expires_in) body.expires_in = Math.round(expires_in);
      if (phone_only) body.phone_only = true;
      return call('POST', '/api/v1/approvals', body);
    },
    approval: id => call('GET', `/api/v1/approvals/${encodeURIComponent(id)}`),
    /** Long-poll GET /api/v1/approvals/:id?wait=25 until the rider answers, it expires, or timeoutS passes (then status stays 'pending'). */
    async waitFor(id, { timeoutS = 0, pollS = 25 } = {}) {
      const end = timeoutS > 0 ? Date.now() + timeoutS * 1000 : Infinity;
      let a, misses = 0;
      for (;;) {
        const left = Math.ceil((end - Date.now()) / 1000);
        const wait = Math.max(0, Math.min(pollS, left));
        try { a = await call('GET', `/api/v1/approvals/${encodeURIComponent(id)}?wait=${wait}`, undefined, { timeout: (wait + 15) * 1000, tries: 1 }); misses = 0; }
        catch (e) {
          if (e instanceof Usage || (e.status >= 400 && e.status < 500 && e.status !== 429)) throw e;
          if (++misses > 20 || Date.now() >= end) throw e; // about ten minutes of silence
          log(`${e.message}; still waiting`); await sleep(Math.min(30000, 1000 * 2 ** Math.min(misses, 5)));
          continue;
        }
        if (a.status !== 'pending' || Date.now() >= end) return a;
      }
    },
    /** POST /api/v1/notifications. */
    notify(agent, { title, body, level }) {
      const b = { title: clip(title, 140) };
      if (agent) b.agent = slugify(agent);
      if (body) b.body = clip(body, 1000);
      if (level) b.level = level;
      return call('POST', '/api/v1/notifications', b);
    },
  };
}

const STATUSES = ['running', 'idle', 'error', 'stuck', 'live', 'working', 'busy', 'active', 'done', 'waiting', 'sleeping', 'paused', 'failed', 'blocked'];
const LEVELS = ['info', 'success', 'warning', 'error'];
const usageText = () => fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 17).map(l => l.replace(/^\/\/ ?/, '')).join('\n');

/** Runs one command. Returns the exit code; writes the answer to out and remarks to err. */
export async function main(argv, { out = s => process.stdout.write(s + '\n'), err = s => process.stderr.write(s + '\n'), env = process.env } = {}) {
  let pos, flags;
  try {
    ({ pos, flags } = parseArgs(argv));
    const [cmd, ...rest] = pos;
    if (!cmd || flags.help || cmd === 'help') { err(usageText()); return cmd || flags.help ? 0 : 2; }
    const api = client({ url: env.CORTANA_URL || 'https://cortanatv.com', key: env.CORTANA_KEY || '', log: flags.quiet ? () => {} : err });
    const finish = a => { // the outcome of a question
      if (flags.json) out(JSON.stringify(a));
      if (a.status === 'decided') {
        if (!flags.json) out(a.choice);
        err(`${a.decided_by || 'Someone'} chose "${a.choice_label || a.choice}"${a.note ? ` (note: ${a.note})` : ''}`);
        return isRejection(a) ? 1 : 0;
      }
      err(a.status === 'pending' ? `No answer yet for ${a.id}; gave up waiting (it is still open on Cortana)` : `The question ${a.status} without an answer`);
      return 3;
    };

    if (cmd === 'me') {
      const r = await api.me();
      out(flags.json ? JSON.stringify(r) : `${r.household?.name || 'household'} (${r.household?.plan || '?'} plan), key "${r.key?.name || '?'}" may: ${(r.key?.scopes || []).join(', ') || 'nothing'}${r.key?.agent ? `, only as agent ${r.key.agent}` : ''}`);
      return 0;
    }
    if (cmd === 'report') {
      const [agent, status, ...task] = rest;
      if (!agent || !status) throw new Usage('usage: cortana.mjs report <agent> <status> [task] [--progress n] [--cost usd]');
      if (!STATUSES.includes(status.toLowerCase())) throw new Usage(`status must be one of: running, idle, error, stuck (got "${status}")`);
      const body = { status: status.toLowerCase() };
      if (task.length) body.task = clip(task.join(' '), 200);
      const progress = number(flags.progress, 'progress'); if (progress !== undefined) { if (progress > 100) throw new Usage('--progress is a percentage from 0 to 100'); body.progress = progress; }
      const cost = number(flags.cost, 'cost'); if (cost !== undefined) body.cost_usd = cost;
      const tin = number(flags['tokens-in'], 'tokens-in'); if (tin !== undefined) body.tokens_in = Math.round(tin);
      const tout = number(flags['tokens-out'], 'tokens-out'); if (tout !== undefined) body.tokens_out = Math.round(tout);
      for (const k of ['model', 'name', 'role']) if (flags[k]) body[k] = clip(flags[k], k === 'role' ? 200 : 60);
      const r = await api.report(agent, body);
      if (flags.json) out(JSON.stringify(r));
      else { out(`ok: ${r.agent?.id || slugify(agent)} is ${r.agent?.state || body.status}`); for (const d of r.decisions || []) out(`decision: ${d.title || d.id}: ${d.choice ?? d.decision ?? d.status ?? ''}`); }
      return 0;
    }
    if (cmd === 'ask') {
      const [agent, ...t] = rest; const title = t.join(' ');
      if (!agent || !title) throw new Usage('usage: cortana.mjs ask <agent> "<title>" [--detail …] [--options "Merge,Hold"] [--wait]');
      const options = flags.options ? String(flags.options).split(',').map(s => s.trim()).filter(Boolean) : undefined;
      if (options && (options.length < 1 || options.length > 6)) throw new Usage('--options takes 1 to 6 choices, separated by commas');
      const timeoutS = number(flags.timeout, 'timeout') || 0;
      const a = await api.ask(agent, { title, detail: flags.detail, options, expires_in: number(flags.expires, 'expires'), phone_only: !!flags['phone-only'], dedupe_key: flags.dedupe });
      if (!flags.wait) { out(flags.json ? JSON.stringify(a) : a.id); err(`Asked on Cortana: "${a.title}" [${(a.options || []).map(o => o.label).join(' / ')}]`); return 0; }
      err(`Asked on Cortana: "${a.title}" [${(a.options || []).map(o => o.label).join(' / ')}]. Waiting for an answer…`);
      return finish(a.status === 'pending' ? await api.waitFor(a.id, { timeoutS }) : a);
    }
    if (cmd === 'wait') {
      if (!rest[0]) throw new Usage('usage: cortana.mjs wait <approval-id> [--timeout seconds]');
      return finish(await api.waitFor(rest[0], { timeoutS: number(flags.timeout, 'timeout') || 0 }));
    }
    if (cmd === 'notify') {
      const [agent, ...t] = rest; const title = t.join(' ');
      if (!agent || !title) throw new Usage('usage: cortana.mjs notify <agent> "<title>" [--body …] [--level info|success|warning|error]');
      if (flags.level && !LEVELS.includes(flags.level)) throw new Usage(`--level must be one of: ${LEVELS.join(', ')}`);
      const r = await api.notify(agent, { title, body: flags.body, level: flags.level });
      out(flags.json ? JSON.stringify(r) : `ok: sent "${r.title || clip(title, 140)}"`);
      return 0;
    }
    throw new Usage(`unknown command "${cmd}". Commands: report, ask, wait, notify, me`);
  } catch (e) {
    if (e instanceof Usage) { err(e.message); return 2; }
    err(e instanceof ApiError ? e.message + (e.status === 401 ? '\nCheck CORTANA_KEY (Cortana Settings → Agent keys).' : e.code === 'forbidden' ? '\nThis key lacks a permission; make one with "agents:write" and "approvals:rw".' : '') : 'cortana.mjs failed: ' + (e?.message || e));
    return 4;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
