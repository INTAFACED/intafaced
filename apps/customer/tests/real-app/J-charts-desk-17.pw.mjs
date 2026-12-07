// World: gates
import { readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { EDGE, api, signOutBrowser } from './stack.mjs';
import { signIn, signUp } from './desk.mjs';
import { ADMIN } from './admin.mjs';
import { answerAfterNavigation } from './navigation.mjs';

// J-charts-desk-17, in the running app (docs/roadmap/journeys.json): compare markets on one chart, arrange its indicator
// panes, then snapshot, link,
// print and export it. One test per step, titled "J-charts-desk-17 #<n>". The compare cap is the owner's value served by
// svc-trade; the local stack sets a labelled TEST value of 3 (local-test-gates.mjs charts). Bars are TEST trades.
// #1 clears that platform-wide cap in the founder console to see the cap-unset refusal, and puts the value it found back
// before it ends, through the same page, with a reason.
const J = 'J-charts-desk-17';
const CHART = '/charts/BTC-USDT';

const canvas = (page) => page.getByRole('application', { name: 'Price chart of BTC/USDT' }).first();
const tools = (page) => page.getByRole('group', { name: 'Compare and share' }).first();

async function openChart(page, path = CHART) {
  await page.goto(path);
  await expect.poll(async () => Number(await canvas(page).getAttribute('data-bars'))).toBeGreaterThan(0);
}

/** The owner's chart values svc-trade serves for BTC/USDT (the compare cap is `compareCap`). */
async function ownerValues() {
  const res = await fetch(`${EDGE}/api/v1/charts/owner-values?symbol=${encodeURIComponent('BTC/USDT')}`);
  expect(res.status).toBe(200);
  return res.json();
}

/** Every listed market other than BTC/USDT, as the compare picker offers them. */
async function others(page) {
  return tools(page)
    .getByRole('combobox', { name: /Compare with/ })
    .locator('option')
    .allTextContents();
}

/** Whether the public candle route holds bars for a market at the chart's interval (15m), so its line has points to draw. */
async function hasBars(symbol) {
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent(symbol)}?timeframe=15m&limit=5`);
  return res.ok && (await res.json()).length > 1;
}

/** The colour tokens the chart gives its compared lines, slot by slot (CompareTools COMPARE_TOKENS). */
const LINE_TOKENS = ['--lit-study-1', '--lit-study-2', '--lit-study-3'];

/**
 * How many pixels of the drawn chart are in each line token's colour, read from a picture of the chart itself: a compared
 * line drawn on the canvas raises its own colour's count. The token's colour is resolved by the browser as the line is.
 */
async function inkOf(page) {
  const png = await canvas(page).screenshot();
  return page.evaluate(
    async ({ b64, tokens }) => {
      const one = document.createElement('canvas');
      one.width = 1;
      one.height = 1;
      const dot = one.getContext('2d', { willReadFrequently: true });
      const colours = tokens.map((token) => {
        dot.clearRect(0, 0, 1, 1);
        dot.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
        dot.fillRect(0, 0, 1, 1);
        return Array.from(dot.getImageData(0, 0, 1, 1).data.slice(0, 3));
      });
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.width, img.height];
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const counts = colours.map(() => 0);
      for (let i = 0; i < data.length; i += 4)
        colours.forEach(([r, g, b], n) => {
          if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) <= 24) counts[n] += 1;
        });
      return counts;
    },
    { b64: png.toString('base64'), tokens: LINE_TOKENS },
  );
}

const SETTINGS = `${ADMIN}/trade-ops/charts/settings`;

/** In the founder console's charts settings, types `value` (blank clears) as the compare cap and saves it with `reason`. */
async function saveCompareCap(desk, value, reason) {
  await desk.goto(SETTINGS);
  await expect(desk.getByRole('heading', { name: 'Charts settings', exact: true })).toBeVisible();
  const input = desk.getByLabel('Compare cap: new value', { exact: true });
  await input.fill(value);
  await desk.getByRole('row').filter({ has: input }).getByRole('button', { name: 'Save', exact: true }).click();
  const dialog = desk.getByRole('alertdialog');
  await dialog.getByLabel('Reason (kept in the audit)', { exact: true }).fill(reason);
  await dialog.getByRole('button', { name: 'Save value', exact: true }).click();
  await expect(dialog.locator('[data-outcome=ok]')).toBeVisible();
}

test(`${J} #1 adds symbols to a BTC chart, each a removable line; past the cap the add is refused`, async ({
  page,
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openChart(page);
  const offered = await others(page);
  // The cap is the owner's value (a TEST 3 on the stack), and the stack lists more markets than that, so the add past
  // the cap is always tried.
  const cap = (await ownerValues()).compareCap;
  expect(Number.isInteger(cap) && cap > 0, `the compare cap is set (${cap})`).toBe(true);
  expect(offered.length).toBeGreaterThan(cap);
  // Three symbols, as the step says, each with bars on the public candle route, so each must draw a line of its own.
  const traded = [];
  for (const symbol of offered) if (traded.length < 3 && (await hasBars(symbol))) traded.push(symbol);
  expect(traded, 'three listed markets have bars to draw').toHaveLength(3);
  expect(cap, 'the cap admits the three symbols the step adds').toBeGreaterThanOrEqual(3);
  const list = tools(page).getByRole('list', { name: 'Compared markets', exact: true });
  let added = 0;
  const order = [...traded, ...offered.filter((s) => !traded.includes(s))];
  for (const symbol of order.slice(0, cap)) {
    // Each of the three traded symbols is drawn on the chart itself as a line in its own slot's colour: the pixels of
    // that colour on the canvas rise once it is added (the market is still, so nothing else on the chart moves).
    const slot = added;
    const before = slot < traded.length ? (await inkOf(page))[slot] : 0;
    await tools(page)
      .getByRole('combobox', { name: /Compare with/ })
      .selectOption(symbol);
    await tools(page).getByRole('button', { name: 'Add', exact: true }).click();
    added += 1;
    await expect(list.getByRole('listitem')).toHaveCount(added);
    if (slot < traded.length) {
      await expect(list.getByRole('listitem').nth(slot)).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
      await expect
        .poll(async () => (await inkOf(page))[slot] - before, { message: `${symbol} is drawn as a line on the chart` })
        .toBeGreaterThan(20);
    }
  }
  // Each of the three is its own row, named by its symbol, whose line was drawn with its bars (ready, never empty).
  for (const [n, symbol] of traded.entries()) {
    const item = list.getByRole('listitem').nth(n);
    await expect(item).toContainText(symbol);
    await expect(item).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
    await expect(item.getByRole('button', { name: `Remove ${symbol}`, exact: true })).toBeVisible();
  }
  // Three lines at once, each in its own colour.
  const ink = await inkOf(page);
  for (const [n, symbol] of traded.entries()) expect(ink[n], `${symbol}'s line is on the chart`).toBeGreaterThan(20);
  for (let i = 0; i < added; i += 1) await expect(list.getByRole('button', { name: /^Remove / }).nth(i)).toBeVisible();
  await tools(page)
    .getByRole('combobox', { name: /Compare with/ })
    .selectOption(order[cap]);
  await tools(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('compare-note')).toContainText(`A chart can compare ${cap} markets`);
  await expect(page.getByTestId('compare-note')).toHaveAttribute('data-code', 'trade.chart.compare_cap_reached');
  await expect(list.getByRole('listitem')).toHaveCount(cap);
  // The step's picture: the lines, their rows and the cap refusal, from the top with nothing focused.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await stepPicture(page);
  // A row comes off with its remove control, and its line leaves the chart.
  const last = traded.length - 1;
  await list.getByRole('button', { name: `Remove ${traded[last]}`, exact: true }).click();
  await expect(list.getByRole('listitem')).toHaveCount(added - 1);
  // (With a cap above three, a fourth row would move into that slot and take its colour, so only then is the drop read.)
  if (added === traded.length)
    await expect
      .poll(async () => (await inkOf(page))[last], { message: `${traded[last]}'s line leaves the chart` })
      .toBeLessThan(ink[last] - 20);

  // The cap-unset error: with the owner's compare cap blank, every add is refused and nothing is added.
  const { page: desk } = await founders.console('a');
  const run = Date.now().toString(36);
  await saveCompareCap(desk, '', `${J} #1 clears the compare cap to see the customer refusal (TEST ${run})`);
  try {
    await expect.poll(async () => (await ownerValues()).compareCap).toBeNull();
    const customer = await browser.newContext();
    const chart = await customer.newPage();
    // The chart reads the owner values as it opens; an add pressed before that answer says the cap is still loading:
    // wait for the chart's own read of the blank cap, then press once.
    const read = await answerAfterNavigation(
      chart,
      (r) => r.url().includes('/api/v1/charts/owner-values'),
      () => chart.goto(CHART),
    );
    expect((await read.json()).compareCap).toBeNull();
    await expect.poll(async () => Number(await canvas(chart).getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
    const picker = tools(chart).getByRole('combobox', { name: /Compare with/ });
    await expect(picker.locator('option').first()).toBeAttached({ timeout: 30_000 });
    await picker.selectOption(traded[0]);
    const bare = (await inkOf(chart))[0];
    await tools(chart).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(chart.getByTestId('compare-note')).toContainText('compare limit, which is not set. Nothing was added.');
    await expect(chart.getByTestId('compare-note')).toHaveAttribute('data-code', 'trade.chart.owner_value_unset');
    await expect(tools(chart).getByRole('list', { name: 'Compared markets', exact: true }).getByRole('listitem')).toHaveCount(0);
    expect((await inkOf(chart))[0] - bare, 'no compared line is drawn').toBeLessThanOrEqual(20);
    await customer.close();
  } finally {
    await saveCompareCap(desk, String(cap), `${J} #1 puts the TEST compare cap back as it was (TEST ${run})`);
    await expect.poll(async () => (await ownerValues()).compareCap).toBe(cap);
  }
});

test(`${J} #2 turns percent mode on and every series is rebased to the same start`, async ({ page }) => {
  await openChart(page);
  // ETH/USDT: the stack's TEST maker trades it, so it has bars to rebase at this interval.
  await tools(page)
    .getByRole('combobox', { name: /Compare with/ })
    .selectOption('ETH/USDT');
  await tools(page).getByRole('button', { name: 'Add', exact: true }).click();
  const item = tools(page).getByRole('list', { name: 'Compared markets' }).getByRole('listitem').first();
  await expect(item).toHaveAttribute('data-state', 'ready');
  const before = await canvas(page).screenshot();
  await tools(page).getByRole('checkbox', { name: 'Percent scale' }).check();
  // The axis now reads in percent.
  await expect.poll(async () => !(await canvas(page).screenshot()).equals(before)).toBe(true);
  await expect(canvas(page)).toHaveAttribute('data-scale', 'percent');
  await expect(tools(page).getByRole('checkbox', { name: 'Percent scale' })).toBeChecked();
  // The main series: a base is named, and the first value the library holds for its first bar is 0.00.
  await expect(canvas(page)).toHaveAttribute('data-base', /^\d+(\.\d+)?$/);
  await expect(canvas(page)).toHaveAttribute('data-first-percent', '0.00');
  // The compared line: rebased the same way, from its own first bar.
  await expect(item).toHaveAttribute('data-base', /^\d+(\.\d+)?$/);
  await expect(item).toHaveAttribute('data-first-percent', '0.00');
});

test(`${J} #4 takes a snapshot, copies a share link and prints, with no account detail`, async ({
  page,
  context,
  browser,
  stepPicture,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // Signed in, so there is an account the snapshot and the link could leak.
  const who = await signUp(page, 'cs');
  // Sign-up leaves the browser signed in and /login can reset its form on the session refresh: sign in from signed out.
  await signOutBrowser(page.context());
  await signIn(page, who);
  await openChart(page, `${CHART}?interval=1h`);
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    tools(page).getByRole('button', { name: 'Snapshot (PNG)', exact: true }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('chart-BTC-USDT-1h.png');
  const bytes = readFileSync(await png.path());
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  // The image is the chart: its size is the chart's drawing size, and it is drawn (more than a handful of colours).
  const image = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4 * 97) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    return { width: img.width, height: img.height, colours: colours.size };
  }, bytes.toString('base64'));
  const box = await canvas(page).boundingBox();
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  expect(Math.abs(image.width - box.width * ratio)).toBeLessThanOrEqual(2 * ratio);
  expect(Math.abs(image.height - box.height * ratio)).toBeLessThanOrEqual(2 * ratio);
  expect(image.colours).toBeGreaterThan(5);
  // The image carries no account detail: none of the account's handle, email or id is written in the file (its text
  // chunks or anywhere else), and the chart it is drawn from shows none of them either.
  const userId = (await (await api(who)).get('/api/identity/trpc/rank.get')).body.result.data.userId;
  expect(userId).toMatch(/^[0-9a-f-]{36}$/);
  const details = [who.handle, who.email, encodeURIComponent(who.email), userId];
  const asText = bytes.toString('latin1');
  for (const detail of details) expect(asText).not.toContain(detail);
  const drawnText = await canvas(page).evaluate((el) => el.textContent ?? '');
  for (const detail of details) expect(drawnText).not.toContain(detail);
  // Nor is any drawn into the image's pixels: a second account, with its own handle, email and id, snapshots the same
  // chart at the same moment, and the two decoded images are the same pixel for pixel. Anything of either account drawn
  // on the image (a watermark, a legend, a label) would make them differ. The pair is taken again until the market
  // holds still between the two clicks; each image is the snapshot button's own download.
  const other = await browser.newContext({ viewport: page.viewportSize() });
  const otherPage = await other.newPage();
  const second = await signUp(otherPage, 'cs');
  expect(second.handle).not.toBe(who.handle);
  await signOutBrowser(other);
  await signIn(otherPage, second);
  await openChart(otherPage, `${CHART}?interval=1h`);
  const snap = async (p) => {
    const [file] = await Promise.all([
      p.waitForEvent('download'),
      tools(p).getByRole('button', { name: 'Snapshot (PNG)', exact: true }).click(),
    ]);
    return readFileSync(await file.path()).toString('base64');
  };
  // A new bar can open between the two charts' loads (an hour turning): the chart open before it keeps the view it fit and
  // takes the bar on, the one opened after fits every bar, and the same bars are drawn at two spacings on every try (run
  // 45314743839: 24447 pixels for 60 s). So a pair that differs is taken again from both charts opened afresh.
  let retake = false;
  const differing = async () => {
    if (retake) await Promise.all([openChart(page, `${CHART}?interval=1h`), openChart(otherPage, `${CHART}?interval=1h`)]);
    retake = true;
    const [mine, theirs] = await Promise.all([snap(page), snap(otherPage)]);
    return page.evaluate(
      async ([a, b]) => {
        const pixelsOf = async (b64) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const c = document.createElement('canvas');
          [c.width, c.height] = [img.width, img.height];
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          return { size: `${img.width}x${img.height}`, data: ctx.getImageData(0, 0, c.width, c.height).data };
        };
        const [x, y] = [await pixelsOf(a), await pixelsOf(b)];
        if (x.size !== y.size) return `sizes ${x.size} and ${y.size}`;
        let n = 0;
        for (let i = 0; i < x.data.length; i += 4)
          if (
            x.data[i] !== y.data[i] ||
            x.data[i + 1] !== y.data[i + 1] ||
            x.data[i + 2] !== y.data[i + 2] ||
            x.data[i + 3] !== y.data[i + 3]
          )
            n += 1;
        return n;
      },
      [mine, theirs],
    );
  };
  // The two views start apart, as a turning hour leaves them: the first chart is zoomed in. The first pair differs, so the
  // comparison sees a view apart, and the retake brings both back to one picture on every run.
  // The chart fits its view once it has drawn every loaded bar, which would undo a zoom pressed before it: the keys wait
  // for every bar drawn and the view held still.
  const view = () =>
    canvas(page).evaluate((el) =>
      [
        el.getAttribute('data-view-from'),
        el.getAttribute('data-view-to'),
        el.getAttribute('data-bars'),
        el.getAttribute('data-drawn-bars'),
      ].join(),
    );
  const span = () => canvas(page).evaluate((el) => Number(el.getAttribute('data-view-to')) - Number(el.getAttribute('data-view-from')));
  let seen = null;
  await expect
    .poll(
      async () => {
        const now = await view();
        const [from, , bars, drawn] = now.split(',');
        const held = from !== '' && bars === drawn && now === seen;
        seen = now;
        return held;
      },
      { message: 'the first chart drawn and its view still', intervals: [300] },
    )
    .toBe(true);
  const wide = await span();
  await canvas(page).focus();
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('+');
  await expect.poll(span, { message: 'the first chart zoomed in' }).toBeLessThan(wide);
  expect(await differing(), 'two charts at different views differ').toBeGreaterThan(0);
  await expect
    .poll(differing, { timeout: 60_000, intervals: [500], message: "pixels differing between the two accounts' snapshots" })
    .toBe(0);
  await other.close();
  await tools(page).getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByTestId('compare-note')).toContainText('/charts/BTC-USDT?interval=1h&style=candles');
  // The link is the one on the clipboard, as copied, and the note shows that same link.
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(async () => (await page.getByTestId('compare-note').textContent()).replace(/^.*?(http\S+)$/, '$1')).toBe(link);
  for (const detail of details) expect(link).not.toContain(detail);
  expect(link).not.toMatch(/user|account|email|token|session/i);
  // Nothing of the signed-in account: not its handle, its email or its id.
  for (const detail of [who.handle, who.email, encodeURIComponent(who.email)]) expect(link).not.toContain(detail);
  expect(new URL(link).searchParams.toString()).toBe('interval=1h&style=candles');
  // The picture: the chart with its snapshot taken and its link copied, before the link is opened.
  await stepPicture(page);
  // The link opens the same chart.
  await page.goto(link);
  await expect(page.getByTestId('chart-title').first()).toHaveText('BTC/USDT · 1h');
  // Print opens the browser's own print for the page: the browser fires `beforeprint` as it lays the page out to print,
  // and the page's print is left as the browser gives it.
  await page.evaluate(() => {
    window.__printed = 0;
    window.addEventListener('beforeprint', () => {
      window.__printed += 1;
    });
  });
  await tools(page).getByRole('button', { name: 'Print' }).click();
  await expect.poll(() => page.evaluate(() => window.__printed)).toBe(1);
  // What the print puts on paper is the page laid out for print: the chart is on it, drawn, and no text on it carries the
  // account's handle, email or id.
  await page.emulateMedia({ media: 'print' });
  await expect(canvas(page)).toBeVisible();
  const printedBox = await canvas(page).boundingBox();
  expect(printedBox.width).toBeGreaterThan(100);
  expect(printedBox.height).toBeGreaterThan(100);
  const printedText = await page.evaluate(() => document.body.innerText);
  expect(printedText).toContain('BTC/USDT');
  for (const detail of details) expect(printedText).not.toContain(detail);
  await page.emulateMedia({ media: null });
  // A public page is refused: there is no publishing store.
  await tools(page).getByRole('button', { name: 'Public page' }).click();
  await expect(page.getByTestId('compare-note')).toHaveAttribute('data-code', 'trade.chart.publish_unavailable');
});

