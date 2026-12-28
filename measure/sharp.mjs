// Is the picture as sharp on a layer of its own? It is laid over the page both ways, and the screen is compared with the file, dot by dot. node measure/sharp.mjs <dists> <out>
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] });
for (const [name, width, height, dpr, mobile] of [['win', 1536, 730, 1.25], ['win-odd', 1537, 731, 1.25], ['win-150', 1280, 601, 1.5], ['mac', 1710, 980, 2], ['one', 1920, 1000, 1], ['phone', 390, 844, 3, true]]) {
  const server = await serve(path.join(dists, 'new'), { visitor: false }), c = await b.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: !!mobile, hasTouch: !!mobile, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', bypassCSP: true }), p = await c.newPage();
  await livePrices(p, recording, () => recording.at).ready;
  await p.goto('/home', { waitUntil: 'commit' }); await wait(11000);
  const data = await p.evaluate(async () => {
    const key = () => Object.keys(localStorage).find((k) => k.endsWith('.home-picture')), t = performance.now();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));
    while (!key() && performance.now() - t < 30000) await new Promise((r) => setTimeout(r, 50));
    const note = JSON.parse(localStorage[key()]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob();
    return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
  });
  await p.goto('about:blank');
  for (const how of ['as it is', 'own layer']) {
    await p.setContent('<body style="margin:0;background:#000">');
    await p.evaluate(async ([data, own]) => { const i = new Image(); i.src = data; await i.decode(); i.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:auto' + (own ? ';will-change:transform' : ''); const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0'; host.append(i); document.body.append(host); }, [data, how === 'own layer']);
    await wait(500);
    const shot = await p.screenshot(); fs.writeFileSync(path.join(out, `sharp-${name}-${how.replace(/ /g, '-')}.png`), shot);
    const by = await p.evaluate(async ([a, b]) => {
      const read = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(i.naturalWidth, i.naturalHeight), x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height); };
      const [x, y] = [await read(a), await read(b)], w = Math.min(x.width, y.width), h = Math.min(x.height, y.height); let most = 0, sum = 0, off = 0;
      for (let n = 0; n < h; n++) for (let m = 0; m < w; m++) { const i = (n * x.width + m) * 4, j = (n * y.width + m) * 4, d = Math.max(Math.abs(x.data[i] - y.data[j]), Math.abs(x.data[i + 1] - y.data[j + 1]), Math.abs(x.data[i + 2] - y.data[j + 2])); most = Math.max(most, d); sum += d; if (d > 8) off++; }
      return { file: [x.width, x.height], screen: [y.width, y.height], most, mean: +(sum / w / h).toFixed(3), offShare: +((off / w / h) * 100).toFixed(2) };
    }, [data, 'data:image/png;base64,' + shot.toString('base64')]);
    console.log('SHARP', process.platform, name, how, JSON.stringify(by));
  }
  await c.close(); server.close();
}
await b.close(); process.exit(0);
