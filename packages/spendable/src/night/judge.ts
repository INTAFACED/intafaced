/**
 * "Can I walk away?" The same facts in, the same answer out. One rule holds everywhere: before anybody is closed by force, a stop fires.
 * What can't be seen is a doubt, and with a doubt nobody reads "You can go". Nor while an open trade has no stop for all of it, also where no
 * price can close it by force: it can still lose all it is worth, and whoever hears "You can go" doesn't look for that.
 */
import type { PublicOrder } from '@intafaced/account-reader';
import type { Answer, BadNight, Missing, NightRow, Reason } from './answer.js';
import { inParts, outright, type Facts } from './facts.js';
import {
  atStops,
  hoursOf,
  isCovered,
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
  worstDayOf,
  type Pot,
  type Repair,
  type Row,
  type WorstDay,
} from './rows.js';
import {
  groupGuard,
  lineOf,
  missingWords,
  opensWords,
  paidWords,
  stockNote,
  togetherShrinkTodo,
  togetherTightenTodo,
  togetherTodo,
  togetherWords,
  worksWords,
  WORDS,
  type Block,
} from './say.js';
import {
  ONE,
  abs,
  div,
  figures,
  max,
  min,
  mul,
  must,
  parse,
  profitAt,
  shortName,
  sum,
  text,
  valueAt,
  type Amount,
  type Dec,
  type MarketId,
  type Place,
  type Pos,
} from './sums.js';
import { later, takes, type Sure } from './worst.js';

/** A trade without a stop, and what a bad day could take from it. */
export interface BareTrade {
  readonly market: MarketId;
  readonly coin: string;
  readonly side: 'long' | 'short';
  readonly bareSize: Dec;
  readonly mark: Dec;
  readonly maxLoss: Dec;
  readonly worstDay: WorstDay | null;
  /** The money it shares with others. Null: it stands on money of its own. */
  readonly pool: { readonly id: string; readonly money: Dec } | null;
}
/** Any open trade, for what one bad night could take from all of them together. `bareSize`: what no stop in time covers. */
export interface HeldTrade extends BareTrade {
  /** Its stops in time, the nearest first, and how much of the trade each of them closes. */
  readonly stops: readonly { readonly price: Dec; readonly size: Dec }[];
}
export interface How {
  readonly worstDay?: Readonly<Record<MarketId, WorstDay>> | null;
  readonly first?: Judged['repairs'];
  /** Says the trades without a stop in one sentence. The app has one for every place that says it (`base/bare-trades.ts`). */
  readonly bare?: (trades: readonly BareTrade[]) => string | null;
  /** What a bad night could take from every open trade together (`badNightOf` there). Nobody is asked while the margin can't be judged. */
  readonly badNight?: (trades: readonly HeldTrade[]) => BadNight | null;
}

export interface Judged {
  answer: Answer;
  /** Orders that can open or grow something. */
  opens: readonly PublicOrder[];
  /** The stop it names for each trade that needs one. */
  repairs: ReadonlyMap<MarketId, Repair>;
}

/** A coin that is bought is paid for with its fee, and with the most an app may add to it: 0.07 % and 1 %. */
export const WITH_FEE = parse('1.011');
const RANK: readonly Missing[] = ['no stop', 'late stop', 'together', 'limit stop', 'small stop', 'unsure stop', 'opens', 'works'];

interface Found extends Reason {
  weight: Amount;
}

function rowsOf(f: Facts, places: readonly Place[]): Row[] {
  return places.flatMap((place) => {
    const sums = figures(place, f.look);
    return place.pos.flatMap((pos) => {
      const open = f.positions.find(({ market }) => market === pos.market);
      return open === undefined || f.look.market(pos.market) === null || f.look.live(pos.market) === null
        ? []
        : [rowOf(f, { open, pos, place, sums })];
    });
  });
}

/** A trade as if it had no stop, and the most that it can lose. */
function bareTradeOf(f: Facts, { open, pos, mark }: Row, worstDay: How['worstDay']): BareTrade {
  const place = f.places.findIndex(({ pos: all }) => all.some(({ market }) => market === pos.market));
  const behind = f.money && place >= 0 ? figures(must(f.places[place]), f.look).shared + (f.shares ? f.spare : 0n) : 0n;
  const money = pos.iso === null ? behind : open.margin;
  const value = valueAt(pos, mark);
  return {
    market: open.market,
    coin: shortName(open.market),
    side: pos.dir === 1 ? 'long' : 'short',
    bareSize: text(open.size),
    mark: text(mark),
    maxLoss: text(max(0n, pos.dir === 1 ? min(value, money) : money)),
    worstDay: worstDayOf(worstDay, open.market),
    pool: pos.iso === null ? { id: String(place), money: text(behind) } : null,
  };
}
/** The trades without a stop, and what the worst day of each would cost. Null: there are none. */
const bareLineOf = (f: Facts, rows: readonly Row[], { worstDay, bare }: How): string | null =>
  bare?.(rows.filter(({ what }) => what === 'no stop').map((r) => bareTradeOf(f, r, worstDay))) ?? null;
