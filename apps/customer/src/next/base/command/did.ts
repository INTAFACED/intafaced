/** The last thing a person changed, wherever they did it: in a form, on a chart or by a sentence. So that "undo" always speaks about that one. */
import type { Draft, Guard, MarketId, Order, Outcome, Plug } from '../../plug.ts';
import { isZero } from '../dec.ts';
import { heldIn } from '../held.ts';
import { standingAims, waitingAims } from '../targets.ts';
import { sameTrail } from '../trail-same.ts';
import { marketsOf, val, type Undo } from './rows.ts';

export interface Did {
  /** "Close half of BTC", as its button said it. */ words: string;
  undo: Undo | null;
  /** Why it can't be taken back, or not any more, when it is something else than an order that was filled. */ why?: string;
}
const unfilled = (filled: Order['filled']): boolean => typeof filled === 'string' && isZero(filled);
const last = new WeakMap<Plug, Did>();
export const did = (plug: Plug, d: Did): void => void last.set(plug, d);
export const lastDid = (plug: Plug): Did | null => last.get(plug) ?? null;
export const forgetDid = (plug: Plug): void => void last.delete(plug);

/** A change of a stop, an order or the leverage can go back to what it was, through the same review. Asked before the change is sent. */
export function undoOf(plug: Plug, d: Draft): Undo | null {
  const by = marketsOf(plug).by,
    base = 'market' in d && d.market ? (by.get(d.market)?.base ?? d.market) : '',
    at = (id: MarketId) => val(plug.positions.read())?.find((p) => p.market === id);
  if (d.do === 'protect') {
    const held = () => heldIn(d.market, { positions: val(plug.positions.read()), owned: plug.owned ? val(plug.owned.read()) : null }),
      p = held(),
      stop = p?.stop?.trigger ?? 'none',
      target = p?.target?.trigger ?? 'none',
      trail = d.stop === 'keep' ? undefined : p?.stop?.trail,
      aims = p && d.target !== 'keep' ? standingAims(p.size, p.guards) : undefined,
      at = (p: { guards?: readonly Guard[] } | null | undefined) =>
        (p?.guards ?? []).flatMap((one) => (one.kind === 'target' ? [one.trigger] : [])).join();
    // A stop that couldn't be read was perhaps there: then nobody offers to take it away again.
    if (!p || (d.stop !== 'keep' && p.read === 'unknown')) return null;
    return {
      words: `the change to your ${base} ${d.stop !== 'keep' ? 'stop loss' : 'take profit'}`,
      do: {
        to: 'review',
        draft: {
          do: 'protect',
          market: d.market,
          stop: d.stop === 'keep' ? 'keep' : stop,
          target: d.target === 'keep' ? 'keep' : target,
          ...(aims && { targets: aims }),
          ...(trail && { trail }),
        },
      },
      still: () => {
        const n = held();
        // One that follows the price moves by itself, and that is no change of theirs.
        const moved = trail ? !sameTrail(n?.stop?.trail, trail) : (n?.stop?.trigger ?? 'none') !== stop;
        return !!n && n.side === p.side && (moved || (n.target?.trigger ?? 'none') !== target || (!!aims && at(n) !== at(p)));
      },
    };
  }
  if (d.do === 'leverage') {
    const p = at(d.market);
    return p
      ? {
          words: `the leverage on ${base}`,
          do: { to: 'review', draft: { do: 'leverage', market: d.market, leverage: p.leverage, marginMode: p.marginMode } },
          still: () => {
            const n = at(d.market);
            return !!n && (n.leverage !== p.leverage || n.marginMode !== p.marginMode);
          },
        }
      : null;
  }
  if (d.do === 'margin') {
    const p = at(d.market);
    return p
      ? {
          words: d.change === 'add' ? `the margin you put into ${base}` : `the margin you took out of ${base}`,
          do: { to: 'review', draft: { do: 'margin', market: d.market, change: d.change === 'add' ? 'take' : 'add', amount: d.amount } },
          still: () => {
            const n = at(d.market);
            return !!n && n.side === p.side && n.size === p.size && n.marginMode === 'isolated';
          },
        }
      : null;
  }
  if (d.do === 'cancel' && d.orders !== 'all' && d.orders.length === 1) {
    const o = val(plug.orders.read())?.find((x) => x.id === d.orders[0]);
    if (!o?.price || o.kind !== 'limit' || o.role || o.trigger || o.waitsFor || !unfilled(o.filled)) return null;
    const trail = val(plug.orders.read())?.find((x) => x.waitsFor === o.id && x.trail)?.trail;
    const aims = waitingAims(o, val(plug.orders.read()) ?? []);
    return {
      words: 'cancelling the order: it is placed again',
      do: {
        to: 'review',
        draft: {
          do: 'open',
          market: o.market,
          side: o.side === 'buy' ? 'long' : 'short',
          size: { in: 'base', amount: o.size },
          kind: 'limit',
          price: o.price,
          stop: o.stop ?? 'none',
          ...(o.stop && trail ? { trail } : {}),
          target: o.target ?? 'none',
          ...(aims && { targets: aims }),
          ...(o.closesOnly ? { closesOnly: true } : {}),
        },
      },
      still: () =>
        val(plug.orders.read())?.some((x) => x.market === o.market && x.side === o.side && x.price === o.price && x.size === o.size) ===
        false,
    };
  }
  if (d.do === 'change order') {
    const find1 = () => val(plug.orders.read())?.find((o) => o.id === d.orderId),
      o = find1(),
      was = o?.trigger ?? o?.price;
    return o && was
      ? {
          words: 'the change to your order',
          do: { to: 'review', draft: { do: 'change order', orderId: o.id, price: was, size: o.size } },
          still: () => {
            const n = find1();
            return !!n && ((n.trigger ?? n.price) !== was || n.size !== o.size);
          },
        }
      : null;
  }
  return null;
}
/** Of the most of a margin less may have come out than was reviewed, and only that goes back in. */
const tookLess = (d: Draft, out: Outcome, before: Undo | null): Undo | null =>
  before && d.do === 'margin' && out.result === 'accepted' && out.took
    ? { ...before, do: { to: 'review', draft: { do: 'margin', market: d.market, change: 'add', amount: out.took } } }
    : before;
