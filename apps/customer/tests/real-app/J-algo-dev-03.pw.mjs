// World: book
// Market: live
import { test, expect } from './journey.mjs';
import { journeyState, STACK_PORTS } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { tapeWindow } from './tape.mjs';
import { userIdOf } from './copy.mjs';
import { answerAfterNavigation } from './navigation.mjs';
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { inWords } from './quant-words.mjs';

// J-algo-dev-03, in the running app (docs/roadmap/journeys.json): keep strategies organised and stay inside the plan
// limits. One test per step, titled "J-algo-dev-03 #<n>", run in order on one TEST developer who starts signed in,
// verified and with no strategy. Every strategy in Algo dev is simulated; nothing here moves money.
const J = 'J-algo-dev-03';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });

function developer() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

/** Saves a new signal-rules strategy on 1 minute bars of BTC/USDT at version 1. Every figure is a TEST simulation input. */
async function saveSignalStrategy(page, name) {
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
  await builder.getByRole('combobox', { name: /^Size each entry by/ }).selectOption('quantity');
  await builder.getByLabel('Size', { exact: true }).fill('0.01');
  await page.getByRole('button', { name: 'Save to library', exact: true }).click();
  await expect(page.getByTestId('quant-save-state')).toHaveText('Saved as version 1.');
}

/**
 * Whether a block of code reads whole: the start of its first line (its padding corner) lies inside the block's rounded
 * corner, as the browser draws it (a radius larger than half the block is scaled down to fit). A pill's radius cuts the
 * start of every line off. Returns what it measured, so a failure says why.
 */
async function codeCorner(block) {
  return block.evaluate((el) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const r = Math.min(parseFloat(style.borderStartStartRadius) || 0, box.width / 2, box.height / 2);
    const x = parseFloat(style.paddingInlineStart) || 0;
    const y = parseFloat(style.paddingBlockStart) || 0;
    const inside = x >= r || y >= r || (r - x) ** 2 + (r - y) ** 2 <= r ** 2;
    return { inside, radius: r, padding: [x, y] };
  });
}

/** The saved list's row for a strategy, found by its id so a rename does not lose it. */
function rowOf(page, id) {
  return page.getByTestId('quant-strategies').locator(`[data-testid="quant-strategy-row"][data-id="${id}"]`);
}

const FIRST = 'TEST trend strategy';
const RENAMED = 'TEST momentum strategy';
const FOLDER = 'TEST momentum';

