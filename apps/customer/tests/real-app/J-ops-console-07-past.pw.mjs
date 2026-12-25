// World: restart, stack
import { expect, test } from './journey.mjs';
import { randomUUID } from 'node:crypto';
import { SECOND, closedSecond, utcSecondOf } from './clock.mjs';
import {
  choose,
  consolePropose,
  consoleStep,
  controlsOf,
  createReconDesk,
  evidence,
  openLedger,
  ownReportRecord,
  requireTreasury,
  row,
  runId,
  scaled,
  seedOwnRecord,
  setPolicy,
} from './recon-controls.mjs';

// J-ops-console-07, the runs at a past instant (OPS-reconciliation-01 and -02): #4, and #5's evidence of our own records then
// and now. Each waits for whole past seconds to close and needs nothing another step made, so they run in a file of their own,
// with their own founder sign-in, beside the steps that follow one control from draft to retired (J-ops-console-07.pw.mjs).

const tag = randomUUID().slice(0, 8);
const { founders, pages, define, twoFounderRun, lifecycle } = createReconDesk(tag);

test.describe.configure({ mode: 'default' });

/**
 * A past run asked of svc-ledger through the console's own run route with the desk's hold left out: founder A proposes the
 * exact control, instant, margin (`unset` for blank) and reason, founder B approves it, and A runs it. Returns the console's
 * answer to the run step, or to the first step that refused.
 */
async function serviceRun(controlId, asOf, margin) {
  const { a, b } = pages();
  const endpoint = '/api/ledger-reconciliation/run';
  const version = String((await controlsOf(a)).find((c) => c.id === controlId)?.version);
  const request = {
    kind: 'ledger.reconciliation_control.run',
    controlId,
    version,
    asOf,
    margin,
    reason: `LOCAL TEST J-ops-console-07 run ${tag}`,
  };
  const phrase = `RUN CONTROL ${controlId.slice(0, 8)}`;
  const proposed = (await consolePropose(a, endpoint, request, phrase)).body;
  if (!proposed?.ok) return proposed;
  const approved = (await consoleStep(b, endpoint, proposed.packet, 'approve', phrase)).body;
  if (!approved?.ok) return approved;
  return (await consoleStep(a, endpoint, proposed.packet, 'execute', phrase)).body;
}

/**
 * Waits until the second now falls in has closed, and returns its end: a whole past instant the run desk can type, after
 * everything done so far and before anything done next.
 */
async function nextSecond(page) {
  return new Date((await closedSecond(page, new Date())) + SECOND);
}

/** An instant as the desk's "At a past instant" field takes it (seconds, UTC). */
const secondText = (instant) => utcSecondOf(instant);