/**
 * What an order left behind can take it back: one that waits for its price is cancelled, as long as nothing of it was filled. Everything else as `undoOf` said
 * before it went out. Of several orders some may fill and the others wait: then the ones that wait can still go.
 */
export function undoAfter(plug: Plug, d: Draft, out: Outcome, before: Undo | null): Pick<Did, 'undo' | 'why'> {
  const rests = d.do === 'open' || (d.do === 'close' && d.kind === 'limit'),
    left = out.result === 'accepted' && (d.do === 'ladder' || (rests && isZero(out.filled))) ? out.orders : [],
    ids = new Set(left.map((id) => id.toLowerCase())),
    /** Asked each time. An answer names the stops and targets that came along too, and one of those guards a trade once its order has filled: it is never taken back. */
    waits = (): string[] =>
      (val(plug.orders.read()) ?? [])
        .filter((o) => ids.has(o.id.toLowerCase()) && o.role !== 'stop' && o.role !== 'target' && !o.waitsFor && unfilled(o.filled))
        .map((o) => o.id);
  if (left.length)
    return {
      undo: {
        words: d.do === 'ladder' ? 'the orders that wait' : 'the order that waits',
        do: {
          to: 'review',
          get draft(): Draft {
            return { do: 'cancel', orders: waits(), market: (d as { market: MarketId }).market };
          },
        },
        still: () => waits().length > 0,
      },
      why:
        d.do === 'ladder'
          ? 'None of these orders waits any more, or they can’t be read right now.'
          : 'The order was filled or cancelled, or it can’t be read right now.',
    };
  if (out.result === 'accepted' && out.parts?.some((x) => x.state !== 'done'))
    return { undo: null, why: 'Not every part of it is known to be done. Your positions and orders show what stands.' };
  return {
    undo: tookLess(d, out, before),
    ...(d.do === 'cancel'
      ? { why: 'What was cancelled is gone. You can place it again.' }
      : before
        ? { why: 'It has changed since, or it can’t be read right now.' }
        : {}),
  };
}
