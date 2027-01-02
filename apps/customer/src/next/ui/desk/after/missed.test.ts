import { expect, it } from 'vitest';
import type { Order, OrderRecord, Past } from '../../../plug';
import { missed, type Seen } from './missed';

const NONE: Seen = {
  from: 0,
  to: 3_600_000,
  trades: [],
  past: [],
  events: [],
  fills: [],
  records: [],
  orders: [],
  positions: [],
  away: null,
  funding: null,
};

// Catches: "nothing happened" over a night whose trades and fills nobody could read.
it('says what couldn’t be read, above everything but a forced close', () => {
  expect(missed(NONE)).toEqual([]);
  expect(missed({ ...NONE, unread: ['trades', 'fills'] }).map((x) => x.words)).toEqual([
    'Your trades and fills can’t be read right now, so this isn’t all',
  ]);
});

// Catches: coins sold by the exchange overnight, named nowhere on the desk, or told again the day after.
it('names what was sold for a loan, above a stop and below a forced close', () => {
  const sold = (id: string, at: number) => ({
    id,
    at,
    what: 'transfer' as const,
    words: 'BTC sold to pay back your loan',
    market: null,
    amount: null,
    state: 'done' as const,
    forLoan: 'BTC',
  });
  expect(missed({ ...NONE, unread: ['fills'], events: [sold('1', 60_000), sold('0', -60_000)] }).map((x) => [x.id, x.words])).toEqual([
    ['1', 'BTC sold to pay back your loan'],
    ['unread', 'Your fills can’t be read right now, so this isn’t all'],
  ]);
});

// Catches: a limit order placed in the morning and filled at noon was told to nobody who left in between, because the exchange dates it by the morning.
it('names an order that filled while they were away, whenever it was placed', () => {
  const order = (id: string): Order => ({
    id,
    market: 'XRP-USDC-PERP',
    side: 'buy',
    kind: 'limit',
    size: '292',
    filled: '292',
    price: '2.05',
    trigger: null,
    closesOnly: false,
    at: -7_200_000,
  });
  const over = (id: string): Past => ({ order: order(id), ended: 'filled', words: '', at: -7_200_000 });
  const went = (id: string, at: number): OrderRecord => ({
    id,
    market: 'XRP-USDC-PERP',
    side: 'buy',
    did: 'opened',
    size: '292',
    price: '2.0487',
    from: at,
    at,
    fills: [id],
    fee: { amount: '0', asset: 'USDC' },
    brings: null,
    whole: null,
  });
  // The second one filled before they left.
  const told = missed({ ...NONE, past: [over('noon'), over('before')], records: [went('noon', 1_800_000), went('before', -60_000)] });
  expect(told.map((x) => x.id)).toEqual(['noon']);
  expect(told[0]!.words).toBe('Your XRP limit filled at 2.0487');
});

// Catches: an order refused or run out while they were away was dated by when it was placed, so nobody heard that it no longer works for them.
it('names an order that was refused or expired while they were away, and none that ended before', () => {
  const over = (id: string, ended: Past['ended'], endedAt?: number): Past => ({
    order: {
      id,
      market: 'SOL-PERP',
      side: 'buy',
      kind: 'limit',
      size: '4',
      filled: '0',
      price: '148',
      trigger: null,
      closesOnly: false,
      at: -7_200_000,
    },
    ended,
    words: '',
    at: -7_200_000,
    ...(endedAt === undefined ? {} : { endedAt }),
  });
  const past = [
    over('refused', 'refused', 1_200_000),
    over('expired', 'expired', 1_200_000),
    over('before', 'refused', -60_000),
    over('unsaid', 'refused'),
  ];
  expect(missed({ ...NONE, past }).map((x) => [x.id, x.words])).toEqual([
    ['refused', 'SOL order refused'],
    ['expired', 'SOL order expired'],
  ]);
});
