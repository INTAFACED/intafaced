import type { VenueFill, VenueOrder } from '../../src/venue/client.js';
import { fits, type Seen, type Trade } from '../../src/domain/chain.js';
import { listsAreBehind, saysOf, tradesAreGone, type Asks, type Doubt, type Known } from '../../src/domain/look.js';

export const DEADLINE = 1_000;
export const doubt = (id = 'a'): Doubt => ({ id, cloid: `0x${id}`, coin: 'BTC', deadline: DEADLINE, from: 900 });
export const named = (id: string, status: string): VenueOrder => ({ cloid: `0x${id}`, status }) as VenueOrder;
export const trade = (from: bigint, to: bigint, time: number): VenueFill =>
  ({
    time,
    coin: 'BTC',
    tid: String(time),
    startPosition: from,
    size: to > from ? to - from : from - to,
    side: to > from ? 'buy' : 'sell',
  }) as VenueFill;

/** What is true at the venue, and what it shows. A test changes it when a certain question comes, just before the answer or just after it. */
export class Venue {
  now = 2_000;
  /** What the positions name as their time, when it is not now. */
  stands: number | null = null;
  position = 0n;
  before: bigint | null = 0n;
  /** When that was read. */
  readonly beforeAt = 900;
  trades: VenueFill[] = [];
  history: VenueOrder[] = [];
  open: VenueOrder[] = [];
  status: VenueOrder | null = null;
  /** What we know from the answers to other orders of the account, and the positions that other calls of ours have read. */
  known: Known = { orders: [], trades: [] };
  noted: Seen[] = [];
  /** The open orders in the overall view. Null: the row is there and cannot be read. */
  viewed = new Map<string, VenueOrder | null>();
  /** What was stored for good, in this order. */
  arrived: [string, VenueOrder | null][] = [];
  fails = new Set<string>();
  asked: string[] = [];
  after: Record<string, () => void> = {};

  private answer<T>(question: string, value: () => T): T {
    this.asked.push(question);
    if (this.fails.has(question)) throw new Error(`${question} failed`);
    const said = value();
    this.now += 10;
    this.after[question]?.();
    return said;
  }
  private held = () => {
    const position = this.position;
    return { at: this.stands ?? this.now, of: () => position };
  };
  private read = (all: VenueFill[]) => ({ from: 0, to: Number.POSITIVE_INFINITY, all: [...all], found: [], holes: [], whole: true });
  asks = (): Asks => ({
    status: async () => this.answer('status', () => this.status),
    positions: async () => this.answer('positions', this.held),
    trades: async () => this.answer('trades', () => this.read(this.trades)),
    tradesSince: async (began) => this.answer('newer trades', () => this.read(this.trades.filter((f) => f.time >= began))),
    view: async () => this.answer('view', () => ({ ...this.held(), open: new Map(this.viewed) })),
    arrived: async (order, at) => void this.arrived.push([order.id, at]),
    history: async () => this.answer('history', () => [...this.history]),
    openOrders: async () => this.answer('open orders', () => [...this.open]),
    explained: async (_order, read, { held, began }) => {
      const all = read.all.map((f): Trade => ({
        id: f.tid,
        time: f.time,
        side: 'doubtful',
        from: f.startPosition,
        to: f.side === 'buy' ? f.startPosition + f.size : f.startPosition - f.size,
      }));
      if (tradesAreGone(this.known, read, began)) return 'hole';
      const behind = listsAreBehind(this.known, read, began);
      if (this.before === null) return saysOf('unclear', behind);
      return saysOf(fits(all, [{ at: this.beforeAt, position: this.before }, ...this.noted, ...held]), behind);
    },
  });
}