/** A stop that comes too late is none here either: `outs` holds only those in time. */
function heldTradeOf(f: Facts, r: Row, worstDay: How['worstDay']): HeldTrade {
  let left = r.open.size;
  const stops = r.outs.map(({ price, size }) => {
    const closes = min(left, size);
    left -= closes;
    return { price: text(price), size: text(closes) };
  });
  return { ...bareTradeOf(f, r, worstDay), bareSize: text(left), stops };
}

const cantJudge = (f: Facts): boolean => f.blind || f.doubts.some(({ id, what }) => what === 'margin' || id === 'mode');
/** What keeps us from naming a price for a stop. Null: nothing does. */
function blockOf(f: Facts, pile: readonly Row[]): Block | null {
  if (cantJudge(f)) return { why: 'margin', who: [] };
  const all = pile.map(({ open }) => open.market);
  const [unseen, stuck] = [
    all.filter((id) => f.doubts.some((x) => x.id === `book:${id}`)),
    pile.filter((r) => f.fits.get(r.open.market) === 0n).map(({ open }) => open.market),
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

/** Each trade with its stops, and each pile of money with what its trades could take from it on their way there. */
function weighed(f: Facts): { places: Place[]; rows: Row[]; pots: Pot[]; buys: PublicOrder[]; unused: Amount } {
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
    const then = later(place, look, { hours: hoursOf(f), money: f.money, outsOf: sureOf });
    return { ...then, cash: then.cash - spent };
  });
  const rows = rowsOf(f, places);
  const pots = f.money ? places.flatMap((place, i) => potsOf(rows, { place, was: must(f.places[i]), look, spent })) : [];
  weighAlone(pots);
  // Dollars beyond what the exchange's own forced closes confirm, and that no waiting order takes.
  return { places, rows, pots, buys, unused: max(0n, f.spare - paid) };
}
/** Orders that wait and can open or grow a trade. */
export const opening = (f: Facts): PublicOrder[] => f.orders.filter((o) => !o.closesOnly && !outright(o.coin));

/** Whether `judge` would find nothing missing. The same sums without the words and the repairs, for whoever asks it many times over. */
export function nothingMissing(f: Facts): boolean {
  if (f.works.length > 0 || opening(f).length > 0) return false;
  const { rows, pots } = weighed(f);
  return rows.every(({ what }) => what === null) && pots.every(({ worst, money }) => worst <= money);
}

/**
 * Where nothing is missing: how much more lies behind the trades that share the account's money than they could take on their way to their stops, each
 * alone and all together. Null: none of them share it. A trade on a list that somebody else runs stands on money of its own there.
 */
export function roomOf(f: Facts): Amount | null {
  const { pots, unused } = weighed(f);
  const pot = pots.find(({ rows }) => must(rows[0]).pos.iso === null && (f.shares || !must(rows[0]).open.market.includes(':')));
  if (pot === undefined) return null;
  const alone = pot.rows.map((r) => pot.still - takesNow(r) + takes(r));
  return pot.money + unused - alone.reduce(max, pot.worst);
}

