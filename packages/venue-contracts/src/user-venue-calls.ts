import type { UserVenue, UserVenueSubAccountReads, VenueIntent } from './user-venue.js';

type Calls = UserVenue & UserVenueSubAccountReads;
type Fn = (...args: never[]) => unknown;

export type UserVenueReadName = Exclude<
  { [K in keyof Calls]-?: NonNullable<Calls[K]> extends Fn ? K : never }[keyof Calls],
  'submit' | 'watchBook' | 'watchTrades' | 'watchMarks'
>;

type ArgNames<F> = F extends (...args: infer P) => unknown ? { readonly [I in keyof P]: string } : never;

export interface UserVenueReadSpec<F> {
  readonly path: `/${string}`;
  readonly args: ArgNames<F>;
}

export const USER_VENUE_READS = {
  markets: { path: '/markets', args: ['account'] },
  book: { path: '/book', args: ['symbol', 'depth'] },
  wideBook: { path: '/wide-book', args: ['symbol', 'figures'] },
  preview: { path: '/preview', args: ['account', 'intent'] },
  bestPrices: { path: '/best-prices', args: ['symbol'] },
  perpetualPrices: { path: '/perpetual-prices', args: [] },
  spotDays: { path: '/spot-days', args: [] },
  spotNow: { path: '/spot-now', args: [] },
  fundingHistory: { path: '/funding-history', args: ['symbol', 'since'] },
  priceHistory: { path: '/price-history', args: ['symbol', 'kind', 'since'] },
  trades: { path: '/trades', args: ['symbol', 'limit'] },
  candles: { path: '/candles', args: ['symbol', 'interval', 'query'] },
  pastPrices: { path: '/past-prices', args: ['symbols', 'interval', 'limit'] },
  openInterestChanges: { path: '/open-interest-changes', args: ['hours'] },
  prepare: { path: '/prepare', args: ['account', 'signer', 'intent', 'landBy'] },
  balances: { path: '/balances', args: ['account'] },
  balanceGlance: { path: '/balance-glance', args: ['account'] },
  trailingStopPlaced: { path: '/trailing-stop-placed', args: ['account', 'stop', 'times'] },
  openOrders: { path: '/open-orders', args: ['account'] },
  orderByClientId: { path: '/order-by-client-id', args: ['account', 'venueClientOrderId'] },
  orderHistory: { path: '/order-history', args: ['account', 'opts'] },
  ordersOverTime: { path: '/orders-over-time', args: ['account'] },
  fills: { path: '/fills', args: ['account', 'since', 'past', 'opts'] },
  positions: { path: '/positions', args: ['account', 'opts'] },
  withdrawal: { path: '/withdrawal', args: ['account', 'nonce'] },
  withdrawalTerms: { path: '/withdrawal-terms', args: ['asset', 'account'] },
  depositRoutes: { path: '/deposit-routes', args: [] },
  deposits: { path: '/deposits', args: ['account'] },
  arrivals: { path: '/arrivals', args: ['account', 'past'] },
  departures: { path: '/departures', args: ['account', 'past'] },
  ownMoves: { path: '/own-moves', args: ['account', 'past'] },
  builderFeeApproval: { path: '/builder-fee-approval', args: ['account', 'builder'] },
  feeStatus: { path: '/fee-status', args: ['account'] },
  referral: { path: '/referral', args: ['account'] },
  builderTotals: { path: '/builder-totals', args: ['builder'] },
  builderClaims: { path: '/builder-claims', args: ['builder'] },
  builderAccountMode: { path: '/builder-account-mode', args: ['builder'] },
  agents: { path: '/agents', args: ['account', 'now'] },
  leverage: { path: '/leverage', args: ['account', 'symbol', 'options'] },
  leverageChange: { path: '/leverage-change', args: ['account', 'symbol', 'leverageBps', 'marginMode'] },
  isolatedMargin: { path: '/isolated-margin', args: ['account', 'symbol'] },
  marginChange: { path: '/margin-change', args: ['account', 'nonce'] },
  accountSummary: { path: '/account-summary', args: ['account'] },
  accountHistory: { path: '/account-history', args: ['account', 'range'] },
  accountMode: { path: '/account-mode', args: ['account'] },
  positionMode: { path: '/position-mode', args: ['account', 'symbol'] },
  vaults: { path: '/vaults', args: [] },
  vaultHoldings: { path: '/vault-holdings', args: ['account'] },
  staking: { path: '/staking', args: [] },
  stakingAccount: { path: '/staking-account', args: ['account'] },
  liquidationStatus: { path: '/liquidation-status', args: ['account', 'symbol'] },
  liquidations: { path: '/liquidations', args: ['account', 'since'] },
  insuranceFund: { path: '/insurance-fund', args: [] },
  adlRules: { path: '/adl-rules', args: [] },
  deleverages: { path: '/deleverages', args: ['account', 'since'] },
  liquidationAlerts: { path: '/liquidation-alerts', args: ['symbol', 'limit'] },
  marketMargin: { path: '/market-margin', args: ['account', 'symbol'] },
  scheduledCancel: { path: '/scheduled-cancel', args: ['account', 'signed'] },
  settlements: { path: '/settlements', args: ['account', 'since'] },
  fundingPayments: { path: '/funding-payments', args: ['account', 'since', 'past'] },
  subAccounts: { path: '/sub-accounts', args: ['account', 'wanted'] },
  transfer: { path: '/transfer', args: ['account', 'nonce'] },
  subAccountOpening: { path: '/sub-account-opening', args: ['account'] },
  accountCopy: { path: '/account-copy', args: ['account'] },
  readForCopy: { path: '/read-for-copy', args: ['account', 'from'] },
  visitorReading: { path: '/visitor-reading', args: ['visitor', 'from'] },
  visitorBefore: { path: '/visitor-before', args: ['visitor', 'reading'] },
  visitorTrades: { path: '/visitor-trades', args: ['visitor', 'wanted'] },
  accountBefore: { path: '/account-before', args: ['account', 'reading'] },
  borrowedBooks: { path: '/borrowed-books', args: [] },
  copyAccount: { path: '/copy-account', args: ['account', 'wanted'] },
  undoCopy: { path: '/undo-copy', args: ['account', 'undo'] },
  forgetCopied: { path: '/forget-copied', args: ['account', 'forget'] },
  practiceEarnings: { path: '/practice-earnings', args: ['account', 'range'] },
  practiceWithdrawal: { path: '/practice-withdrawal', args: ['account', 'amount'] },
  loan: { path: '/loan', args: ['account'] },
  lentAndOwed: { path: '/lending', args: ['account'] },
  practiceRuns: { path: '/practice-runs', args: ['account'] },
  startRun: { path: '/start-run', args: ['account', 'wanted'] },
  addToRun: { path: '/add-to-run', args: ['account', 'wanted'] },
  bringRunBack: { path: '/bring-run-back', args: ['account', 'wanted'] },
  replayScenarios: { path: '/replay-scenarios', args: [] },
  replayScenario: { path: '/replay-scenario', args: ['scope', 'scenarioId'] },
  replayFromAddress: { path: '/replay-from-address', args: ['scope', 'from'] },
  replayLookup: { path: '/replay-lookup', args: ['scope', 'req'] },
  replayOwnAccount: { path: '/replay-own-account', args: ['scope', 'account', 'req'] },
  replayRun: { path: '/replay-run', args: ['scope', 'request'] },
} as const satisfies { readonly [K in UserVenueReadName]: UserVenueReadSpec<NonNullable<Calls[K]>> };

export type UserVenueReads = { readonly [K in UserVenueReadName]-?: NonNullable<Calls[K]> };

export function userVenueReads(call: (path: `/${string}`, body: Record<string, unknown>) => Promise<unknown>): UserVenueReads {
  const reads: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const [name, spec] of Object.entries(USER_VENUE_READS)) {
    const names: readonly string[] = spec.args;
    reads[name] = (...args) => call(spec.path, Object.fromEntries(names.map((n, i) => [n, args[i]])));
  }
  return reads as UserVenueReads;
}

export interface UserVenueNotOffered {
  readonly intents: Readonly<Partial<Record<VenueIntent['kind'], string>>>;
  readonly reads: readonly UserVenueReadName[];
}

export const VENUE_LANE_HEADER = 'x-venue-lane';

/** Said where an exchange has answered as much as it does in a minute, with how long that lasts. People read it. */
export const venueBusyWords = (seconds: number): string =>
  `The exchange answers no more requests from here this minute. Try again in ${seconds} s.`;
export const isVenueBusyWords = (words: string): boolean => /^The exchange answers no more requests .* Try again in \d+ s\.$/.test(words);
