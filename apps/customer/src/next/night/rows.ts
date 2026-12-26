/** Each position with what stands between it and a forced close: its stops in time, and who shares its money. */
import type { Missing } from './answer';
import type { Exit, Facts, Open } from './facts';
import {
  HOUR,
  ONE,
  abs,
  div,
  feeOn,
  figures,
  forcedCloseOf,
  max,
  min,
  mul,
  parse,
  sizeStep,
  sum,
  toStep,
  valueAt,
  type Amount,
  type Figures,
  type Look,
  type MarketId,
  type Place,
  type Pos,
} from './sums';
import { MOST, ONE_BY_ONE, THIN, behind, feeOf, stands, takes, type Leg, type Loose, type Sure } from './worst';

/** A stop nearer to the price than this goes off in an ordinary hour, so none is offered. */
const CLOSE = parse('0.005');
/** Ten percent is a price of five figures, so a hair less is ten percent too. */
const ALL_OF_IT = MOST - parse('0.001');
const ROOM_CAP = parse('0.85');
const MIN_WIDE_AWAY = parse('0.0015');
const MAX_LONG_WIDE_AWAY = parse('0.95');
/** Binary-search rounds on the shared shrink factor: 2^-20 < 10^-6, finer than every 5-sig-fig market tick. */
const SHRINK_STEPS = 20;

/** One coin's worst adverse 24-hour move over the past year, as positive decimal shares. */
export interface WorstDay {
  readonly down: string | null;
  readonly up: string | null;
}

export interface Row extends Leg {
  open: Open;
  place: Place;
  /** The nearer of the forced close worked out for the end of the night and the one the exchange shows now. */
  forced: Amount | null;
  /** Null: nothing is missing. Its stops cover all of it, or it needs none (`letGo`). */
  what: Missing | null;
  /** How much of the position its stops in time cover. */
  share: Amount;
  /** The dollars that funding takes until then, at today's rate and price. */
  hold: Amount;
  /** Stops that come before the forced close and still don't hold, and how far past their price they do. */
  fell: readonly Sure[];
  upTo: Amount | null;
  /** Its stop goes with a smaller target. */
  hangs: boolean;
  /** Only because waiting orders for coins count as paid. */
  paying: boolean;
}

export const hoursOf = ({ paid, until }: Facts): number => Math.max(0, Math.floor(until / HOUR) - Math.floor(paid / HOUR));
const ahead = ({ dir }: Pos | Open, mark: Amount, price: Amount): boolean => price > 0n && (dir === 1 ? price < mark : price > mark);

/**
 * Stops on the losing side, and those of them that sell at the market whatever happens on the way, the nearest first. Once these close
 * all of it, one farther away is no longer needed, and then it says nothing about how far the price can go.
 */
export function stopsOf(open: Open, mark: Amount): { firm: readonly Exit[]; sure: readonly Exit[] } {
  const dir = BigInt(open.dir);
  const firm = open.exits.filter(({ kind, price }) => kind === 'stop' && ahead(open, mark, price));
  const free = firm
    .filter((x) => !x.limited && !x.hangs && dir * (x.price - x.worst) >= mul(x.price, ALL_OF_IT))
    .sort((a, b) => (a.price > b.price === (open.dir === 1) ? -1 : 1));
  let left = open.size;
  const sure = free.filter(({ size }) => {
    const needed = left > 0n;
    left -= size;
    return needed;
  });
  return { firm, sure };
}