test('J-ops-console-07 #4 a past run reads our records at the instant minus the margin against the venue and partner reports for that instant; not reported is never a match; blank margin, typed 0 and a future instant', async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(720_000);
  const { a } = await founders(browser);
  const section = await openLedger(a);
  await requireTreasury(section);
  // An active USDT floor with no margin of its own, defined as #1 and #2 define theirs.
  const floorId = await define(section, {
    template: 'threshold',
    explanation: `LOCAL TEST USDT floor for a past run ${tag}`,
    fill: async (form) => {
      await form.getByLabel('Threshold bound').selectOption('min');
      await form.getByLabel(/^Threshold by asset/).fill('USDT=0');
      await setPolicy(form, { tolerance: '0' });
    },
  });
  await expect(row(section, floorId).getByTestId('rc-state')).toHaveText('Active');
  await choose(section, floorId);
  const desk = section.getByTestId('rc-run');
  const past = new Date(Date.now() - 3_600_000);
  past.setUTCSeconds(0, 0);
  const typed = past.toISOString().slice(0, 16);

  // The control has no margin of its own: a blank margin is refused before anything is asked.
  await desk.getByLabel(/^At a past instant/).fill(typed);
  await expect(desk).toContainText('ops.control_margin_unset');
  await expect(desk.getByRole('button', { name: 'Ask a second founder to approve the run' })).toBeDisabled();
  // A future instant is refused the same way.
  await desk.getByLabel(/^At a past instant/).fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await desk.getByLabel(/^Margin in seconds/).fill('0');
  await expect(desk).toContainText('ledger.reconcile_asof_invalid');
  await expect(desk.getByRole('button', { name: 'Ask a second founder to approve the run' })).toBeDisabled();

  // The same two asked of svc-ledger itself through the console's run route, past the desk's own hold: A proposes, B
  // approves, A runs, and svc-ledger answers each refusal with its code.
  const blank = await serviceRun(floorId, past.toISOString(), 'unset');
  expect(blank, JSON.stringify(blank).slice(0, 400)).toMatchObject({ ok: false, refusal: { code: 'ops.control_margin_unset' } });
  const ahead = new Date(Date.now() + 86_400_000);
  ahead.setUTCSeconds(0, 0);
  const future = await serviceRun(floorId, ahead.toISOString(), '0');
  expect(future, JSON.stringify(future).slice(0, 400)).toMatchObject({ ok: false, refusal: { code: 'ledger.reconcile_asof_invalid' } });

  const withMargin = await twoFounderRun(floorId, { instant: typed, margin: '60' });
  expect(withMargin).toContain(
    `As of ${past.toISOString()}; balances read at ${new Date(past.getTime() - 60_000).toISOString()} (margin 60 s)`,
  );
  const zero = await twoFounderRun(floorId, { instant: typed, margin: '0' });
  expect(zero).toContain(`balances read at ${past.toISOString()} (margin 0 s)`);

  // The ledger's own TEST records with a TEST venue and a TEST partner, each also written in that party's own report
  // (`seed-own-record`: the reporter's line first, then our record through its real recipe). The venue's lands before the
  // partner's across a closed second boundary, so one past instant falls between them. Every expected figure and as-of
  // below is read directly from the TEST venue's and TEST partner's loopback records (`venueRecord`), never through our app.
  const venue = `ltv-${tag}`;
  const partner = `ltp-${tag}`;
  await seedOwnRecord('venue', venue, 'USDT', '5', `ops07v-${tag}`);
  const between = await nextSecond(a);
  await seedOwnRecord('partner', partner, 'USDT', '3', `ops07p-${tag}`);
  const after = await nextSecond(a);
  const marginSeconds = Math.round((after.getTime() - between.getTime()) / SECOND);
  expect(marginSeconds > 0, '`after` must fall strictly after `between` so the margin shifts read_at back').toBe(true);
  const readAt = new Date(after.getTime() - marginSeconds * SECOND).toISOString();
  expect(readAt).toBe(between.toISOString());

  const venueAtBetween = await ownReportRecord('venue', venue, between.toISOString());
  const partnerAtBetween = await ownReportRecord('partner', partner, between.toISOString());
  const partnerAtReadAt = await ownReportRecord('partner', partner, readAt);
  const venueAtAfter = await ownReportRecord('venue', venue, after.toISOString());
  const partnerAtAfter = await ownReportRecord('partner', partner, after.toISOString());
  expect(venueAtBetween.asOf, 'the TEST venue had reported by `between`').toBeTruthy();
  expect(venueAtBetween.balances).toEqual([{ assetId: 'USDT', amount: '-5' }]);
  expect(partnerAtBetween).toMatchObject({ reporter: 'partner', place: partner, reported: false });
  expect(partnerAtReadAt).toMatchObject({ reporter: 'partner', place: partner, reported: false });
  expect(venueAtAfter.asOf).toBe(venueAtBetween.asOf);
  expect(venueAtAfter.balances).toEqual([{ assetId: 'USDT', amount: '-5' }]);
  expect(partnerAtAfter.asOf, 'the TEST partner had reported by `after`').toBeTruthy();
  expect(partnerAtAfter.balances).toEqual([{ assetId: 'USDT', amount: '-3' }]);

  const reportsId = await define(await openLedger(a), {
    template: 'outside_balance',
    explanation: `LOCAL TEST venue and partner reports ${tag}`,
    fill: async (form) => {
      await form.getByLabel('Venue report (venue id)', { exact: true }).fill(venue);
      await form.getByLabel('Partner report (partner id)', { exact: true }).fill(partner);
      await setPolicy(form, { tolerance: '0' });
    },
  });

  // Between the two: the venue had reported, the partner had not. The partner's side reads "not reported" and the run is
  // UNSET, never a match; the venue's side carries its own report's as-of against our records as of the instant.
  const early = await twoFounderRun(reportsId, { instant: secondText(between), margin: '0' });
  expect(early).toMatch(/Run [0-9a-f-]{36}: UNSET\./);
  expect(early).toContain(`As of ${between.toISOString()}; balances read at ${between.toISOString()} (margin 0 s).`);
  expect(early).toContain(`Sources: ledger as of ${between.toISOString()};`);
  expect(early).toContain('Error: ledger.reconcile_not_reported at outside.');
  expect(early).toContain(`Venue ${venue} report: as of ${venueAtBetween.asOf}.`);
  expect(early).toContain(
    `venue ${venue} USDT: observed ${venueAtBetween.balances[0].amount}, expected ${venueAtBetween.balances[0].amount}, difference 0, tolerance 0.`,
  );
  expect(early).toContain(`Partner ${partner} report: not reported for this instant, never a match.`);
  expect(early).not.toMatch(/: PASS\./);

  // After both, with a margin reaching back to `between`: our records as of the instant minus the margin, and each report
  // for that same read instant with its own as-of. The partner's line is after the read instant, so it still reads "not reported".
  const margined = await twoFounderRun(reportsId, { instant: secondText(after), margin: String(marginSeconds) });
  expect(margined).toContain(`As of ${after.toISOString()}; balances read at ${readAt} (margin ${marginSeconds} s).`);
  expect(margined).toContain(`Sources: ledger as of ${readAt};`);
  expect(margined).toContain(`Venue ${venue} report: as of ${venueAtBetween.asOf}.`);
  expect(margined).toContain(`Partner ${partner} report: not reported for this instant, never a match.`);

  // With a margin of 0 both had reported: each side compared with its own report, and the sums agree. PASS.
  const both = await twoFounderRun(reportsId, { instant: secondText(after), margin: '0' });
  expect(both).toMatch(/Run [0-9a-f-]{36}: PASS\./);
  expect(both).toContain(`balances read at ${after.toISOString()} (margin 0 s).`);
  expect(both).toContain(`Venue ${venue} report: as of ${venueAtAfter.asOf}.`);
  expect(both).toContain(`Partner ${partner} report: as of ${partnerAtAfter.asOf}.`);
  expect(both).toContain(
    `venue ${venue} USDT: observed ${venueAtAfter.balances[0].amount}, expected ${venueAtAfter.balances[0].amount}, difference 0, tolerance 0.`,
  );
  expect(both).toContain(
    `partner ${partner} USDT: observed ${partnerAtAfter.balances[0].amount}, expected ${partnerAtAfter.balances[0].amount}, difference 0, tolerance 0.`,
  );
  // The run's own row: our records at both places against both reports together.
  expect(both).toContain('2 accounts and 1 asset read. 1 record compared,');
  expect(both).toMatch(/ compared, read through [0-9TZ:.-]+\. USDT: observed -8, expected -8, difference 0, tolerance 0\./);
  await stepPicture(a);
  await lifecycle(floorId, 'retire', 'Retired');
});

