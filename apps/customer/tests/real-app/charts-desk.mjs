import { expect } from './journey.mjs';
import { EDGE, tool } from './stack.mjs';

// What a person does on the chart workbench's drawing tools in the running app, shared by the charts-desk journeys. The
// drawings are kept on this device, so one journey keeps one browser context for all its steps (see its own file).

const WORKBENCH = '/charts/BTC-USDT';

export async function openWorkbench(page) {
  await page.goto(WORKBENCH);
  await expect(page.getByTestId('cw').getByTestId('wc-host')).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
}

// The centres of the loaded bars, found from the chart itself: the grid cell marks its crosshair time while the pointer is
// over a bar, so a sweep across the plot gives each bar's horizontal extent. Cached per page: the bars only change when
// the feed brings new ones, and a journey step never changes them.
const centres = new WeakMap();

async function barCentres(page, box) {
  if (centres.has(page)) return centres.get(page);
  let bars = [];
  // The bars may still be arriving; sweep again for a few seconds before saying there are none.
  for (let attempt = 0; attempt < 10 && bars.length < 2; attempt++) {
    const extent = new Map();
    const steps = 200;
    for (let i = 0; i <= steps; i++) {
      const fx = i / steps;
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * 0.5);
      const time = await page.locator('[data-crosshair]').first().getAttribute('data-crosshair');
      if (!time) continue;
      const seen = extent.get(time);
      if (seen) seen.max = fx;
      else extent.set(time, { min: fx, max: fx });
    }
    bars = [...extent.values()].map((r) => (r.min + r.max) / 2).sort((a, b) => a - b);
    if (bars.length < 2) await page.waitForTimeout(500);
  }
  if (bars.length < 2) throw new Error('the chart shows fewer than two loaded bars');
  centres.set(page, bars);
  return bars;
}

/**
 * A point on the chart: `fx` picks one of the loaded bars (0 is the first, 1 the last, rounded to the nearest bar), so the
 * point is always on a bar and two points with different fractions are on different bars. `fy` is a fraction of the height.
 */
export async function plot(page, fx, fy) {
  const box = await page.getByTestId('cw').getByTestId('wc-host').boundingBox();
  if (!box) throw new Error('the chart has no box on the page');
  const bars = await barCentres(page, box);
  const index = Math.round(fx * (bars.length - 1));
  return { x: box.x + box.width * bars[index], y: box.y + box.height * fy };
}

export async function clickPlot(page, fx, fy) {
  const p = await plot(page, fx, fy);
  await page.mouse.click(p.x, p.y);
}

/** Pick a tool, a toolbar action or a toggle by its name (exact). */
export async function pick(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
}

export const rows = (page) => page.locator('[data-drawing-id]');
export const pointText = (row) => row.getByTestId('drawing-points');
export const figureLines = (row) => row.getByTestId('drawing-figures').locator('li');

/** The prices in a row's point text, in the order stored: "... · 65000.10 | ... · 65100.50" gives ["65000.10", "65100.50"]. */
export const pricesOf = (text) => [...text.matchAll(/· (-?\d+(?:\.\d+)?)/g)].map((m) => m[1]);

/**
 * The stored bar times of a row's points (UTC, to the minute, as `barTimeText` writes them), in the order stored. The tree
 * writes each point as the person's stamp ("Today, 14:32"), which names no date or zone, so the time is read from the
 * `<time>`'s datetime the row carries for it; each must also show a stamp.
 */
export const timesOf = async (points) =>
  (await points.locator('time').evaluateAll((els) => els.map((el) => [el.getAttribute('datetime') ?? '', el.textContent ?? '']))).map(
    ([at, shown]) => {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at) || !/\d{2}:\d{2}/.test(shown))
        throw new Error(`a point's time reads "${at}", shown as "${shown}"`);
      return barTimeText(Date.parse(at) / 1000);
    },
  );

/** A row by its name, as the tree names it ("Trend line 1"). */
export const rowNamed = (page, pattern) => page.locator('[data-drawing-id]').filter({ has: page.getByRole('button', { name: pattern }) });

/** A bar time (epoch seconds) as the object tree writes it: UTC, to the minute. */
export const barTimeText = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');

