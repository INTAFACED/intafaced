// World: restart
// Market: live
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, api, journeyState, restartWithSetting, toUnits } from './stack.mjs';
import { criteriaDoor } from './quant-criteria.mjs';
import { quantCall, quantCallOk, quantDataOf, quantRefusalOf } from './quant-door.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { closedBarsSince, tapeWindow, utcMinute } from './tape.mjs';
import { otherTraderKey, venueForThisFile, venueRecord } from './venue.mjs';

// J-algo-dev-02, in the running app (docs/roadmap/journeys.json): check that a backtest result is honest before trusting
// or sharing it. One test per step this build serves, titled "J-algo-dev-02 #<n>", run in order on one TEST developer
// who starts signed in, verified, with a saved signal-rules strategy and one completed backtest. The out-of-sample
// criteria and the holdout come from the local stack's TEST owner values (tooling/profiles/test-owner-values/quant.json):
// minimum one round trip, minimum return 0 %, maximum drawdown 10 %, a maximum p-value of 0.05 for each chance test, the
// holdout the last 15 minutes, and the maximum shortfall left blank on purpose. Every figure in Algo dev is simulated; nothing here moves money.
const J = 'J-algo-dev-02';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
// #5 reads the venue's published margin rules through svc-trade's user-venue door, which is on for this file only.
venueForThisFile(test);

function developer() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

/** Saves a new signal-rules strategy on 1 minute bars of BTC/USDT at version 1. Every figure is a TEST simulation input. */
async function saveSignalStrategy(page, name, sizing = { kind: 'quantity', value: '0.01' }, exit = {}) {
  await page.goto('/quant/studio');
  const fresh = page.getByRole('button', { name: 'Start a new strategy' });
  if (await fresh.isVisible()) await fresh.click();
  await page.getByLabel('Strategy name').fill(name);
  await page.getByLabel('Simulated starting cash').fill('1000');
  await page.getByLabel('Block 1 symbol').fill('BTC/USDT');
  await page.getByLabel('Block 1 quantity').fill('0.01');
  await page.getByLabel('Max drawdown (service unit unspecified)').fill('100');
  await page.getByLabel('Max notional (service unit unspecified)').fill('500');
  await page.getByLabel('Kill threshold (service unit unspecified)').fill('50');
  await page.getByLabel('How the strategy trades').selectOption('signal');
  const builder = page.getByTestId('quant-signal-builder');
  await builder.getByLabel('Symbol').fill('BTC/USDT');
  await builder.getByLabel('Bar size').selectOption('1m');
  await builder.getByLabel('Fast average (bars)').fill('1');
  await builder.getByLabel('Slow average (bars)').fill('2');
  await builder.getByRole('combobox', { name: /^Size each entry by/ }).selectOption(sizing.kind);
  await builder.getByLabel('Size', { exact: true }).fill(sizing.value);
  if (exit.stopLoss) await builder.getByLabel('Stop loss (percent, optional)', { exact: true }).fill(exit.stopLoss);
  if (exit.takeProfit) await builder.getByLabel('Take profit (percent, optional)', { exact: true }).fill(exit.takeProfit);
  await page.getByRole('button', { name: 'Save to library', exact: true }).click();
  await expect(page.getByTestId('quant-save-state')).toHaveText('Saved as version 1.');
}

/** Opens the backtest room on a strategy and fills the run inputs; the split and holdout stay as the caller sets them. */
async function backtestForm(page, strategy, { from, to, slippage = '5' }) {
  await page.goto('/quant/backtest');
  const room = page.getByTestId('quant-bar-backtest');
  await room.getByRole('combobox', { name: /^Strategy/ }).selectOption({ label: strategy });
  await expect(room.getByTestId('quant-backtest-rules')).toHaveText('Version 1: BTC/USDT, 1m bars.');
  await room.getByLabel('From (UTC)').fill(from);
  await room.getByLabel('To (UTC)').fill(to);
  await room.getByRole('combobox', { name: /^Fill a signal at/ }).selectOption('next_open');
  await room.getByRole('combobox', { name: /^Fee rate/ }).selectOption('taker');
  await room.getByLabel('Delay (bars)').fill('0');
  await room.getByLabel('Slippage (basis points)').fill(slippage);
  return room;
}

