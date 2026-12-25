import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import type { ActionResult } from '../../venue/send-action';
import type { OrderIntent, VenueLegOutcome, VenueMarket, VenueOrder } from '../../venue-api';
import { exitOf } from './exit-figures';
import { entryAnswer, entryKeyOf, exitWorstPrice, readExitsNow, sentTogether, signsExitsWithEntry, type ExitLeg } from './exits-with-entry';
import { stopOf } from './position-urgency';
import { riskOf } from './risk-strip';
import { stopsLost } from './stop-cover';

const market = { symbol: 'BTC-PERP', kind: 'perpetual', tickSize: '1', triggerSources: ['mark'] } as VenueMarket;
const VENUE = 'hyperliquid';
const status = {
  exitsWithEntry: true,
  closeSlippageBps: 1000,
  venue: { id: VENUE, displayName: 'TEST Venue', proofLevel: 'simulator' },
} as const;
const offer = { status, market };
const KEY = 'order:0x1111:BTC-PERP:d1';
const entry = (over: Partial<OrderIntent> = {}): OrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'market',
  amount: '0.8',
  price: '90450',
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: entryKeyOf(KEY),
  builderFee: null,
  ...over,
});
const BOTH: ExitLeg[] = [
  ['stop_loss', '85000'],
  ['take_profit', '95000'],
];
const idOf = (leg: string) => venueClientOrderId(VENUE, `${KEY}:${leg}`);

// The service pins the same figures: services/svc-trade/src/venue/entry-with-exits.test.ts.
const WORST = [
  ['sell', '85000', '1', 1000, '76500'],
  ['buy', '95000', '1', 1000, '104500'],
  ['sell', '2850.5', '0.1', 1000, '2565.5'],
  ['buy', '0.012345', '0.000001', 1000, '0.013579'],
  ['sell', '1.2345', '0.0001', 1, '1.2344'],
  ['sell', '0.0002', '0.0001', 1000, '0.0001'],
] as const;

describe('what one Confirm signs', () => {
  // Catches: exits signed under the entry's own id, at the wrong side or size, or in another order than the venue reads them; every
  // field is a plain string to the types, and the service only sees what the app built.
  it('is the entry, then each exit: closing side, whole size, reduce-only, its own key and id', () => {
    const sent = sentTogether(entry(), BOTH, offer)!;
    expect(sent.intent).toMatchObject({ kind: 'place_orders', actionKey: KEY });
    expect(sent.intent.orders[0]).toEqual(entry());
    const exit = {
      side: 'sell',
      type: 'market',
      amount: '0.8',
      timeInForce: 'IOC',
      reduceOnly: true,
      parentClientOrderKey: `${KEY}:entry`,
    };
    expect(sent.intent.orders.slice(1)).toMatchObject([
      { ...exit, price: '76500', clientOrderKey: `${KEY}:stop_loss`, trigger: { price: '85000', source: 'mark', role: 'stop_loss' } },
      { ...exit, price: '85500', clientOrderKey: `${KEY}:take_profit`, trigger: { price: '95000', source: 'mark', role: 'take_profit' } },
    ]);
    expect([sent.entryId, ...sent.exits.map((e) => e.id)]).toEqual([idOf('entry'), idOf('stop_loss'), idOf('take_profit')]);
    expect(sentTogether(entry(), BOTH, offer)).toEqual(sent);
  });

  // Catches: an order the venue or our service can't take as one action losing its exits; each case has a valid shape.
  it.each([
    ['a reduce-only order', offer, true, BOTH],
    ['no exits', offer, false, []],
    ['a service that doesn’t offer it', { ...offer, status: { ...status, exitsWithEntry: undefined } }, false, BOTH],
    ['no tolerance for the exits', { ...offer, status: { ...status, closeSlippageBps: null } }, false, BOTH],
    ['a spot market', { ...offer, market: { ...market, kind: 'spot' } as VenueMarket }, false, BOTH],
    ['a market with no mark triggers', { ...offer, market: { ...market, triggerSources: ['last'] } as VenueMarket }, false, BOTH],
  ] as const)('%s keeps today’s path', (_what, on, reduceOnly, exits) => {
    expect(signsExitsWithEntry(on, reduceOnly, exits)).toBe(false);
    expect(sentTogether(entry({ reduceOnly }), exits, on)).toBeNull();
  });

  // Catches: the app and the service rounding a worst price differently, so every Confirm with exits is refused; the service pins the
  // same figures in entry-with-exits.test.ts, and no type holds the two together.
  it.each(WORST)('%s %s, tick %s, %i bps: worst %s', (side, trigger, tick, bps, worst) => {
    expect(exitWorstPrice(side, trigger, tick, bps)).toBe(worst);
  });
});

