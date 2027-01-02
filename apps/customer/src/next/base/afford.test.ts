/** "Can I afford this?": every figure is TEST money. */
import { expect, it } from 'vitest';
import type { Bill, Danger, Draft, DraftImpact, Exit, Position, Preview } from '../plug.ts';
import { afford, type AffordFacts } from './afford.ts';

const partial = <T>(some: Partial<T>): T => some as T,
  NOW = Date.UTC(2026, 11, 31, 9),
  day = (n: number): number => Date.UTC(2026, 11, 31 + n),
  long = partial<Draft>({ do: 'open', market: 'BTC-PERP', side: 'long' }),
  opens = partial<Preview>({ effect: 'opens', ifStop: '-99.2', ownAt: { stop: '98', target: null } }),
  trade = (market: string): Position =>
    partial<Position>({
      market,
      side: 'long',
      size: '1',
      mark: '100',
      profit: '0',
      guardsRead: 'known',
      stop: partial<Exit>({ orderId: market, trigger: '90', result: null, open: null }),
    }),
  costs = (market: string, cost: string | null, kind: Danger['kind'] = 'stop'): Danger =>
    partial<Danger>({ kind, market, cost, words: '' }),
  bill = (name: string, amount: string, days: number, locked = false): Bill => ({
    id: name,
    name,
    amount,
    dueAt: day(days),
    dueDays: days,
    locked,
  }),
  /** What the order does to the bills while the trades are open: `missing` for the first of them, or whether they are reached. */
  held = (bills: readonly Bill[], after: 'covered' | 'unknown' | { missing: string; can: string }): DraftImpact => {
    const short = typeof after !== 'string',
      rows = bills.map((b) => ({
        ...b,
        cumulativeNeeded: b.amount,
        availableAfter: short ? after.can : null,
        shortfallBefore: null,
        shortfallAfter: short ? after.missing : null,
        beforeLiquidation: false,
        after: short ? ('breached' as const) : after,
      }));
    return partial<DraftImpact>({
      status: short ? 'danger' : after === 'unknown' ? 'unknown' : 'safe',
      unknownReasons: after === 'unknown' ? ['Open orders could not be read.'] : [],
      withdrawableAfter: short ? after.can : null,
      billsInDanger: short ? rows : [],
      bills: rows,
    });
  },
  says = (some: Partial<AffordFacts>) =>
    afford({
      draft: long,
      preview: opens,
      positions: [],
      dangers: [],
      equity: '10000',
      spend: { now: '500', atShop: null, stillComing: '0', bills: null, parts: [{ pocket: 'wallet', amount: '500' }] },
      bills: [],
      impact: held(some.bills ?? [], 'covered'),
      free: { availableAfter: null, exactAfterFree: null },
      name: (m) => m.replace('-PERP', ''),
      now: NOW,
      ...some,
    });