/** `sums` are those of the whole place. */
export function rowOf(open: Open, pos: Pos, place: Place, f: Facts, sums: Figures): Row {
  const market = f.look.market(open.market)!;
  const price = f.look.live(open.market)!;
  const { mark } = price;
  const dir = BigInt(open.dir);
  const shown = open.forced;
  const ours = f.money ? forcedCloseOf(place, f.look, pos, sums) : shown;
  const nearer = open.dir === 1 ? max : min;
  const forced = ours === null || shown === null ? (ours ?? shown) : nearer(ours, shown);
  const { firm, sure } = stopsOf(open, mark);
  // Where the money is shared, a nearer stop can move the forced close away from the next one. That is for the sum of all.
  const outs = sure.filter((x) => forced === null || (f.money && pos.iso === null) || dir * (x.price - forced) > 0n);
  const loose = firm.filter((x) => !outs.includes(x));
  const share = min(ONE, div(sum(outs.map(({ size }) => size)), open.size, 'floor'));
  const hangs = firm.some((x) => x.hangs);
  const why = (): Missing => {
    if (outs.length > 0) return 'small stop';
    if (sure.length > 0) return 'late stop';
    if (hangs) return 'unsure stop';
    return firm.length > 0 ? 'limit stop' : 'no stop';
  };
  const hold = mul(mul(open.size, price.index), price.funding) * dir * BigInt(hoursOf(f));
  return {
    open,
    pos,
    place,
    market,
    mark,
    forced,
    outs,
    loose,
    // One that sells no worse than the price now only helps.
    other: [...open.other, ...open.exits.filter((x) => !firm.includes(x)).map((x) => ({ ...x, anywhere: false }))].filter(
      ({ anywhere, worst }) => anywhere || dir * (mark - worst) > 0n,
    ),
    what: share === ONE ? null : why(),
    share,
    hold,
    fell: [],
    upTo: null,
    hangs,
    paying: false,
  };
}

/** Whoever stands on the same money: a position with margin of its own alone, or all that share the account's. */
export interface Pot {
  rows: readonly Row[];
  /** What all of them take while they stand still, and at their worst. */
  still: Amount;
  worst: Amount;
  /** Behind them, funding paid. */
  money: Amount;
  /** What waiting orders for coins have already been counted to take out of it. */
  spent: Amount;
}
export const takesNow = (r: Row): Amount => stands(r, r.mark);
/** A stop in time takes out all of it. */
export const isCovered = ({ what, share }: Row): boolean => what === null && share === ONE;
/** Nothing closes all of it, and it needs nothing: it takes all it is worth now, because no price is lower than zero. */
const takesAtZero = (r: Row): Amount => valueAt(r.pos, r.mark);
export const takesAtWorst = (r: Row): Amount => (isCovered(r) ? takes(r) : r.what === null ? takesAtZero(r) : takesNow(r));
export const total = (rows: readonly Row[], of: (r: Row) => Amount): Amount => sum(rows.map(of));

/** `was` is the same place before the night's funding: there the exchange shows its own forced closes. */
export function potsOf(rows: readonly Row[], place: Place, was: Place, look: Look, spent: Amount): Pot[] {
  const before = figures(was, look);
  const mine = rows.filter((r) => r.place === place);
  const shared = mine.filter((r) => r.pos.iso === null);
  return [...mine.filter((r) => r.pos.iso !== null).map((r) => [r]), ...(shared.length > 0 ? [shared] : [])].map((pot) => {
    // Where the exchange shows a forced close that is a little nearer than ours, it is right.
    const less = pot.reduce((most, r) => {
      const { open } = r;
      const ours = forcedCloseOf(
        was,
        look,
        was.pos.find(({ market }) => market === open.market)!,
        before,
      );
      if (open.forced === null || ours === null) return most;
      return max(most, stands(r, ours) - stands(r, open.forced));
    }, 0n);
    return {
      rows: pot,
      still: total(pot, takesNow),
      worst: 0n,
      money: behind(place, look, pot[0]!.pos) - less,
      spent: pot === shared ? spent : 0n,
    };
  });
}

/** The same pot once each position that is more than the market would take has been made as small as it says. Selling that costs money. */
function fitted(pot: Pot, fits: Facts['fits']): Pot {
  let { money } = pot;
  const rows = pot.rows.map((r) => {
    const size = fits.get(r.open.market);
    if (size === undefined || (r.what === null && !isCovered(r))) return r;
    // The fee counts at the worst price it's sold at. For a short that is a higher one.
    const cost = mul(mul(r.pos.size - size, r.mark), THIN + mul(feeOf(r.market), ONE + THIN));
    money = (r.pos.iso === null ? money : (money * size) / r.pos.size) - cost;
    return { ...r, pos: { ...r.pos, size } };
  });
  return { ...pot, rows, money };
}

