/**
 * Takes positions through past prices. Every stop, target, hour of funding and forced close on the way happens at its own time and
 * price. All markets go through each candle together, as they did: open, the nearer end, the other end, close.
 */
import type { PublicCandle } from '@intafaced/account-reader';
import {
  HOUR,
  ONE,
  div,
  dollars,
  feeOn,
  figures,
  max,
  maintenance,
  min,
  mul,
  parse,
  profitAt,
  sizeStep,
  valueAt,
  type Amount,
  type Look,
  type MarketId,
  type Out,
  type Place,
  type Pos,
  type Price,
  type Time,
} from './sums';

export interface Happened {
  market: MarketId;
  what: 'stop' | 'target' | 'forced';
  at: Time;
  price: Amount;
  /** It was an order for a part of the position. */
  part: boolean;
}

/** External: of a large position the exchange first closes a fifth by force, and for half a minute after that all of it. */
const LARGE = parse('100000');
const FIRST_SHARE = parse('0.2');
const AFTER_FIRST_MS = 30_000;
/** External: under two thirds of what is wanted, the exchange takes the position over with everything behind it. */
const TWO_THIRDS = (2n * ONE) / 3n;

const passed = (p: Pos, what: 'stop' | 'target', trigger: Amount, mark: Amount): boolean =>
  (p.dir === 1) === (what === 'stop') ? mark <= trigger : mark >= trigger;

/** What happens by itself at the prices of one moment. */
class Settling {
  readonly happened: Happened[] = [];
  /** Goes up with everything that changes the place, funding too: then the money runs out somewhere else. */
  changes = 0;
  private readonly closedSome = new Map<MarketId, Time>();

  constructor(
    readonly place: Place,
    private fundedAt: Time,
  ) {}

  at(look: Look): void {
    this.payFunding(look);
    this.wakeParts(look);
    this.fireExits(look);
    this.closeByForce(look);
  }

  private tell(market: MarketId, what: Happened['what'], look: Look, price: Amount, part = false): void {
    this.happened.push({ market, what, at: look.now, price, part });
    this.changes += 1;
  }

  private gone(p: Pos): void {
    this.place.pos = this.place.pos.filter((x) => x !== p);
    this.place.parts = this.place.parts.filter(({ market }) => market !== p.market);
  }

  /** Closes a part of a position, or all of it, at one price. */
  private close(p: Pos, size: Amount, price: Amount, look: Look): void {
    const whole = size === p.size;
    const share = (all: Amount): Amount => (whole ? all : (all * size) / p.size);
    const value = mul(size, price);
    const fee = feeOn(look.market(p.market), value);
    const cost = share(p.cost);
    const own = p.iso === null ? null : share(p.iso);
    const won = p.dir === 1 ? value - cost : cost - value;
    p.size -= size;
    p.cost -= cost;
    if (p.iso !== null && own !== null) p.iso -= own;
    // More than the money that was set apart can't be lost.
    this.place.cash += own === null ? won - fee : max(won - fee, -own);
    if (whole) this.gone(p);
  }

  private payFunding({ now, live }: Look): void {
    const hour = Math.floor(now / HOUR) * HOUR;
    const { place } = this;
    // Wait for the price rather than skip the payment.
    if (hour <= this.fundedAt || place.pos.some((p) => live(p.market) === null)) return;
    const hours = BigInt(Math.round((hour - this.fundedAt) / HOUR));
    for (const p of place.pos) {
      const { funding, index } = live(p.market)!;
      const one = mul(mul(p.size, index), funding);
      const all = dollars(p.dir === 1 ? one : -one) * hours;
      // No more than what stands behind it, its open profit with it.
      const pays = p.iso === null ? all : min(all, max(0n, p.iso + profitAt(p, live(p.market)!.mark)));
      if (p.iso !== null) p.iso -= pays;
      place.cash -= pays;
      if (pays !== 0n) this.changes += 1;
    }
    this.fundedAt = hour;
  }

  private wakeParts(look: Look): void {
    for (const part of this.place.parts) {
      if (!this.place.parts.includes(part)) continue; // it went with the position it belonged to
      const price = look.live(part.market);
      if (price === null) continue;
      if (part.up ? price.mark < part.price : price.mark > part.price) continue;
      this.place.parts = this.place.parts.filter((x) => x !== part);
      const p = this.place.pos.find(({ market, dir }) => market === part.market && dir !== part.dir);
      if (p === undefined) continue;
      this.close(p, min(part.size, p.size), price.mark, look);
      this.tell(part.market, part.up === (part.dir === 1) ? 'stop' : 'target', look, part.price, true);
    }
  }