// Each step also checks svc-quant's own doors as the developer (quant-door.mjs) beside what its screen shows, so a wrong
// stored or computed value fails at the layer that made it.
const door = (procedure, input, kind) => quantCall(developer(), procedure, input, kind);
const doorOk = (procedure, input, kind) => quantCallOk(developer(), procedure, input, kind);
/** The developer's stored runs, newest first; with a strategy id, that strategy's only. */
const runs = async (strategyId) => (await doorOk('backtest.history', { limit: 50, ...(strategyId ? { strategyId } : {}) })).runs;
/** The saved strategy of that name, at the version the library holds. */
async function strategyNamed(name) {
  const row = (await doorOk('studio.list', { limit: 50 })).strategies.find((s) => s.name === name);
  expect(row, `the library holds no strategy named ${name}`).toBeTruthy();
  return { id: row.id, version: row.version };
}
/** The request the backtest room sends for these inputs (BacktestRoom.tsx), every figure a TEST simulation input. */
const startInput = (strategy, window, { slippage = '5', ...more } = {}) => ({
  strategyId: strategy.id,
  strategyVersion: strategy.version,
  cash: '1000',
  from: `${window.from}:00.000Z`,
  to: `${window.to}:00.000Z`,
  fillTiming: 'next_open',
  costs: { feeRole: 'taker', slippageBps: slippage, delayBars: '0' },
  ...more,
});
/** The signed-out read a share link opens, sent with no session at all. */
async function publicRead(token) {
  const res = await fetch(`${EDGE}/api/quant/trpc/result.share.public?input=${encodeURIComponent(JSON.stringify({ token }))}`, {
    headers: { origin: ORIGIN },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, data: quantDataOf(body), body };
}
const ONE_THIRD = { split: { preset: '1/3' } };

const STRATEGY = 'TEST honest strategy';
const WINDOW_MINUTES = 60;

test(`${J} #1 sets the one-third preset: the out-of-sample part is the latest third, in UTC with no overlap; a window touching the owner holdout is refused`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(15 * 60_000);
  // The start: a verified developer with a saved strategy and one completed backtest on the TEST tape.
  const who = await signUp(page, 'jh');
  await verify(page, who);
  run.reset({ account: who });
  await signIn(page, developer());
  await saveSignalStrategy(page, STRATEGY);
  const window = await tapeWindow(WINDOW_MINUTES);
  let room = await backtestForm(page, STRATEGY, window);
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-bar-result')).toBeVisible();
  // Unsplit, the run has no out-of-sample part, so its verdict is inconclusive and says why.
  await expect(room.getByTestId('quant-verdict')).toHaveAttribute('data-status', 'inconclusive');
  await expect(room.getByTestId('quant-verdict-reasons').locator('[data-reason="not_split"]')).toHaveCount(1);

  // The one-third preset: before anything runs, the preview cuts the window at its latest third, in UTC.
  const toMs = Date.parse(`${window.to}:00Z`);
  const cut = new Date(toMs - (WINDOW_MINUTES / 3) * 60_000);
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  const preview = room.getByTestId('quant-split-preview');
  await expect(preview).toHaveAttribute('data-oos-from', cut.toISOString());
  const minute = (at) => at.toISOString().slice(0, 16).replace('T', ' ');
  await expect(preview).toHaveText(
    `In sample ${window.from.replace('T', ' ')} to ${minute(cut)} UTC, then out of sample ${minute(cut)} to ${window.to.replace('T', ' ')} UTC. No overlap; the out-of-sample part is always the latest.`,
  );

  // The holdout is the last 15 minutes. A 30 minute window cut at its latest third has its in-sample part running into
  // the holdout: refused by name, and nothing runs.
  const started = [];
  page.on('response', (res) => {
    if (res.url().includes('/trpc/backtest.start')) started.push(res.status());
  });
  const thirty = utcMinute(30);
  await room.getByLabel('From (UTC)').fill(thirty);
  await room.getByRole('checkbox', { name: /owner’s holdout/ }).check();
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-backtest-refusal')).toContainText('the in-sample part runs to');
  await expect(room.getByTestId('quant-bar-result')).toHaveCount(0);
  expect(started).toEqual([400]);
  // At svc-quant's own door: the same request refuses by its code, naming where the in-sample part ends and where the
  // holdout begins, the one after the other; no run is stored.
  const strategy = await strategyNamed(STRATEGY);
  const storedBefore = await runs();
  const touching = await door(
    'backtest.start',
    startInput(strategy, { from: thirty, to: window.to }, { ...ONE_THIRD, enforceHoldout: true }),
    'mutation',
  );
  expect(touching.status, JSON.stringify(touching.body).slice(0, 400)).toBe(400);
  const overlap = quantRefusalOf(touching.body).match(
    /^quant\.holdout_overlap — holdout — the in-sample part runs to (\S+Z), into the holdout that begins (\S+Z)$/,
  );
  expect(overlap, quantRefusalOf(touching.body)).toBeTruthy();
  expect(Date.parse(overlap[1])).toBeGreaterThan(Date.parse(overlap[2]));
  expect(await runs()).toEqual(storedBefore);

  // The hour-long window clears it: the in-sample part ends 20 minutes back, before the holdout. The run is cut into two
  // ordered parts that meet at the preview's minute and do not overlap.
  room = await backtestForm(page, STRATEGY, window);
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  await room.getByRole('checkbox', { name: /owner’s holdout/ }).check();
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-bar-result')).toBeVisible();
  await expect(room.getByTestId('quant-holdout')).toHaveAttribute('data-enforced', 'true');
  const inSample = room.getByTestId('quant-section-inSample');
  const outOfSample = room.getByTestId('quant-section-outOfSample');
  await expect(inSample).toHaveAttribute('data-from', `${window.from}:00.000Z`);
  await expect(inSample).toHaveAttribute('data-to', cut.toISOString());
  await expect(outOfSample).toHaveAttribute('data-from', cut.toISOString());
  await expect(outOfSample).toHaveAttribute('data-to', `${window.to}:00.000Z`);
  await stepPicture();
  run.write({ window });
  // At svc-quant's own door: the same inputs read back the one stored run, split at the latest third in UTC, the two
  // parts meeting at the cut with no overlap, and the in-sample part ending at or before the holdout begins.
  const runId = await room.getByTestId('quant-bar-result').getAttribute('data-run-id');
  const stored = await doorOk('backtest.start', startInput(strategy, window, { ...ONE_THIRD, enforceHoldout: true }), 'mutation');
  expect(stored.runId).toBe(runId);
  expect(stored.split).toEqual({ preset: '1/3', outOfSampleFrom: cut.toISOString() });
  expect(stored.sections.inSample).toMatchObject({ from: `${window.from}:00.000Z`, to: cut.toISOString() });
  expect(stored.sections.outOfSample).toMatchObject({ from: cut.toISOString(), to: `${window.to}:00.000Z` });
  expect(stored.holdout.enforced).toBe(true);
  expect(stored.holdout.from).toMatch(/Z$/);
  expect(Date.parse(stored.sections.inSample.to)).toBeLessThanOrEqual(Date.parse(stored.holdout.from));
});

test(`${J} #2 runs with a typed verdict of "passed" in the request: the verdict shown is the computed one, the typed field is listed as ignored, and a blank criterion reads inconclusive with its name`, async ({
  page,
  stepPicture,
}) => {
  const { window } = run.read();
  if (!window) throw new Error(`${J} #1 fixed no window, so this step has nothing to run on`);
  await signIn(page, developer());
  const room = await backtestForm(page, STRATEGY, { ...window, slippage: '6' });
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');

  // The developer edits the request on its way out, adding a verdict and a variant count of their own.
  await page.route('**/api/quant/trpc/backtest.start', (route) =>
    route.continue({
      postData: JSON.stringify({ ...route.request().postDataJSON(), outOfSampleStatus: 'passed', strategyVariantCount: 1 }),
    }),
  );
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-bar-result')).toBeVisible();

  // The service computed the verdict. The owner left the maximum shortfall blank, so it cannot pass: it reads
  // inconclusive and names the missing criterion; the others show as set.
  const verdict = room.getByTestId('quant-verdict');
  await expect(verdict).toHaveAttribute('data-status', 'inconclusive');
  await expect(room.getByTestId('quant-verdict-status')).toHaveText('Inconclusive');
  await expect(room.getByTestId('quant-verdict-reasons').locator('[data-reason="criteria_unset"]')).toHaveCount(1);
  await expect(room.getByTestId('quant-verdict-unset')).toHaveAttribute('data-unset', 'maxShortfallPercent');
  await expect(room.getByTestId('quant-verdict-unset')).toHaveText(
    'Not set by the owner: Maximum shortfall against in sample (percentage points).',
  );
  const criterion = (name) => room.getByTestId('quant-verdict-criteria').locator(`[data-criterion="${name}"]`);
  await expect(criterion('minTrades')).toHaveAttribute('data-value', '1');
  await expect(criterion('maxShortfallPercent')).toHaveAttribute('data-value', '');
  await expect(criterion('maxShortfallPercent').locator('dd')).toHaveText('not set');

  // The typed fields changed nothing and are named as ignored.
  await expect(room.getByTestId('quant-ignored-inputs')).toHaveAttribute('data-fields', 'outOfSampleStatus,strategyVariantCount');
  await expect(room.getByTestId('quant-variant-count')).not.toHaveAttribute('data-count', '1');
  await stepPicture();
  await page.unroute('**/api/quant/trpc/backtest.start');

  // At svc-quant's own door: the stored run the screen shows holds the computed verdict, the blank criterion by name and
  // the two typed fields as ignored.
  const runId = await room.getByTestId('quant-bar-result').getAttribute('data-run-id');
  const pageCount = Number(await room.getByTestId('quant-variant-count').getAttribute('data-count'));
  const shown = await doorOk('backtest.result', { runId });
  expect(shown.verdict).toMatchObject({ status: 'inconclusive', unset: ['maxShortfallPercent'] });
  expect(shown.verdict.reasons).toContain('criteria_unset');
  expect(shown.verdict.criteria).toMatchObject({ minTrades: '1', maxShortfallPercent: null });
  expect(shown.ignoredInputs).toEqual(['outOfSampleStatus', 'strategyVariantCount']);
  expect(shown.variantCount).toBe(pageCount);
  // A new variant typed straight at the door with a verdict of "passed" and a variant count of one: the service still
  // computes both and lists the typed fields as ignored.
  const strategy = await strategyNamed(STRATEGY);
  const typed = await doorOk(
    'backtest.start',
    { ...startInput(strategy, window, { slippage: '7', ...ONE_THIRD }), outOfSampleStatus: 'passed', strategyVariantCount: 1 },
    'mutation',
  );
  expect(typed.runId).not.toBe(runId);
  expect(typed.verdict.status).toBe('inconclusive');
  expect(typed.verdict.unset).toEqual(['maxShortfallPercent']);
  expect(typed.ignoredInputs).toEqual(['outOfSampleStatus', 'strategyVariantCount']);
  expect(typed.variantCount).toBe(pageCount + 1);
});

