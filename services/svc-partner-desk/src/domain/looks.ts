import { metered, type Meter } from '../venue/client.js';
import { firstHalf, secondHalf, type Asks, type Doubt, type Finding, type FirstHalf } from './look.js';
import { sure } from '@intafaced/feature-kit';

/** When a look finds no room for so long, its turn has come: from then on new orders do not get the room either that it still needs. */
export const LOOK_TURN_MS = 60_000;
/** Whose an API wallet is. Asked just before "not placed" would be final. */
const OWNER = 60;
/** What a status or the positions cost, and what a list costs at least. */
const [LIGHT, HEAVY] = [2, 20];
/**
 * What the lists are taken to cost while nobody knows. A long one has 2,000 rows, and the trades a second page. The overall view and the open
 * orders cost the same however long they are, and as much again where the plain list of orders has to complete them.
 */
const AT_FIRST = { trades: 140, history: 120, view: HEAVY, orders: HEAVY };
/** So much more than the last time a list may cost before a look is broken off. The newer trades of the second half are paid from it. */
const DEARER = 24;

type List = keyof typeof AT_FIRST;
/**
 * What the lists of each account cost the last time. An estimate: the budget always counts what an answer really did cost. The trades cost
 * as much as there are since the moment that a search goes back to, so each such moment has its own price.
 */
