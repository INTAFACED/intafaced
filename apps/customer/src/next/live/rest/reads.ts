/** What the answers from the own account are told from, and the few questions about it that a page asks before anybody types. */
import { coverOf } from '../../base/cover';
import { dec, ZERO } from '../../../data/decimal';
import type {
  Account,
  Change,
  Dec,
  Event,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  Past,
  Plug,
  Position,
  Quote,
  Time,
  Trade,
  Who,
} from '../../plug';
import type { Move, Place } from '../../plug/money';
import type { PayNow } from '../../plug/pay';
import type { Paid } from '../../plug/rest';
import type { Untold } from '../trades-of';

export interface ToldReads {
  who: Live<Who>;
  account: Live<Account>;
  /** What the last 24 hours brought in the trading account, as every room counts it. */
  day: Live<Change>;
  positions: Live<readonly Position[]>;
  orders: Live<readonly Order[]>;
  past: Live<readonly Past[]>;
  trades: Live<readonly Trade[]>;
  /** Those that ended in the same time and aren't in `trades`, because they began before it. */
  untold: Live<readonly Untold[]>;
  /** Every fee, whatever it was paid for. */
  paid: Live<readonly Paid[]>;
  events: Live<readonly Event[]>;
  /** As the money rooms tell them: open ones first, then the newest. */
  moves: Live<readonly Move[]>;
  places: Live<readonly Place[]>;
  mayLeave: Live<Dec>;
  /** What can be paid to somebody by name. Not there: nobody can be paid that way here. */
  payable?: Live<PayNow>;
  markets: Live<readonly Market[]>;
  quote(market: MarketId): Live<Quote>;
  preview: Plug['preview'];
  /** Trades, fills and events are read back to here. A time before it can't be answered. */
  reach: Time;
  now(): Time;
}

/** Null while nobody knows. */
export const valueOf = <T>(one: Pick<Live<T>, 'read'>): T | null => {
  const now: Known<T> = one.read();
  return now.is === 'known' || now.is === 'old' ? now.value : null;
};
const scaled = (amount: Dec | null | undefined) => dec(amount) ?? ZERO;
export const isAbove = (amount: Dec | null | undefined): boolean => scaled(amount) > ZERO;
/** It has no stop, and that was read. */
export const isBare = (one: Position): boolean => !one.stop && !one.fired && one.guardsRead !== 'unknown' && one.guardsRead !== 'old';
/** Its stop closes only a part of it, or nothing because the liquidation comes first. */
export const isWeak = (one: Position): boolean => /part|late/.test(coverOf(one).is);

/** It left and nobody has seen it arrive. */
export const isUnderWay = (one: Move): boolean => one.endedAt === null;