test(`${J} #3 runs one strategy five times with different inputs: the variant count reads five on the result`, async ({
  page,
  stepPicture,
}) => {
  const { window } = run.read();
  if (!window) throw new Error(`${J} #1 fixed no window, so this step has nothing to run on`);
  await signIn(page, developer());
  // A second strategy starts its own count; each run with a different slippage is a new variant, counted by the service.
  const strategy = 'TEST variant strategy';
  await saveSignalStrategy(page, strategy);
  for (const [i, slippage] of ['1', '2', '3', '4', '5'].entries()) {
    const room = await backtestForm(page, strategy, { ...window, slippage });
    await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
    await room.getByTestId('quant-backtest-run').click();
    await expect(room.getByTestId('quant-bar-result')).toBeVisible();
    await expect(room.getByTestId('quant-variant-count')).toHaveAttribute('data-count', String(i + 1));
  }
  const room = page.getByTestId('quant-bar-backtest');
  await expect(room.getByTestId('quant-variant-count')).toHaveText('Variants tried: 5');

  // Running the fifth inputs again reads back the stored run: still five, not six.
  const runId = await room.getByTestId('quant-bar-result').getAttribute('data-run-id');
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-bar-result')).toHaveAttribute('data-run-id', runId ?? '');
  await expect(room.getByTestId('quant-variant-count')).toHaveText('Variants tried: 5');
  await stepPicture();
  run.write({ variants: { strategy, runId } });
  // At svc-quant's own door: the strategy has five stored runs, all finished, and the fifth counts five; its inputs sent
  // again read back that run, still five, and store no sixth.
  const saved = await strategyNamed(strategy);
  const five = await runs(saved.id);
  expect(five.map((row) => row.outcome)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  expect(new Set(five.map((row) => row.runId)).size).toBe(5);
  expect(five[0].runId).toBe(runId);
  expect((await doorOk('backtest.result', { runId })).variantCount).toBe(5);
  const again = await doorOk('backtest.start', startInput(saved, window, { slippage: '5', ...ONE_THIRD }), 'mutation');
  expect([again.runId, again.variantCount]).toEqual([runId, 5]);
  expect(await runs(saved.id)).toEqual(five);
});

const CHECK_NAMES = [
  'sample_gap',
  'variant_count',
  'bar_offset',
  'bar_type',
  'look_ahead',
  'repainting',
  'deflated_sharpe',
  'random_control',
  'late_and_costly',
  'inside_bar_fills',
];

test(`${J} #4 opens the checks panel: overfitting, look-ahead and repainting findings, each with its evidence; none is hidden`, async ({
  page,
  stepPicture,
}) => {
  const { window, variants } = run.read();
  if (!window || !variants) throw new Error(`${J} #3 stored no fifth variant, so this step has no checks to read`);
  await signIn(page, developer());
  // The fifth variant's inputs read back #3's stored run, and its Checks tab lists every check the service made.
  const room = await backtestForm(page, variants.strategy, { ...window, slippage: '5' });
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  await room.getByTestId('quant-backtest-run').click();
  const result = room.getByTestId('quant-bar-result');
  await expect(result).toHaveAttribute('data-run-id', variants.runId);
  await result.getByRole('button', { name: 'Checks' }).click();
  const panel = result.getByTestId('quant-bar-checks');
  await expect(panel.locator('[data-status]')).toHaveCount(CHECK_NAMES.length);
  const check = (name) => panel.getByTestId(`quant-check-${name}`);
  for (const name of CHECK_NAMES) await expect(check(name)).toBeVisible();

  // Overfitting: five variants against the owner's TEST maximum of three warns, with the count as evidence.
  await expect(check('variant_count')).toHaveAttribute('data-status', 'warning');
  await expect(check('variant_count')).toHaveAttribute('data-threshold', '3');
  await expect(check('variant_count')).toHaveAttribute('data-variants', '5');
  await expect(check('variant_count')).toContainText('Warning');
  await expect(check('variant_count')).toContainText('Warns above 3.');

  // Overfitting: the in-sample to out-of-sample gap is measured against the TEST maximum of 5 points, from the run's
  // own two parts, which the verdict card shows too.
  // The run is split, and both parts start from a positive equity, so the gap is always judged, never left out.
  const gap = check('sample_gap');
  await expect(gap).toHaveAttribute('data-threshold', '5');
  await expect(gap).toHaveAttribute('data-status', /^(warning|clear)$/);
  const [is, oos, measured] = await Promise.all(
    ['data-insamplereturnpercent', 'data-outofsamplereturnpercent', 'data-gappercent'].map((name) => gap.getAttribute(name)),
  );
  expect(toUnits(measured)).toBe(toUnits(is) - toUnits(oos));
  await expect(gap).toHaveAttribute('data-status', toUnits(measured) > toUnits('5') ? 'warning' : 'clear');
  // Each part's return, worked out again from the run's own equity curve: in sample from the starting cash to the last
  // point before the split, out of sample from there to the last point. Percent to four places, cut toward zero.
  await result.getByRole('button', { name: 'Summary' }).click();
  const split = Date.parse(await result.getByTestId('quant-section-outOfSample').getAttribute('data-from'));
  const startCash = toUnits(await room.getByLabel('Starting cash').inputValue());
  await result.getByRole('button', { name: 'Charts' }).click();
  const curve = await result
    .getByTestId('quant-bar-equity')
    .evaluateAll((rows) =>
      rows.map((row) => ({ at: Date.parse(`${row.cells[0].textContent.replace(' ', 'T')}:00Z`), equity: row.dataset.equity })),
    );
  const before = curve.filter((point) => point.at < split).map((point) => toUnits(point.equity));
  const after = curve.filter((point) => point.at >= split).map((point) => toUnits(point.equity));
  expect(after.length, 'the out-of-sample part holds equity points').toBeGreaterThan(0);
  const splitEquity = before.at(-1) ?? startCash;
  const CUT = 10n ** 14n;
  const returnOf = (start, end) => (((end - start) * 100n * 10n ** 18n) / start / CUT) * CUT;
  expect(toUnits(is)).toBe(returnOf(startCash, splitEquity));
  expect(toUnits(oos)).toBe(returnOf(splitEquity, after.at(-1)));
  await result.getByRole('button', { name: 'Checks' }).click();

  // Sensitivity: the same run from one bar later, made by the service, with how far the return moved. "One bar later" is
  // the window's second traded bar, so a window that opens in a gap of the tape still starts one bar later.
  const offset = check('bar_offset');
  await expect(offset).toHaveAttribute('data-threshold', '1');
  const [, second] = (await closedBarsSince(window.from)).filter(([at]) => at < Date.parse(`${window.to}:00Z`));
  if (!second) throw new Error(`${J} #1's window holds fewer than two closed bars, so there is no later bar to start from`);
  await expect(offset).toHaveAttribute('data-offsetfrom', new Date(second[0]).toISOString());
  const shift = Number(await offset.getAttribute('data-shiftpercent'));
  await expect(offset).toHaveAttribute('data-status', shift > 1 ? 'warning' : 'clear');

  // Bars, look-ahead and repainting: named, with how the engine rules each out.
  await expect(check('bar_type')).toHaveAttribute('data-status', 'clear');
  await expect(check('bar_type')).toContainText('Time bars of 1m, built from the exchange’s own trades.');
  for (const name of ['look_ahead', 'repainting']) {
    await expect(check(name)).toHaveAttribute('data-status', 'by_construction');
    await expect(check(name)).toContainText('Ruled out by design');
  }
  await expect(check('look_ahead')).toContainText('A test of the engine proves a bar cannot change anything that happened before it.');
  // Repainting's evidence is the stored run itself: it says a stored run is never recomputed, and reading it again in a
  // fresh page shows the same run with the same trades and equity, bar by bar.
  await expect(check('repainting')).toContainText(
    'A stored run is never recomputed or rewritten: reading it again shows the same trades and equity.',
  );
  // The step's screen: the checks panel with every finding and its evidence, before the run is read again on other tabs.
  await stepPicture();
  const figures = async (r) => {
    await r.getByRole('button', { name: 'Orders and trades' }).click();
    const trades = await r
      .getByTestId('quant-bar-trade')
      .evaluateAll((rows) => rows.map((row) => `${row.dataset.side} ${row.dataset.ts} ${row.textContent}`));
    await r.getByRole('button', { name: 'Charts' }).click();
    const equity = await r
      .getByTestId('quant-bar-equity')
      .evaluateAll((rows) => rows.map((row) => `${row.cells[0].textContent} ${row.dataset.equity}`));
    return { trades, equity };
  };
  const first = await figures(result);
  expect(first.equity.length, 'the stored run has an equity curve to read again').toBeGreaterThan(0);
  const again = await backtestForm(page, variants.strategy, { ...window, slippage: '5' });
  await again.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  await again.getByTestId('quant-backtest-run').click();
  const reread = again.getByTestId('quant-bar-result');
  await expect(reread).toHaveAttribute('data-run-id', variants.runId);
  expect(await figures(reread)).toEqual(first);

  // At svc-quant's own door: the run lists all six checks in order, none hidden, each with the evidence the panel shows.
  const stored = await doorOk('backtest.result', { runId: variants.runId });
  expect(stored.checks.map((c) => c.name)).toEqual(CHECK_NAMES);
  const named = Object.fromEntries(stored.checks.map((c) => [c.name, c]));
  expect(named.variant_count).toEqual({ name: 'variant_count', status: 'warning', threshold: '3', evidence: { variants: '5' } });
  expect(named.sample_gap.threshold).toBe('5');
  expect(named.sample_gap.evidence).toEqual({
    inSampleReturnPercent: stored.sections.inSample.returnPercent.value,
    outOfSampleReturnPercent: stored.sections.outOfSample.returnPercent.value,
    gapPercent: measured,
  });
  expect([named.sample_gap.evidence.inSampleReturnPercent, named.sample_gap.evidence.outOfSampleReturnPercent]).toEqual([is, oos]);
  expect(named.sample_gap.status).toBe(toUnits(measured) > toUnits('5') ? 'warning' : 'clear');
  expect(named.bar_offset).toMatchObject({ threshold: '1', status: shift > 1 ? 'warning' : 'clear' });
  expect(named.bar_offset.evidence.offsetFrom).toBe(new Date(second[0]).toISOString());
  expect(named.bar_offset.evidence.offsetFrom).toBe(stored.offsetRun.from);
  expect(named.bar_type).toEqual({ name: 'bar_type', status: 'clear', threshold: null, evidence: { barSize: '1m', kind: 'time' } });
  expect(named.look_ahead).toEqual({
    name: 'look_ahead',
    status: 'by_construction',
    threshold: null,
    evidence: { rule: 'closed_bars_only' },
  });
  expect(named.repainting).toEqual({
    name: 'repainting',
    status: 'by_construction',
    threshold: null,
    evidence: { rule: 'stored_run_immutable' },
  });
  // Repainting, at the door: the stored run read twice is the same run, trade for trade and bar for bar.
  const later = await doorOk('backtest.result', { runId: variants.runId });
  expect([later.trades, later.equity, later.checks]).toEqual([stored.trades, stored.equity, stored.checks]);
});

// At the venue's maximum of 20x, a 500 basis-point slippage alone costs about 95 % of the margin on entry (20 × 5 % over
// 1.05), so equity is under the venue's 0.5 % maintenance share of the position (about 9.5 % of the margin) in the bar it
// entered, whatever the TEST tape does: the run shows our warning and the venue's close every time.
const MARGIN_SLIPPAGE = '500';

test(`${J} #5 opens the simulated account and turns on margin: the venue's maximum leverage and maintenance level and our labelled margin-call warning, read only; a blank leverage refuses by name and nothing runs; at the venue's leverage our warnings, then the venue's close at its maintenance level, in that order`, async ({
  page,
  stepPicture,
}) => {
  const { window } = run.read();
  if (!window) throw new Error(`${J} #1 fixed no window, so this step has nothing to run on`);
  // The venue's own published rules for its perpetual on BTC, read from the TEST venue's own record on loopback, never
  // through our door or the page. The rules are public, so any TEST trader's read of them is the same.
  const markets = await venueRecord(otherTraderKey(J).address, '/markets');
  const perp = markets.value.find((m) => m.kind === 'perpetual' && m.symbol === 'BTC-PERP');
  expect(perp, 'the TEST venue lists no BTC-PERP').toBeTruthy();
  expect(perp.maintenanceMarginRate?.known, 'the TEST venue publishes no single maintenance rate on BTC-PERP').toBe(true);
  const venueMax = String(perp.maxLeverageBps / 10_000);
  const venueMaintenance = String(Number(perp.maintenanceMarginRate.value) * 100);
  await signIn(page, developer());
  const strategy = 'TEST margin strategy';
  await saveSignalStrategy(page, strategy, { kind: 'percent_equity', value: '100' });
  const room = await backtestForm(page, strategy, { ...window, slippage: MARGIN_SLIPPAGE });
  const account = room.getByTestId('quant-account');
  await expect(account).toContainText('Cash account: no order spends more than the simulated cash.');
  await account.getByRole('checkbox', { name: 'Trade on margin' }).check();

  // The venue's published rules for the market and our own warning, each named for whose it is, all read only.
  const rules = account.getByTestId('quant-account-rules');
  await expect(rules).toHaveAttribute('data-venue-market', 'BTC-PERP');
  await expect(rules).toContainText('The venue’s published margin rules for BTC-PERP, read only.');
  await expect(rules.getByTestId('quant-account-rules-test')).toBeVisible();
  const rule = (name) => rules.locator(`[data-rule="${name}"]`);
  await expect(rule('maxLeverage')).toHaveAttribute('data-value', venueMax);
  await expect(rule('maxLeverage')).toHaveAttribute('data-source', 'venue');
  await expect(rule('maxLeverage')).toContainText('Venue maximum leverage');
  await expect(rule('maintenancePercent')).toHaveAttribute('data-value', venueMaintenance);
  await expect(rule('maintenancePercent')).toHaveAttribute('data-source', 'venue');
  await expect(rule('maintenancePercent')).toContainText('Venue maintenance level');
  // Ours is the TEST owner value (tooling/profiles/test-owner-values/quant.json), labelled as ours.
  await expect(rule('marginCallPercent')).toHaveAttribute('data-value', '100');
  await expect(rule('marginCallPercent')).toHaveAttribute('data-source', 'ours');
  await expect(rule('marginCallPercent')).toContainText('ours, not the venue’s');
  await expect(account).toContainText('One position, netted');
  await expect(rules.locator('input, select, textarea, [contenteditable="true"]')).toHaveCount(0);
  // At svc-quant's own door: the rules it serves are the venue's own published figures and our warning, as the venue
  // record has them, for its BTC perpetual.
  expect(await doorOk('backtest.accountRules', { symbol: 'BTC/USDT' })).toEqual({
    mode: 'netting',
    venueMarket: 'BTC-PERP',
    maxLeverage: venueMax,
    maintenancePercent: venueMaintenance,
    marginCallPercent: '100',
    test: true,
  });

  // A blank leverage refuses by name and nothing runs; one above the venue's maximum refuses naming it.
  const started = [];
  page.on('response', (res) => {
    if (res.url().includes('/trpc/backtest.start')) started.push(res.status());
  });
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-backtest-refusal')).toHaveText('Fill in Leverage first. Nothing ran.');
  await expect(room.getByTestId('quant-bar-result')).toHaveCount(0);
  expect(started).toEqual([400]);
  await account.getByLabel('Leverage', { exact: true }).fill(String(Number(venueMax) + 1));
  await room.getByTestId('quant-backtest-run').click();
  await expect(room.getByTestId('quant-backtest-refusal')).toHaveText(
    `Leverage: must be from 1 up to the venue's published maximum of ${venueMax} on BTC-PERP. Nothing ran.`,
  );
  await expect(room.getByTestId('quant-bar-result')).toHaveCount(0);
  expect(started).toEqual([400, 400]);
  // At svc-quant's own door: a blank leverage refuses by its code and names the field; nothing is stored.
  const saved = await strategyNamed(strategy);
  const marginInput = (leverage) => startInput(saved, window, { slippage: MARGIN_SLIPPAGE, simulatedAccount: { leverage } });
  const storedBefore = await runs();
  const blank = await door('backtest.start', marginInput(''), 'mutation');
  expect(blank.status, JSON.stringify(blank.body).slice(0, 400)).toBe(400);
  expect(quantRefusalOf(blank.body)).toBe('quant.account_rule_unset — leverage — fill in the leverage; it is never assumed to be 1');
  expect(await runs()).toEqual(storedBefore);

  await account.getByLabel('Leverage', { exact: true }).fill(venueMax);
  await room.getByTestId('quant-backtest-run').click();
  const result = room.getByTestId('quant-bar-result');
  await expect(result).toBeVisible();
  await expect(result.getByTestId('quant-bar-account')).toHaveText(
    `Margin account at ${venueMax}x leverage on BTC-PERP’s rules: our margin-call warning at 100 %, the venue’s close at its ${venueMaintenance} % maintenance level, one netted position.`,
  );
  await result.getByRole('button', { name: 'Orders and trades' }).click();
  await expect(result).toContainText('Our margin calls and the venue’s closes');
  const events = await result.getByTestId('quant-margin-event').evaluateAll((rows) =>
    rows.map((row) => ({
      kind: row.dataset.kind,
      ts: row.dataset.ts,
      level: row.dataset.level,
      price: row.dataset.price,
      text: row.textContent,
    })),
  );
  const trades = await result
    .getByTestId('quant-bar-trade')
    .evaluateAll((rows) => rows.map((row) => ({ side: row.dataset.side, ts: row.dataset.ts, text: row.textContent })));
  const closes = events.filter((event) => event.kind === 'venue_close');
  expect(closes.length, 'the TEST tape made no entry to close; rerun on a later window').toBeGreaterThan(0);
  expect(events.every((event) => ['margin_call', 'venue_close'].includes(event.kind))).toBe(true);

  // The stated order: our warning on a position comes before the venue's close of it, at or under our level; the close
  // comes at or under the venue's maintenance level (its share of the position's value is, at the entry price, the
  // maintenance percent times the leverage of the margin) and closes the whole position with a sell at that bar.
  const closeLevel = Number(venueMaintenance) * Number(venueMax);
  for (const close of closes) {
    const index = events.indexOf(close);
    const call = events
      .slice(0, index)
      .reverse()
      .find((event) => event.kind === 'margin_call');
    expect(call, `the venue's close at ${close.ts} has no warning of ours before it`).toBeTruthy();
    expect(call.text).toContain('Our margin-call warning');
    expect(Date.parse(call.ts)).toBeLessThanOrEqual(Date.parse(close.ts));
    expect(Number(call.level)).toBeLessThanOrEqual(100);
    expect(close.text).toContain('Venue close at maintenance');
    expect(Number(close.level)).toBeLessThanOrEqual(closeLevel);
    const sell = trades.find(
      (trade) => trade.side === 'sell' && trade.ts === close.ts && trade.text.includes('Venue close at maintenance'),
    );
    expect(sell, `no venue-close sell at ${close.ts}`).toBeTruthy();
    expect(sell.text).toContain(close.price);
  }
  // The step's screen: our margin calls, then the venue's closes, on the result, before the series and assumptions tabs.
  await stepPicture();
  // At svc-quant's own door: the stored run is the one the screen shows, on the venue's rules at its leverage, with the
  // same margin calls and closes in the same order, each close a venue-close sell at its bar.
  const runId = await result.getAttribute('data-run-id');
  const stored = await doorOk('backtest.start', marginInput(venueMax), 'mutation');
  expect(stored.runId).toBe(runId);
  expect(stored.account).toMatchObject({ venueMarket: 'BTC-PERP', maxLeverage: venueMax, maintenancePercent: venueMaintenance });
  expect(stored.account.marginCallPercent).toBe('100');
  expect(toUnits(stored.account.leverage)).toBe(toUnits(venueMax));
  expect(stored.marginEvents.map((e) => [e.kind, e.ts, e.price, e.marginLevelPercent])).toEqual(
    events.map((e) => [e.kind, e.ts, e.price, e.level]),
  );
  for (const close of stored.marginEvents.filter((e) => e.kind === 'venue_close')) {
    expect(stored.trades.filter((t) => t.reason === 'venue_close' && t.ts === close.ts).map((t) => t.side)).toEqual(['sell']);
  }

  // The margin level is a column of the series, and the run lists how it was checked.
  await result.getByRole('button', { name: 'Charts' }).click();
  await result.locator('summary', { hasText: 'Equity by bar' }).click();
  await expect(result.getByRole('columnheader', { name: 'Margin level (%)' })).toBeVisible();
  await result.getByRole('button', { name: 'Summary' }).click();
  await expect(result.getByTestId('quant-bar-assumptions').locator('[data-assumption="margin_level_at_bar_low"]')).toHaveCount(1);
});

const REPORT_SECTIONS = ['parameters', 'statistics', 'charts', 'coverage', 'warnings', 'labels'];
const CLAIM = 'Historical simulation — not a forecast';

/** Opens #3's fifth variant again: its inputs read back the stored run, so the result tabs are that run's. */
async function storedVariant(page) {
  const { window, variants } = run.read();
  if (!window || !variants) throw new Error(`${J} #3 stored no fifth variant, so this step has no result to report on`);
  await signIn(page, developer());
  const room = await backtestForm(page, variants.strategy, { ...window, slippage: '5' });
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  await room.getByTestId('quant-backtest-run').click();
  const result = room.getByTestId('quant-bar-result');
  await expect(result).toHaveAttribute('data-run-id', variants.runId);
  return { result, runId: variants.runId, strategy: variants.strategy };
}

test(`${J} #6 presses Print: parameters, statistics, charts and labels on paper with no empty section, under the historical-simulation label`, async ({
  page,
  stepPicture,
}) => {
  const { result, runId } = await storedVariant(page);
  await result.getByRole('button', { name: 'Report' }).click();
  const report = result.getByTestId('quant-report-document');
  await expect(report).toHaveAttribute('data-run-id', runId);
  await expect(result.getByTestId('quant-report-claim')).toHaveText(CLAIM);
  await expect(result.getByTestId('quant-report-claim')).toHaveAttribute('data-simulated', 'true');
  await expect(result.getByTestId('quant-report-claim')).toHaveAttribute('data-live', 'false');
  // Six sections in order, none empty: a print layout has no blank section.
  for (const id of REPORT_SECTIONS) {
    const section = report.getByTestId(`quant-report-section-${id}`);
    await expect(section).toBeVisible();
    expect(await section.getByTestId('quant-report-row').count(), `report section ${id} has no rows`).toBeGreaterThan(0);
  }
  // The statistics are this run's own: its net result matches the Summary tab's.
  await result.getByRole('button', { name: 'Summary' }).click();
  const net = await result.getByTestId('quant-bar-total-net').getAttribute('data-value');
  await result.getByRole('button', { name: 'Report' }).click();
  await expect(report.getByTestId('quant-report-section-statistics')).toContainText(net ?? '<no net>');
  // At svc-quant's own door: the report is this run's, under the label, its six sections in order, each with rows and no
  // blank value, the same rows the screen prints.
  const door = await doorOk('backtest.report', { runId });
  expect([door.runId, door.claimLabel, door.simulated, door.live]).toEqual([runId, CLAIM, true, false]);
  expect(door.sections.map((section) => section.id)).toEqual(REPORT_SECTIONS);
  for (const section of door.sections) {
    expect(section.rows.length, `report section ${section.id}`).toBeGreaterThan(0);
    for (const row of section.rows) expect(row.value.trim(), `${section.id} ${row.name}`).not.toBe('');
    expect(await report.getByTestId(`quant-report-section-${section.id}`).getByTestId('quant-report-row').count()).toBe(
      section.rows.length,
    );
  }
  const { totals } = await doorOk('backtest.result', { runId });
  expect(toUnits(net)).toBe(toUnits(totals.net));
  // On paper the report prints alone: every section shows, the Print button and the app around it do not.
  await page.emulateMedia({ media: 'print' });
  for (const id of REPORT_SECTIONS) await expect(report.getByTestId(`quant-report-section-${id}`)).toBeVisible();
  await expect(result.getByTestId('quant-report-print')).toBeHidden();
  await expect(page.getByTestId('quant-backtest-run')).toBeHidden();
  // The step's screen: the report as it prints, alone, every section filled.
  await stepPicture();
  // Nothing else on the page takes room on paper, so no blank page prints before or after the report, and no section
  // is split across two pages.
  const layout = await page.evaluate(() => {
    const doc = document.querySelector('.quant-report-document');
    const outside = [...document.body.querySelectorAll('*')].filter((el) => !el.contains(doc) && !doc.contains(el));
    return {
      top: doc.getBoundingClientRect().top + window.scrollY,
      height: doc.getBoundingClientRect().height,
      shown: outside
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => `${el.tagName}#${el.id}.${el.className} style="${el.getAttribute('style') ?? ''}" ${el.textContent.slice(0, 60)}`),
      breaks: [...doc.querySelectorAll('section')].map((section) => getComputedStyle(section).breakInside),
    };
  });
  expect(layout.shown, 'nothing outside the report takes room on paper').toEqual([]);
  // No blank page before it: the report starts on the first page (an A4 page holds 1123 CSS pixels less its margins).
  expect(layout.top, 'the report starts on the first page').toBeLessThan(1123 - 48);
  expect(layout.breaks).toEqual(REPORT_SECTIONS.map(() => 'avoid'));
  // Paper-sized pages: the printed file's every page is A4 (595 by 842 points), as the report's page rule sets it.
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  const pages = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
  expect(pages.length, 'the report printed no page').toBeGreaterThan(0);
  // No blank page: at most the pages the report's own height fills (an A4 page holds 1123 CSS pixels less its margins),
  // plus one per section moved whole onto the next page.
  const most = Math.ceil(layout.height / (1123 - 48)) + REPORT_SECTIONS.length - 1;
  expect(pages.length, `the report is ${layout.height}px tall`).toBeLessThanOrEqual(most);
  for (const [x, y, w, h] of pages) {
    expect([x, y, Math.round(w), Math.round(h)]).toEqual([0, 0, 595, 842]);
  }
  await page.emulateMedia({ media: 'screen' });
  // Print opens the browser's print window, which also saves a PDF.
  await page.evaluate(() => {
    window.__printed = 0;
    window.print = () => {
      window.__printed += 1;
    };
  });
  await result.getByTestId('quant-report-print').click();
  expect(await page.evaluate(() => window.__printed)).toBe(1);
});