test(`${J} #1 opens the strategy list: saved strategies with version and folder; an account with none sees an honest empty state`, async ({
  page,
  stepPicture,
}) => {
  const who = await signUp(page, 'jo');
  await verify(page, who);
  run.reset({ account: who });
  await signIn(page, developer());

  // No strategy yet: the list says so, with no sample row, and offers Studio.
  await page.goto('/quant/strategies');
  const room = page.getByTestId('quant-strategies');
  await expect(room).toContainText('Simulated only.');
  await expect(room.getByText('No strategy is saved on this account.')).toBeVisible();
  await expect(room.getByTestId('quant-strategy-row')).toHaveCount(0);
  await expect(room.getByRole('link', { name: 'Open Studio' })).toHaveAttribute('href', '/quant/studio');
  // The room is one of the Algo dev rooms.
  await expect(page.getByRole('navigation', { name: 'Algo dev rooms' }).getByRole('link', { name: 'Strategies' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Saved in Studio, it is listed with its version and its folder (none yet).
  await saveSignalStrategy(page, FIRST);
  await page.goto('/quant/strategies');
  const row = room.getByTestId('quant-strategy-row');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('quant-strategy-name')).toHaveText(FIRST);
  await expect(row).toHaveAttribute('data-version', '1');
  await expect(row).toContainText('Version 1');
  await expect(row).toContainText('No folder');
  await stepPicture();
  run.write({ strategyId: await row.getAttribute('data-id') });
});

test(`${J} #2 renames a strategy and moves it to a folder: the head changes and no version is added`, async ({ page, stepPicture }) => {
  const { strategyId } = run.read();
  if (!strategyId) throw new Error(`${J} #1 listed no strategy, so this step has nothing to rename`);
  await signIn(page, developer());
  await page.goto('/quant/strategies');
  const row = rowOf(page, strategyId);
  await row.getByRole('button', { name: `Rename or move ${FIRST}` }).click();
  const form = row.getByTestId('quant-organise');
  await form.getByLabel('Strategy name').fill(RENAMED);
  await form.getByLabel('Folder (blank for none)').fill(FOLDER);
  await form.getByLabel('Description').fill('TEST two moving averages');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('quant-strategies-note')).toHaveText('Saved. The name and folder changed; no new version was added.');

  // The head changed: new name, folder and description. The version did not.
  await expect(row.getByTestId('quant-strategy-name')).toHaveText(RENAMED);
  await expect(row).toHaveAttribute('data-folder', FOLDER);
  await expect(row).toHaveAttribute('data-version', '1');
  await expect(row).toContainText('TEST two moving averages');
  // The step's screen: the saved note and the renamed, filed row still at version 1, before the reload clears the note.
  await stepPicture();
  // It is filed: the folder filter shows it, and it survives a reload.
  await page.reload();
  await page
    .getByTestId('quant-strategies')
    .getByRole('combobox', { name: /^Folder/ })
    .selectOption({ label: FOLDER });
  await expect(page.getByTestId('quant-strategy-row')).toHaveCount(1);
  await expect(rowOf(page, strategyId).getByTestId('quant-strategy-name')).toHaveText(RENAMED);
  await expect(rowOf(page, strategyId)).toHaveAttribute('data-version', '1');
});

/** Opens the strategy in Studio, sets its slow average, writes a release note and saves the next version. */
async function saveVersion(page, name, slow, note, version) {
  await page.goto('/quant/studio');
  // Studio keeps the strategy it last saved open on this device; otherwise open it from the library.
  const open = page.getByRole('button', { name: `Open ${name}` });
  await expect(open.or(page.getByText('Open in the form'))).toBeVisible();
  if (await open.isVisible()) await open.click();
  await expect(page.getByLabel('How the strategy trades')).toHaveValue('signal');
  // The form may hold the name it was saved under; keep the strategy's current name.
  await page.getByLabel('Strategy name').fill(name);
  const builder = page.getByTestId('quant-signal-builder');
  await builder.getByLabel('Slow average (bars)').fill(slow);
  await page.getByLabel('Release note for this version (optional)').fill(note);
  await page.getByRole('button', { name: 'Save to library', exact: true }).click();
  await expect(page.getByTestId('quant-save-state')).toHaveText(`Saved as version ${version}.`);
}

test(`${J} #3 edits, saves and writes release notes on two versions, then compares them: both listed with notes and a diff; the code each past run used is shown`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(10 * 60_000);
  const { strategyId } = run.read();
  if (!strategyId) throw new Error(`${J} #1 listed no strategy, so this step has no versions to compare`);
  await signIn(page, developer());

  // Version 2 with its note, then a backtest of it on the TEST tape, then version 3 with its note.
  await saveVersion(page, RENAMED, '3', 'TEST slower exit', 2);
  const window = await tapeWindow(60);
  await page.goto('/quant/backtest');
  const room = page.getByTestId('quant-bar-backtest');
  await room.getByRole('combobox', { name: /^Strategy/ }).selectOption({ label: RENAMED });
  await expect(room.getByTestId('quant-backtest-rules')).toHaveText('Version 2: BTC/USDT, 1m bars.');
  await room.getByLabel('From (UTC)').fill(window.from);
  await room.getByLabel('To (UTC)').fill(window.to);
  await room.getByRole('combobox', { name: /^Fill a signal at/ }).selectOption('next_open');
  await room.getByRole('combobox', { name: /^Fee rate/ }).selectOption('taker');
  await room.getByLabel('Delay (bars)').fill('0');
  await room.getByLabel('Slippage (basis points)').fill('5');
  await room.getByTestId('quant-backtest-run').click();
  const runId = await room.getByTestId('quant-bar-result').getAttribute('data-run-id', { timeout: 120_000 });
  await saveVersion(page, RENAMED, '4', 'TEST slowest exit', 3);

  // The strategy's page: every version with its note, newest first, and the first one without a note.
  await page.goto('/quant/strategies');
  await rowOf(page, strategyId).getByTestId('quant-strategy-name').click();
  const versions = page.getByTestId('quant-versions');
  await expect(versions).toHaveAttribute('data-strategy-id', strategyId);
  const rows = versions.getByTestId('quant-version-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute('data-version', '3');
  await expect(rows.nth(0).getByTestId('quant-version-note')).toHaveText('TEST slowest exit');
  await expect(rows.nth(1).getByTestId('quant-version-note')).toHaveText('TEST slower exit');
  await expect(rows.nth(2).getByTestId('quant-version-note')).toHaveText('No note');

  // Version 2 against version 3: the slow average is the changed line, removed and added.
  await versions.getByRole('checkbox', { name: 'Compare version 2' }).check();
  await versions.getByRole('checkbox', { name: 'Compare version 3' }).check();
  const diff = versions.getByTestId('quant-diff');
  await expect(diff).toHaveAttribute('data-from', '2');
  await expect(diff).toHaveAttribute('data-to', '3');
  const rules = diff.getByTestId('quant-diff-rules');
  await expect(rules.locator('[data-op="removed"]').filter({ hasText: '"slow": "3"' })).toHaveCount(1);
  await expect(rules.locator('[data-op="added"]').filter({ hasText: '"slow": "4"' })).toHaveCount(1);

  // The run ran version 2, and its code is that version's source, read only.
  const ran = versions.locator(`[data-testid="quant-strategy-run"][data-run-id="${runId}"]`);
  await expect(ran).toHaveAttribute('data-version', '2');
  await ran.getByRole('button', { name: 'Show the code (version 2)' }).click();
  const code = versions.getByTestId('quant-run-code');
  await expect(code).toHaveAttribute('data-version', '2');
  // Version 2's own source: its slow average is 3 bars (saved above), not version 3's 4.
  const source = code.getByTestId('quant-version-source');
  await expect(source).toHaveAttribute('data-version', '2');
  await expect(source).toContainText('const closes = bars("BTC/USDT", "1m").close;');
  await expect(source).toContainText(/const slow = \w+\(closes, 3\);/);
  await expect(source).not.toContainText(/const slow = \w+\(closes, 4\);/);
  await expect(code.locator('textarea, [contenteditable="true"]')).toHaveCount(0);
  // Both blocks of code read whole: the diff's rules and the run's source keep the start of each line inside their corner.
  expect(await codeCorner(rules.locator('pre'))).toMatchObject({ inside: true });
  expect(await codeCorner(source.locator('pre'))).toMatchObject({ inside: true });
  await stepPicture();
});

/** A TEST starter template through the operator's publish door, as the founder console calls it. */
/** `founders` is the journey's founders fixture (journey.mjs), whose approver sessions sign in once for this file. */
async function publishTemplate(founders, input) {
  const { ctx, sessions } = await founders.ops();
  // The operator write scope, as svc-trade's admin doors take it; a plain founder session is an ordinary user.
  const res = await ctx.edge.mutate('quant', 'ops.template.publish', input, await sessions.a.tradeOpsToken());
  if (!res.json?.result?.data?.version) throw new Error(`template publish refused: ${res.status} ${res.text.slice(0, 300)}`);
  return res.json.result.data;
}

const SOURCE_TEMPLATE = {
  id: 'test-source-view',
  name: 'TEST source view cross',
  description: 'Buys when a fast average crosses above a slow one and sells when it crosses back below.',
  rules: {
    symbol: 'BTC/USDT',
    barSize: '1h',
    signal: { kind: 'ma_cross', average: 'sma', fast: '', slow: '' },
    sizing: { kind: 'quantity', value: '' },
    exit: { stopLossPercent: '', takeProfitPercent: '' },
  },
  reason: 'LOCAL TEST journey template',
};

test(`${J} #4 opens a built-in template version and its source: readable and not editable; with no template published the list says none is published`, async ({
  page,
  founders,
  stepPicture,
}, testInfo) => {
  // Two TEST versions, one key each, so a second run replays them instead of stacking more.
  const first = await publishTemplate(founders, {
    ...SOURCE_TEMPLATE,
    releaseNote: 'LOCAL TEST first version.',
    idempotencyKey: 'journey:J-algo-dev-03:test-source-view:v1',
  });
  const second = await publishTemplate(founders, {
    ...SOURCE_TEMPLATE,
    rules: { ...SOURCE_TEMPLATE.rules, signal: { ...SOURCE_TEMPLATE.rules.signal, average: 'ema' } },
    releaseNote: 'LOCAL TEST uses an exponential average.',
    idempotencyKey: 'journey:J-algo-dev-03:test-source-view:v2',
  });
  expect(second.version).toBeGreaterThan(first.version);

  await signIn(page, developer());
  await page.goto('/quant/studio');
  const templates = page.getByTestId('quant-templates');
  const formName = await page.getByLabel('Strategy name').inputValue();
  await templates.getByRole('button', { name: `View the source of ${SOURCE_TEMPLATE.name}` }).click();
  const view = templates.getByTestId('quant-template-view');
  const source = view.getByTestId('quant-template-source');

  // The newest version opens first, readable: the generated source with every number a named blank, never a value.
  await expect(source).toHaveAttribute('data-version', String(second.version));
  await expect(view.getByTestId('quant-template-source-note')).toHaveText('LOCAL TEST uses an exponential average.');
  await expect(source).toContainText('const fast = ema(closes, /* signal.fast: blank, you set it after Use */);');
  await expect(source).toContainText('const slow = ema(closes, /* signal.slow: blank, you set it after Use */);');
  await expect(source).toContainText('oms.buy("BTC/USDT", size.quantity(/* sizing.value: blank, you set it after Use */));');
  await expect(source).toContainText('// Optional, blank in the template: exit.stopLossPercent, exit.takeProfitPercent.');
  expect(await source.innerText()).not.toMatch(/\(closes, \d/);

  // An older version reads with its own source.
  await view.getByLabel('Version to read').selectOption(String(first.version));
  await expect(source).toHaveAttribute('data-version', String(first.version));
  await expect(view.getByTestId('quant-template-source-note')).toHaveText('LOCAL TEST first version.');
  await expect(source).toContainText('const fast = sma(closes, /* signal.fast: blank, you set it after Use */);');

  // Not editable: no field in the view but the version picker, and typing into the source changes nothing.
  await expect(view.locator('input, textarea, [contenteditable]:not([contenteditable="false"])')).toHaveCount(0);
  expect(await source.evaluate((node) => [node.tagName, node.isContentEditable])).toEqual(['PRE', false]);
  const before = await source.innerText();
  await source.click();
  await page.keyboard.type('oms.buy("BTC/USDT", 1)');
  await expect(source).toHaveText(before);
  // Reading the source put nothing in the form.
  await expect(page.getByLabel('Strategy name')).toHaveValue(formName);
  await expect(page.getByTestId('quant-template-used')).toHaveCount(0);
  // The step's screen: the template's source, read only, before every template is withdrawn and restored.
  await stepPicture();

  // With no template published, the list says so. The operator withdraws every listed template, so the service itself
  // answers with none; then each is restored with its versions, so the steps and journeys after this one find them.
  const templateList = (r) => r.url().includes('/api/quant/trpc/template.list') && r.ok();
  const served = (await (await answerAfterNavigation(page, templateList, () => page.reload())).json()).result.data;
  expect(served.nextCursor, 'every listed template is on the first page the list reads').toBeNull();
  const ids = served.templates.map((row) => row.id);
  expect(ids).toContain(SOURCE_TEMPLATE.id);
  // One key per attempt: a retry withdraws again rather than replaying this attempt's withdraw after its restore.
  const attempt = `${process.env.JOURNEY_RUN_ID ?? Date.now()}:${testInfo.retry}`;
  try {
    for (const id of ids) await setTemplateListed(founders, id, false, attempt);
    const none = (await (await answerAfterNavigation(page, templateList, () => page.reload())).json()).result.data;
    expect(none).toEqual({ templates: [], nextCursor: null });
    await expect(templates).toContainText('No template is published.');
    await expect(templates.getByRole('button', { name: /^View the source of / })).toHaveCount(0);
  } finally {
    for (const id of ids) await setTemplateListed(founders, id, true, attempt);
  }
  await page.reload();
  await expect(templates.getByRole('button', { name: `View the source of ${SOURCE_TEMPLATE.name}` })).toBeVisible();
  await expect(templates).not.toContainText('No template is published.');
});

/** Withdraws a starter template from the list or restores it, through the operator's door, as the founder console calls it. */
async function setTemplateListed(founders, id, listed, attempt) {
  const { ctx, sessions } = await founders.ops();
  const input = {
    id,
    listed,
    reason: `LOCAL TEST ${J} #4 ${listed ? 'restores' : 'withdraws'} the starter templates`,
    idempotencyKey: `journey:${J}:listing:${id}:${listed ? 'restore' : 'withdraw'}:${attempt}`.slice(0, 128),
  };
  const res = await ctx.edge.mutate('quant', 'ops.template.listing', input, await sessions.a.tradeOpsToken());
  if (res.json?.result?.data?.listed !== listed) throw new Error(`template listing refused: ${res.status} ${res.text.slice(0, 300)}`);
}

/**
 * Every version row on the strategy's own page, newest first, each as the page shows it: number, name, saved minute and
 * release note. `count` is how many the page must list before they are read.
 */
async function versionRows(page, strategyId, count) {
  await page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`);
  const versions = page.getByTestId('quant-versions');
  await expect(versions).toHaveAttribute('data-strategy-id', strategyId);
  const rows = versions.getByTestId('quant-version-row');
  await expect(rows).toHaveCount(count);
  return rows.evaluateAll((trs) =>
    trs.map((tr) => ({
      version: tr.getAttribute('data-version'),
      cells: [...tr.querySelectorAll('td')].slice(1, 5).map((td) => td.textContent.trim()),
    })),
  );
}

test(`${J} #5 deletes a strategy then restores it from the recycle bin: it moves out with its versions and returns with the same versions`, async ({
  page,
  stepPicture,
}) => {
  const { strategyId } = run.read();
  if (!strategyId) throw new Error(`${J} #1 listed no strategy, so this step has nothing to delete`);
  await signIn(page, developer());
  // The versions it has now (#3 adds two, each with its note), read from its own page, so the restore is checked against them.
  await page.goto('/quant/strategies');
  const version = await rowOf(page, strategyId).getAttribute('data-version');
  expect(version).toMatch(/^[1-9]\d*$/);
  const before = await versionRows(page, strategyId, Number(version));
  expect(before.map((row) => row.version)).toEqual(Array.from({ length: Number(version) }, (_, i) => String(Number(version) - i)));
  expect(before.map((row) => row.cells[3])).toEqual(['TEST slowest exit', 'TEST slower exit', 'No note']);

  await page.goto('/quant/strategies');
  const room = page.getByTestId('quant-strategies');
  await rowOf(page, strategyId)
    .getByRole('button', { name: `Delete ${RENAMED}` })
    .click();
  await expect(page.getByTestId('quant-strategies-note')).toHaveText(
    `${RENAMED} moved to the recycle bin with every version, up to version ${version}.`,
  );
  await expect(rowOf(page, strategyId)).toHaveCount(0);
  await expect(room.getByText('No strategy is saved on this account.')).toBeVisible();

  // In the recycle bin with its version and folder; the tab is in the address, so a reload keeps it.
  await room.getByRole('button', { name: 'Recycle bin' }).click();
  await expect(page).toHaveURL(/[?&]tab=bin\b/);
  await page.reload();
  const binned = room.locator(`[data-testid="quant-bin-row"][data-id="${strategyId}"]`);
  await expect(binned).toHaveAttribute('data-version', version ?? '');
  await expect(binned).toContainText(RENAMED);
  await expect(binned).toContainText(FOLDER);

  // Its versions moved out with it: its own page gets the service's not-found answer and lists no version.
  const studioGet = (r) => r.url().includes('/api/quant/trpc/studio.get');
  const gone = await answerAfterNavigation(page, studioGet, () => page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`));
  expect(gone.status()).toBe(404);
  expect(await gone.text()).toContain('strategy not found');
  await expect(page.getByTestId('quant-version-row')).toHaveCount(0);
  await page.goto('/quant/strategies?tab=bin');

  // Restored, it is back in the list with the same version, name and folder, and the bin is empty.
  await binned.getByRole('button', { name: `Restore ${RENAMED}` }).click();
  await expect(page.getByTestId('quant-strategies-note')).toHaveText(`${RENAMED} is back with every version, up to version ${version}.`);
  await expect(room.getByText('The recycle bin is empty.')).toBeVisible();
  await room.getByRole('button', { name: 'Saved' }).click();
  const back = rowOf(page, strategyId);
  await expect(back.getByTestId('quant-strategy-name')).toHaveText(RENAMED);
  await expect(back).toHaveAttribute('data-version', version ?? '');
  await expect(back).toHaveAttribute('data-folder', FOLDER);
  // The same versions: every one, each with its number, name, saved minute and note as before the delete.
  expect(await versionRows(page, strategyId, before.length)).toEqual(before);
  await stepPicture();
});

/** The ids of the strategy's stored runs, as its page lists them: #3 ran one, so the list has loaded once a row shows. */
async function storedRuns(page, strategyId) {
  await page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`);
  const versions = page.getByTestId('quant-versions');
  await expect(versions).toHaveAttribute('data-strategy-id', strategyId);
  await expect(versions.getByTestId('quant-strategy-run').first(), `${J} #3 ran a backtest of this strategy`).toBeVisible();
  return versions.getByTestId('quant-strategy-run').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-run-id')));
}

/** The operator's quota door (AL-limits-01), as the founder console calls it, with the stack's TEST founder. */
async function quotaDoor(founders) {
  const { ctx, sessions } = await founders.ops();
  const token = await sessions.a.tradeOpsToken();
  const data = (res, what) => {
    const got = res.json?.result?.data;
    if (!got) throw new Error(`${what} refused: ${res.status} ${res.text.slice(0, 300)}`);
    return got;
  };
  return {
    async profile(profile) {
      return data(await ctx.edge.query('quant', 'ops.quota.profile', { profile }, token), 'ops.quota.profile');
    },
    /** Sets every limit of a TEST profile, one keyed write each, with a reason for the audit row. */
    async plan(profile, limits) {
      for (const [resource, limit] of Object.entries(limits)) {
        data(
          await ctx.edge.mutate(
            'quant',
            'ops.quota.set',
            {
              profile,
              resource,
              limit,
              reason: `LOCAL TEST ${J}`,
              idempotencyKey: `quant.quota:${profile}:${resource}:${limit ?? 'blank'}`,
            },
            token,
          ),
          'ops.quota.set',
        );
      }
    },
    /** Publishes or withdraws a TEST profile's tier, keyed by what it writes, with a reason for the audit row. */
    async tier(profile, { dataFreshnessSeconds, priorityClass, published }) {
      data(
        await ctx.edge.mutate(
          'quant',
          'ops.quota.tier',
          {
            profile,
            dataFreshnessSeconds,
            priorityClass,
            published,
            reason: `LOCAL TEST ${J}`,
            idempotencyKey: `quant.tier:${profile}:${dataFreshnessSeconds}:${priorityClass}:${published}:try${test.info().retry}`,
          },
          token,
        ),
        'ops.quota.tier',
      );
    },
    async assign(accountId, profile) {
      data(
        await ctx.edge.mutate(
          'quant',
          'ops.quota.assign',
          { accountId, profile, reason: `LOCAL TEST ${J}`, idempotencyKey: `quant.quota.assign:${accountId}:${profile}` },
          token,
        ),
        'ops.quota.assign',
      );
    },
  };
}

/** A TEST profile's name for this run, so a second run of the journey starts from its own rows. */
const planName = (what) => `TEST ${what} ${process.env.JOURNEY_RUN_ID ?? 'local'}`.slice(0, 80);

/** Every limit roomy except those given: a step proves one limit and meets no other. */
const ROOMY = {
  strategies: '50',
  versions: '50',
  concurrent_runs: '10',
  paper_runs: '50',
  runs: '50',
  log_lines: '100000',
  storage: '100000000',
  collaborators: '5',
  notifications: '100',
};

/** Starts a paper run of the newest version from the strategy's page, on our exchange's own prices. */
async function startPaper(page) {
  const paper = page.getByTestId('quant-paper');
  await paper.getByRole('button', { name: 'Start a paper run' }).click();
  const form = paper.getByTestId('quant-paper-start');
  await form.getByLabel('Starting cash (simulated)').fill('1000');
  await form.getByRole('combobox', { name: /^Price data/ }).selectOption('own_venue');
  await form.getByRole('combobox', { name: /^Fee rate/ }).selectOption('taker');
  await form.getByLabel('Slippage (basis points)').fill('5');
  await form.getByLabel('Delay (bars)').fill('0');
  await form.getByRole('button', { name: 'Start', exact: true }).click();
  return form;
}

test(`${J} #6 starts a fourth concurrent run when the plan allows three: a refusal naming the resource with its used and allowed counts; zero refuses every create; unset reads "not set"`, async ({
  page,
  founders,
  stepPicture,
}) => {
  test.setTimeout(10 * 60_000);
  // A second TEST developer with one saved strategy: its paper runs are stored runs too, so the first developer's counts
  // (#7, #9) stay this journey's own.
  const second = await signUp(page, 'jq');
  await verify(page, second);
  await signIn(page, second);
  await saveSignalStrategy(page, 'TEST paper strategy');
  await page.goto('/quant/strategies');
  const strategyId = await page.getByTestId('quant-strategy-row').first().getAttribute('data-id');
  expect(strategyId).toBeTruthy();
  const door = await quotaDoor(founders);
  const userId = await userIdOf(second);
  const three = planName('three concurrent runs');
  await door.plan(three, { ...ROOMY, concurrent_runs: '3' });
  await door.assign(userId, three);

  // Three paper runs keep running at once.
  await page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`);
  const paper = page.getByTestId('quant-paper');
  for (let n = 1; n <= 3; n += 1) {
    await startPaper(page);
    await expect(paper.getByTestId('quant-paper-note')).toHaveText('Version 1 is running on paper.');
    await expect(paper.locator('[data-testid="quant-paper-run"][data-state="running"]')).toHaveCount(n);
  }

  // The fourth is refused, naming concurrent runs with 3 used of 3 allowed, and starts nothing.
  const form = await startPaper(page);
  const refusal = form.getByTestId('quant-quota-refusal');
  await expect(refusal).toHaveAttribute('data-resource', 'concurrent_runs');
  await expect(refusal).toHaveAttribute('data-kind', 'exceeded');
  await expect(refusal).toContainText('Your plan allows 3 concurrent runs: 3 used of 3 allowed. Nothing was added.');
  // The step's screen: the refusal under the paper run form, before the reload and the zero and unset limits.
  await stepPicture();
  await page.reload();
  await expect(paper.getByTestId('quant-paper-run')).toHaveCount(3);
  await expect(paper.locator('[data-testid="quant-paper-run"][data-state="running"]')).toHaveCount(3);
  await page.goto('/quant/strategies');
  const concurrent = page.getByTestId('quant-usage').locator('[data-resource="concurrent_runs"]');
  await expect(concurrent).toHaveAttribute('data-used', '3');
  await expect(concurrent).toHaveAttribute('data-limit', '3');

  // Stopped, the three no longer run; a limit of zero then refuses every start, with none running.
  await page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`);
  for (let left = 3; left > 0; left -= 1) {
    await paper
      .locator('[data-testid="quant-paper-run"][data-state="running"]')
      .first()
      .getByRole('button', { name: /^Stop the paper run/ })
      .click();
    await expect(paper.locator('[data-testid="quant-paper-run"][data-state="running"]')).toHaveCount(left - 1);
  }
  await expect(paper.locator('[data-testid="quant-paper-run"][data-state="stopped"]')).toHaveCount(3);
  const zero = planName('zero concurrent runs');
  await door.plan(zero, { ...ROOMY, concurrent_runs: '0' });
  await door.assign(userId, zero);
  const atZero = (await startPaper(page)).getByTestId('quant-quota-refusal');
  await expect(atZero).toHaveAttribute('data-resource', 'concurrent_runs');
  await expect(atZero).toContainText('Your plan allows 0 concurrent runs: 0 used of 0 allowed. Nothing was added.');
  await page.reload();
  await expect(paper.getByTestId('quant-paper-run')).toHaveCount(3);

  // With the limit unset, the usage view reads "not set" and a start is refused by name.
  const unset = planName('unset concurrent runs');
  await door.plan(unset, { ...ROOMY, concurrent_runs: null });
  await door.assign(userId, unset);
  await page.goto('/quant/strategies');
  await expect(concurrent).toHaveAttribute('data-limit', '');
  await expect(concurrent.locator('td').nth(1)).toHaveText('not set');
  await page.goto(`/quant/strategies/${encodeURIComponent(strategyId)}`);
  const atUnset = (await startPaper(page)).getByTestId('quant-quota-refusal');
  await expect(atUnset).toHaveAttribute('data-kind', 'unset');
  await expect(atUnset).toContainText(
    "Your plan's limit for concurrent runs is not set, so nothing of that kind can be added. Nothing was added.",
  );
  await page.reload();
  await expect(paper.getByTestId('quant-paper-run')).toHaveCount(3);
});

