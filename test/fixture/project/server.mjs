// A tiny product for the scoreboard's own tests: a home page, a health route, and one feature that exists only when
// the file "feature.on" does (so a test can "build" it between runs).
import http from 'node:http';
import fs from 'node:fs';
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture</title>
<link rel="icon" href="data:,"><style>body{font:18px system-ui;margin:0;padding:32px;background:#111;color:#eee}h1{font-size:40px}</style></head>
<body><h1>Fixture product</h1><p>A page for the scoreboard to look at.</p>${process.env.FIXTURE_BREAK_PAGE ? '<script>nope()</script>' : ''}</body></html>`;
http.createServer((req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  if (req.url === '/health') return send(200, 'application/json', '{"ok":true}');
  if (req.url === '/') return send(200, 'text/html', page);
  if (req.url === '/api/feature' && fs.existsSync(new URL('./feature.on', import.meta.url))) return send(200, 'application/json', '{"feature":true}');
  send(404, 'application/json', '{"error":{"code":"not_found"}}');
}).listen(Number(process.env.PORT) || 0, '127.0.0.1');