test(`${J} #7 creates a share link twice, opens it signed out, then revokes it: one active link; the result under its label with no source; revoked, not found; a blank embed list refuses the snippet only`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { result, strategy, runId } = await storedVariant(page);
  await result.getByRole('button', { name: 'Share' }).click();
  const share = result.getByTestId('quant-share');
  const state = share.getByTestId('quant-share-state');
  // A link left active by an earlier try is revoked first, so this step starts from no active link.
  await expect(state).toBeVisible();
  if ((await state.getAttribute('data-active')) === 'true') {
    await share.getByTestId('quant-share-revoke').click();
    await expect(state).toHaveAttribute('data-active', 'false');
  }
  const before = Number(await state.getAttribute('data-links'));
  // Create pressed twice: one link is stored and active, and the address is shown once.
  await share.getByTestId('quant-share-create').dblclick();
  const link = await share.getByTestId('quant-share-link').inputValue();
  expect(link).toMatch(/\/quant\/share\/[^/]+$/);
  await expect(state).toHaveAttribute('data-active', 'true');
  await expect(state).toHaveAttribute('data-links', String(before + 1));
  await expect(share.getByTestId('quant-share-create')).toHaveCount(0);
  // At svc-quant's own door: one more link and it is active. Created again, whether as the same press (the count the
  // screen read) or a later one (the new count), the run answers with that one active link, shows no token again and
  // stores no second link.
  expect(await doorOk('result.share.get', { runId })).toMatchObject({ links: before + 1, active: true });
  for (const seq of [before, before + 1]) {
    const again = await doorOk('result.share.create', { runId, seq }, 'mutation');
    expect(again, `create at seq ${seq}`).toMatchObject({ links: before + 1, active: true, token: null, path: null });
  }
  expect(await doorOk('result.share.get', { runId })).toMatchObject({ links: before + 1, active: true });
  const token = decodeURIComponent(link.split('/').at(-1));
  // Read with no session at all, the link serves the result under its label and nothing that names the account, the
  // strategy, its source or its run.
  const open = await publicRead(token);
  expect(open.status, JSON.stringify(open.body).slice(0, 400)).toBe(200);
  expect([open.data.claimLabel, open.data.simulated, open.data.live, open.data.variantCount]).toEqual([CLAIM, true, false, 5]);
  expect(Object.keys(open.data).sort()).toEqual(
    [
      'charts',
      'checks',
      'claimLabel',
      'costs',
      'coverage',
      'live',
      'metrics',
      'simulated',
      'symbol',
      'totals',
      'variantCount',
      'verdict',
      'warnings',
      'window',
    ].sort(),
  );
  expect(open.data.checks.map((c) => c.name)).toEqual(CHECK_NAMES);
  expect(JSON.stringify(open.data)).not.toContain(developer().email);
  expect(JSON.stringify(open.data)).not.toContain(strategy);
  // The embed code frames that same link by its full address. The site's own frame policy still refuses outside frames,
  // and the room says so rather than promising a frame that would show blank.
  await expect(share.getByTestId('quant-share-embed-code')).toHaveValue(`<iframe src="${link}" title="${CLAIM}"></iframe>`);
  await expect(share.getByTestId('quant-share-embed-blocked')).toContainText('frame policy');

  // A signed-out reader opens the link: the result under its label, with its checks and coverage, and nothing private.
  const visitor = await browser.newContext();
  try {
    const reader = await visitor.newPage();
    await reader.goto(link);
    const shared = reader.getByTestId('quant-shared-document');
    await expect(shared).toBeVisible();
    await expect(reader.getByTestId('quant-shared-claim')).toHaveText(CLAIM);
    await expect(reader.getByTestId('quant-shared-window')).toContainText('BTC/USDT');
    await expect(reader.getByTestId('quant-shared-coverage')).toContainText('Bars read:');
    for (const name of CHECK_NAMES) await expect(shared.getByTestId(`quant-check-${name}`)).toHaveCount(1);
    await expect(reader.getByTestId('quant-shared-variants')).toHaveText('Variants tried on this strategy: 5.');
    const text = await shared.innerText();
    expect(text).not.toContain(developer().email);
    expect(text).not.toContain(strategy);
    expect(text).not.toContain('Fast average');
    // The step's screen: the public page under its label, as the signed-out reader sees it, before the link is revoked.
    await stepPicture(reader);

    // Revoked, the same link reads not found, and the owner's room says so.
    await share.getByTestId('quant-share-revoke').click();
    await expect(share.getByTestId('quant-share-revoked')).toBeVisible();
    await expect(state).toHaveAttribute('data-active', 'false');
    await reader.goto(link);
    await expect(reader.getByTestId('quant-shared-result')).toContainText('This shared result was not found.');
    await expect(reader.getByTestId('quant-shared-document')).toHaveCount(0);
    // At svc-quant's own door: revoked, the token answers not found and the run has no active link.
    const gone = await publicRead(token);
    expect(gone.status, JSON.stringify(gone.body).slice(0, 400)).toBe(404);
    expect(quantRefusalOf(gone.body)).toMatch(/^quant\.share_not_found/);
    expect(await doorOk('result.share.get', { runId })).toMatchObject({ links: before + 1, active: false });

    // A blank embed list refuses the embed snippet only: a new link is still made and opens; no snippet is offered.
    restartWithSetting('quant', 'LOCAL_STACK_QUANT_EMBED_ORIGINS', 'off');
    try {
      const fresh = await storedVariant(page);
      await fresh.result.getByRole('button', { name: 'Share' }).click();
      const blank = fresh.result.getByTestId('quant-share');
      await expect(blank.getByTestId('quant-share-state')).toHaveAttribute('data-active', 'false');
      await blank.getByTestId('quant-share-create').click();
      const refusal = blank.getByTestId('quant-share-embed-refusal');
      await expect(refusal).toHaveAttribute('data-code', 'quant.embed_origins_unset');
      await expect(refusal).toHaveText(
        'Embedding is not available: the list of sites that may show a shared result in a frame is not set. The link still opens.',
      );
      await expect(blank.getByTestId('quant-share-embed-code')).toHaveCount(0);
      const second = await blank.getByTestId('quant-share-link').inputValue();
      expect(second).toMatch(/\/quant\/share\/[^/]+$/);
      expect(second).not.toBe(link);
      await reader.goto(second);
      await expect(reader.getByTestId('quant-shared-claim')).toHaveText(CLAIM);
      // At svc-quant's own door: the second link opens signed out, and the run holds it as its one active link.
      const opened = await publicRead(decodeURIComponent(second.split('/').at(-1)));
      expect(opened.status, JSON.stringify(opened.body).slice(0, 400)).toBe(200);
      expect(opened.data.claimLabel).toBe(CLAIM);
      expect(await doorOk('result.share.get', { runId })).toMatchObject({ links: before + 2, active: true });
      await blank.getByTestId('quant-share-revoke').click();
      await expect(blank.getByTestId('quant-share-state')).toHaveAttribute('data-active', 'false');
      // At svc-quant's own door, with the embed list still blank: a create stores the link and returns its token, and
      // refuses only the snippet by its code. Revoked again, the run ends with no active link.
      const made = await doorOk('result.share.create', { runId, seq: before + 2 }, 'mutation');
      expect(made).toMatchObject({ links: before + 3, active: true, embed: null, embedRefusal: 'quant.embed_origins_unset' });
      expect(made.token).toBeTruthy();
      expect((await publicRead(made.token)).status).toBe(200);
      expect(await doorOk('result.share.revoke', { runId }, 'mutation')).toMatchObject({ links: before + 3, active: false });
    } finally {
      restartWithSetting('quant', 'LOCAL_STACK_QUANT_EMBED_ORIGINS', null);
    }
  } finally {
    await visitor.close();
  }
});