/**
 * Takes a long without a stop off the list where the exchange can't close it by force: all that hang on the same money still hold when
 * each of these falls to zero, while the others go to the worst their stops allow. A short is never one of these, because a price can
 * rise without an end. Where shorts still miss their stop, it counts as if they had the ones that `repairsOf` gives them. `all`: every
 * position on this money is in the pot, and its margin is understood. `aside`: dollars the exchange's forced closes don't confirm.
 */
export function letGo(pot: Pot, fits: Facts['fits'], { all, aside }: { all: boolean; aside: Amount }): void {
  const bare = pot.rows.flatMap((r) => (r.what !== null && r.pos.dir === 1 && r.open.forced === null ? [{ r, what: r.what }] : []));
  if (!all || bare.length === 0) return;
  for (const { r } of bare) r.what = null;
  const then = { ...pot, money: pot.money + aside };
  const holds = pot.rows.every(({ what }) => what === null)
    ? total(pot.rows, takesAtWorst) <= then.money
    : pot.rows.every(({ what, open }) => what === null || fits.get(open.market) !== 0n) && repairsOf(then, fits).short === 0n;
  if (holds) pot.money = then.money;
  for (const { r, what } of bare)
    if (holds) r.forced = null;
    else r.what = what;
}

/** What the position makes from now when each stop in time fires at its own price: below zero is a loss. */
export function atStops({ pos, mark, outs }: Row): Amount {
  let left = pos.size;
  let made = 0n;
  for (const { price, size } of outs) {
    const sold = min(left, size);
    left -= sold;
    made += mul(sold, price - mark) * BigInt(pos.dir);
  }
  return made;
}

/** How far past their price its stops may fill until the exchange steps in, while everything else stands still. */
export function reachOf(r: Row, { still, money }: Pot): Amount {
  let [low, high] = [0n, MOST];
  for (let i = 0; i < 8; i += 1) {
    const middle = (low + high) / 2n;
    if (still - takesNow(r) + takes(r, middle) <= money) low = middle;
    else high = middle;
  }
  return low;
}

/** Five percent away, or half the way to the forced close when that is nearer, but no closer than `CLOSE`. Never a step farther: `later` counts on that. */
function halfway({ market, pos, mark, forced }: Row): Amount | null {
  const away = max(mul(mark, CLOSE), min(mark / 20n, forced === null ? mark : abs(mark - forced) / 2n));
  const price = pos.dir === 1 ? toStep(market, mark - away, 'up') : toStep(market, mark + away, 'down');
  return ahead(pos, mark, price) ? price : null;
}

export interface Repair {
  price: Amount;
  /** It only holds once the stops that are there now are gone: one jump could fill them first, at a worse price. */
  instead: boolean;
}
export interface Repairs {
  by: ReadonlyMap<MarketId, Repair>;
  /** They don't hold when every stop fills at its worst price: for that so much money is missing. Zero: they hold. Null: nobody can say. */
  short: Amount | null;
  /** True when the stops came from shrinking readable `worstDay` wide targets (`short === 0n`). */
  wide?: boolean;
}
const worstDayOf = (map: Readonly<Record<MarketId, WorstDay>> | null | undefined, market: MarketId): WorstDay | null =>
  map?.[market] ?? map?.[`${market}-PERP`] ?? null;

/**
 * Wide protective stop target for a bare trade: `min(0.5 × worst day this year, 0.85 × room to forced close)`,
 * snapped conservatively toward `mark` on the market's tick. Matches `base/worst-day.ts#worstDayStopPrice`.
 */