  private fireExits(look: Look): void {
    for (const p of this.place.pos) {
      const price = look.live(p.market);
      if (price === null) continue;
      const fires = (what: 'stop' | 'target', out: Out | null): boolean => out !== null && passed(p, what, out.price, price.mark);
      const what = fires('stop', p.stop) ? 'stop' : fires('target', p.target) ? 'target' : null;
      if (what === null) continue;
      this.close(p, p.size, price.mark, look);
      this.tell(p.market, what, look, price.mark);
    }
  }

  private closeByForce(look: Look): void {
    for (const p of this.place.pos) {
      const price = look.live(p.market);
      const m = look.market(p.market);
      if (p.iso === null || price === null || m === null) continue;
      const own = p.iso;
      const behind = (): Amount => (p.iso ?? 0n) + profitAt(p, price.mark);
      const wanted = (): Amount => maintenance(m, valueAt(p, price.mark));
      if (behind() >= wanted()) continue;
      if (behind() * 3n >= wanted() * 2n) this.forceOut(p, price, look);
      if (!this.place.pos.includes(p) || behind() >= mul(wanted(), TWO_THIRDS)) continue;
      this.place.cash -= p.iso ?? own;
      this.gone(p);
      this.tell(p.market, 'forced', look, price.mark);
    }
    const shared = this.place.pos.filter((p) => p.iso === null);
    // One price missing makes the whole sum unknown, and nobody is closed on a guess.
    if (shared.length === 0 || shared.some((p) => look.live(p.market) === null)) return;
    const now = (): { behind: Amount; wanted: Amount } => {
      const f = figures(this.place, look);
      return { behind: f.shared, wanted: f.needs };
    };
    const tooLittle = (): boolean => now().behind < now().wanted;
    const farTooLittle = (): boolean => now().behind < mul(now().wanted, TWO_THIRDS);
    if (!tooLittle()) return;
    const largestFirst = shared
      .map((p) => ({ p, value: valueAt(p, look.mark(p.market) ?? 0n) }))
      .sort((a, b) => (a.value > b.value ? -1 : 1));
    for (const { p } of largestFirst) {
      if (!tooLittle() || farTooLittle()) break;
      const price = look.live(p.market);
      if (price !== null) this.forceOut(p, price, look);
    }
    if (now().wanted === 0n || !farTooLittle()) return;
    for (const p of this.place.pos.filter(({ iso }) => iso === null)) {
      this.gone(p);
      this.tell(p.market, 'forced', look, look.mark(p.market) ?? 0n);
    }
    // It takes over everything that stood behind them. Only what was set apart for others is left.
    this.place.cash = this.place.pos.reduce((all, p) => all + (p.iso ?? 0n), 0n);
  }

  private forceOut(p: Pos, { mark }: Price, look: Look): void {
    const size = this.shareOf(p, mark, look);
    this.close(p, size, mark, look);
    this.tell(p.market, 'forced', look, mark);
  }

  private shareOf(p: Pos, mark: Amount, look: Look): Amount {
    if (valueAt(p, mark) <= LARGE || (this.closedSome.get(p.market) ?? 0) > look.now) return p.size;
    this.closedSome.set(p.market, look.now + AFTER_FIRST_MS);
    const m = look.market(p.market);
    const fifth = mul(p.size, FIRST_SHARE);
    return m === null ? fifth : max(sizeStep(m), fifth - (fifth % sizeStep(m)));
  }
}

export interface Way {
  /** It is changed on the way. */
  place: Place;
  /** The market of now: its rules, and today's funding rate. */
  look: Look;
  from: Time;
  /** By the hour, one list for each market with an open position. */
  candles: ReadonlyMap<MarketId, readonly PublicCandle[]>;
  /** More prices at which somebody wants to look. */
  also(id: MarketId): readonly Amount[];
  /** After every moment in which something could happen. `hour` is set when an hour is over: the first one is 0. */
  seen(at: Look, happened: readonly Happened[], hour: number | null): void;
}

interface Leg {
  id: MarketId;
  a: Amount;
  b: Amount;
}