export class Prices {
  private readonly known = new Map<string, Partial<Record<List, number>>>();
  private readonly searches = new Map<string, Map<number, number>>();
  of(account: string, list: List): number {
    return this.known.get(account)?.[list] ?? AT_FIRST[list];
  }
  note(account: string, list: List, points: number): void {
    if (this.known.size > 10_000) this.known.clear();
    this.known.set(account, { ...this.known.get(account), [list]: points });
  }
  /** The trades from this moment on. Nobody has asked for them yet: then they cost no more than a search that goes back further. */
  ofTrades(account: string, from: number): number {
    const searches = this.searches.get(account) ?? new Map<number, number>();
    const further = [...searches].filter(([since]) => since < from).map(([, points]) => points);
    return searches.get(from) ?? Math.min(AT_FIRST.trades, ...further);
  }
  noteTrades(account: string, from: number, points: number): void {
    this.note(account, 'trades', points);
    if (this.searches.size > 10_000) this.searches.clear();
    const searches = this.searches.get(account) ?? new Map<number, number>();
    if (searches.size >= 100) searches.clear();
    this.searches.set(account, searches.set(from, points));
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
export interface Due {
  readonly account: string;
  readonly orders: readonly Doubt[];
}
/**
 * The searches for these orders of one account: one for all of them together, and one for each that a search could not settle, because there
 * are more trades since than anybody hands out or than we can read. A search goes back to its oldest order, so that one would make the search
 * for every later order end the same way.
 */
export function searchesFor(account: string, orders: readonly Doubt[], most: number): Due[] {
  const together = orders.filter((o) => o.hole !== true).slice(0, most);
  const alone = orders.filter((o) => o.hole === true).slice(0, most);
  return [...(together.length > 0 ? [together] : []), ...alone.map((o) => [o])].map((of) => ({ account, orders: of }));
}
/** What takes turns: those of an account that are searched for one by one have a turn together, so that they hold up nobody else. */
const turnOf = ({ account, orders: [first] }: Due): string =>
  `${account} ${first?.again === true ? 'again' : 'in doubt'}${first?.hole === true ? ' alone' : ''}`;
/** What rests after a search. */
const kindOf = (due: Due): string => (due.orders[0]?.hole === true ? `${turnOf(due)} ${due.orders[0].id}` : turnOf(due));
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
  /** The list of trades since these orders is longer than this service can ever ask for at once, and it only gets longer. So no look will end. */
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
  private under: { readonly account: string; readonly first: FirstHalf } | null = null;
  private waiting: { readonly what: string; readonly since: number } | null = null;
  private readonly notBefore = new Map<string, number>();
  /** When each of `turnOf` had its last turn. One that is due again and again must not keep the others waiting. */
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
    const account = this.under?.account ?? next?.account;
    if (account === undefined) {
      this.waiting = null;
      room.keepForLook(() => 0, false);
      return false;
    }
    const orders = this.under?.first.orders ?? sure(next).orders;
    const due = { account, orders };
    const list: List = this.under === null ? 'trades' : 'history';
    const from = Math.min(...orders.map((o) => o.from));
    const listed = {
      trades: prices.ofTrades(account, from),
      history: prices.of(account, 'history'),
      view: prices.of(account, 'view'),
      orders: prices.of(account, 'orders'),
    };
    const wallets = list === 'history' ? new Set(orders.flatMap((o) => o.wallet ?? [])).size : 0;
    const price = listed[list] + listed[list === 'trades' ? 'view' : 'orders'] + LIGHT * (orders.length + 2) + OWNER * wallets;
    if (!room.canEverLook(price)) {
      this.on.warn(`a look for ${account} takes ${price} points at once, and this service's share never has room for that`);
      room.keepForLook(() => 0, false);
      this.breakOff(due, 60);
      await this.on.neverFits(orders);
      return true;
    }
    const what = `${kindOf(due)} ${list}`;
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
      await this.on.inTurn(account, () => metered(whole, () => this.ask(due, { half: list, from, listed })));
    } catch (error) {
      if (!(error instanceof Dearer)) this.on.warn(`a look for an order of ${account} failed and begins again`, error);
      this.breakOff(due, 1);
    } finally {
      room.keepForLook(() => 0, false);
    }
    return true;
  }

  private async ask(
    { account, orders }: Due,
    { half, from, listed }: { half: List; from: number; listed: Record<List, number> },
  ): Promise<void> {
    const { prices } = this.on;
    const plain = this.on.asks(account, orders);
    const note = (list: List, points: number) =>
      list === 'trades' ? prices.noteTrades(account, from, points) : prices.note(account, list, points);
    /** Remembers the price of a list, and breaks off when it was dearer than what the room was looked at for. */
    const long = async <T>(list: List, run: () => Promise<T>): Promise<T> => {
      const meter: Meter = { points: 0 };
      const answer = await metered(meter, run).catch((error: unknown) => {
        // Cut off halfway: it costs more than this.
        if (meter.points > listed[list]) note(list, meter.points + HEAVY);
        throw error;
      });
      note(list, meter.points);
      if (meter.points > listed[list] + DEARER) throw new Dearer(`${list} cost ${meter.points} points and not ${listed[list]}`);
      return answer;
    };
    /** These two are asked once or twice. When there was no room for the second question, the next look knows that it needs it. */
    const whole = async <T>(list: 'view' | 'orders', run: () => Promise<T>): Promise<T> => {
      const meter: Meter = { points: 0 };
      const answer = await metered(meter, run).catch((error: unknown) => {
        if (meter.turnedAway === true && meter.points >= HEAVY) note(list, meter.points + HEAVY);
        throw error;
      });
      note(list, Math.max(HEAVY, meter.points));
      return answer;
    };
    const asks: Asks = {
      ...plain,
      trades: () => long('trades', plain.trades),
      history: () => long('history', plain.history),
      view: () => whole('view', plain.view),
      openOrders: () => whole('orders', plain.openOrders),
    };
    if (this.under === null) this.under = { account, first: await firstHalf(asks, await this.on.time(), orders) };
    // All of them turned up in the first half: then there is nothing left to ask.
    if (this.under.first.orders.every((o) => sure(this.under).first.found.has(o.id)) || half === 'history') {
      const { first } = this.under;
      const findings = await secondHalf(asks, first);
      this.under = null;
      await this.on.done(account, first, findings);
      // One that came to a conclusion is not due any more. The others wait.
      this.rest({ account, orders }, 1);
    }
  }

  private breakOff(due: Due, pauses: number): void {
    this.under = null;
    this.waiting = null;
    this.rest(due, pauses);
  }
  private rest(due: Due, pauses: number): void {
    if (this.notBefore.size > 10_000) this.notBefore.clear();
    if (this.lastTurn.size > 10_000) this.lastTurn.clear();
    this.notBefore.set(kindOf(due), this.on.now() + pauses * this.on.pauseMs);
    this.lastTurn.set(turnOf(due), (this.turns += 1));
  }

  /** Whoever had no turn for the longest time. Among those that never had one, the order in which they are due decides. */
  private nextOf(due: readonly Due[]): Due | undefined {
    const turn = (d: Due): number => this.lastTurn.get(turnOf(d)) ?? 0;
    return due
      .filter((d) => (this.notBefore.get(kindOf(d)) ?? Number.NEGATIVE_INFINITY) <= this.on.now())
      .reduce<Due | undefined>((first, d) => (first === undefined || turn(d) < turn(first) ? d : first), undefined);
  }
}