test(`${J} #5 exports the visible bars to a file`, async ({ page }) => {
  await openChart(page, `${CHART}?interval=1m`);
  const readView = () =>
    canvas(page).evaluate((el) => ({
      from: Number(el.getAttribute('data-view-from')),
      to: Number(el.getAttribute('data-view-to')),
      bars: Number(el.getAttribute('data-bars')),
      first: Number(el.getAttribute('data-first')),
    }));
  const same = (a, b) => a.from === b.from && a.to === b.to && a.bars === b.bars && a.first === b.first;
  // Zoomed in, so the bars in view are fewer than the bars loaded and "visible" means something. The workbench opens at
  // its own interval and moves to the address's 1m after its first render, and the chart fits its view to each new set of
  // bars once it has drawn them: a + pressed before that is dropped or undone (run 44514898755 exported 240 of 240). So
  // the keys wait until the chart has drawn every loaded bar, one minute apart, and its view holds still.
  const drawn = () =>
    canvas(page).evaluate((el) => {
      const read = (name) => (el.hasAttribute(name) ? Number(el.getAttribute(name)) : NaN);
      return {
        from: read('data-view-from'),
        to: read('data-view-to'),
        bars: read('data-bars'),
        drawn: read('data-drawn-bars'),
        span: read('data-drawn-last') - read('data-drawn-first'),
      };
    });
  let last = null;
  await expect
    .poll(
      async () => {
        const now = await drawn();
        const ready = Number.isFinite(now.from) && now.bars > 0 && now.drawn === now.bars && now.span === (now.bars - 1) * 60_000;
        const held = ready && last !== null && now.from === last.from && now.to === last.to && now.bars === last.bars;
        last = now;
        return held;
      },
      { message: 'the 1m bars drawn and their view still', intervals: [200] },
    )
    .toBe(true);
  await canvas(page).focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('+');
  await expect
    .poll(
      async () => {
        const v = await readView();
        return Math.round(v.to) - Math.round(v.from) + 1 < v.bars;
      },
      { message: 'the view narrower than the bars loaded' },
    )
    .toBe(true);
  // Export once the zoom has settled, and keep the export whose view did not move between the click and the read after
  // it (a new bar arriving in between shifts the view; the export is then taken again).
  let view;
  let lines;
  let exportedAt;
  await expect
    .poll(
      async () => {
        const before = await readView();
        await page.waitForTimeout(200);
        if (!same(before, await readView()) || !(before.to - before.from > 0)) return false;
        exportedAt = Date.now();
        const [file] = await Promise.all([
          page.waitForEvent('download'),
          tools(page).getByRole('button', { name: 'Export bars (CSV)' }).click(),
        ]);
        expect(file.suggestedFilename()).toBe('chart-BTC-USDT-1m.csv');
        lines = readFileSync(await file.path(), 'utf8').split('\n');
        view = await readView();
        return same(before, view);
      },
      { message: 'an export whose view held still', intervals: [300] },
    )
    .toBe(true);
  expect(lines[0]).toMatch(/^# BTC\/USDT 1m bars; times are UTC; viewer time zone \S+/);
  expect(lines[1]).toBe('time_utc,open,high,low,close,volume,filled');
  const rows = lines.slice(2);
  for (const row of rows) expect(row).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z,[\d.]+,[\d.]+,[\d.]+,[\d.]+,[\d.]+,(yes|no)$/);
  // The visible bars exactly: the bars whose centre is in view (indexes rounded from the view's edges), from the first to
  // the last, one minute apart, and fewer than the bars loaded.
  const [from, to] = [Math.max(0, Math.round(view.from)), Math.min(view.bars - 1, Math.round(view.to))];
  expect(rows.length).toBe(to - from + 1);
  expect(rows.length).toBeLessThan(view.bars);
  const times = rows.map((r) => Date.parse(r.split(',')[0]));
  times.forEach((t, i) => expect(t).toBe(view.first + (from + i) * 60_000));
  // Each traded bar is Edge's own 1m candle, value for value; a filled bar repeats the close before it with no volume.
  // The minute still forming at the export can trade again after it, and a minute that closed in the last few seconds
  // may not have reached the chart yet, so only minutes finished at least 5 s before the export are compared.
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=1m&limit=240`);
  expect(res.status).toBe(200);
  const forming = Math.floor((exportedAt - 5_000) / 60_000) * 60_000;
  const candles = new Map((await res.json()).map((c) => [c[0], c]));
  let previous = null;
  for (const row of rows) {
    const [time, o, h, l, c, v, filled] = row.split(',');
    const candle = candles.get(Date.parse(time));
    if (Date.parse(time) >= forming) break;
    if (filled === 'no') {
      expect(candle, `${time} is a traded bar on Edge`).toBeTruthy();
      expect([o, h, l, c, v]).toEqual(candle.slice(1, 6).map(String));
    } else {
      expect(candle, `${time} has no trade on Edge`).toBeUndefined();
      if (previous) expect([o, h, l, c, v]).toEqual([previous, previous, previous, previous, '0']);
    }
    previous = c;
  }
});

test(`${J} #3 reorders, collapses, resizes and maximises indicator panes, and moves one to the main pane; each pane acts and persists`, async ({
  page,
  stepPicture,
}) => {
  // 1m: RSI 14 needs 15 bars at the chart's interval, and the stack's 1m history is the longest of the TEST intervals.
  await openChart(page, '/charts/BTC-USDT?interval=1m');
  // A compared market on the main pane, which every pane change below must leave in place.
  const [symbol] = await others(page);
  await tools(page)
    .getByRole('combobox', { name: /Compare with/ })
    .selectOption(symbol);
  await tools(page).getByRole('button', { name: 'Add', exact: true }).click();
  const compared = tools(page).getByRole('list', { name: 'Compared markets' }).getByRole('listitem');
  await expect(compared).toHaveCount(1);
  await page.getByRole('button', { name: 'Indicators' }).first().click();
  await page.getByRole('searchbox', { name: 'Search indicators' }).fill('rsi');
  await page.getByRole('button', { name: 'Add Relative Strength Index', exact: true }).click();
  await page.keyboard.press('Escape');
  const host = canvas(page);
  // What the chart lays out, read from the library: the panes' order and settings, each pane's height in pixels, and
  // the pane each study's series is drawn in.
  const layout = async () => JSON.parse((await host.getAttribute('data-study-pane-layout')) ?? '[]');
  const order = async () => (await layout()).map((p) => p.study);
  const heights = () => host.evaluate((el) => el.readPaneHeights());
  const paneOf = async (study) =>
    JSON.parse((await host.getAttribute('data-study-series')) ?? '[]').find((x) => x.key.split(':')[0] === study)?.pane;
  const pane = (name) => page.getByRole('group', { name: new RegExp(`^${name}.* pane$`) });
  const press = (name, action) =>
    pane(name)
      .getByRole('button', { name: new RegExp(`^${action}`) })
      .click();
  const RSI = 'Relative Strength Index';
  const VOL = 'Volume';
  // Volume is the default indicator pane, so RSI is the second one under the price.
  await expect.poll(order).toEqual(['volume-1', 'rsi-1']);
  // Reorder: RSI moves above Volume, in the layout and in the panes the library draws the series in.
  await press(RSI, 'Move .* pane up');
  await expect.poll(order).toEqual(['rsi-1', 'volume-1']);
  await expect.poll(() => paneOf('rsi-1')).toBe(1);
  await expect.poll(() => paneOf('volume-1')).toBe(2);
  // Collapse: Volume keeps a strip only; expanding it gives it back its height. The heights it is measured against are
  // read once the library has laid the reordered panes out: every pane drawn, and two reads in a row the same (read at
  // once, pane 2 could still be 0 px, and "under 40% of 0" can never pass: main runs 42179200864 and 42181495113).
  let open = [];
  await expect
    .poll(async () => {
      const now = await heights();
      const settled = now.length > 2 && now.every((h) => h > 0) && now.every((h, n) => h === open[n]);
      open = now;
      return settled;
    })
    .toBe(true);
  await press(VOL, 'Collapse');
  await expect.poll(async () => (await heights())[2]).toBeLessThan(open[2] * 0.4);
  await expect(pane(VOL)).toHaveAttribute('data-pane-state', 'collapsed');
  await press(VOL, 'Expand');
  await expect.poll(async () => Math.abs((await heights())[2] - open[2])).toBeLessThanOrEqual(2);
  // Resize: RSI made taller twice is about 2.25 times Volume's height.
  await press(RSI, 'Make .* pane taller');
  await press(RSI, 'Make .* pane taller');
  await expect.poll(async () => (await layout()).find((p) => p.study === 'rsi-1').size).toBe(2.25);
  await expect
    .poll(async () => {
      const h = await heights();
      return h[1] / h[2];
    })
    .toBeGreaterThan(2);
  const resized = await heights();
  // Maximise: RSI takes nearly the whole chart; restoring gives every pane its height back.
  await press(RSI, 'Maximise');
  await expect
    .poll(async () => {
      const h = await heights();
      return h[1] / h.reduce((a, b) => a + b, 0);
    })
    .toBeGreaterThan(0.75);
  await expect(pane(RSI)).toHaveAttribute('data-pane-state', 'maximised');
  // While RSI is maximised, Volume is a strip: its size controls wait for the restore.
  await expect(pane(VOL).getByRole('button', { name: /^Make .* pane taller/ })).toBeDisabled();
  await press(RSI, 'Restore the panes');
  await expect.poll(async () => (await heights()).every((h, n) => Math.abs(h - resized[n]) <= 2)).toBe(true);
  // Move to the main pane: Volume draws over the price, and one indicator pane is left.
  await press(VOL, 'Move .* to the main pane');
  await expect.poll(() => paneOf('volume-1')).toBe(0);
  await expect(host).toHaveAttribute('data-study-panes', '1');
  await expect.poll(order).toEqual(['rsi-1']);
  await expect(pane(VOL)).toHaveAttribute('data-pane-state', 'main');
  // The compared market stayed on the main pane through every change.
  await expect(compared).toHaveCount(1);
  await expect(compared.first()).toHaveAttribute('data-state', /ready|empty/);
  // Persists: after a reload the panes come back as they were left.
  const kept = await layout();
  const keptHeights = await heights();
  await page.reload();
  await expect.poll(async () => Number(await canvas(page).getAttribute('data-bars'))).toBeGreaterThan(0);
  await expect.poll(layout).toEqual(kept);
  await expect.poll(() => paneOf('volume-1')).toBe(0);
  await expect.poll(() => paneOf('rsi-1')).toBe(1);
  await expect.poll(async () => (await heights()).every((h, n) => Math.abs(h - keptHeights[n]) <= 2)).toBe(true);
  // The step's picture: the panes as they came back, from the top with nothing focused (a whole-page picture taken while
  // scrolled to the pane controls drew the sticky header over the chart: run 44524037772 read BROKEN).
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await stepPicture(page);
  // And back to its own pane, under RSI.
  await press(VOL, 'Move .* to its own pane');
  await expect.poll(order).toEqual(['rsi-1', 'volume-1']);
});
