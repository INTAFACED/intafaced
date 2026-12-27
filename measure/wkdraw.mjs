// Why Safari's engine leaves Home's lines out of the picture. node measure/wkdraw.mjs <dists> <out>
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
execSync('node measure/node_modules/playwright-core/cli.js install webkit', { stdio: 'inherit' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [name, how] of Object.entries({ home: { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true } })) {
  const server = await serve(path.join(dists, 'new'), { visitor: false }), b = await webkit.launch(), c = await b.newContext({ ...how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' }), p = await c.newPage();
  p.on('pageerror', (e) => console.log('DRAW ERROR', String(e).slice(0, 200)));
  await livePrices(p, recording, () => recording.at).ready;
  await p.addInitScript(() => {
    const log = (window.__draws = []), src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { if (String(v).startsWith('data:image/svg')) window.__svg = v; src.set.call(this, v); } });
    const draw = OffscreenCanvasRenderingContext2D.prototype.drawImage, conv = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvasRenderingContext2D.prototype.drawImage = function (...a) { this.canvas.__again = () => draw.apply(this, a); return draw.apply(this, a); };
    OffscreenCanvas.prototype.convertToBlob = async function (...a) { if (window.__later && this.__again) { const again = this.__again; this.__again = null; await new Promise((r) => setTimeout(r, window.__later)); again(); } return conv.apply(this, a); };
  });
  await p.goto('/home', { waitUntil: 'commit' });
  await wait(9000);
  const chunk = fs.readdirSync(path.join(dists, 'new/assets')).find((f) => /^last-home-.*\.js$/.test(f));
  for (const later of [0, 1, 60, 600]) {
    const r = await p.evaluate(async ([chunk, later]) => {
      window.__later = later;
      const t = performance.now(), { take } = await import('/assets/' + chunk), got = await take(() => true), ms = Math.round(performance.now() - t);
      const svg = decodeURIComponent(window.__svg.slice(window.__svg.indexOf(',') + 1)), imgs = [...svg.matchAll(/<img\b[^>]*>/g)].map((m) => { const s = m[0], at = s.indexOf('src="'); return s.slice(0, 300).replace(/src="[^"]*"/, '') + ' src ' + (at < 0 ? 'NONE' : s.length); });
      const url = got && (await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(got.picture); }));
      return { ms, kB: got && Math.round(got.picture.size / 1000), url, imgs, canvases: [...document.querySelectorAll('#root canvas')].map((c) => `${c.className || c.parentElement.className} ${c.width}x${c.height} ${c.offsetWidth}`), svg };
    }, [chunk, later]).catch((e) => ({ failed: String(e).slice(0, 300) }));
    if (r.url) fs.writeFileSync(path.join(out, `${name}-later-${later}.png`), Buffer.from(r.url.split(',')[1], 'base64'));
    if (r.svg && later === 0) fs.writeFileSync(path.join(out, `${name}.svg`), r.svg);
    console.log('DRAW', name, later, r.failed ?? `${r.ms} ms ${r.kB} kB`); if (later === 0) console.log('DRAW', JSON.stringify(r.imgs).slice(0, 1800), JSON.stringify(r.canvases));
  }
  await p.screenshot({ path: path.join(out, `${name}-real.png`) });
  await b.close(); server.close();
}
process.exit(0);
