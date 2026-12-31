import { metered, type Meter } from '../venue/client.js';
import { firstHalf, secondHalf, type Asks, type Doubt, type Finding, type FirstHalf } from './look.js';
import { sure } from '@intafaced/feature-kit';

/** When a look finds no room for so long, its turn has come: from then on new orders do not get the room either that it still needs. */
export const LOOK_TURN_MS = 60_000;
/** One of the long lists when nobody knows yet how long it is: 2,000 rows, and for the trades a second page. */
const LONGEST = { trades: 140, history: 120 };
/** Whose an API wallet is. Asked just before "not placed" would be final. */
const OWNER = 60;
/** Status, positions, overall view and open orders cost the same every time. */
const [LIGHT, HEAVY] = [2, 20];
/** So much more than the last time a list may cost before a look is broken off. The newer trades of the second half are paid from it. */
const DEARER = 24;

type List = keyof typeof LONGEST;
/** What the long lists of each account cost the last time. An estimate: the budget always counts what an answer really did cost. */
export class Prices {
  private readonly known = new Map<string, Partial<Record<List, number>>>();
  of(account: string, list: List): number {
    return this.known.get(account)?.[list] ?? LONGEST[list];
  }
  note(account: string, list: List, points: number): void {
    if (this.known.size > 10_000) this.known.clear();
    this.known.set(account, { ...this.known.get(account), [list]: points });
  }
}

class Dearer extends Error {}

export interface Room {
  /** Whether it fits, and enough stays free for new orders. */
  hasRoomForLook(points: number): boolean;
  /** Whether it fits at all now, and whether it ever can. */
  hasAnyRoomForLook(points: number): boolean;
  canEverLook(points: number): boolean;
  /** From the long readings of others at once, and from new orders only with `evenFromOrders`. */
  keepForLook(points: () => number, evenFromOrders: boolean): void;
}
interface Due {
  readonly account: string;
  readonly orders: readonly Doubt[];
}
export interface Rounds {
  readonly room: Room;
  readonly prices: Prices;
  /** Our own clock, for waiting only. */
  now(): number;
  /** What is due: orders of one account in doubt, or some of it that were called "not placed" already. The one that has waited longest first. */
  due(): Promise<readonly Due[]>;
  /** The venue's clock, no later than it really is. */
  time(): Promise<number>;
  asks(account: string, orders: readonly Doubt[]): Asks;
  /** One half, as one piece for this account: nothing else of it is brought up to date meanwhile. */
  inTurn<T>(account: string, run: () => Promise<T>): Promise<T>;
  /** Only a whole look gets here. */
  done(account: string, first: FirstHalf, findings: ReadonlyMap<string, Finding>): Promise<void>;
  /** The list of trades of this account is longer than this service can ever ask for at once, and it only gets longer. So no look will end. */
  neverFits(orders: readonly Doubt[]): Promise<void>;
  /** How long an account waits after a look that failed or said nothing. */
  readonly pauseMs: number;
  warn(message: string, error?: unknown): void;
}

/**
 * Runs the looks: one at a time for the whole service, half by half, each half as soon as all of it fits. So where there is much room both
 * halves come right after each other, and where there is little they come a minute apart. What is known of a first half is only here.
 */
export class Looks {
  private under: { readonly account: string; readonly kind: string; readonly first: FirstHalf } | null = null;
  private waiting: { readonly what: string; readonly since: number } | null = null;
  private readonly notBefore = new Map<string, number>();
  /** When each kind of look of each account had its last turn. One that is due again and again must not keep the others waiting. */
  private readonly lastTurn = new Map<string, number>();
  private turns = 0;

  constructor(private readonly on: Rounds) {}

  /** Goes on as far as there is room. */
  async step(): Promise<void> {
    for (let n = 0; n < 20 && (await this.half()); n += 1);
  }

