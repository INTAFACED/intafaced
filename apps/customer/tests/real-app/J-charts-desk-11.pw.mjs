// World: book, market
// Market: live
import { readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { EDGE, fund, journeyState, ORIGIN, signOutBrowser, tool } from './stack.mjs';
import { fundedTrader, signIn, signUp } from './desk.mjs';
import { takeBest } from './copy.mjs';

// J-charts-desk-11, in the running app (docs/roadmap/journeys.json): watchlists beside the chart, kept on the account, with live
// quotes, a row click or drag opening its chart, symbol details, and CSV export and import. One test per step, titled
// "J-charts-desk-11 #<n>", run in order on one TEST account (the run file keeps it). Quotes are the stack's TEST prices, read
// through Edge; nothing here is typed from the page.
const J = 'J-charts-desk-11';
const CHART = '/charts/BTC-USDT';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

const panel = (page) => page.getByRole('region', { name: 'Watchlists' });
const row = (page, symbol) => panel(page).locator(`tr[data-symbol="${symbol}"]`);

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

/**
 * The chart workbench with the person's lists read. The panel shows before their saved lists arrive, so a step that reads
 * the rows as soon as it shows can find none (run 1125 read `[]` in #3). The panel says when the read has ended
 * (`data-status`, WatchlistPanel.tsx); a read that failed is named here, not as rows that never came.
 */
async function openWorkbench(page) {
  await page.goto(CHART);
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveAttribute('data-status', /^(ready|error)$/);
  await expect.poll(async () => await panel(page).getAttribute('data-status'), "the person's saved lists were read").toBe('ready');
}

/** The public ticker Edge serves for a symbol: the value the page must agree with. */
async function publicTicker(symbol) {
  const res = await fetch(`${EDGE}/api/v1/ticker/${encodeURIComponent(symbol)}`);
  expect(res.status).toBe(200);
  return res.json();
}

/** A market as Edge publishes it: its price step, amount step and minimum amount are the market rules. */
async function publicMarket(symbol) {
  const res = await fetch(`${EDGE}/api/v1/markets?limit=500`);
  expect(res.status).toBe(200);
  const body = await res.json();
  const market = (Array.isArray(body) ? body : Object.values(body).find(Array.isArray)).find((m) => m.symbol === symbol);
  expect(market, `${symbol} is published`).toBeTruthy();
  return market;
}

/** A dl's terms and definitions as { term: definition }. */
const definitions = async (list) =>
  Object.fromEntries(
    await list
      .locator('div')
      .evaluateAll((divs) => divs.map((d) => [d.querySelector('dt')?.textContent ?? '', d.querySelector('dd')?.textContent ?? ''])),
  );

/** A shown quote as a number ("65,097.91", "+0.82%", "−0.10%" with the typographic minus); NaN when it shows none. */
const number = (text) => {
  const plain = String(text)
    .replace(/\u2212/g, '-')
    .replace(/[,%+\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
};

/** The symbols on the list as the table shows them, top to bottom. */
const listedSymbols = (page) =>
  panel(page)
    .locator('tbody tr[data-symbol]')
    .evaluateAll((rows) => rows.map((r) => r.dataset.symbol));

async function addMarket(page, query, symbol) {
  await panel(page).getByRole('searchbox', { name: 'Add a market' }).fill(query);
  await panel(page)
    .getByRole('button', { name: `Add ${symbol}` })
    .click();
}

test(`${J} #1 adds BTC-USDT by search to a list; it appears at the end and survives reload, and shows on another device`, async ({
  page,
  browser,
}) => {
  const who = await signUp(page, 'wl');
  run.reset({ account: who });
  // Sign-up leaves this browser signed in, and /login resets its form once the session refresh answers, which can wipe
  // the typed email. Start the sign-in signed out, as the other steps do.
  await signOutBrowser(page.context());
  await signIn(page, who);
  await openWorkbench(page);
  await addMarket(page, 'eth', 'ETH/USDT');
  await expect(row(page, 'ETH/USDT')).toBeVisible();
  // The save reply must land before the reload or the second device, or they would read the version before this write.
  const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
  await addMarket(page, 'btc', 'BTC/USDT');
  await saved;
  const order = await listedSymbols(page);
  expect(order).toEqual(['ETH/USDT', 'BTC/USDT']);
  // Survives reload on this device.
  await page.reload();
  await expect(row(page, 'BTC/USDT')).toBeVisible();
  // And on another device: a second browser context signs in and sees the same list from the account.
  const other = await browser.newContext({ baseURL: ORIGIN });
  try {
    const second = await other.newPage();
    await signIn(second, who);
    await second.goto(CHART);
    await expect(panel(second).locator('tr[data-symbol="BTC/USDT"]')).toBeVisible();
    await expect(panel(second).locator('tr[data-symbol="ETH/USDT"]')).toBeVisible();
  } finally {
    await other.close();
  }
});

test(`${J} #2 sorts the list, resizes a column, adds a section and a second named list; the arrangement is kept`, async ({ page }) => {
  const who = run.read().account;
  await signIn(page, who);
  await openWorkbench(page);
  await panel(page).getByRole('button', { name: 'Sort by Last' }).click();
  await expect(panel(page).locator('table')).toHaveAttribute('data-sorted', 'last:asc');
  // Resize the Last column by dragging its separator to the right.
  const th = panel(page).getByRole('separator', { name: 'Resize Last column' });
  const before = await th.evaluate((el) => el.parentElement.getBoundingClientRect().width);
  const box = await th.boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => th.evaluate((el) => el.parentElement.getBoundingClientRect().width)).toBeGreaterThan(before + 40);
  // A section, then a second named list.
  await panel(page).getByRole('textbox', { name: 'New section name' }).fill('Layer 2');
  await panel(page).getByRole('button', { name: 'Add section' }).click();
  await expect(panel(page).getByRole('button', { name: 'Minimise Layer 2' })).toBeVisible();
  await panel(page).getByRole('button', { name: 'New list' }).click();
  await panel(page).getByRole('textbox', { name: 'New list name' }).fill('Alts');
  await panel(page).getByRole('button', { name: 'Create list' }).click();
  await expect(panel(page).getByRole('combobox', { name: 'List' })).toContainText('Alts');
  // Back to the first list after a reload: its sort and sections are kept.
  await page.reload();
  await panel(page).getByRole('combobox', { name: 'List' }).selectOption({ label: 'Watchlist' });
  await expect(panel(page).getByRole('button', { name: 'Minimise Layer 2' })).toBeVisible();
  await expect(panel(page).locator('table')).toHaveAttribute('data-sorted', 'last:asc');
  // The resized column keeps its width, and the second list is still there to pick.
  const resized = panel(page).getByRole('separator', { name: 'Resize Last column' });
  await expect.poll(() => resized.evaluate((el) => el.parentElement.getBoundingClientRect().width)).toBeGreaterThan(before + 40);
  await expect(panel(page).getByRole('combobox', { name: 'List' }).locator('option', { hasText: 'Alts' })).toHaveCount(1);
});

test(`${J} #3 shows the last price and change of each row live, from the stack's own quotes`, async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page, account());
  await openWorkbench(page);
  // Every row on the list: its last price and its 24 h change are the ones Edge serves for that market. The quote may
  // tick between the two reads, so the price is within half a percent and the change within a tenth of a point.
  const symbols = await listedSymbols(page);
  expect(symbols).toEqual(expect.arrayContaining(['ETH/USDT', 'BTC/USDT']));
  for (const symbol of symbols) {
    const last = row(page, symbol).locator('td[data-column="last"]');
    const change = row(page, symbol).locator('td[data-column="change"]');
    await expect(last).toHaveAttribute('data-state', 'live');
    await expect(last).not.toHaveText('no data');
    await expect
      .poll(
        async () => {
          const ticker = await publicTicker(symbol);
          const [served, servedChange] = [Number(ticker.last), Number(ticker.percentage)];
          return [
            served > 0 && Math.abs(number(await last.innerText()) - served) / served < 0.005,
            Math.abs(number(await change.innerText()) - servedChange) <= 0.1,
          ];
        },
        { message: `${symbol}: last and change agree with Edge` },
      )
      .toEqual([true, true]);
  }

  // Tick colouring: as the stack's quotes move, a last price that went up is marked up and drawn in the up colour, one
  // that went down is marked down and drawn in the down colour. The page is watched as it ticks: every change of a
  // row's shown last price is recorded with the mark it carries, and a moment later the colour the cell is drawn in.
  await panel(page).evaluate((root) => {
    const swatch = (role) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${role})`;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const seen = { up: swatch('--market-up'), down: swatch('--market-down'), moves: [] };
    const value = (text) => Number(text.replace(/[^0-9.-]/g, ''));
    const lastText = new Map();
    const changes = new Map();
    for (const cell of root.querySelectorAll('tr[data-symbol] td[data-column="last"]')) lastText.set(cell, cell.textContent);
    new MutationObserver(() => {
      for (const cell of root.querySelectorAll('tr[data-symbol] td[data-column="last"]')) {
        const before = lastText.get(cell);
        const now = cell.textContent;
        lastText.set(cell, now);
        if (before === undefined || before === now) continue;
        const count = (changes.get(cell) ?? 0) + 1;
        changes.set(cell, count);
        if (!Number.isFinite(value(before)) || !Number.isFinite(value(now)) || value(now) === value(before)) continue;
        const symbol = cell.closest('tr').dataset.symbol;
        const went = value(now) > value(before) ? 'up' : 'down';
        // Read once the move has settled: the mark and the colour the cell is drawn in, unless it moved again meanwhile.
        setTimeout(() => {
          if (changes.get(cell) !== count) return;
          seen.moves.push({ symbol, from: before, to: now, went, tick: cell.dataset.tick, color: getComputedStyle(cell).color });
        }, 400);
      }
    }).observe(root, { subtree: true, childList: true, characterData: true });
    window.__ticks = seen;
  });
  const ticked = () => page.evaluate(() => window.__ticks);
  const directions = async () => [...new Set((await ticked()).moves.map((m) => m.went))].sort();
  // The market moves the last price itself: a TEST trader takes the best ask (the last trade, and so the last price, goes
  // up to the ask) and then hits the best bid (down to the bid), with the list watched. Waiting for the TEST market maker's
  // own drift to go both ways took 132 s of 180 in run 42633144480 and saw only `down` in 181 s in run 42636933736.
  // A first buy at an ask the last price already sits on moves nothing, so a second round follows if one way is missing.
  // Other files' trades on the same book move the price too: every move seen, theirs included, is held to the same mark
  // and colour below. Each trade waits for the page's next ticker read (every 5 s) to show it before the next is sent, so
  // the two moves are not folded into one read; a trade another file's trade overtook is not waited for again.
  const traderContext = await browser.newContext({ baseURL: ORIGIN });
  try {
    const trader = await fundedTrader(await traderContext.newPage(), 'wlq', '500');
    expect(fund(trader.email, 'BTC', '0.01').tx).toBeTruthy();
    const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}-${Date.now()}`;
    // Only a move recorded after the trade was sent counts: the market maker quotes the same ask and bid round after round,
    // so a move to that price from an earlier round would pass at once, the next trade would land inside the same 5 s read,
    // and the two moves would fold into one (main's run 42734269665 saw only `down` in 28 s).
    const shows = async (since, price) => {
      await expect
        .poll(async () => (await ticked()).moves.slice(since).some((m) => number(m.to) === Number(price)), {
          timeout: 12_000,
          intervals: [500],
        })
        .toBe(true)
        .catch(() => {});
    };
    const seenSoFar = async () => (await ticked()).moves.length;
    for (let round = 0; round < 3; round += 1) {
      let since = await seenSoFar();
      const bought = await takeBest(trader, 'buy', '0.001', `${J}-3-buy-${round}-${tag}`);
      await shows(since, bought.average ?? bought.price);
      since = await seenSoFar();
      const sold = await takeBest(trader, 'sell', '0.001', `${J}-3-sell-${round}-${tag}`);
      await shows(since, sold.average ?? sold.price);
      if ((await directions()).length === 2) break;
    }
  } finally {
    await traderContext.close();
  }
  await expect
    .poll(directions, { message: 'the last price moves both up and down while the list is watched', intervals: [1_000] })
    .toEqual(['down', 'up']);
  const { up, down, moves } = await ticked();
  expect(up).not.toBe(down);
  const colourOf = { up, down };
  for (const move of moves) expect(move, JSON.stringify(move)).toMatchObject({ tick: move.went, color: colourOf[move.went] });
});

