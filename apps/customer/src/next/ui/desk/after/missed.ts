/** What happened while nobody looked, the worst first. It only sorts and names what the plug lists; it adds up nothing. */
import type { Dec, Event, Fill, MarketId, Order, OrderRecord, Past, Position, Time, Trade } from '../../../plug';
import type { Away } from '../../../plug/markets';
import { base, cash, pct, price } from '../core';
import { cmp } from '../../../base/dec';

export interface Missed {
  id: string;
  weight: number;
  words: string;
  /** Coloured by its sign. */
  figure?: { text: string; sign: Dec };
  market?: MarketId;
  /** Press: the chart plays it back. */
  trade?: Trade;
  tab?: 'funding' | 'history';
}
export interface Seen {
  from: Time;
  to: Time;
  trades: readonly Trade[];
  past: readonly Past[];
  events: readonly Event[];
  fills: readonly Fill[];
  /** What filled of each order, and when. Not every exchange says when an order ended, and it may have been placed long before they left. */
  records: readonly OrderRecord[];
  orders: readonly Order[];
  positions: readonly Position[];
  away: Away | null;
  funding: Dec | null;
  /** What nobody could read, or not since they left: then this list isn't all of it. */
  unread?: readonly string[];
  /** The market the line spoke of a moment ago: it stays with it. */
  spoke?: string;
}
const ended: Record<Trade['ended'], [number, string]> = {
  liquidation: [100, 'liquidated'],
  stop: [80, 'stopped'],
  target: [60, 'hit take profit'],
  'by hand': [55, 'closed'],
  unknown: [55, 'closed'],
};
export function missed(s: Seen): Missed[] {
  const within = (at: Time) => at >= s.from && at <= s.to,
    out: Missed[] = [];
  if (s.unread?.length)
    out.push({
      id: 'unread',
      weight: 90,
      words: `Your ${s.unread.join(s.unread.length > 2 ? ', ' : ' and ')} can’t be read right now, so this isn’t all`,
      tab: 'history',
    });
  for (const t of s.trades)
    if (within(t.closedAt)) {
      const [weight, words] = ended[t.ended];
      out.push({
        id: t.id,
        weight,
        words: base(t.market) + ' ' + t.side + ' ' + words,
        figure: { text: cash(t.result, true), sign: t.result },
        market: t.market,
        trade: t,
      });
    }
  const went = new Map(s.records.map((r) => [r.id, r]));
  for (const { order: o, ended, at: placed, endedAt } of s.past) {
    const filled = ended === 'filled' ? went.get(o.id) : undefined,
      at = filled?.at ?? endedAt ?? placed;
    if (within(at) && o.role !== 'stop' && o.role !== 'target') {
      if (ended === 'filled' && (o.kind === 'limit' || o.trigger)) {
        const fill = s.fills.find((f) => f.market === o.market && f.side === o.side && Math.abs(f.at - at) < 2_000);
        out.push({
          id: o.id,
          weight: 50,
          words:
            'Your ' +
            base(o.market) +
            (o.kind === 'limit' ? ' limit' : ' order') +
            ' filled at ' +
            price(filled?.price ?? fill?.price ?? o.price),
          market: o.market,
        });
      } else if (ended === 'refused' || ended === 'failed' || ended === 'expired')
        out.push({
          id: o.id,
          weight: ended === 'expired' ? 35 : 70,
          words: base(o.market) + ' order ' + ended,
          market: o.market,
          tab: 'history',
        });
    }
  }
  for (const e of s.events) if (e.forLoan && within(e.at)) out.push({ id: e.id, weight: 95, words: e.words });
  const lost = s.events.filter((e) => e.state === 'failed' && within(e.at) && !out.some((x) => x.market === e.market && x.weight === 70)),
    one = lost[0];
  if (one)
    out.push(
      lost.length === 1
        ? { id: one.id, weight: 78, words: one.words, ...(one.market ? { market: one.market } : {}) }
        : { id: 'lost', weight: 78, words: one.words.replace(/^\S+ wasn’t/, lost.length + ' markets weren’t'), tab: 'history' },
    );
  for (const o of s.orders)
    if (
      typeof o.filled === 'string' &&
      cmp(o.filled, '0') > 0 &&
      s.fills.some((f) => within(f.at) && f.market === o.market && f.side === o.side && f.price === o.price)
    )
      out.push({ id: o.id, weight: 48, words: 'Your ' + base(o.market) + ' limit filled in part at ' + price(o.price), market: o.market });
  for (const p of s.positions)
    if (p.room != null && cmp(p.room, '0.03') < 0)
      out.push({
        id: 'room:' + p.market,
        weight: 75,
        words: base(p.market) + ' is ' + pct(p.room, 1, false) + ' from liquidation',
        market: p.market,
      });
  for (const m of s.away?.told ?? [])
    if (m.about === 'alert' && within(m.at) && m.market) out.push({ id: m.id, weight: 40, words: m.title, market: m.market });
  // One line about the market: the largest move among what is held, else Bitcoin's.
  const held = new Set(s.positions.map((p) => base(p.market)));
  const move =
    s.away?.moved.find((m) => m.asset.symbol === s.spoke) ??
    s.away?.moved.find((m) => held.has(m.asset.symbol)) ??
    s.away?.moved.find((m) => m.asset.id === 'BTC') ??
    s.away?.moved[0];
  if (
    move &&
    (cmp(move.change, '0.0025') > 0 || cmp(move.change, '-0.0025') < 0 || (!out.some((x) => x.id !== 'unread') && s.to - s.from > 600_000))
  )
    out.push({
      id: 'move',
      weight: 45,
      words: move.asset.symbol,
      figure: { text: pct(move.change, 1), sign: '0' },
      market: move.asset.main,
    });
  if (s.funding && cmp(s.funding, '0') !== 0)
    out.push({ id: 'funding', weight: 20, words: 'Funding', figure: { text: cash(s.funding, true), sign: s.funding }, tab: 'funding' });
  return out.sort((a, b) => b.weight - a.weight);
}
