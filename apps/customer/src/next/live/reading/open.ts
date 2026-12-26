/**
 * What stands open now says: what can cost them most comes first, and always in the direction that hurts. It needs the open trades and their orders
 * and nothing of the past, so it is there at once. What a price does is `base/if-moved.ts`, the same sum that answers in the search line.
 */
import { add, dec, ratio, SCALE, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { currentStop } from '../../base/held';
import { isWithout } from '../../base/fired';
import { ifMoved, type Coin } from '../../base/if-moved';
import { aStop, MIXED_STOP, stopAction, stopNoun, withA } from '../../base/stop-words';
import type { Dec, Holding, MarketId, Plug, Position } from '../../plug';
import type { Figure, Finding } from '../../plug/reading';
import { coinOf } from '../orders/words';
import * as say from './words';

export interface Open {
  /** A public example, before anyone has made it their practice account. */
  readonly borrowed?: boolean;
  readonly trades: readonly Position[];
  /** Everything they own, wherever it lies. Null: not known now, so nothing is said about a move that it would change. */
  readonly coins: readonly Holding[] | null;
  /** The same with the stops and the orders that wait on them, for what a move does. */
  readonly lying?: readonly Coin[];
  /** The markets where an order waits that would open a trade: when everything moves, that one needs margin too. */
  readonly opening: readonly Pick<Position, 'market' | 'mark'>[];
  readonly whatIf: Plug['whatIf'];
  /** Why the nearest stop of a trade doesn't count. Null: it does, there is none, or nobody can tell. */
  readonly weak: (market: MarketId) => { readonly why: 'late' | 'limit'; readonly price: Dec } | null;
  /** What the whole trade comes to when it closes at its entry: every fee, its funding and what closed before. Null: a part of that isn't known. */
  readonly atEntry: (market: MarketId) => Scaled | null;
  /** How far a market went from one day's close to the next. Null: its past isn't known. */
  readonly moves: (market: MarketId) => readonly (Scaled | null)[] | null;
}
type Now = Pick<Finding, 'id' | 'words' | 'how' | 'figures' | 'opens' | 'press'> & Partial<Finding>;

/** What somebody read first: it stays the first one while it is still true, and still about that trade. */
export type Said = Pick<Finding, 'id' | 'market'>;
/** The same trade as before among those that a sentence could be about, or the one that comes first now. */
const still = <T>(all: readonly T[], id: Finding['id'], said: Said | null, market: (one: T) => MarketId): T | undefined =>
  (said?.id === id ? all.find((one) => market(one) === said.market) : undefined) ?? all[0];

const bare = (value: Scaled) => (value < ZERO ? -value : value);
const usd = (name: string, amount: Dec, market?: MarketId): Figure => ({ name, amount, in: 'USDC', ...(market ? { market } : {}) });
const found = (one: Now, about?: Position): Finding => ({
  urgent: false,
  market: about?.market ?? null,
  side: about?.side ?? null,
  ask: null,
  trades: [],
  sure: 'counted',
  at: null,
  period: null,
  ...one,
});

// ---------------------------------------------------------------- what can cost them most

/** Further away than this it isn't what somebody has to know first. */
const NEAR = SCALE / 10n;
/** A price goes back and forth over any line. Who was told that it is near is still told so a little further away, and only what is clearly near interrupts. */
const LEEWAY = SCALE / 40n;
/** A stop that closes all of it comes first, so there is no liquidation to speak of. */
const stopped = (one: Position) => one.stop !== null && one.stop.covers === undefined;
/** Beside a trade twenty times its size, one with a margin of its own can cost hardly anything: that margin is all it takes. A shared one takes everything. */
const small = (one: Position, trades: readonly Position[]) =>
  one.marginMode === 'isolated' && trades.some((x) => (dec(x.value) ?? ZERO) >= 20n * (dec(one.value) ?? ZERO) && x !== one);
function nearLiquidation({ trades, moves, borrowed }: Open, said: Said | null): { readonly told: Finding; readonly room: Scaled } | null {
  const near = trades
    .flatMap((one) => {
      const room = one.noLiquidation || one.liquidation === null || stopped(one) ? null : dec(one.room);
      const from = room !== null && said?.id === 'near liquidation' && said.market === one.market ? sub(room, LEEWAY) : room;
      return room !== null && from !== null && room > ZERO && from <= NEAR ? [{ one, room, from, urgent: !small(one, trades) }] : [];
    })
    .sort((a, b) => (a.urgent === b.urgent ? (a.from < b.from ? -1 : 1) : a.urgent ? -1 : 1))[0];
  if (!near) return null;
  const { one, room, urgent } = near;
  const coin = coinOf(one.market);
  const days = (moves(one.market) ?? []).filter((x) => x !== null);
  const often = days.filter((x) => (one.side === 'long' ? -x : x) >= room).length;
  const told = found(
    {
      id: 'near liquidation',
      words: say.nearWords({ coin, room }, borrowed),
      how: days.length > 0 ? say.oftenHow({ coin, side: one.side, times: often, days: days.length }) : say.HOW.now,
      figures: [
        { name: 'Away', amount: str(room), in: 'share', market: one.market },
        { name: 'Liquidation', amount: one.liquidation!, in: 'price', market: one.market },
        ...(days.length > 0 ? [{ name: 'Days it went that far', amount: String(often), in: 'days', market: one.market } as const] : []),
      ],
      urgent,
      ask: 'how far to liquidation',
      opens: { to: 'stop', market: one.market },
      press: stopAction(Boolean(one.stop), one.side),
    },
    one,
  );
  return { told, room };
}
function weakStop({ trades, weak, borrowed }: Open, why: 'late' | 'limit', said: Said | null): Finding | null {
  const one = still(
    trades.filter((x) => weak(x.market)?.why === why),
    `${why} stop`,
    said,
    (x) => x.market,
  );
  const stop = one && weak(one.market);
  if (!one || !stop) return null;
  const about = { coin: coinOf(one.market), price: stop.price, side: one.side };
  return found(
    {
      id: `${why} stop`,
      words: why === 'late' ? say.lateWords(about, borrowed) : say.limitWords(about, borrowed),
      how: why === 'late' ? say.lateHow(one.side) : say.HOW.limit,
      figures: [{ name: `Your ${stopNoun(one.side)}`, amount: stop.price, in: 'price', market: one.market }],
      urgent: why === 'late',
      ask: 'can i walk away',
      opens: { to: 'walk', market: one.market },
      press: say.PRESS.walk,
    },
    one,
  );
}

const TEN = '0.1';
const FIVE = '0.05';
const against = (one: Position, by: Dec): Dec => (one.side === 'long' ? `-${by}` : by);
const wayOf = (move: Dec): 'falls' | 'rises' => (move.startsWith('-') ? 'falls' : 'rises');
const worth = (all: readonly { readonly value: Dec | null }[]) => all.reduce((sum, one) => add(sum, dec(one.value) ?? ZERO), ZERO);
const heldOf = (coins: readonly Holding[] | null, asset: string) =>
  (coins ?? []).filter((one) => one.asset === asset && (dec(one.amount) ?? ZERO) > ZERO);
/** From here on one sentence about one trade says too little about all of them. */
const MANY = 10;
function noStop({ trades, coins, whatIf, borrowed }: Open, said: Said | null): Finding | null {
  // while any trade without a stop wasn't freshly read, nobody can say how many have none
  if (trades.some((one) => one.stop === null && one.guardsRead !== 'known')) return null;
  // a stop that fired and still sells is another sentence than none
  const none = trades.filter(isWithout);
  // a short on a coin they own is there because of the coin: what a move does to both is another sentence
  const alone = none.filter((one) => one.side === 'long' || worth(heldOf(coins, coinOf(one.market))) * 2n < (dec(one.value) ?? ZERO));
  const largest = (of: readonly Position[]) =>
    of.reduce((most, one) => ((dec(one.value) ?? ZERO) > (dec(most.value) ?? ZERO) ? one : most));
  if (alone.length === 0) return null;
  const one = still([largest(alone), ...alone], 'no stop', said, (x) => x.market)!;
  const move = against(one, FIVE);
  const x = ifMoved(whatIf, [one], [], move);
  const change = dec(x.change);
  const there = x.ends.find((q) => q.market === one.market);
  // where it would be closed by force before that, or where nobody can rule it out, what it costs is another question
  const cost = change !== null && change <= -SCALE && there?.ends !== 'liquidation' && !x.unsure ? change : null;
  const about = { coin: coinOf(one.market), side: one.side, way: wayOf(move), cost } as const;
  const lost = cost === null ? [] : [usd(say.costName({ ...about, fills: there?.fills ?? 0 }), str(cost), one.market)];
  const sideKind = none.every((p) => p.side === 'long') ? 'long' : none.every((p) => p.side === 'short') ? 'short' : 'mixed';
  const counted: Figure = {
    name: `Without ${withA(sideKind === 'short' ? stopNoun('short') : sideKind === 'mixed' ? MIXED_STOP : stopNoun('long'))}`,
    amount: String(none.length),
    in: 'trades',
  };
  const opens = {
    ask: 'which trades have no stop',
    opens: { to: 'stop', market: one.market },
    press: stopAction(false, one.side),
  } as const;
  if (trades.length >= MANY)
    return found({
      id: 'no stop',
      words: say.manyWords({ trades: trades.length, none: none.length, largest: coinOf(largest(trades).market), side: sideKind }),
      how: say.manyHow(about),
      figures: [counted, ...lost],
      market: one.market,
      ...opens,
    });
  return found(
    {
      id: 'no stop',
      words: say.noStopWords(about, borrowed),
      stands: say.noStopWords({ ...about, cost: null }, borrowed),
      how: trades.length > 1 ? say.countHow({ none: none.length, of: trades.length, side: sideKind }) : say.HOW.stops,
      figures: [...lost, counted],
      ...opens,
    },
    one,
  );
}

/** A stop for a part of it: said as a part, with what has none. "Has a stop" alone would send somebody away from a trade of which most can go. */
function partStop({ trades, borrowed }: Open, said: Said | null): Finding | null {
  const all = trades
    .flatMap((one) => {
      const cover = currentStop(one);
      return cover.is === 'part' ? [{ one, cover, open: times(dec(cover.bare) ?? ZERO, dec(one.mark) ?? ZERO) }] : [];
    })
    .sort((a, b) => (a.open > b.open ? -1 : 1));
  const top = still(all, 'part stop', said, (x) => x.one.market);
  if (!top) return null;
  const { one, cover } = top;
  const coin = coinOf(one.market);
  return found(
    {
      id: 'part stop',
      words: say.partStopWords({ coin, side: one.side, covered: cover.covered, size: one.size, at: cover.at }, borrowed),
      how: say.HOW.stops,
      figures: [
        { name: `Without ${aStop(one.side)}`, amount: str(top.open), in: 'USDC', market: one.market },
        { name: `The ${stopNoun(one.side)}`, amount: cover.at, in: 'price', market: one.market },
      ],
      ask: 'can i walk away',
      opens: { to: 'stop', market: one.market },
      press: say.PRESS.cover,
    },
    one,
  );
}

// ---------------------------------------------------------------- at another price

/** One market they trade, with what they own of it: the move that hurts the two together. */
function ifItMoves({ trades, coins, lying, whatIf }: Open, both: boolean, said: Said | null): Finding | null {
  if (!coins) return null;
  const all = trades.flatMap((one) => {
    const [asset, of] = [coinOf(one.market), trades.filter((x) => coinOf(x.market) === coinOf(one.market))];
    const held = heldOf(coins, asset);
    // two trades on one coin, or a coin without a price now, is no one sentence
    if (of.length > 1 || held.some((x) => x.value === null) || worth(held) >= SCALE !== both) return [];
    return [{ one, asset, held, size: worth([one, ...held]) }];
  });
  const top = still(
    all.sort((a, b) => (a.size > b.size ? -1 : 1)),
    'if it moves',
    said,
    (x) => x.one.market,
  );
  if (!top) return null;
  const { one, asset, held } = top;
  const tries = both ? [`-${TEN}`, TEN] : [against(one, FIVE)];
  const x = tries
    .map((move) => ({ move, ...ifMoved(whatIf, [one], both && lying ? lying.filter((x) => x.asset === asset) : held, move) }))
    .reduce((a, b) => ((dec(b.change) ?? ZERO) < (dec(a.change) ?? ZERO) ? b : a));
  const [change, trade, own] = [dec(x.change), dec(x.trades), dec(x.coins)];
  // nothing to try where it can't be worked out, or where it hardly costs anything
  if (change === null || trade === null || own === null || change > -SCALE) return null;
  const amount = held.reduce((sum, h) => add(sum, dec(h.amount) ?? ZERO), ZERO);
  const there = x.ends.find((q) => q.market === one.market);
  const about = { ends: there?.ends ?? null, fills: there?.fills ?? 0 };
  const [way, percent] = [wayOf(x.move), both ? 10 : 5];
  return found(
    {
      id: 'if it moves',
      words: say.ifWords({
        coin: asset,
        way,
        percent,
        side: one.side,
        ...about,
        change,
        trade,
        coins: both ? own : null,
        unsure: x.unsure,
      }),
      stands: '',
      how: say.HOW.look,
      figures: [
        ...(both ? [usd(say.heldName(amount, asset), x.coins, one.market)] : []),
        usd(say.tradeName({ side: one.side, ...about }), str(trade), one.market),
        ...(both ? [usd('Together', str(change), one.market)] : []),
      ],
      sure: 'worked out',
      ask: `what if ${asset.toLowerCase()} ${way} ${percent}%`,
      opens: { to: 'what if', asset, market: one.market, move: x.move },
      press: say.PRESS.price,
    },
    one,
  );
}
function ifEverythingMoves({ trades, coins, lying, opening, whatIf }: Open): Finding | null {
  if (!coins || trades.length < 2) return null;
  const { move, ...x } = [`-${TEN}`, TEN]
    .map((by) => ({ move: by, ...ifMoved(whatIf, trades, lying ?? coins, by, opening) }))
    .reduce((a, b) => ((dec(b.change) ?? ZERO) < (dec(a.change) ?? ZERO) ? b : a));
  const lost = dec(x.change);
  // an order that nobody can count could make the other way the one that hurts
  if (lost === null || lost > -SCALE || x.opened.some((q) => q.profit === null)) return null;
  const count = (is: 'stop' | 'target' | 'liquidation') => x.ends.filter((q) => q.ends === is).length;
  const without = coins.some((one) => one.value === null && (dec(one.amount) ?? ZERO) > ZERO);
  return found({
    id: 'if everything moves',
    words: say.everythingWords({
      way: wayOf(move),
      percent: 10,
      lost,
      stops: count('stop'),
      targets: count('target'),
      gone: count('liquidation'),
      unsure: x.unsure,
    }),
    stands: '',
    how: without ? say.HOW.unpriced : say.HOW.look,
    figures: [
      ...(dec(x.coins) === ZERO ? [] : [usd('Your coins', x.coins)]),
      usd('Your trades', x.trades ?? '0'),
      ...(dec(x.coins) === ZERO ? [] : [usd('Together', str(lost))]),
      ...(x.worst ? [usd('If the exchange keeps the rest of the margin', x.worst)] : []),
    ],
    sure: 'worked out',
    ask: `what if everything ${wayOf(move)} 10%`,
    opens: { to: 'what if', asset: null, market: null, move },
    press: say.PRESS.price,
  });
}
/** Only where its costs are something to know: from 0.05 % of what it is worth. */
function breakEven({ trades, atEntry }: Open, said: Said | null): Finding | null {
  const all = trades.flatMap((one) => {
    const net = one.breakEven ? atEntry(one.market) : null;
    const worth = dec(one.value) ?? ZERO;
    return net !== null && net < -SCALE && -net * 2000n >= worth ? [{ one, net }] : [];
  });
  const top = still(
    all.sort((a, b) => (a.net < b.net ? -1 : 1)),
    'break even',
    said,
    (x) => x.one.market,
  );
  if (!top) return null;
  const { one, net } = top;
  const covers = one.breakEven!;
  const [entry, even] = [dec(one.entry) ?? ZERO, dec(covers) ?? ZERO];
  const paid = one.paid;
  // what leaving costs is what is left of it, so that these are exactly the sum
  const rest = paid && !one.taken ? -(net + (dec(paid.fees) ?? ZERO) + (dec(paid.funding) ?? ZERO)) : null;
  return found(
    {
      id: 'break even',
      words: say.evenWords({ coin: coinOf(one.market), side: one.side, lost: net }),
      how: say.evenHow({ covers, away: entry > ZERO ? (ratio(bare(sub(even, entry)), entry) ?? ZERO) : ZERO }),
      figures: [
        usd('At your entry', str(net), one.market),
        ...(paid && rest !== null
          ? [
              usd('Fees so far', str(-(dec(paid.fees) ?? ZERO))),
              usd('Funding', str(-(dec(paid.funding) ?? ZERO))),
              usd('Closing it', str(-rest)),
            ]
          : []),
        { name: 'Covers all costs', amount: covers, in: 'price', market: one.market },
      ],
      opens: { to: 'break even', market: one.market, entry: one.entry, covers },
      press: say.PRESS.even,
    },
    one,
  );
}

/**
 * The first one is what somebody who just arrived reads. The order is what was found on sixty real accounts: most trades have
 * no stop, and hardly any stop has a limit. `said`: what stood first before, on the same trades. A price that moves a little doesn't change it,
 * only a liquidation that came clearly near, a stop that now comes too late, or that it isn't true any more.
 */
export function foundOpen(open: Open, said: Said | null = null): Finding[] {
  const stopless = noStop(open, said),
    near = nearLiquidation(open, said),
    late = weakStop(open, 'late', said);
  // what the move against them costs is said with it already, in the sentence or right under it
  const cost = stopless?.figures.some((one) => one.in === 'USDC') === true;
  const all = [
    near?.told.urgent ? near.told : null,
    late,
    stopless,
    partStop(open, said),
    ifItMoves(open, true, said),
    weakStop(open, 'limit', said),
    breakEven(open, said),
    cost ? null : ifItMoves(open, false, said),
    near?.told.urgent ? null : near?.told,
    ifEverythingMoves(open),
  ].flatMap((one) => one ?? []);
  const before = said && all.find((one) => one.id === said.id && one.market === said.market);
  const interrupts = late !== null || (near?.told.urgent === true && near.room <= NEAR - LEEWAY);
  return before && !interrupts ? [before, ...all.filter((one) => one !== before)] : all;
}
