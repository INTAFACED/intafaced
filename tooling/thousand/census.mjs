// Count days only when the event can be demonstrated from the exchange trace.
import { U } from './book.mjs';
export const coverage = {};
export function coverageOf() {
  const days = new Set();
  const saw = (event) => days.add(event);
  return {
    cross(c, at, next, raw) {
      for (const o of raw.live) {
        if (o.symbol !== c + '-PERP' || o.trigger?.role !== 'stop_loss' || o.trigger.state !== 'waiting' || o.waitsForEntry) continue;
        const level = o.trigger.price;
        if (o.side === 'sell' ? at > level && next < level : at < level && next > level) saw('gap');
      }
    },
    during(v) {
      if (v.positions.length && v.balances.some((b) => b.asset !== 'USDC' && b.total > 0n)) saw('mixed');
      if (v.positions.length >= 40) saw('forty');
    },
    saw,
    async finish(w, a, raw) {
      if (raw.funding.length) saw('funded');
      if (raw.fills.some((f) => f.amount * f.price <= 20n * U * U)) saw('small');
      if (raw.fills.some((f) => f.amount * f.price >= 10000n * U * U)) saw('large');
      if (raw.fills.some((f) => f.origin === 'liquidation')) saw('liquidation');
      for (const { order: o } of (await w.venue.orderHistory(a)).value) {
        if (o.filled > 0n && o.filled < o.amount) {
          if (o.trigger?.role === 'stop_loss') saw('partialStop');
          if (o.type === 'limit') saw('partialLimit');
        }
      }
      for (const d of days) coverage[d] = (coverage[d] ?? 0) + 1;
    },
  };
}
