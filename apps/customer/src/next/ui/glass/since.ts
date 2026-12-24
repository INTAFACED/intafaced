/**
 * What became of everything since a moment, coins first: one sum, and what it is made of. The parts always add up to it. The card on Home, the page
 * behind it and the answer to "why am I down today" all ask here, so they never say two things.
 */
import { add, mul, toPixel } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug, Range } from '../../plug.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';

const DAY = 86_400_000,
  SPANS = [
    ['1D', DAY],
    ['1W', 7 * DAY],
    ['1M', 30 * DAY],
    ['3M', 91 * DAY],
    ['1Y', 365 * DAY],
  ] as const satisfies readonly (readonly [Range, number])[];
export interface Became {
  made: number;
  /** Coins, the largest change first. `change` is the price alone: "0.031" is +3.1 %. */ each: readonly {
    asset: string;
    name: string;
    made: number;
    change: number;
  }[];
  /** The others they own, the largest first: what each did isn't known yet. */ unread: readonly { asset: string; name: string }[];
  coins: number;
  trades: number;
  costs: number;
  /** Money that came in or went out since then. It is no gain and no loss. */ put: number;
}
type Split = { deposits: Dec; withdrawals: Dec; trading: Dec; coins: Dec; funding: Dec; fees: Dec };
export const spanFrom = (from: number): Range => (SPANS.find(([, ms]) => Date.now() - from <= ms) ?? SPANS.at(-1)!)[0];

/** `from`: a moment, or null for the whole span. `went`: how far a coin's price came since that moment, where it is known. */
export function became(plug: Plug, span: Range, from: number | null, went?: (asset: string) => number | null): Became | null {
  const all = known(plug.change(span, 'everything').read()) as Split | null,
    then = from === null ? null : ((plug.changeUntil?.(span, from, 'everything') as Split | null | undefined) ?? null);
  if (!all || (from !== null && plug.changeUntil && !then)) return null; // without that moment the sum of the whole span would stand there as if it were theirs
  const of = (k: keyof Split): number => Number(all[k]) - Number(then?.[k] ?? 0),
    start = from ?? Date.now() - SPANS.find(([k]) => k === span)![1],
    by = new Map<string, { name: string; value: number; day: number | null; since: boolean }>(),
    rows = known(plug.daily?.board?.read())?.rows;
  /** What a coin did since it was bought has its fee inside, so the same fee doesn't count a second time below. */
  let inside = 0;
  for (const h of known(plug.holdings.read()) ?? [])
    if (h.asset !== 'USDC' && h.value) {
      const x = by.get(h.asset) ?? { name: h.name ?? h.asset, value: 0, day: 0, since: true },
        b = h.bought && h.bought.at > start ? h.bought : null,
        day = b ? b.gain : h.day;
      x.value += Number(h.value);
      x.day = x.day === null || day === null ? null : x.day + Number(day);
      x.since &&= !!b;
      if (b) inside += toPixel(add(b.cost, mul(`-${b.price}`, h.amount, 'half-up')));
      by.set(h.asset, x);
    }
  const each = [...by]
    .flatMap(([asset, x]) => {
      const id = known(plug.daily?.asset(asset).read())?.id ?? asset,
        far = from !== null ? (went?.(asset) ?? null) : span === '1W' ? rows?.[id]?.week : span === '1M' ? rows?.[id]?.month : null;
      if ((from === null && span === '1D') || x.since)
        return x.day === null ? [] : [{ asset, name: x.name, made: x.day, change: x.day / (x.value - x.day || 1) }];
      if (far === null || far === undefined) return [];
      const c = Number(far);
      return [{ asset, name: x.name, made: x.value - x.value / (1 + c), change: c }];
    })
    .sort((a, b) => Math.abs(b.made) - Math.abs(a.made));
  const coins = of('coins') - inside,
    trades = of('trading'),
    paid = of('funding') + of('fees') + inside,
    // sums of floats: what is left of nothing is nothing
    costs = Math.abs(paid) < 0.005 ? 0 : paid;
  return {
    made: coins + trades + paid,
    each,
    unread: [...by]
      .filter(([a]) => !each.some((x) => x.asset === a))
      .sort((a, b) => b[1].value - a[1].value)
      .map(([asset, x]) => ({ asset, name: x.name })),
    coins,
    trades,
    costs,
    put: of('deposits') + of('withdrawals'),
  };
}
/** The first few of them, and the others as one line, so that the lines add up. A coin that isn't read yet keeps its line, so nothing below it jumps when it is. */
export function told(
  b: Became,
  most: number,
  own: number,
): {
  each: Became['each'];
  unread: Became['unread'];
  more: number;
  rest: number;
  /** What the last line holds. As long as a coin above it isn't read, its part is in there too, and the line says so. */ name: string;
} {
  const n = own - 1 <= most ? own : most,
    each = b.each.slice(0, n),
    unread = b.unread.slice(0, n - each.length);
  return {
    each,
    unread,
    more: own - each.length - unread.length,
    name: b.unread.length
      ? each.length
        ? `The other ${own - each.length} together`
        : own === 1
          ? 'Your coin'
          : `All ${own} coins together`
      : `${own - each.length} more coin${own - each.length > 1 ? 's' : ''}`,
    rest: b.coins - each.reduce((n, x) => n + x.made, 0),
  };
}

/** When the person came back to this page: what happened after it, they saw. */
let came = Date.now();
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) came = Date.now();
  });
/** Since they left; for who was never away, the last day. */
export function useSince(): {
  from: number;
  away: boolean;
  came: number;
  is: Became | null;
  /** It can't be known now, and this is the reason, in words. */ why: string | null;
  own: number;
} {
  const plug = usePlug(),
    away = useKnown(plug.daily?.away),
    from = away?.since ?? Date.now() - DAY,
    span = away ? spanFrom(from) : '1D';
  const change = useLive(plug.change(span, 'everything')),
    holdings = useKnown(plug.holdings);
  const went = new Map((away?.moved ?? []).map((m) => [m.asset.symbol, Number(m.change)]));
  const is = became(plug, span, away ? from : null, (a) => went.get(a) ?? null);
  return {
    from,
    away: !!away,
    came,
    own: new Set((holdings ?? []).filter((h) => h.asset !== 'USDC' && Number(h.value)).map((h) => h.asset)).size,
    is,
    why: change.is === 'unknown' ? change.why : !is && change.is === 'known' ? 'Some prices of that time are missing.' : null,
  };
}
