#!/usr/bin/env node
// Opens the app in the Safari that is installed on this Mac, beside the practice stack, and takes pictures of the screen: a test browser leaves
// the blur out of its own pictures. A plain page with two drawings comes first: if those are missing too, this Mac draws none for anybody.
//   node tooling/strangers/windows-practice-stack.mjs --run node tooling/strangers/safari-look.mjs --out <folder>
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const out = process.argv[process.argv.indexOf('--out') + 1];
fs.mkdirSync(out, { recursive: true });
const ready = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'));
const read = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8' }).trim();
const about = {
  safari: read('defaults', 'read', '/Applications/Safari.app/Contents/Info', 'CFBundleShortVersionString'),
  system: read('sw_vers', '-productVersion'),
};
const shot = (name) => console.log(name, spawnSync('screencapture', ['-x', path.join(out, `${name}.png`)], { timeout: 20_000 }).status);

const PLAIN = `<!doctype html><title>plain</title><body style="background:#fff"><p>a plain page</p>
<canvas id=a width=300 height=150 style="border:1px solid #000"></canvas><canvas id=b width=300 height=150 style="border:1px solid #000"></canvas>
<canvas id=c width=1200 height=600 style="width:600px;height:300px;border:1px solid #000"></canvas><script>
for (const id of ['a','c']) { const g = document.getElementById(id).getContext('2d'); g.fillStyle='red'; g.fillRect(20,20,120,80); g.strokeStyle='blue'; g.lineWidth=6; g.beginPath(); g.moveTo(10,140); g.lineTo(290,10); g.stroke(); }
const gl = document.getElementById('b').getContext('webgl2'); if (gl) { gl.clearColor(0,0.6,0,1); gl.clear(gl.COLOR_BUFFER_BIT); } </script>`;
const plain = http.createServer((_, r) => r.setHeader('content-type', 'text/html').end(PLAIN)).listen(3999);

spawnSync('sudo', ['safaridriver', '--enable'], { stdio: 'inherit' });
const driver = spawn('safaridriver', ['-p', '4555'], { stdio: 'inherit' });
await wait(2500);
const ask = async (method, where, body) => {
  const r = await fetch(`http://127.0.0.1:4555${where}`, {
    method,
    ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  const said = await r.json();
  if (said.value?.error) throw new Error(`${where} ${said.value.error} ${said.value.message}`);
  return said.value;
};
const { sessionId } = await ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
const at = `/session/${sessionId}`;
await ask('POST', `${at}/window/rect`, { x: 0, y: 25, width: 1024, height: 740 });
const PROBE = `const done = arguments[arguments.length - 1]; let frames = 0; const from = performance.now();
const tick = () => { frames++; if (performance.now() - from < 1000) requestAnimationFrame(tick); else end(); };
const end = () => done({ seen: document.visibilityState, focus: document.hasFocus(), frames, dots: devicePixelRatio, still: matchMedia('(prefers-reduced-motion: reduce)').matches,
  canvases: [...document.querySelectorAll('canvas')].slice(0, 30).map((c) => { const b = c.getBoundingClientRect(); let inked = null, kind = '2d';
    try { const g = c.getContext('2d'); if (!g) kind = c.getContext('webgl2') ? 'webgl2' : 'none'; else if (c.width && c.height) { const d = g.getImageData(0, 0, c.width, c.height).data; inked = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) inked++; } } catch (e) { inked = String(e).slice(0, 80); }
    const s = getComputedStyle(c); return { of: c.className || c.parentElement?.className, kind, size: c.width + 'x' + c.height, box: Math.round(b.width) + 'x' + Math.round(b.height), inked, shown: s.visibility + ' ' + s.opacity }; }) });
setTimeout(end, 4000); tick();`;
const found = { about, pages: {} };
const look = async (name, address, ms) => {
  await ask('POST', `${at}/url`, { url: address });
  await wait(ms);
  shot(name);
  found.pages[name] = await ask('POST', `${at}/execute/async`, { script: PROBE, args: [] }).catch((e) => String(e).slice(0, 300));
  const own = await ask('GET', `${at}/screenshot`).catch(() => null);
  if (own) fs.writeFileSync(path.join(out, `${name}-driver.png`), Buffer.from(own, 'base64'));
  fs.writeFileSync(path.join(out, 'safari.json'), JSON.stringify(found, null, 1));
};
try {
  await look('plain', 'http://localhost:3999/', 4000);
  await look('home', `${ready.customerUrl}/home`, 22_000);
  await look('coin', `${ready.customerUrl}/coin/BTC`, 14_000);
  await look('desk', `${ready.customerUrl}/trade/futures?symbol=BTC-PERP`, 14_000);
} finally {
  await ask('DELETE', at).catch(() => {});
  driver.kill();
  plain.close();
}