test('J-ops-console-07 #5 the evidence is the ledger’s: two assets of our own records at a past instant and now, stored as shown', async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const { a } = await founders(browser);
  // A fresh TEST venue place is the whole account set (no customer balances), so every observed and expected figure is
  // known from the TEST venue's own loopback report (`venueRecord`) at the past instant and now.
  const venue = `ltv5-${tag}`;
  await seedOwnRecord('venue', venue, 'USDT', '2.5', `ops07e1-${tag}`);
  await seedOwnRecord('venue', venue, 'USDC', '1', `ops07e2-${tag}`);
  // The past instant is the next whole second after the USDT and first USDC records, and before the second USDC one.
  const instant = await nextSecond(a);
  await seedOwnRecord('venue', venue, 'USDC', '2', `ops07e3-${tag}`);
  const reportAtPast = await ownReportRecord('venue', venue, new Date().toISOString());
  const reportNow = await ownReportRecord('venue', venue, new Date().toISOString());
  const amountOf = (report, asset) => report.balances.find((b) => b.assetId === asset)?.amount;
  expect(scaled(amountOf(reportAtPast, 'USDT') ?? '0')).toBe(scaled('-2.5'));
  expect(scaled(amountOf(reportAtPast, 'USDC') ?? '0')).toBe(scaled('-1'));
  expect(scaled(amountOf(reportNow, 'USDT') ?? '0')).toBe(scaled('-2.5'));
  expect(scaled(amountOf(reportNow, 'USDC') ?? '0')).toBe(scaled('-3'));

  const section = await openLedger(a);
  await requireTreasury(section);
  const ownId = await define(section, {
    template: 'outside_balance',
    explanation: `LOCAL TEST own venue two assets ${tag}`,
    fill: async (form) => {
      await form.getByLabel('Asset', { exact: true }).fill('');
      await form.getByLabel('Venue report (venue id)', { exact: true }).fill(venue);
      await setPolicy(form, { tolerance: '0' });
    },
  });
  try {
    // At the past instant (margin 0) the ledger and TEST venue held the USDT record and the first USDC record, not yet
    // the second: both assets are compared from decimal figures, and USDC is its balance then, not now.
    const past = await twoFounderRun(ownId, { instant: secondText(instant), margin: '0' });
    expect(past).toMatch(/Run [0-9a-f-]{36}: PASS\./);
    expect(past).toContain(`balances read at ${instant.toISOString()} (margin 0 s)`);
    expect(past).toContain('2 records compared');
    expect(past).not.toContain('missing on the');
    for (const asset of ['USDT', 'USDC']) {
      const expected = amountOf(reportAtPast, asset);
      const shown = evidence(past, asset);
      expect(scaled(shown.observed), `${asset} observed is our ledger record at the instant`).toBe(scaled(expected));
      expect(scaled(shown.expected), `${asset} expected is the TEST venue report at the instant`).toBe(scaled(expected));
      expect(scaled(shown.difference)).toBe(0n);
      expect(shown.tolerance).toBe('0');
    }

    // Now: both USDC records are in, each matching the TEST venue's own loopback report.
    const now = await twoFounderRun(ownId);
    expect(now).toMatch(/Run [0-9a-f-]{36}: PASS\./);
    expect(now).toContain('2 records compared');
    for (const asset of ['USDT', 'USDC']) {
      const expected = amountOf(reportNow, asset);
      const shown = evidence(now, asset);
      expect(scaled(shown.observed), `${asset} observed is our ledger record now`).toBe(scaled(expected));
      expect(scaled(shown.expected), `${asset} expected is the TEST venue report now`).toBe(scaled(expected));
      expect(scaled(shown.difference)).toBe(0n);
      expect(shown.tolerance).toBe('0');
    }

    // Both runs are stored as shown: a fresh read of the control's evaluations has each one's status and evidence.
    const again = await openLedger(a);
    await choose(again, ownId);
    const runs = again.getByTestId('rc-runs');
    await expect(runs.getByTestId('rc-runs-count')).toContainText('showing 2 of 2 evaluations', { timeout: 30_000 });
    for (const [answer, assets] of [
      [past, ['USDT', 'USDC']],
      [now, ['USDT', 'USDC']],
    ]) {
      const stored = runs.locator(`[data-testid="rc-run-row"][data-run-id="${runId(answer)}"]`);
      await expect(stored).toHaveAttribute('data-status', 'PASS');
      const text = (await stored.innerText()).replace(/\s+/g, ' ');
      for (const asset of assets) {
        const kept = evidence(text, asset);
        expect(kept, `${asset} evidence is stored as the run showed it`).toEqual(evidence(answer, asset));
        // Stored as decimal figures, never an unset one: a stored row that lost its figures is not the run shown.
        for (const field of ['observed', 'expected', 'difference', 'tolerance'])
          expect(kept[field], `${asset} stored ${field} is a decimal figure`).toMatch(/^-?\d+(?:\.\d+)?$/);
      }
    }
    await stepPicture(a);
  } finally {
    await lifecycle(ownId, 'retire', 'Retired');
  }
});