export function walk({ place, look: now, from, candles, also, seen }: Way): void {
  const settling = new Settling(place, from);
  const marks = new Map<MarketId, Amount>();
  const prices = new Map<MarketId, Price>();
  let clock = from;
  const live = (id: MarketId): Price | null => {
    const mark = marks.get(id);
    if (mark === undefined) return null;
    const last = prices.get(id);
    if (last?.mark === mark) return last;
    const price: Price = { mark, index: mark, funding: now.live(id)?.funding ?? 0n, change: null };
    prices.set(id, price);
    return price;
  };
  const look: Look = {
    get now() {
      return clock;
    },
    market: now.market,
    live,
    mark: (id) => marks.get(id) ?? now.mark(id),
  };

  function happen(hour: number | null = null): void {
    settling.at(look);
    seen(look, settling.happened, hour);
  }
  /** Whether the exchange would close something by force at these prices. One price missing, and nobody knows. */
  function under(): boolean {
    const apart = place.pos.some((p) => {
      const mark = marks.get(p.market);
      const m = now.market(p.market);
      return p.iso !== null && mark !== undefined && m !== null && p.iso + profitAt(p, mark) < maintenance(m, valueAt(p, mark));
    });
    if (apart) return true;
    const shared = place.pos.filter((p) => p.iso === null);
    if (shared.length === 0 || shared.some((p) => !marks.has(p.market))) return false;
    const f = figures(place, look);
    return f.shared < f.needs;
  }
  const levels = (id: MarketId): Amount[] => [
    ...place.pos.filter(({ market }) => market === id).flatMap(({ stop, target }) => [stop, target].flatMap((x) => x?.price ?? [])),
    ...place.parts.filter(({ market }) => market === id).map(({ price }) => price),
    ...also(id),
  ];

  /** The next level that one of the prices meets, and how far along the stretch. */
  function nextOn(legs: readonly Leg[]): { at: Amount; hit: { id: MarketId; price: Amount } | null } {
    let at = ONE;
    let hit: { id: MarketId; price: Amount } | null = null;
    for (const { id, a, b } of legs) {
      const here = marks.get(id)!;
      const up = b > a;
      for (const price of levels(id)) {
        if (up ? price <= here || price > b : price >= here || price < b) continue;
        const when = div(price - a, b - a);
        const nearer = hit !== null && hit.id === id && when === at && (up ? price < hit.price : price > hit.price);
        if (hit !== null && when >= at && !nearer) continue;
        at = when;
        hit = { id, price };
      }
    }
    return { at, hit };
  }
  const put = (legs: readonly Leg[], at: Amount): void => {
    for (const { id, a, b } of legs) marks.set(id, at === ONE ? b : a + mul(b - a, at));
  };
  /** Somewhere between the two the money runs out. Gives the first place where it has. */
  function whereUnder(legs: readonly Leg[], from: Amount, to: Amount): Amount {
    let [low, high] = [from, to];
    for (let i = 0; i < 40 && high - low > 1n; i += 1) {
      const middle = (low + high) / 2n;
      put(legs, middle);
      if (under()) high = middle;
      else low = middle;
    }
    return high;
  }
  /** From one set of prices to the next, stopping at every level on the way. */
  function go(legs: readonly Leg[]): void {
    let along = 0n;
    for (;;) {
      const { at, hit } = nextOn(legs);
      const next = max(at, along);
      const arrive = (): void => {
        put(legs, next);
        if (hit !== null) marks.set(hit.id, hit.price);
      };
      arrive();
      if (under()) {
        const place = whereUnder(legs, along, next);
        if (place < next) {
          const before = settling.changes;
          put(legs, place);
          happen();
          along = place;
          if (settling.changes !== before) continue;
        }
        arrive();
        happen();
      } else if (hit !== null) happen();
      along = next;
      if (hit === null) return;
    }
  }

  const hours = [...new Set([...candles.values()].flatMap((list) => list.map(({ openMs }) => openMs)))].sort((a, b) => a - b);
  const byHour = new Map([...candles].map(([id, list]) => [id, new Map(list.map((c) => [c.openMs, c]))]));
  for (const [index, hour] of hours.entries()) {
    clock = hour;
    const ways = [...byHour].flatMap(([id, list]) => {
      const c = list.get(hour);
      if (c === undefined) return [];
      const { open, high, low, close } = c;
      return [{ id, was: marks.get(id), way: close >= open ? [open, low, high, close] : [open, high, low, close] }];
    });
    for (const { id, way } of ways) marks.set(id, way[0]!);
    const jumped = ways.some(({ id, was, way }) => {
      const open = way[0]!;
      if (was === undefined || was === open) return false;
      return levels(id).some((price) => (open > was ? price > was && price <= open : price < was && price >= open));
    });
    if (jumped || under()) happen();
    // The nearer end first, as candles are usually read.
    for (const i of [0, 1, 2]) go(ways.map(({ id, way }) => ({ id, a: way[i]!, b: way[i + 1]! })));
    // The funding of the hour that is over.
    clock = hour + HOUR;
    happen(index);
  }
}
