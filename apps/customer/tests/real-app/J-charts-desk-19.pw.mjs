// World: market, stack
// Market: live
import { test, expect } from './journey.mjs';
import { ADMIN } from './admin.mjs';
import { EDGE } from './stack.mjs';
import { twoPerson } from '../../../../tooling/scripts/local-test-gates.mjs';

// J-charts-desk-19 "I look up a customer's alerts and layouts, control a feed source, and export the audit", in the
// founder console (apps/admin) against the running stack. One test per step, titled "J-charts-desk-19 #<n>".
// The operator who proposes and applies is founder A; the second person who approves is founder B. Each step's effect is
// checked against a source read on its own: svc-trade's public candle read for what a chart feed state really does,
// identity's approval for who approved, and the trade operator audit for the record.
//
// #2 and #3 change one market's chart feed (IFC/USDT, the market the fewest journeys chart). Each starts from, and in a
// `finally` puts the market back on, its primary source and `on`, through svc-trade's own two-person door, so no other
// journey's chart reads a changed feed for longer than the step runs.
//
// #1 and #4 are off the journey list; their texts wait in git (project-state decision PR #5344).
const J = 'J-charts-desk-19';
const RUN = Date.now().toString(36);
const SYMBOL = 'IFC/USDT';
const FEEDS = `${ADMIN}/trade-ops/feeds`;
const REASON = (what) => `LOCAL TEST ${J} ${RUN}: ${what}`;

const trpcData = (res) => res.json?.result?.data?.json ?? res.json?.result?.data;

/** svc-trade's own list of every market's chart feed, read as operator A of `pair` (founders.ops()). */
async function controls({ ctx, sessions }) {
  const res = await ctx.edge.query('trade', 'admin.chartFeedControls.list', {}, await sessions.a.tradeOpsToken());
  const view = trpcData(res);
  expect(view?.markets, res.text?.slice(0, 300)).toBeTruthy();
  return view;
}
const settingOf = async (pair, symbol) => (await controls(pair)).markets.find((m) => m.symbol === symbol);

