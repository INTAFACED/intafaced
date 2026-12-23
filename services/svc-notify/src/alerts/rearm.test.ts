import { describe, expect, it, vi } from 'vitest';
import { renderInboxCopy } from '../channels/render.js';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService, type AlertLimits } from './service.js';
import { MemoryAlertStore } from './store.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import { MemoryAlertTriggerLog } from './trigger-log.js';
import type { MarkQuote } from './types.js';
import type { VenueMarkSource } from './venue-http-mark.js';

const START = Date.parse('2026-12-13T00:00:00.000Z');
const after = (seconds: number) => new Date(START + seconds * 1_000);
const USER = 'u1';
const ALERT = { userId: USER, marketId: 'BTC-PERP', marketKind: 'venue', direction: 'above', targetPrice: '100' } as const;

const SIDES = { bid: '101', ask: '102', last: '103' } as const;

function rig(limits: Partial<AlertLimits> = {}) {
  let price: string | null = '99';
  const venue: VenueMarkSource = {
    kind: 'live',
    listing: async () => 'listed',
    quote: async (_symbol, at): Promise<MarkQuote> =>
      price === null ? { kind: 'unavailable', reason: 'refused' } : { kind: 'ok', price, at: at ?? after(0) },
    quoteBook: async (_symbol, asked, at) => ({
      mark: { kind: 'ok', price: '99', at: at ?? after(0) },
      sides: new Map(asked.map((side) => [side, { kind: 'ok', price: SIDES[side], at: at ?? after(0) }])),
    }),
    candles: async () => ({ kind: 'unavailable', detail: 'no candles here' }),
  };
  const inbox = new MemoryNotifyStore();
  const log = new MemoryAlertTriggerLog();
  const alerts = new AlertService(
    new MemoryAlertStore(),
    { kind: 'live', quote: async () => ({ kind: 'unavailable', reason: 'refused' }) },
    new NotifyService(inbox, { fanoutEnabled: true }),
    undefined,
    { ...TEST_ALERT_LIMITS, triggerLogDays: 30, maxExpiryDays: 30, textMaxLength: 200, ...limits },
    log,
  );
  alerts.attachVenueMarks(venue);
  const sweep = async (at: Date, next?: string | null) => {
    if (next !== undefined) price = next;
    return (await alerts.evaluateDueAlerts(at)).fired;
  };
  const notices = async () => (await inbox.list({ userId: USER, limit: 20, unreadOnly: false })).items;
  const fires = async () => (await log.list(USER, { since: after(-10), limit: 20 })).map((one) => [one.seq, one.markPrice]).reverse();
  const firedAt = async () => (await log.list(USER, { since: after(-10), limit: 20 })).map((one) => [one.source, one.markPrice]);
  return { alerts, sweep, notices, fires, firedAt };
}

describe('an alert that fired can be turned on again', () => {
  // Catches: a second notice at once for the price that already set it off, or none ever again because its notice looks like the first one.
  it('waits for the next crossing instead of firing at once on the price that already set it off, then writes a second notice', async () => {
    const { alerts, sweep, notices, fires } = rig();
    const { id } = await alerts.create(ALERT, after(0));
    expect(await sweep(after(3), '101')).toBe(1);
    expect(await alerts.get(USER, id)).toMatchObject({ status: 'fired', fireCount: 1, firedAt: after(3) });

    const armed = await alerts.setActive(USER, id, true, after(10));
    expect(armed).toMatchObject({ status: 'active', condition: 'crossing_up', firedAt: null, lastFiredAt: after(3), fireCount: 1 });
    expect(await sweep(after(12), '103')).toBe(0);
    expect(await sweep(after(15), '98')).toBe(0);
    expect(await notices()).toHaveLength(1);
    expect(await sweep(after(18), '102')).toBe(1);
    expect((await notices()).map((one) => one.params['markPrice']).sort()).toEqual(['101', '102']);
    expect(await fires()).toEqual([
      [1, '101'],
      [2, '102'],
    ]);
    expect(await alerts.get(USER, id)).toMatchObject({ status: 'fired', fireCount: 2, lastFiredAt: after(18) });
  });

  // Catches: a way past the limit by turning fired alerts on again.
  it('counts towards the number of alerts a person may hold', async () => {
    const { alerts, sweep } = rig({ maxActivePrice: 1 });
    const { id } = await alerts.create(ALERT, after(0));
    await sweep(after(3), '101');
    await alerts.create({ ...ALERT, targetPrice: '500' }, after(4));
    await expect(alerts.setActive(USER, id, true, after(5))).rejects.toMatchObject({ code: 'alert.quota_reached' });
    expect((await alerts.get(USER, id))?.status).toBe('fired');
  });

  // Catches: an alert whose time ran out that says it is on and never fires, because its old end was kept.
  it('is edited back to life when its time ran out, and refuses while the time is still past', async () => {
    const { alerts, sweep } = rig();
    const { id } = await alerts.create({ ...ALERT, expiresAt: after(60) }, after(0));
    await sweep(after(61));
    expect((await alerts.get(USER, id))?.status).toBe('expired');
    await expect(alerts.edit(USER, id, { targetPrice: '120' }, after(70))).rejects.toMatchObject({ code: 'alert.expiry_in_past' });
    const edited = await alerts.edit(USER, id, { targetPrice: '120', expiresAt: after(600) }, after(70));
    expect(edited).toMatchObject({ status: 'active', targetPrice: '120', condition: 'greater_than', fireCount: 0, lastFiredAt: null });
    expect(await sweep(after(75), '121')).toBe(1);
  });
});

