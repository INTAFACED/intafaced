import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const STEP_NOBODY_SEES = 3;

const publishLongList = (page) =>
  page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const template = answer.json.value.find((m) => m.symbol === 'ETH-PERP');
    const long = Array.from({ length: 60 }, (_, i) => ({
      ...template,
      symbol: `T${i}-PERP`,
      baseAsset: `T${i}`,
      mark: { known: true, value: `${1000 - i}.5` },
    }));
    return route.fulfill({ status: answer.status, json: { ...answer.json, value: [...answer.json.value, ...long] } });
  });

const drawn = async (page, clip) => {
  const shot = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (png) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const paint = new OffscreenCanvas(image.width, image.height).getContext('2d');
    paint.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, at: [...paint.getImageData(0, 0, image.width, image.height).data] };
  }, shot);
};
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const lights = async (page, x, y, height) => {
  const one = await drawn(page, { x: Math.round(x) - 2, y: Math.round(y), width: 4, height });
  const band = 4 * one.width * 4;
  return Array.from({ length: Math.floor(one.at.length / band) }, (_, i) => one.at.slice(i * band, (i + 1) * band)).map((pixels) =>
    [0, 1, 2].map((channel) => middle(pixels.filter((_, i) => i % 4 === channel))),
  );
};
const lightAt = async (page, x, y) => (await lights(page, x, y - 2, 4))[0];
const apart = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

const openEveryMarket = async (page, width, height) => {
  await openDesk(page, width, height, () => publishLongList(page));
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
  const scan = page.getByTestId('perps-scanner').getByTestId('perps-scan');
  await scan.getByRole('button', { name: 'Every market', exact: true }).click();
  await expect(scan.locator('tbody tr[data-symbol="T59-PERP"]')).toBeAttached();
  await page.mouse.move(2, 2);
  return scan;
};
const scrollTo = async (scroller, to) => {
  await scroller.evaluate((el, at) => el.scrollTo(at), to);
  await scroller.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};
const blankAcross = async (scan) => {
  const name = await scan.locator('thead th').first().boundingBox();
  const last = await scan.locator('thead th').last().boundingBox();
  const room = await scan.locator('.lt-table-scroll').evaluate((el) => el.getBoundingClientRect().left + el.clientWidth);
  return [name.x + name.width - 6, last.x + last.width - 6, room - 6];
};

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  // Catches: a pinned header in a flat tone of its own, or rows showing through it; every colour in it is a valid role, so only the drawn pixels tell.
  test(`desk at ${width}x${height}: the panel's light runs through the pinned header, and a pointed row takes one tone from edge to edge`, async ({
    page,
  }) => {
    const scan = await openEveryMarket(page, width, height);
    const scroller = scan.locator('.lt-table-scroll');
    const across = await blankAcross(scan);

    const chosen = await scan.locator('tbody tr[data-selected]').boundingBox();
    for (const x of across) {
      const [on, off] = [await lightAt(page, x, chosen.y + chosen.height / 2), await lightAt(page, x, chosen.y + chosen.height * 1.5)];
      expect(on[1] - off[1], `the open market's row is lit at x ${Math.round(x)}`).toBeGreaterThan(5);
    }

    const row = scan.locator('tbody tr[data-symbol]').nth(8);
    const at = await row.boundingBox();
    const middle = at.y + at.height / 2;
    const calm = [];
    for (const x of across) calm.push(await lightAt(page, x, middle));
    await page.mouse.move(at.x + 20, middle);
    await expect.poll(() => row.evaluate((el) => el.matches(':hover'))).toBe(true);
    const lifts = [];
    for (const [i, x] of across.entries()) lifts.push((await lightAt(page, x, middle))[1] - calm[i][1]);
    expect(Math.min(...lifts), `the pointed row is lit: ${lifts}`).toBeGreaterThan(8);
    expect(Math.max(...lifts) - Math.min(...lifts), `the pointed row has one tone: ${lifts}`).toBeLessThanOrEqual(2);
    await page.mouse.move(2, 2);

    await scrollTo(scroller, { top: 400 });
    const head = await scan.locator('thead th').first().boundingBox();
    for (const x of across) {
      const bands = await lights(page, x, head.y - 4, Math.round(head.height) + 24);
      const steps = bands.slice(1).map((band, i) => apart(band, bands[i]));
      expect(Math.max(...steps), `above, in and below the header at x ${Math.round(x)}: ${bands.join(' | ')}`).toBeLessThanOrEqual(
        STEP_NOBODY_SEES,
      );
    }
    const words = { x: head.x, y: head.y + 1, width: across[2] - head.x, height: head.height - 3 };
    const one = await drawn(page, words);
    await scrollTo(scroller, { top: 413 });
    expect(apart(one.at, (await drawn(page, words)).at), 'rows never show through the header').toBeLessThanOrEqual(1);
  });

// Catches: figures showing through a pinned name, or its cell in a tone of its own; computed styles name valid colours either way.
test('desk at 1440x900: figures that scroll sideways pass under a name on the panel’s own light', async ({ page }) => {
  const scan = await openEveryMarket(page, 1440, 900);
  const scroller = scan.locator('.lt-table-scroll');
  const mark = scan.locator('thead th').nth(1);
  const edge = await mark.locator('.lt-col-edge').boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + 240, edge.y + edge.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(2, 2);
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(120);

  const name = scan.locator('tbody tr[data-symbol] td:first-child').nth(8);
  const box = await name.boundingBox();
  const [x, y] = [box.x + box.width - 6, box.y + box.height / 2];
  const own = await lightAt(page, x, y);
  await scrollTo(scroller, { left: 70 });
  expect(apart(own, await lightAt(page, x, y)), 'the name keeps the panel’s light').toBeLessThanOrEqual(STEP_NOBODY_SEES);
  const words = { x: box.x, y: box.y + 2, width: box.width - 1, height: box.height - 4 };
  const one = await drawn(page, words);
  await scrollTo(scroller, { left: 110 });
  expect(apart(one.at, (await drawn(page, words)).at), 'figures never show through the name').toBeLessThanOrEqual(1);

  const beside = [box.x + box.width + 6, y];
  const calm = await lightAt(page, ...beside);
  await page.mouse.move(box.x + 20, y);
  await expect.poll(() => name.evaluate((el) => el.matches(':hover'))).toBe(true);
  const lift = async (from, ...to) => (await lightAt(page, ...to))[1] - from[1];
  expect(Math.abs((await lift(own, x, y)) - (await lift(calm, ...beside))), 'the name takes its row’s tone').toBeLessThanOrEqual(3);
});

// Catches: a wide panel left empty beside the figures a trader still has to add by hand; the unit test can't lay the panel out.
test('desk at 5120x1440: the scan opens with every figure it can show, and a narrow desk keeps the four that fit', async ({ page }) => {
  const four = ['Market', 'Mark', '24h', 'Volume', 'Funding 1h'];
  const heads = (scan) => scan.locator('thead th').evaluateAll((all) => all.map((th) => th.innerText.trim()));
  const scan = await openEveryMarket(page, 5120, 1440);
  await expect.poll(() => heads(scan)).toEqual([...four, 'Open interest']);
  const last = await scan.locator('thead th').last().boundingBox();
  const panel = await scan.boundingBox();
  expect((last.x + last.width - panel.x) / panel.width, 'the figures take most of the panel').toBeGreaterThan(0.6);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => heads(scan)).toEqual(four);
});