test(`${J} #4 a row click shows that market on the chart at the interval the workbench has; a drag onto the chart does the same`, async ({
  page,
}) => {
  await signIn(page, account());
  // 1h, not the chart's default 15m, so a symbol change that reset the interval would show.
  await page.goto('/charts/BTC-USDT?interval=1h');
  await expect(page.getByTestId('chart-title').first()).toHaveText('BTC/USDT · 1h');
  const pressed = page.getByRole('group', { name: 'Chart intervals' }).first().locator('button[aria-pressed="true"]');
  await row(page, 'ETH/USDT').getByRole('link', { name: 'ETH/USDT' }).click();
  await expect(page).toHaveURL(/\/charts\/ETH-USDT/);
  await expect(page.getByTestId('chart-title').first()).toHaveText('ETH/USDT · 1h');
  await expect(pressed).toHaveText('1h');
  // Drag a row onto the chart, in steps: a single-jump dragTo never starts the browser's native drag here.
  const from = await row(page, 'BTC/USDT').boundingBox();
  const to = await page.getByTestId('cw-split-chart').boundingBox();
  await page.mouse.move(from.x + 12, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();
  await expect(page).toHaveURL(/\/charts\/BTC-USDT/);
  await expect(page.getByTestId('chart-title').first()).toHaveText('BTC/USDT · 1h');
  await expect(pressed).toHaveText('1h');
});

test(`${J} #5 opens a symbol's details: statistics and market rules, with a stat the service does not serve shown as not served`, async ({
  page,
  stepPicture,
}) => {
  // Every statistic the dialog shows is compared with Edge's, so the TEST maker holds BTC/USDT's quotes as they rest, with no
  // crossing, for this step: its walk moves the bid and ask every 8 s cycle and its crossings move the last price and the
  // volumes, and the page reads its tickers only every 10 s.
  tool('local-test-market.mjs', 'hold', 'BTC/USDT');
  try {
    await signIn(page, account());
    await openWorkbench(page);
    await row(page, 'BTC/USDT').getByRole('button', { name: 'Details for BTC/USDT' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'BTC/USDT details' })).toBeVisible();
    // The statistics and the market rules are the service's own: each statistic Edge serves for BTC/USDT (one it serves
    // none of reads "not served", and open interest, which a spot market has none of, "not served (spot market)"), and the
    // price step, amount step and minimum amount Edge publishes, with trading open while the market is active. Both are
    // live, so each round reads Edge and the dialog afresh and the two must agree: Edge's lifecycle is worked out on every
    // read, and main's run 45698039471 read it as not orderable once, seconds after the page's own read said orderable.
    const shown = async () => {
      const stats = await definitions(dialog.locator('dl[aria-label="Statistics"]'));
      const change = stats['Change 24h'];
      return {
        stats: { ...stats, 'Change 24h': change === 'not served' ? change : number(change) },
        rules: await definitions(dialog.locator('dl[aria-label="Market rules"]')),
      };
    };
    const served = async () => {
      const [ticker, market] = await Promise.all([publicTicker('BTC/USDT'), publicMarket('BTC/USDT')]);
      const or = (value) => value ?? 'not served';
      // Orderable when the service's market row says so and the lifecycle it carries is open, as the desk reads it.
      const orderable = market.orderable === true && (market.lifecycle ? market.lifecycle.state === 'OPEN' : true);
      return {
        stats: {
          Last: or(ticker.last),
          'Best bid': or(ticker.bid),
          'Best ask': or(ticker.ask),
          'Open 24h': or(ticker.open),
          'High 24h': or(ticker.high),
          'Low 24h': or(ticker.low),
          'Change 24h': ticker.percentage == null ? 'not served' : Number(ticker.percentage),
          'Base volume 24h': or(ticker.baseVolume),
          'Quote volume 24h': or(ticker.quoteVolume),
          'Open interest': 'not served (spot market)',
        },
        rules: {
          'Price step': market.precision.price ?? 'not served',
          'Amount step': market.precision.amount ?? 'not served',
          'Minimum amount': market.limits?.amount?.min ?? 'not served',
          Trading: orderable ? 'Orderable' : 'Not orderable',
        },
      };
    };
    // Every value is the same text, but the 24 h change, which the dialog shows as a percent to two places: it agrees
    // within a hundredth of a point of the percentage Edge serves.
    const agree = ({ shown: a, served: b }) => {
      const [x, y] = [a.stats['Change 24h'], b.stats['Change 24h']];
      const changeAgrees = typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= 0.01 : x === y;
      const rest = (side) => JSON.stringify({ ...side, stats: { ...side.stats, 'Change 24h': null } });
      return changeAgrees && rest(a) === rest(b);
    };
    // A read that fails (Edge answers non-200, BTC/USDT is unlisted, the dialog has no value) fails the step at once. A
    // round that reads both answers the two side by side, so a timeout shows the dialog against what Edge served.
    await expect
      .poll(
        async () => {
          const pair = { shown: await shown(), served: await served() };
          return agree(pair) ? 'agree' : JSON.stringify(pair);
        },
        { message: 'the dialog shows the statistics and market rules Edge serves', timeout: 30_000, intervals: [1_000] },
      )
      .toBe('agree');
    // The step ends on the open details dialog, the screen its words name, and its picture is taken there.
    await stepPicture();
  } finally {
    tool('local-test-market.mjs', 'release', 'BTC/USDT');
  }
});

