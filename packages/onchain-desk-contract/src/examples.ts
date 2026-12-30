import { NETWORK } from './network.js';
import type {
  ActingView,
  DeskView,
  LinkedWallets,
  OrderTerms,
  OrderView,
  OutcomeView,
  PlanView,
  QuoteView,
  WalletView,
} from './schemas.js';

/**
 * Answers as the service gives them, for the screen and its pictures. One person, one evening: ETH costs 2,000 dollars, a block comes every
 * twelve seconds. The test beside this file holds each of them to its schema.
 */
const WALLET = '0x68219a50A2Afac8384FA746D9Cc8baE08E25eADD';
const ACCOUNT = '0x3a8bD6a9f2f5C8F0D1B1e4d1D2C9B7F6E5A40312';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const HOUR = 3_600;
const WEEK = 604_800;
/** 2 January 2027, 09:30 in UTC. */
const NOW = 1_798_882_200;
const at = (seconds: number): string => new Date((NOW + seconds) * 1000).toISOString();
const hash = (two: string): string => `0x${two.repeat(32)}`;
const uid = (two: string, validTo: number): string =>
  `0x${two.repeat(32)}${WALLET.slice(2).toLowerCase()}${validTo.toString(16).padStart(8, '0')}`;

const desk: DeskView = {
  chainId: 11_155_111,
  testnet: true,
  fee: { bps: 2, recipient: NETWORK.fee.recipient, label: 'Our fee' },
  tokens: [...NETWORK.tokens],
  contracts: { ...NETWORK.cow, ...NETWORK.ours },
  limits: { maxOffMarketBps: 500, maxToleranceBps: 500, maxOpenForSeconds: HOUR, maxParts: 1_000 },
  head: { block: '412', time: NOW },
  countedTo: '411',
  relay: 'on',
  practice: {
    gives: [
      { symbol: 'USDC', amount: '10000' },
      { symbol: 'WETH', amount: '5' },
      { symbol: 'ETH', amount: '1' },
    ],
  },
};

const quote: QuoteView = {
  sellToken: USDC,
  buyToken: WETH,
  sellAmount: '500',
  expected: '0.249875',
  atLeast: '0.248625625',
  networkCost: '0.000025',
  ourFee: '0.00005',
  marketValue: '0.25',
  belowMarketBps: 5,
  expiresAt: at(60),
};

const terms = (rest: Pick<OrderTerms, 'sellToken' | 'buyToken' | 'sells' | 'atLeast' | 'endsAt' | 'transactions'>): OrderTerms => ({
  ...rest,
  feeBps: 2,
  guaranteed: false,
});
/** What stands on the screen before anybody signs, for each kind of order. */
const before = {
  swap: terms({ sellToken: USDC, buyToken: WETH, sells: '500', atLeast: '0.248625625', endsAt: NOW + 600, transactions: 1 }),
  limit: terms({ sellToken: USDC, buyToken: WETH, sells: '900', atLeast: '0.5', endsAt: NOW + 4 * WEEK, transactions: 1 }),
  weekly: terms({
    sellToken: USDC,
    buyToken: WETH,
    sells: '1200',
    atLeast: '0.15',
    endsAt: NOW + 600 + 11 * WEEK + HOUR - 1,
    transactions: 2,
  }),
  stop: terms({ sellToken: WETH, buyToken: USDC, sells: '1', atLeast: '1746', endsAt: NOW + 4 * WEEK, transactions: 2 }),
};