const CHANCE = ['deflated_sharpe', 'random_control', 'late_and_costly'];
const SEARCH = { fast: ['1', '2', '3', '4', '5'], slow: ['2', '3', '4', '5', '6', '7'] };

test(`${J} #8 runs a search of 20 variants and opens the checks panel: the Sharpe deflated for 20 trials beside the raw one, a random-signal control, the run one bar late at double costs, Holm-corrected p-values across strategies, and a failing result reads not distinguishable from chance`, async ({
  page,
  stepPicture,
}) => {
  const { window, variants } = run.read();
  if (!window || !variants) throw new Error(`${J} #3 stored no other strategy's run, so this step has nothing to check together`);
  await signIn(page, developer());
  // A strategy of its own, so the search's 20 variants are its only trials.
  const strategy = 'TEST search strategy';
  await saveSignalStrategy(page, strategy);
  const room = await backtestForm(page, strategy, { ...window, slippage: '5' });
  await room.getByRole('combobox', { name: /^Out-of-sample split/ }).selectOption('1/3');
  const search = room.getByTestId('quant-search');
  await search.getByLabel('Fast averages to try (bars, comma-separated)', { exact: true }).fill(SEARCH.fast.join(', '));
  await search.getByLabel('Slow averages to try (bars, comma-separated)', { exact: true }).fill(SEARCH.slow.join(', '));
  // The owner's maximum shortfall is blank on the stack (#2 reads it so); for this search it is set wide (TEST) and put back
  // as it was right after, so a variant is judged, and one that fails a chance test reads failed, not inconclusive. Each
  // run keeps the criteria it was judged by.
  const criteria = await criteriaDoor(J);
  const before = await criteria.read();
  const found = search.getByTestId('quant-search-result');
  try {
    await criteria.set('oos.maxShortfallPercent', '1000');
    await search.getByTestId('quant-search-run').click();
    await expect(found).toHaveAttribute('data-count', '20', { timeout: 120_000 });
  } finally {
    const was = before.find((row) => row.name === 'oos.maxShortfallPercent');
    await criteria.set('oos.maxShortfallPercent', was?.value ?? null, was?.source !== 'operator');
  }
  const rows = found.getByTestId('quant-search-variant');
  await expect(rows).toHaveCount(20);
  // Every variant counts all 20 trials of the search, not only the ones before it.
  for (const count of await rows.evaluateAll((all) => all.map((row) => row.dataset.count))) expect(count).toBe('20');

  // At svc-quant's own door: each variant is a stored run of its own pair, and each that fails any chance test is
  // failed or inconclusive, never passed, with the reason named; one that fails none carries no such reason.
  const saved = await strategyNamed(strategy);
  const ids = await rows.evaluateAll((all) => all.map((row) => row.dataset.runId));
  // One session reads all 20, so the reads do not sign in 20 times.
  const session = await api(developer());
  const results = [];
  for (const runId of ids) {
    const res = await session.get(`/api/quant/trpc/backtest.result?input=${encodeURIComponent(JSON.stringify({ runId }))}`);
    expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
    results.push(quantDataOf(res.body));
  }
  let failing = null;
  for (const result of results) {
    expect(result.strategyId).toBe(saved.id);
    expect(result.variantCount).toBe(20);
    expect(Number(result.search.fast)).toBeLessThan(Number(result.search.slow));
    const chance = result.checks.filter((c) => CHANCE.includes(c.name));
    expect(chance.map((c) => c.threshold)).toEqual(['0.05', '0.05', '0.05']);
    const fails = chance.some((c) => c.status === 'warning');
    expect(result.verdict.reasons.includes('not_distinguishable_from_chance')).toBe(fails);
    if (fails) expect(result.verdict.status).not.toBe('passed');
    expect(result.verdict.criteria.maxShortfallPercent).toBe('1000');
    if (fails && result.verdict.status === 'failed') failing ??= result;
  }
  expect(failing, 'no judged variant of 20 on the TEST tape failed a chance test, so the reading cannot be shown').toBeTruthy();

  // The failing variant opens in the room: its verdict reads not distinguishable from chance.
  await found
    .locator(`[data-testid="quant-search-variant"][data-run-id="${failing.runId}"]`)
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  const result = room.getByTestId('quant-bar-result');
  await expect(result).toHaveAttribute('data-run-id', failing.runId);
  await expect(room.getByTestId('quant-verdict-status')).toHaveText('Not distinguishable from chance');
  await expect(room.getByTestId('quant-verdict')).toHaveAttribute('data-status', 'failed');
  await expect(room.getByTestId('quant-verdict-reasons').locator('[data-reason="not_distinguishable_from_chance"]')).toHaveCount(1);

  await result.getByRole('button', { name: 'Checks', exact: true }).click();
  const panel = result.getByTestId('quant-bar-checks');
  const check = (name) => panel.getByTestId(`quant-check-${name}`);
  // The Sharpe deflated for the 20 trials, beside the raw one: the raw less what the best of 20 luck-only trials shows.
  const sharpe = check('deflated_sharpe');
  await expect(sharpe).toHaveAttribute('data-trials', '20');
  const [raw, benchmark, deflated] = await Promise.all(
    ['data-rawsharpe', 'data-expectedmaxsharpe', 'data-deflatedsharpe'].map((name) => sharpe.getAttribute(name)),
  );
  expect(Number(benchmark)).toBeGreaterThan(0);
  expect(Math.abs(Number(deflated) - (Number(raw) - Number(benchmark)))).toBeLessThanOrEqual(0.0002);
  await expect(sharpe).toContainText(`Raw Sharpe ${raw} per bar.`);
  await expect(sharpe).toContainText(`so the deflated Sharpe is ${deflated}`);
  // The random-signal control on the same data and costs, with the result against it.
  const control = check('random_control');
  await expect(control).toHaveAttribute('data-controls', '39');
  await expect(control).toHaveAttribute('data-returnpercent', failing.metrics.returns.netPercent.value ?? '');
  const asGood = Number(await control.getAttribute('data-controlsasgood'));
  await expect(control).toHaveAttribute('data-pvalue', ((1 + asGood) / 40).toFixed(4));
  await expect(control).toContainText('39 random-signal controls on the same bars and costs');
  // The result run again one bar late and at double costs.
  const late = check('late_and_costly');
  await expect(late).toHaveAttribute('data-delaybars', String(failing.costs.delayBars + 1));
  await expect(late).toHaveAttribute('data-feebps', String(failing.costs.feeBps * 2));
  await expect(late).toHaveAttribute('data-slippagebps', '10');
  await expect(late).toHaveAttribute('data-stressedreturnpercent', failing.stressRun.returnPercent.value ?? '');
  for (const name of CHANCE) await expect(check(name)).toContainText('Fails above a p-value of 0.05.');

  // Several strategies checked together: this run and #3's, each p-value Holm-corrected for the two.
  const together = result.getByTestId('quant-chance-together');
  await together.locator(`[data-testid="quant-chance-pick"][data-run-id="${variants.runId}"]`).getByRole('checkbox').check();
  await together.getByTestId('quant-chance-run').click();
  const pairs = together.getByTestId('quant-chance-row');
  await expect(pairs).toHaveCount(2);
  await expect(together.getByTestId('quant-chance-max')).toHaveAttribute('data-max', '0.05');
  const read = await pairs.evaluateAll((all) =>
    all.map((row) => ({
      runId: row.dataset.runId,
      p: Number(row.dataset.p),
      holm: Number(row.dataset.holm),
      yes: row.dataset.distinguishable,
    })),
  );
  expect(read.map((row) => row.runId)).toEqual([failing.runId, variants.runId]);
  const [low, high] = read[0].p <= read[1].p ? [read[0], read[1]] : [read[1], read[0]];
  expect(low.holm).toBeCloseTo(Math.min(1, 2 * low.p), 4);
  expect(high.holm).toBeCloseTo(Math.max(low.holm, high.p), 4);
  for (const row of read) expect(row.yes).toBe(String(row.holm <= 0.05));
  // The failing run is not distinguishable from chance together either.
  await expect(pairs.filter({ hasText: failing.runId })).toContainText('Not distinguishable from chance');
  // The step's screen: the checks panel with the deflated Sharpe, the control, the late run and the corrected p-values.
  await stepPicture();

  // At svc-quant's own door: the same two runs checked together give the same corrected p-values.
  const door2 = await doorOk('backtest.chance', { runIds: [failing.runId, variants.runId] });
  expect(door2.rows.map((row) => [row.runId, Number(row.pValue), Number(row.holmPValue)])).toEqual(
    read.map((row) => [row.runId, row.p, row.holm]),
  );
});

