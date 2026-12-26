/**
 * "Can I walk away?" The same facts in, the same answer out. One rule holds everywhere: before anybody is closed by force, a stop fires
 * or a phone rings. What can't be seen is a doubt, and with a doubt nobody reads "You can go".
 */
import type { PublicOrder } from '@intafaced/account-reader';
import type { Answer, Missing, NightRow, Reason, Ring } from './answer';
import { inParts, outright, type Facts } from './facts';
import {
  atStops,
  hoursOf,
  isCovered,
  letGo,
  potsOf,
  repairsOf,
  reachOf,
  rowOf,
  shrinkHeaviestOf,
  stopsOf,
  takesAtWorst,
  takesNow,
  togetherPlanOf,
  total,
  type Pot,
  type Repair,
  type Row,
  type WorstDay,
} from './rows';
import {
  lateRingWords,
  lineOf,
  missingWords,
  opensWords,
  paidWords,
  readingWords,
  ringWords,
  stockNote,
  togetherShrinkTodo,
  togetherTightenTodo,
  togetherTodo,
  togetherWords,
  worksWords,
  WORDS,
  type Block,
} from './say';
import {
  ONE,
  abs,
  div,
  feeOn,
  figures,
  maintenance,
  max,
  min,
  mul,
  parse,
  profitAt,
  sum,
  text,
  toStep,
  valueAt,
  type Amount,
  type Look,
  type MarketId,
  type Place,
  type Pos,
} from './sums';
import { later, takes, until, type Sure } from './worst';

/** A price at which it rings. */
export interface Mark {
  price: Amount;
  /** The price reaches it from below. */
  up: boolean;
  /** Halfway to the forced close, and not simply ten percent away. */
  half: boolean;
  way?: Ring['way'];
}
/** What somebody agreed to be rung for. */
export interface Calls {
  marks: Readonly<Record<MarketId, Mark>>;
  /** Waiting orders the person knows of and left there. A new one was never agreed to. */
  orders: readonly string[];
}
export const NONE: Calls = { marks: {}, orders: [] };

/** What the last nights say about a ring: on so many of them it would have come too late. */
export interface Late {
  by: Readonly<Record<MarketId, number>>;
  of: number;
  noun: string;
}
/** What the past prices say so far. */
export interface Past {
  late: Late | null;
  /** Markets whose last nights aren't read yet. No ring is offered on their account: with them it might have come too late. */
  unread: ReadonlySet<MarketId>;
}
export interface Judged {
  answer: Answer;
  /** What one press would set. */
  offer: Calls | null;
  /** What was agreed and still holds. */
  keep: Calls;
  /** Every ring that could be set, also one the last nights speak against. */
  would: Calls['marks'];
  /** Every reason, also those a ring stands in for. */
  all: readonly Reason[];
  /** Orders that can open or grow something. */
  opens: readonly PublicOrder[];
  /** The stop it names for each trade that needs one. */
  repairs: ReadonlyMap<MarketId, Repair>;
}

/** A ring is never further away than this. */
const FAR = parse('0.1');
/** Nearer to the forced close than this, a ring leaves no time to do anything, so none is offered. */
const TOO_NEAR = parse('0.02');
/** Each try sets the rings a quarter nearer to the price. Nearer than this they would go off in an ordinary hour. */
const NEARER = parse('0.75');
const CLOSEST = parse('0.01');
/** Stops that cost more than this part of the position when they are hit don't silence the ring. */
const DEAR = parse('0.1');
/** A coin that is bought is paid for with its fee, and with the most an app may add to it: 0.07 % and 1 %. */
const WITH_FEE = parse('1.011');
/** What was agreed has to hold so far beyond its price. A new ring is set with at least twice that. */
const BEYOND = parse('0.0025');
/** A ring has to come this far before the forced close: a quarter of the way there, within a quarter and a full percent. */
const aheadOf = (mark: Amount, forced: Amount): Amount =>
  min(mul(mark, parse('0.01')), max(mul(mark, parse('0.0025')), abs(mark - forced) / 4n));

const RANK: readonly Missing[] = [
  'late ring',
  'no stop',
  'late stop',
  'together',
  'limit stop',
  'small stop',
  'unsure stop',
  'opens',
  'works',
  'history',
  'quiet',
];

interface Found extends Reason {
  weight: Amount;
  /** What was agreed stands in for it. */
  stands: boolean;
}

