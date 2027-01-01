/**
 * Every open trade without a stop in one sentence, with what the worst day of each would cost. Whoever asks "Can I walk away?" hears this one,
 * wherever they ask: the night's judge, the command line, the window, Home, the phone and the desk of an account that is only looked at.
 */
import type { Dec, MarketId, Position } from '../plug.ts';
import type { WorstDayMove } from '../plug/lines.ts';
import type { Walk } from '../plug/waits.ts';
import { rateIn, tradeAt } from './aside.ts';
import { percentOf } from './cents.ts';
import { coverOf, onOurServer, saidAs, shareCovered, unsureSays, type Cover } from './cover.ts';
import { abs, add, cmp, isDec, min, mul, sign, sub } from './dec.ts';
import { stopNoun } from './stop-words.ts';
import { cappedUsd, maxRealLossForPosition, protectionLead, unprotectedLine, type UnprotectedLineInput } from './worst-day.ts';

export interface BareTrade extends Pick<UnprotectedLineInput, 'coin' | 'side' | 'bareSize' | 'mark' | 'maxLoss' | 'worstDay'> {
  /** The money it shares with others: together they can't lose more than that. Null: it stands on money of its own. */
  readonly pool: { readonly id: string; readonly money: Dec | null } | null;
  /** The verdict of its own row, where whoever found it bare read the exchange's list alone. Not there: it has no stop anywhere. */
  readonly cover?: Cover | undefined;
}
export interface BareWords {
  readonly words: string;
  /** Null: nobody can say. */
  readonly cost: Dec | null;
}

const TEN_SHARE = '0.1';
/** An open trade with its stops in time. `bareSize`: what none of them covers. */
export interface HeldTrade extends BareTrade {
  readonly market: MarketId;
  readonly stops: readonly { readonly price: Dec; readonly size: Dec }[];
}
export interface BadNight {
  /** "$8,240", or "up to $8,771.02" where it is the end of the money. */
  readonly shown: string;
  readonly cost: Dec;
  /** What it rests on. */
  readonly words: string;
  readonly each: Readonly<Record<MarketId, Dec>>;
}
const historyOf = ({ side, worstDay }: BareTrade): Dec | null => {
  const move = side === 'long' ? worstDay?.down : worstDay?.up;
  return move != null && isDec(move) && sign(move) > 0 ? move : null;
};
const named = (all: readonly string[]): string => {
  const names = [...new Set(all)];
  const [some, last] = names.length > 4 ? [names.slice(0, 3), `${names.length - 3} more`] : [names.slice(0, -1), names.at(-1)!];
  return some.length ? `${some.join(', ')} and ${last}` : last;
};

/** What all of them would lose, each on that day. `most`: some of it is the end of the money, so it can't be more. */
function lossOf(
  trades: readonly (BareTrade & Partial<HeldTrade>)[],
  moveOf: (one: BareTrade) => Dec,
): { each: readonly Dec[]; all: Dec; most: boolean } | null {
  const each: Dec[] = [];
  const pools = new Map<string, { money: Dec | null; loss: Dec }>();
  let [all, most]: [Dec, boolean] = ['0', false];
  for (const one of trades) {
    const stops = one.stops ?? [];
    if (!isDec(one.mark) || sign(one.mark) <= 0 || !isDec(one.bareSize) || sign(one.bareSize) < (stops.length > 0 ? 0 : 1)) return null;
    if (one.maxLoss === null || !isDec(one.maxLoss) || sign(one.maxLoss) <= 0) return null;
    const move = moveOf(one);
    const open = mul(mul(one.bareSize, one.mark, 'ceil'), move, 'ceil');
    // Where the price doesn't get as far as the stop, the stop changes nothing.
    const stopped = stops.map(({ price, size }) => mul(size, min(mul(one.mark, move, 'ceil'), abs(sub(one.mark, price))), 'ceil'));
    const raw = add(open, ...stopped);
    const loss = min(raw, one.maxLoss);
    if (cmp(loss, raw) < 0) most = true;
    each.push(loss);
    if (!one.pool) all = add(all, loss);
    else pools.set(one.pool.id, { money: one.pool.money, loss: add(pools.get(one.pool.id)?.loss ?? '0', loss) });
  }
  for (const { money, loss } of pools.values()) {
    const over = money !== null && isDec(money) && sign(money) > 0 && cmp(loss, money) > 0;
    if (over) most = true;
    all = add(all, over ? money : loss);
  }
  return { each, all, most };
}