const limit: OrderView = {
  uid: uid('a1', NOW + 4 * WEEK),
  kind: 'limit',
  wallet: WALLET,
  sellToken: USDC,
  buyToken: WETH,
  sellAmount: '900',
  atLeast: '0.5',
  validTo: NOW + 4 * WEEK,
  state: 'open',
  note: null,
  fill: null,
  mayStillTrade: false,
  settled: false,
  createdAt: at(-HOUR),
};
const over = (two: string, changed: Partial<OrderView>): OrderView => ({
  ...limit,
  uid: uid(two, NOW - 60),
  kind: 'swap',
  sellAmount: '500',
  atLeast: '0.248625625',
  validTo: NOW - 60,
  settled: true,
  createdAt: at(-660),
  ...changed,
});
const filled = over('b2', {
  state: 'filled',
  fill: { sold: '500', bought: '0.249811', transaction: hash('b3'), block: '371', settled: true },
});
/** It traded, and the network could still take that back for some minutes. */
const filledNow = over('c2', {
  validTo: NOW + 540,
  state: 'filled',
  settled: false,
  note: 'It traded, but not in a final block yet. If the network takes that back, the order can trade again.',
  fill: { sold: '500', bought: '0.249803', transaction: hash('c3'), block: '410', settled: false },
});
const cancelling = over('d2', { validTo: NOW + 540, state: 'cancelling', settled: false });
/** CoW was told to drop it. Until its last second somebody who has it already could still fill it, unless it is ruled out on the chain. */
const cancelled = over('e2', { validTo: NOW + 540, state: 'cancelled', mayStillTrade: true, settled: false });
/** Ruled out on the chain, and the network could still take that back for some minutes. */
const cancelledNow = over('e3', {
  validTo: NOW + 540,
  state: 'cancelled',
  settled: false,
  note: 'You cancelled it on the chain, but not in a final block yet. If the network takes that back, the order can trade again.',
});
const expired = over('f2', { state: 'expired' });
const refused = over('a2', { state: 'refused', note: 'CoW refused it: InsufficientValidTo' });
/** CoW refused it after it had the signature. Until its last second somebody could still fill it, unless it is ruled out on the chain. */
const refusedNow = over('a3', {
  validTo: NOW + 540,
  state: 'refused',
  note: 'CoW refused it: UnsupportedToken',
  mayStillTrade: true,
  settled: false,
});

const FIRST = NOW - WEEK - 1_200;
/** 100 USDC each week, twelve times. The first part traded, the second is open now. */
const weekly: PlanView = {
  schedule: hash('1a'),
  id: hash('11'),
  kind: 'repeat',
  wallet: WALLET,
  account: ACCOUNT,
  sellToken: USDC,
  buyToken: WETH,
  sellPerPart: '100',
  toleranceBps: 100,
  trigger: null,
  atLeast: '0.0125',
  endsAt: FIRST + 11 * WEEK + HOUR - 1,
  feeBps: 2,
  stillTakes: '1100',
  stillUses: '1100',
  state: 'active',
  settled: false,
  canStop: true,
  partsInAll: 12,
  partsFilled: 1,
  parts: Array.from({ length: 12 }, (_, i) => ({
    number: i + 1,
    from: FIRST + i * WEEK,
    to: FIRST + i * WEEK + HOUR - 1,
    state: i === 0 ? ('filled' as const) : i === 1 ? ('open' as const) : ('upcoming' as const),
    funded: i === 0,
    fill: i === 0 ? { sold: '100', bought: '0.04991', transaction: hash('12'), block: '88', settled: true } : null,
  })),
  note: null,
  transaction: hash('13'),
};
/** A part that nobody took in its hour. Nothing left the wallet for it, and the next one comes as planned. */
const weeklyMissed: PlanView = {
  ...weekly,
  id: hash('14'),
  parts: weekly.parts.map((part, i) => (i === 0 ? { ...part, state: 'missed', funded: false, fill: null } : part)),
  partsFilled: 0,
};
const weeklyEnded: PlanView = {
  ...weekly,
  id: hash('15'),
  stillTakes: '0',
  stillUses: '0',
  state: 'stopped',
  settled: true,
  canStop: false,
  parts: weekly.parts.slice(0, 1),
};
const weeklyEndedNow: PlanView = {
  ...weeklyEnded,
  id: hash('16'),
  settled: false,
  note: 'You stopped it, but not in a final block yet. If the network takes that back, the order goes on.',
};

const waiting: PlanView['parts'][number] = { number: 1, from: 0, to: NOW + 4 * WEEK, state: 'open', funded: false, fill: null };
const stop: PlanView = {
  schedule: hash('2a'),
  id: hash('21'),
  kind: 'stop',
  wallet: WALLET,
  account: ACCOUNT,
  sellToken: WETH,
  buyToken: USDC,
  sellPerPart: '1',
  toleranceBps: null,
  trigger: '1800',
  atLeast: '1746',
  endsAt: NOW + 4 * WEEK,
  feeBps: 2,
  stillTakes: '1',
  stillUses: '1',
  state: 'active',
  settled: false,
  canStop: true,
  partsInAll: 1,
  partsFilled: 0,
  parts: [waiting],
  note: null,
  transaction: hash('22'),
};
const stopSold: PlanView = {
  ...stop,
  id: hash('23'),
  stillTakes: '0',
  stillUses: '0',
  state: 'settling',
  partsFilled: 1,
  parts: [
    {
      ...waiting,
      state: 'filled',
      funded: true,
      fill: { sold: '1', bought: '1788.41', transaction: hash('24'), block: '410', settled: false },
    },
  ],
  note: 'It traded, but not in a final block yet. If the network takes that back, the order goes on. You can still stop it for good.',
};

