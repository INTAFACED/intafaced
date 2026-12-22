import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { connected, openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const MARKET = 'BTC-PERP';
const PRESSES_ON_THE_SCALE = 14;
const PX_A_PRESS = 14;
const EDGE_OF_A_TAG_PX = 1;
const answerTo = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW }).json;

const underTheScaleMarks = (page) =>
  page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const chart = document.querySelector('[data-testid="perps-chart"]');
    const countdown = chart.querySelector('[data-testid="candle-countdown"]');
    const box = countdown.getBoundingClientRect();
    let inked = 0;
    let read = 0;
    for (const canvas of chart.querySelectorAll('[data-testid="pc-host"] canvas')) {
      const at = canvas.getBoundingClientRect();
      const top = Math.max(at.top, box.top + 1);
      const bottom = Math.min(at.bottom, box.bottom - 1);
      const left = Math.max(at.left, box.left + 4);
      const right = Math.min(at.right, box.right);
      if (at.width === 0 || bottom <= top || right <= left) continue;
      const by = canvas.width / at.width;
      const { data } = canvas
        .getContext('2d')
        .getImageData((left - at.left) * by, (top - at.top) * by, (right - left) * by, (bottom - top) * by);
      read += data.length / 4;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 127 && Math.max(data[i], data[i + 1], data[i + 2]) > 90) inked += 1;
    }
    const bell = chart.querySelector('[data-testid="price-bell"]');
    const key = bell.getBoundingClientRect();
    const edge = parseFloat(getComputedStyle(bell).borderBlockStartWidth);
    const middle = (key.left + key.right) / 2;
    let tagUnderBell = 0;
    for (const canvas of chart.querySelectorAll('[data-testid="pc-host"] canvas')) {
      const at = canvas.getBoundingClientRect();
      if (at.width === 0 || middle - 3 < at.left || middle + 3 > at.right || key.top < at.top || key.bottom > at.bottom) continue;
      const by = canvas.width / at.width;
      const wide = Math.round(6 * by);
      const { data, height } = canvas
        .getContext('2d')
        .getImageData((middle - 3 - at.left) * by, (key.top + edge - at.top) * by, wide, (key.height - 2 * edge) * by);
      let here = 0;
      for (let y = 0; y < height; y += 1) {
        const row = Array.from({ length: wide }, (_, x) => data.subarray((y * wide + x) * 4, (y * wide + x) * 4 + 4));
        if (row.every(([r, g, b, alpha]) => alpha > 200 && Math.max(r, g, b) - Math.min(r, g, b) > 100)) here += 1 / by;
      }
      tagUnderBell = Math.max(tagUnderBell, here);
    }
    const tagsUnder = (over) =>
      [...chart.querySelectorAll('.chart-tag, .chart-guest')].filter((el) => {
        const at = el.getBoundingClientRect();
        const across = Math.min(at.right, over.right) - Math.max(at.left, over.left);
        return across > 0.5 && Math.min(at.bottom, over.bottom) - Math.max(at.top, over.top) > 0.5;
      }).length;
    const tags = tagsUnder(box) + tagsUnder(key);
    return { read, inked, tagUnderBell, tags, pressable: Math.min(key.width, key.height) };
  });

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: an own order's price hidden under the time left to the candle's close, or its size under the bell; a render test has no canvas to look under.
  test(`desk at ${width}x${height}: the countdown covers no order's price and the bell no order's tag, however near the order is`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    let prices = [];
    await openLinkedDesk(page, width, height, () =>
      page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
        const answer = answerTo(route.request().url());
        const like = answer.value.find((one) => one.symbol === MARKET && !one.trigger);
        const value = prices.map(([side, price], n) => ({
          ...like,
          side,
          price,
          venueOrderId: `93000${n}`,
          venueClientOrderId: `0x${String(n + 1).padStart(32, '0')}`,
        }));
        return route.fulfill({ json: { ...answer, value } });
      }),
    );
    const chart = page.getByTestId('perps-chart');
    const countdown = chart.getByTestId('candle-countdown');
    await expect(countdown).toBeVisible();
    const last = Number(/C\s*([\d,]+(\.\d+)?)/.exec(await chart.innerText())[1].replaceAll(',', ''));
    const at = (share) => (last * (1 + share)).toFixed(0);
    const cases = {
      'one buy just under': [['buy', at(-0.0004)]],
      'one sell just over': [['sell', at(0.0004)]],
      'one buy at the last price': [['buy', at(0)]],
      'two buys under and a sell over': [
        ['buy', at(-0.0006)],
        ['buy', at(-0.0012)],
        ['sell', at(0.0006)],
      ],
    };
    const covered = [];
    for (const [n, [name, orders]] of Object.entries(cases).entries()) {
      prices = orders;
      await page.reload();
      await connected(page);
      await settled(page);
      await expect(chart.getByTestId('chart-account-line')).not.toHaveCount(0);
      await expect(countdown).toBeVisible();
      const scale = await countdown.boundingBox();
      const plot = await chart.getByTestId('pc-host').boundingBox();
      const x = scale.x + scale.width / 2;
      const from = plot.y + plot.height * 0.75;
      await shot(page, `countdown-${width}-${n}-as-opened`);
      await page.mouse.move(x, from);
      await page.mouse.down();
      for (let press = 0; press <= PRESSES_ON_THE_SCALE; press += 1) {
        await page.mouse.move(x, from - press * PX_A_PRESS);
        const found = await underTheScaleMarks(page);
        expect(found.read, `${name}: the scale under the countdown was read`).toBeGreaterThan(100);
        expect(found.pressable, 'the bell stays a whole target').toBeGreaterThanOrEqual(24);
        if (found.inked === 0 && found.tagUnderBell <= EDGE_OF_A_TAG_PX && found.tags === 0) continue;
        if (!covered.some((one) => one.startsWith(name))) await shot(page, `countdown-${width}-${n}-covers`);
        covered.push(
          `${name}, ${press * PX_A_PRESS}px up the scale: ${found.inked} of ${found.read} px under the countdown, ${found.tagUnderBell}px of a tag under the bell, ${found.tags} tags under either`,
        );
      }
      await page.mouse.up();
      await page.mouse.move(0, 0);
      await shot(page, `countdown-${width}-${n}-zoomed`);
    }
    expect(covered).toEqual([]);
  });