function wideTarget(r: Row, map: Readonly<Record<MarketId, WorstDay>> | null | undefined): Amount | null {
  if (r.what !== 'no stop') return null;
  const wd = worstDayOf(map, r.open.market);
  const rawMove = r.pos.dir === 1 ? wd?.down : wd?.up;
  if (rawMove === null || rawMove === undefined) return null;
  let historyMove: Amount;
  try {
    historyMove = parse(rawMove);
  } catch {
    return null;
  }
  if (historyMove <= 0n || r.mark <= 0n) return null;

  // Match `mul(historyMove, '0.5', 'half-up')` in base/worst-day.ts.
  let desired = (historyMove + 1n) / 2n;
  if (r.pos.dir === 1 && desired > MAX_LONG_WIDE_AWAY) desired = MAX_LONG_WIDE_AWAY;
  if (desired < MIN_WIDE_AWAY) desired = MIN_WIDE_AWAY;

  let offset = mul(r.mark, desired);
  if (r.forced !== null) {
    const diff = BigInt(r.pos.dir) * (r.mark - r.forced);
    if (diff <= 0n) return null;
    const roomOffset = mul(diff, ROOM_CAP);
    if (offset > roomOffset) offset = roomOffset;
  }
  if (offset <= 0n) return null;

  const raw = r.mark - BigInt(r.pos.dir) * offset;
  if (raw <= 0n) return null;
  const stop = toStep(r.market, raw, r.pos.dir === 1 ? 'up' : 'down');
  if (!ahead(r.pos, r.mark, stop)) return null;
  if (r.forced !== null && BigInt(r.pos.dir) * (stop - r.forced) <= 0n) return null;
  return stop;
}
/** What the person had, where that still works. */
function had({ pos, mark, open, outs, what }: Row): Amount | null {
  if (what === 'small stop') return outs.at(-1)?.price ?? null;
  if (what === 'late stop' || what === 'no stop') return null;
  return open.exits.find(({ kind, price }) => kind === 'stop' && ahead(pos, mark, price))?.price ?? null;
}
/** Each step is a fifth nearer than the one before, and the nearest is half a percent away. */
const STEPS = 14;
/** Wide stops leave an eighth of the money free. If they took all of it, the next small trade would turn the answer from yes to no. */
const LEFT_FREE = 8n;
function priceAt(r: Row, step: number): Amount | null {
  const { market, pos, mark } = r;
  const dir = BigInt(pos.dir);
  const half = halfway(r);
  if (half === null) return null;
  const away = max(mul(mark, CLOSE), (abs(mark - half) * 8n ** BigInt(step)) / 10n ** BigInt(step));
  const price = toStep(market, mark - dir * away, pos.dir === 1 ? 'up' : 'down');
  const old = had(r);
  const nearer = old !== null && dir * (old - price) > 0n ? old : price;
  return ahead(pos, mark, nearer) ? nearer : null;
}
/**
 * The stops that repair everything on the same money, all of them set together: next to the ones that are there, else in place of them.
 * When coin `worstDay` history is provided, starts bare trades from `min(0.5 × worst day, 0.85 × room)` and shrinks all missing stops
 * together by one common factor until the whole pot holds in a crash with a part of its money left free, else with all of it; if no such
 * set holds, falls back to today's proposal.
 * `first`: stops that were worked out for a longer time. They are the ones here too, and only the money that is missing is worked out again.
 */