const order = (over: Partial<VenueOrder> = {}) => ({ status: 'filled', filled: '0.8', trigger: null, ...over }) as VenueOrder;
const exitOrder = (over: Partial<VenueOrder> = {}) =>
  order({ status: 'open', filled: '0', trigger: { state: 'waiting' } as VenueOrder['trigger'], ...over });
const asOf = '2026-12-22T00:00:00.000Z';
const taken = (value: VenueOrder): VenueLegOutcome => ({ definite: true, accepted: true, venueRef: null, order: value, asOf });
const refused: VenueLegOutcome = {
  asOf,
  definite: true,
  accepted: false,
  refusal: { venueId: 'hyperliquid', code: 'venue_rejected', detail: 'TEST: too far away' },
};
const answered = (...legs: VenueLegOutcome[]): ActionResult => ({
  kind: 'outcome',
  reused: false,
  clientOrderId: idOf('entry'),
  nonce: '1',
  outcome: { definite: true, accepted: true, venueRef: null, order: null, legs, asOf },
});
const LOST: ActionResult = { kind: 'unknown', clientOrderId: idOf('entry'), nonce: '1' };

describe('what the venue holds after one Confirm', () => {
  const NOW = Date.parse('2026-12-22T00:00:00Z');
  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());
  const sent = sentTogether(entry(), BOTH, offer)!;
  async function now(answer: ActionResult, onVenue: Record<string, VenueOrder | null | 'down'> = {}, sentAt = NOW) {
    const asked: string[] = [];
    const reading = readExitsNow({ sent, answer, sentAt }, async (id) => {
      asked.push(id);
      const held = onVenue[id] ?? null;
      return held === 'down' ? { ok: false, reason: 'error', message: 'TEST' } : { ok: true, data: { value: held } };
    });
    await vi.advanceTimersByTimeAsync(20_000);
    return { now: await reading, asked: [...new Set(asked)] };
  }

  // Catches: a refused, cancelled or waiting exit said to protect the position; the venue answers each leg on its own, and an
  // accepted action says nothing about its legs.
  it.each([
    [
      'all three stand',
      [taken(order()), taken(exitOrder()), taken(exitOrder())],
      { is: 'standing', filled: '0.8', set: ['stop_loss', 'take_profit'] },
    ],
    [
      'the entry filled in part, then ended',
      [taken(order({ status: 'canceled', filled: '0.3' })), taken(exitOrder()), taken(exitOrder())],
      { is: 'standing', filled: '0.3' },
    ],
    [
      'the entry rests',
      [taken(order({ status: 'open', filled: '0' })), taken(exitOrder()), taken(exitOrder())],
      { is: 'waiting', filled: '0' },
    ],
    [
      'the entry rests, part filled',
      [taken(order({ status: 'partially_filled', filled: '0.3' })), taken(exitOrder()), taken(exitOrder())],
      { is: 'waiting', filled: '0.3' },
    ],
    [
      'the stop is refused',
      [taken(order()), refused, taken(exitOrder())],
      { is: 'missing', missing: ['stop_loss'], set: ['take_profit'], refusal: 'TEST: too far away', filled: '0.8' },
    ],
    [
      'the stop is already cancelled',
      [taken(order()), taken(exitOrder({ status: 'canceled' })), taken(exitOrder())],
      { is: 'missing', missing: ['stop_loss'], refusal: null },
    ],
    [
      'the entry ended with nothing filled',
      [
        taken(order({ status: 'canceled', filled: '0' })),
        taken(exitOrder({ status: 'canceled' })),
        taken(exitOrder({ status: 'canceled' })),
      ],
      { is: 'nothing' },
    ],
  ])('%s', async (_what, legs, expected) => {
    expect(await now(answered(...legs))).toMatchObject({ now: expected, asked: [] });
  });

  // Catches: a lost answer read as "no position" or as "protected"; types allow both, and the venue may show the legs one by one.
  it('a lost answer is read back leg by leg, each by its own id', async () => {
    const held = { [idOf('entry')]: order(), [idOf('stop_loss')]: exitOrder(), [idOf('take_profit')]: exitOrder() };
    expect(await now(LOST, held)).toEqual({
      now: { is: 'standing', filled: '0.8', set: ['stop_loss', 'take_profit'] },
      asked: [idOf('entry'), idOf('stop_loss'), idOf('take_profit')],
    });
    expect((await now(LOST)).now).toEqual({ is: 'unread', what: 'order' });
    expect((await now(LOST, { ...held, [idOf('entry')]: 'down' })).now).toEqual({ is: 'unread', what: 'order' });
    expect((await now(LOST, { ...held, [idOf('stop_loss')]: 'down' })).now).toEqual({ is: 'unread', what: 'stop_loss' });
  });

  // Catches: an exit the venue is a second late to show called missing, so a second one is set; or one it never shows called unknown for ever.
  it('an exit the venue has no record of is unknown at first, and missing a minute after it was sent', async () => {
    const held = { [idOf('entry')]: order(), [idOf('take_profit')]: exitOrder() };
    expect((await now(LOST, held)).now).toEqual({ is: 'unread', what: 'stop_loss' });
    expect((await now(LOST, held, Date.now() - 60_000)).now).toMatchObject({ is: 'missing', missing: ['stop_loss'], set: ['take_profit'] });
  });

  // Catches: an accepted action with no word on its legs shown as a placed order.
  it('an answer without legs is unknown, and one with them reads as the entry', () => {
    expect(entryAnswer(answered(taken(order())))).toMatchObject({ kind: 'outcome', outcome: { accepted: true, order: { filled: '0.8' } } });
    expect(entryAnswer(answered(refused))).toMatchObject({ kind: 'outcome', outcome: { accepted: false } });
    expect(entryAnswer(answered())).toMatchObject({ kind: 'unknown' });
    expect(entryAnswer(LOST)).toBe(LOST);
  });
});

