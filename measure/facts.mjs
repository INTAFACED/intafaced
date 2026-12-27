// What Safari does with an enlarged page, one fact at a time: real Safari, Playwright's WebKit and Chromium. node measure/facts.mjs
import { execSync, spawn } from 'node:child_process';
import http from 'node:http';
import { chromium, webkit } from 'playwright-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>facts</title><body>here'); });
await new Promise((up) => server.listen(4599, '127.0.0.1', up));
const url = 'http://127.0.0.1:4599/';
const asks = `(async () => {
  const out = {}, host = document.createElement('div'); document.body.append(host);
  const put = (html) => { host.innerHTML = html; return host.querySelector('.x'); };
  const wide = (html) => put(html).getBoundingClientRect().width;
  // 1 is right, 2 says that the engine compares the enlarged width with the length as it was written.
  const cq = (size, q, zoom) => { put('<style>.x{width:1px}@container (' + q + '){.x{width:7px}}</style><div style="zoom:' + zoom + ';width:' + size + 'px;font-size:10px;container-type:inline-size"><div class="x"></div></div>'); return getComputedStyle(host.querySelector('.x')).width; };
  out.containerPx = [cq(20, 'width > 30px', 1), cq(20, 'width > 30px', 2)];
  out.containerEm = [cq(100, 'width > 15em', 1), cq(100, 'width > 15em', 2)];
  const root = document.documentElement; root.style.zoom = '2'; out.containerPxRoot = cq(20, 'width > 30px', 1); out.containerEmRoot = cq(100, 'width > 15em', 1); root.style.zoom = '';
  const ls = (v, z) => wide('<span class="x" style="zoom:' + z + ';display:inline-block;font:10px monospace;letter-spacing:' + v + '">aaaaaaaaaa</span>');
  out.letterEm = [ls('-.1em', 1), ls('-.1em', 2)]; out.letterCalc = [ls('calc(-.1em)', 1), ls('calc(-.1em)', 2)]; out.letterPx = [ls('-1px', 1), ls('-1px', 2)];
  const still = (z, how) => { const x = put('<div style="zoom:' + z + ';position:relative;display:flex;align-items:center;height:64px;width:200px"><div class="x" style="position:absolute;height:28px;width:10px;' + how + '"></div></div>'); return x.getBoundingClientRect().top - x.parentElement.getBoundingClientRect().top; };
  out.stillInFlex = [still(1, ''), still(2, '')]; out.stillPlaced = [still(1, 'inset-block:0;margin-block:auto'), still(2, 'inset-block:0;margin-block:auto')];
  const ink = async (svg, z, side, times = 1, ms = 0) => {
    const image = new Image(), W = side * z;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + W + '"><foreignObject width="' + W + '" height="' + W + '"><html xmlns="http://www.w3.org/1999/xhtml" style="zoom:' + z + '"><body style="margin:0">' + svg + '</body></html></foreignObject></svg>');
    await image.decode(); const c = new OffscreenCanvas(W, W), x = c.getContext('2d');
    for (let n = 0; n < times; n++) { if (n) await new Promise((r) => setTimeout(r, ms)); x.fillStyle = '#fff'; x.fillRect(0, 0, W, W); x.drawImage(image, 0, 0); }
    const d = x.getImageData(0, 0, W, W).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 255 - d[i]; return Math.round((sum / 255 / z / z) * 10) / 10;
  };
  const line = (how, box = 20) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" style="display:block;width:' + box + 'px;height:' + box + 'px"><path d="M0 10H20" stroke="#000" ' + how + '/></svg>';
  for (const [name, how] of Object.entries({ attr: 'stroke-width="2"', css: 'style="stroke-width:2"', cssPx: 'style="stroke-width:2px"', cssHalf: 'style="stroke-width:1"', cssCalc: 'style="stroke-width:calc(2)"', dashAttr: 'stroke-width="2" stroke-dasharray="2 6"', dashCss: 'stroke-width="2" style="stroke-dasharray:2 6"', dashOffCss: 'stroke-width="2" stroke-dasharray="4 16" style="stroke-dashoffset:-14"', dashOffAttr: 'stroke-width="2" stroke-dasharray="4 16" stroke-dashoffset="-14"' })) out['line ' + name] = [await ink(line(how), 1, 20), await ink(line(how), 2, 20)];
  const c = new OffscreenCanvas(400, 400), x = c.getContext('2d'); for (let n = 0; n < 400; n++) { x.fillStyle = 'rgb(' + (n % 90) + ',0,0)'; x.fillRect(n, 0, 1, 400); }
  const data = await new Promise(async (go) => { const r = new FileReader(); r.onload = () => go(r.result); r.readAsDataURL(await c.convertToBlob({ type: 'image/png' })); });
  const img = '<img src="' + data + '" style="display:block;width:20px;height:20px"/>';
  out.imageOnce = await ink(img, 2, 20); out.imageTwiceAtOnce = await ink(img, 2, 20, 2); out.imageTwiceAfter1 = await ink(img, 2, 20, 2, 1); out.imageTwiceAfter50 = await ink(img, 2, 20, 2, 50);
  out.webp = (await c.convertToBlob({ type: 'image/webp', quality: 1 })).type;
  try { const s = new CSSStyleSheet(); s.replaceSync('b{color:red}'); out.sheet = true; } catch (e) { out.sheet = String(e); }
  return JSON.stringify(out);
})()`;
const tell = (who, json) => { for (const [k, v] of Object.entries(JSON.parse(json))) console.log('FACT', who, k, JSON.stringify(v)); };
async function real() {
  try { execSync('sudo safaridriver --enable', { stdio: 'inherit' }); } catch (e) { console.log('enable', String(e).slice(0, 200)); }
  const d = spawn('safaridriver', ['-p', '4600'], { stdio: 'inherit' }); await wait(3000);
  const ask = async (method, at, body) => { const r = await fetch('http://127.0.0.1:4600' + at, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 400)); return j.value; };
  try {
    const { sessionId, capabilities } = await ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }), s = '/session/' + sessionId;
    await ask('POST', s + '/timeouts', { script: 60000 }); await ask('POST', s + '/url', { url }); await wait(1000);
    const got = await ask('POST', s + '/execute/async', { script: `const done = arguments[arguments.length - 1]; ${asks}.then(done, (e) => done('FAILED ' + e));`, args: [] });
    if (got.startsWith('FAILED')) console.log('FACT real', got); else tell('safari ' + capabilities.browserVersion, got);
    await ask('DELETE', s);
  } catch (e) { console.log('FACT real failed', String(e).slice(0, 400)); }
  d.kill();
}
if (process.platform === 'darwin') await real();
execSync('node measure/node_modules/playwright-core/cli.js install webkit chromium', { stdio: 'inherit' });
for (const [who, engine] of [['webkit', webkit], ['chromium', chromium]]) {
  const b = await engine.launch(), p = await b.newPage(); await p.goto(url);
  try { tell(who + ' ' + b.version(), await p.evaluate(asks)); } catch (e) { console.log('FACT', who, 'failed', String(e).slice(0, 400)); }
  await b.close();
}
process.exit(0);
