// A local stand-in for the parts of Cortana's API that inbox/cortana.mjs uses, with the same rules as the real server
// (battlestation/server/agents/service.mjs): Bearer csk_ keys, {error:{code,message}} errors, status/option/length limits,
// long-poll on GET /api/v1/approvals/:id?wait=N, dedupe_key, and "danger" styling for no-type options.
//   const s = await startStandin();  s.url, s.key, s.calls, s.agents, s.approvals, s.notifications
//   s.decide(id, 'Merge') · s.expire(id) · s.cancel(id) · s.autoDecide = 'Merge' | (approval => choice) · s.failNext(503) · await s.close()
import http from 'node:http';

const STATUS = { running: 'running', live: 'running', working: 'running', busy: 'running', active: 'running', idle: 'idle', done: 'idle', waiting: 'idle', sleeping: 'idle', paused: 'idle', error: 'error', failed: 'error', blocked: 'error', stuck: 'stuck' };
const slugify = raw => String(raw ?? '').toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const styleOf = low => /^(approve|accept|yes|ok|okay|confirm|allow|ship|buy|send|order|deploy|merge|proceed|go|do)\b/.test(low) ? 'primary' : /^(reject|no|not|deny|cancel|decline|stop|block|skip|hold|never)\b/.test(low) ? 'danger' : 'default';