describe('an alert says when nobody could watch it', () => {
  // Catches: a gap in the watching forgotten at the next good read, or kept after the alert became another one.
  it('keeps the span in which its price could not be read, and forgets it once the alert is changed', async () => {
    const { alerts, sweep } = rig();
    const { id } = await alerts.create(ALERT, after(0));
    await sweep(after(3));
    await sweep(after(20));
    const watched = await alerts.get(USER, id);
    expect(watched?.checkedAt).toEqual(after(20));
    expect(watched?.unwatched ?? null).toBeNull();
    for (let at = 23; at < 320; at += 30) await sweep(after(at), null);
    expect((await alerts.get(USER, id))?.checkedAt).toEqual(after(20));
    await sweep(after(320), '99');
    expect(await alerts.get(USER, id)).toMatchObject({ checkedAt: after(320), unwatched: { from: after(20), to: after(320) } });
    await alerts.edit(USER, id, { targetPrice: '150' }, after(330));
    expect(await alerts.get(USER, id)).toMatchObject({ checkedAt: null, unwatched: null });
  });
});

// Catches: a notice that opens the wrong desk; both addresses are valid ones.
it('a notice about a venue market opens the desk that trades it', async () => {
  const { alerts, sweep, notices } = rig();
  await alerts.create(ALERT, after(0));
  await alerts.create({ ...ALERT, marketId: 'PURR-USDC' }, after(0));
  await sweep(after(3), '101');
  expect((await notices()).map((one) => one.href).sort()).toEqual(['/trade/perps?symbol=BTC-PERP', '/trade/spot/PURR-USDC']);
});

// Catches: limits in the answer that differ from the ones the service applies, so the form offers what is then refused.
it('says which expiry, note length and repeats it accepts, so a form offers no others', async () => {
  const { alerts } = rig({ repeatFrequencies: ['every_crossing'] });
  expect((await alerts.quota(USER, after(0))).limits).toEqual({ expiryDays: 30, textLength: 200, frequencies: ['once', 'every_crossing'] });
  const bare = rig({ maxExpiryDays: null, textMaxLength: null });
  expect((await bare.alerts.quota(USER, after(0))).limits).toEqual({ expiryDays: null, textLength: null, frequencies: ['once'] });
});

// Catches: an alert that still watches but is pushed off the list by newer ones that fired.
it('an alert that is still on stays in the list however many newer ones have fired', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const store = new MemoryAlertStore();
  const made: string[] = [];
  for (const second of [0, 1, 2]) {
    vi.setSystemTime(after(second));
    made.push((await store.create(ALERT)).id);
  }
  vi.useRealTimers();
  const [on, ...newer] = made as [string, string, string];
  for (const id of newer) await store.markFired(USER, id, after(9));
  expect((await store.list(USER, 2)).map((one) => one.id)).toEqual([newer[1], on]);
});

// Catches: a trader's note that replaces the market and the price, so the notice no longer says what happened.
it('a note is added to what fired, and never takes the place of the market and the price', async () => {
  const { alerts, sweep, notices } = rig();
  await alerts.create({ ...ALERT, message: 'Sell half' }, after(0));
  await alerts.create({ ...ALERT, message: '{market} at {price}: sell half' }, after(0));
  await sweep(after(3), '101');
  const said = (await notices()).map((one) => renderInboxCopy(one, 'en').body);
  expect(said.sort()).toEqual([
    'BTC-PERP at 101: sell half',
    'BTC-PERP crossed above 100 (mark 101) at 2026-12-13 00:00:03 UTC. Sell half',
  ]);
});

// Catches: a notice that calls the best bid the mark; every firing keeps the price it was judged by in a field named markPrice.
it('says which price it watched: the best bid, the best ask or the last trade, in the notice and in the log', async () => {
  const { alerts, sweep, notices, firedAt } = rig();
  for (const source of ['bid', 'ask', 'last'] as const) await alerts.create({ ...ALERT, source }, after(0));
  await alerts.create({ ...ALERT, source: 'bid', message: 'Sell half' }, after(0));
  await alerts.create(ALERT, after(0));
  expect(await sweep(after(3), '104')).toBe(4);
  const at = 'at 2026-12-13 00:00:03 UTC.';
  expect((await notices()).map((one) => renderInboxCopy(one, 'en').body).sort()).toEqual([
    `BTC-PERP crossed above 100 (best ask 102) ${at}`,
    `BTC-PERP crossed above 100 (best bid 101) ${at}`,
    `BTC-PERP crossed above 100 (best bid 101) ${at} Sell half`,
    `BTC-PERP crossed above 100 (last trade 103) ${at}`,
  ]);
  expect((await firedAt()).sort()).toEqual([
    ['ask', '102'],
    ['bid', '101'],
    ['bid', '101'],
    ['last', '103'],
  ]);
});
