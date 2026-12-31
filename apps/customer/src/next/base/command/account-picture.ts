/**
 * What stands behind an answer about the whole account, as figures a screen draws: the account now, the account then, and in between each trade's part and
 * that of the coins owned beside it.
 * Nothing is worked out here. What a stop costs is the danger's own figure, what a trade without one costs is the sentence's (`unprotected`), and what a
 * move does is `whatIf`'s. Only the cents are shared out, so that the lines come to the sentence as they are written.
 */
import type { Dec, MarketId, Position, WhatIf } from '../../plug.ts';
import { coverOf, type Cover } from '../cover.ts';
import { abs, add, cmp, div, isDec, mul, neg, round, sign, sub } from '../dec.ts';
import { noBetter, noLess } from '../dollars.ts';
import { stopNoun } from '../stop-words.ts';
import { centsTo } from '../total.ts';
import type { BesideNow } from './beside.ts';
import { unprotected, type QuestionFacts } from './questions.ts';

/** What one asks after "Am I safe?": the button, and the line it puts in the search. */
export const FALLS = {
  says: (de: boolean): string => (de ? 'Was, wenn alles 10 % fällt?' : 'What if everything falls 10%?'),
  text: 'what if everything falls 10%',
};

/** Where the figure of a trade is taken. `ten`: its past couldn't be read, so it is a move of 10%. Null: there is no figure. */
export type PictureCase = 'stop' | 'worst day' | 'ten' | 'target' | 'liquidation' | 'open' | null;
export interface PictureRow {
  readonly market: MarketId;
  readonly name: string;
  readonly side: Position['side'];
  readonly leverage: Dec;
  readonly now: Dec;
  readonly cover: Cover['is'];
  readonly stop: Dec | null;
  /** How far the price is from the stop, and from the forced close: "0.02" is 2 %. */
  readonly away: Dec | null;
  readonly room: Dec | null;
  readonly liquidation: Dec | null;
  /** The engine ruled a forced close out. A `liquidation` of null alone is not known. */
  readonly never: boolean;
  /** What it adds to the account there, in cents: a loss is below zero. Null: not known. */
  readonly makes: Dec | null;
  readonly at: PictureCase;
  /** How far the price goes for that, where no stop says it. */
  readonly move: Dec | null;
  /** The price for that. Of a move: the one it ends at, or stands at there. */
  readonly there: Dec | null;
  /** How far its market was asked to go. */
  readonly goes: Dec | null;
  /** Enter leads to this one. */
  readonly leads: boolean;
}
export interface AccountPicture {
  readonly of: 'stops' | 'move';
  readonly now: Dec | null;
  readonly after: Dec | null;
  /** What `after` is, in the words of the sentence, and what stands there while it has no figure. */
  readonly says: string;
  readonly unsaid: string;
  /** From `now` to `after`, in cents. The parts come to it: those of the trades are the sentence's amount, and what the coins make stands beside them. */
  readonly change: Dec | null;
  readonly parts: readonly {
    readonly key: string;
    readonly name: string;
    readonly makes: Dec;
    readonly at: PictureCase;
    /** Coins they own, and no trade: no row says what these make. */
    readonly own?: true;
  }[];
  /** What of theirs moves with it and is in no figure here, a sentence each. */
  readonly left?: readonly string[];
  readonly rows: readonly PictureRow[];
  /** Some of it is on its way. What isn't here yet is said to be, and has no figure. */
  readonly reading: boolean;
  /** Somebody else's account: what they pay to leave isn't known here, so no figure has it in, and the drawing says so. */
  readonly beforeFees?: true;
}

const named = (id: MarketId): string =>
  id
    .split(':')
    .pop()!
    .replace(/-PERP$/, '');
const cents = (a: Dec): Dec => round(a, 2, 'half-up');
const known = (a: Dec | null | undefined): a is Dec => a != null && isDec(a);
const share = (from: Dec, to: Dec | null): Dec | null =>
  to === null || !isDec(from) || sign(from) <= 0 ? null : div(abs(sub(to, from)), from, 'half-up');
/** Where the price stands once it has gone that far against the trade. */
const priceAt = (p: Position, move: Dec): Dec | null => {
  const at = mul(p.mark, p.side === 'long' ? sub('1', move) : add('1', move), 'half-up');
  return sign(at) > 0 ? at : null;
};
const costly = (a: PictureRow, b: PictureRow): number => cmp(a.makes ?? '0', b.makes ?? '0');

const rowOf = (p: Position): Omit<PictureRow, 'makes' | 'at' | 'move' | 'there' | 'goes' | 'leads'> => {
  const cover = coverOf(p),
    stop = 'at' in cover ? cover.at : null;
  return {
    market: p.market,
    name: named(p.market),
    side: p.side,
    leverage: p.leverage,
    now: p.mark,
    cover: cover.is,
    stop,
    away: share(p.mark, stop),
    room: p.room ?? null,
    liquidation: p.liquidation ?? null,
    never: p.noLiquidation === true,
  };
};