test(`${J} #6 exports the list as a CSV file, and an import adds only the listed markets and reports the rest`, async ({ page }) => {
  // Each hold below returns once a maker cycle (8 s, up to about 16 s on a loaded runner) has passed its market by.
  test.setTimeout(180_000);
  await signIn(page, account());
  await openWorkbench(page);
  // The person exports the list once its quotes show: every row's last price is live.
  const listed = await listedSymbols(page);
  for (const symbol of listed) {
    await expect(row(page, symbol).locator('td[data-column="last"]')).toHaveAttribute('data-state', 'live');
  }
  // The file's prices are the page's last ticker read, and this step reads Edge after it. With the TEST maker walking and
  // crossing, the two drifted 0.59% apart on ETH/USDT in main's run 48739550381. So the maker holds every listed
  // market's quotes as they rest, with no crossing, for this step (as #5 does), and the file must then carry the very last
  // price Edge serves: an export taken before the page's first read after the hold may still carry an older one, so the
  // person exports again until it does.
  for (const symbol of listed) tool('local-test-market.mjs', 'hold', symbol);
  try {
    const exportList = async () => {
      const downloading = page.waitForEvent('download');
      await panel(page).getByRole('button', { name: 'Export CSV' }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(/^watchlist-.*\.csv$/);
      const lines = readFileSync(await download.path(), 'utf8')
        .trim()
        .split('\n');
      expect(lines[0]).toBe('symbol,section,last,change_pct_24h,high_24h,low_24h,volume_24h');
      return lines.slice(1).map((line) => line.split(','));
    };
    // One line per market on the list (the file keeps the list's stored order; the table may be sorted), each with the last
    // price Edge serves for it. A round that disagrees answers the file's lines beside Edge's, so a timeout shows both.
    await expect
      .poll(
        async () => {
          const body = await exportList();
          expect(body.map((cells) => cells[0]).sort()).toEqual([...listed].sort());
          const served = Object.fromEntries(await Promise.all(body.map(async ([symbol]) => [symbol, (await publicTicker(symbol)).last])));
          const agree = body.every(([symbol, , last]) => last !== '' && Number(last) === Number(served[symbol]));
          return agree ? 'agree' : JSON.stringify({ file: body.map(([symbol, , last]) => [symbol, last]), served });
        },
        { message: 'every last price in the CSV is the one Edge serves', timeout: 40_000, intervals: [2_000] },
      )
      .toBe('agree');
  } finally {
    for (const symbol of listed) tool('local-test-market.mjs', 'release', symbol);
  }
  // Import a file: one listed market already on the list, one listed, one unknown.
  await panel(page)
    .getByLabel('Import CSV file')
    .setInputFiles({
      name: 'import.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('symbol\nIFC/USDT\nDOGE/USDT\nETH/USDT\n'),
    });
  const summary = panel(page).getByRole('status').filter({ hasText: 'added' });
  await expect(summary).toHaveCount(1);
  await expect(summary).toContainText('1 added');
  await expect(summary).toContainText('1 refused: unknown symbol');
  await expect(summary).toContainText('1 already listed');
  await expect(row(page, 'IFC/USDT')).toBeVisible();
  await expect(row(page, 'DOGE/USDT')).toHaveCount(0);
  // The list reads whole at the panel's width beside the chart: no symbol or quote is cut to an ellipsis; a
  // column past the panel's edge is reached by scrolling the list sideways.
  const cut = await panel(page)
    .locator('tbody tr[data-symbol] > :is(th, td)')
    .evaluateAll((cells) =>
      cells
        .filter((cell) => cell.scrollWidth > cell.clientWidth)
        .map((cell) => `${cell.closest('tr').dataset.symbol} ${cell.dataset.column ?? 'market'}: ${cell.textContent}`),
    );
  expect(cut, 'cells cut to an ellipsis').toEqual([]);
});
