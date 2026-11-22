// Small shared pieces every check can use. No dependencies.
import { spawn } from 'node:child_process';

export const pass = (reason = '', extra = {}) => ({ pass: true, reason, ...extra });
export const fail = (reason = 'failed', extra = {}) => ({ pass: false, reason, ...extra });
/** An environment note: something this machine is missing (no Docker, no Chrome). Listed in the report, not counted in the score. */
export const env = reason => ({ env: true, reason });
/** Throw from a check to fail it with a plain-English reason. */
export class Fail extends Error {}
export const must = (cond, reason) => { if (!cond) throw new Fail(reason); };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function until(f, ms = 3000, step = 50) { const end = Date.now() + ms; for (;;) { const v = await f(); if (v || Date.now() > end) return v; await sleep(step); } }

/** Run a program and collect what it printed. Never throws: { code, out, err, timedOut }. */
export function exec(cmd, args = [], { cwd, env: extraEnv, timeout = 120000, input, shell = false, max = 4e6 } = {}) {
  return new Promise(resolve => {
    let out = '', err = '', timedOut = false, done = false;
    const finish = code => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err, timedOut }); };
    let child;
    try { child = spawn(cmd, args, { cwd, env: { ...process.env, ...extraEnv }, shell, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }); }
    catch (e) { return resolve({ code: 127, out: '', err: String(e.message || e), timedOut: false }); }
    const kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
    child.stdout.on('data', d => { if (out.length < max) out += d; });
    child.stderr.on('data', d => { if (err.length < max) err += d; });
    child.on('error', e => { err += String(e.message || e); finish(127); });
    child.on('close', code => finish(code ?? (timedOut ? 124 : 1)));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
export const lastLines = (text, n = 2, max = 200) => String(text || '').trim().split('\n').filter(Boolean).slice(-n).join(' | ').slice(0, max);