/** Our server holds its stop, or nobody knows yet whether it does: then nobody says that it has none. */
const isHeld = ({ cover }: BareTrade): boolean => cover?.is === 'unread' || saidAs(cover) !== 'no-stop';
/** Those whose stop the exchange's list doesn't show. What a bad day would cost is said where one trade is all there is to say. */
function heldLine(trades: readonly BareTrade[], costs: boolean): BareWords {
  const inputs = trades.map((one) => ({
    ...one,
    kind: saidAs(one.cover),
    ...(one.cover?.is === 'part' ? { bareSize: one.cover.bare, coveredShare: shareCovered(one.cover, one.bareSize) } : {}),
  }));
  const [unread, server, others] = [
    trades.filter(({ cover }) => cover?.is === 'unread'),
    inputs.filter(({ kind }) => kind === 'server-stop'),
    inputs.filter(({ kind, cover }) => kind !== 'server-stop' && cover?.is !== 'unread'),
  ];
  const [only] = [...server, ...others];
  if (costs && only && trades.length === 1) return unprotectedLine(only);
  const coins = (all: readonly BareTrade[]): string => named(all.map(({ coin }) => coin));
  return {
    words: [
      ...(server.length > 0 ? [onOurServer(coins(server), server.length > 1)] : []),
      ...others.map(protectionLead),
      ...(unread.length > 0 ? [`Not every stop loss on ${coins(unread)} is read yet.`] : []),
    ].join(' '),
    cost: null,
  };
}

/**
 * `whose`: "Your BTC trade", or "BTC" of an account that isn't theirs. `coming`: the worst days are still on their way, and a sum that changes under
 * the reader is worse than none.
 */
export function bareTradesLine(trades: readonly BareTrade[], whose: 'own' | 'looked' = 'own', coming = false): BareWords | null {
  if (trades.length === 0) return null;
  const held = trades.filter(isHeld);
  if (held.length > 0) {
    const none = bareTradesLine(
      trades.filter((one) => !isHeld(one)),
      whose,
      coming,
    );
    const said = heldLine(held, !none && !coming);
    return none ? { words: `${none.words} ${said.words}`, cost: null } : said;
  }
  const guards = [...new Set(trades.map(({ side }) => stopNoun(side)))].sort().reverse().join(' or ');
  if (coming)
    return { words: `${named(trades.map(({ coin }) => coin))} ${trades.length === 1 ? 'has' : 'have'} no ${guards}.`, cost: null };
  if (trades.length === 1) {
    const { words, cost } = unprotectedLine({ ...trades[0]!, kind: 'no-stop' });
    const plain = words.replace(/ Want one\?$/, '');
    return { words: whose === 'own' ? plain : plain.replace(/^Your (.+?) trade has /, '$1 has '), cost };
  }
  // One of them without its own year, and all are held against the same 10%: two kinds of a bad day don't add up to one.
  const known = trades.every((one) => historyOf(one) !== null);
  const loss = lossOf(trades, (one) => (known ? historyOf(one)! : TEN_SHARE));
  const order = trades.map((_, i) => i).sort((a, b) => (loss ? cmp(loss.each[b]!, loss.each[a]!) : 0) || a - b);
  const lead = `${named(order.map((i) => trades[i]!.coin))} have no ${guards}`;
  if (!loss) return { words: `${lead}. What a bad day would cost can’t be read right now.`, cost: null };
  const { shown, cost } = cappedUsd(loss.all, loss.most ? loss.all : null);
  const sum = loss.most ? `up to ${shown}` : shown;
  return {
    words: known
      ? `${lead}; each one’s worst day this year would cost ${sum} together.`
      : `${lead}; a 10% move against each would cost ${sum} together.`,
    cost,
  };
}

/**
 * What one bad night could take from all open trades together: each goes as far against them as on its worst day of the past year, or 10%, until its
 * stop closes it or the money behind it is gone. `worstDay` null: 10% for all. Null: nobody can say.
 */
export function badNightOf(
  trades: readonly HeldTrade[],
  worstDay: Readonly<Record<MarketId, WorstDayMove | null>> | null,
): BadNight | null {
  const [only] = trades;
  if (only === undefined) return null;
  const all = trades.map((one) => ({ ...one, worstDay: worstDay?.[one.market] ?? null }));
  const known = all.every((one) => historyOf(one) !== null);
  const moveOf = (one: BareTrade): Dec => (known ? historyOf(one)! : TEN_SHARE);
  const loss = lossOf(all, moveOf);
  if (!loss) return null;
  const { shown, cost } = cappedUsd(loss.all, loss.most ? loss.all : null);
  const words =
    trades.length === 1
      ? `if ${only.coin} ${only.side === 'long' ? 'falls' : 'rises'} ${percentOf(moveOf(all[0]!), 'half-up')}% tonight${known ? ', as on its worst day this year' : ''}`
      : known
        ? 'if each price moves against you tonight as on its worst day this year'
        : 'if each price moves 10% against you tonight';
  return {
    shown: loss.most ? `up to ${shown}` : shown,
    cost,
    words,
    each: Object.fromEntries(all.map(({ market }, i) => [market, loss.each[i]!])),
  };
}

