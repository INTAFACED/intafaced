// World: none
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { EDGE, ORIGIN, stackUrl } from './stack.mjs';
import { answerAfterNavigation } from './navigation.mjs';

// J-charts-desk-09, in the running app (docs/roadmap/journeys.json): a person sets price alerts, manages them and reads
// what fired. One test per step, titled "J-charts-desk-09 #<n>", run in order on one TEST account in one browser. #8 (the
// quota and the burst stop, about nine minutes of sweeps) is in J-charts-desk-09-quota.pw.mjs, on an account of its own. The
// alert engine is the stack's own svc-notify: it reads the TEST market maker's book and sweeps every 3 s. Prices are
// TEST prices worked from what Edge serves for BTC/USDT, never typed in.
const J = 'J-charts-desk-09';
const ALERTS = '/notifications?view=alerts';
// svc-notify sweeps every 3 s (ALERT_SWEEP_INTERVAL_MS, services/svc-notify/src/alerts/service.ts); this is the wait a
// step allows for a sweep to come round, with room for a slow stack.
const SWEEP_MS = 60_000;

test.describe.configure({ mode: 'serial' });
// An action on a part that never becomes usable fails in 15 s, not at the step's time limit.
test.use({ actionTimeout: 15_000 });

let page;
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ baseURL: ORIGIN });
  page = await context.newPage();
  // The person has picked UTC+8 in Settings, so a time shown in their zone names it and differs from the device's.
  await page.addInitScript((key) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!saved.timeZoneChosen) localStorage.setItem(key, JSON.stringify({ ...saved, timeZone: 'UTC+8', timeZoneChosen: true }));
  }, 'intafaced.customer.view.v1');
  await signUp(page, 'jcd09');
  await page.goto(ALERTS);
  await expect(form()).toBeVisible();
  // The form opens once the markets, the list and the quota have loaded; a reason shows beside it until then.
  await expect(marketSelect(), 'the alert form opens once its data has loaded').toBeEnabled();
});
test.afterAll(async () => {
  await page?.context().close();
});

const form = () => page.getByTestId('alerts-form');
const marketSelect = () => form().getByRole('combobox', { name: /^Market/ });
const rows = () => page.getByTestId('alerts-list').getByTestId('alert-row');
const rowWith = (text) => rows().filter({ hasText: text });

/** BTC/USDT's last price as Edge serves it: a decimal string. */
async function lastText() {
  const res = await fetch(`${EDGE}/api/v1/ticker/${encodeURIComponent('BTC/USDT')}`);
  expect(res.status).toBe(200);
  const text = String((await res.json()).last);
  expect(text).toMatch(/^\d+(\.\d+)?$/);
  return text;
}

/** A decimal string in hundredths (BTC/USDT's 0.01 tick), as a bigint. */
const cents = (text) => {
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt((frac + '00').slice(0, 2));
};
const fromCents = (n) => `${n / 100n}.${String(n % 100n).padStart(2, '0')}`;

/**
 * The mid of two decimal strings as svc-notify writes it (midDecimalString): both scaled to one place past the larger number
 * of decimal places, summed, halved exactly, and trailing zeros trimmed. Worked in bigint, never a JS number.
 */
function midOf(bidText, askText) {
  const [bi, bf = ''] = bidText.split('.');
  const [ai, af = ''] = askText.split('.');
  // One digit past the inputs' own scale holds the half tick exactly, as svc-notify's midDecimalString does:
  // bid 65198.2 and ask 65276.5 have the mid 65237.35, never 65237.3.
  const scale = Math.max(bf.length, af.length) + 1;
  const mid = (BigInt(bi + bf.padEnd(scale, '0')) + BigInt(ai + af.padEnd(scale, '0'))) / 2n;
  const raw = mid.toString().padStart(scale + 1, '0');
  const frac = raw.slice(-scale).replace(/0+$/, '');
  return frac ? `${raw.slice(0, -scale)}.${frac}` : raw.slice(0, -scale);
}

// svc-notify's own readiness on the TEST stack: `alerts.sweep.lastAt` is when its last alert sweep finished.
const NOTIFY = stackUrl('notify');
const lastSweepAt = async () => (await (await fetch(`${NOTIFY}/ready`)).json()).alerts.sweep.lastAt;

/** A TEST price on the 0.01 tick: the last price times percent / 100, worked in scaled bigint. */
const testPrice = (percent, last) => fromCents((cents(last) * BigInt(percent)) / 100n);