test(`${J} #7 opens the usage view: counts for strategies, runs, storage and collaborators against the plan`, async ({
  page,
  founders,
  stepPicture,
}) => {
  const { strategyId } = run.read();
  if (!strategyId) throw new Error(`${J} #1 listed no strategy, so this step has nothing to count`);
  await signIn(page, developer());

  // What the account holds, read from its own pages: the saved list and the strategy's runs.
  const ran = (await storedRuns(page, strategyId)).length;
  await page.goto('/quant/strategies');
  // The list has loaded once this journey's strategy is in it; then every saved row is counted.
  await expect(rowOf(page, strategyId)).toBeVisible();
  const saved = await page.getByTestId('quant-strategy-row').count();

  // The usage view names the plan that applies and counts each resource against that plan's stored limit.
  const usage = page.getByTestId('quant-usage');
  await expect(usage).toBeVisible();
  await expect(usage).toHaveAttribute('aria-label', 'Usage and plan limits');
  await expect(page.getByRole('heading', { name: 'Usage and plan limits' })).toBeVisible();
  // The plan named is the one this account is assigned in svc-quant's own rows, else the stack's TEST default plan.
  const accountId = await userIdOf(developer());
  const assigned = await quantDb(
    async (sql) => (await sql`SELECT profile FROM quant.quota_assignments WHERE account_id = ${accountId}`)[0]?.profile ?? null,
  );
  const { profileEnvFor } = await import('../../../../tooling/scripts/owner-settings.mjs');
  const profile = assigned ?? profileEnvFor('quant', 'dev').QUANT_DEFAULT_QUOTA_PROFILE;
  expect(profile, 'a plan applies to this account').toBeTruthy();
  const plan = usage.getByTestId('quant-usage-plan');
  await expect(plan).toHaveAttribute('data-profile', profile);
  await expect(plan).toHaveAttribute('data-source', assigned ? 'assigned' : 'default');
  await expect(plan).toHaveText(`Plan: ${profile}`);
  const stored = Object.fromEntries((await (await quotaDoor(founders)).profile(profile)).limits.map((row) => [row.resource, row.limit]));

  const row = (resource) => usage.locator(`[data-resource="${resource}"]`);
  const expected = { strategies: String(saved), runs: String(ran), collaborators: '0' };
  for (const [resource, label] of [
    ['strategies', 'Saved strategies'],
    ['runs', 'Stored runs'],
    ['storage', 'Code and result storage'],
    ['collaborators', 'Collaborators per strategy'],
  ]) {
    await expect(row(resource)).toHaveCount(1);
    await expect(row(resource).getByRole('rowheader')).toHaveText(label);
    if (expected[resource]) await expect(row(resource)).toHaveAttribute('data-used', expected[resource]);
    // Against the plan: the limit shown is the one the plan stores, or "not set" when it is blank.
    const limit = stored[resource] ?? null;
    await expect(row(resource)).toHaveAttribute('data-limit', limit ?? '');
    // In words: storage's bytes in KB or MB, a count with its thousands grouped.
    const unit = resource === 'storage' ? 'bytes' : 'count';
    await expect(row(resource).locator('td').nth(1)).toHaveText(limit === null ? 'not set' : inWords(limit, unit));
  }
  // Storage is the bytes of the source of every version this account keeps (the recycle bin's too) and of every stored
  // run's result, each row read from svc-quant's own tables and measured here in UTF-8 bytes.
  const bytes = await quantDb(async (sql) => {
    const sources = await sql`SELECT v.source FROM quant.strategy_versions v JOIN quant.strategies s ON s.id = v.strategy_id
      WHERE s.account_id = ${accountId}`;
    const results = await sql`SELECT r.result::text AS result FROM quant.runs r WHERE r.user_id = ${accountId}`;
    expect(sources.length, `${J} #1 to #5 stored versions for this account`).toBeGreaterThan(0);
    expect(results.length, `${J} #3 stored a run for this account`).toBeGreaterThan(0);
    const size = (text) => (text == null ? 0 : Buffer.byteLength(text, 'utf8'));
    return sources.reduce((sum, r) => sum + size(r.source), 0) + results.reduce((sum, r) => sum + size(r.result), 0);
  });
  expect(bytes).toBeGreaterThan(0);
  await expect(row('storage')).toHaveAttribute('data-used', String(bytes));
  await expect(row('storage').locator('td').first()).toHaveText(inWords(String(bytes), 'bytes'));
  await stepPicture();
});

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** One read on svc-quant's own database role on the stack (loopback, the marker's postgres port, the stack's secret). */
async function quantDb(read) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const postgres = createRequire(nodePath.join(REPO, 'services', 'svc-quant', 'package.json'))('postgres');
  const port = ctx.marker.ports.postgres ?? STACK_PORTS.postgres;
  const sql = postgres(`postgres://svc_quant:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${port}/intafaced_local_test`, {
    max: 1,
    onnotice: () => {},
  });
  try {
    return await read(sql);
  } finally {
    await sql.end();
  }
}