export async function startStandin({ key = 'csk_' + 'standin'.repeat(6) + 'ab', scopes = ['agents:write', 'approvals:rw'], boundAgent = null } = {}) {
  const s = { key, calls: [], agents: {}, approvals: new Map(), notifications: [], autoDecide: null, autoDecideAfterMs: 30, _fail: [], _waiters: new Map(), _n: 0 };
  class E extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
  const bad = m => new E(400, 'bad_request', m);
  const text = (v, name, max, required) => { if (v == null || v === '') { if (required) throw bad(`${name} is required.`); return ''; } if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} must be text.`); const t = String(v).trim(); if (t.length > max) throw bad(`${name} must be at most ${max} characters.`); return t; };
  const num = (v, name, { min = 0, max, int = false } = {}) => { if (v == null || v === '') return null; const n = typeof v === 'string' ? Number(v) : v; if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw bad(`${name} must be a ${int ? 'whole ' : ''}number from ${min} to ${max}.`); return n; };
  const slugFor = (raw, required = true) => { if (raw == null || raw === '') { if (boundAgent) return boundAgent; if (required) throw bad('agent is required.'); return null; } const slug = slugify(raw); if (!slug) throw bad('agent must be an agent id.'); if (boundAgent && boundAgent !== slug) throw new E(403, 'wrong_agent', `This key belongs to the agent "${boundAgent}" and cannot act as "${slug}".`); return slug; };
  const ensure = slug => (s.agents[slug] ||= { id: slug, name: slug, status: 'unknown', cost_usd: 0, tokens_in: 0, tokens_out: 0, reports: 0 });
  const out = a => { const o = a.options.find(x => x.id === a.choice); return { id: a.id, agent: a.agent, agent_name: a.agent ? s.agents[a.agent]?.name || a.agent : 'API', title: a.title, detail: a.detail, options: a.options, status: a.status, phone_only: a.phone_only, choice: a.choice, choice_label: o?.label || null, note: a.note, decided_by: a.decided_by, created_at: new Date(a.created_at).toISOString(), expires_at: new Date(a.expires_at).toISOString(), decided_at: a.decided_at ? new Date(a.decided_at).toISOString() : null }; };
  const wake = id => { for (const w of s._waiters.get(id) || []) w(); s._waiters.delete(id); };
  const sweep = () => { for (const a of s.approvals.values()) if (a.status === 'pending' && a.expires_at <= Date.now()) { a.status = 'expired'; a.decided_at = a.expires_at; wake(a.id); } };

  s.decide = (id, choice, { by = 'Fitz', note = '' } = {}) => { const a = s.approvals.get(id); if (!a) throw new Error('no such approval'); const o = a.options.find(x => x.id.toLowerCase() === String(choice).toLowerCase()); if (!o) throw new Error('bad_choice'); if (a.status !== 'pending') throw new Error('already_' + a.status); Object.assign(a, { status: 'decided', choice: o.id, decided_by: by, note, decided_at: Date.now() }); wake(id); return out(a); };
  s.expire = id => { const a = s.approvals.get(id); a.expires_at = Date.now() - 1; sweep(); };
  s.cancel = id => { const a = s.approvals.get(id); a.status = 'cancelled'; a.decided_at = Date.now(); wake(id); };
  s.failNext = (status, n = 1) => { for (let i = 0; i < n; i++) s._fail.push(status); };

  const routes = {
    'GET /api/v1/me': () => ({ household: { name: 'Stand-in household', plan: 'pro' }, key: { id: 'key_1', name: 'swarm', scopes, agent: boundAgent }, limits: { max_agents: 500 }, agents: Object.keys(s.agents).length }),
    'POST /api/v1/agents/:slug/heartbeat': ({ params, body, need }) => {
      need('agents:write');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object.');
      const a = ensure(slugFor(params.slug));
      const cost = num(body.cost_usd, 'cost_usd', { max: 100000 }), tin = num(body.tokens_in, 'tokens_in', { max: 1e11, int: true }), tout = num(body.tokens_out, 'tokens_out', { max: 1e11, int: true });
      if ('name' in body) a.name = text(body.name, 'name', 60) || a.name;
      if ('role' in body) a.role = text(body.role, 'role', 200);
      if ('model' in body) a.model = text(body.model, 'model', 80);
      if ('status' in body && body.status != null) { const st = STATUS[String(body.status).trim().toLowerCase()]; if (!st) throw bad('status must be one of: running, idle, error, stuck.'); a.status = st; } else if (a.status === 'unknown') a.status = 'running';
      if ('task' in body) a.task = text(body.task, 'task', 200);
      if ('progress' in body) { const p = num(body.progress, 'progress', { max: 100 }); if (p == null) delete a.progress; else a.progress = p; }
      a.cost_usd += cost || 0; a.tokens_in += tin || 0; a.tokens_out += tout || 0; a.reports++; a.lastSeen = new Date().toISOString();
      const decisions = [...s.approvals.values()].filter(x => x.agent === a.id && ['decided', 'expired'].includes(x.status) && !x.delivered).map(x => { x.delivered = true; return { type: 'approval', id: x.id, title: x.title, status: x.status, choice: x.choice, choice_label: x.options.find(o => o.id === x.choice)?.label || null, note: x.note, decided_at: new Date(x.decided_at).toISOString() }; });
      return { ok: true, agent: { id: a.id, state: a.status === 'running' ? 'live' : a.status }, decisions };
    },
    'POST /api/v1/approvals': ({ body, need }) => {
      need('approvals:rw');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object.');
      const agent = slugFor(body.agent, false); if (agent) ensure(agent);
      const title = text(body.title, 'title', 140, true), detail = text(body.detail, 'detail', 2000);
      let options = [{ id: 'Approve', label: 'Approve', style: 'primary' }, { id: 'Reject', label: 'Reject', style: 'danger' }];
      if (body.options != null) {
        if (!Array.isArray(body.options) || body.options.length < 1 || body.options.length > 6) throw bad('options must be a list of 1 to 6 choices.');
        const seen = new Set();
        options = body.options.map((o, i) => { const obj = o && typeof o === 'object' ? o : { label: o }; const label = text(obj.label ?? obj.id, `options[${i}]`, 40, true), id = text(obj.id ?? label, `options[${i}].id`, 40, true), low = id.toLowerCase(); if (seen.has(low)) throw bad(`options[${i}] repeats the choice "${id}".`); seen.add(low); return { id, label, style: ['primary', 'danger', 'default'].includes(obj.style) ? obj.style : styleOf(low) }; });
      }
      const expiresIn = num(body.expires_in, 'expires_in', { min: 1, max: 30 * 86400, int: true }) ?? 86400;
      if (body.phone_only != null && typeof body.phone_only !== 'boolean') throw bad('phone_only must be true or false.');
      const dedupe = text(body.dedupe_key, 'dedupe_key', 80) || null;
      sweep();
      if (dedupe) { const old = [...s.approvals.values()].find(a => a.dedupe === dedupe && a.agent === agent); if (old) return { ...out(old), duplicate: true }; }
      if ([...s.approvals.values()].filter(a => a.status === 'pending').length >= 40) throw new E(429, 'too_many_pending', 'There are already 40 approvals waiting. Wait for answers before asking for more.');
      const a = { id: 'apr_' + String(++s._n).padStart(4, '0'), agent, title, detail, options, status: 'pending', phone_only: body.phone_only === true, choice: null, note: '', decided_by: null, created_at: Date.now(), expires_at: Date.now() + expiresIn * 1000, decided_at: null, dedupe };
      s.approvals.set(a.id, a);
      if (s.autoDecide) setTimeout(() => { try { const c = typeof s.autoDecide === 'function' ? s.autoDecide(out(a)) : s.autoDecide; if (c) s.decide(a.id, c); } catch {} }, s.autoDecideAfterMs);
      return out(a);
    },
    'GET /api/v1/approvals/:id': async ({ params, query, need, res }) => {
      need('approvals:rw'); sweep();
      const a = s.approvals.get(params.id);
      if (!a || (boundAgent && a.agent !== boundAgent)) throw new E(404, 'not_found', 'No such approval.');
      const wait = Math.max(0, Math.min(25, Number(query.get('wait')) || 0));
      if (wait && a.status === 'pending') await new Promise(done => {
        const fin = () => { clearTimeout(t); done(); };
        const t = setTimeout(() => { sweep(); fin(); }, Math.min(wait * 1000, Math.max(0, a.expires_at - Date.now()) + 20));
        (s._waiters.get(a.id) || s._waiters.set(a.id, new Set()).get(a.id)).add(fin); res.on('close', fin);
      });
      return out(a);
    },
    'POST /api/v1/notifications': ({ body, need }) => {
      need('agents:write');
      const agent = slugFor(body.agent, false); if (agent) ensure(agent);
      const title = text(body.title, 'title', 140, true), msg = text(body.body, 'body', 1000);
      const level = body.level == null || body.level === '' ? 'info' : String(body.level).toLowerCase();
      if (!['info', 'success', 'warning', 'error'].includes(level)) throw bad('level must be one of: info, success, warning, error.');
      const n = { id: 'msg_' + (s.notifications.length + 1), agent, title, body: msg, level, at: new Date().toISOString() };
      s.notifications.push(n); return n;
    },
  };
  const table = Object.entries(routes).map(([k, fn]) => { const [method, p] = k.split(' '); return { method, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn }; });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); let raw = ''; for await (const c of req) raw += c;
    const send = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    let body; try { body = raw ? JSON.parse(raw) : undefined; } catch { return send(400, { error: { code: 'bad_json', message: 'Body is not valid JSON.' } }); }
    s.calls.push({ method: req.method, path: url.pathname, query: url.search, body, auth: req.headers.authorization || '' });
    try {
      if (s._fail.length) { const st = s._fail.shift(); throw new E(st, st === 429 ? 'rate_limited' : 'server_error', 'stand-in failure'); }
      const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (bearer !== s.key) throw new E(401, 'unauthorized', 'Send an API key: "Authorization: Bearer csk_...".');
      const r = table.find(t => t.method === req.method && t.re.test(url.pathname));
      if (!r) throw new E(404, 'not_found', 'No such route.');
      const need = scope => { if (!scopes.includes(scope)) throw new E(403, 'forbidden', `This key lacks the "${scope}" scope.`); };
      send(200, await r.fn({ params: Object.fromEntries(Object.entries(r.re.exec(url.pathname).groups || {}).map(([k, v]) => [k, decodeURIComponent(v)])), query: url.searchParams, body, need, res }));
    } catch (e) { if (res.headersSent) return; if (e instanceof E) send(e.status, { error: { code: e.code, message: e.message } }, e.status === 429 ? { 'retry-after': '1' } : {}); else send(500, { error: { code: 'server_error', message: String(e.message) } }); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.close = () => new Promise(ok => { for (const id of [...s._waiters.keys()]) wake(id); server.closeAllConnections?.(); server.close(ok); });
  return s;
}