/** A local date-time `days` ahead, as the browser's datetime-local input takes it. */
const daysAhead = (days) =>
  page.evaluate((d) => {
    const at = new Date(Date.now() + d * 86_400_000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
  }, days);

/** Fills the form for BTC/USDT and saves it through the review. */
async function createAlert({ condition, price, name, message, expires, repeat }) {
  await marketSelect().selectOption({ label: 'BTC/USDT' });
  await form().getByLabel('Notify me when the price is').selectOption({ label: condition });
  if (repeat) {
    // The page draws its own box over the input, so the person clicks the label.
    await form().getByTestId('alerts-repeat').click();
    await expect(form().getByTestId('alerts-repeat').getByRole('checkbox')).toBeChecked();
  }
  await form().getByLabel('Price (USDT)').fill(price);
  await form()
    .getByLabel('Name (optional)')
    .fill(name ?? '');
  await form()
    .getByLabel('Message (optional)')
    .fill(message ?? '');
  if (expires) await form().getByLabel('Stop watching at (optional)').fill(expires);
  await form().getByRole('button', { name: 'Review alert' }).click();
  await expect(page.getByRole('heading', { name: 'Review your alert' })).toBeVisible();
  await page.getByRole('button', { name: 'Save alert' }).click();
  await expect(page.getByTestId('alerts-notices').getByRole('status')).toHaveText('Alert saved. It is active and appears in your list.');
}

test(`${J} #1 creates an alert crossing up through a TEST price with a 30-day expiry and a message; a blank target is refused`, async () => {
  // A blank price is refused in words, and nothing goes to review.
  await marketSelect().selectOption({ label: 'BTC/USDT' });
  await form().getByLabel('Notify me when the price is').selectOption({ label: 'Crossing up through' });
  await form().getByRole('button', { name: 'Review alert' }).click();
  await expect(form()).toContainText('Enter a price.');
  await expect(page.getByRole('heading', { name: 'Review your alert' })).toHaveCount(0);
  // Well above the market, so it stays active through this journey.
  const target = testPrice(150, await lastText());
  const expires = await daysAhead(30);
  // The instant that field names: the browser's own local time, which is what the page sends.
  const expiresAt = await page.evaluate((local) => new Date(local).getTime(), expires);
  await createAlert({
    condition: 'Crossing up through',
    price: target,
    name: 'TEST breakout',
    message: 'TEST: BTC/USDT broke out',
    expires,
  });
  // Stored: the service's own list, read after a reload, holds it active with its condition, exact price, message and
  // an expiry 30 days after it was made.
  // Only the read the reloaded page makes counts: the old page can read the list just before the reload (#7919).
  const listed = await (
    await answerAfterNavigation(
      page,
      (res) => /notify\.alerts\b/.test(res.url()) && res.request().method() === 'GET' && res.ok(),
      () => page.reload(),
    )
  ).json();
  const stored = alertNamed(listed, 'TEST breakout');
  expect(stored, 'the service lists the alert').toBeTruthy();
  expect(stored).toMatchObject({ status: 'active', condition: 'crossing_up', message: 'TEST: BTC/USDT broke out' });
  expect(cents(stored.targetPrice), `stored price ${stored.targetPrice}`).toBe(cents(target));
  expect(Date.parse(stored.expiresAt), `stored expiry ${stored.expiresAt}`).toBe(expiresAt);
  // 30 days from when the service made it, to the minute the field holds.
  const span = Date.parse(stored.expiresAt) - Date.parse(stored.createdAt);
  expect(Math.abs(span - 30 * 86_400_000), `expiry ${stored.expiresAt} is 30 days after ${stored.createdAt}`).toBeLessThan(2 * 60_000);
  // Shown: the row reads it active, with its condition, exact price, message and that expiry in the person's zone.
  const row = rowWith('TEST breakout');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-status', 'active');
  await expect(row).toContainText(`Crossing up through ${target} USDT`);
  await expect(row).toContainText('TEST: BTC/USDT broke out');
  await expect(row).toContainText('Active');
  await expect(row).toContainText(`Expires ${inUtc8(expiresAt)}`);
});

/** The alert with this name in a `notify.alerts` reply, wherever the reply's wrapping puts the list. */
function alertNamed(body, name) {
  if (Array.isArray(body)) {
    for (const item of body) {
      const found = alertNamed(item, name);
      if (found) return found;
    }
  } else if (body && typeof body === 'object') {
    if (body.name === name && typeof body.targetPrice === 'string') return body;
    for (const value of Object.values(body)) {
      const found = alertNamed(value, name);
      if (found) return found;
    }
  }
  return null;
}

/** An instant as the person in UTC+8 reads it: "11 Dec, 03:07 UTC+8", with the year when it is not this year's. */
function inUtc8(ms) {
  const at = new Date(ms + 8 * 3_600_000);
  const thisYear = new Date(Date.now() + 8 * 3_600_000).getUTCFullYear();
  const month = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(at);
  const pad = (n) => String(n).padStart(2, '0');
  const year = at.getUTCFullYear() === thisYear ? '' : ` ${at.getUTCFullYear()}`;
  return `${at.getUTCDate()} ${month}${year}, ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC+8`;
}

test(`${J} #3 manages alerts: each shows its market, side, exact price and status; sort, edit, stop, resume, cancel and delete`, async () => {
  const at = await lastText();
  const low = testPrice(50, at);
  const mid = testPrice(60, at);
  // BTC/USDT's id, as the form's own market list holds it, to tie the service's alerts to the market the row shows.
  const btc = await marketSelect()
    .locator('option', { hasText: /^BTC\/USDT$/ })
    .getAttribute('value');
  expect(btc, 'the form offers BTC/USDT').toBeTruthy();
  await createAlert({ condition: 'At or below', price: low, name: 'TEST dip' });
  await createAlert({ condition: 'At or below', price: mid, name: 'TEST pullback' });
  /** The service's own list, read by the reloaded page, and the alert named `name` in it. */
  const storedAfterReload = async (name) => {
    const listed = await answerAfterNavigation(
      page,
      (r) => /notify\.alerts\b/.test(r.url()) && r.request().method() === 'GET' && r.ok(),
      () => page.reload(),
    );
    await expect(marketSelect()).toBeEnabled();
    return alertNamed(await listed.json(), name);
  };
  /** One row, as the person reads it and as the service holds it: market, side, exact price, status. */
  const checkRow = async (name, price, status, statusWords) => {
    const stored = await storedAfterReload(name);
    expect(stored, `the service lists ${name}`).toBeTruthy();
    expect(stored).toMatchObject({ marketId: btc, condition: 'less_than', status });
    expect(cents(stored.targetPrice), `${name}'s stored price ${stored.targetPrice}`).toBe(cents(price));
    const row = rowWith(name);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('nf-title')).toHaveText(name);
    await expect(row.getByTestId('alert-market'), `${name}'s market, shown in its row`).toHaveText('BTC/USDT');
    await expect(row.getByTestId('nf-body').first()).toHaveText(`At or below ${price} USDT`);
    await expect(row).toHaveAttribute('data-status', status);
    await expect(row.getByTestId('alert-status')).toHaveText(statusWords);
    // A cancel for an active one; a stopped one is still open and keeps its cancel; a cancelled one has none left.
    await expect(row.getByRole('button', { name: 'Cancel the alert on BTC/USDT' })).toHaveCount(status === 'cancelled' ? 0 : 1);
  };
  // List: each row shows its market, side, exact price and status, as the service holds them after a reload.
  await checkRow('TEST dip', low, 'active', 'Active');
  await checkRow('TEST pullback', mid, 'active', 'Active');
  // Sorted by price, low to high: the dip, the pullback, then the breakout from #1.
  await page.getByTestId('alerts-find').getByLabel('Sort by').selectOption({ label: 'Price, low to high' });
  await expect(rows().getByTestId('nf-title')).toHaveText(['TEST dip', 'TEST pullback', 'TEST breakout']);
  // Newest first puts the pullback (made last of the three) at the top and the breakout from #1 last.
  await page.getByTestId('alerts-find').getByLabel('Sort by').selectOption({ label: 'Newest first' });
  await expect(rows().getByTestId('nf-title')).toHaveText(['TEST pullback', 'TEST dip', 'TEST breakout']);
  // Edit: the pullback's name; the service holds the new name after a reload, and the old one is gone.
  await rowWith('TEST pullback').getByRole('button', { name: 'Edit the alert on BTC/USDT' }).click();
  const edit = page.getByTestId('alert-edit');
  await edit.getByLabel('Name (optional)').fill('TEST deeper pullback');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(rowWith('TEST deeper pullback')).toHaveCount(1);
  await checkRow('TEST deeper pullback', mid, 'active', 'Active');
  expect(await storedAfterReload('TEST pullback'), 'the old name is gone from the service').toBeNull();
  await expect(
    rows()
      .getByTestId('nf-title')
      .filter({ hasText: /^TEST pullback$/ }),
  ).toHaveCount(0);
  // Stop: stopped, as the service holds it after a reload.
  await rowWith('TEST deeper pullback').getByRole('button', { name: 'Pause the alert on BTC/USDT' }).click();
  await expect(rowWith('TEST deeper pullback')).toHaveAttribute('data-status', 'stopped');
  await checkRow('TEST deeper pullback', mid, 'stopped', 'Stopped');
  // Resume: active again, as the service holds it after a reload.
  await rowWith('TEST deeper pullback').getByRole('button', { name: 'Resume the alert on BTC/USDT' }).click();
  await expect(rowWith('TEST deeper pullback')).toHaveAttribute('data-status', 'active');
  await checkRow('TEST deeper pullback', mid, 'active', 'Active');
  // The Active filter lists the three active alerts.
  await page.getByTestId('alerts-find').getByLabel('Show').selectOption({ label: 'Active' });
  await expect(rows()).toHaveCount(3);
  await page.getByTestId('alerts-find').getByLabel('Show').selectOption({ label: 'All alerts' });
  // Cancel the dip after the confirmation: it stays listed as cancelled, with no cancel left on it.
  const dip = rowWith('TEST dip');
  await dip.getByRole('button', { name: 'Cancel the alert on BTC/USDT' }).click();
  await dip.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(dip).toHaveAttribute('data-status', 'cancelled');
  await checkRow('TEST dip', low, 'cancelled', 'Cancelled');
  // Delete it after the confirmation: it leaves the list, and the service no longer holds it after a reload.
  await rowWith('TEST dip').getByRole('button', { name: 'Delete the alert on BTC/USDT' }).click();
  await rowWith('TEST dip').getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(rowWith('TEST dip')).toHaveCount(0);
  expect(await storedAfterReload('TEST dip'), 'the service no longer holds the deleted alert').toBeNull();
  await expect(rowWith('TEST dip')).toHaveCount(0);
  await expect(rows()).toHaveCount(2);
});