  private async half(): Promise<boolean> {
    const { room, prices, now } = this.on;
    const next = this.under === null ? this.nextOf(await this.on.due()) : undefined;
    const kind = this.under?.kind ?? next?.kind;
    const account = this.under?.account ?? next?.account;
    if (account === undefined || kind === undefined) {
      this.waiting = null;
      room.keepForLook(() => 0, false);
      return false;
    }
    const orders = this.under?.first.orders ?? sure(next).orders;
    const list: List = this.under === null ? 'trades' : 'history';
    const listed = prices.of(account, list);
    const wallets = list === 'history' ? new Set(orders.flatMap((o) => o.wallet ?? [])).size : 0;
    const price = listed + HEAVY + LIGHT * (orders.length + 2) + OWNER * wallets;
    if (!room.canEverLook(price)) {
      this.on.warn(`a look for ${account} takes ${price} points at once, and this service's share never has room for that`);
      room.keepForLook(() => 0, false);
      this.breakOff(kind, 60);
      await this.on.neverFits(orders);
      return true;
    }
    const what = `${kind} ${list}`;
    if (this.waiting?.what !== what) this.waiting = { what, since: now() };
    const turn = now() - this.waiting.since >= LOOK_TURN_MS;
    if (!(turn ? room.hasAnyRoomForLook(price) : room.hasRoomForLook(price))) {
      room.keepForLook(() => price, turn);
      return false;
    }
    this.waiting = null;
    const whole: Meter = { points: 0 };
    room.keepForLook(() => Math.max(0, price - whole.points), true);
    try {
      await this.on.inTurn(account, () => metered(whole, () => this.ask(account, { kind, orders, half: list, listed })));
    } catch (error) {
      if (!(error instanceof Dearer)) this.on.warn(`a look for an order of ${account} failed and begins again`, error);
      this.breakOff(kind, 1);
    } finally {
      room.keepForLook(() => 0, false);
    }
    return true;
  }

  private async ask(
    account: string,
    { kind, orders, half, listed }: { kind: string; orders: readonly Doubt[]; half: List; listed: number },
  ): Promise<void> {
    const { prices } = this.on;
    const plain = this.on.asks(account, orders);
    /** Remembers the price of a long list, and breaks off when it was dearer than what the room was looked at for. */
    const long = async <T>(list: List, run: () => Promise<T>): Promise<T> => {
      const meter: Meter = { points: 0 };
      const answer = await metered(meter, run).catch((error: unknown) => {
        // Cut off halfway: it costs more than this.
        if (meter.points > listed) prices.note(account, list, meter.points + HEAVY);
        throw error;
      });
      prices.note(account, list, meter.points);
      if (meter.points > listed + DEARER) throw new Dearer(`${list} cost ${meter.points} points and not ${listed}`);
      return answer;
    };
    const asks: Asks = { ...plain, trades: () => long('trades', plain.trades), history: () => long('history', plain.history) };
    if (this.under === null) this.under = { account, kind, first: await firstHalf(asks, await this.on.time(), orders) };
    // All of them turned up in the first half: then there is nothing left to ask.
    if (this.under.first.orders.every((o) => sure(this.under).first.found.has(o.id)) || half === 'history') {
      const { first } = this.under;
      const findings = await secondHalf(asks, first);
      this.under = null;
      await this.on.done(account, first, findings);
      // One that came to a conclusion is not due any more. The others wait.
      this.rest(kind, 1);
    }
  }

  private breakOff(kind: string, pauses: number): void {
    this.under = null;
    this.waiting = null;
    this.rest(kind, pauses);
  }
  private rest(kind: string, pauses: number): void {
    if (this.notBefore.size > 10_000) this.notBefore.clear();
    if (this.lastTurn.size > 10_000) this.lastTurn.clear();
    this.notBefore.set(kind, this.on.now() + pauses * this.on.pauseMs);
    this.lastTurn.set(kind, (this.turns += 1));
  }

  /** Whoever had no turn for the longest time. Among those that never had one, the order in which they are due decides. */
  private nextOf(due: readonly Due[]): (Due & { kind: string }) | undefined {
    return due
      .map((d) => ({ ...d, kind: `${d.account} ${d.orders[0]?.again === true ? 'again' : 'in doubt'}` }))
      .filter(({ kind }) => (this.notBefore.get(kind) ?? Number.NEGATIVE_INFINITY) <= this.on.now())
      .reduce<(Due & { kind: string }) | undefined>(
        (first, d) => (first === undefined || (this.lastTurn.get(d.kind) ?? 0) < (this.lastTurn.get(first.kind) ?? 0) ? d : first),
        undefined,
      );
  }
}