export function repairsOf(
  pot: Pot,
  fits: Facts['fits'],
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
  first?: ReadonlyMap<MarketId, Repair>,
): Repairs {
  const { rows, money } = fitted(pot, fits);
  const missing = rows.filter(({ what }) => what !== null);
  const kept = total(
    rows.filter(({ what }) => what === null),
    takesAtWorst,
  );
  const inDanger = (all: readonly Leg[], most = money): Amount => kept + sum(all.map((l) => takes(l))) - most;
  const legOf = (r: Row, price: Amount, loose: readonly Loose[]): Leg => legAtPrice(r, price, loose);
  const old = ({ loose, outs }: Row): readonly Loose[] => [...loose, ...outs];
  /** So many old ones are only weighed roughly, and one more would change that. They go. */
  const many = (r: Row): boolean => old(r).length > ONE_BY_ONE;
  const given = missing.map((r) => first?.get(r.open.market));
  if (given.length > 0 && !given.includes(undefined)) {
    const legs = missing.map((r, i) => legOf(r, given[i]!.price, given[i]!.instead ? [] : old(r)));
    const by = new Map(missing.map((r, i): [MarketId, Repair] => [r.open.market, given[i]!]));
    if (missing.every((r, i) => ahead(r.pos, r.mark, given[i]!.price))) return { by, short: max(0n, inDanger(legs)) };
  }
  const insteadModes = missing.some((r) => old(r).length > 0) ? [false, true] : [false];

  // Widest joint stops up to `min(0.5 × worst day, 0.85 × room)` shrunk by one common factor until the pot holds.
  if (worstDay && missing.length > 0) {
    const wideByRow = missing.map((r) => (old(r).length === 0 ? wideTarget(r, worstDay) : null));
    if (wideByRow.some((p) => p !== null)) {
      const tops = missing.map((r, i) => wideByRow[i] ?? priceAt(r, 0));
      if (!tops.includes(null)) {
        const topStops = tops as Amount[];
        const topAway = missing.map((r, i) => abs(r.mark - topStops[i]!));
        const floorAway = missing.map((r, i) => min(topAway[i]!, mul(r.mark, CLOSE)));
        const priceAtFactor = (r: Row, i: number, factor: Amount): Amount | null => {
          if (factor === ONE) return topStops[i]!;
          const dir = BigInt(r.pos.dir);
          const away = min(topAway[i]!, max(floorAway[i]!, mul(topAway[i]!, factor)));
          const raw = r.mark - dir * away;
          if (raw <= 0n) return null;
          const price = toStep(r.market, raw, r.pos.dir === 1 ? 'up' : 'down');
          const existing = had(r);
          const nearer = existing !== null && dir * (existing - price) > 0n ? existing : price;
          if (!ahead(r.pos, r.mark, nearer)) return null;
          if (r.forced !== null && dir * (nearer - r.forced) <= 0n) return null;
          return nearer;
        };
        for (const [instead, most] of insteadModes.flatMap((mode) => [
          [mode, money - money / LEFT_FREE] as const,
          [mode, money] as const,
        ])) {
          if (!instead && missing.some(many)) continue;
          const holdsAt = (factor: Amount): Amount[] | null => {
            const prices = missing.map((r, i) => priceAtFactor(r, i, factor));
            if (prices.includes(null)) return null;
            const valid = prices as Amount[];
            const legs = missing.map((r, i) => legOf(r, valid[i]!, instead ? [] : old(r)));
            return inDanger(legs, most) <= 0n ? valid : null;
          };
          const full = holdsAt(ONE);
          if (full !== null) {
            const by = missing.map((r, i): [MarketId, Repair] => [
              r.open.market,
              { price: full[i]!, instead: instead && old(r).length > 0 },
            ]);
            return { by: new Map(by), short: 0n, wide: true };
          }
          let best = holdsAt(0n);
          if (best === null) continue;
          let [low, high] = [0n, ONE];
          for (let step = 0; step < SHRINK_STEPS; step += 1) {
            const middle = (low + high) / 2n;
            const found = holdsAt(middle);
            if (found !== null) {
              low = middle;
              best = found;
            } else {
              high = middle;
            }
          }
          const by = missing.map((r, i): [MarketId, Repair] => [r.open.market, { price: best[i]!, instead: instead && old(r).length > 0 }]);
          return { by: new Map(by), short: 0n, wide: true };
        }
      }
    }
  }

  for (const instead of insteadModes) {
    if (!instead && missing.some(many)) continue;
    for (let step = 0; step < STEPS; step += 1) {
      const prices = missing.map((r) => priceAt(r, step));
      if (prices.includes(null)) break;
      if (inDanger(missing.map((r, i) => legOf(r, prices[i]!, instead ? [] : old(r)))) > 0n) continue;
      const by = missing.map((r, i): [MarketId, Repair] => [r.open.market, { price: prices[i]!, instead: instead && old(r).length > 0 }]);
      return { by: new Map(by), short: 0n };
    }
  }
  const by = new Map<MarketId, Repair>();
  const all = missing.map((r): Leg | null => {
    // What is there comes in time, and only a crash is too much for it.
    if (r.fell.length > 0) return { ...r, outs: r.fell, loose: r.loose.filter((x) => !r.fell.includes(x)) };
    // Alone on its money no price holds, only a smaller trade would. Then the wide one is still the better stop (`offeredStop`).
    const price = (rows.length === 1 ? wideTarget(r, worstDay) : null) ?? priceAt(r, 0);
    if (price === null) return null;
    by.set(r.open.market, { price, instead: many(r) });
    return legOf(r, price, many(r) ? [] : old(r));
  });
  return { by, short: all.includes(null) ? null : inDanger(all as Leg[]) };
}

