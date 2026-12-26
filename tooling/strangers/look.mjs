// Text over text, text cut without a sign, inputs too narrow, text outside its window: what a page of this machine's Chrome shows at this moment.
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const faultsOf = (page) =>
  page.evaluate(() => {
    const T = [],
      W = innerWidth,
      H = innerHeight,
      walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT),
      r = document.createRange(),
      out = new Set();
    let n;
    while ((n = walk.nextNode())) {
      const s = n.data.trim(),
        e = n.parentElement;
      if (!s || !e || /^(SCRIPT|STYLE|OPTION|TITLE)$/.test(e.tagName)) continue;
      const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.opacity === '0' || cs.display === 'none') continue;
      r.selectNodeContents(n);
      for (const b of r.getClientRects()) {
        if (b.width < 3 || b.height < 5 || b.right < 0 || b.left > W || b.bottom < 0 || b.top > H) continue;
        const x = (b.left + b.right) / 2,
          y = (b.top + b.bottom) / 2,
          at = document.elementFromPoint(Math.min(W - 1, Math.max(0, x)), Math.min(H - 1, Math.max(0, y)));
        if (at && (e === at || e.contains(at) || at.contains(e))) T.push({ s: s.slice(0, 40), b, e });
      }
    }
    for (let i = 0; i < T.length; i++)
      for (let j = i + 1; j < T.length; j++) {
        const a = T[i].b,
          b = T[j].b;
        if (T[i].e === T[j].e && a.top !== b.top) continue;
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left),
          y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 1.5 && y > Math.min(a.height, b.height) * 0.5) out.add(`OVER "${T[i].s}" / "${T[j].s}" ${x.toFixed(0)}px`);
      }
    for (const { e, b, s } of T) {
      let c = e;
      for (let k = 0; k < 4 && c && c !== document.body; k++, c = c.parentElement) {
        const cs = getComputedStyle(c);
        if (cs.overflowX === 'visible') continue;
        const q = c.getBoundingClientRect(),
          by = Math.max(b.right - q.right, q.left - b.left);
        if (by > 2 && cs.textOverflow !== 'ellipsis' && !/auto|scroll/.test(cs.overflowX)) out.add(`CUT "${s}" by ${by.toFixed(0)}px`);
        break;
      }
    }
    for (const i of document.querySelectorAll('input'))
      if (i.getClientRects().length && !/checkbox|radio|range/.test(i.type) && i.value && i.scrollWidth > i.clientWidth + 1)
        out.add(`INPUT "${i.value}" ${i.scrollWidth}/${i.clientWidth}`);
    for (const d of document.querySelectorAll('.window,[role=dialog]')) {
      if (!d.getClientRects().length) continue;
      const q = d.getBoundingClientRect();
      for (const { s, b, e } of T) if (d.contains(e) && (b.right > q.right + 1 || b.left < q.left - 1)) out.add(`OUT "${s}"`);
    }
    if (document.documentElement.scrollWidth > W + 1) out.add(`WIDE ${document.documentElement.scrollWidth}/${W}`);
    return [...out].slice(0, 14);
  });

/** Every size in turn: the desk's layouts, questions and reviews from the search, and the rooms. Nothing is confirmed. */
export async function sweep({ page, cdp, front, out, mac, say, until }) {
  const sizes = mac
      ? [
          [1440, 780, 2],
          [1710, 980, 2],
        ]
      : [
          [1280, 600, 1.5],
          [1536, 730, 1.25],
          [1920, 950, 1],
        ],
    escape = async () => {
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Escape');
        await wait(90);
      }
    };
  let found = 0;
  for (const [width, height, deviceScaleFactor] of sizes) {
    await page.setViewportSize({ width, height });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
    const look = async (name) => {
      const f = await faultsOf(page).catch((e) => [`threw ${String(e.message).slice(0, 80)}`]);
      found += f.length;
      say(`look ${width}`, name, f.length ? `\n   ${f.join('\n   ')}` : 'clean');
      if (f.length)
        await page.screenshot({ path: path.join(out, `look-${width}-${name.replace(/\W+/g, '_').slice(0, 30)}.png`) }).catch(() => {});
    };
    await page.goto(`${front}/trade/futures?symbol=BTC-PERP`).catch(() => {});
    await wait(6000);
    say('look', await page.evaluate(() => `${innerWidth} x ${innerHeight} at ${devicePixelRatio}`));
    for (const layout of ['Trading', 'Chart focus', 'Order flow']) {
      await page
        .getByRole('button', { name: layout, exact: true })
        .or(page.getByRole('tab', { name: layout, exact: true }))
        .locator('visible=true')
        .first()
        .click({ timeout: 3000 })
        .catch(() => say('no layout', layout));
      await wait(2000);
      await look(`desk ${layout}`);
    }
    for (const [q, enter] of [
      ['long btc $500 stop 2%', true],
      ['short eth $1,250 stop 3%', true],
      ['close half', true],
      ['btc stop to entry', true],
      ['Am I safe?', false],
      ['what if everything falls 10%', false],
      ['fees this week', false],
      ['tell me when btc hits 52000', false],
    ]) {
      if (Date.now() > until) return found;
      await escape();
      await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
      await wait(250);
      await page.keyboard.type(q, { delay: 12 });
      await wait(1100);
      await look(`search ${q}`);
      if (enter) {
        await page.keyboard.press('Enter');
        await wait(1500);
        await look(`review ${q}`);
      }
    }
    await escape();
    for (const at of ['/', '/markets', '/coin/BTC', '/money', '/money/activity', '/uc/account', '/notifications', '/help']) {
      if (Date.now() > until) return found;
      await page.goto(front + at, { waitUntil: 'commit' }).catch(() => {});
      await wait(4000);
      await look(`page ${at}`);
    }
  }
  return found;
}
