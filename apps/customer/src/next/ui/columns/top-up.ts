/** Margin that goes into a trade by itself: what its form asks of the engine and what a review says of it, the same on the Mac and the phone. */
import { useRef, useState } from 'react';
import { add, cmp, div, isZero, mul, sub, toStep } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, Known, Market, MarketId, Preview, Problem, TopUp } from '../../plug.ts';
import { cash, good, priced, useKnown, useMarket, usePlug } from './kit.tsx';

type Ends = NonNullable<Preview['topUp']>['ends'];
/** How much of the way to its liquidation the price has gone when it starts. */
const WAY = [0.5, 0.7, 0.8, 0.9] as const;
const USUAL = 0.7;
const TIMES = '4';

const NONE: Known<TopUp | null> = { is: 'known', value: null, at: 0 };
const nothing = { read: () => NONE, watch: () => () => {} };
/** What is switched on for this trade. Undefined: it isn't read yet, or it can't be. Null: nothing. */
export function useTopUp(market: MarketId): TopUp | null | undefined {
  const plug = usePlug(),
    k = useLive(plug.topUp?.(market) ?? nothing);
  return 'value' in k ? k.value : undefined;
}
/** One line about it, where a trade says what its margin is. */
export const topUpWords = (t: TopUp): string => {
  const so = `${cash(t.added)} of ${cash(t.most)} added`;
  switch (t.is) {
    case 'watches':
      return `Tops itself up at ${cash(t.at)} left, ${so}`;
    case 'waits':
      return `Tops itself up again once more than ${cash(t.at)} is left, ${so}`;
    case 'asks':
      return `One top-up has no answer yet, ${so}`;
    case 'spent':
      return `Its top-ups are used up, ${so}`;
  }
};

const ended = (m: Market | null, x: Ends['now']): string => (x === 'none' ? 'No price' : x === null ? 'Not known' : priced(m, x));
/** What the form and the review show of it, each with its name. Null: this review is about something else. */
export function topUpRows(draft: Draft, m: Market | null, v: Preview): readonly (readonly [string, string])[] | null {
  const t = v.topUp;
  if (draft.do !== 'top up' || !t) return null;
  if (draft.set === 'off')
    return [
      ['Left in this trade now', cash(t.left)],
      ['Liquidation', ended(m, t.ends.now)],
    ];
  const { set } = draft;
  return [
    ['Starts when this is left', cash(set.at)],
    ...(t.starts ? ([['That is at about', priced(m, t.starts)]] as const) : []),
    ['Adds each time', cash(set.each)],
    ['At most in all', `${cash(mul(set.each, String(t.times), 'floor'))}, ${t.times} ${t.times === 1 ? 'time' : 'times'}`],
    ...topUpEnds(m, t),
  ];
}
/** Where the exchange closes it by force, now and with what may go in, and what there is for it. */
function topUpEnds(m: Market | null, t: NonNullable<Preview['topUp']>): readonly (readonly [string, string])[] {
  return [
    ['Liquidation now', ended(m, t.ends.now)],
    ...(t.times > 0 ? ([['After the first', ended(m, t.ends.once)]] as const) : []),
    ...(t.times > 1 ? ([['After all of it', ended(m, t.ends.all)]] as const) : []),
    ['Left in this trade now', cash(t.left)],
    ...(t.free === null ? [] : ([['Free to use', cash(t.free)]] as const)),
  ];
}
/** Its button, and its receipt. */
export const topUpTitle = (d: Extract<Draft, { do: 'top up' }>, b: string): string =>
  d.set === 'off' ? `Stop topping ${b} up` : `Let ${b} top itself up`;
export const topUpDone = (d: Draft): { title: string; words: string; now: readonly (readonly [string, string])[] } | null =>
  d.do !== 'top up'
    ? null
    : d.set === 'off'
      ? { title: 'Top-ups are off', words: 'Nothing goes into this trade by itself any more. What was added stays in it.', now: [] }
      : {
          title: 'It tops itself up',
          words: `Each time no more than ${cash(d.set.at)} is left, ${cash(d.set.each)} goes in. Its limit is ${cash(d.set.most)} in all. Our service watches it, also when this page is closed.`,
          now: [],
        };

