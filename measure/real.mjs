// The real Safari, as a person opens it: on the Mac by `open`, on an iPhone in Apple's simulator. The page tells its own story to a small door beside it.
// node measure/real.mjs <dists> <out>
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { livePrices } from '../apps/customer/speed/replay.mjs';
execSync('npm install --no-save --prefix measure ws@8 >/dev/null 2>&1');
const { WebSocketServer } = await import('ws');
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms)), DOOR = 4601;
let turn = '', tells = () => {};
const door = http.createServer((q, r) => {
  const chunks = []; q.on('data', (c) => chunks.push(c)); q.on('end', () => {
    r.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }).end('ok');
    if (q.method !== 'POST') return;
    const said = JSON.parse(Buffer.concat(chunks).toString());
    if (said.data) { fs.writeFileSync(path.join(out, `real-${turn}-${said.is}.${said.type.split('/')[1]}`), Buffer.from(said.data.split(',')[1], 'base64')); delete said.data; }
    console.log('REAL', turn, JSON.stringify(said)); tells(said);
  });
}).listen(DOOR);
const chunks = fs.readdirSync(path.join(dists, 'new/assets')).filter((f) => /^last-(home|picture)-.*\.js$/.test(f));
const probe = `(() => {
  const CHUNKS = ${JSON.stringify(chunks)};
  const tell = (said) => fetch('http://localhost:${DOOR}/', { method: 'POST', body: JSON.stringify(said) }).catch(() => {});
  const errors = []; addEventListener('error', (e) => errors.push(String(e.error && e.error.stack || e.message).slice(0, 300))); addEventListener('unhandledrejection', (e) => errors.push('PROMISE ' + String(e.reason && e.reason.stack || e.reason).slice(0, 300)));
  const back = !!localStorage.getItem('__back'), t = {}, read = (blob) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const see = () => {
    const f = document.getElementById('desk-frame'), at = Math.round(performance.now()); if (f) t.frame ??= at;
    if (window.__ifcFrame && window.__ifcFrame.said) t.said ??= at;
    const img = f && f.shadowRoot && f.shadowRoot.querySelector('img[style*="pointer-events"]'); if (img && getComputedStyle(img).opacity !== '0') { t.last ??= at; t.lastEnd = at; }
    if (document.querySelector('#root .glass, #root .ph, #root .summit')) t.real ??= at; if (f && t.real) t.frameEnd = at; requestAnimationFrame(see);
  }; requestAnimationFrame(see);
  addEventListener('load', async () => {
    const plain = async () => { const o = {}; for (const type of ['image/webp', 'image/png']) try { const c = new OffscreenCanvas(9, 9); c.getContext('2d').fillRect(0, 0, 9, 9); o[type] = (await c.convertToBlob({ type })).type; } catch (e) { o[type] = String(e); } return o; };
    await wait(back ? 6000 : 11000);
    const is = { is: back ? 'back' : 'first', on: navigator.userAgent.slice(-60), size: [innerWidth, innerHeight, devicePixelRatio], seen: document.visibilityState, t, canvas: await plain(), session: Math.round((performance.getEntriesByType('resource').find((e) => e.name.includes('auth.refresh')) || {}).responseEnd || -1), errors };
    if (back) return tell(is);
    await tell(is); await wait(2500);
    const key = () => Object.keys(localStorage).find((k) => /\\.(last|home)-picture$/.test(k)), from = performance.now();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));
    while (!key() && performance.now() - from < 90000) await wait(50);
    const why = { secure: isSecureContext, caches: typeof caches };
    try { const c = await caches.open('__try'); await c.put('/kept/x', new Response(new Blob(['x']))); why.put = !!(await caches.match('/kept/x', { cacheName: '__try' })); await caches.delete('__try'); } catch (e) { why.put = String(e); }
    const one = document.createElement('i'); one.textContent = 'a'; one.style.cssText = 'position:absolute;visibility:hidden;zoom:2;font-size:10px'; document.body.append(one); why.wide = ['1em', '10px', '0px'].map((v) => { one.style.letterSpacing = v; return one.getBoundingClientRect().width; }); one.remove();
    if (!${JSON.stringify(process.env.STRESS ?? '')}) {} else for (const chunk of CHUNKS) try { const m = await import('/assets/' + chunk); if (m.take) { const from = performance.now(), got = await m.take(() => true); why[chunk.slice(0, 14)] = got ? [got.picture ? got.picture.type + ' ' + got.picture.size : Object.keys(got).join(), Math.round(performance.now() - from)] : 'null'; if (got && got.picture) await tell({ is: 'taken', type: got.picture.type, data: await read(got.picture) }); } } catch (e) { why[chunk.slice(0, 14)] = String(e && e.stack || e).slice(0, 300); }
    why.stands = [...document.querySelectorAll('.home, .who > .live, .feed.live, [inert], .ft-reading')].map((e) => e.className).slice(0, 8);
    const kept = { is: 'kept', why, key: (key() || 'NONE').slice(-14), after: Math.round(performance.now() - from), errors };
    if (key()) { const note = JSON.parse(localStorage[key()]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob(); Object.assign(kept, { type: blob.type, size: blob.size, data: await read(blob) }); }
    await tell(kept); localStorage.setItem('__back', '1'); location.reload();
  });
})();`;
const html = path.join(dists, 'new/index.html');
fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace(/<head>/, '<head><script src="/__probe.js"></script>'));
fs.writeFileSync(path.join(dists, 'new/__probe.js'), probe);
async function go(name, address, open, shot) {
  turn = name;
  const server = await serve(path.join(dists, 'new'), { visitor: false }), port = Number(new URL(server.origin).port);
  const sockets = new WebSocketServer({ port: 0 });
  await new Promise((r) => sockets.on('listening', r));
  // The prices come to the page's own address.
  server.http.on('upgrade', (q, socket, head) => sockets.handleUpgrade(q, socket, head, (ws) => { if (/\/ws\/stream/.test(q.url)) onSocket({ send: (m) => ws.readyState === 1 && ws.send(m), onMessage: (f) => ws.on('message', (raw) => f(String(raw))), onClose: (f) => ws.on('close', f) }); else ws.close(); }));
  let onSocket = () => {}; await livePrices({ routeWebSocket: async (_, f) => void (onSocket = f) }, recording, () => recording.at).ready;
  const heard = (is, ms) => new Promise((r) => { const late = setTimeout(() => r(null), ms); tells = (said) => { if (said.is === is) { clearTimeout(late); r(said); } }; });
  try {
    const first = heard('first', 120_000); open(`http://localhost:${port}${address}`);
    if (!(await first)) console.log('REAL', name, 'never told of its first visit');
    await wait(300); shot(path.join(out, `real-${name}-live.png`));
    let shots = 0, on = true; const film = (async () => { const kept = await heard('kept', 110_000); for (; on && kept && shots < 14; shots++) shot(path.join(out, `real-${name}-back-${String(shots).padStart(2, '0')}.png`)); })();
    await film; const back = await heard('back', 60_000); on = false; if (!back) console.log('REAL', name, 'never came back');
    shot(path.join(out, `real-${name}-back.png`));
  } catch (e) { console.log('REAL', name, 'failed', String(e).slice(0, 400)); }
  sockets.close(); server.close();
}
const run = (...all) => { const r = spawnSync(all[0], all.slice(1), { encoding: 'utf8', timeout: 240_000 }); if (r.status) console.log('RUN', all.slice(0, 4).join(' '), r.status, (r.stderr || '').slice(0, 300)); return r.stdout ?? ''; };
fs.mkdirSync(out, { recursive: true });
for (const [name, address] of process.env.MAC ? [['mac-home', '/home'], ['mac-desk', '/trade/futures']] : []) { await go(name, address, (at) => run('open', '-a', 'Safari', at), (to) => run('screencapture', '-x', to)); run('pkill', '-x', 'Safari'); await wait(1500); }
const phones = JSON.parse(run('xcrun', 'simctl', 'list', 'devices', 'available', '-j') || '{"devices":{}}').devices;
const all = Object.entries(phones).flatMap(([os, some]) => some.map((one) => ({ os: os.split('.').pop(), ...one }))).filter((one) => /^iPhone/.test(one.name)); console.log('REAL phones', all.map((one) => `${one.os} ${one.name}`).join(', ').slice(0, 900));
const phone = all.filter((one) => /^iPhone \d+( Pro)?$/.test(one.name)).at(-1) ?? all.at(-1);
if (phone) {
  console.log('REAL phone', phone.os, phone.name); run('xcrun', 'simctl', 'boot', phone.udid); run('xcrun', 'simctl', 'bootstatus', phone.udid, '-b');
  // A phone that was just made has a lot of its own to do.
  await wait(60_000); const early = await serve(path.join(dists, 'new'), { visitor: false }); run('xcrun', 'simctl', 'openurl', phone.udid, early.origin + '/home'); await wait(50_000); early.close();
  await go('iphone', '/home', (at) => run('xcrun', 'simctl', 'openurl', phone.udid, at), (to) => run('xcrun', 'simctl', 'io', phone.udid, 'screenshot', to));
}
process.exit(0);
