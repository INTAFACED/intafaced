export { approved, localRail } from './approved.js';
export interface RailOrder {
  key: string;
  minor: bigint;
  currency: string;
  payee: unknown;
  reference: string | null;
  deadline: Date;
}
export type Outcome =
  | { state: 'done'; reference: string; receipt: { minor: bigint; currency: string; feeMinor: bigint | null } }
  | { state: 'part'; reference: string; doneMinor: bigint; more: boolean }
  | { state: 'waiting'; reference: string }
  | { state: 'refused'; why: string; ofAll: boolean }
  | { state: 'unclear'; why: string }
  | { state: 'wrong'; reference: string; why: string };
export interface CardShop {
  name: string;
  category: string;
  country: string;
  online: boolean;
}
export type Notice =
  | { is: 'ask'; id: string; card: string; minor: bigint; currency: string; shop: CardShop; answerBy: Date }
  | { is: 'advice'; id: string; card: string; ask: string; approved: boolean; source: 'bank' | 'timeout' | 'stand-in' }
  | { is: 'cleared'; id: string; ask: string | null; minor: bigint; currency: string; last: boolean }
  | { is: 'released' | 'refund' | 'dispute' | 'won' | 'lost'; id: string; ask: string; minor: bigint; currency: string }
  | { is: 'fact'; id: string; key: string | null; reference: string; outcome: Outcome | { state: 'reversed'; minor: bigint } };
export interface Rail {
  readonly id: string;
  takes(order: RailOrder): boolean;
  start(order: RailOrder, remember: (reference: string) => Promise<void>): Promise<Outcome>;
  /** Read-only, including when the first answer never arrived. */
  look(order: RailOrder): Promise<Outcome>;
  readNotice(headers: Headers, raw: Uint8Array): Notice | null;
}

export { compareWays, type Bill, type Quote } from './quote.js';
export { checksum, looksLikeCode, readCode, readShop, type ScannedShop, type Unread } from './scan.js';
export { testCounter, type Route } from './counter.js';
export { tryTaps, tryPhone } from './taps.js';
export { bankAccount } from './account.js';
export * from './abroad.js';
export { isFresh, judgeRate, RATE_LIMITS, type Rate, type RateClosed, type RateLimits, type RateQuote } from './rates.js';
export * from './passes.js';
export { code128 } from './bars.js';
