/**
 * WHERE A PERSON'S MONEY CAN LIE, part by part of the app. "How much do I have" has one answer, and one place counts it (`live/money/have.ts`). A part that
 * is added to the plug doesn't compile until it says here whether it holds money of theirs and where, and `parts-hold.test.ts` fails until every place
 * that is named here comes out of that count.
 */
import type { Plug } from '../plug.ts';
import type { Where } from '../plug/money.ts';

export type Holds =
  /** It holds nothing: it reads, reckons or asks. */
  | null
  /** What it holds lies there, and the total has it. */
  | { readonly lies: readonly [Where, ...Where[]] }
  /** It holds money that is no longer theirs to count, and says why. */
  | { readonly leftOut: string };
export const PARTS_HOLD: Readonly<Record<keyof Plug, Holds>> = {
  account: { lies: ['trading'] },
  holdings: { lies: ['trading', 'wallet'] },
  money: { lies: ['trading', 'wallet', 'spending'] },
  protected: { lies: ['protected'] },
  alone: { lies: ['ideas'] },
  fromWallet: { lies: ['orders'] },
  pay: {
    leftOut:
      'Money in a link has left for whoever opens it. It stands in the list of payments until somebody does, and can be taken back there.',
  },
  // it reads the past of somebody's address and sends no order
  follow: null,
  mode: null,
  who: null,
  // whether the exchange lets a stop follow the price
  trails: null,
  manyTargets: null,
  stopEntries: null,
  markets: null,
  quotes: null,
  quote: null,
  book: null,
  prints: null,
  candles: null,
  lately: null,
  interestSince: null,
  hourlyRsi: null,
  dates: null,
  glass: null,
  worth: null,
  change: null,
  changeUntil: null,
  changeSince: null,
  fees: null,
  began: null,
  since: null,
  owned: null,
  seen: null,
  positions: null,
  orders: null,
  // A schedule reserves nothing. Each actual fill is already in the trading account.
  spreads: null,
  overTime: null,
  fills: null,
  payPlan: null,
  // what somebody asks to pay with a card of theirs: the dollars lie in the wallet
  cardAsks: null,
  // a cashier asks for a refund: what it moves lies with the shop
  shopAsks: null,
  // refunds that wait to leave: the dollars still lie in the wallet, which counts them
  backsWait: null,
  // another wallet for what they sell: it moves nothing that is there
  intoWaits: null,
  previewBill: null,
  editPayday: null,
  payFills: null,
  readPayHistory: null,
  trades: null,
  records: null,
  notes: null,
  checks: null,
  measured: null,
  deal: null,
  past: null,
  beside: null,
  events: null,
  sums: null,
  reading: null,
  dangers: null,
  dangersWith: null,
  insights: null,
  glance: null,
  story: null,
  gained: null,
  holds: null,
  told: null,
  became: null,
  noticeScope: null,
  watchlist: null,
  bills: null,
  preview: null,
  previewChanges: null,
  setting: null,
  slippage: null,
  marginFor: null,
  whatIf: null,
  lasts: null,
  warmLasts: null,
  // it takes note of a press and shows nothing
  tried: null,
  usualStop: null,
  usualSize: null,
  unsent: null,
  fits: null,
  lived: null,
  say: null,
  review: null,
  send: null,
  look: null,
  ownWallets: null,
  examples: null,
  looking: null,
  borrowed: null,
  toWatch: null,
  kept: null,
  lastPicture: null,
  daily: null,
  person: null,
  copy: null,
  // the finished trades of a public address, to look at
  real: null,
  runs: null,
  nextDoor: null,
  rest: null,
  promise: null,
  waits: null,
  scanAlerts: null,
  leaving: null,
  also: null,
  walkAway: null,
  watchAway: null,
  shared: null,
  replay: null,
  lab: null,
  // each room says itself what it couldn't read
  more: { lies: ['savings'] },
  replayAt: null,
  longAgo: null,
  replayUntil: null,
  lines: null,
  stopSold: null,
  safeMoney: null,
  // it says what of the places above can be paid with, and moves nothing
  spend: null,
};