test(`${J} #4 edits an alert from one price to another: the new price and a modified time`, async () => {
  // A fresh alert nothing has changed yet: it shows no modified time until the edit.
  const first = testPrice(55, await lastText());
  await createAlert({ condition: 'At or below', price: first, name: 'TEST edit me' });
  const row = rowWith('TEST edit me');
  await expect(row.getByTestId('nf-body').first()).toHaveText(`At or below ${first} USDT`);
  await expect(row.getByTestId('alert-dates')).not.toContainText('Modified');
  const price = testPrice(52, await lastText());
  expect(price).not.toBe(first);
  await row.getByRole('button', { name: 'Edit the alert on BTC/USDT' }).click();
  const edit = page.getByTestId('alert-edit');
  await edit.getByLabel('Price (USDT)').fill(price);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('alerts-notices').getByRole('status')).toHaveText('Alert updated.');
  // The new price, kept by the service: it is there after a reload.
  await page.reload();
  await expect(rowWith('TEST edit me').getByTestId('nf-body').first()).toHaveText(`At or below ${price} USDT`);
  // A modified time, in the person's zone (UTC+8), within the last few minutes there, after the created time.
  const muted = await rowWith('TEST edit me').getByTestId('alert-dates').textContent();
  const m = /Modified (\d{1,2} [A-Z][a-z]{2,3}(?: \d{4})?), (\d\d):(\d\d) UTC\+8/.exec(muted);
  expect(m, `"${muted}" names a UTC+8 modified time`).toBeTruthy();
  const nowThere = new Date(Date.now() + 8 * 3_600_000);
  const minutes = (nowThere.getUTCHours() * 60 + nowThere.getUTCMinutes() - (Number(m[2]) * 60 + Number(m[3])) + 1440) % 1440;
  expect(minutes).toBeLessThanOrEqual(5);
  expect(muted.indexOf('Created')).toBeLessThan(muted.indexOf('Modified'));
});

const CHART = '/charts/BTC-USDT';
const chartHost = () => page.getByTestId('cw').getByTestId('wc-host');

/** The price pane's box on the page: the trading overlay names where it sits in the chart (a volume pane sits below it). */
async function pricePaneBox() {
  const box = await chartHost().boundingBox();
  const overlay = page.getByTestId('cw').getByTestId('chart-trading-overlay');
  const top = Number(await overlay.getAttribute('data-pane-top'));
  const height = Number(await overlay.getAttribute('data-pane-height'));
  expect(height).toBeGreaterThan(0);
  return { x: box.x, y: box.y + top, width: box.width, height };
}

/**
 * The price the chart names under the pointer at a fraction of the price pane's height, from the price-axis plus button.
 * The chart only follows a pointer that moves: if the page shifts the chart after the pointer is placed (a row loading
 * above it), the plus stays where the old pointer was. So each round reads the pane where it is now, places the
 * pointer there, and counts only when the plus sits on the pointer and the pane has not moved since it was read.
 */
