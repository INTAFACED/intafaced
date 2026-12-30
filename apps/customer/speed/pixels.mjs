// compares two folders of pictures, dot by dot, in the browser that made them
import fs from 'node:fs';
const [a, b] = process.argv.slice(2), { chromium } = await import('@playwright/test');
const br = await chromium.launch(), page = await br.newPage();
const names = [...new Set([...fs.readdirSync(a), ...fs.readdirSync(b)])].sort(), uri = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
let same = 0;
for (const n of names) {
  if (!fs.existsSync(`${a}/${n}`) || !fs.existsSync(`${b}/${n}`)) { console.log('ONLY ONE HAS', n); continue; }
  if (fs.readFileSync(`${a}/${n}`).equals(fs.readFileSync(`${b}/${n}`))) { same++; continue; }
  const r = await page.evaluate(async ([x, y]) => {
    const get = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), k = c.getContext('2d'); k.drawImage(i, 0, 0); return k.getImageData(0, 0, i.width, i.height); };
    const [p, q] = [await get(x), await get(y)]; if (p.width !== q.width || p.height !== q.height) return 'other size';
    let n = 0, most = 0, l = 1e9, t = 1e9, r = 0, d = 0;
    for (let i = 0; i < p.data.length; i += 4) { const e = Math.max(...[0, 1, 2].map((j) => Math.abs(p.data[i + j] - q.data[i + j]))); if (e) { n++; most = Math.max(most, e); const X = (i / 4) % p.width, Y = (i / 4 / p.width) | 0; l = Math.min(l, X); r = Math.max(r, X); t = Math.min(t, Y); d = Math.max(d, Y); } }
    return `${n} dots differ, by at most ${most}, within ${l},${t} to ${r},${d}`;
  }, [uri(`${a}/${n}`), uri(`${b}/${n}`)]);
  console.log('DIFFERS', n, r);
}
console.log(same, 'of', names.length, 'the same'); await br.close();
