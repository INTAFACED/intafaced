// World: book, market, restart, stack
import { test, expect } from './journey.mjs';
import {
  EDGE,
  ORIGIN,
  api,
  bestPrices,
  fund,
  fromUnits,
  json,
  journeyState,
  otherTrader,
  signOutBrowser,
  times,
  tool,
  toUnits,
} from './stack.mjs';
import { free, fundedTrader, held, openOrders, signIn, signUp } from './desk.mjs';
import { bodyRows, tableIn } from './tables.mjs';
import { botPass } from './job-pass.mjs';

// J-copy-bots-otc-23, in the running app (docs/roadmap/journeys.json): work a large order slowly with TWAP, chase or
// iceberg on /execution. One test per step, titled "J-copy-bots-otc-23 #<n>", run in order. The trader starts signed
// in, verified and funded with TEST USDT; every child order goes to the real TEST book, and the parent's progress is
// read back from the service.
// #5 and #7 build their own book on the unquoted TEST market IFC/USDC, where the other trader moves the price.
// #6 stops the TEST market maker while its iceberg rests, and the hook below starts it again.
// #8 stops the stack's matching engine for a moment (local-test-stack.mjs stop matching), so a child cancel fails the
// way it would with the engine unreachable, and restarts it before the step ends.
const J = 'J-copy-bots-otc-23';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const UNBUILT = { timeout: 5_000 };
/** The TEST spot market the market maker never quotes (seed-spot-test-listing.mjs `UNQUOTED_TEST_SPOT`). */
const UNQUOTED = 'IFC/USDC';

test.describe.configure({ mode: 'default' });

function state(key) {
  const value = run.read()[key];
  if (!value) throw new Error(`${J}: an earlier step made no ${key}, so this step has nothing to act on`);
  return value;
}

const TABS = ['Algo orders', 'Iceberg', 'Scaled', 'Child orders and fills', 'Routing'];
const schedules = (page) => page.getByRole('grid', { name: 'Schedules' });
const detail = (page) => page.getByRole('region', { name: 'Schedule detail' });
const form = (page) => page.getByRole('region', { name: 'New schedule' });