async function axisPriceAt(fy) {
  const plus = page.getByTestId('chart-axis-plus');
  let at = null;
  await expect
    .poll(
      async () => {
        at = null;
        const box = await pricePaneBox();
        const x = box.x + box.width * 0.5;
        const y = box.y + box.height * fy;
        await page.mouse.move(x, y - 1);
        await page.mouse.move(x, y);
        const mark = await plus.boundingBox();
        if (!mark) return 'no plus button';
        const off = Math.abs(mark.y + mark.height / 2 - y);
        if (off >= 2) return `the plus sits ${off} px from the pointer`;
        const still = await pricePaneBox();
        if (still.y !== box.y || still.height !== box.height) return 'the price pane moved';
        at = { y, price: Number(await plus.getAttribute('data-price')) };
        return 'on the pointer';
      },
      { message: `the price-axis plus follows the pointer at ${fy} of the price pane` },
    )
    .toBe('on the pointer');
  return at;
}

/** The chart's own price-to-pixel line, from two readings of the price axis (the scale is linear). */
async function chartScale() {
  const a = await axisPriceAt(0.25);
  const b = await axisPriceAt(0.75);
  return {
    yOf: (price) => a.y + ((Number(price) - a.price) * (b.y - a.y)) / (b.price - a.price),
    perPixel: (a.price - b.price) / (b.y - a.y),
  };
}

/**
 * How far a handle sits from its price's pixel, on the scale as the chart draws it now. The scale is read fresh each time:
 * a new high or low on the market widens the axis while the step runs, which moves every level's pixel.
 */
async function offPrice(handle, price) {
  const scale = await chartScale();
  const box = await handle.boundingBox();
  return Math.abs(box.y + box.height / 2 - scale.yOf(price));
}

test(`${J} #5 sees the alert level on the chart and drags it: the level line moves and the alert updates once`, async () => {
  // A level the chart shows, with room to drag it up among the bars: the chart's axis keeps the top fifth and the
  // bottom tenth of its price pane as margins outside the bars, and a level dropped in a margin leaves the chart when the
  // next bar sets a new high or low. Picked at 0.6, it has room to be dragged up among the bars.
  await page.goto(CHART);
  await expect(chartHost()).toBeVisible();
  const level = fromCents(cents(String((await axisPriceAt(0.6)).price.toFixed(2))));
  // An active alert that does not fire during the step: crossing towards the level from the other side of the market.
  const above = cents(level) > cents(await lastText());
  const condition = above ? 'Crossing down through' : 'Crossing up through';
  await page.goto(ALERTS);
  await expect(marketSelect()).toBeEnabled();
  await createAlert({ condition, price: level, name: 'TEST on the chart' });
  await page.goto(CHART);
  await expect(chartHost()).toBeVisible();
  // The level on the chart: its handle names the condition and the exact price, and sits at that price's pixel.
  const line = page.getByTestId('chart-alert-line').filter({ hasText: `Alert: ${condition} ${level} USDT` });
  await expect(line).toHaveCount(1);
  await expect(line).toHaveAttribute('data-price', level);
  await expect(page.getByTestId('chart-alert-row').filter({ hasText: `Alert: ${condition} ${level} USDT` })).toHaveCount(1);
  await expect.poll(() => offPrice(line, level), { message: 'the handle sits at its price' }).toBeLessThan(3);
  const scale = await chartScale();
  const atLevel = await line.boundingBox();

  // Every edit this page sends from now on.
  const edits = [];
  page.on('request', (request) => {
    if (/notify\.updateAlert\b/.test(request.url()) && request.method() === 'POST') edits.push(request.postData());
  });
  // Drag the handle among the bars: the chart names the price it is dropped at. The drop is chosen from where the level
  // sits now, not where it was picked: the market moves while the alert is made, and a new high or low rescales the axis.
  // Up to 0.35 of the pane, or at least 0.12 of it above the level, never into the top quarter; a level already that high
  // is dragged down by 0.15 of the pane instead.
  const pane = await pricePaneBox();
  const from = atLevel.y + atLevel.height / 2;
  const at = (from - pane.y) / pane.height;
  const up = at - 0.12 >= 0.25;
  const toFraction = up ? Math.max(0.25, Math.min(0.35, at - 0.12)) : at + 0.15;
  const to = Math.round(pane.y + pane.height * toFraction);
  const drag = from - to;
  expect(Math.abs(drag), 'a drag, not a click').toBeGreaterThan(10);
  await page.mouse.move(atLevel.x + atLevel.width / 2, from);
  await page.mouse.down();
  await page.mouse.move(atLevel.x + atLevel.width / 2, to, { steps: 12 });
  await page.mouse.up();
  const note = page.getByTestId('chart-alerts-note');
  await expect(note).toHaveAttribute('data-tone', 'good');
  const moved = /^The alert now watches (\d+(?:\.\d+)?) USDT\.$/.exec(((await note.textContent()) ?? '').trim())?.[1];
  expect(moved, 'the note names the price the service now holds').toBeTruthy();
  // The new price is where the handle was dropped, within a few pixels' worth of price, on the side it was dragged to.
  expect(cents(moved) > cents(level), `${moved} is ${up ? 'above' : 'below'} ${level}`).toBe(up);
  expect(Math.abs(Number(moved) - (Number(level) + drag * scale.perPixel)), 'dropped at its pixel').toBeLessThan(4 * scale.perPixel + 0.01);
  // The line moved: one handle, at the new price and its pixel; none left at the old one.
  const movedLine = page.getByTestId('chart-alert-line').filter({ hasText: `Alert: ${condition} ${moved} USDT` });
  await expect(movedLine).toHaveCount(1);
  await expect(page.getByTestId('chart-alert-line').filter({ hasText: `Alert: ${condition} ${level} USDT` })).toHaveCount(0);
  await expect.poll(() => offPrice(movedLine, moved), { message: 'the handle sits at its new price' }).toBeLessThan(3);
  // Once: one edit, at that price.
  await page.waitForTimeout(2_000);
  expect(edits, 'one edit was sent for one drag').toHaveLength(1);
  expect(edits[0]).toContain(`"targetPrice":"${moved}"`);
  // The service holds it: after a reload the chart and the alerts page both show the new price, with a modified time.
  await page.reload();
  await expect(page.getByTestId('chart-alert-line').filter({ hasText: `Alert: ${condition} ${moved} USDT` })).toHaveCount(1);
  await page.goto(ALERTS);
  await expect(marketSelect()).toBeEnabled();
  const row = rowWith('TEST on the chart');
  await expect(row.getByTestId('nf-body').first()).toHaveText(`${condition} ${moved} USDT`);
  await expect(row).toHaveAttribute('data-status', 'active');
  await expect(row.getByTestId('alert-dates')).toContainText('Modified');
});