const coin = (id: MarketId): string =>
  id
    .split(':')
    .pop()!
    .replace(/-PERP$/, '');
const listOf = (id: MarketId): string => (id.includes(':') ? id.slice(0, id.indexOf(':')) : '');

export interface Behind {
  /** What the money is worth that a cross trade in each market shares (`behindEach` in `aside.ts`). Null, or not there: not known, and no loss is said. */
  readonly backingEquity?: Readonly<Record<MarketId, Dec | null>> | null;
  /** What one of the coin that each trade counts in is worth in dollars (`ratesEach` there). Not there: only what counts in USDC is known. */
  readonly rates?: Readonly<Record<MarketId, Dec | null>> | null;
  /** Each list of markets has money of its own. Otherwise every cross trade shares the same, whatever list its market is on. */
  readonly apart?: boolean;
  readonly worstDay?: Readonly<Record<MarketId, WorstDayMove>> | null;
}
/** The trades without a stop among these. One whose stops couldn't be read is none of them: nobody may say that it has none. */
export function bareTradesOf(positions: readonly Position[], { backingEquity, rates, apart = false, worstDay }: Behind): BareTrade[] {
  return positions.flatMap((p) => {
    if (p.guardsRead !== 'known' || coverOf(p).is !== 'none') return [];
    const money = backingEquity?.[p.market] ?? null;
    // Its worth, its margin and what it is held against are all dollars, or no loss is said.
    const own = tradeAt(p, rateIn(rates, p));
    return [
      {
        coin: coin(p.market),
        side: p.side,
        bareSize: p.size,
        mark: own?.mark ?? p.mark,
        maxLoss: own && maxRealLossForPosition(own, p.size, money),
        worstDay: worstDay?.[p.market] ?? null,
        pool: p.marginMode === 'isolated' ? null : { id: apart ? listOf(p.market) : '', money },
      },
    ];
  });
}

/**
 * "Can I walk away?" of an account that somebody only looks at. Its reading says which trades are open and what closes them, and not who else may trade
 * it, nor whether its stops hold in a crash. So the best answer is "I can't tell", never "You can go". Null: nothing is open there.
 */
export function lookedWalk(open: readonly Position[], behind: Behind, coming: boolean): Walk | null {
  if (open.length === 0) return null;
  const say = (is: 'not yet' | 'cant tell', line: string, bare: readonly MarketId[] = []): Walk => ({
    is,
    words: is === 'not yet' ? 'Not yet' : 'I can’t tell',
    line,
    fix: null,
    ...(bare.length > 0 ? { bare } : {}),
  });
  const by = (is: 'fired' | 'late' | 'part' | 'unread') => open.find((p) => coverOf(p).is === is);
  // The largest trade first, for as long as nothing is known that they could be sorted by.
  const trades = [...open].sort((a, b) => cmp(b.value, a.value));
  const none = trades.filter((p) => p.guardsRead === 'known' && coverOf(p).is === 'none');
  const bare = bareTradesLine(bareTradesOf(trades, behind), 'looked', coming);
  if (bare)
    return say(
      'not yet',
      bare.words,
      none.map(({ market }) => market),
    );
  const [fired, late, part] = [by('fired'), by('late'), by('part')];
  if (fired) return say('not yet', `The ${stopNoun(fired.side)} on ${coin(fired.market)} fired, and a part of the trade is still open.`);
  if (late) return say('not yet', `The ${stopNoun(late.side)} on ${coin(late.market)} is beyond the liquidation price.`);
  if (part) return say('not yet', `The ${stopNoun(part.side)} on ${coin(part.market)} covers only a part of it.`);
  for (const p of open) {
    const c = coverOf(p);
    if (c.is === 'unsure') return say('not yet', `On ${coin(p.market)}, ${unsureSays(c, stopNoun(p.side))}.`);
  }
  const sides = [...new Set(open.map(({ side }) => side))];
  const guard = sides.length > 1 ? 'stop loss' : stopNoun(sides[0]);
  if (by('unread')) return say('cant tell', `Its ${guard}es couldn’t be read.`);
  return say('cant tell', `Every trade has a ${guard} for all of it. More can’t be checked from here.`);
}