test(`${J} #9 backtests a scalping strategy: a notice that fills assumed inside a bar overstate such strategies, and the result run again with fills at the next bar's open beside it`, async ({
  page,
  stepPicture,
}) => {
  const { window } = run.read();
  if (!window) throw new Error(`${J} #1 fixed no window, so this step has nothing to run on`);
  await signIn(page, developer());
  // A scalper: a take profit and a stop loss a hundredth of a percent from the entry, so a 1 minute bar after an entry
  // reaches one of them inside the bar. Every figure is a TEST simulation input.
  const strategy = 'TEST scalping strategy';
  await saveSignalStrategy(page, strategy, undefined, { stopLoss: '0.01', takeProfit: '0.01' });
  const room = await backtestForm(page, strategy, { ...window, slippage: '5' });
  await room.getByTestId('quant-backtest-run').click();
  const result = room.getByTestId('quant-bar-result');
  await expect(result).toBeVisible();
  const runId = await result.getAttribute('data-run-id');

  // At svc-quant's own door: the run filled exits at a stop or target inside a bar, and holds the same run with each of
  // them at the next bar's open instead.
  const stored = await doorOk('backtest.result', { runId });
  const exits = stored.trades.filter((trade) => trade.reason === 'stop_loss' || trade.reason === 'take_profit');
  expect(exits.length, 'the scalper exited at a stop or target on the TEST tape').toBeGreaterThan(0);
  expect(stored.nextOpenRun.insideBarFills).toBeGreaterThan(0);
  expect(stored.nextOpenRun.insideBarFills).toBeLessThanOrEqual(exits.length);
  const named = stored.checks.find((c) => c.name === 'inside_bar_fills');
  expect(named).toMatchObject({
    status: 'warning',
    evidence: {
      insideBarFills: String(stored.nextOpenRun.insideBarFills),
      returnPercent: stored.metrics.returns.netPercent.value,
      nextOpenReturnPercent: stored.nextOpenRun.returnPercent.value,
    },
  });

  // On the screen: the notice, with the run's own return and the next-open run's beside it.
  const notice = result.getByTestId('quant-inside-bar-notice');
  await expect(notice).toHaveAttribute('data-fills', String(stored.nextOpenRun.insideBarFills));
  await expect(notice).toHaveAttribute('data-return', stored.metrics.returns.netPercent.value ?? '');
  await expect(notice).toHaveAttribute('data-next-open-return', stored.nextOpenRun.returnPercent.value ?? '');
  await expect(notice).toContainText('Fills assumed inside a bar overstate grid, martingale and scalping strategies.');
  await expect(notice).toContainText(`it returns ${stored.nextOpenRun.returnPercent.value} %`);
  await result.getByRole('button', { name: 'Checks', exact: true }).click();
  await expect(result.getByTestId('quant-check-inside_bar_fills')).toHaveAttribute('data-status', 'warning');
  await result.getByRole('button', { name: 'Summary', exact: true }).click();
  await expect(notice).toBeVisible();
  await stepPicture();
});