test(`${J} #6 reads the trigger log: when it fired, at what price, in the person's time zone, for the retention window`, async () => {
  test.setTimeout(4 * SWEEP_MS);
  // At or below a level above the market: the next sweep reads a mark under it and fires.
  const target = testPrice(120, await lastText());
  await createAlert({ condition: 'At or below', price: target, name: 'TEST fires' });
  const log = page.getByTestId('alerts-log');
  const fired = log.getByTestId('alert-trigger').filter({ hasText: `At or below ${target}.` });
  await expect(async () => {
    await page.reload();
    await expect(fired).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 3 * SWEEP_MS, intervals: [5_000] });
  // What it fired at: a real mark, at or below the level, near the market Edge serves.
  const text = await fired.getByTestId('nf-body').textContent();
  const mark = /Price when it triggered: (\d+(?:\.\d+)?)/.exec(text)?.[1];
  expect(mark, text).toBeTruthy();
  expect(cents(mark) <= cents(target), `mark ${mark} at or below ${target}`).toBe(true);
  // Within 5% of the market Edge serves now.
  const gap = cents(mark) - cents(await lastText());
  expect((gap < 0n ? -gap : gap) * 20n <= cents(mark), `mark ${mark} near the market`).toBe(true);
  await expect(fired.getByTestId('nf-title')).toHaveText('BTC/USDT');
  // When: in the person's zone (UTC+8), named, and within the last few minutes there.
  const when = await fired.getByTestId('alert-trigger-when').textContent();
  const m = /^Triggered (\d{1,2} [A-Z][a-z]{2,3}(?: \d{4})?), (\d\d):(\d\d) UTC\+8$/.exec(when.trim());
  expect(m, `"${when}" is a UTC+8 time`).toBeTruthy();
  const nowThere = new Date(Date.now() + 8 * 3_600_000);
  const shownMinutes = Number(m[2]) * 60 + Number(m[3]);
  const nowMinutes = nowThere.getUTCHours() * 60 + nowThere.getUTCMinutes();
  expect((nowMinutes - shownMinutes + 1440) % 1440).toBeLessThanOrEqual(5);
  // The log as the service answers it to the reloaded page: its retention window and this alert's entry.
  const triggersRead = await answerAfterNavigation(
    page,
    (r) => /notify\.alertTriggers\b/.test(r.url()) && r.ok(),
    () => page.reload(),
  );
  const answer = await (await triggersRead).json();
  const logData = (Array.isArray(answer) ? answer[0] : answer).result.data;
  const days = logData.retentionDays;
  expect(Number.isInteger(days) && days > 0, `the service keeps the log for a whole number of days (${days})`).toBe(true);
  // The window shown is the service's own, to the day.
  await expect(log.getByTestId('alerts-log-kept')).toHaveText(`Kept for ${days} days.`);
  // The entry the page shows is the service's: the same mark, and the time it names is the entry's own firing time.
  const entries = logData.items.filter((t) => cents(String(t.targetPrice)) === cents(target));
  expect(entries, `one entry for the alert at ${target}`).toHaveLength(1);
  const [entry] = entries;
  expect(cents(String(entry.markPrice)), `entry mark ${entry.markPrice}`).toBe(cents(mark));
  expect(when.trim()).toBe(`Triggered ${inUtc8(Date.parse(entry.firedAt))}`);
  // Every entry the log answers lies inside that window, none older than its days and none in the future.
  const now = Date.now();
  expect(logData.items.length, 'the log holds entries').toBeGreaterThan(0);
  for (const t of logData.items) {
    const age = now - Date.parse(t.firedAt);
    expect(age, `entry fired at ${t.firedAt} is inside the ${days}-day window`).toBeLessThanOrEqual(days * 86_400_000);
    expect(age, `entry fired at ${t.firedAt} is not in the future`).toBeGreaterThan(-60_000);
  }
  // And the page lists exactly the entries the service answered, each named once.
  await expect(log.getByTestId('alert-trigger')).toHaveCount(logData.items.length);
  // The alert itself reads triggered, with the same time.
  const row = rowWith('TEST fires');
  await expect(row).toHaveAttribute('data-status', 'fired');
  await expect(row).toContainText(`Triggered ${m[1]}, ${m[2]}:${m[3]} UTC+8`);
});

test(`${J} #9 reads the evaluation status: whether server-side checks are connected, as the service reports it, with no promise of delivery`, async () => {
  // The state the service sends with the list, and the words the page shows for it.
  const listed = await answerAfterNavigation(
    page,
    (res) => /notify\.alerts\b/.test(res.url()) && res.request().method() === 'GET',
    () => page.reload(),
  );
  const body = await (await listed).text();
  const canFire = /"canFire":\s*(true|false)/.exec(body)?.[1];
  expect(canFire, 'the alerts reply carries the evaluation state').toBeTruthy();
  // The stack's checks are connected (and #6 showed an alert firing from the service's own sweep), and the page says so.
  expect(canFire).toBe('true');
  const banner = page.getByTestId('alerts-evaluation');
  await expect(banner).toContainText('Price checks are connected.');
  // Never a promise that a message reaches the person.
  await expect(banner).not.toContainText(/will be delivered|will reach you|you will (receive|get)/i);
});