/** Opens a list and chooses the option whose name starts with `option` (a kind's name carries its one-line meaning). */
async function pick(page, label, option) {
  await page.getByRole('combobox', { name: label, exact: true }).click(UNBUILT);
  const leading = new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?:,|$)`);
  await page.getByRole('option', { name: leading }).click(UNBUILT);
}

/** Fills the schedule form: `market` (BTC/USDT), `side`, `kind`, `total` base over `seconds`, a slice every `every` seconds. */
async function fillSchedule(page, { market = 'BTC/USDT', side = 'Buy', kind = 'TWAP', total, seconds, every }) {
  const box = form(page);
  await pick(page, 'Market', market);
  await box.getByRole('button', { name: side, exact: true }).click(UNBUILT);
  await pick(page, 'Kind', kind);
  await box.getByLabel(`Total size (${market.split('/')[0]})`).fill(total);
  await pick(page, 'Duration', 'Custom');
  await box.getByLabel('Custom duration, in seconds').fill(String(seconds));
  await box.getByLabel('Slice interval, in seconds').fill(String(every));
}

/** Review, confirm, and return the new parent id the room reports. */
async function confirmSchedule(page) {
  const created = page.waitForResponse((res) => res.url().includes('algo.createTwap') && res.request().method() === 'POST');
  await page.getByRole('button', { name: 'Review schedule' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Create schedule' }).click();
  const answer = await created;
  expect(answer.status(), (await answer.text()).slice(0, 300)).toBe(200);
  const id = (await answer.json())?.result?.data?.id;
  expect(id).toBeTruthy();
  return id;
}

/** The parent as the service reports it now. */
async function parentOf(who, algoId) {
  const { status, body } = await (await api(who)).get(`/api/trade/trpc/algo.get?input=${encodeURIComponent(JSON.stringify({ algoId }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

test(`${J} #1 opens Execution: five tabs render, and a blocked tab names its dependency`, async ({ page }) => {
  // Signing up, verifying and funding takes most of a minute.
  test.setTimeout(240_000);
  const trader = await fundedTrader(page, 'jex', '2000');
  run.reset({ trader, tag: Date.now().toString(36) });
  await signIn(page, trader);
  await page.goto('/execution');
  await expect(page.getByRole('heading', { name: 'Execution', level: 1 })).toBeVisible();
  const tabs = page.getByRole('tablist', { name: 'Execution sections' });
  for (const name of TABS) await expect(tabs.getByRole('tab', { name, exact: true })).toBeVisible();

  // The stack runs the slice scheduler, so the algo form is open; Routing is blocked and says on what.
  await expect(page.getByText('Scheduling active')).toBeVisible();
  await tabs.getByRole('tab', { name: 'Routing', exact: true }).click();
  const caps = tableIn(page, 'Capabilities');
  await expect(caps.getByText('Blocked').first()).toBeVisible();
  await expect(caps.getByText(/venue submit port/).first()).toBeVisible();
});

/** The service's typed refusal code, from a tRPC error body. */
const codeOf = (body) => body?.error?.data?.cause?.code;

/** The account's schedules as the service lists them. */
async function algoRows(who) {
  const { status, body } = await (
    await api(who)
  ).get(`/api/trade/trpc/algo.list?input=${encodeURIComponent(JSON.stringify({ limit: 20 }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data.rows;
}

/** USDT and BTC on the ledger, free and held, so a refusal can show nothing moved or was held. */
async function funds(who) {
  const balances = await (await api(who)).balances();
  return Object.fromEntries(['USDT', 'BTC'].map((asset) => [asset, { free: free(balances, asset), held: held(balances, asset) }]));
}

/** Restarts trade with the slice scheduler off (or back on), as the stack's TEST switch sets it. */
function algoJobs(on) {
  const before = process.env.LOCAL_STACK_TRADE_ALGO_JOBS;
  if (on) delete process.env.LOCAL_STACK_TRADE_ALGO_JOBS;
  else process.env.LOCAL_STACK_TRADE_ALGO_JOBS = 'off';
  try {
    tool('local-test-stack.mjs', 'restart', 'trade');
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_TRADE_ALGO_JOBS;
    else process.env.LOCAL_STACK_TRADE_ALGO_JOBS = before;
  }
}

test(`${J} #2 creates a TWAP below the owner's tier: refused as tier insufficient, and no parent row is written`, async ({ page }) => {
  test.setTimeout(300_000);
  // Verified at basic, funded; the TEST bot verification level is full.
  const basic = await signUp(page, 'jeb');
  await page.goto('/verification');
  await page.getByLabel('Level to request').selectOption({ label: 'Basic' });
  await page.getByLabel('Country code').fill('DE');
  await page.getByRole('button', { name: 'Review request' }).click();
  await page.getByRole('button', { name: 'Submit this request' }).click();
  await expect(page.getByText('Your reviewed request')).toBeVisible();
  tool('local-test-gates.mjs', 'verify');
  fund(basic.email, 'USDT', '1000');
  await signOutBrowser(page.context());
  await signIn(page, basic);
  const basicBefore = await funds(basic);
  await page.goto('/execution');
  await fillSchedule(page, { total: '0.002', seconds: 120, every: 30 });
  const answer = page.waitForResponse((res) => res.url().includes('algo.createTwap'));
  await page.getByRole('button', { name: 'Review schedule' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Create schedule' }).click();
  const refused = await answer;
  const refusal = await refused.json();
  expect(refused.status(), JSON.stringify(refusal).slice(0, 300)).toBe(403);
  expect(codeOf(refusal)).toBe('trade.bots_verification_insufficient');
  await expect(page.getByText('trade.bots_verification_insufficient', { exact: true })).toBeVisible();

  // Nothing was written or held: the service lists no schedule for this account, and the ledger is as it was.
  expect(await algoRows(basic)).toHaveLength(0);
  expect(await funds(basic)).toEqual(basicBefore);

  // With the slice scheduler off, the same create is refused before a row is written: a schedule would sit and place
  // nothing. The trader from #1 is verified at the bot level, so only the scheduler stands in the way.
  const trader = state('trader');
  const rowsBefore = (await algoRows(trader)).map((row) => row.id);
  const traderBefore = await funds(trader);
  algoJobs(false);
  try {
    await signOutBrowser(page.context());
    await signIn(page, trader);
    await page.goto('/execution');
    await expect(page.getByText('Scheduling paused: new schedules will not run')).toBeVisible();
    await fillSchedule(page, { total: '0.002', seconds: 120, every: 30 });
    await expect(form(page).locator('[data-code="trade.algo_jobs_disabled"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Review schedule' })).toBeDisabled();

    // The service refuses the create itself, not only the form.
    const { status, body } = await (
      await api(trader)
    ).post('/api/trade/trpc/algo.createTwap', {
      symbol: 'BTC/USDT',
      side: 'buy',
      totalQty: '0.002',
      durationMs: 120_000,
      sliceIntervalMs: 30_000,
      clientAlgoId: `j23-jobs-off-${state('tag')}`,
    });
    expect(status, JSON.stringify(body).slice(0, 300)).toBe(400);
    expect(codeOf(body)).toBe('trade.algo_jobs_disabled');
    expect((await algoRows(trader)).map((row) => row.id)).toEqual(rowsBefore);
    expect(await funds(trader)).toEqual(traderBefore);
  } finally {
    algoJobs(true);
  }
});

test(`${J} #3 creates a TWAP with random size on, a fixed seed and a trigger price: slice sizes sum to the total to the decimal, a restart gives the same sizes, and the parent waits for the trigger`, async ({
  page,
}) => {
  // It runs one whole scheduler pass while the schedule waits, then restarts the trade service.
  test.setTimeout(180_000);
  const trader = state('trader');
  await signIn(page, trader);
  await page.goto('/execution');
  await fillSchedule(page, { total: '0.003', seconds: 300, every: 30 });
  const box = form(page);
  await box.getByRole('checkbox', { name: 'Random slice sizes' }).check({ timeout: 5_000 });
  await box.getByLabel('Seed').fill('2310');
  // A buy trigger far above the book: the schedule waits for the price to reach it.
  const { ask } = await bestPrices();
  const trigger = String((toUnits(ask) * 2n) / toUnits('1'));
  await box.getByLabel('Start when the price reaches').fill(trigger);

  await page.getByRole('button', { name: 'Review schedule' }).click();
  // The dialog reads the sizes from the service after it opens ("Reading the slice sizes…"), so wait for the list.
  const slices = page.getByRole('alertdialog').getByRole('list', { name: 'Slice sizes' }).getByRole('listitem');
  await expect(slices).toHaveCount(10);
  const sizes = await slices.allInnerTexts();
  expect(sizes.length).toBe(10);
  const sum = sizes.reduce((acc, s) => acc + toUnits(s.replace(/[^\d.]/g, '')), 0n);
  expect(sum).toBe(toUnits('0.003'));
  const created = page.waitForResponse((res) => res.url().includes('algo.createTwap'));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Create schedule' }).click();
  const id = (await (await created).json())?.result?.data?.id;
  expect(id).toBeTruthy();

  // The service keeps the planned sizes on the parent, so a restart re-plans nothing: they are the preview's.
  const parent = await parentOf(trader, id);
  expect(parent.plannedSliceQtys.map((q) => toUnits(q))).toEqual(sizes.map((s) => toUnits(s.replace(/[^\d.]/g, ''))));
  expect(parent.triggerPrice).toBe(trigger);
  await expect(detail(page).getByText('Waiting for the trigger price')).toBeVisible();
  expect(parent.children).toHaveLength(0);
  // Random: the sizes are not all the same.
  expect(new Set(sizes).size).toBeGreaterThan(1);

  // The same seed gives the same sizes; another seed gives other sizes.
  const preview = async (randomSeed) => {
    const input = { symbol: 'BTC/USDT', totalQty: '0.003', durationMs: 300_000, sliceIntervalMs: 30_000, randomSeed };
    const { status, body } = await (
      await api(trader)
    ).get(`/api/trade/trpc/algo.previewTwapSizes?input=${encodeURIComponent(JSON.stringify(input))}`);
    expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
    return body.result.data.sliceQtys.map((q) => toUnits(q));
  };
  expect(await preview(2310)).toEqual(parent.plannedSliceQtys.map((q) => toUnits(q)));
  expect(await preview(2311)).not.toEqual(parent.plannedSliceQtys.map((q) => toUnits(q)));

  // It waits: one whole scheduler pass ticks it and answers the trigger, ahead of whether its slice is due (an untriggered
  // schedule's first slice is due at once), and it is still active, awaiting the trigger, with no slice placed or missed.
  const pass = await botPass();
  expect(
    pass.algos.find((a) => a.id === id)?.result,
    `the scheduler pass before the trigger: ${JSON.stringify(pass.algos).slice(0, 400)}`,
  ).toEqual({ kind: 'idle', reason: 'awaiting_trigger' });
  const later = await parentOf(trader, id);
  expect(later.status).toBe('active');
  expect(later.awaitingTrigger).toBe(true);
  expect(later.triggeredAt).toBeNull();
  expect(later.children).toHaveLength(0);
  expect(later.misses).toHaveLength(0);
  await expect(detail(page).getByText('Waiting for the trigger price')).toBeVisible();

  // A restart of the trade service gives the same sizes, and the schedule still waits.
  tool('local-test-stack.mjs', 'restart', 'trade');
  const restarted = await parentOf(trader, id);
  expect(restarted.plannedSliceQtys.map((q) => toUnits(q))).toEqual(sizes.map((s) => toUnits(s.replace(/[^\d.]/g, ''))));
  expect(await preview(2310)).toEqual(sizes.map((s) => toUnits(s.replace(/[^\d.]/g, ''))));
  expect(restarted.status).toBe('active');
  expect(restarted.awaitingTrigger).toBe(true);
  expect(restarted.children).toHaveLength(0);
  // The room shows it too: its next 10 s read after the restart replaces the read the restart broke.
  await expect(schedules(page).getByText('Could not read', { exact: true })).toHaveCount(0, { timeout: 30_000 });
  // The value cell also holds the trigger price as its hint, so the words are matched as a part.
  await expect(detail(page).getByText(/Waiting for the trigger price/)).toBeVisible({ timeout: 30_000 });
  run.write({ triggered: id });
});

/** Every slice the service recorded (placed children and misses), as times in ms, oldest first. */
const sliceTimes = (parent) => [...parent.children, ...parent.misses].map((slice) => Date.parse(slice.time)).sort((a, b) => a - b);

test(`${J} #4 reviews, confirms and watches a TWAP run: partial fills; pause stops new children, resume re-spaces overdue slices`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const trader = state('trader');
  await signIn(page, trader);
  await page.goto('/execution');
  await fillSchedule(page, { total: '0.002', seconds: 120, every: 15 });
  const id = await confirmSchedule(page);
  run.write({ running: id });

  // A child goes to the book and fills: the parent is active with part, not all, of its total filled.
  await expect.poll(async () => toUnits((await parentOf(trader, id)).filledQty ?? '0'), { timeout: 60_000 }).toBeGreaterThan(0n);
  const partial = await parentOf(trader, id);
  expect(partial.status).toBe('active');
  expect(partial.totalQty).toBe('0.002');
  expect(toUnits(partial.filledQty)).toBeGreaterThan(0n);
  expect(toUnits(partial.filledQty)).toBeLessThan(toUnits(partial.totalQty));
  const list = schedules(page);
  // The list holds every schedule the service keeps for the account; this one's row says Active.
  await expect(list.getByRole('row', { name: new RegExp(id) }).getByText('Active', { exact: true })).toBeVisible();

  await list.getByRole('button', { name: `Pause ${id}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Pause schedule' }).click();
  await expect(list.getByRole('button', { name: `Resume ${id}` })).toBeVisible({ timeout: 10_000 });
  const paused = await parentOf(trader, id);
  expect(paused.status).toBe('paused');
  // The paused slice falls due: resume re-spaces only overdue slices (its end moves later only when the resume comes
  // after the slice's due time), so the pause outlasts that due time, by its own value rather than a fixed span.
  const dueIn = Date.parse(paused.nextDueAt) - Date.now() + 1_000;
  // An expiry with no door yet: the TWAP engine keeps its parents in memory, so the TEST age door cannot move a paused
  // slice's due time. The wait ends at that due time, at most one interval, not a fixed span.
  if (dueIn > 0) await page.waitForTimeout(dueIn);
  // With that slice due, two whole scheduler passes skip it (the scheduler ticks every active parent, so a parent left
  // active would be in each pass's answer and take its due slice), and it takes no new child and no missed slice.
  for (const n of [1, 2]) {
    const pass = await botPass();
    expect(
      pass.algos.map((a) => a.id),
      `scheduler pass ${n} after the pause: ${JSON.stringify(pass.algos).slice(0, 400)}`,
    ).not.toContain(id);
  }
  const stillPaused = await parentOf(trader, id);
  expect(stillPaused.status).toBe('paused');
  expect(stillPaused.children).toEqual(paused.children);
  expect(stillPaused.misses).toEqual(paused.misses);

  const resumed = page.waitForResponse((res) => res.url().includes('algo.resume') && res.request().method() === 'POST');
  await list.getByRole('button', { name: `Resume ${id}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Resume schedule' }).click();
  const answer = await resumed;
  expect(answer.status(), (await answer.text()).slice(0, 300)).toBe(200);
  const back = (await answer.json()).result.data;
  await expect(list.getByRole('button', { name: `Pause ${id}` })).toBeVisible({ timeout: 10_000 });

  // The service re-spaced from the resume instant: the remaining slices run one interval apart from now, so the end
  // moved later than it stood before the pause, and the reason is the pause.
  const resumedAt = Date.parse(back.nextDueAt);
  const remaining = back.slicesPlanned - back.nextSliceIndex;
  expect(back.status).toBe('active');
  expect(back.scheduleStretchReason).toBe('user_pause');
  expect(back.nextSliceIndex).toBe(paused.nextSliceIndex);
  expect(Date.parse(back.projectedEndsAt)).toBe(resumedAt + remaining * back.sliceIntervalMs);
  expect(Date.parse(back.projectedEndsAt)).toBeGreaterThan(Date.parse(paused.projectedEndsAt));
  await expect(detail(page).getByText(/The schedule was paused, so its end moved later/)).toBeVisible({ timeout: 15_000 });

  // No burst: the overdue slices are not caught up at once. Every slice the parent has recorded, before and after the
  // pause, unfiltered, is at least one interval after the one before it, and the count after resume is no more than
  // one interval's worth of time allows.
  const atPause = sliceTimes(stillPaused);
  await expect
    .poll(async () => sliceTimes(await parentOf(trader, id)).length, { timeout: 60_000 })
    .toBeGreaterThanOrEqual(atPause.length + 2);
  const final = await parentOf(trader, id);
  const readAt = Date.now();
  const all = sliceTimes(final);
  expect(all.slice(0, atPause.length)).toEqual(atPause);
  const sinceResume = all.slice(atPause.length);
  // Still running (or run out), not halted after the resume.
  expect(['active', 'completed']).toContain(final.status);
  expect(sinceResume.length).toBeLessThanOrEqual(Math.floor((readAt - resumedAt) / back.sliceIntervalMs) + 1);
  expect(sinceResume[0]).toBeGreaterThanOrEqual(resumedAt);
  for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(back.sliceIntervalMs);
});

/** The chase's form: Chase on IFC/USDC, `side`, `total` over `seconds`, and the maximum distance as typed (blank allowed). */
async function fillChase(page, { side = 'Buy', total, seconds, distance }) {
  const box = form(page);
  await pick(page, 'Market', UNQUOTED);
  await box.getByRole('button', { name: side, exact: true }).click(UNBUILT);
  await pick(page, 'Kind', 'Chase');
  await box.getByLabel('Total size (IFC)').fill(total);
  await pick(page, 'Duration', 'Custom');
  await box.getByLabel('Custom duration, in seconds').fill(String(seconds));
  await box.getByLabel('Maximum chase distance, %').fill(distance);
}

/** The value cell of one line of the schedule detail, found by its label. */
const detailValue = (page, label) =>
  detail(page)
    .locator('[data-slot="key-value-row"]')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd');

/** A child order as the trader's own order read reports it. */
/** The order ids of a schedule's cancel execution reports from the service, oldest first, one entry per report. */
async function cancelReports(who, algoId) {
  const { status, body } = await (
    await api(who)
  ).get(`/api/trade/trpc/algo.reports?input=${encodeURIComponent(JSON.stringify({ algoId, limit: 100 }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  expect(body.result.data.nextCursor).toBeNull();
  return body.result.data.rows.filter((r) => r.kind === 'cancel').map((r) => r.orderId);
}

/** Waits `ms` while the scheduler ticks (about once a second), so a chase that would act has had many chances to. */
const ticks = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test(`${J} #5 places a chase limit order with a maximum distance: it re-prices once per book move without passing the distance; beyond it the chase stops with that reason and cancels once; a blank distance refuses`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const trader = state('trader');
  const tag = state('tag');
  const maker = otherTrader();
  const other = await api(maker);
  expect(fund(maker.email, 'USDC', '1000').tx).toBeTruthy();
  expect(fund(maker.email, 'IFC', '1000').tx).toBeTruthy();
  expect(fund(trader.email, 'USDC', '100').tx).toBeTruthy();
  await clearIfc(maker);
  await clearIfc(trader);
  // A run stopped before its clean-up can leave an earlier trader's orders resting, which no account here can cancel: the
  // other trader trades them out, then cancels what of its own orders is left, so both sides start empty.
  for (const [levels, side] of [
    [(await ifcBook()).asks, 'buy'],
    [(await ifcBook()).bids, 'sell'],
  ]) {
    if (levels.length === 0) continue;
    const size = levels.reduce((sum, [, qty]) => sum + toUnits(qty), 0n);
    const sweep = await other.post('/api/v1/orders', {
      symbol: UNQUOTED,
      type: 'limit',
      side,
      amount: fromUnits(size),
      price: levels.at(-1)[0],
      clientOrderId: `${J}-5-sweep-${side}-${tag}`,
    });
    // Set-up, not a clause: a refused sweep stops the step here rather than asserting under a condition.
    if (sweep.status >= 300) throw new Error(`sweeping a stale IFC/USDC ${side} was refused: ${JSON.stringify(sweep.body).slice(0, 300)}`);
    await clearIfc(maker);
  }
  const empty = await ifcBook();
  expect([empty.bids, empty.asks]).toEqual([[], []]);

  // The other trader rests the best bid the chase will join, and a far ask so the market has a two-sided mark (a schedule
  // is refused without one). The ask at 2.00 stays above every price the chase may reach.
  const rest = async (price, amount, n, side = 'buy') => {
    const res = await other.post('/api/v1/orders', {
      symbol: UNQUOTED,
      type: 'limit',
      side,
      amount,
      price,
      clientOrderId: `${J}-5-${side}${n}-${tag}`,
    });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(300);
  };
  await rest('0.99', '10', 0);
  await rest('2.00', '1', 0, 'sell');

  // A blank distance refuses: in the room the field names the refusal and Review stays off; the service refuses the same
  // request with its typed code. No schedule is written and nothing is held.
  const rowsBefore = (await algoRows(trader)).map((row) => row.id);
  // The list read is the trader's whole set (fewer rows than the page holds), so a row written by the refusal would show.
  expect(rowsBefore.length).toBeLessThan(20);
  const before = await (await api(trader)).balances();
  await signIn(page, trader);
  await page.goto('/execution');
  const creates = [];
  const countCreate = (req) => {
    if (req.url().includes('algo.createTwap')) creates.push(req.url());
  };
  page.on('request', countCreate);
  await fillChase(page, { total: '5', seconds: 600, distance: '' });
  await expect(form(page).getByText('Enter a maximum chase distance, from 0.01 to 100 percent.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review schedule' })).toBeDisabled();
  // The room sends nothing while the distance is blank.
  expect(creates).toEqual([]);
  page.off('request', countCreate);
  const blank = await (
    await api(trader)
  ).post('/api/trade/trpc/algo.createTwap', {
    symbol: UNQUOTED,
    side: 'buy',
    totalQty: '5',
    durationMs: 600_000,
    sliceIntervalMs: 600_000,
    kind: 'chase',
    clientAlgoId: `j23-chase-blank-${tag}`,
  });
  expect(blank.status).toBe(400);
  expect(codeOf(blank.body)).toBe('trade.algo_chase_distance_required');
  expect((await algoRows(trader)).map((row) => row.id)).toEqual(rowsBefore);
  const after = await (await api(trader)).balances();
  expect(free(after, 'USDC')).toBe(free(before, 'USDC'));
  expect(held(after, 'USDC')).toBe(held(before, 'USDC'));

  // A chase buy with a 2% distance joins the best bid, 0.99; it may follow the bid up to 0.99 × 1.02 = 1.0098.
  await form(page).getByLabel('Maximum chase distance, %').fill('2');
  const id = await confirmSchedule(page);
  try {
    const created = await parentOf(trader, id);
    expect(created.kind).toBe('chase');
    expect(created.chaseMaxDistanceBps).toBe(200);
    expect(toUnits(created.chaseStartPrice)).toBe(toUnits('0.99'));
    await expect.poll(async () => (await parentOf(trader, id)).children.length, { timeout: 30_000 }).toBe(1);
    const joined = (await parentOf(trader, id)).children[0];
    expect(toUnits(joined.price)).toBe(toUnits('0.99'));
    const joinedOrder = await orderOf(trader, joined.orderId);
    expect([joinedOrder.type, joinedOrder.status, toUnits(joinedOrder.price)]).toEqual(['limit', 'open', toUnits('0.99')]);

    // No book move, no re-price: many ticks later it is still the one order.
    await ticks(8_000);
    expect((await parentOf(trader, id)).children).toHaveLength(1);

    // Each book move inside the distance is one re-price: the chase cancels its order once and rests the rest as a limit
    // order at the new best, then stays there while the book holds still. The last move lands exactly on the distance.
    const moves = ['1.00', '1.005', '1.0098'];
    for (const [n, price] of moves.entries()) {
      await rest(price, '1', n + 1);
      await expect.poll(async () => (await parentOf(trader, id)).children.length, { timeout: 30_000 }).toBe(n + 2);
      await ticks(6_000);
      const moved = await parentOf(trader, id);
      expect(moved.children).toHaveLength(n + 2);
      expect(moved.chaseReprices).toBe(n + 1);
      expect(moved.status).toBe('active');
      expect(moved.children.map((c) => toUnits(c.price))).toEqual(['0.99', ...moves.slice(0, n + 1)].map(toUnits));
      const newest = await orderOf(trader, moved.children.at(-1).orderId);
      expect([newest.type, newest.status, toUnits(newest.price)]).toEqual(['limit', 'open', toUnits(price)]);
      for (const c of moved.children.slice(0, -1)) expect((await orderOf(trader, c.orderId)).status).toBe('canceled');
      expect((await openOrders(trader, UNQUOTED)).map((o) => o.id)).toEqual([moved.children.at(-1).orderId]);
      // Cancelled once: the service's execution reports hold one cancel for each replaced child and none for the new one.
      expect(await cancelReports(trader, id)).toEqual(moved.children.slice(0, -1).map((c) => c.orderId));
    }
    // Never past the distance: 0.99 × 1.02 = 1.0098 is the furthest any child rests.
    const atCap = await parentOf(trader, id);
    expect(atCap.children).toHaveLength(moves.length + 1);
    for (const c of atCap.children) expect(toUnits(c.price)).toBeLessThanOrEqual(toUnits('1.0098'));
    // The detail reads the same numbers back.
    await expect(detailValue(page, 'Start price')).toHaveText(/^0\.990*$/, { timeout: 15_000 });
    await expect(detailValue(page, 'Current price')).toHaveText(/^1\.00980*$/, { timeout: 15_000 });
    await expect(detailValue(page, 'Re-prices')).toHaveText('3');

    // A move past the distance by one tick: the bid goes to 1.0099. The chase stops with that reason, cancels its order
    // once, and places nothing more however long it is left.
    await rest('1.0099', '1', moves.length + 1);
    await expect.poll(async () => (await parentOf(trader, id)).status, { timeout: 30_000 }).toBe('halted');
    await ticks(8_000);
    const stopped = await parentOf(trader, id);
    expect(stopped.haltReason).toBe('chase_max_distance');
    expect(stopped.children.map((c) => c.orderId)).toEqual(atCap.children.map((c) => c.orderId));
    expect(stopped.chaseReprices).toBe(3);
    for (const c of stopped.children) expect((await orderOf(trader, c.orderId)).status).toBe('canceled');
    // The stop cancelled its resting order once: every child has exactly one cancel report, in the order they were placed.
    expect(await cancelReports(trader, id)).toEqual(stopped.children.map((c) => c.orderId));
    expect(await openOrders(trader, UNQUOTED)).toEqual([]);
    await expect(detailValue(page, 'Halt reason')).toContainText('Maximum chase distance reached', { timeout: 15_000 });
  } finally {
    await (await api(trader)).post('/api/trade/trpc/algo.cancel', { algoId: id });
    await clearIfc(maker);
    await clearIfc(trader);
  }
});

/** The order as the service reports it now. */
async function orderOf(who, id) {
  const { status, body } = await (await api(who)).get(`/api/v1/orders/${id}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body;
}

/**
 * A book as the public depth route reports it, `[price, size]` levels a side, either side possibly empty. With the TEST
 * market maker stopped (#6) BTC/USDT may hold no ask, and `bestPrices` waits for both sides.
 */
async function depth(symbol, limit) {
  const { status, body } = await fetch(`${EDGE}/api/v1/orderbook/${encodeURIComponent(symbol)}?limit=${limit}`, {
    headers: { origin: ORIGIN },
  }).then(json);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body;
}
const btcBook = () => depth('BTC/USDT', 200);

/** Size resting at exactly `price` on the BTC/USDT bid side, in units (0 when no level is there). */
async function bidAt(price) {
  const level = (await btcBook()).bids.find(([p]) => toUnits(p) === toUnits(price));
  return level ? toUnits(level[1]) : 0n;
}

/**
 * The TEST market maker's status line. `status` exits non-zero when the maker is down, which is an answer here; any other
 * failure of the read (a timeout, a refusal) is thrown, never read as "down".
 */
function makerStatus() {
  try {
    return tool('local-test-market.mjs', 'status');
  } catch (err) {
    const out = String(err.stdout ?? '');
    if (/^test market: /.test(out)) return out;
    throw err;
  }
}
const makerUp = () => /^test market: (ok|STALE)/.test(makerStatus());

/** Set while #6 has stopped a running TEST market maker, so the hook below starts it again even after a timeout. */
let marketStopped = false;

/**
 * #6 rests a buy inside the spread and, a while later, sells into exactly its display. The TEST
 * maker requotes on a random walk every few seconds, so by then its bids can stand above that buy (run 1128: 0.04614 BTC
 * ahead), and a sell would meet them first. #6 stops the maker for its window, as J-copy-bots-otc-14 #7 does: the book
 * then holds the iceberg and nothing moves in front of it.
 */
async function stopMarketMaker() {
  if (!makerUp()) return;
  marketStopped = true;
  tool('local-test-market.mjs', 'stop');
  // `stop` returns after 20 s even when the maker is still cancelling; nothing is read until it has gone.
  const until = Date.now() + 60_000;
  while (makerUp()) {
    if (Date.now() >= until) throw new Error('the TEST market maker is still running 60 s after its stop');
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  // A stop that timed out kept the maker's record, and a stack start would start a remembered maker again; with the maker
  // gone, this stop forgets it.
  tool('local-test-market.mjs', 'stop');
}

/** The levels of `book` that would meet or stand in front of a buy resting at `price`: asks at or below it, bids above it. */
function inFrontOf(book, price) {
  return {
    asks: book.asks.filter(([p]) => toUnits(p) <= toUnits(price)),
    bids: book.bids.filter(([p]) => toUnits(p) > toUnits(price)),
  };
}

test.afterEach(async () => {
  if (!marketStopped) return;
  // Its own time: a start funds the maker and may take up to the tool's 120 s, after a test that may have used all of its.
  test.info().setTimeout(test.info().timeout + 240_000);
  tool('local-test-market.mjs');
  marketStopped = false;
  // What runs next reads a quoted BTC/USDT book: wait for the maker's first ladder.
  await bestPrices('BTC/USDT', 50, 90_000);
});

test(`${J} #6 places an iceberg with the display quantity equal to the total: refused; a valid iceberg rests with the displayed quantity and refills; a second iceberg on the symbol is refused; the live door shows the venue-submit notice`, async ({
  page,
}) => {
  // 240 s, not 120 s: stopping the TEST market maker can take up to 80 s.
  test.setTimeout(240_000);
  const trader = state('trader');
  const me = await api(trader);
  const tag = `${state('tag')}-6-${Date.now().toString(36)}`;
  const { bid, ask } = await bestPrices();
  const one = toUnits('1');
  const whole = (units) => (units / one) * one;
  // A price a quarter of the way into the maker's spread, far from its ask. It is only compared, never sent, so it isn't
  // rounded: a spread under about 1 USDT has no whole USDT inside it, and rounding down lands below the bid (issue 7912).
  const quoted = toUnits(bid) + (toUnits(ask) - toUnits(bid)) / 4n;
  expect(quoted).toBeGreaterThan(toUnits(bid));
  expect(quoted).toBeLessThan(toUnits(ask));
  // From here to the refill nothing but this step trades on BTC/USDT: the maker's quotes come down (stopMarketMaker).
  await stopMarketMaker();
  // The maker's exit cancels its quotes; a cancel that failed would leave them at or in front of that price.
  const book = await btcBook();
  expect(inFrontOf(book, fromUnits(quoted)), 'the stopped TEST maker left orders at or in front of its old spread').toEqual({
    asks: [],
    bids: [],
  });
  // With the maker gone, the price band is a collar around what still rests on BTC/USDT: the middle of its best bid and
  // ask, or the one side that has an order (priceBandFor in svc-trade). A buy an earlier journey left well below the bid
  // (J-cex-spot-02 rests buys at 87 to 90% of it) then sets that reference, and a buy at the maker's old price is refused
  // as above the band (Real-app journeys run 1144, issue 7122). So the iceberg rests at the middle of the book that is
  // left, the maker's old bid standing in for an empty bid side, or one whole USDT above the best bid when no ask is left.
  // That is the best bid, so a sell reaches it. The buy is inside the band: at the band's reference when both sides rest,
  // below the ask that is the reference when no bid does, and one whole USDT above the lone bid that is the reference
  // when no ask does. The refill sell's band is then centred between the iceberg and the best ask.
  const floor = book.bids[0] ? toUnits(book.bids[0][0]) : toUnits(bid);
  const ceiling = book.asks[0] ? toUnits(book.asks[0][0]) : null;
  const price = fromUnits(ceiling == null ? whole(floor) + one : whole((floor + ceiling) / 2n));
  expect(toUnits(price)).toBeGreaterThan(floor);
  if (ceiling != null) expect(toUnits(price)).toBeLessThan(ceiling);
  const iceberg = (clientOrderId, displayQty) =>
    me.post('/api/v1/orders', {
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'buy',
      amount: '0.003',
      price,
      timeInForce: 'GTC',
      clientOrderId,
      displayQty,
    });

  // Display equal to the total: the service refuses it by code, and nothing rests or is held.
  const before = { open: await openOrders(trader), funds: await funds(trader) };
  const equal = await iceberg(`${tag}-equal`, '0.003');
  expect(equal.status, JSON.stringify(equal.body).slice(0, 300)).toBe(400);
  expect(equal.body.intafacedCode).toBe('trade.iceberg_display_invalid');
  expect((await openOrders(trader)).map((o) => o.id)).toEqual(before.open.map((o) => o.id));
  expect(await funds(trader)).toEqual(before.funds);

  // The room refuses the same numbers before sending anything.
  await signIn(page, trader);
  await page.goto('/execution');
  await page.getByRole('tablist', { name: 'Execution sections' }).getByRole('tab', { name: 'Iceberg', exact: true }).click();
  const box = page.getByRole('region', { name: 'New iceberg' });
  await box.getByRole('combobox', { name: 'Market', exact: true }).click();
  await page.getByRole('option', { name: /^BTC\/USDT(?:,|$)/ }).click();
  await box.getByLabel('Total size (BTC)').fill('0.003');
  await box.getByLabel('Display size (BTC)').fill('0.003');
  await box.getByLabel('Limit price').fill(price);
  await expect(box.getByText('The display size must be smaller than the total.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Review iceberg' })).toBeDisabled();

  // A valid iceberg, placed from the room: the book shows only the display, the hold is the whole order.
  await box.getByLabel('Display size (BTC)').fill('0.001');
  const placed = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/v1/orders' && res.request().method() === 'POST');
  await box.getByRole('button', { name: 'Review iceberg' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Place iceberg' }).click();
  const answer = await placed;
  expect(answer.status(), (await answer.text()).slice(0, 300)).toBe(201);
  const order = await answer.json();
  expect(order.displayQty).toBe('0.001');
  await expect(box.getByText('Iceberg placed. It rests on the house order book.')).toBeVisible();
  const other = await api(otherTrader());
  try {
    expect(await bidAt(price)).toBe(toUnits('0.001'));
    const rested = await funds(trader);
    expect(rested.USDT.held - before.funds.USDT.held).toBe(times(price, '0.003'));

    // A second iceberg on the symbol is refused by code; nothing more rests or is held.
    await box.getByRole('button', { name: 'Review iceberg' }).click();
    const second = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/v1/orders' && res.request().method() === 'POST');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Place iceberg' }).click();
    expect((await second).status()).toBe(409);
    await expect(box.getByText('trade.iceberg_symbol_cap', { exact: true })).toBeVisible();
    expect((await openOrders(trader)).map((o) => o.id).sort()).toEqual([...before.open.map((o) => o.id), order.id].sort());
    expect(await funds(trader)).toEqual(rested);

    // Refill: another trader sells exactly the display into it. One display fills, and the same size shows again.
    const book = await btcBook();
    const ahead = book.bids.filter(([p]) => toUnits(p) > toUnits(price)).reduce((sum, [, size]) => sum + toUnits(size), 0n);
    expect(ahead).toBe(0n);
    const sell = await other.post('/api/v1/orders', {
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'sell',
      amount: '0.001',
      price,
      timeInForce: 'IOC',
      clientOrderId: `${tag}-sell`,
    });
    expect(sell.status, JSON.stringify(sell.body).slice(0, 300)).toBeLessThan(300);
    await expect.poll(async () => (await orderOf(trader, order.id)).filled, { timeout: 15_000 }).toBe('0.001');
    const after = await orderOf(trader, order.id);
    expect(after.status).toBe('open');
    expect(after.remaining).toBe('0.002');
    await expect.poll(() => bidAt(price), { timeout: 15_000 }).toBe(toUnits('0.001'));

    // The live venue door stays off while its port is unset, and says so.
    await expect(box.getByRole('button', { name: 'Send to a live venue' })).toBeDisabled();
    await expect(box.getByText('Sending an iceberg to a live venue needs an authorised venue submit port.')).toBeVisible();
  } finally {
    await me.delete(`/api/v1/orders/${order.id}`);
  }
});

/** IFC/USDC's book as the public depth route reports it: `[price, size]` levels a side. */
const ifcBook = () => depth(UNQUOTED, 50);

/** Cancels every open order `who` has on IFC/USDC, so the book holds only what this step rests. */
async function clearIfc(who) {
  const client = await api(who);
  for (const order of await openOrders(who, UNQUOTED)) {
    const { status } = await client.delete(`/api/v1/orders/${order.id}?symbol=${encodeURIComponent(UNQUOTED)}`);
    expect(status).toBeLessThan(300);
  }
}

test(`${J} #7 chooses POV with opposite-side liquidity on an empty opposite book: refused as volume immature; participation is applied to the book size`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const trader = state('trader');
  const tag = state('tag');
  const maker = otherTrader();
  const other = await api(maker);
  expect(fund(maker.email, 'USDC', '1000').tx).toBeTruthy();
  expect(fund(maker.email, 'IFC', '1000').tx).toBeTruthy();
  expect(fund(trader.email, 'USDC', '100').tx).toBeTruthy();
  expect(fund(trader.email, 'IFC', '100').tx).toBeTruthy();
  await clearIfc(maker);
  await clearIfc(trader);
  // A run stopped before its clean-up can leave an earlier trader's sell resting, which no account here can cancel: the
  // other trader buys it out, then cancels what of that buy is left, so the ask side starts empty.
  const leftover = (await ifcBook()).asks;
  if (leftover.length > 0) {
    const size = leftover.reduce((sum, [, qty]) => sum + toUnits(qty), 0n);
    const sweep = await other.post('/api/v1/orders', {
      symbol: UNQUOTED,
      type: 'limit',
      side: 'buy',
      amount: fromUnits(size),
      price: leftover.at(-1)[0],
      clientOrderId: `${J}-7-sweep-${tag}`,
    });
    // Set-up, not a clause: a refused sweep stops the step here rather than asserting under a condition.
    if (sweep.status >= 300) throw new Error(`sweeping a stale IFC/USDC ask was refused: ${JSON.stringify(sweep.body).slice(0, 300)}`);
    await clearIfc(maker);
  }

  // The other trader rests one bid on IFC/USDC, which the market maker never quotes: the book has bids and no asks.
  const bid = await other.post('/api/v1/orders', {
    symbol: UNQUOTED,
    type: 'limit',
    side: 'buy',
    amount: '40',
    price: '0.99',
    clientOrderId: `${J}-7-bid-${tag}`,
  });
  expect(bid.status, JSON.stringify(bid.body).slice(0, 300)).toBeLessThan(300);
  const oneSided = await ifcBook();
  expect(oneSided.asks).toEqual([]);
  expect(oneSided.bids.map(([price, size]) => [toUnits(price), toUnits(size)])).toEqual([[toUnits('0.99'), toUnits('40')]]);

  // A POV buy on opposite-side liquidity: the side it would take from (asks) is empty, so the service refuses it as
  // volume immature, and nothing is written or held.
  const rowsBefore = (await algoRows(trader)).map((row) => row.id);
  const before = await (await api(trader)).balances();
  await signIn(page, trader);
  await page.goto('/execution');
  await fillSchedule(page, { market: UNQUOTED, kind: 'POV', total: '10', seconds: 120, every: 15 });
  await pick(page, 'Participation basis', 'Opposite-side liquidity');
  await form(page).getByLabel('Participation, in basis points').fill('1000');
  const answer = page.waitForResponse((res) => res.url().includes('algo.createTwap'));
  await page.getByRole('button', { name: 'Review schedule' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Create schedule' }).click();
  const refused = await answer;
  expect(refused.status()).toBe(400);
  expect(codeOf(await refused.json())).toBe('trade.algo_volume_immature');
  await expect(page.getByText('trade.algo_volume_immature', { exact: true })).toBeVisible();
  expect((await algoRows(trader)).map((row) => row.id)).toEqual(rowsBefore);
  const after = await (await api(trader)).balances();
  for (const asset of ['USDC', 'IFC']) {
    expect(free(after, asset)).toBe(free(before, asset));
    expect(held(after, asset)).toBe(held(before, asset));
  }

  // With an ask resting too, a POV sell on opposite-side liquidity takes from the bids: its first child is the
  // participation rate applied to the size resting on the bid side, floored to the lot (0.01), as the service records.
  const ask = await other.post('/api/v1/orders', {
    symbol: UNQUOTED,
    type: 'limit',
    side: 'sell',
    amount: '50',
    price: '1.01',
    clientOrderId: `${J}-7-ask-${tag}`,
  });
  expect(ask.status, JSON.stringify(ask.body).slice(0, 300)).toBeLessThan(300);
  const twoSided = await ifcBook();
  const bidSize = twoSided.bids.reduce((sum, [, size]) => sum + toUnits(size), 0n);
  expect(bidSize).toBe(toUnits('40'));

  await page.goto('/execution');
  await fillSchedule(page, { market: UNQUOTED, side: 'Sell', kind: 'POV', total: '10', seconds: 120, every: 15 });
  await pick(page, 'Participation basis', 'Opposite-side liquidity');
  await form(page).getByLabel('Participation, in basis points').fill('1000');
  await form(page).getByLabel('Limit price (optional)').fill('0.99');
  const id = await confirmSchedule(page);
  try {
    const created = await parentOf(trader, id);
    expect(created.kind).toBe('pov');
    expect(created.povBasis).toBe('opposite_liquidity');
    expect(created.participationBps).toBe(1000);

    await expect.poll(async () => (await parentOf(trader, id)).children.length, { timeout: 60_000 }).toBeGreaterThan(0);
    const first = (await parentOf(trader, id)).children[0];
    // The book size it read is the bid side above: 40 × 1000 bps = 4, under the 10 remaining.
    expect(first.basisQty).toBe('40');
    expect(toUnits(first.qty)).toBe(toUnits('4'));
    // The detail names the newest child, and a second one may land while it loads (the first fills 4 of the 40, so the
    // next reads 36): the line must be a child the service recorded, in its own numbers.
    const line = detail(page).getByText(/ resting on the opposite side$/);
    await expect
      .poll(
        async () => {
          const text = (await line.textContent({ timeout: 2_000 }).catch(() => null)) ?? '';
          const m = /^([\d.]+) of ([\d.]+) resting on the opposite side$/.exec(text.trim());
          if (!m) return false;
          const kids = (await parentOf(trader, id)).children;
          return kids.some((c) => toUnits(c.qty) === toUnits(m[1]) && toUnits(c.basisQty) === toUnits(m[2]));
        },
        { timeout: 30_000 },
      )
      .toBe(true);
  } finally {
    await (await api(trader)).post('/api/trade/trpc/algo.cancel', { algoId: id });
    await clearIfc(maker);
    await clearIfc(trader);
  }
});

const STATUS_WORD = { active: 'Active', paused: 'Paused', halted: 'Halted', completed: 'Completed', cancelled: 'Cancelled' };

/** The schedule's average fill price as the service reports it (null while nothing has filled). */
async function averageOf(who, algoId) {
  const { status, body } = await (
    await api(who)
  ).get(`/api/trade/trpc/algo.result?input=${encodeURIComponent(JSON.stringify({ algoId }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  // One quote asset per schedule here: a second priced quote would make "the" average ambiguous.
  const priced = body.result.data.quotes.filter((q) => q.averageFillPrice !== null);
  expect(priced.length).toBeLessThanOrEqual(1);
  return priced[0]?.averageFillPrice ?? null;
}

/** A pause or resume sent straight to the service: its typed refusal code, or null when it was accepted. */
async function actionCode(who, action, algoId) {
  const { status, body } = await (await api(who)).post(`/api/trade/trpc/algo.${action}`, { algoId });
  return status < 300 ? null : (codeOf(body) ?? `${status} ${JSON.stringify(body).slice(0, 300)}`);
}

/** One page of the account's schedules as the room asks for it (the newest 50). */
async function listPage(who) {
  const { status, body } = await (
    await api(who)
  ).get(`/api/trade/trpc/algo.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

/** The schedule's progress as the service reports it. */
async function progressOf(who, algoId) {
  const { status, body } = await (
    await api(who)
  ).get(`/api/trade/trpc/algo.progress?input=${encodeURIComponent(JSON.stringify({ algoId }))}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

/** The schedule id each row of the list names for assistive technology, in row order. */
async function rowIds(list) {
  const names = await list
    .getByRole('row')
    .evaluateAll((rows) => rows.map((r) => r.querySelector(':is(.sr-only, .lt-sr)')?.textContent ?? null));
  return names.filter((n) => n !== null).map((n) => n.replace(/^Schedule /, ''));
}

/** Filters the blotter to one schedule: its option ends with the schedule's id. */
async function pickSchedule(page, id) {
  await page.getByRole('combobox', { name: 'Schedule', exact: true }).click();
  await page.getByRole('option', { name: new RegExp(`${escapeRe(id)}$`) }).click();
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function stack(...args) {
  return tool('local-test-stack.mjs', ...args);
}

test(`${J} #8 opens the algo list and blotter and cancels with one child failing: rows with statuses and an average fill price ("Not set" with zero fills); the cancel is reported incomplete and halt and resume are refused`, async ({
  page,
}) => {
  test.setTimeout(360_000);
  const trader = state('trader');
  await signIn(page, trader);
  // A new browser: the list comes from the service, not from ids this device remembered.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/execution');
  const list = schedules(page);
  await expect(list.getByRole('columnheader', { name: 'Average fill price' })).toBeVisible();
  const headers = (await list.getByRole('columnheader').allInnerTexts()).map((h) => h.trim());
  const column = (name) => {
    const at = headers.indexOf(name);
    expect(at, name).toBeGreaterThan(-1);
    return at;
  };
  const rowOf = (id) => list.getByRole('row', { name: new RegExp(escapeRe(id)) });
  const cellOf = (id, name) => rowOf(id).getByRole('gridcell').nth(column(name));

  // Every schedule the service lists is a row, each exactly once, and nothing else is.
  await expect(async () => {
    const page1 = await listPage(trader);
    expect(page1.nextCursor).toBeNull();
    const shown = await rowIds(list);
    expect(shown.length).toBe(new Set(shown).size);
    expect([...shown].sort()).toEqual(page1.rows.map((r) => r.id).sort());
  }).toPass({ timeout: 30_000 });

  // Each row's fields are the service's: market, side, kind, total, filled, progress, slices, misses, status and the
  // next slice. The service and the room are read again together until they agree, so a change landing between the two
  // reads cannot fail it.
  for (const { id } of (await listPage(trader)).rows) {
    await expect(async () => {
      const parent = await parentOf(trader, id);
      const progress = await progressOf(trader, id);
      const text = async (name) => (await cellOf(id, name).innerText()).replace(/,/g, '').trim();
      // The market cell also holds the row's hidden "Schedule <id>" label, on its own line.
      expect((await text('Market')).split('\n')[0]).toBe(parent.symbol);
      expect(await text('Side')).toBe(parent.side === 'buy' ? 'Buy' : 'Sell');
      expect(await text('Kind')).toBe(parent.kind.toUpperCase());
      expect(toUnits(await text('Total'))).toBe(toUnits(parent.totalQty));
      expect(toUnits(await text('Filled'))).toBe(toUnits(progress.filledQty));
      const pct = (toUnits(progress.filledQty) * 200n + toUnits(parent.totalQty)) / (toUnits(parent.totalQty) * 2n);
      expect(await text('Progress')).toBe(`${pct > 100n ? 100n : pct}%`);
      expect(await text('Slices')).toBe(
        parent.kind === 'chase' ? `${progress.childrenEmitted}` : `${progress.childrenEmitted} / ${progress.slicesPlanned}`,
      );
      expect(await text('Misses')).toBe(String(progress.missesRecorded));
      // The status word, and the partial-misses badge exactly when the service's counts call for it.
      const partial = progress.missesRecorded > 0 && progress.childrenEmitted < parent.slicesPlanned;
      expect((await text('Status')).replace(/\s+/g, ' ')).toBe(
        partial
          ? `${STATUS_WORD[progress.status]} Partial: ${progress.missesRecorded} ${progress.missesRecorded === 1 ? 'miss' : 'misses'}`
          : STATUS_WORD[progress.status],
      );
      const next = await text('Next slice');
      // A schedule that is not running has no next slice: the cell draws its blank as a dash.
      if (progress.status !== 'active') expect(next).toBe('—');
      else if (parent.awaitingTrigger) expect(next).toBe('After the trigger price is reached');
      else expect(next).not.toMatch(/^(—)?$/);
    }).toPass({ timeout: 30_000 });
  }
  // The awaiting-trigger branch above ran: #3's schedule is listed and still waiting.
  expect((await parentOf(trader, state('triggered'))).awaitingTrigger).toBe(true);

  // The schedule that ran (#4) shows the average price of its real fills, rounded to the digits the cell draws: within
  // half of its last digit of the service's number. The one waiting for its trigger (#3) has no fills: "Not set".
  await expect(async () => {
    const ranAverage = await averageOf(trader, state('running'));
    expect(ranAverage).not.toBeNull();
    const shown = (await cellOf(state('running'), 'Average fill price').innerText()).replace(/,/g, '').trim();
    expect(shown).toMatch(/^\d+(\.\d+)?$/);
    const digits = shown.split('.')[1]?.length ?? 0;
    const step = toUnits(digits ? `0.${'0'.repeat(digits - 1)}1` : '1');
    const gap = toUnits(shown) - toUnits(ranAverage);
    expect((gap < 0n ? -gap : gap) * 2n).toBeLessThanOrEqual(step);
  }).toPass({ timeout: 30_000 });
  expect(await averageOf(trader, state('triggered'))).toBeNull();
  expect((await progressOf(trader, state('triggered'))).filledQty).toMatch(/^0(\.0+)?$/);
  await expect(cellOf(state('triggered'), 'Average fill price')).toHaveText('Not set');
  await rowOf(state('triggered')).click();
  // The value comes first; the line's explanation follows it in the same cell.
  await expect(detailValue(page, 'Average fill price')).toHaveText(/^Not set(?![\d.])/);

  // Pause and resume from a row, each through its confirm, on #3's schedule: it waits for its trigger, so neither places
  // a slice (a resume re-spaces from that instant, which would place the next slice of a running schedule at once).
  const waiting = state('triggered');
  for (const [action, word, after] of [
    ['Pause', 'Pause schedule', 'paused'],
    ['Resume', 'Resume schedule', 'active'],
  ]) {
    await rowOf(waiting)
      .getByRole('button', { name: `${action} ${waiting}` })
      .click();
    await page.getByRole('alertdialog').getByRole('button', { name: word }).click();
    await expect.poll(async () => (await parentOf(trader, waiting)).status, { timeout: 15_000 }).toBe(after);
    await expect(cellOf(waiting, 'Status')).toContainText(STATUS_WORD[after], { timeout: 15_000 });
  }
  const resumed = await parentOf(trader, waiting);
  expect(resumed.awaitingTrigger).toBe(true);
  expect(resumed.children).toEqual([]);

  // A TWAP buy on the unquoted TEST book, where the other trader rests a bid and a small ask: its first child (1 IFC at
  // the ask, the band's edge) takes the 0.5 resting and leaves the rest open. The next slice is five minutes away, so
  // nothing else is placed while the matching engine is stopped: the child cancel fails for real.
  const maker = otherTrader();
  const other = await api(maker);
  expect(fund(maker.email, 'USDC', '100').tx).toBeTruthy();
  expect(fund(maker.email, 'IFC', '100').tx).toBeTruthy();
  expect(fund(trader.email, 'USDC', '100').tx).toBeTruthy();
  await clearIfc(maker);
  await clearIfc(trader);
  const tag = state('tag');
  for (const [side, amount, price] of [
    ['buy', '1', '0.99'],
    ['sell', '0.5', '1.01'],
  ]) {
    const rest = await other.post('/api/v1/orders', {
      symbol: UNQUOTED,
      type: 'limit',
      side,
      amount,
      price,
      clientOrderId: `${J}-8-${side}-${tag}`,
    });
    expect(rest.status, JSON.stringify(rest.body).slice(0, 300)).toBeLessThan(300);
  }
  await expect
    .poll(async () => (await ifcBook()).asks.map(([price, size]) => [toUnits(price), toUnits(size)]), { timeout: 15_000 })
    .toEqual([[toUnits('1.01'), toUnits('0.5')]]);
  const tabs = page.getByRole('tablist', { name: 'Execution sections' });
  await fillSchedule(page, { market: UNQUOTED, total: '2', seconds: 600, every: 300 });
  await form(page).getByLabel('Limit price (optional)').fill('1.01');
  const id = await confirmSchedule(page);
  let stopped = false;
  try {
    await expect.poll(async () => (await parentOf(trader, id)).children.length, { timeout: 45_000 }).toBe(1);
    const child = (await parentOf(trader, id)).children[0].orderId;
    await expect.poll(async () => (await openOrders(trader, UNQUOTED)).map((o) => o.id), { timeout: 15_000 }).toContain(child);
    await expect.poll(async () => (await progressOf(trader, id)).filledQty, { timeout: 15_000 }).toBe('0.5');

    // The blotter filtered by this schedule shows only its child and that child's fill; filtered by #4's, only #4's
    // children, and never this child.
    await tabs.getByRole('tab', { name: 'Child orders and fills', exact: true }).click();
    const blotter = tableIn(page, 'Orders and fills');
    await pickSchedule(page, id);
    await expect(bodyRows(blotter)).toHaveCount(2, { timeout: 15_000 });
    await expect(blotter.getByRole('button', { name: `Cancel order ${child}` })).toBeVisible();
    const isFill = { has: page.getByText('Fill', { exact: true }) };
    await expect(bodyRows(blotter).filter(isFill)).toHaveCount(1);
    const ran = await parentOf(trader, state('running'));
    await pickSchedule(page, state('running'));
    await expect(bodyRows(blotter).filter({ hasNot: page.getByText('Fill', { exact: true }) })).toHaveCount(ran.children.length, {
      timeout: 15_000,
    });
    await expect(blotter.getByRole('button', { name: `Cancel order ${child}` })).toHaveCount(0);
    for (const row of await bodyRows(blotter).all()) await expect(row).toContainText(ran.symbol);
    await tabs.getByRole('tab', { name: 'Algo orders', exact: true }).click();

    // Funds before the failed cancel: it must neither release nor move anything.
    const fundsBefore = await (await api(trader)).balances();
    // Marked first, so a stop that times out after its signal still brings the engine back.
    stopped = true;
    stack('stop', 'matching');
    await list.getByRole('button', { name: `Cancel ${id}` }).click();
    const answer = page.waitForResponse((r) => r.url().includes('algo.cancel'), { timeout: 30_000 });
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel schedule' }).click();
    const cancelled = await answer;
    expect(cancelled.status()).toBeGreaterThanOrEqual(400);
    expect(codeOf(await cancelled.json())).toBe('trade.algo_child_cancel_failed');
    await expect(page.getByText('trade.algo_child_cancel_failed', { exact: true })).toBeVisible({ timeout: 30_000 });
    // Reported incomplete: parked, not cancelled, with the cancel-incomplete reason.
    const parked = await parentOf(trader, id);
    expect(parked.status).toBe('paused');
    expect(parked.haltReason).toBe('cancel_incomplete');
    await rowOf(id).click();
    await expect(detail(page).getByText('Cancel only partly done: some child orders may still be open.', { exact: false })).toBeVisible({
      timeout: 15_000,
    });

    // The room offers neither halt (pause) nor resume, and says why. Cancel stays on, so the off buttons come from the
    // cancel-incomplete block, not from a request still in flight. The row reads Paused.
    await expect(list.getByRole('button', { name: `Pause ${id}` })).toBeDisabled();
    await expect(list.getByRole('button', { name: `Resume ${id}` })).toBeDisabled();
    await expect(list.getByRole('button', { name: `Cancel ${id}` })).toBeEnabled();
    await expect(rowOf(id)).toContainText(
      'Pause and Resume are off: the last cancel did not finish and some child orders may still be open. Cancel again first.',
    );
    await expect(cellOf(id, 'Status')).toHaveText(STATUS_WORD.paused);

    // Edge refuses every trade write while it cannot read the venue halt, so the service's own refusals are read once
    // the engine is back. The schedule stays parked until it is cancelled again: halt and resume are refused, and the
    // whole parent reads back exactly as it was parked (its child still open).
    stack('start', '--only', 'matching');
    stopped = false;
    await expect
      .poll(async () => actionCode(trader, 'pause', id), { timeout: 60_000, intervals: [2_000] })
      .toBe('trade.algo_cancel_incomplete');
    expect(await actionCode(trader, 'resume', id)).toBe('trade.algo_cancel_incomplete');
    expect(await parentOf(trader, id)).toEqual(parked);
    expect(parked.children.map((c) => c.orderId)).toEqual([child]);
    expect((await openOrders(trader, UNQUOTED)).map((o) => o.id)).toContain(child);
    // Nothing was released or moved by the failed cancel: the child still holds what it held.
    const fundsAfter = await (await api(trader)).balances();
    for (const asset of ['USDC', 'IFC']) {
      expect(held(fundsAfter, asset)).toBe(held(fundsBefore, asset));
      expect(free(fundsAfter, asset)).toBe(free(fundsBefore, asset));
    }

    // Cancelling again finishes: the schedule is cancelled, its child is no longer open, and its row reads Cancelled.
    await expect.poll(async () => actionCode(trader, 'cancel', id), { timeout: 60_000, intervals: [2_000] }).toBeNull();
    expect((await parentOf(trader, id)).status).toBe('cancelled');
    expect((await openOrders(trader, UNQUOTED)).map((o) => o.id)).not.toContain(child);
    await expect(cellOf(id, 'Status')).toContainText(STATUS_WORD.cancelled, { timeout: 30_000 });
  } finally {
    // The engine comes back before anything else, and a failed restart still lets the rest of the clean-up run.
    let restart = null;
    if (stopped) {
      try {
        stack('start', '--only', 'matching');
      } catch (err) {
        restart = err;
      }
    }
    await (await api(trader)).post('/api/trade/trpc/algo.cancel', { algoId: id });
    await clearIfc(maker);
    await clearIfc(trader);
    if (restart) throw restart;
  }
});

test(`${J} #10 with the venue-submit port unset, opens the iceberg live door: the venue-submit notice; nothing is sent`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  const trader = state('trader');
  // This build has no venue submit port to set (IcebergTab.tsx: the live door is drawn switched off), so it is unset.
  const before = { open: (await openOrders(trader)).map((o) => o.id).sort(), funds: await funds(trader) };
  await signIn(page, trader);
  await page.goto('/execution');
  await page.getByRole('tablist', { name: 'Execution sections' }).getByRole('tab', { name: 'Iceberg', exact: true }).click();
  const box = page.getByRole('region', { name: 'New iceberg' });
  await box.getByRole('combobox', { name: 'Market', exact: true }).click();
  await page.getByRole('option', { name: /^BTC\/USDT(?:,|$)/ }).click();
  // A valid iceberg, so the only thing between it and a live venue is the door.
  const { bid } = await bestPrices();
  await box.getByLabel('Total size (BTC)').fill('0.003');
  await box.getByLabel('Display size (BTC)').fill('0.001');
  await box.getByLabel('Limit price').fill(String(toUnits(bid) / toUnits('1')));
  await expect(box.getByRole('button', { name: 'Review iceberg' })).toBeEnabled();
  // From here, every write the page makes is recorded.
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.method() !== 'OPTIONS' && new URL(r.url()).pathname.startsWith('/api/'))
      writes.push(`${r.method()} ${r.url()}`);
  });
  const door = box.getByRole('button', { name: 'Send to a live venue' });
  await expect(door).toBeVisible();
  await expect(door).toBeDisabled();
  await expect(box.getByText('Sending an iceberg to a live venue needs an authorised venue submit port.')).toBeVisible();
  // Pressing it anyway sends nothing: the browser drops a click on a disabled button, and the page has no other route.
  await door.click({ force: true });
  await page.waitForTimeout(2_000);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(writes).toEqual([]);
  // Nothing rests, nothing is held: the service's own record is as it was.
  expect((await openOrders(trader)).map((o) => o.id).sort()).toEqual(before.open);
  expect(await funds(trader)).toEqual(before.funds);
});
