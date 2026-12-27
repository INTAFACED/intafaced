// The kept picture in Safari's and Firefox's engines: as the app draws it (zoom), and laid out small and enlarged as one (transform). node measure/wkdraw.mjs <dists> <out>
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as engines from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const engine of ['webkit', 'firefox']) {
  execSync(`node measure/node_modules/playwright-core/cli.js install ${engine}`, { stdio: 'inherit' });
  for (const [name, [url, how, chunkIs]] of Object.entries({ home: ['/home', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, /^last-home-.*\.js$/], phone: ['/home', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, ...(engine === 'webkit' ? { isMobile: true } : {}) }, /^last-home-.*\.js$/], desk: ['/trade/futures', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, /^last-picture-.*\.js$/] })) {
    const server = await serve(path.join(dists, 'new'), { visitor: false }), b = await engines[engine].launch(), c = await b.newContext({ ...how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' }), p = await c.newPage();
    p.on('pageerror', (e) => console.log('DRAW ERROR', String(e).slice(0, 200)));
    await livePrices(p, recording, () => recording.at).ready;
    await p.addInitScript(() => { const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'); Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { if (String(v).startsWith('data:image/svg+xml;charset')) window.__svg = v; src.set.call(this, v); } }); });
    await p.goto(url, { waitUntil: 'commit' }); await wait(9000);
    const chunks = fs.readdirSync(path.join(dists, 'new/assets')).filter((f) => chunkIs.test(f));
    await p.screenshot({ path: path.join(out, `${engine}-${name}-real.png`) });
    const r = await p.evaluate(async (chunks) => {
      let got = null; for (const chunk of chunks) { const m = await import('/assets/' + chunk); if (m.take) got = await (m.take.length > 1 ? m.take(JSON.parse(localStorage['ifc-none'] ?? 'null'), 'BTC-PERP') : m.take(() => true)); }
      if (!window.__svg) return { failed: 'no svg, ' + chunks + ' ' + (got && got.picture.size) };
      const svg = decodeURIComponent(window.__svg.slice(window.__svg.indexOf(',') + 1)), [, w, h] = /width="(\d+)" height="(\d+)"/.exec(svg), Z = Number(document.documentElement.style.zoom) || 1, { width, height } = document.documentElement.getBoundingClientRect();
      const small = svg.replace(/zoom:\s*([\d.]+)/, (_, z) => `zoom: ${Z}; transform: scale(${z / Z}); transform-origin: 0 0; width: ${width / Z}px; height: ${height / Z}px`), all = {};
      for (const [is, text] of Object.entries({ zoom: svg, small })) {
        const image = new Image(); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text); await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; const pen = canvas.getContext('2d', { alpha: false });
        pen.drawImage(image, 0, 0); await new Promise((r) => setTimeout(r, 50)); pen.drawImage(image, 0, 0); all[is] = canvas.toDataURL('image/png');
      }
      return { all, Z, w, h, width, height, changed: small !== svg, root: /<html[^>]*>/.exec(small)[0].slice(0, 400), type: got?.picture.type };
    }, chunks).catch((e) => ({ failed: String(e).slice(0, 300) }));
    console.log('DRAW', engine, name, r.failed ?? JSON.stringify({ ...r, all: undefined }));
    for (const [is, data] of Object.entries(r.all ?? {})) fs.writeFileSync(path.join(out, `${engine}-${name}-${is}.png`), Buffer.from(data.split(',')[1], 'base64'));
    await b.close(); server.close();
  }
}
process.exit(0);