// Last in the file (the steps run in order on one account), so the alerts it adds change no count the steps above read.
test(`${J} #2 chooses the bid, the ask or the last trade as the source, adds conditions up to the cap; an indicator alert refuses`, async () => {
  test.setTimeout(6 * SWEEP_MS);
  // The TEST book has a spread, so at any one moment its best ask sits above its mid and its mid above its best bid.
  const res = await fetch(`${EDGE}/api/v1/ticker/${encodeURIComponent('BTC/USDT')}`);
  const { bid, ask, last } = await res.json();
  expect(cents(String(ask)) - cents(String(bid)), 'the TEST book has a spread').toBeGreaterThan(2n);
  // The sources offered, as the person reads them.
  const source = form().getByRole('combobox', { name: 'Price to watch' });
  const MID = 'Mid price (the last trade when one side of the book is empty)';
  await expect(source.locator('option')).toHaveText([MID, 'Best bid', 'Best ask', 'Last trade']);
  // One alert per source, each saved at or above a level far over the market, so none fires while the four are made.
  // Then all four are moved at once to their own levels far under the market, so one sweep fires all four together.
  // The TEST market maker moves the book further in a minute than its spread, so a level between two sides would be luck:
  // the price each alert fired at is what shows which price it watched.
  const watches = [
    { name: 'TEST on the mid', label: MID, suffix: '', held: testPrice(300, String(last)), level: testPrice(80, String(last)) },
    {
      name: 'TEST on the ask',
      label: 'Best ask',
      suffix: ' · Best ask',
      held: testPrice(301, String(last)),
      level: testPrice(79, String(last)),
    },
    {
      name: 'TEST on the bid',
      label: 'Best bid',
      suffix: ' · Best bid',
      held: testPrice(302, String(last)),
      level: testPrice(78, String(last)),
    },
    {
      name: 'TEST on the last trade',
      label: 'Last trade',
      suffix: ' · Last trade',
      held: testPrice(303, String(last)),
      level: testPrice(77, String(last)),
    },
  ];
  for (const { name, label, suffix, held } of watches) {
    await source.selectOption({ label });
    await createAlert({ condition: 'At or above', price: held, name });
    await expect(rowWith(name).getByTestId('nf-body').first()).toHaveText(`At or above ${held} USDT${suffix}`);
  }
  const fourListed = await answerAfterNavigation(
    page,
    (r) => /notify\.alerts\b/.test(r.url()) && r.request().method() === 'GET' && r.ok(),
    () => page.reload(),
  );
  const fourAnswer = await fourListed;
  const four = alertsIn(await fourAnswer.json());
  const bearer = fourAnswer.request().headers().authorization;
  expect(bearer, "the page's own session signs its calls").toMatch(/^Bearer /);
  const ids = watches.map(({ held }) => four.find((a) => cents(a.targetPrice) === cents(held))?.id);
  for (const id of ids) expect(id, 'each of the four is saved').toBeTruthy();
  // The sweep runs every few seconds. Right after one lands, the four moves go out together, through the same call the
  // page's own edit makes, and land long before the next pass reads them.
  const sweptBefore = await lastSweepAt();
  await expect.poll(lastSweepAt, { timeout: SWEEP_MS, intervals: [100] }).not.toBe(sweptBefore);
  const sweptAt = await lastSweepAt();
  const moves = await Promise.all(
    watches.map(({ level }, i) =>
      fetch(`${EDGE}/api/notify/trpc/notify.updateAlert`, {
        method: 'POST',
        headers: { origin: ORIGIN, authorization: bearer, 'content-type': 'application/json' },
        body: JSON.stringify({ id: ids[i], targetPrice: level }),
      }).then((r) => r.status),
    ),
  );
  expect(moves, 'the four moves were saved').toEqual([200, 200, 200, 200]);
  expect(await lastSweepAt(), 'no sweep finished while the four moved').toBe(sweptAt);
  const log = page.getByTestId('alerts-log');
  const trigger = (level) => log.getByTestId('alert-trigger').filter({ hasText: `At or above ${level}.` });
  await expect(async () => {
    await page.reload();
    for (const { level } of watches) await expect(trigger(level)).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 3 * SWEEP_MS, intervals: [5_000] });
  // The log as the page read it, for each trigger's exact time.
  const triggersRead = await answerAfterNavigation(
    page,
    (r) => /notify\.alertTriggers\b/.test(r.url()) && r.ok(),
    () => page.reload(),
  );
  const answer = await (await triggersRead).json();
  const items = (Array.isArray(answer) ? answer[0] : answer).result.data.items;
  const fired = {};
  for (const { name, level } of watches) {
    await expect(trigger(level)).toHaveCount(1);
    const text = await trigger(level).getByTestId('nf-body').textContent();
    const price = /Price when it triggered: (\d+(?:\.\d+)?)/.exec(text)?.[1];
    expect(price, text).toBeTruthy();
    const item = items.find((t) => cents(String(t.targetPrice)) === cents(level));
    expect(item, `the trigger at ${level}`).toBeTruthy();
    fired[name] = { price, at: Date.parse(item.firedAt) };
    await expect(rowWith(name)).toHaveAttribute('data-status', 'fired');
  }
  const [mid, onAsk, onBid, onLast] = watches.map((w) => fired[w.name]);
  // One sweep: every trigger carries that sweep's one time. In one pass every price of a market comes from one read of the book.
  for (const other of [onAsk, onBid, onLast]) expect(other.at, 'all four fired in the same sweep').toBe(mid.at);
  // The mid alert fired at exactly the mid of what the ask and bid alerts fired at, with the ask above it and the bid below.
  // An ask or bid alert that fell back to the mark would have fired at the mid itself, and this would fail.
  expect(cents(onAsk.price) - cents(onBid.price), 'the book had a spread in that sweep').toBeGreaterThan(1n);
  expect(mid.price, `mid of bid ${onBid.price} and ask ${onAsk.price}`).toBe(midOf(onBid.price, onAsk.price));
  expect(cents(onAsk.price) > cents(mid.price) && cents(mid.price) > cents(onBid.price), 'bid < mid < ask').toBe(true);
  // The last-trade alert fired at the price of the TEST tape's latest trade at that sweep, read from the public tape. The
  // latest print can be older than the sweep by any amount (on a quiet shard nothing traded BTC/USDT for minutes: main run
  // 42187412745), so the tape is read newest first with no time cut, never only the last two sweeps.
  const tape = await (await fetch(`${EDGE}/api/v1/trades/${encodeURIComponent('BTC/USDT')}?limit=500`)).json();
  expect(Array.isArray(tape) && tape.length > 0, 'the TEST tape has trades').toBe(true);
  // "Latest" is the tape's own order, the match sequence (a print's id), which is how the ticker picks its last
  // (svc-trade publicTape: ORDER BY sequence DESC). Never re-sort by time.
  for (const t of tape) expect(String(t.id), 'a tape print is identified by its match sequence').toMatch(/^\d+$/);
  const bySequence = [...tape].sort((a, b) => Number(b.id) - Number(a.id));
  // A trigger's time is when its sweep started; the sweep reads the ticker a moment later. So the alert fired on the
  // latest print written by the sweep's start, or on one written in the few seconds before its read. A print after the
  // read is not the one it saw, and must not stand in for it (main run 42447632070 and PR #7526's repeat 42451286997:
  // the TEST maker sold at 65153.12 on its cycle 7, the sweep read the cycle-12 book, bid 65231.23 and ask 65309.57,
  // with that print still its last, and the cycle-13 sale at 65152.95 landed within 5 s after the sweep's start;
  // taking the latest print up to 5 s after the start as "the latest at the sweep" dropped the one the alert read).
  const atStart = bySequence.find((t) => t.timestamp <= onLast.at);
  const justAfter = bySequence.filter((t) => t.timestamp > onLast.at && t.timestamp <= onLast.at + 5_000);
  const prints = [...(atStart ? [atStart] : []), ...justAfter].map((t) => fromCents(cents(String(t.price))));
  expect(prints, `the last-trade alert fired at ${onLast.price}, a print on the tape`).toContain(fromCents(cents(onLast.price)));

  // Conditions up to the owner's cap (the main one included), saved and read back.
  const quotaRead = await answerAfterNavigation(
    page,
    (r) => /notify\.alertQuota\b/.test(r.url()),
    () => page.reload(),
  );
  const quota = await (await quotaRead).text();
  const max = Number(/"maxConditions":\s*(\d+)/.exec(quota)?.[1]);
  expect(max, `the cap the service publishes (${quota.slice(0, 200)})`).toBeGreaterThan(1);
  const add = form().getByRole('button', { name: 'Add a condition' });
  for (let n = 1; n < max; n += 1) {
    await expect(add).toBeEnabled();
    await add.click();
  }
  const extraRows = form().getByTestId('alerts-extra');
  await expect(extraRows).toHaveCount(max - 1);
  await expect(add).toBeDisabled();
  await expect(form().getByTestId('alerts-extra-cap')).toHaveText(`An alert holds at most ${max} conditions, the first one included.`);
  // Above the market, and each extra a level of its own, so the alert stays active and every condition is told apart.
  const extras = Array.from({ length: max - 1 }, (_, i) => ({
    words: i % 2 === 0 ? 'At or below' : 'At or above',
    price: testPrice(160 + i, String(last)),
  }));
  for (const [i, extra] of extras.entries()) {
    await extraRows.nth(i).getByLabel('And also when the price is').selectOption({ label: extra.words });
    await extraRows.nth(i).getByLabel('Price for this condition').fill(extra.price);
  }
  const main = testPrice(150, String(last));
  await createAlert({ condition: 'At or above', price: main, name: 'TEST with conditions' });
  await page.reload();
  const saved = rowWith('TEST with conditions');
  await expect(saved).toHaveAttribute('data-status', 'active');
  await expect(saved.getByTestId('nf-body').first()).toHaveText(`At or above ${main} USDT`);
  for (const extra of extras) {
    await expect(saved.getByTestId('nf-body').filter({ hasText: `and ${extra.words} ${extra.price} USDT` })).toHaveCount(1);
  }

  // An indicator alert is listed and refused in words: nothing can go to review.
  await form().getByRole('combobox', { name: 'Alert on' }).selectOption({ label: 'An indicator (RSI, moving averages)' });
  await expect(form().getByTestId('alerts-kind-refused')).toHaveText(
    'Indicator alerts are not offered, so this one cannot be saved. Choose the price to set an alert.',
  );
  await expect(form().getByRole('button', { name: 'Review alert' })).toBeDisabled();
  await form().getByRole('combobox', { name: 'Alert on' }).selectOption({ label: 'The price' });
  await expect(form().getByTestId('alerts-kind-refused')).toHaveCount(0);
});

