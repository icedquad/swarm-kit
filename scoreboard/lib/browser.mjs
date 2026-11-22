// Node side of the browser bridge. Opens a page in headless Chrome (through browser.py) and reports what a person would see.
//   const r = await inspect(srv.base + '/', { name: 'landing', shotsDir: ctx.shots, viewports: [VIEWPORTS.phone, VIEWPORTS.desktop] });
//   r.unavailable  -> this machine has no Playwright or Chrome: return env(r.error) from the check
//   r.views[]      -> { viewport, shot, status, title, consoleErrors, pageErrors, failedRequests, lcp_ms, cls, scrollsSideways, error? }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from './core.mjs';

const PY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser.py');
export const VIEWPORTS = {
  phone: { name: 'phone', width: 390, height: 844, scale: 2, mobile: true },
  tablet: { name: 'tablet', width: 820, height: 1180 },
  desktop: { name: 'desktop', width: 1440, height: 900 },
  tv: { name: 'tv', width: 1920, height: 1080 },
};
const lastJson = text => { for (const line of String(text).trim().split('\n').reverse()) { try { return JSON.parse(line); } catch {} } return null; };

let checked;
/** { available, why }: can this machine open a browser at all? Asked once per run. */
export function available() {
  return checked ||= exec('python3', [PY, '--check'], { timeout: 30000 }).then(r => lastJson(r.out) || { available: false, why: r.code === 127 ? 'python3 is not installed' : (r.err.trim().split('\n').pop() || 'the browser helper gave no answer').slice(0, 200) });
}

export async function inspect(url, { name = 'page', shotsDir, viewports = [VIEWPORTS.desktop], waitFor, fullPage = false, settleMs = 300, timeoutMs = 15000 } = {}) {
  const a = await available();
  if (!a.available) return { ok: false, unavailable: true, error: a.why, views: [] };
  const job = path.join(os.tmpdir(), `sb-browser-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(job, JSON.stringify({ url, name, shotsDir, viewports, waitFor, fullPage, settleMs, timeoutMs }));
  const r = await exec('python3', [PY, job], { timeout: timeoutMs * viewports.length + 30000 });
  fs.rmSync(job, { force: true });
  const res = lastJson(r.out) || { ok: false, error: (r.err.trim().split('\n').pop() || 'the browser helper gave no answer').slice(0, 200) };
  res.views ||= [];
  res.shots = res.views.map(v => v.shot).filter(Boolean);
  return res;
}

/** Everything wrong with the views, in plain English. Empty list = looks healthy. Limits: { lcpMs: 2500, cls: 0.1 }. */
export function problems(res, { lcpMs = 2500, cls = 0.1, allowConsole = [] } = {}) {
  const out = [];
  if (!res.ok) return [res.error || 'the page could not be opened'];
  for (const v of res.views) {
    const at = `at ${v.viewport} size`;
    if (v.error) { out.push(`${at} the page did not load: ${v.error}`); continue; }
    if (v.status >= 400 || !v.status) out.push(`${at} the page answered ${v.status || 'nothing'}`);
    const errs = [...v.pageErrors, ...v.consoleErrors].filter(e => !allowConsole.some(a => e.includes(a)));
    if (errs.length) out.push(`${at} there ${errs.length === 1 ? 'is 1 script error' : `are ${errs.length} script errors`}: ${errs[0]}`);
    if (lcpMs && v.lcp_ms > lcpMs) out.push(`${at} the main content took ${(v.lcp_ms / 1000).toFixed(1)} s to appear (limit ${(lcpMs / 1000).toFixed(1)} s)`);
    if (cls != null && v.cls > cls) out.push(`${at} the layout jumps while loading (shift ${v.cls}, limit ${cls})`);
    if (v.scrollsSideways) out.push(`${at} the page scrolls sideways`);
  }
  return out;
}