test(`${J} #8 chooses a plan with more data freshness or execution priority: the plan page shows what each tier changes; with no tier published it says so`, async ({
  page,
  founders,
  stepPicture,
}) => {
  await signIn(page, developer());
  const door = await quotaDoor(founders);
  const tiers = page.getByTestId('quant-plan-tiers');
  const empty = tiers.getByTestId('quant-plan-tiers-empty');

  // With no tier published, the plan page says so and offers nothing to choose.
  await page.goto('/quant/strategies');
  await expect(tiers).toHaveAttribute('aria-label', 'Plan tiers');
  await expect(empty).toHaveText('No plan tier is published, so there is no other plan to choose.');
  await expect(tiers.getByRole('button', { name: /^Choose / })).toHaveCount(0);

  // Two TEST tiers on their own TEST profiles: one with fresher data, one with a higher execution priority class.
  const fresher = planName('fresher data');
  const sooner = planName('execution priority');
  await door.plan(fresher, { ...ROOMY, concurrent_runs: '6' });
  await door.plan(sooner, ROOMY);
  try {
    await door.tier(fresher, { dataFreshnessSeconds: '0', priorityClass: '1', published: true });
    await door.tier(sooner, { dataFreshnessSeconds: '60', priorityClass: '5', published: true });
    await page.reload();
    await expect(empty).toHaveCount(0);

    // The plan page shows, for each tier, what it changes: freshness, priority class and every limit of its profile.
    const cell = (row, tier) => tiers.locator(`tr[data-row="${row}"] td[data-tier="${tier}"]`);
    await expect(tiers.getByRole('columnheader', { name: fresher })).toBeVisible();
    await expect(tiers.getByRole('columnheader', { name: sooner })).toBeVisible();
    await expect(tiers.locator('tr[data-row="freshness"] th')).toHaveText('Data freshness');
    await expect(cell('freshness', fresher)).toHaveText('As the exchange publishes it');
    await expect(cell('freshness', sooner)).toHaveText('60 seconds behind the exchange');
    await expect(tiers.locator('tr[data-row="priority"] th')).toHaveText('Execution priority class');
    await expect(cell('priority', fresher)).toHaveText('Class 1 (a higher class starts first)');
    await expect(cell('priority', sooner)).toHaveText('Class 5 (a higher class starts first)');
    for (const [resource, limit] of Object.entries(ROOMY)) {
      await expect(cell(resource, sooner)).toHaveText(limit);
      await expect(cell(resource, fresher)).toHaveText(resource === 'concurrent_runs' ? '6' : limit);
    }

    // Choosing the fresher tier names what it changes against the developer's plan, which is no published tier.
    const plan = await page.getByTestId('quant-usage-plan').getAttribute('data-profile');
    expect(plan, 'a plan applies to this account').toBeTruthy();
    await tiers.getByRole('button', { name: `Choose ${fresher}` }).click();
    const choice = page.getByTestId('quant-plan-choice');
    await expect(choice).toHaveAttribute('data-tier', fresher);
    await expect(choice.locator('p').first()).toHaveText(`${fresher} against your plan, ${plan}`);
    await expect(choice.locator('li[data-row="freshness"]')).toHaveText(
      'Data freshness: not set now, As the exchange publishes it on this tier',
    );
    await expect(choice.locator('li[data-row="priority"]')).toHaveText(
      'Execution priority class: not set now, Class 1 (a higher class starts first) on this tier',
    );
    await expect(choice).toContainText('Moving to a tier is not open on this page: an operator assigns the plan.');

    // Choosing the other tier shows its higher priority class instead.
    await tiers.getByRole('button', { name: `Choose ${sooner}` }).click();
    await expect(choice).toHaveAttribute('data-tier', sooner);
    await expect(choice.locator('li[data-row="priority"]')).toHaveText(
      'Execution priority class: not set now, Class 5 (a higher class starts first) on this tier',
    );
    // The step's screen: both tiers side by side with what each changes, before they are withdrawn again.
    await stepPicture();
  } finally {
    // Put the world back: both tiers withdrawn, so the next file's plan page lists none.
    await door.tier(fresher, { dataFreshnessSeconds: '0', priorityClass: '1', published: false });
    await door.tier(sooner, { dataFreshnessSeconds: '60', priorityClass: '5', published: false });
  }
  await page.reload();
  await expect(empty).toBeVisible();
});