/**
 * How far every price can go against a whole place at once before the exchange steps in, up to 20 %. On the way there a stop for all of a
 * position takes it out.
 */
function reach(place: Place, look: Look): Amount {
  const money = place.cash - sum(place.pos.map(({ iso }) => iso ?? 0n));
  const legs = place.pos.flatMap((p) => {
    const market = look.market(p.market);
    const mark = look.mark(p.market);
    if (p.iso !== null || market === null || mark === null) return [];
    const out = p.stop === null ? null : div(BigInt(p.dir) * (mark - p.stop.price), mark);
    return [{ p, market, mark, out: out !== null && out >= 0n ? out : null }];
  });
  const falls = (way: Amount): boolean =>
    [...legs.flatMap(({ out }) => (out !== null && out < way ? [out] : [])), way].some((at) => {
      let left = money;
      for (const { p, market, mark, out } of legs) {
        const gone = out !== null && out < at;
        const price = gone ? p.stop!.price : mul(mark, p.dir === 1 ? ONE - at : ONE + at);
        const value = valueAt(p, price);
        left += profitAt(p, price) - (gone ? feeOn(market, value) : maintenance(market, value));
      }
      return left < 0n;
    });
  let [low, high] = [0n, 2n * FAR];
  if (!falls(high)) return high;
  for (let i = 0; i < 10; i += 1) {
    const middle = (low + high) / 2n;
    if (falls(middle)) high = middle;
    else low = middle;
  }
  return low;
}

const ringAt = (r: Row, way: Amount): Amount =>
  r.pos.dir === 1 ? toStep(r.market, r.mark - mul(r.mark, way), 'up') : toStep(r.market, r.mark + mul(r.mark, way), 'down');

function rowsOf(f: Facts, places: readonly Place[]): Row[] {
  return places.flatMap((place) => {
    const sums = figures(place, f.look);
    return place.pos.flatMap((pos) => {
      const open = f.positions.find(({ market }) => market === pos.market);
      return open === undefined || f.look.market(pos.market) === null || f.look.live(pos.market) === null
        ? []
        : [rowOf(open, pos, place, f, sums)];
    });
  });
}

const cantJudge = (f: Facts): boolean => f.blind || f.doubts.some(({ id, what }) => what === 'margin' || id === 'mode');
/** What keeps us from naming a price for a stop. Null: nothing does. */
function blockOf(f: Facts, pile: readonly Row[]): Block | null {
  if (cantJudge(f)) return { why: 'margin', who: [] };
  const all = pile.map(({ open }) => open.market);
  const [unseen, stuck] = [
    all.filter((id) => f.doubts.some((x) => x.id === `book:${id}`)),
    pile.filter((r) => (r.what !== null || isCovered(r)) && f.fits.get(r.open.market) === 0n).map(({ open }) => open.market),
  ];
  if (unseen.length > 0) return { why: 'book', who: unseen };
  return stuck.length > 0 ? { why: 'stuck', who: stuck } : null;
}

/** Alone, with everything else standing still: does each hold until its last stop has filled? */
function weighAlone(pots: Pot[]): void {
  for (const pot of pots) {
    const over = (r: Row): Amount => pot.still - takesNow(r) + takes(r) - pot.money;
    // Without the waiting orders all of its stops hold, also when they fire together.
    const paying = total(pot.rows, takesAtWorst) <= pot.money + pot.spent;
    const fail = pot.rows.filter((r) => r.what === null && over(r) > 0n);
    for (const r of fail) {
      r.paying = paying;
      if (r.outs.every(({ price }) => r.forced === null || BigInt(r.pos.dir) * (price - r.forced) > 0n)) {
        r.fell = r.outs;
        r.upTo = reachOf(r, pot);
      }
      r.what = 'late stop';
      r.share = 0n;
      r.loose = [...r.loose, ...r.outs];
      r.outs = [];
    }
    pot.worst = total(pot.rows, takesAtWorst);
  }
}