type Balance = WalletView['balances'][number];
const dollars = (changed: Partial<Balance>): Balance => ({
  token: USDC,
  wallet: '10000',
  account: '0',
  home: 'nothing',
  free: '0',
  allowedForOrders: '0',
  neededForOrders: '0',
  allowedForPlans: '0',
  neededForPlans: '0',
  allowedFromAccount: '0',
  neededFromAccount: '0',
  orderApproval: 'right',
  planApproval: 'right',
  accountApproval: 'right',
  ...changed,
});
const ether = (changed: Partial<Balance>): Balance => ({ ...dollars({}), token: WETH, wallet: '5', ...changed });

const empty: WalletView = {
  wallet: WALLET,
  account: ACCOUNT,
  accountExists: false,
  asOf: NOW,
  countedTo: 411,
  countedHash: hash('4b'),
  late: false,
  fuel: '1',
  balances: [dollars({}), ether({})],
  orders: [],
  plans: [],
  begun: [],
  elsewhere: [],
  notes: [],
  withoutUs: { end: [], home: [] },
};
/** Three orders wait: one at a price, one each week, one stop. */
const running: WalletView = {
  ...empty,
  accountExists: true,
  balances: [
    dollars({
      wallet: '9400',
      allowedForOrders: '900',
      neededForOrders: '900',
      allowedForPlans: '1100',
      neededForPlans: '1100',
      allowedFromAccount: '1100',
      neededFromAccount: '1100',
    }),
    ether({ wallet: '5.299721', allowedForPlans: '1', neededForPlans: '1', allowedFromAccount: '1', neededFromAccount: '1' }),
  ],
  orders: [limit, filled],
  plans: [weekly, stop],
};
/** Everything that can be over, and an approval that nothing uses any more, which the person can take away. */
const ended: WalletView = {
  ...empty,
  accountExists: true,
  balances: [
    dollars({
      wallet: '10688.41',
      allowedForOrders: '1000',
      neededForOrders: '500',
      orderApproval: 'high',
      allowedForPlans: '1100',
      neededForPlans: '1100',
      allowedFromAccount: '1100',
      neededFromAccount: '1100',
    }),
    ether({ wallet: '4.049524', account: '0.5', home: 'free', free: '0.5' }),
  ],
  orders: [filledNow, cancelling, cancelled, cancelledNow, expired, refused, filled],
  plans: [stopSold, weeklyMissed, weeklyEnded, weeklyEndedNow],
};
/** The service was away. It shows what it had read and until when, no balance is guessed, and no order can be made before it has caught up. */
const late: WalletView = {
  ...running,
  asOf: NOW - 5 * HOUR,
  countedTo: 96,
  countedHash: hash('60'),
  late: true,
  balances: [],
  notes: [
    'We were away and are reading what happened since. Orders and trades after this time may be missing. Do not place an order again.',
  ],
};

const nobody: LinkedWallets = { wallets: [] };
const linked: LinkedWallets = { wallets: [{ wallet: WALLET, provenAt: at(-WEEK) }] };

/** An answer got lost. What the desk says when it is asked again. */
const outcomes = {
  placed: { key: limit.uid, outcome: 'placed', order: limit },
  notPlaced: { key: uid('9e', NOW + 600), outcome: 'not_placed', order: null },
  notCertain: { key: hash('9f'), outcome: 'not_certain', order: null },
} satisfies Record<string, OutcomeView>;

/** The switch that stops everything asks this. */
const acting = {
  on: {
    isOff: false,
    wallets: [
      {
        wallet: WALLET,
        known: true,
        runs: [{ id: weekly.id, kind: 'repeat' }],
        stays: [
          { id: stop.id, why: 'protects' },
          { id: limit.uid, why: 'waits' },
        ],
        elsewhere: [],
        settled: true,
      },
    ],
  },
  /** Just ended. The network could still take it back for some minutes. */
  offNow: {
    isOff: true,
    wallets: [{ wallet: WALLET, known: true, runs: [], stays: [{ id: stop.id, why: 'protects' }], elsewhere: [], settled: false }],
  },
  unknown: { isOff: false, wallets: [{ wallet: WALLET, known: false, runs: [], stays: [], elsewhere: [], settled: false }] },
} satisfies Record<string, ActingView>;

export const EXAMPLES = {
  now: NOW,
  desk,
  linked: { none: nobody, one: linked },
  quote,
  before,
  wallet: { empty, running, ended, late },
  orders: { limit, filled, filledNow, cancelling, cancelled, cancelledNow, refusedNow, expired, refused },
  plans: { weekly, weeklyMissed, weeklyEnded, weeklyEndedNow, stop, stopSold },
  outcomes,
  acting,
} as const;
