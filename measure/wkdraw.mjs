// Where Safari's engine lays the enlarged copy out otherwise than the small one. node measure/wkdraw.mjs <dists> <out>
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as engines from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const engine = 'webkit';
execSync(`node measure/node_modules/playwright-core/cli.js install ${engine}`, { stdio: 'inherit' });
for (const [name, [url, how, chunkIs]] of Object.entries({ home: ['/home', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, /^last-home-.*\.js$/], phone: ['/home', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }, /^last-home-.*\.js$/] })) {
  const server = await serve(path.join(dists, 'new'), { visitor: false }), b = await engines[engine].launch(), c = await b.newContext({ ...how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', bypassCSP: true }), p = await c.newPage();
  p.on('pageerror', (e) => console.log('DRAW ERROR', String(e).slice(0, 200)));
  await livePrices(p, recording, () => recording.at).ready;
  await p.addInitScript(() => { if (window !== top) return; const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'); Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { if (String(v).startsWith('data:image/svg+xml;charset')) window.__svg = v; src.set.call(this, v); } }); });
  await p.goto(url, { waitUntil: 'commit' }); await wait(9000);
  const chunks = fs.readdirSync(path.join(dists, 'new/assets')).filter((f) => chunkIs.test(f));
  await p.screenshot({ path: path.join(out, `${engine}-${name}-real.png`) });
  const r = await p.evaluate(async (chunks) => {
    for (const chunk of chunks) { const m = await import('/assets/' + chunk); if (m.take) await m.take(() => true); }
    const svg = decodeURIComponent(window.__svg.slice(window.__svg.indexOf(',') + 1)), [, w, h] = /width="(\d+)" height="(\d+)"/.exec(svg), Z = Number(document.documentElement.style.zoom) || 1, { width, height } = document.documentElement.getBoundingClientRect(), k = devicePixelRatio;
    const html = svg.slice(svg.indexOf('<html'), svg.lastIndexOf('</html>') + 7);
    // The shares of the window are written for the large one.
    const plain = html.replace(/zoom:\s*([\d.]+)/, `zoom: ${Z}`).replace(/(\d*\.?\d+)(?=[dls]?v(?:w|h|min|max)\b)/g, (n) => String(Number(n) * k));
    const container = (t) => t.replace(/@container\b([^{]+)\{/g, (all, q) => all.replace(q, q.replace(/(\d*\.?\d+)px/g, (_, n) => n * k + 'px')));
    const letters = (t) => t.replace(/letter-spacing:\s*([^;}]+)/g, (all, v) => (/em/.test(v) ? `letter-spacing: calc(${v.trim()} / ${k})` : all));
    const lay = async (text, W, H) => {
      const f = document.createElement('iframe'); f.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;border:0;opacity:0`; document.body.append(f);
      const d = new DOMParser().parseFromString(text, 'application/xhtml+xml'); f.contentDocument.replaceChild(f.contentDocument.importNode(d.documentElement, true), f.contentDocument.documentElement);
      await f.contentDocument.fonts.ready; await new Promise((r) => setTimeout(r, 700));
      const all = [...f.contentDocument.querySelectorAll('body *')].map((e) => { const r = e.getBoundingClientRect(), s = f.contentWindow.getComputedStyle(e); return { is: e.tagName.toLowerCase() + '.' + String(e.className?.baseVal ?? e.className).split(' ').slice(0, 2).join('.'), up: e.parentElement ? String(e.parentElement.className?.baseVal ?? e.parentElement.className).slice(0, 24) : '', b: [r.x, r.y, r.width, r.height], s: [s.letterSpacing, s.fontSize, s.display] }; });
      f.remove(); return all;
    };
    const small = await lay(plain, width, height), tell = {};
    for (const [is, text] of Object.entries({ asItIs: html, container: container(html), letters: letters(container(html)) })) {
      const large = await lay(text, w, h), other = [];
      small.forEach((a, i) => { const b = large[i]; if (!b || !a.b[2]) return; const by = a.b.map((v, n) => Math.round((b.b[n] / k - v) * 10) / 10); if (by.some((v) => Math.abs(v) > 0.7)) other.push(`${a.up} > ${a.is} by ${by} of ${a.b.map(Math.round)} ${a.s} | ${b.s}`); });
      tell[is] = { of: small.length, other: other.length, first: other.slice(0, 14) };
    }
    return tell;
  }, chunks).catch((e) => ({ failed: String(e).slice(0, 300) }));
  if (r.failed) console.log('DRAW', name, r.failed);
  else for (const [is, t] of Object.entries(r)) { console.log('DRAW', name, is, t.other, 'of', t.of); for (const one of t.first) console.log('DRAW   ', one.slice(0, 260)); }
  await b.close(); server.close();
}
process.exit(0);
