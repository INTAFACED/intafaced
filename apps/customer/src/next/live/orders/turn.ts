/**
 * Turning a position around: the whole of it closes first, with an order that can only close, and only when nothing is open any more
 * does the other side open, its stop signed with it. So a stop that fires in between never leaves a new trade nobody asked for.
 */
import type { ExitLeg, VenuePosition } from '../../../features/trade/plain';
import type { Preview } from '../../plug';
import { stopNoun } from '../../base/stop-words';
import { add, dec, str, sub, times, ZERO } from './amounts';
import { bareMargin, type Money } from './aside';
import type { Depth } from './cost';
import { positionIn, withMoreFree, type Facts } from './facts';
import { CHANGED, first, MOVED, no, pastHalf, planClose, planOpen, settingMoved, unchanged, type Planned } from './plan';
import { blank, judgeClose, standing, type CloseOrder } from './rules';
import { toStep } from './so-far';
import { coinOf, shown } from './words';

type Amount = bigint;

/** The old side's stop or target. Of several it is the one that closes the last of it: only then is all of it out. */
const furthest = (position: VenuePosition, f: Facts, role: ExitLeg[0]): string | null =>
  standing(position, f.orders, role).parts.at(-1)?.at ?? null;

/** The same distance on the other side of the price, on the market's step and never further away. Null: there is no price there. */
function mirrored(price: string, f: Facts): string | null {
  const mark = f.market.mark.known ? dec(f.market.mark.value) : null;
  if (mark === null) return null;
  const at = toStep(sub(times(mark, dec('2')!), dec(price)!), f.market, dec(price)! > mark);
  return at > ZERO ? str(at) : null;
}

const moved = (value: string | null | undefined, by: Amount): string | null | undefined => {
  const was = dec(value);
  return was === null ? (value ?? null) : str(add(was, by));
};

/** The account once the position is closed at what it gets now: its margin is back, and what it made or lost is in. */
function onceClosed(f: Facts, { position, brings, result }: CloseOrder): Facts {
  const { symbol } = f.market;
  const { summary } = f;
  const margin = dec(position.margin) ?? ZERO;
  const isolated = position.marginMode === 'isolated';
  const got = dec(brings ?? result)!;
  // What it stands at now is in the account's worth already: closing only adds the spread and the fee.
  const more = sub(got, dec(position.unrealisedPnl) ?? ZERO);
  // Its own margin comes back with all it made, as after a close. Where nobody can tell whether that margin holds the open result already, the smaller of the two counts.
  const bare = isolated ? bareMargin(position, f) : null;
  const own = bare === null ? add(margin, isolated && got < more ? got : more) : add(bare, got);
  const back = isolated && own < ZERO ? ZERO : own;
  const kept = position.maintenanceMargin?.known ? (dec(position.maintenanceMargin.value) ?? ZERO) : ZERO;
  const cross = summary?.crossAvailable;
  return {
    ...f,
    positions: f.positions.filter((one) => one.symbol !== symbol),
    orders: f.orders.filter((one) => one.symbol !== symbol || !one.reduceOnly),
    summary:
      summary &&
      ({
        ...withMoreFree(f, back),
        equity: moved(summary.equity, more),
        usedMargin: moved(summary.usedMargin, -margin),
        ...(cross?.known ? { crossAvailable: { known: true, value: moved(cross.value, isolated ? back : add(more, kept)) } } : {}),
      } as Money),
    soFar: null,
  };
}

const plus = (a: string | null, b: string | null): string | null => (a === null || b === null ? null : str(add(dec(a)!, dec(b)!)));
/** Both orders go the same way, and the one that closes may run further. "Never worse than" is said of all of it, so it is the further of the two. */
const further = (side: 'buy' | 'sell', a: string | null, b: string | null): string | null =>
  a === null || b === null ? null : dec(a)! > dec(b)! === (side === 'buy') ? a : b;

export function planFlip(f: Facts, depth: Depth | null = null, bare = false): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const position = positionIn(f);
  const all = { do: 'close', market: market.symbol, share: '1', kind: 'market' } as const;
  const closing = judgeClose(all, f);
  const out = planClose(all, f);
  if (!position || !closing.order || !out.ok) return { ok: false, refusal: out.ok ? first(closing.problems)! : out.refusal };
  const old = position.side;
  const now = old === 'long' ? 'short' : 'long';
  const had = bare
    ? { stop: null, target: null }
    : { stop: furthest(position, f, 'stop_loss'), target: furthest(position, f, 'take_profit') };
  const stop = had.stop && mirrored(had.stop, f);
  const target = had.target && mirrored(had.target, f);
  if (had.stop && !stop)
    return no(
      'next.stop_not_together',
      `Your stop is so far away that the new ${now} can't have one at the same distance. Close it first, then open a ${now} with its own stop.`,
    );
  const opening = planOpen(
    {
      do: 'open',
      market: market.symbol,
      side: now,
      size: { in: 'base', amount: position.size },
      kind: 'market',
      stop: stop ?? 'none',
      target: target ?? 'none',
    },
    onceClosed(f, closing.order),
    depth,
  );
  // What has to be allowed first is asked for as it is, with its step: then the same turn goes on.
  if (!opening.ok && opening.refusal.allow) return opening;
  if (!opening.ok)
    return no(
      opening.refusal.refused,
      `The new ${now} can't be opened, so nothing would be closed either: ${opening.refusal.words} You can still close your ${old}.`,
    );
  const [last, ...before] = [...opening.plan.steps].reverse();
  if (last?.do !== 'order' || before.length > 0)
    return no('next.not_here', `This ${coin} ${old} can't be reversed here. Close it, then open a ${now}.`);
  const { preview: gets } = opening.plan;
  const preview: Preview = {
    ...gets,
    effect: 'turns',
    // Both orders: what closes and what opens.
    size: plus(position.size, gets.size),
    value: plus(out.plan.preview.value, gets.value),
    fee: plus(out.plan.preview.fee, gets.fee),
    feeParts: undefined,
    inAndOut: undefined,
    worst: further(closing.order.side, out.plan.preview.worst, gets.worst),
    exits: { stop, target },
    liquidation: { before: blank(f).liquidation.before, after: gets.liquidation.after },
    before: blank(f).before,
    // An order that waits here goes against the one trade and with the other, so what it keeps changes, and only the exchange knows how much.
    ...(f.orders.some((o) => o.symbol === market.symbol && !o.reduceOnly && !o.trigger)
      ? { after: { ...gets.after, free: null, marginUsed: null } }
      : {}),
    problems: [
      ...gets.problems,
      ...(stop ? [] : [{ field: 'stop', words: `The new ${now} has no ${stopNoun(now)}.`, weight: 'warns' } as const]),
    ],
  };
  const { order } = closing;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      words: [
        `Turn your ${coin} ${old} of ${shown(position.size)} into a ${now} of the same size.`,
        out.plan.words,
        `Then: ${opening.plan.words}`,
        ...(had.target && !target ? ['It has no target: there is no price that far away.'] : []),
      ].join(' '),
      steps: [...out.plan.steps, { ...last, onceFlat: true, without: `The new ${now} wasn't opened.` }],
      spends: true,
      closes: false,
      preview,
      again: (then) => {
        if (!unchanged(f, then)) return CHANGED;
        const set = settingMoved(f, then);
        if (set) return set;
        const bounds = [order.price, last.intent.price];
        if (!f.best || !then.best || bounds.some((worst) => pastHalf(order.side, worst, f.best!, then.best!))) return MOVED;
        const later = planFlip(then, null, bare);
        return later.ok ? null : later.refusal;
      },
    },
  };
}