/** The public candle read a chart makes, as anyone: its status and the refusal code, if any. */
async function candleRead(symbol) {
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent(symbol)}?timeframe=1m&limit=10`);
  const body = await res.json().catch(() => null);
  return { status: res.status, code: body?.intafacedCode ?? null, message: body?.message ?? '' };
}

/** Put the market back on primary and on, through svc-trade's two-person door, whatever the step left. */
async function restore(pair, symbol) {
  const { ctx, sessions } = pair;
  for (let i = 0; i < 2; i++) {
    const now = await settingOf(pair, symbol);
    const action = now.state !== 'on' ? { kind: 'enable' } : now.source !== 'primary' ? { kind: 'switch_source', to: 'primary' } : null;
    if (action === null) return;
    const change = { symbol, action, expectedVersion: now.version, reason: REASON(`put ${symbol} back on its primary feed`) };
    const token = await sessions.a.tradeOpsToken();
    const prepared = trpcData(await ctx.edge.query('trade', 'admin.chartFeedControls.prepare', change, token));
    expect(prepared?.payloadHash).toMatch(/^sha256:/);
    const ids = await twoPerson(ctx, sessions, {
      actionType: 'trade.chart_feed_control',
      targetService: 'svc-trade',
      targetId: symbol,
      expectedVersion: now.version,
      payloadHash: prepared.payloadHash,
      policyVersion: 'trade-chart-feed-control-v1',
    });
    const res = await ctx.edge.mutate('trade', 'admin.chartFeedControls.run', { ...change, ...ids }, await sessions.a.tradeOpsToken());
    expect(trpcData(res)?.control?.approvalId, res.text?.slice(0, 300)).toBe(ids.approvalId);
  }
  const back = await settingOf(pair, symbol);
  expect([back.source, back.state]).toEqual(['primary', 'on']);
}

/** The control section of the feed desk, signed in as `page`'s founder. */
async function openControl(page) {
  await page.goto(FEEDS);
  const region = page.getByRole('region', { name: 'Feed source and symbol control', exact: true });
  await expect(region).toBeVisible({ timeout: 30_000 });
  return region;
}
const marketRow = (region, symbol) =>
  region.getByRole('table', { name: 'Chart feed per market', exact: true }).locator(`tr[data-symbol="${symbol}"]`);

/** The change form, filled with one change on SYMBOL. */
async function fillChange(region, { kind, to, reason }) {
  const form = region.getByRole('form', { name: 'Change a chart feed', exact: true });
  await form.getByLabel('Market', { exact: true }).selectOption(SYMBOL);
  await form.getByLabel('Change', { exact: true }).selectOption(kind);
  if (to) await form.getByLabel('New source', { exact: true }).selectOption(to);
  await form.getByLabel('Reason', { exact: true }).fill(reason);
  return form;
}

/** Founder A files one change from the form; returns the approval id and the payload hash the page shows. */
async function propose(region, change) {
  const form = await fillChange(region, change);
  await form.getByRole('button', { name: 'Ask a second operator to approve', exact: true }).click();
  const filed = form.locator('[data-filed]');
  await expect(filed).toBeVisible({ timeout: 30_000 });
  const approvalId = (await filed.locator('[data-field="Approval id"]').textContent()).trim();
  const payloadHash = (await filed.locator('[data-field="Payload hash"]').textContent()).trim();
  expect(payloadHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  return { form, approvalId, payloadHash, change: (await filed.locator('[data-field="Change"]').textContent()).trim() };
}

/** Freezes & approvals, as whoever is signed in on `page`: approve exactly `payloadHash`; returns the dialog. */
async function actOnApproval(page, approvalId, payloadHash) {
  await page.goto(`${ADMIN}/trade-ops/approvals`);
  // The pending list lands above the form and moves the button: act once it is in (J-cex-spot-17's approveAsB).
  await expect(page.getByRole('grid', { name: 'Approvals waiting for this operator', exact: true })).toBeVisible();
  await page.getByLabel('Approval id', { exact: true }).fill(approvalId);
  await page.getByLabel('Payload hash you reviewed', { exact: true }).fill(payloadHash);
  await page.getByRole('button', { name: 'Approve request', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(dialog.locator('[data-outcome]')).toBeVisible({ timeout: 15_000 });
  return dialog;
}

/** Founder B, in the console context of their own, approves; returns B's user id. */
async function approveAsB(founders, approvalId, payloadHash) {
  const { page: b, founder: founderB } = await founders.console('b');
  const dialog = await actOnApproval(b, approvalId, payloadHash);
  await expect(dialog.locator('[data-outcome=ok]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  return founderB.userId;
}

/** Founder A applies the approved change from the same form (the same change and reason are still on it). */
async function applyChange(page, form, approvalId) {
  await form.getByLabel('Approved request id', { exact: true }).fill(approvalId);
  await form.getByRole('button', { name: 'Apply the approved change', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply change', exact: true }).click();
  await expect(dialog.locator('[data-outcome]')).toBeVisible({ timeout: 30_000 });
  return dialog;
}

/** The confirm dialog's own way out: 'Close' after the change was made, 'Cancel' after a refusal (confirm-action.tsx). */
const closeDialog = async (page, label = 'Close') => {
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(dialog).toHaveCount(0);
};

test.describe(`${J} #2 #3 chart feed control`, () => {
  test.describe.configure({ mode: 'serial' });

  test(`${J} #2 opens feed source and symbol control: the source per market and a way to disable a symbol with approval`, async ({
    founders,
  }) => {
    test.setTimeout(300_000);
    const { page, founder: founderA } = await founders.console('a');
    const pair = await founders.ops();
    await restore(pair, SYMBOL);
    try {
      let region = await openControl(page);

      // The source per market: every spot market svc-trade lists has its row, naming its source and chart state.
      const view = await controls(pair);
      expect(view.markets.length).toBeGreaterThan(0);
      for (const m of view.markets) {
        const row = marketRow(region, m.symbol);
        await expect(row).toHaveAttribute('data-source', m.source);
        await expect(row).toHaveAttribute('data-state', m.state);
        await expect(row.locator('[data-field=source]')).toHaveText(m.source === 'primary' ? 'primary (INTAFACED trade tape)' : m.source);
      }
      await expect(marketRow(region, SYMBOL).locator('[data-field=state]')).toHaveText('On');
      expect((await candleRead(SYMBOL)).status).toBe(200);

      // A way to disable it with approval: founder A files the request, and it waits for a second person.
      const filed = await propose(region, { kind: 'disable', reason: REASON(`disable the ${SYMBOL} chart feed`) });
      expect(filed.change).toBe('primary, On → primary, Disabled');
      let dialog = await applyChange(page, filed.form, filed.approvalId);
      await expect(dialog.locator('[data-outcome=refused]')).toContainText('action_approval.pending');
      await closeDialog(page, 'Cancel');
      expect(await settingOf(pair, SYMBOL)).toMatchObject({ state: 'on' });
      expect((await candleRead(SYMBOL)).status).toBe(200);

      // A second founder approves; founder A applies: the chart feed is disabled, and the candle read really refuses.
      const approverId = await approveAsB(founders, filed.approvalId, filed.payloadHash);
      expect(approverId).not.toBe(founderA.userId);
      region = await openControl(page);
      const form = await fillChange(region, { kind: 'disable', reason: REASON(`disable the ${SYMBOL} chart feed`) });
      dialog = await applyChange(page, form, filed.approvalId);
      await expect(dialog.locator('[data-outcome=ok]')).toBeVisible();
      await closeDialog(page);
      await expect(marketRow(region, SYMBOL)).toHaveAttribute('data-state', 'disabled');
      await expect(marketRow(region, SYMBOL).locator('[data-field=state]')).toHaveText('Disabled');
      expect(await candleRead(SYMBOL)).toMatchObject({ status: 503, code: 'trade.chart_feed.disabled' });

      await restore(pair, SYMBOL);
      expect((await candleRead(SYMBOL)).status).toBe(200);
    } finally {
      await restore(pair, SYMBOL);
    }
  });

  test(`${J} #3 changes a feed source: the change proposed, approved by a second person and recorded`, async ({ founders }) => {
    test.setTimeout(300_000);
    const { page, founder: founderA } = await founders.console('a');
    const pair = await founders.ops();
    await restore(pair, SYMBOL);
    try {
      const region = await openControl(page);
      const sources = (await region.getByTestId('fallback-sources').getAttribute('data-sources')).split(',').filter(Boolean);
      expect(sources.length, "the stack's TEST fallback source list is set").toBeGreaterThan(0);
      const to = sources[0];
      const reason = REASON(`switch the ${SYMBOL} chart to ${to}`);

      // Proposed: filed by founder A, bound to this change; nothing changed yet.
      const filed = await propose(region, { kind: 'switch_source', to, reason });
      expect(filed.change).toBe(`primary, On → ${to}, On`);
      expect(await settingOf(pair, SYMBOL)).toMatchObject({ source: 'primary' });

      // Approved by a second person: founder A's own approval is refused by identity; founder B's is accepted.
      const self = await actOnApproval(page, filed.approvalId, filed.payloadHash);
      await expect(self.locator('[data-outcome=refused]')).toContainText('action_approval.same_person');
      const approverId = await approveAsB(founders, filed.approvalId, filed.payloadHash);
      expect(approverId).not.toBe(founderA.userId);

      const back = await openControl(page);
      const form = await fillChange(back, { kind: 'switch_source', to, reason });
      const dialog = await applyChange(page, form, filed.approvalId);
      await expect(dialog.locator('[data-outcome=ok]')).toBeVisible();
      await closeDialog(page);
      await expect(marketRow(back, SYMBOL)).toHaveAttribute('data-source', to);

      // Recorded: the journal row names the change, the reason, who proposed, who approved, who applied, and when.
      const entry = back
        .getByRole('table', { name: 'Chart control journal', exact: true })
        .locator(`tr[data-approval="${filed.approvalId}"]`);
      await expect(entry).toHaveAttribute('data-action', 'switch_source');
      await expect(entry.locator('[data-field=change]')).toHaveText(`primary, On → ${to}, On`);
      await expect(entry.locator('[data-field=reason]')).toHaveText(reason);
      await expect(entry.locator('[data-field=proposer]')).toHaveText(founderA.userId);
      await expect(entry.locator('[data-field=approver]')).toHaveText(approverId);
      await expect(entry.locator('[data-field=executor]')).toHaveText(founderA.userId);
      const at = Date.parse(await entry.locator('[data-field=at]').getAttribute('data-at'));
      expect(Math.abs(Date.now() - at)).toBeLessThan(5 * 60_000);
      // The same record in the trade operator audit room, with the second operator and the reason.
      await page.goto(`${ADMIN}/trade-ops/audit?kind=chart_feed.control`);
      const auditRow = page
        .getByRole('table', { name: 'Audit rows', exact: true })
        .locator('tr[data-audit-id]')
        .filter({ hasText: reason });
      await expect(auditRow).toHaveCount(1);
      await expect(auditRow).toContainText(approverId);
      await expect(auditRow.getByTestId('audit-operator')).toHaveText(founderA.userId);

      // What the switch really does: no adapter connects the fallback here, so the chart's candle read refuses by name
      // rather than serve INTAFACED trades labelled as another source.
      const read = await candleRead(SYMBOL);
      expect(read).toMatchObject({ status: 503, code: 'trade.chart_feed.source_not_connected' });
      expect(read.message).toContain(to);
    } finally {
      await restore(pair, SYMBOL);
    }
  });
});