/**
 * "Am I safe?", and what is asked like it. `led`: the trade that the sentence names, with the amount that the sentence says where it brought its own.
 * Where every trade has a stop the account ends at all of them. Else it ends where the sentence does: after what the named trade can cost.
 * `told`: a sentence that is still being read, or can't tell, has no amount, and then neither has the picture. What one trade's own stop costs stays.
 * `theirs`: an account that somebody only looks at.
 * `beside`: the coins of the traded markets that are owned too. They move with the trade, against it or for it, so the account then has them in.
 */
export function stopsPicture(
  f: QuestionFacts,
  led: { readonly market: MarketId | null; readonly stake: Dec | null; readonly leads: boolean },
  told: 'said' | 'reading' | 'unknown',
  theirs = false,
  beside: BesideNow = [],
): AccountPicture | null {
  const open = f.positions,
    said = told === 'said',
    reading = told === 'reading';
  if (!open?.length) return null;
  const costs = new Map<MarketId, Dec>();
  const all = open.map((p): PictureRow => {
    const row = rowOf(p),
      mine = p.market === led.market;
    let cost: Dec | null = null,
      at: PictureCase = null,
      move: Dec | null = null;
    if (row.cover === 'whole') {
      const told = f.dangers?.find((d) => d.kind === 'stop' && !d.draft && d.market === p.market)?.cost,
        // Somebody else's account has no list of dangers and no fees: from the price of now to their stop.
        ahead = theirs ? (known(p.stop?.open) ? sub(p.stop.open, p.profit) : null) : f.dangers ? null : p.stop?.ahead;
      cost = known(told) ? told : known(ahead) && sign(ahead) <= 0 ? abs(ahead) : null;
      at = cost === null ? null : 'stop';
    } else if (said && (row.cover === 'none' || row.cover === 'late' || row.cover === 'part')) {
      const bare = unprotected(p.market, f);
      cost = bare?.cost ?? null;
      if (mine && cost !== null && led.stake !== null) cost = led.stake;
      at = cost === null ? null : bare?.source === 'worst-day' ? 'worst day' : 'ten';
      move = bare?.move ?? null;
    }
    if (cost !== null) costs.set(p.market, cost);
    return {
      ...row,
      makes: cost === null ? null : neg(noLess(cost)),
      at,
      move,
      there: move === null ? null : priceAt(p, move),
      goes: null,
      leads: mine && led.leads,
    };
  });
  const now = known(f.equity) ? cents(f.equity) : null,
    covered = all.every((r) => r.cover === 'whole'),
    counted = said && covered && costs.size === all.length;
  let rows = all;
  if (counted) {
    // Up to the next cent, as the sentence goes up to the next dollar.
    const drop = neg(noLess(add('0', ...costs.values()))),
      each = centsTo(
        all.map((r) => neg(costs.get(r.market)!)),
        drop,
      );
    rows = all.map((r, i) => ({ ...r, makes: each[i]! }));
  }
  const bare = rows.filter((r) => r.cover !== 'whole').sort(costly),
    first = bare.find((r) => r.market === led.market) ?? bare[0];
  rows = [...(first ? [first] : []), ...bare.filter((r) => r !== first), ...rows.filter((r) => r.cover === 'whole').sort(costly)];
  const shown = counted ? rows : first && first.makes !== null ? [first] : [],
    unread = typeof beside === 'string' && shown.length > 0 ? beside : null,
    owned = typeof beside === 'string' || !shown.length ? null : ownParts(beside, shown, theirs),
    // Without what the coins make there is no figure for the account: the trades alone would be a guess at it.
    change = shown.length && !unread ? add('0', ...shown.map((r) => r.makes!), ...(owned?.parts ?? []).map((p) => p.makes)) : null,
    left = now !== null && change !== null ? add(now, change) : null;
  const allShort = rows.length > 0 && rows.every((r) => r.side === 'short'),
    hasShort = rows.some((r) => r.side === 'short'),
    sg = allShort ? 'auto-close' : hasShort ? 'auto-exit' : 'auto-sell',
    pl = allShort ? 'auto-closes' : hasShort ? 'auto-exits' : 'auto-sells';
  return {
    of: 'stops',
    now,
    after: left !== null && sign(left) >= 0 ? left : null,
    unsaid:
      reading || unread === 'reading'
        ? 'Reading…'
        : unread === null && said && bare.some((r) => r.cover === 'none' || r.cover === 'late' || r.cover === 'part')
          ? 'No limit'
          : 'Not known',
    says: reading
      ? `If ${theirs ? 'the' : 'your'} ${pl} are hit`
      : covered
        ? `If ${rows.length === 1 ? `${theirs ? 'the' : 'your'} ${sg} is` : rows.length === 2 ? `both ${pl} are` : `all ${rows.length} ${pl} are`} hit`
        : first?.at === 'worst day'
          ? `After ${first.name}’s worst day`
          : first?.at === 'ten'
            ? `If ${first.name} ${first.side === 'long' ? 'falls' : 'rises'} 10%`
            : `With no ${first ? stopNoun(first.side) : sg}`,
    change,
    parts:
      change === null ? [] : [...shown.map((r) => ({ key: r.market, name: r.name, makes: r.makes!, at: r.at })), ...(owned?.parts ?? [])],
    rows,
    reading,
    ...(unread === 'unknown'
      ? { left: [`What ${theirs ? 'this account owns' : 'you own'} can’t be read right now.`] }
      : owned?.left.length
        ? { left: owned.left }
        : {}),
    ...(theirs && { beforeFees: true as const }),
  };
}

