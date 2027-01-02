/**
 * Turning a position around: the whole of it closes first, with an order that can only close, and only when nothing is open any more
 * does the other side open, its stop signed with it. So a stop that fires in between never leaves a new trade nobody asked for.
 */
import type { ExitLeg, VenuePosition } from '../../../features/trade/plain';
import type { Draft, Preview } from '../../plug';
import { reviewStop, targetOf } from '../../base/exits';
import { stopNoun } from '../../base/stop-words';
import { add, dec, str, sub, times, ZERO } from './amounts';
import type { Money } from './aside';
import type { Depth } from './cost';
import { positionIn, withMoreFree, type Facts } from './facts';
import { waitsToEnter } from './guards';
import { CHANGED, first, MOVED, no, pastHalf, planClose, planOpen, settingMoved, unchanged, type Planned } from './plan';
import { blank, judgeClose, standing, type CloseOrder } from './rules';
import { nearStep, toStep } from './so-far';
import { paidIn } from './names';
import { cents, coinOf, shown } from './words';

type Amount = bigint;
const MAY_FAIL = 'The new position may fail to open after the close.';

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
  // An isolated margin may or may not hold the open result already, so the smaller of the two counts.
  const back = add(margin, isolated && got < more ? got : more);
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

export function planFlip(f: Facts, depth: Depth | null = null): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const position = positionIn(f);
  const all = { do: 'close', market: market.symbol, share: '1', kind: 'market' } as const;
  const closing = judgeClose(all, f);
  const out = planClose(all, f);
  if (!position || !closing.order || !out.ok) return { ok: false, refusal: out.ok ? first(closing.problems)! : out.refusal };
  const old = position.side;
  const now = old === 'long' ? 'short' : 'long';
  const had = { stop: furthest(position, f, 'stop_loss'), target: furthest(position, f, 'take_profit') };
  const stop = had.stop && mirrored(had.stop, f);
  const target = had.target && mirrored(had.target, f);
  if (had.stop && !stop)
    return no(
      'next.stop_not_together',
      `Your stop is so far away that the new ${now} can't have one at the same distance. Close it first, then open a ${now} with its own stop.`,
    );
  const opens: Extract<Draft, { do: 'open' }> = {
    do: 'open',
    market: market.symbol,
    side: now,
    size: { in: 'base', amount: position.size },
    kind: 'market',
    stop: stop ?? 'none',
    target: target ?? 'none',
  };
  const opening = planOpen(opens, onceClosed(f, closing.order), depth);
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
  const worst = further(closing.order.side, out.plan.preview.worst, gets.worst);
  const preview: Preview = {
    ...gets,
    effect: 'turns',
    // Both orders: what closes and what opens.
    size: plus(position.size, gets.size),
    value: plus(out.plan.preview.value, gets.value),
    fee: plus(out.plan.preview.fee, gets.fee),
    feeParts: undefined,
    inAndOut: undefined,
    worst,
    worstEntry: last.intent.price,
    // How far that is belongs to the one of the two it is the worst price of.
    slip: worst === out.plan.preview.worst ? out.plan.preview.slip : gets.slip,
    exits: { stop, target },
    liquidation: { before: blank(f).liquidation.before, after: gets.liquidation.after },
    before: blank(f).before,
    // An order that waits here goes against the one trade and with the other, so what it keeps changes, and only the exchange knows how much.
    ...(f.orders.some((o) => o.symbol === market.symbol && !o.reduceOnly && !waitsToEnter(o))
      ? { after: { ...gets.after, free: null, marginUsed: null } }
      : {}),
    problems: [
      ...gets.problems,
      ...(stop ? [] : [{ field: 'stop', words: `The new ${now} has no ${stopNoun(now)}.`, weight: 'warns' } as const]),
    ],
  };
  const { order } = closing;
  const noTarget = had.target && !target ? ['No take profit: there is no price that far away.'] : [];
  const words = [
    `Turn your ${coin} ${old} of ${shown(position.size)} into a ${now} of the same size.`,
    out.plan.words,
    `Then: ${opening.plan.words}`,
    ...noTarget,
    MAY_FAIL,
  ].join(' ');
  const closed = out.plan.preview.orderSummary;
  const opened = gets.riskSummary?.market ?? gets.riskSummary?.withTarget;
  // The same figures as the review of any order that opens.
  const loss = reviewStop(opens, gets);
  const aim = targetOf(gets);
  // Averaged over the book, so it lies between two prices: shown on the market's step.
  const estimated = (price: string) => shown(str(nearStep(dec(price)!, market)));
  const paid = (amount: string) => `${cents(amount)} ${paidIn(market)}`;
  const summary: Preview['orderSummary'] =
    closed &&
    opened &&
    stop &&
    loss.makes !== null &&
    (!target || aim.makes !== null) &&
    // A reversal shows the opening order's warnings. Keep the closing spread warning in the full words.
    !out.plan.preview.problems.length &&
    out.plan.words === closed.terms &&
    opening.plan.words === opened.terms &&
    out.plan.preview.earns
      ? {
          terms: words,
          title: `Reverse ${shown(position.size)} ${coin} · ${old} → ${now}`,
          rows: [
            ['Close first', `${shown(position.size)} ${coin} ${old} · Market`],
            ['Est. exit', estimated(out.plan.preview.price!)],
            ['Worst exit', shown(order.price)],
            [out.plan.preview.earns.whole ? 'Est. net PnL' : 'Est. PnL after close fee', paid(out.plan.preview.earns.amount)],
            ['Then open', `${shown(position.size)} ${coin} ${now} · Market`],
            ['Est. entry', estimated(gets.price!)],
            ['Worst entry', shown(last.intent.price)],
            [`Stop loss ${shown(stop)} · Est. loss`, paid(loss.makes)],
            ...(loss.other?.makes ? [['Loss at worst entry', paid(loss.other.makes)] as const] : []),
            ...(loss.reach?.makes ? [[`If SL fills at ${shown(loss.reach.price)}`, paid(loss.reach.makes)] as const] : []),
            ...(target ? [[`Take profit ${shown(target)} · Est. PnL`, paid(aim.makes!)] as const] : []),
            ...(target && aim.limit ? [['PnL at worst entry', paid(aim.limit.makes)] as const] : []),
            ['Leverage', opened.leverage],
          ],
          notes: [...closed.notes, MAY_FAIL, ...noTarget, gets.riskSummary!.brief],
        }
      : undefined;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      words,
      steps: [...out.plan.steps, { ...last, onceFlat: true, without: `The new ${now} wasn't opened.` }],
      spends: true,
      closes: false,
      preview: summary ? { ...preview, orderSummary: summary } : preview,
      again: (then) => {
        if (!unchanged(f, then)) return CHANGED;
        const set = settingMoved(f, then);
        if (set) return set;
        const bounds = [order.price, last.intent.price];
        if (!f.best || !then.best || bounds.some((worst) => pastHalf(order.side, worst, f.best!, then.best!))) return MOVED;
        const later = planFlip(then);
        return later.ok ? null : later.refusal;
      },
    },
  };
}