export interface TopUpForm {
  m: Market | null;
  set: TopUp | null | undefined;
  at: string;
  each: string;
  most: string;
  put: { at(t: string): void; each(t: string): void; most(t: string): void };
  draft: Draft | null;
  v: Preview;
  trouble: Problem | undefined;
  ready: boolean;
  /** Nothing differs from what is switched on. */ stands: boolean;
  picks: readonly (readonly [string, string])[];
  rows: readonly (readonly [string, string])[];
}
/** Default amount added per top-up: a quarter of posted margin, or of what is left in the trade when posted margin is not positive. */
export function defaultTopUpEach(margin: Dec, left: Dec): string {
  const basis = cmp(margin, '0') > 0 ? margin : left;
  if (cmp(basis, '0') <= 0) return '';
  const part = toStep(div(basis, TIMES, 'ceil'), cmp(basis, '40') > 0 ? '1' : '0.01', 'ceil');
  return isZero(part) ? '' : part;
}

/** `said`: what a sentence named already. */
export function useTopUpForm(market: MarketId, said: { at?: Dec; each?: Dec; most?: Dec } = {}): TopUpForm {
  const plug = usePlug(),
    m = useMarket(market),
    set = useTopUp(market),
    p = useKnown(plug.positions)?.find((x) => x.market === market) ?? null,
    [at, putAt] = useState<string | null>(said.at ?? null),
    [each, putEach] = useState<string | null>(said.each ?? null),
    [most, putMost] = useState<string | null>(said.most ?? null);
  // Only what the account said first, or an amount would move under the hand that types it.
  const first = useRef<{ at: string; each: string; most: string } | null>(null);
  const look = plug.preview({ do: 'top up', market, set: 'off' }).topUp;
  /** What is left in it once the price has gone this much of the way to where the exchange closes it. */
  const left = (share: number): string => {
    const end = look?.ends.now;
    if (!look || !p || !end || end === 'none') return '';
    const move = mul(mul(sub(end, p.mark), String(share), 'half-up'), p.size, 'half-up'),
      rest = p.side === 'long' ? add(look.left, move) : sub(look.left, move);
    return cmp(rest, '0') > 0 ? toStep(rest, cmp(rest, '100') > 0 ? '1' : '0.01', 'ceil') : '';
  };
  if (!first.current && set !== undefined && look && p) {
    const part = defaultTopUpEach(p.margin, look.left);
    first.current = set
      ? { at: set.at, each: set.each, most: set.most }
      : { at: left(USUAL), each: part, most: part ? mul(part, TIMES, 'half-up') : '' };
  }
  const text = { at: at ?? first.current?.at ?? '', each: each ?? first.current?.each ?? '', most: most ?? first.current?.most ?? '' },
    n = { at: good(text.at), each: good(text.each), most: good(text.most) },
    asked: Draft = { do: 'top up', market, set: { at: n.at ?? '0', each: n.each ?? '0', most: n.most ?? '0' } },
    v = plug.preview(asked),
    typed = at !== null || each !== null || most !== null,
    trouble = [...v.problems]
      .sort((a, b) => Number(b.weight === 'stops') - Number(a.weight === 'stops'))
      // Nothing typed yet is no mistake.
      .find((x) => !x.reading && (typed || !!first.current || x.field === 'market' || x.field === 'account')),
    same = (a: Dec | null | undefined, b: Dec): boolean => !!a && cmp(a, b) === 0,
    stands = !!set && same(n.at, set.at) && same(n.each, set.each) && same(n.most, set.most);
  return {
    m,
    set,
    ...text,
    put: { at: putAt, each: putEach, most: putMost },
    draft: n.at && n.each && n.most ? asked : null,
    v,
    trouble,
    stands,
    ready: !!n.at && !!n.each && !!n.most && !!v.topUp && trouble?.weight !== 'stops' && !stands,
    picks: WAY.map((x) => [`${Math.round(x * 100)}%`, left(x)] as const).filter(([, x]) => x),
    rows: v.topUp ? topUpEnds(m, v.topUp) : [],
  };
}
