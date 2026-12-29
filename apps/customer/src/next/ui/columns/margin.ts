/** The money behind one trade: what its form asks of the engine, the same on the Mac and the phone. The amount is what is typed; how far away the liquidation then is, is only another way to say it. */
import { useState } from 'react';
import { abs, cmp, div, mul, sub, toStep } from '../../base/dec.ts';
import type { Held } from '../../base/held.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, Market, MarketId, Position, Preview, Problem } from '../../plug.ts';
import { gets } from './cents.ts';
import { cash, good, priced, useHeld, useKnown, useMarket, usePlug } from './kit.tsx';
import { known } from './trail.ts';

export type Way = 'add' | 'take';
/** How far from the price of now somebody may want it: farther for what goes in, nearer for what comes out. */
const FAR: Readonly<Record<Way, readonly number[]>> = { add: [0.1, 0.15, 0.2, 0.3, 0.5], take: [0.3, 0.2, 0.15, 0.1, 0.05] };

export interface MarginForm {
  m: Market | null;
  p: Position | null;
  held: Held | null;
  way: Way;
  turn(w: Way): void;
  text: string;
  set(t: string): void;
  /** The hand puts the liquidation there: the amount follows, and whether it goes in or comes out. */
  drag(price: Dec): void;
  draft: Draft | null;
  v: Preview;
  own: Preview['ownMargin'];
  trouble: Problem | undefined;
  ready: boolean;
  /** Where the exchange would close it, now and then, as a price and as how far that is from the price of now. */
  ends: { now: End; after: End | null };
  picks: readonly (readonly [string, string])[];
}
export interface End {
  at: Dec | null;
  far: Dec | null;
  /** No price takes it. */ safe: boolean;
}

/** What a review and a receipt say of it, in one place for the Mac, the phone and the columns. */
const ended = (m: Market | null, at: Dec | null, safe: boolean | undefined): string =>
  safe ? 'No price' : at ? priced(m, at) : 'Not known';
/** What it is now and then: the name, before, after. Null: this review changes no margin. */
export const marginRows = (m: Market | null, v: Preview): readonly (readonly [string, string, string])[] | null =>
  v.ownMargin?.after
    ? [
        ['In this trade', cash(v.ownMargin.before.margin), cash(v.ownMargin.after.margin)],
        ['Liquidation', ended(m, v.liquidation.before, v.ownMargin.safe), ended(m, v.liquidation.after, v.noLiquidationAfter)],
        ['Free to use', gets(v.ownMargin.before.free), gets(v.ownMargin.after.free)],
      ]
    : null;
/** Once it went through: its title, what happened, and how the trade stands now. */
export const marginDone = (
  draft: Draft,
  m: Market | null,
  p: Position | undefined,
): { title: string; words: string; now: readonly (readonly [string, string])[] } | null =>
  draft.do !== 'margin'
    ? null
    : {
        title: draft.change === 'add' ? 'Margin added' : 'Margin taken out',
        words: `${cash(draft.amount)} ${draft.change === 'add' ? 'went into' : 'came out of'} your ${m?.base ?? ''} ${p?.side ?? 'trade'}.`,
        now: p
          ? [
              ['In this trade now', cash(p.margin)],
              ['Liquidation', ended(m, p.liquidation, p.noLiquidation)],
            ]
          : [],
      };

export function useMarginForm(market: MarketId, first: { way?: Way | undefined; amount?: Dec | undefined }): MarginForm {
  const plug = usePlug(),
    m = useMarket(market),
    held = useHeld(market),
    p = useKnown(plug.positions)?.find((x) => x.market === market) ?? null,
    mark = known(useLive(plug.quote(market)))?.mark ?? null,
    [way, turn] = useState<Way>(first.way ?? 'add'),
    [text, set] = useState<string>(first.amount ?? ''),
    amount = good(text);
  const asked: Draft = { do: 'margin', market, change: way, amount: amount ?? '0' },
    v = plug.preview(asked),
    own = v.ownMargin,
    // Nothing typed yet is no mistake.
    trouble = [...v.problems]
      .sort((a, b) => Number(b.weight === 'stops') - Number(a.weight === 'stops'))
      .find((x) => amount || x.field !== 'size');
  const end = (at: Dec | null, safe: boolean): End => ({
    at,
    safe,
    far: at && mark ? abs(sub(div(at, mark, 'half-up'), '1')) : null,
  });
  const to = (share: number): string => {
    if (!m || !mark || !own || !p) return '';
    const there = toStep(mul(mark, String(1 + (p.side === 'long' ? -share : share)), 'half-up'), m.priceStep(mark), 'half-up'),
      x = plug.marginFor?.(market, there);
    return x && x.change === way && cmp(x.amount, own.most) <= 0 ? x.amount : '';
  };
  const most = own && cmp(own.most, '0') > 0 ? toStep(own.most, '0.01', 'floor') : '';
  return {
    m,
    p,
    held,
    way,
    turn(w) {
      turn(w);
      set('');
    },
    text,
    set,
    drag(price) {
      const x = plug.marginFor?.(market, price);
      if (!x) return;
      turn(x.change);
      set(x.amount);
    },
    draft: amount ? asked : null,
    v,
    own,
    trouble,
    ready: !!amount && !!own?.after && trouble?.weight !== 'stops',
    ends: {
      // What the list of trades says of it stands there while the engine still reads this one.
      now: own ? end(v.liquidation.before, !!own.safe) : end(p?.liquidation ?? null, !!p?.noLiquidation),
      after: own?.after ? end(v.liquidation.after, !!v.noLiquidationAfter) : null,
    },
    picks: [
      ...FAR[way].map((x) => [`${Math.round(x * 100)}%`, to(x)] as const).filter(([, x]) => x),
      ...(way === 'take' && most ? [['Most', most] as const] : []),
    ].slice(0, 5),
  };
}
