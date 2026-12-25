/** The last thing a person changed, wherever they did it: in a form, on a chart or by a sentence. So that "undo" always speaks about that one. */
import type { Draft, MarketId, Outcome, Plug } from '../../plug.ts';
import { isZero } from '../dec.ts';
import { heldIn } from '../held.ts';
import { marketsOf, val, type Undo } from './rows.ts';

export interface Did {
  /** "Close half of BTC", as its button said it. */ words: string;
  undo: Undo | null;
  /** Why it can't be taken back, or not any more, when it is something else than an order that was filled. */ why?: string;
}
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
      target = p?.target?.trigger ?? 'none';
    // A stop that couldn't be read was perhaps there: then nobody offers to take it away again.
    if (!p || (d.stop !== 'keep' && p.read === 'unknown')) return null;
    return {
      words: `the change to your ${base} ${d.stop !== 'keep' ? 'stop' : 'target'}`,
      do: {
        to: 'review',
        draft: { do: 'protect', market: d.market, stop: d.stop === 'keep' ? 'keep' : stop, target: d.target === 'keep' ? 'keep' : target },
      },
      still: () => {
        const n = held();
        return !!n && n.side === p.side && ((n.stop?.trigger ?? 'none') !== stop || (n.target?.trigger ?? 'none') !== target);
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
  if (d.do === 'top up') {
    const now = () => {
        const k = plug.topUp?.(d.market).read();
        return k && 'value' in k ? k.value : undefined;
      },
      was = now();
    // Undefined: it couldn't be read, so what it was before isn't known.
    if (was === undefined || (d.set === 'off' && !was)) return null;
    return {
      words: `the top-up of your ${base}`,
      do: {
        to: 'review',
        draft: { do: 'top up', market: d.market, set: was ? { at: was.at, each: was.each, most: was.most } : 'off' },
      },
      still: () => {
        const n = now();
        return n !== undefined && !!at(d.market) && (n?.at !== was?.at || n?.each !== was?.each || n?.most !== was?.most);
      },
    };
  }
  if (d.do === 'cancel' && d.orders !== 'all' && d.orders.length === 1) {
    const o = val(plug.orders.read())?.find((x) => x.id === d.orders[0]);
    if (!o?.price || o.kind !== 'limit' || o.role || o.trigger || o.waitsFor || typeof o.filled !== 'string' || !isZero(o.filled))
      return null;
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
          target: o.target ?? 'none',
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
      was = o?.price ?? o?.trigger;
    return o && was
      ? {
          words: 'the change to your order',
          do: { to: 'review', draft: { do: 'change order', orderId: o.id, price: was, size: o.size } },
          still: () => {
            const n = find1();
            return !!n && ((n.price ?? n.trigger) !== was || n.size !== o.size);
          },
        }
      : null;
  }
  return null;
}
/** What an order left behind can take it back: one that waits for its price is cancelled, as long as nothing of it was filled. Everything else as `undoOf` said before it went out. */
export function undoAfter(plug: Plug, d: Draft, out: Outcome, before: Undo | null): Pick<Did, 'undo' | 'why'> {
  const waits =
      (d.do === 'open' || (d.do === 'close' && d.kind === 'limit')) && out.result === 'accepted' && isZero(out.filled) ? out.orders : [],
    still = (): boolean => !!val(plug.orders.read())?.some((o) => waits.includes(o.id) && typeof o.filled === 'string' && isZero(o.filled));
  if (waits.length)
    return {
      undo: {
        words: 'the order that waits',
        do: { to: 'review', draft: { do: 'cancel', orders: waits, market: (d as { market: MarketId }).market } },
        still,
      },
      why: 'The order was filled or cancelled, or it can’t be read right now.',
    };
  if (out.result === 'accepted' && out.parts?.some((x) => x.state !== 'done'))
    return { undo: null, why: 'Not every part of it is known to be done. Your positions and orders show what stands.' };
  return {
    undo: before,
    ...(d.do === 'cancel'
      ? { why: 'What was cancelled is gone. You can place it again.' }
      : before
        ? { why: 'It has changed since, or it can’t be read right now.' }
        : {}),
  };
}