/** A single consolidated full-position stop at `price`, accounting for the exchange's 10% worst-case stop slippage. */
function legAtPrice(r: Row, price: Amount, loose: readonly Loose[]): Leg {
  // The exchange rounds the last price of a stop, and may round it away from the person.
  const worst = toStep(r.market, mul(price, ONE - BigInt(r.pos.dir) * MOST), r.pos.dir === 1 ? 'down' : 'up');
  return { ...r, outs: [{ price, size: r.pos.size, worst }], loose };
}

/** Exact loss from now (positive when losing) if a full-position stop fills at `price`, closing taker fee included. */
export function stopLossFromNow(r: Row, price: Amount): Amount {
  const move = mul(r.pos.size, BigInt(r.pos.dir) * (r.mark - price));
  return max(0n, move + feeOn(r.market, valueAt(r.pos, price)));
}

export interface TightenedStop {
  readonly market: MarketId;
  readonly price: Amount;
  /** Exact loss from now if this new stop fills, closing taker fee included. */
  readonly loss: Amount;
}

export interface ShrinkOffer {
  readonly market: MarketId;
  /** Exact size to close (whole size steps, in `(0, pos.size]`). */
  readonly close: Amount;
  /** Exact share in `(0, ONE]` (`ONE` = close whole position) that floors to at least `close` in `judgeClose`. */
  readonly share: Amount;
  /** True when closing `close` alone makes the remaining pot hold (`total <= money`). */
  readonly holds: boolean;
}

export type TogetherPlan =
  | {
      readonly kind: 'stops';
      /** Stops that move closer (largest risk reduction first, then notional value, then market). */
      readonly stops: readonly TightenedStop[];
      /** Exact total loss from now across all covered trades in the pot at the proposed stops. */
      readonly loss: Amount;
      /** How many covered trades are summed into `loss`. */
      readonly covered: number;
    }
  | {
      readonly kind: 'shrink';
      readonly shrink: ShrinkOffer;
    };

/** Minimum partial market close notional ($10) so the exchange never rejects a tiny trim. */
const MIN_CLOSE_NOTIONAL = parse('10');
/** Share precision (4 decimal places = 0.01%) for clean partial-close drafts. */
const SHARE_STEP = parse('0.0001');

/** Convert a whole-lot `close` size into an exact share in `(0, ONE]` whose floor in `judgeClose` closes at least `close`. */
function shareForClose(size: Amount, close: Amount, step: Amount): Amount {
  if (close >= size) return ONE;
  const raw = div(close, size, 'ceil');
  const bumped = raw % SHARE_STEP === 0n ? raw : raw - (raw % SHARE_STEP) + SHARE_STEP;
  if (bumped >= ONE) return ONE;
  // Verify floor(size * share, step) >= close; if not, nudge up one SHARE_STEP.
  const floorStep = (s: Amount): Amount => {
    const prod = mul(size, s, 'floor');
    return prod - (prod % step);
  };
  if (floorStep(bumped) >= close) return bumped;
  const next = bumped + SHARE_STEP;
  if (next < ONE && floorStep(next) >= close) return next;
  return raw < ONE && floorStep(raw) >= close ? raw : ONE;
}

/**
 * When no set of stops can make a shared-money pot hold in a crash, pick the trade that weighs most in the crash pot
 * and find the smallest whole-lot trim (up to closing all of it) that makes the remaining pot hold.
 */