// Catches: a stop that still waits for a resting order counted as cover for the position already held; the venue lists both as open.
it('an exit that waits for its order is no protection anywhere the desk counts it', () => {
  const position = {
    symbol: 'BTC-PERP',
    side: 'long',
    size: '0.5',
    entryPrice: '96000',
    markPrice: '97000',
    unrealisedPnl: '500',
  } as Parameters<typeof stopOf>[0];
  const stop = (over: Partial<VenueOrder>) =>
    ({
      symbol: 'BTC-PERP',
      side: 'sell',
      status: 'open',
      reduceOnly: true,
      amount: '0.5',
      remaining: '0.5',
      venueClientOrderId: '0x51',
      trigger: { price: '95000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
      ...over,
    }) as VenueOrder;
  const waits = stop({ waitsForEntry: true, venueClientOrderId: '0x52' });
  expect(stopOf(position, { resting: [waits], protections: [], fills: [] })).toEqual({ kind: 'none' });
  expect(exitOf(position, [waits], 'stop_loss')).toBeNull();
  expect(riskOf([position], [waits], () => '-500').noStop).toEqual(['BTC-PERP']);
  const lost = (openOrders: VenueOrder[]) => stopsLost({ positions: [position], openOrders, leaving: new Set(['0x51']) });
  expect(lost([stop({}), waits])).toEqual([{ position, covers: null }]);
  expect(lost([stop({}), stop({ venueClientOrderId: '0x52' })])).toEqual([]);
});