/**
 * What the chart reads under a pixel: the bar time (epoch seconds) and the price at that height, as the library reports
 * them on the grid cell (`data-crosshair`, `data-crosshair-price`). The pointer is moved there to read them.
 */
export async function pointerAt(page, point) {
  const cell = page.locator('[data-crosshair]').first();
  // A move one pixel away first, waited for, so the move onto the point is a change the chart reports; then the marks
  // are cleared, so what is read below is what the chart wrote for this position and no other.
  await page.mouse.move(point.x - 1, point.y);
  await expect.poll(async () => (await cell.getAttribute('data-crosshair')) ?? '').not.toBe('');
  await cell.evaluate((el) => {
    el.setAttribute('data-crosshair', '');
    el.setAttribute('data-crosshair-price', '');
  });
  await page.mouse.move(point.x, point.y);
  await expect.poll(async () => Number(await cell.getAttribute('data-crosshair'))).toBeGreaterThan(0);
  await expect.poll(async () => (await cell.getAttribute('data-crosshair-price')) ?? '').not.toBe('');
  return { time: Number(await cell.getAttribute('data-crosshair')), price: Number(await cell.getAttribute('data-crosshair-price')) };
}

/**
 * A click on a point, and what the chart read under it as it was clicked. The price scale follows the live feed, so a
 * read made after the click by a fresh move can see a scale that moved since the click, and so another price at the same
 * pixel. Here the pointer is moved a pixel away and the marks cleared, and the click's own move onto the point makes the
 * chart write the bar time and price it reads there; those are read without moving again (`atClick`).
 * A fresh read just after is kept too (`after`): a scale that moved between the click's move and its press shows as the
 * two differing, and the point stored at the press is then the one `after` reads.
 */
export async function clickAndRead(page, point) {
  const cell = page.locator('[data-crosshair]').first();
  await page.mouse.move(point.x - 1, point.y);
  await expect.poll(async () => (await cell.getAttribute('data-crosshair')) ?? '').not.toBe('');
  await cell.evaluate((el) => {
    el.setAttribute('data-crosshair', '');
    el.setAttribute('data-crosshair-price', '');
  });
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => Number(await cell.getAttribute('data-crosshair'))).toBeGreaterThan(0);
  await expect.poll(async () => (await cell.getAttribute('data-crosshair-price')) ?? '').not.toBe('');
  const atClick = {
    time: Number(await cell.getAttribute('data-crosshair')),
    price: Number(await cell.getAttribute('data-crosshair-price')),
  };
  return { atClick, after: await pointerAt(page, point) };
}

/**
 * A stored point (its bar time as the tree writes it, and its price) is what the chart read under the click: the read the
 * click's own move took, or, when the scale moved between that move and the press, the read just after.
 */
export const storedAsRead = (time, price, read) =>
  [read.atClick, read.after].some((r) => time === barTimeText(r.time) && atTick(price, r.price));

/** A stored price is the pointer's price at the tick (0.01 for BTC-USDT): within half a tick of it. */
export const atTick = (stored, price, tick = 0.01) => Math.abs(Number(stored) - price) <= tick / 2 + 1e-9;

/**
 * The point moved to the middle of the bar under it: the pixels around it are read one by one, and the middle of those the
 * chart reports as that same bar is taken. A point on the border between two bars is ambiguous (each side may be read as
 * either bar), so a check that compares a placed point with the bar under the pointer places it here.
 */
export async function centred(page, point) {
  const { time } = await pointerAt(page, point);
  const same = [];
  for (let dx = -8; dx <= 8; dx += 1) {
    if ((await pointerAt(page, { x: point.x + dx, y: point.y })).time === time) same.push(point.x + dx);
  }
  return { x: (Math.min(...same) + Math.max(...same)) / 2, y: point.y };
}

/** The owner's chart values svc-trade serves for `symbol` (the two ages, the counts and the data class). */
export async function ownerValues(symbol = 'BTC/USDT') {
  const res = await fetch(`${EDGE}/api/v1/charts/owner-values?symbol=${encodeURIComponent(symbol)}`);
  expect(res.status).toBe(200);
  return res.json();
}

/** The TEST market maker's own status line, read only; `status` exits non-zero when the maker is down, which is an answer here. */
export function makerStatus() {
  try {
    return tool('local-test-market.mjs', 'status');
  } catch (err) {
    return String(err.stdout ?? '');
  }
}
