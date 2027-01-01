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
  TradesView,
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
/**
 * What the order account agreed to for these, and the two numbers that follow from it. Written out, because the code that works them out isn't loaded with
 * this file; the test beside it does so (`provenPlan`).
 */
const REPEATS =
  '0x0000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238000000000000000000000000fff9976782d46cc05630d1f6ebab18b2324d6b1400000000000000000000000068219a50a2afac8384fa746d9cc8bae08e25eadd0000000000000000000000000000000000000000000000000000000005f5e100000000000000000000000000000000000000000000000000002c68af0bb14000000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000006b2f84680000000000000000000000000000000000000000000000000000000000093a800000000000000000000000000000000000000000000000000000000000000e1000000000000000000000000000000000000000000000000000000000000000643490b3f49a72e0a7bd186e8982f43687fdc9da646e280e4de9312cfd521dccca';
const STOPS =
  '0x000000000000000000000000fff9976782d46cc05630d1f6ebab18b2324d6b140000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c723800000000000000000000000068219a50a2afac8384fa746d9cc8bae08e25eadd0000000000000000000000000000000000000000000000000de0b6b3a7640000000000000000000000000000000000000000000000000000000000006811d88000000000000000000000000000000000000000000000006194049f30f7200000000000000000000000000000000000000000000000000000000000006b5dad98ef1662e699409bfbc67caa123d66d28148f82bd5af9b688406e4eec1f637435e';
const made = (
  kind: 'repeat' | 'stop',
  salt: string,
  both: Pick<PlanView, 'id' | 'schedule'>,
): Pick<PlanView, 'id' | 'schedule' | 'params'> => ({
  ...both,
  params: {
    handler: kind === 'repeat' ? NETWORK.ours.repeatOrder : NETWORK.ours.stopOrder,
    salt: hash(salt),
    staticInput: kind === 'repeat' ? REPEATS : STOPS,
  },
});

/** 100 USDC each week, twelve times. The first part traded, the second is open now. */
const weekly: PlanView = {
  ...made('repeat', '11', {
    id: '0x104c16bfc7270207caca534f4b54229b19084f01a7d73701427e60584580b2b1',
    schedule: '0x9df60cb808708b8eb9200c287315397449c7f7bab0171631a969fbfa6be4c759',
  }),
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
  ...made('repeat', '14', {
    id: '0x46656ffec308f1a431edf089c4a291955f07c8d352b744471d4f81b6f65a7962',
    schedule: '0xc700b70d7b96a9ab5e3c2e2e3743cd7d3aad06de314f7ff3c388b07a5dba14d8',
  }),
  parts: weekly.parts.map((part, i) => (i === 0 ? { ...part, state: 'missed', funded: false, fill: null } : part)),
  partsFilled: 0,
};
const weeklyEnded: PlanView = {
  ...weekly,
  ...made('repeat', '15', {
    id: '0x15cb5395133c73df71a04b98a3e830ce929cac8690896603b788c372cb09cd30',
    schedule: '0xd9d2dd06a12e07e29ad9b2e4d2b7519915631455da0f5e59bb4850ccc302d723',
  }),
  stillTakes: '0',
  stillUses: '0',
  state: 'stopped',
  settled: true,
  canStop: false,
  parts: weekly.parts.slice(0, 1),
};
const weeklyEndedNow: PlanView = {
  ...weeklyEnded,
  ...made('repeat', '16', {
    id: '0x4fd4a8c8a5a9907025e09a40d84917bdd34109bd9d0ede52ca2686887cdd9e7a',
    schedule: '0x37383512b701e8b274732dd0249934806fa6b853081f9dfac98b323f80033496',
  }),
  settled: false,
  note: 'You stopped it, but not in a final block yet. If the network takes that back, the order goes on.',
};

const waiting: PlanView['parts'][number] = { number: 1, from: 0, to: NOW + 4 * WEEK, state: 'open', funded: false, fill: null };
const stop: PlanView = {
  ...made('stop', '21', {
    id: '0x24a8420862d4c5f380dfd3ba1d033ddcde7e45df1996965c21799e93ad791647',
    schedule: '0x48968e694834da800eac1537caf47a50c81e8b84c92d422bff715e47457cac26',
  }),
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
  ...made('stop', '23', {
    id: '0xfbade394a4403a3bdb32e6338f6e1f9f220be4680d5d239527380f9b71fa864e',
    schedule: '0x695c866ba95e8bd81a477b638b85ecc4757d91a1d4e1f8759837ad25447589d2',
  }),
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
      allowedForOrders: '1500',
      neededForOrders: '1000',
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

const traded = (
  two: string,
  trade: Pick<TradesView['trades'][number], 'sold' | 'bought' | 'transaction' | 'block' | 'settled' | 'at'>,
) => ({
  uid: uid(two, NOW + HOUR),
  sellToken: USDC,
  buyToken: WETH,
  ...trade,
});
/** The same trades as in the wallet's own answer, and one of which nobody has said yet when it was. */
const trades = {
  none: { wallet: WALLET, trades: [], more: false },
  some: {
    wallet: WALLET,
    trades: [
      traded('c2', { sold: '500', bought: '0.249803', transaction: hash('c3'), block: '410', settled: false, at: NOW - 24 }),
      traded('b2', { sold: '500', bought: '0.249811', transaction: hash('b3'), block: '371', settled: true, at: NOW - 492 }),
      traded('d2', { sold: '100', bought: '0.04991', transaction: hash('12'), block: '88', settled: true, at: null }),
    ],
    more: false,
    given: [
      { symbol: 'USDC', amount: '10000', at: NOW - WEEK },
      { symbol: 'WETH', amount: '5', at: NOW - WEEK },
      { symbol: 'ETH', amount: '1', at: NOW - WEEK },
    ],
  },
} satisfies Record<string, TradesView>;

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
  trades,
  acting,
} as const;