export function shrinkHeaviestOf(pot: Pot, fits: Facts['fits']): ShrinkOffer | null {
  if (pot.rows.length === 0) return null;
  const activeStopsOf = (r: Row): readonly Sure[] => (isCovered(r) ? r.outs : r.fell);
  const weightOf = (r: Row): Amount => {
    if (isCovered(r)) return takes(r);
    if (r.fell.length > 0) {
      return takes({ ...r, outs: r.fell, loose: r.loose.filter((x) => !r.fell.includes(x)) });
    }
    return takesAtWorst(r);
  };
  const ranked = [...pot.rows].sort((a, b) => {
    const wa = weightOf(a);
    const wb = weightOf(b);
    if (wa !== wb) return wa > wb ? -1 : 1;
    const va = valueAt(a.pos, a.mark);
    const vb = valueAt(b.pos, b.mark);
    if (va !== vb) return va > vb ? -1 : 1;
    return a.open.market < b.open.market ? -1 : a.open.market > b.open.market ? 1 : 0;
  });
  const heaviest = ranked[0]!;
  const size = heaviest.pos.size;
  if (size <= 0n || heaviest.mark <= 0n) return null;
  const step = sizeStep(heaviest.market);
  const totalLots = size / step;
  const othersTakes = total(
    pot.rows.filter((r) => r !== heaviest),
    weightOf,
  );
  const activeStops = activeStopsOf(heaviest);
  const extraLoose = heaviest.loose.filter((x) => !activeStops.includes(x));
  const closeFee = (closeSize: Amount): Amount => feeOn(heaviest.market, mul(closeSize, heaviest.mark));
  const scaledTakes = (keepSize: Amount): Amount => {
    if (keepSize <= 0n) return 0n;
    const pos: Pos = {
      ...heaviest.pos,
      size: keepSize,
      cost: (heaviest.pos.cost * keepSize) / size,
    };
    if (activeStops.length === 0) return valueAt(pos, heaviest.mark);
    // Reduce-only stops stay capped at the smaller position size.
    const outs = activeStops.map((o) => ({ ...o, size: min(o.size, keepSize) }));
    const loose = extraLoose.map((o) => ({ ...o, size: min(o.size, keepSize) }));
    const other = heaviest.other.map((o) => ({ ...o, size: min(o.size, keepSize) }));
    return takes({ ...heaviest, pos, outs, loose, other });
  };
  const holdsAtKeep = (keepSize: Amount): boolean => {
    const fitCap = fits.get(heaviest.open.market);
    if (fitCap !== undefined && keepSize > fitCap) return false;
    const closeSize = size - keepSize;
    return othersTakes + scaledTakes(keepSize) <= pot.money - closeFee(closeSize);
  };

  if (totalLots <= 1n || !holdsAtKeep(0n)) {
    return {
      market: heaviest.open.market,
      close: size,
      share: ONE,
      holds: holdsAtKeep(0n),
    };
  }

  let low = 0n;
  let high = totalLots - 1n;
  const fitCap = fits.get(heaviest.open.market);
  if (fitCap !== undefined) high = min(high, fitCap / step);
  let bestKeepLots = 0n;
  while (low <= high) {
    const mid = (low + high) / 2n;
    if (holdsAtKeep(mid * step)) {
      bestKeepLots = mid;
      low = mid + 1n;
    } else {
      high = mid - 1n;
    }
  }
  let close = size - bestKeepLots * step;
  // Respect exchange minimum order notional ($10) on partial closes so the close review is never refused.
  if (close < size && mul(close, heaviest.mark) < MIN_CLOSE_NOTIONAL) {
    if (valueAt(heaviest.pos, heaviest.mark) < MIN_CLOSE_NOTIONAL) {
      close = size;
    } else {
      const minLots = div(MIN_CLOSE_NOTIONAL, mul(step, heaviest.mark), 'ceil');
      const bumpedClose = minLots * step;
      close = bumpedClose >= size ? size : bumpedClose;
    }
  }
  const share = shareForClose(size, close, step);
  return {
    market: heaviest.open.market,
    close,
    share,
    holds: true,
  };
}

/**
 * When every trade in a shared-money pot holds alone (`missing.length === 0`) yet `pot.worst > pot.money`:
 * 1. Pull stops closer by water-filling their distance from mark down to a single shared cap `cap` (floored at `CLOSE = 0.5%`,
 *    never moving any stop farther away). Water-filling is time-consistent: tighter stops stay untouched, and after moving
 *    the first trade's stop, every remaining trade keeps its exact offered price until the judge says yes.
 * 2. If no set of stops (at or beyond `CLOSE`) can make the pot hold — or a position exceeds market depth — offer to make
 *    the trade that weighs most smaller.
 */