/** What the coins make where the trades that are `shown` end, in cents and never better than it is, and the words for what of them can't be in it. */
function ownParts(
  beside: Exclude<BesideNow, string>,
  shown: readonly PictureRow[],
  theirs: boolean,
): { readonly parts: AccountPicture['parts']; readonly left: readonly string[] } {
  const parts: AccountPicture['parts'][number][] = [],
    left: string[] = [];
  for (const { coin, markets, makes, elsewhere } of beside) {
    const own = theirs ? `The ${coin} it owns` : `The ${coin} you own`,
      /** How far its price goes for each of its trades, with the sign of the way: "-0.1" is 10% down. */
      moves = shown
        .filter((r) => markets.includes(r.market))
        .flatMap((r) => {
          if (r.at === 'stop') return r.stop === null || sign(r.now) <= 0 ? [] : [div(sub(r.stop, r.now), r.now, 'half-up')];
          return r.move === null ? [] : [r.side === 'long' ? neg(r.move) : r.move];
        });
    if (!moves.length) continue;
    if (moves.some((m) => sign(m) > 0) && moves.some((m) => sign(m) < 0)) {
      left.push(`${own} isn’t in this: its trades end on both sides of the price.`);
      continue;
    }
    // Of several stops on one side the price reaches the furthest last.
    const made = makes(moves.reduce((most, m) => (cmp(abs(m), abs(most)) > 0 ? m : most)));
    if (made === null) left.push(`${own} has no price now, so it isn’t in this.`);
    else if (sign(noBetter(made)) !== 0)
      parts.push({ key: `own:${coin}`, name: `${theirs ? 'Its' : 'Your'} ${coin}`, makes: noBetter(made), at: 'open', own: true });
    if (elsewhere) left.push(`${coin} outside your trading account isn’t in this.`);
  }
  return { parts, left };
}

/** "What if everything falls 10%". `coins`: what is owned and moves along, where the answer counts it. `to`: the prices that were asked about. */
export function movePicture(
  held: readonly Position[],
  { positions: there, opened = [] }: Pick<WhatIf, 'positions' | 'opened'>,
  sum: {
    readonly now: Dec;
    readonly change: Dec;
    readonly says: string;
    readonly coins: Dec | null;
    readonly to: Readonly<Record<MarketId, Dec>>;
  },
): AccountPicture | null {
  const by = new Map(held.map((p) => [p.market, p])),
    open = there.flatMap((w) => {
      const p = by.get(w.market);
      return p ? [{ p, w }] : [];
    });
  // A waiting order that fills has a bar of its own. Without its figure the bars wouldn't add up to the sum.
  const fills = opened.flatMap((o) => (o.profit === null ? [] : [{ ...o, profit: o.profit }]));
  if (open.length !== there.length || !open.length || fills.length !== opened.length) return null;
  const change = cents(sum.change),
    coins = sum.coins !== null && sign(cents(sum.coins)) !== 0 ? sum.coins : null,
    each = centsTo(
      [...open.map(({ p, w }) => sub(w.profit, p.profit)), ...fills.map((o) => o.profit), ...(coins === null ? [] : [coins])],
      change,
    );
  const rows = open
    .map(({ p, w }, i): PictureRow => {
      const row = rowOf(p);
      return {
        ...row,
        makes: each[i]!,
        at: w.ends ?? 'open',
        move: null,
        there: w.price ?? null,
        goes: share(p.mark, sum.to[p.market] ?? null),
        leads: false,
      };
    })
    .sort(costly);
  const now = cents(sum.now);
  return {
    of: 'move',
    now,
    after: add(now, change),
    says: sum.says,
    unsaid: 'Not known',
    change,
    parts: [
      ...rows.map((r) => ({ key: r.market, name: r.name, makes: r.makes!, at: r.at })),
      ...fills.map((o, i) => ({
        key: o.market,
        name: `${named(o.market)} order`,
        makes: each[open.length + i]!,
        at: o.ends ?? ('open' as const),
      })),
      ...(coins === null ? [] : [{ key: 'coins', name: 'Your coins', makes: each.at(-1)!, at: 'open' as const }]),
    ].filter((x) => sign(x.makes) !== 0),
    rows,
    reading: false,
  };
}
/** Two pictures that draw the same. */
export const samePicture = (a: AccountPicture | undefined, b: AccountPicture | undefined): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));
