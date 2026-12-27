import http from 'node:http';
import { webkit, devices } from '@playwright/test';
import { execSync } from 'node:child_process';
const [,, LOOPS='4', MINUTES='10', IDLE='0'] = process.argv;
const js = 'x'.repeat(200000);
let seen = new Map(); // key -> [paths]
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const k = u.searchParams.get('k') ?? 'none';
  if (!seen.has(k)) seen.set(k, []); seen.get(k).push(`${u.pathname}@${Date.now()}`);
  if (u.pathname === '/login') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><html><head><link rel=stylesheet href="/a.css?k=${k}"><script type=module src="/a.js?k=${k}"></script><script type=module src="/b.js?k=${k}"></script></head><body><div id=root></div></body></html>`); }
  else if (u.pathname.endsWith('.css')) { res.writeHead(200, { 'content-type': 'text/css' }); res.end('body{color:red}'); }
  else { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(`/*${js}*/document.getElementById('root').append('drawn')`); }
});
let conns = 0; server.on('connection', () => conns++);
await new Promise((r) => server.listen(3210, '127.0.0.1', r));
const until = Date.now() + Number(MINUTES) * 60000;
const stats = { first: [0, 0], second: [0, 0] }; const slow = [];
const phone = { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } }; delete phone.defaultBrowserType;
let n = 0;
const race = (p, ms, w) => Promise.race([p.then((v) => v ?? 'ok', (e) => 'ERR ' + String(e.message).split('\n')[0]), new Promise((r) => setTimeout(r, ms, w ?? 'NOTHING'))]);
async function prepare(page) {
  for (const f of ['__a', '__b', '__c', '__d', '__e']) await page.exposeFunction(f, () => 1);
  await page.addInitScript(() => { window.__w = 1; window.dispatchEvent(new CustomEvent('eip6963:announceProvider')); });
}
async function visit(context, which, id) {
  const page = await context.newPage(); await prepare(page);
  if (IDLE !== '0') await new Promise((r) => setTimeout(r, Number(IDLE)));
  const k = `${which}${id}`; const ev = []; const t = Date.now();
  page.on('request', (r) => ev.push('req ' + new URL(r.url()).pathname + '+' + (Date.now() - t))); page.on('framenavigated', () => ev.push('commit+' + (Date.now() - t)));
  page.on('domcontentloaded', () => ev.push('dom+' + (Date.now() - t))); page.on('crash', () => ev.push('crash'));
  stats[which][0]++;
  const r = await race(page.goto(`http://127.0.0.1:3210/login?k=${k}`, { timeout: 0 }).then(() => 'ok'), 20000);
  const took = Date.now() - t; slow.push(took);
  if (r === 'ok') { seen.delete(k); return { page, ok: true }; }
  stats[which][1]++;
  console.log(`LAB hang ${which} ${id} ${r} url=${page.url()} events=[${ev.join(' ')}] server=[${(seen.get(k) ?? []).map((x) => x.split('@')[0] + '+' + (x.split('@')[1] - t)).join(' ')}]`);
  console.log('LAB  evaluate ' + await race(page.evaluate(() => document.readyState + ' ' + document.documentElement.outerHTML.length), 5000));
  const p2 = await race(context.newPage(), 5000); 
  if (typeof p2 === 'object') { await race(prepare(p2), 5000); console.log('LAB  new page, same context: ' + await race(p2.goto(`http://127.0.0.1:3210/login?k=${k}n`, { timeout: 0 }).then(() => 'ok'), 10000)); }
  else console.log('LAB  new page: ' + p2);
  const again = await race(page.goto(`http://127.0.0.1:3210/login?k=${k}a`, { timeout: 0 }).then(() => 'ok'), 10000);
  console.log('LAB  same page again: ' + again);
  const b = context.browser(); const c2 = await race(b.newContext(phone), 5000);
  if (typeof c2 === 'object') { const p3 = await race(c2.newPage(), 5000); if (typeof p3 === 'object') console.log('LAB  new context: ' + await race(p3.goto(`http://127.0.0.1:3210/login?k=${k}c`, { timeout: 0 }).then(() => 'ok'), 10000)); }
  try { console.log(execSync("ps -eo pid,ppid,etimes,stat,wchan:20,args | grep -i 'webkit\\|minibrowser' | grep -v grep | cut -c1-150 | sed 's/^/LAB  ps /'").toString().split('\n').slice(0, 24).join('\n')); } catch {}
  return { page, ok: false };
}
async function loop() {
  while (Date.now() < until) {
    const id = n++; const browser = await webkit.launch();
    try {
      const context = await browser.newContext(phone);
      const a = await visit(context, 'first', id);
      if (a.ok) { await context.newPage().then((p) => p.close()); await visit(context, 'second', id); }
    } catch (e) { console.log('LAB error ' + String(e.message).split('\n')[0]); }
    await race(browser.close(), 10000);
  }
}
await Promise.all(Array.from({ length: Number(LOOPS) }, loop));
slow.sort((a, b) => a - b); const p = (q) => slow[Math.floor(q * (slow.length - 1))];
console.log(`LAB sum loops ${LOOPS} idle ${IDLE} first ${stats.first} second ${stats.second} p50 ${p(0.5)} p99 ${p(0.99)} p999 ${p(0.999)} max ${p(1)}`);
process.exit(0);