export function togetherPlanOf(pot: Pot, fits: Facts['fits']): TogetherPlan | null {
  if (pot.rows.length === 0) return null;
  const covered = pot.rows.filter(isCovered);
  const canTryStops = covered.length > 0 && pot.rows.every((r) => !fits.has(r.open.market));
  if (canTryStops) {
    const nonCoveredTakes = total(
      pot.rows.filter((r) => !isCovered(r)),
      takesAtWorst,
    );
    const meta = covered.map((r) => {
      const curPrice = r.outs.at(-1)!.price;
      const curAway = r.mark > 0n ? div(abs(r.mark - curPrice), r.mark) : 0n;
      const floorAway = min(curAway, CLOSE);
      return { r, curPrice, curAway, floorAway };
    });
    const maxAway = meta.reduce((acc, m) => max(acc, m.curAway), 0n);

    type Candidate = {
      readonly r: Row;
      readonly price: Amount;
      readonly takesVal: Amount;
      readonly changed: boolean;
    };

    const holdsAt = (cap: Amount): Candidate[] | null => {
      const out: Candidate[] = [];
      let sumTakes = nonCoveredTakes;
      for (const { r, curPrice, curAway, floorAway } of meta) {
        const want = min(curAway, max(floorAway, cap));
        if (want === curAway && r.outs.length === 1 && r.loose.length === 0) {
          const takesVal = takesAtWorst(r);
          sumTakes += takesVal;
          out.push({ r, price: curPrice, takesVal, changed: false });
          continue;
        }
        const dir = BigInt(r.pos.dir);
        const raw = r.mark - dir * mul(r.mark, want);
        if (raw <= 0n) return null;
        const snapped = toStep(r.market, raw, r.pos.dir === 1 ? 'up' : 'down');
        const price = dir * (curPrice - snapped) > 0n ? curPrice : snapped;
        if (!ahead(r.pos, r.mark, price)) return null;
        if (r.forced !== null && dir * (price - r.forced) <= 0n) return null;
        const leg = legAtPrice(r, price, []);
        const takesVal = takes(leg);
        sumTakes += takesVal;
        const changed = price !== curPrice || r.outs.length > 1 || r.loose.length > 0;
        out.push({ r, price, takesVal, changed });
      }
      return sumTakes <= pot.money ? out : null;
    };

    let best = holdsAt(0n);
    if (best !== null) {
      let [low, high] = [0n, maxAway];
      for (let step = 0; step < SHRINK_STEPS; step += 1) {
        const mid = (low + high) / 2n;
        const found = holdsAt(mid);
        if (found !== null) {
          low = mid;
          best = found;
        } else {
          high = mid;
        }
      }
      const moved = best.filter((x) => x.changed);
      if (moved.length > 0) {
        moved.sort((a, b) => {
          const savedA = takesAtWorst(a.r) - a.takesVal;
          const savedB = takesAtWorst(b.r) - b.takesVal;
          if (savedA !== savedB) return savedA > savedB ? -1 : 1;
          const va = valueAt(a.r.pos, a.r.mark);
          const vb = valueAt(b.r.pos, b.r.mark);
          if (va !== vb) return va > vb ? -1 : 1;
          return a.r.open.market < b.r.open.market ? -1 : a.r.open.market > b.r.open.market ? 1 : 0;
        });
        const totalLoss = sum(best.map((x) => stopLossFromNow(x.r, x.price)));
        return {
          kind: 'stops',
          stops: moved.map((x) => ({
            market: x.r.open.market,
            price: x.price,
            loss: stopLossFromNow(x.r, x.price),
          })),
          loss: totalLoss,
          covered: best.length,
        };
      }
    }
  }

  const shrink = shrinkHeaviestOf(pot, fits);
  return shrink ? { kind: 'shrink', shrink } : null;
}
