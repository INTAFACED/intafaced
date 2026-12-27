import { open, wait } from './lib.mjs';
// Every room at window sizes that people have, and whether something is cut off or stands on something else.
const w = await open('laptop', 'sizes', { timezoneId: 'Asia/Makassar' }), { p, btn, text, until, ok } = w;
const SIZES = [[1280, 720], [1512, 860], [1728, 1000], [1366, 768], [1920, 1080], [1200, 800], [1181, 800], [1262, 800], [1100, 800], [1024, 768], [900, 700], [820, 1180], [390, 844], [360, 640]];
const look = async (room) => {
  for (const [width, height] of SIZES) {
    await p.setViewportSize({ width, height }); await wait(450);
    const bad = await p.evaluate(() => {
      const out = [], seen = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`the page is ${document.documentElement.scrollWidth} wide`);
      for (const e of document.querySelectorAll('.glass *')) {
        if (!seen(e) || e.closest('svg') || e.closest('.pool')) continue;
        const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()), b = e.getBoundingClientRect(), css = getComputedStyle(e);
        if (!own || !b.width) continue;
        if (b.right > innerWidth + 1 || b.left < -1) out.push(`outside: “${e.textContent.trim().slice(0, 50)}” ${Math.round(b.left)}–${Math.round(b.right)}`);
        else if (e.scrollWidth > e.clientWidth + 2 && css.overflowX !== 'visible' && css.display !== 'inline' && css.textOverflow !== 'ellipsis' && !/^(INPUT|TEXTAREA)$/.test(e.tagName)) out.push(`cut: “${e.textContent.trim().slice(0, 50)}” ${e.scrollWidth}>${e.clientWidth}`);
        const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect(), pane = e.closest('.pane, .dock, .sheet, .bar');
        if (pane && pane !== e && css.overflow === 'visible') { const q = pane.getBoundingClientRect(); let up = e.parentElement; while (up && up !== pane && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement; if (up === pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY) && t.bottom > q.bottom + 2) out.push(`below the pane: “${e.textContent.trim().slice(0, 50)}” by ${Math.round(t.bottom - q.bottom)}`); if (t.right > q.right - 5) out.push(`at the pane's edge: “${e.textContent.trim().slice(0, 50)}” by ${Math.round(t.right - q.right)}`); }
      }
      const words = [...document.querySelectorAll('.glass svg text')].filter((t) => seen(t) && t.textContent.trim() && t.getBoundingClientRect().width).map((t) => ({ t: t.textContent.trim(), b: t.getBoundingClientRect(), v: t.ownerSVGElement }));
      for (const [i, x] of words.entries()) for (const y of words.slice(i + 1)) { if (x.v !== y.v) continue; const wide = Math.min(x.b.right, y.b.right) - Math.max(x.b.left, y.b.left), high = Math.min(x.b.bottom, y.b.bottom) - Math.max(x.b.top, y.b.top); if (wide > 1 && high > 3) out.push(`“${x.t}” stands on “${y.t}”`); }
      return [...new Set(out)].slice(0, 12);
    });
    ok(`${room} at ${width}x${height}`, bad.length === 0, bad.join(' | ')); await w.shot(`${room}-${width}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 }); await wait(300);
};
try {
  await wait(800); await look('first');
  const named = p.getByLabel('Your name or handle'); if (await named.isVisible()) await named.fill('@a_rather_long_handle_that_still_fits_40x');
  await w.lead('Équipe de nuit — Trading & Kaffee, Wien'); await wait(2800); await look('leader-new');
  await btn('Join it as a member').click(); await p.locator('.invite h1').waitFor(); await wait(500); await look('invitation');
  await w.buyReady(); await look('order'); await w.main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); await look('receipt');
  await btn('Leader').click(); await btn('let six made-up people join and trade').click(); await until('six', async () => /Six made-up people are in/.test(await text('.close-now')), 90); await look('six-in'); await btn('Close today now').click(); await until('the pay', async () => /Matched/.test(await text('.really'))); await look('closed');
} catch (e) { ok('the walk', false, String(e.stack ?? e)); await w.shot('error'); }
await w.end();
