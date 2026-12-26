// World: book, restart
import { test, expect } from './journey.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { frontVenue } from './next-front-checks.mjs';
import { wallet } from './next-venue.mjs';

const run = frontVenue('way-time');

/** What the page's own thread did in the 200 ms after each press but the first: processor time, the middle of ten. */
function told(events) {
  const marks = events.filter((e) => e.name.startsWith('press-') && 'RIn'.includes(e.ph)).sort((a, b) => a.ts - b.ts);
  for (const kind of ['press-in', 'press-out']) {
    const sums = marks
      .filter((m) => m.name === kind)
      .slice(1)
      .map((m) => {
        const per = {};
        for (const e of events)
          if (e.ph === 'X' && e.pid === m.pid && e.tid === m.tid && e.ts >= m.ts - 5000 && e.ts <= m.ts + 200000)
            per[e.name] = (per[e.name] ?? 0) + (e.tdur ?? e.dur ?? 0) / 1000;
        return per;
      });
    const names = [...new Set(sums.flatMap(Object.keys))];
    const middle = (name) => sums.map((one) => one[name] ?? 0).sort((a, b) => a - b)[Math.floor(sums.length / 2)];
    console.log(
      `WAYTIME trace ${kind} ` +
        names
          .map((name) => [name, middle(name)])
          .sort((a, b) => b[1] - a[1])
          .slice(0, 14)
          .map(([name, ms]) => `${name} ${ms.toFixed(1)}`)
          .join(', '),
    );
  }
}

// Measures how long the way from Home into the desk and back takes, pressed for real, eleven times at three window sizes.
test('the time both ways', async ({ page, browser }) => {
  test.setTimeout(280_000);
  const { privateKey } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);
  const machine = await page.evaluate(() => {
    const t = performance.now();
    let x = 0;
    for (let i = 0; i < 3e8; i++) x = (x + i) | 0;
    return Math.round(performance.now() - t) + (x === 1 ? 1 : 0);
  });
  console.log(`WAYTIME machine ${machine} ms for the same sum`);
  for (const [width, height] of [
    [1536, 730],
    [1710, 980],
    [5120, 1440],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/home');
    await expectFront(page, 'next');
    await page.locator('.glass .door').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      const over = [...document.body.children].find((e) => e.querySelector(':scope > canvas') && e.style.zIndex === '100');
      window.__t = [];
      let cur = null;
      addEventListener(
        'pointerdown',
        (e) => {
          const me = (cur = { p: e.timeStamp, to: document.querySelector('.glass')?.getClientRects().length ? 'in' : 'out', f: [] });
          window.__t.push(me);
          performance.mark('press-' + me.to);
          const tick = (now) => {
            if (me.end || me.f.length > 200) return;
            me.f.push(now);
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        },
        true,
      );
      new MutationObserver(() => {
        if (over.hidden && cur && !cur.end) cur.end = performance.now();
        else if (!over.hidden && cur && !cur.start) cur.start = performance.now();
      }).observe(over, { attributes: true, attributeFilter: ['hidden'] });
    });
    // Every painted frame notes what stands: Home, the desk or neither.
    await page.evaluate(() => {
      const there = (s) => !!document.querySelector(s)?.getClientRects().length;
      window.__seen = { frames: 0, none: 0, scrolled: 0 };
      const look = () => {
        window.__seen.frames++;
        if (!there('.glass') && !there('.summit')) window.__seen.none++;
        if (scrollX || scrollY) window.__seen.scrolled++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const boxes = (all) =>
      page.evaluate(
        (all) =>
          JSON.stringify(
            [...document.querySelectorAll(all)].map((e) => {
              const b = e.getBoundingClientRect();
              return [b.x, b.y, b.width, b.height].map(Math.round);
            }),
          ),
        all,
      );
    const size = page.locator('.summit .orderForm input:visible').first();
    let deskWas, homeWas;
    const bad = [];
    const calm = () => page.waitForFunction(() => window.__t.at(-1)?.end, null, { timeout: 30_000 });
    if (width === 1536)
      await browser.startTracing(page, {
        categories: ['devtools.timeline', 'blink.user_timing', 'disabled-by-default-devtools.timeline', 'v8.execute'],
      });
    for (let i = 0; i < 11; i++) {
      await page.mouse.move(40 + (i % 5), height - 47);
      await page.mouse.down();
      await page.mouse.up();
      await calm();
      await page.waitForTimeout(i ? 700 : 3000);
      if (!i) await size.fill('37');
      const desk = await boxes('.summit .box:not([hidden])');
      if (i && desk !== deskWas) bad.push([i, 'desk', deskWas, desk]);
      if (!i) deskWas = desk;
      const typed = await size.inputValue();
      if (typed !== '37') bad.push([i, 'typed', typed]);
      if (await page.evaluate(() => document.querySelector('.homeDoor') !== null)) await page.mouse.move(43, height - 40);
      else await page.mouse.move(40, 16);
      await page.mouse.down();
      await page.mouse.up();
      await calm();
      const homeNow = await boxes('.glass .pane');
      await page.waitForTimeout(700);
      const rested = await boxes('.glass .pane');
      if (homeNow !== rested) bad.push([i, 'home moved after', homeNow, rested]);
      if (i && rested !== homeWas) bad.push([i, 'home', homeWas, rested]);
      homeWas = rested;
    }
    console.log(
      `WAYTIME ${width}x${height} faults ${bad.length} ${JSON.stringify(bad).slice(0, 1200)} ${JSON.stringify(await page.evaluate(() => window.__seen))}`,
    );
    if (width === 1536) told(JSON.parse((await browser.stopTracing()).toString()).traceEvents);
    const all = await page.evaluate(() =>
      window.__t.map(({ p, to, f, start, end }) => ({
        to,
        end: Math.round(end - p),
        stands: Math.round(start - p),
        frames: f.length,
        gap: Math.round(Math.max(0, ...f.slice(1).map((x, i) => x - f[i]))),
      })),
    );
    for (const to of ['in', 'out']) {
      const a = all.filter((one) => one.to === to);
      const later = a.slice(1).map((one) => one.end);
      console.log(
        `WAYTIME ${width}x${height} ${to} first ${JSON.stringify(a[0])} later ends ${later.join(' ')} median ${[...later].sort((x, y) => x - y)[Math.floor(later.length / 2)]} stands ${a
          .slice(1)
          .map((one) => one.stands)
          .join(' ')} gaps ${a
          .slice(1)
          .map((one) => one.gap)
          .join(' ')}`,
      );
      expect(a).toHaveLength(11);
    }
  }
});
