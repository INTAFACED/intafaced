// Plays the app's build with recorded public market data. node server.mjs <dist> <rec.json> <port>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
export function serve(dist, recFile, port = 0) {
  const rec = JSON.parse(fs.readFileSync(recFile, 'utf8')),
    by = new Map();
  for (const a of rec.all) if (a.u.startsWith('/api/')) by.set(a.m + a.u, a);
  const probe = fs.readFileSync(new URL('./probe.js', import.meta.url), 'utf8').replace('__AT__', String(rec.at));
  const said = [];
  const asked = [];
  let press = () => {};
  const types = {
    js: 'text/javascript',
    css: 'text/css',
    svg: 'image/svg+xml',
    png: 'image/png',
    webp: 'image/webp',
    woff2: 'font/woff2',
    json: 'application/json',
    html: 'text/html; charset=utf-8',
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'),
      p = u.pathname;
    const send = (code, type, body, more = {}) => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...more });
      res.end(body);
    };
    if (p === '/film')
      return send(
        200,
        types.html,
        `<!doctype html><title>Film</title>${u.searchParams.has('cold') ? '' : '<script type="speculationrules">{"prerender":[{"source":"document","where":{"selector_matches":"a.to-the-desk"},"eagerness":"immediate"}]}</script>'}<body style="margin:0;background:#070808"><a class="to-the-desk" style="position:fixed;inset:0;color:#fff;font:40px sans-serif" href="/trade/futures?from=film&place=charts&layout=1">to the desk</a><script>fetch('/__go').then(() => document.querySelector('a').click())</script>`,
      );
    if (p === '/__go') {
      press = () => send(204, 'text/plain', '');
      return;
    }
    if (p === '/__probe') {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        said.push(JSON.parse(b));
        send(204, 'text/plain', '');
      });
      return;
    }
    if (p === '/probe.js') return send(200, types.js, probe);
    if (p === '/hold.css') {
      setTimeout(() => send(200, types.css, ''), 3000);
      return;
    }
    if (p.startsWith('/api/')) {
      const a =
        by.get(req.method + req.url) ?? [...by.entries()].find(([k]) => k.startsWith(req.method + p) && !k.includes('chart-candles'))?.[1];
      asked.push([Date.now(), req.method, req.url.slice(0, 120), a ? a.s : 404]);
      setTimeout(() => (a ? send(a.s, a.type, Buffer.from(a.b ?? '', 'base64')) : send(404, 'application/json', '{}')), 40);
      return;
    }
    const file = path.join(dist, path.normalize(p));
    if (path.extname(p) && fs.existsSync(file)) {
      const type = types[path.extname(p).slice(1)] ?? 'application/octet-stream';
      return send(200, type, fs.readFileSync(file), { 'cache-control': 'public, max-age=31536000, immutable' });
    }
    if (path.extname(p)) return send(404, 'text/plain', '');
    return send(
      200,
      types.html,
      fs.readFileSync(path.join(dist, 'index.html'), 'utf8').replace(/<head>/, '<head><script src="/probe.js"></script>'),
    );
  });
  return new Promise((go) =>
    server.listen(port, '127.0.0.1', () =>
      go({ port: server.address().port, said, asked, go: () => press(), close: () => server.close() }),
    ),
  );
}