// Catches: a loss, a sum or a bill that sounds better than it is.
it('says what a trade can cost and what that leaves', () => {
  expect(says({})?.words).toBe('Est. loss if stopped out · $99.20. Est. left in all accounts $10,400.80.');
  expect(says({ positions: [trade('SOL-PERP')], dangers: [costs('SOL-PERP', '240.1')] })?.words).toBe(
    'Est. loss if stopped out · $99.20 on this position · $339.30 across both positions. Est. left in all accounts $10,160.70.',
  );
  expect(says({ bills: [bill('Rent', '1200', 4)] })).toEqual({
    words: 'Est. loss if stopped out · $99.20. Est. left in all accounts $10,400.80. Rent, $1,200 due in 4 days, is covered.',
    short: false,
  });
  expect(
    says({ bills: [bill('Rent', '1200', 4), bill('Card', '300', 20), bill('Later', '99999', 46), bill('Aside', '99999', 3, true)] })?.words,
  ).toMatch(/ Your next 2 bills, \$1,500, are covered\.$/);
  expect(says({ draft: partial<Draft>({ do: 'open', market: 'BTC-PERP', side: 'short' }) })?.words).toMatch(
    /^Est\. loss if stopped out · /,
  );
});
it('says how much is missing for the first bill that falls short', () => {
  const poor = { equity: '1000', spend: { now: '0', atShop: null, stillComing: '0', bills: null, parts: [] } };
  // 1000 − 99.20 = 900.80, and 299.20 are missing.
  expect(says({ ...poor, bills: [bill('Rent', '1200', 1)] })).toEqual({
    words: 'Est. loss if stopped out · $99.20. Est. left in all accounts $900.80, $299.20 short of Rent, due tomorrow.',
    short: true,
  });
  expect(says({ ...poor, bills: [bill('Rent', '1200', 9), bill('Card', '900', 0)] })?.words).toMatch(
    /Est\. left in all accounts \$900\.80, \$1,199\.20 short of your bills up to Rent, due in 9 days\.$/,
  );
  // More is lost than there is: nobody has less than nothing here.
  expect(says({ ...poor, equity: '50', bills: [bill('Rent', '1200', -2)] })?.words).toMatch(
    /Est\. left in all accounts \$0, \$1,200 short of Rent, overdue\.$/,
  );
});
// Catches: a sum over trades of which one has no stop, or over money that couldn't be read, told as if it were whole.
it('never guesses', () => {
  const two = [trade('SOL-PERP'), trade('ETH-PERP')];
  expect(says({ positions: two, dangers: [costs('SOL-PERP', '10'), costs('ETH-PERP', '900', 'no stop')] })?.words).toBe(
    'Est. loss if stopped out · $99.20 on this position. Total loss unknown. ETH isn’t fully covered by a stop loss.',
  );
  expect(says({ positions: two, dangers: [costs('SOL-PERP', '10'), costs('ETH-PERP', null)] })?.words).toMatch(/Loss on ETH unknown\.$/);
  expect(says({ positions: null })?.words).toMatch(/Losses on other positions unknown\.$/);
  expect(says({ equity: null })?.words).toMatch(/Remaining balance unknown\.$/);
  expect(says({ spend: null })?.words).toMatch(/Remaining balance unknown\.$/);
  expect(says({ bills: null })?.words).toMatch(/Bills unavailable\.$/);
  const part = { now: '0', atShop: null, stillComing: '0', bills: null, parts: [{ pocket: 'wallet' as const, amount: null }] };
  expect(says({ equity: '1000', spend: part, bills: [bill('Rent', '1200', 4)] })).toEqual({
    words:
      'Est. loss if stopped out · $99.20. Est. left in all accounts at least $900.80. Some balances are unavailable. Coverage for Rent is unknown.',
    short: false,
  });
  expect(says({ preview: partial<Preview>({ effect: 'opens' }) })?.words).toBe('Potential loss unknown without a stop loss price.');
});
it('counts the whole trade once where an order adds to it', () => {
  const adds = partial<Preview>({ effect: 'adds', ownIfStop: '-50', ownAt: { stop: '98', target: null }, aheadIfStop: '-150' });
  expect(says({ preview: adds, positions: [trade('BTC-PERP')], dangers: [costs('BTC-PERP', '100')] })?.words).toBe(
    'Est. loss if stopped out · $50 on this order. Est. left in all accounts $10,350.',
  );
  // Catches: a second loss of the whole position, counted from now, under the row that counts it from its entry (#22454).
  const held: Position = { ...trade('BTC-PERP'), stop: partial<Exit>({ orderId: 'a', trigger: '90', result: '-101.2', ahead: '-100.3' }) },
    row = partial<Preview>({ effect: 'adds', ownIfStop: '-50', ownAt: { stop: '98', target: null }, ifStop: '-151.2' }),
    both = { preview: row, positions: [held], dangers: [costs('BTC-PERP', '100.3')] };
  // 10500 − (151.20 − 0.90 that is lost already) = 10349.70.
  expect(says(both)?.words).toBe('Est. loss if stopped out · $50 on this order. Est. left in all accounts $10,349.70.');
  expect(says({ ...both, positions: [held, trade('SOL-PERP')], dangers: [costs('SOL-PERP', '20')] })?.words).toBe(
    'Est. loss if stopped out · $50 on this order · $170.30 from now across both positions. Est. left in all accounts $10,329.70.',
  );
  // The row has the full position's loss, so the sentence doesn't call it unknown.
  expect(says({ ...both, positions: [trade('BTC-PERP')] })?.words).toBe(
    'Est. loss if stopped out · $50 on this order. Remaining balance unknown.',
  );
});
// Catches: two different answers about one bill on the same screen.
it('calls no bill covered that the money able to leave doesn’t reach', () => {
  const rent = [bill('Rent', '9600', 4)],
    two = { equity: '10091', positions: [trade('BTC-PERP'), trade('ETH-PERP')], dangers: [costs('ETH-PERP', '64.9')], bills: rent },
    short = held(rent, { missing: '620.13', can: '8979.87' });
  expect(says({ ...two, spend: { now: '0', atShop: null, stillComing: '0', bills: null, parts: [] }, impact: short })).toEqual({
    words:
      'Est. loss if stopped out · $99.20 on this position · $164.10 across both positions. With your trades open, $620.13 is missing for Rent, due in 4 days, even with all that can leave trading.',
    short: true,
  });
  // The warning beside it has the figure already: one shortfall on a screen.
  expect(says({ ...two, impact: short, told: true })).toEqual({
    words: 'Est. loss if stopped out · $99.20 on this position · $164.10 across both positions.',
    short: false,
  });
  // It was short before this order too, so no warning speaks of it: the card does.
  expect(says({ bills: rent, impact: { ...short, billsInDanger: [] } })?.words).toMatch(
    / With this trade open, \$620\.13 is missing for Rent, /,
  );
  // Lost at the stops, more is missing than now. That is said without a second sum.
  expect(says({ ...two, equity: '8000', impact: short })?.words).toMatch(
    /\$620\.13 is missing [^$]* The shortfall would grow if stopped out\.$/,
  );
  // Also where the losses can't be added up.
  expect(says({ ...two, dangers: null, impact: short })?.words).toMatch(
    /Losses on other positions unknown\. With your trades open, \$620\.13 is missing /,
  );
  for (const impact of [null, held(rent, 'unknown'), held([], 'covered')])
    expect(says({ ...two, impact })?.words).toMatch(
      /Est\. left in all accounts \$10,426\.90\. Can’t confirm coverage for Rent while your trades are open\.$/,
    );
});
it('says nothing of what opens nothing', () => {
  expect(says({ draft: partial<Draft>({ do: 'close', market: 'BTC-PERP' }) })).toBeNull();
  expect(says({ preview: partial<Preview>({ effect: 'shrinks' }) })).toBeNull();
});