export function judge(f: Facts, how: How = {}): Judged {
  const { look } = f;
  const { places, rows, pots, buys } = weighed(f);
  const { doubts } = f;

  const found: Found[] = [];
  const add = (what: Missing, words: string, more: Partial<Found> = {}): void => {
    found.push({ id: `${what}:${more.market ?? ''}`, what, market: null, words, todo: null, weight: 0n, ...more });
  };
  const stops = new Map<MarketId, Repair>();
  /** Whoever stands on the same money: a position with margin of its own alone, or all that share the account's. */
  const piles = places.flatMap((place) => {
    const mine = rows.filter((r) => r.place === place);
    const shared = mine.filter(({ pos }) => pos.iso === null);
    return [...mine.filter(({ pos }) => pos.iso !== null).map((r) => [r]), shared].filter(({ length }) => length > 0);
  });
  for (const pile of piles) {
    const pot = pots.find((x) => x.rows[0] === pile[0]);
    const missing = pile.filter(({ what }) => what !== null);
    // Each stop holds alone, and not when all of them fire.
    const fall = missing.length === 0 && pot !== undefined && pot.worst > pot.money;
    const block = blockOf(f, pile);
    const repairs = pot === undefined || missing.length === 0 || block !== null ? null : repairsOf(pot, f.fits, how);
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
      const { words, todo } = missingWords(r, {
        among: f.positions.map(({ market }) => market),
        repair: fix,
        short: repairs?.short ?? null,
        block,
        fit,
        alone: pile.length === 1,
        crowded: f.crowded,
        parts,
      });
      const paid = r.paying ? paidWords(buys) : null;
      add(must(r.what), `${words}${paid?.words ?? ''}`, {
        market: r.open.market,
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
      });
    }
    if (fall) {
      const paid = pot.worst <= pot.money + pot.spent ? paidWords(buys) : null;
      const short = cantJudge(f) ? null : pot.worst - pot.money;
      const plan = cantJudge(f) || block !== null ? null : togetherPlanOf(pot, f.fits);
      if (plan?.kind === 'stops') {
        add('together', `${togetherWords(pile)}${paid?.words ?? ''}`, {
          todo: `${togetherTightenTodo(plan.stops, plan.loss, { rows: pile, short })}${paid?.todo ?? ''}`,
          tighten: {
            stops: plan.stops.map((s) => ({ market: s.market, price: text(s.price), loss: text(s.loss) })),
            loss: text(plan.loss),
            covered: plan.covered,
          },
          id: `together:${must(pile[0]).open.market}`,
        });
      } else if (plan?.kind === 'shrink') {
        add('together', `${togetherWords(pile)} Moving the ${groupGuard(pile)}es closer isn’t enough.${paid?.words ?? ''}`, {
          todo: `${togetherShrinkTodo(plan.shrink, { rows: pile, short })}${paid?.todo ?? ''}`,
          shrink: {
            market: plan.shrink.market,
            share: text(plan.shrink.share),
            close: text(plan.shrink.close),
            holds: plan.shrink.holds,
          },
          id: `together:${must(pile[0]).open.market}`,
        });
      } else {
        add('together', `${togetherWords(pile)}${paid?.words ?? ''}`, {
          todo: `${togetherTodo(short, must(pile[0]), pile)}${paid?.todo ?? ''}`,
          id: `together:${must(pile[0]).open.market}`,
        });
      }
    }
  }

  const opens = opening(f);
  if (opens.length > 0)
    add('opens', opensWords(opens), {
      market: opens.length === 1 ? must(opens[0]).coin : null,
      todo: opens.length === 1 ? 'Cancel it if you don’t want it.' : 'Cancel those you don’t want.',
    });
  if (f.works.length > 0) add('works', worksWords(f.works), WORDS.works);

  found.sort((a, b) => RANK.indexOf(a.what) - RANK.indexOf(b.what) || (a.weight === b.weight ? 0 : a.weight > b.weight ? -1 : 1));
  const why: Reason[] = found.map(({ weight: _weight, ...reason }) => reason);

  const is = ((): Answer['is'] => {
    if (f.blind) return 'cant tell';
    if (why.length > 0) return 'not yet';
    if (doubts.length > 0) return 'cant tell';
    return rows.length > 0 ? 'go' : 'empty';
  })();
  const drawn = rows
    .map((r) => drawnRow(r, look.live(r.open.market)?.change ?? null))
    .sort((a, b) => {
      if ((a.missing === null) !== (b.missing === null)) return a.missing === null ? 1 : -1;
      const gap = parse(a.room ?? '99') - parse(b.room ?? '99');
      return gap === 0n ? 0 : gap < 0n ? -1 : 1;
    });
  const covered = rows.filter(isCovered).length;
  return {
    opens,
    repairs: stops,
    answer: {
      is,
      // What can't be seen speaks against a yes, and still nothing is open.
      words: is === 'cant tell' && !f.blind && f.positions.length === 0 ? WORDS.nothing : WORDS.answer[is],
      line: lineOf({ is, why, doubts, open: rows.length, waits: buys, rows, bare: bareLineOf(f, rows, how) }),
      why,
      doubts,
      rows: drawn,
      covered,
      worth: {
        all: text(total(rows, (r) => valueAt(r.pos, r.mark))),
        bare: text(total(rows, (r) => mul(valueAt(r.pos, r.mark), ONE - r.share))),
        hit: text(total(rows, atStops)),
      },
      hold: text(total(rows, (r) => r.hold)),
      ...(how.badNight && {
        badNight:
          rows.length === 0 || rows.length < f.positions.length || cantJudge(f)
            ? null
            : how.badNight(rows.map((r) => heldTradeOf(f, r, how.worstDay))),
      }),
      notes: [...(covered > 0 ? [WORDS.market] : []), ...stockNote(rows)],
      seen: f.seen,
    },
  };
}

function drawnRow(r: Row, change: Amount | null): NightRow {
  const { open, pos, mark, outs } = r;
  const [first] = outs;
  const away = (price: Amount): string => text(div(abs(mark - price), mark));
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