/** `rings: false`: where nobody can be rung, no reason speaks of a ring. What is missing stays the same. */
export function judge(
  f: Facts,
  calls: Calls,
  how: { ears: boolean; rings?: false; worstDay?: Readonly<Record<MarketId, WorstDay>> | null; first?: Judged['repairs'] } & Partial<Past>,
): Judged {
  const { look } = f;
  const sureOf = (pos: Pos): readonly Sure[] => {
    const open = f.positions.find(({ market }) => market === pos.market);
    const mark = look.mark(pos.market);
    if (open === undefined || mark === null) return [];
    return stopsOf(open, mark).sure;
  };
  // Where the account shares its money, what waiting orders for coins cost counts as paid: it can be gone at any moment.
  const buys = f.orders.filter((o) => !o.closesOnly && o.side === 'buy' && outright(o.coin));
  const paid = f.shares ? sum(buys.map(({ size, price }) => mul(mul(size, price), WITH_FEE))) : 0n;
  const spent = max(0n, paid - f.spare);
  const places = f.places.map((place) => {
    const then = later(place, look, hoursOf(f), f.money, sureOf);
    return { ...then, cash: then.cash - spent };
  });
  const rows = rowsOf(f, places);
  const pots = f.money ? places.flatMap((place, i) => potsOf(rows, place, f.places[i]!, look, spent)) : [];
  weighAlone(pots);
  if (!cantJudge(f))
    for (const pot of pots) {
      const { place, pos } = pot.rows[0]!;
      const all = pos.iso !== null || place.pos.filter(({ iso }) => iso === null).length === pot.rows.length;
      letGo(pot, f.fits, { all, aside: f.shares && pos.iso === null ? max(0n, f.spare - paid) : 0n });
      pot.worst = total(pot.rows, takesAtWorst);
    }
  /** What only says something about its stop, and it needs none. */
  const needless = new Set(
    rows
      .filter((r) => r.what === null && !isCovered(r))
      .flatMap(({ open: { market } }) => ['book', 'thin', 'large', 'full'].map((x) => `${x}:${market}`)),
  );
  const doubts = f.doubts.filter(({ id }) => !needless.has(id));

  const found: Found[] = [];
  const add = (what: Missing, market: MarketId | null, words: string, more: Partial<Found> = {}): void => {
    found.push({ id: `${what}:${market ?? ''}`, what, market, words, todo: null, weight: 0n, stands: false, ...more });
  };
  const marks: Record<MarketId, Mark> = {};
  const would: Record<MarketId, Mark> = {};
  const dear = new Set<MarketId>();
  /** Rings that wait for past prices. */
  let waits = false;
  const stops = new Map<MarketId, Repair>();
  /** Something agreed that hasn't been tried on all of them. */
  let untried = false;
  const quick = ({ open }: Row): number => how.late?.by[open.market] ?? 0;
  /** What was agreed for it, while the price hasn't been there yet. */
  const agreed = ({ open, pos, mark }: Row): Amount | null => {
    const call = calls.marks[open.market];
    if (call === undefined || call.up !== (pos.dir === -1)) return null;
    return (call.up ? call.price > mark : call.price < mark) ? call.price : null;
  };

  /** Whoever stands on the same money: a position with margin of its own alone, or all that share the account's. */
  const piles = places.flatMap((place) => {
    const mine = rows.filter((r) => r.place === place);
    const shared = mine.filter(({ pos }) => pos.iso === null);
    return [...mine.filter(({ pos }) => pos.iso !== null).map((r) => [r]), shared].filter(({ length }) => length > 0);
  });
  for (const pile of piles) {
    const { place, pos: one } = pile[0]!;
    const pot = pots.find((x) => x.rows[0] === pile[0]);
    const together = pot !== undefined && one.iso === null ? reach(place, look) : 2n * FAR;
    const roomOf = (r: Row): Amount | null => (r.forced === null ? null : BigInt(r.pos.dir) * div(r.mark - r.forced, r.mark));
    const isNear = (r: Row): boolean => (roomOf(r) ?? ONE) < TOO_NEAR;
    const half = (r: Row): Amount => min(FAR, min(roomOf(r) ?? 2n * FAR, together) / 2n);
    /** Whether nobody closes them by force before each is at its stop, or this far beyond the price where it rings. */
    const holds = (at: (r: Row) => Amount | null, past: (r: Row) => Amount): boolean => {
      if (pot === undefined) return true;
      const all = total(pile, (r) => {
        const price = at(r);
        if (price !== null) return until(r, price - BigInt(r.pos.dir) * mul(r.mark, past(r)));
        return takesAtWorst(r);
      });
      return all <= pot.money;
    };
    /** Rings for these, as far away as they can be and still come first. */
    const ringsFor = (who: readonly Row[]): Map<Row, Amount> | null => {
      if (who.length === 0) return null;
      for (let ways = who.map(half); ways.every((way) => way >= CLOSEST); ways = ways.map((way) => mul(way, NEARER))) {
        const by = new Map(who.map((r, i) => [r, ways[i]!]));
        const past = (r: Row): Amount => min(parse('0.01'), by.get(r)! / 2n);
        if (holds((r) => (by.has(r) ? ringAt(r, by.get(r)!) : null), past)) return by;
      }
      return null;
    };
    const ring = (r: Row, way: Amount): void => {
      const mark: Mark = { price: ringAt(r, way), up: r.pos.dir === -1, half: way < FAR };
      mark.way = { from: text(r.mark), price: text(mark.price), to: r.open.forced === null ? null : text(r.open.forced), half: mark.half };
      would[r.open.market] = mark;
      if (unread) waits = true;
      else if (quick(r) === 0) marks[r.open.market] = mark;
    };
    const missing = pile.filter(({ what }) => what !== null);
    const far = pile.filter((r) => !isNear(r));
    // Each stop holds alone, and not when all of them fire.
    const fall = missing.length === 0 && pot !== undefined && pot.worst > pot.money;
    // A ring that stands in for something has to be tried on the past of everything that hangs on the same money.
    const unread = (missing.length > 0 || fall) && pile.some(({ open }) => how.unread?.has(open.market) === true);
    if (unread && pile.some((r) => agreed(r) !== null)) untried = true;
    const rings = missing.length > 0 ? (ringsFor(missing.filter((r) => far.includes(r))) ?? ringsFor(far)) : fall ? ringsFor(far) : null;
    if (missing.length > 0 || far.length === pile.length) for (const [r, way] of rings ?? []) ring(r, way);
    // A stop silences the ring only when hitting it costs little. One far away is a stop, and still no reason to sleep through the way.
    for (const r of far) {
      if (r.what !== null || would[r.open.market] !== undefined) continue;
      if (isCovered(r) && -atStops(r) <= mul(valueAt(r.pos, r.mark), DEAR)) continue;
      if (half(r) < CLOSEST) continue;
      ring(r, half(r));
      dear.add(r.open.market);
    }
    const block = blockOf(f, pile);
    const repairs = pot === undefined || missing.length === 0 || block !== null ? null : repairsOf(pot, f.fits, how.worstDay, how.first);
    for (const [id, one] of repairs?.by ?? []) stops.set(id, one);
    const allStopped = missing.length > 0 && pile.every((r) => r.what === null || r.what === 'late stop');
    const lateShrink =
      allStopped && pot !== undefined && block === null && repairs !== null && repairs.short !== null && repairs.short > 0n
        ? shrinkHeaviestOf(pot, f.fits)
        : null;
    for (const [idx, r] of missing.entries()) {
      const fix = repairs?.by.get(r.open.market) ?? null;
      const fit = f.fits.get(r.open.market) ?? null;
      const parts = fix === null ? null : inParts(r.market, fit ?? r.pos.size, max(fix.price, r.mark));
      const shown = r.forced === null ? ONE : BigInt(r.pos.dir) * div(r.mark - r.forced, r.mark);
      const near = shown < TOO_NEAR ? max(0n, shown) : null;
      const { words, todo } = missingWords(r, {
        among: f.positions.map(({ market }) => market),
        repair: fix,
        short: repairs?.short ?? null,
        block,
        fit,
        alone: pile.length === 1,
        crowded: f.crowded,
        parts,
        near: how.rings === false ? null : near,
        mute: how.rings !== false && near === null && !rings?.has(r),
        quick: quick(r),
        late: how.late ?? null,
      });
      const paid = r.paying ? paidWords(buys) : null;
      add(r.what!, r.open.market, `${words}${paid?.words ?? ''}`, {
        todo: `${todo}${paid?.todo ?? ''}`,
        // Where it has to be made smaller first, this is no price to copy yet.
        price: fix === null || fit !== null ? null : text(fix.price),
        each: parts === null || fit !== null ? null : text(parts.each),
        ...(repairs?.wide && repairs.short === 0n && fix !== null && fit === null && parts === null ? { wide: true as const } : {}),
        ...(idx === 0 && lateShrink
          ? {
              shrink: {
                market: lateShrink.market,
                share: text(lateShrink.share),
                close: text(lateShrink.close),
                holds: lateShrink.holds,
              },
            }
          : {}),
        weight: valueAt(r.pos, r.mark),
        stands: agreed(r) !== null && quick(r) === 0,
      });
    }
    if (fall) {
      const paid = pot.worst <= pot.money + pot.spent ? paidWords(buys) : null;
      const short = cantJudge(f) ? null : pot.worst - pot.money;
      const plan = cantJudge(f) || block !== null ? null : togetherPlanOf(pot, f.fits);
      if (plan?.kind === 'stops') {
        add('together', null, `${togetherWords(pile)}${paid?.words ?? ''}`, {
          todo: `${togetherTightenTodo(plan.stops, plan.loss, short, pile[0]!)}${paid?.todo ?? ''}`,
          tighten: {
            stops: plan.stops.map((s) => ({ market: s.market, price: text(s.price), loss: text(s.loss) })),
            loss: text(plan.loss),
            covered: plan.covered,
          },
          stands: pile.every((r) => agreed(r) !== null && quick(r) === 0),
          id: `together:${pile[0]!.open.market}`,
        });
      } else if (plan?.kind === 'shrink') {
        add('together', null, `${togetherWords(pile)} Moving the stops closer isn’t enough.${paid?.words ?? ''}`, {
          todo: `${togetherShrinkTodo(plan.shrink, pile, short, pile[0]!)}${paid?.todo ?? ''}`,
          shrink: {
            market: plan.shrink.market,
            share: text(plan.shrink.share),
            close: text(plan.shrink.close),
            holds: plan.shrink.holds,
          },
          stands: pile.every((r) => agreed(r) !== null && quick(r) === 0),
          id: `together:${pile[0]!.open.market}`,
        });
      } else {
        add('together', null, `${togetherWords(pile)}${paid?.words ?? ''}`, {
          todo: `${togetherTodo(short, pile[0]!)}${paid?.todo ?? ''}`,
          stands: pile.every((r) => agreed(r) !== null && quick(r) === 0),
          id: `together:${pile[0]!.open.market}`,
        });
      }
    }
    // What was agreed has to come in time still: alone, and when everything moves at once.
    const rung = pile.filter((r) => calls.marks[r.open.market] !== undefined);
    const late = rung.filter((r) => {
      const price = agreed(r);
      return price !== null && r.forced !== null && BigInt(r.pos.dir) * (price - r.forced) < aheadOf(r.mark, r.forced);
    });
    if (late.length > 0 || (rung.length > 0 && !holds(agreed, () => BEYOND))) {
      const who = late.length > 0 ? late : rung;
      const [first] = who;
      add('late ring', who.length === 1 ? first!.open.market : null, lateRingWords(who), { id: `late ring:${first!.open.market}` });
    }
  }

  const opens = f.orders.filter((o) => !o.closesOnly && !outright(o.coin));
  if (opens.length > 0)
    add('opens', opens.length === 1 ? opens[0]!.coin : null, opensWords(opens), {
      todo: opens.length === 1 ? 'Cancel it if you don’t want it.' : 'Cancel those you don’t want.',
      stands: opens.every(({ id }) => calls.orders.includes(id)),
    });
  if (f.works.length > 0)
    add('works', null, worksWords(f.works), { ...WORDS.works, stands: f.works.every(({ id }) => calls.orders.includes(id)) });

  found.sort((a, b) => RANK.indexOf(a.what) - RANK.indexOf(b.what) || (a.weight === b.weight ? 0 : a.weight > b.weight ? -1 : 1));
  const all: Reason[] = found.map(({ weight: _weight, stands: _stands, ...reason }) => reason);
  const why = all.filter((_, i) => !found[i]!.stands);
  const settled = all.length > 0 && why.length === 0;
  // Those past prices are on their way, and what was agreed rings meanwhile. But nobody leaves on it yet.
  if (settled && untried) why.push({ id: 'history:', what: 'history', market: null, words: readingWords(how.unread!), todo: null });
  if (settled && !how.ears) why.push({ id: 'quiet:', what: 'quiet', market: null, ...WORDS.quiet });

  const is = ((): Answer['is'] => {
    if (f.blind) return 'cant tell';
    if (why.length > 0) return 'not yet';
    if (doubts.length > 0) return 'cant tell';
    if (settled) return 'ring';
    return rows.length > 0 ? 'go' : 'empty';
  })();
  const kept = Object.fromEntries(rows.filter((r) => agreed(r) !== null).map((r) => [r.open.market, calls.marks[r.open.market]!]));
  const anyMark = Object.keys(marks).length > 0;
  const canRing = why.some(
    ({ what, market }) =>
      what === 'opens' ||
      what === 'works' ||
      ((what === 'together' || what === 'late ring') && anyMark) ||
      (market !== null && marks[market] !== undefined),
  );
  const wantsRing = canRing || [...dear].some((id) => kept[id] === undefined && marks[id] !== undefined);
  const orders = [...opens, ...f.works].map(({ id }) => id);
  const offer: Calls | null = !f.blind && wantsRing ? { marks: { ...kept, ...marks }, orders } : null;
  const keep: Calls = { marks: kept, orders: calls.orders };
  const agreedAny = Object.keys(kept).length > 0 || (calls.orders.length > 0 && orders.length > 0);

  const drawn = rows
    .map((r) => drawnRow(r, { agreed: agreed(r), next: marks[r.open.market] ?? null, change: look.live(r.open.market)?.change ?? null }))
    .sort((a, b) => {
      if ((a.missing === null) !== (b.missing === null)) return a.missing === null ? 1 : -1;
      const gap = parse(a.room ?? '99') - parse(b.room ?? '99');
      return gap === 0n ? 0 : gap < 0n ? -1 : 1;
    });
  const covered = rows.filter(isCovered).length;
  const safe = rows.filter((r) => r.what === null && !isCovered(r)).length;
  return {
    all,
    opens,
    repairs: stops,
    offer,
    keep,
    would,
    answer: {
      is,
      // What can't be seen speaks against a yes, and still nothing is open.
      words: is === 'cant tell' && !f.blind && f.positions.length === 0 ? WORDS.nothing : WORDS.answer[is],
      line: lineOf({ is, why, doubts, open: rows.length, covered, safe, waits: buys, keep }),
      why,
      doubts,
      rows: drawn,
      covered,
      worth: {
        all: text(total(rows, (r) => valueAt(r.pos, r.mark))),
        bare: text(total(rows, (r) => mul(valueAt(r.pos, r.mark), ONE - r.share))),
        hit: text(total(rows, atStops)),
      },
      offer: offer === null ? null : ringWords(offer, rows),
      wait: waits && !f.blind ? `${readingWords(how.unread!)} Then I can say whether a ring would come in time.` : null,
      rings: agreedAny ? ringWords(keep, rows) : null,
      hold: text(total(rows, (r) => r.hold)),
      notes: [...(covered > 0 ? [WORDS.market] : []), ...stockNote(rows)],
      seen: f.seen,
    },
  };
}