/** Runs a bar backtest of the renamed strategy's newest version on the TEST tape, slipping by `slippage` basis points. */
async function startBacktest(page, slippage) {
  const window = await tapeWindow(60);
  await page.goto('/quant/backtest');
  const room = page.getByTestId('quant-bar-backtest');
  await room.getByRole('combobox', { name: /^Strategy/ }).selectOption({ label: RENAMED });
  await room.getByLabel('From (UTC)').fill(window.from);
  await room.getByLabel('To (UTC)').fill(window.to);
  await room.getByRole('combobox', { name: /^Fill a signal at/ }).selectOption('next_open');
  await room.getByRole('combobox', { name: /^Fee rate/ }).selectOption('taker');
  await room.getByLabel('Delay (bars)').fill('0');
  await room.getByLabel('Slippage (basis points)').fill(String(slippage));
  await room.getByTestId('quant-backtest-run').click();
  return room;
}

test(`${J} #9 starts a fourth run when the plan allows three stored runs: a refusal naming stored runs with 3 used of 3 allowed; the stored runs are unchanged`, async ({
  page,
  founders,
  stepPicture,
}) => {
  test.setTimeout(10 * 60_000);
  const { strategyId } = run.read();
  if (!strategyId) throw new Error(`${J} #1 listed no strategy, so this step has nothing to run`);
  // The operator puts this developer on a TEST plan that allows three stored runs and is roomy for everything else.
  const profile = planName('three stored runs');
  const door = await quotaDoor(founders);
  await door.plan(profile, { ...ROOMY, runs: '3' });
  await door.assign(await userIdOf(developer()), profile);
  await signIn(page, developer());

  // Up to three stored runs: this strategy's runs from earlier steps, then new backtests (each a new run key).
  let slippage = 6;
  for (let held = (await storedRuns(page, strategyId)).length; held < 3; held += 1, slippage += 1) {
    const room = await startBacktest(page, slippage);
    await expect(room.getByTestId('quant-bar-result')).toHaveAttribute('data-run-id', /\S/, { timeout: 120_000 });
  }
  const before = await storedRuns(page, strategyId);
  expect(before).toHaveLength(3);
  await page.goto('/quant/strategies');
  const runsRow = page.getByTestId('quant-usage').locator('[data-resource="runs"]');
  await expect(runsRow).toHaveAttribute('data-used', '3');
  await expect(runsRow).toHaveAttribute('data-limit', '3');

  // The fourth is refused by the plan, naming stored runs with 3 used of 3 allowed.
  const room = await startBacktest(page, slippage);
  const refusal = room.getByTestId('quant-quota-refusal');
  await expect(refusal).toHaveAttribute('data-resource', 'runs', { timeout: 120_000 });
  await expect(refusal).toHaveAttribute('data-kind', 'exceeded');
  await expect(refusal).toContainText('Your plan allows 3 stored runs: 3 used of 3 allowed. Nothing was added.');
  await expect(room.getByTestId('quant-bar-result')).toHaveCount(0);
  // The step's screen: the backtest room showing the refusal, before the test goes on to check the stored runs.
  await stepPicture();

  // The stored runs are unchanged: the same three, and the usage view still counts three.
  expect(await storedRuns(page, strategyId)).toEqual(before);
  await page.goto('/quant/strategies');
  await expect(runsRow).toHaveAttribute('data-used', '3');
});
