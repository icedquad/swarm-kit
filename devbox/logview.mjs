#!/usr/bin/env node
// Reads Claude Code's "stream-json" output (one JSON object per line) and makes it readable.
//   claude -p … --output-format stream-json --verbose | node logview.mjs        live view: what the agent says and does
//   node logview.mjs --summary <log>                                            one JSON line: turns, cost, last words, session id
//   node logview.mjs --status <logs dir> [running ids…]                         the table devbox/status.sh prints
// Lines that are not JSON (errors, warnings) are passed through as they are.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const short = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const toolLine = b => { const i = b.input || {}; return `${b.name} ${short(i.command || i.file_path || i.path || i.pattern || i.description || i.prompt || i.url || '', 110)}`.trim(); };

/** Fold one parsed line into a running summary. */
export function fold(sum, o) {
  if (!o || typeof o !== 'object') return sum;
  if (o.session_id) sum.session_id = o.session_id;
  if (o.type === 'system' && o.subtype === 'init') { sum.model = o.model || sum.model; sum.permission_mode = o.permissionMode || sum.permission_mode; }
  if (o.type === 'assistant' && !o.parent_tool_use_id) {
    sum.turns++;
    for (const b of o.message?.content || []) { if (b.type === 'text' && b.text?.trim()) sum.last_text = short(b.text, 200); if (b.type === 'tool_use') { sum.tools++; sum.last_tool = toolLine(b); } }
  }
  if (o.type === 'system' && o.subtype === 'permission_denied') sum.denied++;
  if (o.type === 'result') {
    sum.finished = true; sum.is_error = !!o.is_error || !!(o.subtype && o.subtype !== 'success');
    sum.result = short(o.result ?? o.subtype ?? '', 300); sum.result_kind = o.subtype || '';
    if (typeof o.total_cost_usd === 'number') sum.cost_usd = o.total_cost_usd;
    if (typeof o.num_turns === 'number') sum.turns = o.num_turns;
    if (Array.isArray(o.permission_denials)) sum.denied = Math.max(sum.denied, o.permission_denials.length);
    const u = o.usage || {}; sum.tokens_in = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0); sum.tokens_out = u.output_tokens || 0;
  }
  return sum;
}
export const empty = () => ({ turns: 0, tools: 0, denied: 0, cost_usd: null, last_text: '', last_tool: '', finished: false, is_error: false, result: '', session_id: '', model: '', other: '' });
export function summarize(file) {
  const sum = empty();
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { return sum; }
  for (const line of text.split('\n')) { if (!line.trim()) continue; if (line[0] === '{') { try { fold(sum, JSON.parse(line)); continue; } catch {} } if (!line.startsWith('==')) sum.other = short(line, 200); }
  try { sum.mtime = fs.statSync(file).mtimeMs; } catch {}
  return sum;
}
const ago = ms => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 129600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
const [mode, ...rest] = isMain ? process.argv.slice(2) : ['--none'];
if (mode === '--none') { /* imported as a library */ }
else if (mode === '--summary') console.log(JSON.stringify(summarize(rest[0])));
else if (mode === '--status') {
  const [dir, ...running] = rest;
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.log')).map(f => f.slice(0, -4)).sort() : [];
  if (!ids.length) { console.log('No agents have been launched yet (no logs in ' + dir + ').'); process.exit(0); }
  const rows = [['AGENT', 'STATE', 'TURNS', 'COST', 'LAST ACTIVITY', 'DOING / RESULT']];
  let total = 0;
  for (const id of ids) {
    const s = summarize(path.join(dir, id + '.log'));
    let code = null; try { code = fs.readFileSync(path.join(dir, id + '.exit'), 'utf8').trim(); } catch {}
    const state = running.includes(id) ? 'running' : code === '0' ? 'done' : code === 'stopped' ? 'stopped' : code !== null ? `failed (${code})` : 'not running';
    if (s.cost_usd) total += s.cost_usd;
    const doing = s.finished ? s.result : s.last_text || s.last_tool || s.other || '';
    rows.push([id, state, String(s.turns || ''), s.cost_usd != null ? '$' + s.cost_usd.toFixed(2) : '', s.mtime ? ago(s.mtime) : '', short((s.denied ? `[${s.denied} action${s.denied === 1 ? '' : 's'} refused] ` : '') + doing, 90)]);
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join('  ').trimEnd());
  if (total) console.log(`\nSpent by finished runs: $${total.toFixed(2)} (Claude Code's own estimate)`);
} else {
  // live view
  const rl = readline.createInterface({ input: process.stdin });
  const stamp = () => new Date().toTimeString().slice(0, 8);
  rl.on('line', line => {
    if (!line.trim()) return;
    let o; try { o = line[0] === '{' ? JSON.parse(line) : null; } catch { o = null; }
    if (!o) return console.log(line);
    if (o.type === 'system' && o.subtype === 'init') return console.log(`${stamp()} started · model ${o.model || '?'} · permissions ${o.permissionMode || '?'} · session ${o.session_id || '?'}`);
    if (o.type === 'system' && o.subtype === 'permission_denied') return console.log(`${stamp()}   refused: ${short(o.tool_name || o.message || JSON.stringify(o), 120)}`);
    if (o.type === 'system' && o.subtype === 'api_retry') return console.log(`${stamp()}   waiting to retry (${o.error || 'error'}, attempt ${o.attempt})`);
    if (o.type === 'assistant') for (const b of o.message?.content || []) { if (b.type === 'text' && b.text?.trim()) console.log(`${stamp()} ${o.parent_tool_use_id ? '  (helper) ' : ''}${b.text.trim()}`); if (b.type === 'tool_use') console.log(`${stamp()}   > ${toolLine(b)}`); }
    if (o.type === 'result') console.log(`\n${stamp()} ${o.is_error || (o.subtype && o.subtype !== 'success') ? 'ENDED WITH A PROBLEM' : 'FINISHED'} · ${o.num_turns ?? '?'} turns · $${typeof o.total_cost_usd === 'number' ? o.total_cost_usd.toFixed(2) : '?'}\n${o.result || o.subtype || ''}`);
  });
}
