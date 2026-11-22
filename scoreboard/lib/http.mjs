// Start the project's server on a random free port, wait until it answers, and talk to it.
//   const srv = await startServer({ command: 'node server.mjs', health: '/health', cwd: ctx.root });
//   const r = await get(srv.base + '/api/things');   // { status, ok, json, text, headers }
//   await srv.stop();
// The port is always a random one between 20000 and 60000, so it never collides with real services on the machine.
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { sleep, Fail } from './core.mjs';

export async function freePort() {
  for (;;) {
    const port = 20000 + crypto.randomInt(40000);
    const ok = await new Promise(r => { const s = http.createServer(); s.once('error', () => r(false)); s.listen(port, '127.0.0.1', () => s.close(() => r(true))); });
    if (ok) return port;
  }
}

/**
 * command: a shell command. The port is passed as the PORT setting and replaces "{port}" in the command.
 * health:  a path that answers 2xx once the server is ready (default "/"). waitSeconds: how long to wait (default 15).
 */
export async function startServer({ command, cwd, env = {}, health = '/', waitSeconds = 15, portEnv = 'PORT', host = '127.0.0.1' } = {}) {
  if (!command) throw new Fail('no server command configured (set server.command in scoreboard.config.mjs)');
  const port = await freePort(), base = `http://${host}:${port}`;
  let log = '';
  const child = spawn(command.replaceAll('{port}', String(port)), { cwd, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, [portEnv]: String(port) } });
  child.stdout.on('data', d => { if (log.length < 2e5) log += d; }); child.stderr.on('data', d => { if (log.length < 2e5) log += d; });
  let exited = false; child.on('exit', () => { exited = true; }); child.on('error', e => { exited = true; log += String(e.message); });
  const stop = () => new Promise(ok => {
    if (exited) return ok();
    child.once('exit', ok);
    try { process.kill(-child.pid, 'SIGTERM'); } catch { ok(); }
    setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 3000).unref();
  });
  const end = Date.now() + waitSeconds * 1000;
  while (Date.now() < end && !exited) {
    try { const r = await fetch(base + health, { signal: AbortSignal.timeout(1000) }); await r.arrayBuffer(); if (r.ok) return { base, port, child, log: () => log, stop }; } catch {}
    await sleep(60);
  }
  await stop();
  const tail = log.trim().split('\n').slice(-3).join(' | ').slice(0, 300);
  throw new Fail(exited ? `the server stopped right after starting: ${tail || 'no output'}` : `the server did not answer ${health} within ${waitSeconds} s: ${tail || 'no output'}`);
}

/** One request. Never throws on HTTP errors; throws Fail only when nothing answers. */
export async function request(method, url, body, { headers = {}, token, timeout = 15000, redirect = 'manual' } = {}) {
  const h = { accept: 'application/json, text/html;q=0.9, */*;q=0.5', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined && typeof body !== 'string') h['content-type'] ||= 'application/json';
  let r;
  try { r = await fetch(url, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), redirect, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new Fail(`${method} ${new URL(url).pathname} did not answer (${e.cause?.code || e.name || e.message})`); }
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, ok: r.ok, json, text, headers: r.headers, method, path: new URL(url).pathname };
}
export const get = (url, o) => request('GET', url, undefined, o);
export const post = (url, body = {}, o) => request('POST', url, body, o);
export const put = (url, body = {}, o) => request('PUT', url, body, o);
export const del = (url, o) => request('DELETE', url, undefined, o);

/** Fail with a readable reason unless the response is 2xx. A 404 or 405 reads as "not built yet". */
export function need(r, what) {
  if (r.ok) return r;
  const why = r.status === 404 || r.status === 405 ? 'is not built yet' : `answered ${r.status}` + (r.json?.error ? ` (${String(r.json.error.message || r.json.error.code || r.json.error).slice(0, 80)})` : '');
  throw new Fail(`${what}: ${r.method} ${r.path} ${why}`);
}
