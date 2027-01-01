/**
 * EXAMPLE ANSWERS, for a screen that is built before the service runs and for tests. Each one parses as the answer of its call. The money, the
 * transactions and the signatures are made up, and nothing in the product may show them.
 */
import type { DayPoint, Fill, Holding, Move, Overview, SavingsDay, SignPart, ToSign } from './schemas.js';

const T0 = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const move = (n: number, state: Move['state'], more: Partial<Move> = {}): Move => {
  const isIn = state === 'arrived' || state === 'done';
  return {
    id: id(n),
    way: 'in',
    because: 'level',
    state,
    final: state === 'done' || state === 'not_done',
    amount: '800',
    why: state === 'not_done' ? 'ran_out' : null,
    fee: isIn ? { amount: '0.0000021', coin: 'ETH' } : null,
    transaction: isIn ? { hash: `0x${String(n).padStart(64, '0')}`, url: null } : null,
    at: at(-n),
    ...more,
  };
};
const holding = (more: Partial<Holding> = {}): Holding => ({
  worth: '802.181243',
  canLeaveNow: '802.181243',
  why: null,
  earned: '2.181243',
  putIn: '800',
  takenOut: '0',
  lostAt: null,
  ...more,
});
const on: Overview = {
  asOf: { block: '1200', at: T0 },
  wallet: true,
  coin: 'USDC',
  network: 'Base Sepolia',
  dollars: { chainId: 84532, token: `0x${'d0'.repeat(20)}` },
  at: [`0x${'5a'.repeat(20)}`, `0x${'b0'.repeat(20)}`],
  practice: true,
  state: 'on',
  plan: { keep: '200', most: '10000', until: at(365 * 24 * 60) },
  canSignStop: false,
  free: '200',
  freeAt: T0,
  coming: '0',
  spokenFor: '0',
  spokenBy: [],
  savings: holding(),
  rate: { percent: '3.3', paidBy: 'practice', poolHas: '100802.18', poolLent: '66529.43' },
  next: null,
  walletOff: false,
  held: null,
  offers: { from: null, keep: '200', most: '10000', leastMove: '10' },
  moves: [move(60, 'done')],
  practiceDay: 'calm',
};
const nothing = holding({ worth: '0', canLeaveNow: '0', earned: '0', putIn: '0' });

/** What somebody can meet, by a name for it. */
export const overviews = {
  /** Never switched on. `offers.keep` is what they paid in the last fourteen days. */
  off: { ...on, state: 'off', plan: null, free: '1000', savings: nothing, moves: [] },
  starting: { ...on, state: 'starting', free: '1000', savings: nothing, moves: [] },
  on,
  /** More has come in, and goes into savings by itself. */
  more: { ...on, free: '450', next: { amount: '250', from: at(9), again: false } },
  onItsWay: { ...on, moves: [move(1, 'sending', { amount: '250' }), move(60, 'done')] },
  /** The pool can't pay it all out right now. */
  short: {
    ...on,
    savings: holding({ canLeaveNow: '120.5', why: 'lent_out' }),
    rate: { percent: '4.97', paidBy: 'practice', poolHas: '100802.18', poolLent: '100681.68' },
    practiceDay: 'dry',
  },
  /** A loan was lost, and everybody in the pool carries a part of it. */
  loss: { ...on, savings: holding({ worth: '775.32', canLeaveNow: '775.32', earned: '-24.68', lostAt: at(-5) }) },
  mustSign: { ...on, state: 'must_sign' },
  /** They froze their account: nothing moves by itself. */
  frozen: { ...on, free: '450', held: 'frozen' },
  stopping: {
    ...on,
    state: 'stopping',
    plan: null,
    canSignStop: true,
    coming: '802.181243',
    savings: holding({ canLeaveNow: '0', why: 'on_its_way' }),
    moves: [move(1, 'sending', { way: 'out', because: 'off', amount: '802.181243' }), move(60, 'done')],
  },
  /** They have another wallet since, and their savings lie at the one before it. */
  elsewhere: {
    ...on,
    elsewhere: `0x${'e1'.repeat(20)}`,
    free: null,
    freeAt: null,
    coming: null,
    spokenFor: null,
    spokenBy: null,
  },
  /** The network can't be seen. No sum is said, and none is nothing. */
  unseen: { ...on, asOf: null, free: null, freeAt: null, coming: null, spokenFor: null, spokenBy: null, savings: null, rate: null },
  /** Their wallet is one of another app, and savings only belong to one of ours. */
  noWallet: {
    ...on,
    asOf: null,
    wallet: false,
    state: 'off',
    plan: null,
    free: null,
    freeAt: null,
    coming: null,
    spokenFor: null,
    spokenBy: null,
    savings: null,
    rate: null,
    moves: [],
  },
} as const satisfies Readonly<Record<string, Overview>>;

const DAY = T0.slice(0, 10);
const opens: DayPoint = {
  block: '900',
  at: new Date(Date.parse(DAY) - 2_000).toISOString(),
  wallet: '1000',
  worth: '0',
  putIn: '0',
  takenOut: '0',
  earned: '0',
};
const closes: DayPoint = { block: '1200', at: T0, wallet: '200', worth: '802.181243', putIn: '800', takenOut: '0', earned: '2.181243' };
export const days = {
  /** $800 went from the wallet into savings, and earned $2.18 there. */
  today: { day: DAY, opens, closes, earned: '2.181243' },
  /** The network can't say what was there as the day began. */
  unread: { day: DAY, opens: null, closes, earned: null },
} as const satisfies Readonly<Record<string, SavingsDay>>;

const out = (state: Move['state'], more: Partial<Move> = {}) => move(7, state, { way: 'out', because: 'payment', amount: '500', ...more });
const fill = (n: number, state: Fill['state'], moved: Move | null): Fill => ({ id: id(100 + n), need: '500', state, move: moved });
export const fills: readonly Fill[] = [
  fill(1, 'enough', null),
  fill(2, 'coming', out('sending')),
  fill(3, 'there', out('arrived')),
  fill(4, 'not_there', out('not_done', { why: 'pool_short' })),
];

export const toSign = (part: SignPart): ToSign => ({
  part,
  typedData: {
    domain: { name: 'INTAFACED Savings', version: '1', chainId: 84532, verifyingContract: `0x${'5a'.repeat(20)}` },
    types: {
      StopSavings: [
        { name: 'person', type: 'address' },
        { name: 'number', type: 'uint256' },
      ],
    },
    primaryType: 'StopSavings',
    message: { person: `0x${'11'.repeat(20)}`, number: '1' },
  },
});