const watchlists = () => page.getByRole('region', { name: 'Watchlists' });
/** Opens the chart with the person's account watchlists read, and adds a market to the selected list by search. */
async function addToWatchlist(symbol) {
  await page.goto(CHART);
  await expect(watchlists()).toHaveAttribute('data-status', /^(ready|error)$/);
  await expect.poll(async () => await watchlists().getAttribute('data-status'), "the person's saved lists were read").toBe('ready');
  const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
  await watchlists().getByRole('searchbox', { name: 'Add a market' }).fill(symbol.split('/')[0].toLowerCase());
  await watchlists()
    .getByRole('button', { name: `Add ${symbol}` })
    .click();
  await saved;
  await expect(watchlists().locator(`tr[data-symbol="${symbol}"]`)).toBeVisible();
}

/** Every alert in a `notify.alerts` reply, wherever the reply's wrapping puts the list. */
function alertsIn(body, out = []) {
  if (Array.isArray(body)) for (const item of body) alertsIn(item, out);
  else if (body && typeof body === 'object') {
    if (typeof body.targetPrice === 'string' && typeof body.marketId === 'string' && typeof body.createdAt === 'string') out.push(body);
    else for (const value of Object.values(body)) alertsIn(value, out);
  }
  return out;
}

test(`${J} #7 creates one alert for every market in a watchlist; a market added later is picked up on the next sweep`, async () => {
  test.setTimeout(7 * SWEEP_MS);
  // A watchlist on the account, kept beside the chart: ETH/USDT, then BTC/USDT.
  await addToWatchlist('ETH/USDT');
  await addToWatchlist('BTC/USDT');
  // Far above both markets, so no alert of this rule fires and leaves the list during the step.
  const level = testPrice(300, await lastText());
  const follow = page.getByTestId('alerts-follow');
  await page.goto(ALERTS);
  await expect(marketSelect()).toBeEnabled();
  await follow.getByRole('combobox', { name: 'Watchlist' }).selectOption({ label: 'Watchlist' });
  await expect(follow.getByTestId('alerts-follow-markets')).toHaveText('Markets on the list now: ETH/USDT, BTC/USDT');
  await follow.getByRole('combobox', { name: 'Notify me when the price is' }).selectOption({ label: 'At or above' });
  await follow.getByLabel('Price, the same for every market').fill(level);
  await follow.getByRole('button', { name: 'Review list alert' }).click();
  const review = follow.getByTestId('alerts-follow-review');
  await expect(review).toContainText('ETH/USDT, BTC/USDT');
  await expect(review).toContainText(`At or above ${level}`);
  await review.getByRole('button', { name: 'Follow this list' }).click();
  await expect(follow.getByTestId('alerts-follow-notice').getByRole('status')).toHaveText(
    'You now follow Watchlist. Each of its markets has its own alert in your list.',
  );
  // One alert per market, each active with the rule, after a reload (the service holds them).
  await page.reload();
  const ruleRows = () => rows().filter({ hasText: `At or above ${level} USDT` });
  const marketsOfRule = async () => (await ruleRows().getByTestId('nf-title').allTextContents()).sort();
  await expect(ruleRows()).toHaveCount(2);
  expect(await marketsOfRule()).toEqual(['BTC/USDT', 'ETH/USDT']);
  for (const status of await ruleRows().evaluateAll((els) => els.map((el) => el.getAttribute('data-status'))))
    expect(status).toBe('active');
  const rule = follow.getByTestId('follow-rule').filter({ hasText: 'Watchlist' });
  await expect(rule).toHaveCount(1);
  await expect(rule).toHaveAttribute('data-status', 'active');
  await expect(rule).toContainText(`At or above ${level} · ETH/USDT, BTC/USDT`);

  // A market added to the list later: the next sweep gives it the same alert, once. The sweep runs every few seconds, so the
  // add is made ready first and saved right after a sweep lands; the list is read straight after, before the next sweep.
  const signed = page.waitForRequest((r) => /\/api\//.test(r.url()) && (r.headers().authorization ?? '').startsWith('Bearer '));
  await page.goto(CHART);
  const bearer = (await signed).headers().authorization;
  await expect.poll(async () => await watchlists().getAttribute('data-status'), "the person's saved lists were read").toBe('ready');
  await watchlists().getByRole('searchbox', { name: 'Add a market', exact: true }).fill('ifc');
  const add = watchlists().getByRole('button', { name: 'Add IFC/USDT', exact: true });
  await expect(add).toBeVisible();
  const sweptFirst = await lastSweepAt();
  await expect.poll(lastSweepAt, { timeout: SWEEP_MS, intervals: [100] }).not.toBe(sweptFirst);
  const before = await lastSweepAt();
  const addedFrom = Date.now();
  const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
  await add.click();
  await saved;
  // Still before the next sweep: the list's new market has no alert yet, so nothing but a sweep can add it.
  const rightAfter = await fetch(`${EDGE}/api/notify/trpc/notify.alerts?input=${encodeURIComponent(JSON.stringify({ limit: 100 }))}`, {
    headers: { origin: ORIGIN, authorization: bearer },
  }).then((r) => {
    expect(r.status, 'the list read right after the add').toBe(200);
    return r.json();
  });
  expect(await lastSweepAt(), 'no sweep ran between the add and that read').toBe(before);
  expect(
    alertsIn(rightAfter).filter((a) => cents(a.targetPrice) === cents(level)),
    'no alert for the added market yet',
  ).toHaveLength(2);
  await expect(watchlists().locator('tr[data-symbol="IFC/USDT"]')).toBeVisible();
  // The next sweep finishes.
  await expect.poll(lastSweepAt, { timeout: SWEEP_MS + 15_000, intervals: [100] }).not.toBe(before);
  const next = await lastSweepAt();
  // The service now holds three alerts of the rule; the one for the added market was made after the add, by the next sweep.
  const listed = await answerAfterNavigation(
    page,
    (r) => /notify\.alerts\b/.test(r.url()) && r.request().method() === 'GET' && r.ok(),
    () => page.goto(ALERTS),
  );
  const ofRule = alertsIn(await (await listed).json()).filter((a) => cents(a.targetPrice) === cents(level));
  expect(ofRule, 'one alert per market of the list').toHaveLength(3);
  const added = ofRule.filter((a) => Date.parse(a.createdAt) > Date.parse(before));
  expect(added, 'exactly one alert made since the sweep before the add').toHaveLength(1);
  expect(Date.parse(added[0].createdAt), 'made after the add').toBeGreaterThanOrEqual(addedFrom);
  // On a market of its own: the two first alerts' markets are the list's first two, so this one is the added market.
  const earlier = ofRule.filter((a) => a !== added[0]).map((a) => a.marketId);
  expect(new Set(earlier).size, 'the first two alerts are on two markets').toBe(2);
  expect(earlier, `the new alert's market (${added[0].marketId}) is not one of the first two`).not.toContain(added[0].marketId);
  expect(Date.parse(added[0].createdAt), `made by the sweep that finished at ${next}`).toBeLessThanOrEqual(Date.parse(next));
  await expect(marketSelect()).toBeEnabled();
  expect(added[0].status).toBe('active');
  await expect(ruleRows()).toHaveCount(3);
  expect(await marketsOfRule()).toEqual(['BTC/USDT', 'ETH/USDT', 'IFC/USDT']);
  await expect(ruleRows().filter({ has: page.getByTestId('nf-title').getByText('IFC/USDT', { exact: true }) })).toHaveAttribute(
    'data-status',
    'active',
  );
  await expect(rule).toContainText(`At or above ${level} · ETH/USDT, BTC/USDT, IFC/USDT`);
  await expect(rule.getByTestId('follow-rule-reason')).toHaveCount(0);
  // The sweep after adds nothing more.
  const sweptBefore = await lastSweepAt();
  await expect.poll(lastSweepAt, { timeout: SWEEP_MS + 15_000, intervals: [2_000] }).not.toBe(sweptBefore);
  await page.reload();
  await expect(ruleRows()).toHaveCount(3);
});