function drawnRow(r: Row, { agreed, next, change }: { agreed: Amount | null; next: Mark | null; change: Amount | null }): NightRow {
  const { open, pos, mark, outs } = r;
  const [first] = outs;
  const away = (price: Amount): string => text(div(abs(mark - price), mark));
  const price = agreed ?? next?.price ?? null;
  return {
    market: open.market,
    side: pos.dir === 1 ? 'long' : 'short',
    size: text(open.size),
    leverage: open.leverage,
    value: text(valueAt(pos, mark)),
    mark: text(mark),
    entry: text(div(pos.cost, pos.size)),
    gain: text(profitAt(pos, mark)),
    change24h: change === null ? null : text(change),
    stop: first === undefined ? null : text(first.price),
    covers: text(r.share),
    forced: open.forced === null ? null : text(open.forced),
    room: open.forced === null ? null : away(open.forced),
    missing: r.what,
    toStop: first === undefined ? null : away(first.price),
    ring: price === null ? null : { price: text(price), set: agreed !== null, cost: text(mul(pos.size, price - mark) * BigInt(pos.dir)) },
    hold: text(r.hold),
  };
}

/** The next time this clock shows so late: "07:00". Null: that is no time of day. */
export function nextAt(clock: string, now: number): number | null {
  const [, hours, minutes] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock.trim()) ?? [];
  if (hours === undefined || minutes === undefined) return null;
  const at = new Date(now);
  at.setHours(Number(hours), Number(minutes), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}
