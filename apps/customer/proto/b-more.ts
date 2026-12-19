import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Direction B's demo account holds five positions, so the desk shows what five rows look like.
 * It edits the demo world's answers on their way out; nothing here reaches a venue.
 */
const MORE = [
  {
    symbol: 'SOL-PERP',
    side: 'long',
    size: '40',
    entryPrice: '92.1',
    markPrice: '96.42',
    unrealisedPnl: '172.8',
    margin: '736.8',
    lev: 5,
    liq: '75.52',
  },
  {
    symbol: 'HYPE-PERP',
    side: 'long',
    size: '120',
    entryPrice: '29.35',
    markPrice: '28.04',
    unrealisedPnl: '-157.2',
    margin: '1174',
    lev: 3,
    liq: '20.25',
  },
  {
    symbol: 'AVAX-PERP',
    side: 'short',
    size: '150',
    entryPrice: '23.4',
    markPrice: '22.61',
    unrealisedPnl: '118.5',
    margin: '702',
    lev: 5,
    liq: '27.61',
  },
].map((p) => ({
  symbol: p.symbol,
  side: p.side,
  size: p.size,
  entryPrice: p.entryPrice,
  markPrice: p.markPrice,
  unrealisedPnl: p.unrealisedPnl,
  marginMode: 'cross',
  margin: p.margin,
  leverageBps: p.lev * 10_000,
  liquidationPrice: { known: true, value: p.liq },
  maintenanceMargin: { known: true, value: (Number(p.margin) / 4).toFixed(2) },
}));
const ADDED_MARGIN = MORE.reduce((s, p) => s + Number(p.margin), 0);

function edit(path: string, body: { value?: unknown }) {
  if (path === '/api/v1/venue/positions' && Array.isArray(body.value)) body.value = [...body.value, ...MORE];
  if (path === '/api/v1/venue/balances' && Array.isArray(body.value))
    body.value = body.value.map((row: { asset?: string; free?: string; total?: string; locked?: string }) =>
      row.asset === 'USDC-PERP'
        ? { ...row, free: (Number(row.free) - ADDED_MARGIN).toFixed(2), locked: (Number(row.locked ?? 0) + ADDED_MARGIN).toFixed(2) }
        : row,
    );
  return body;
}

export function morePositions() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method !== 'GET' || (path !== '/api/v1/venue/positions' && path !== '/api/v1/venue/balances')) return next();
    const end = res.end.bind(res);
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      try {
        if (typeof chunk === 'string' && res.statusCode === 200) chunk = JSON.stringify(edit(path, JSON.parse(chunk)));
      } catch {}
      return (end as (...a: unknown[]) => ServerResponse)(chunk, ...rest);
    }) as typeof res.end;
    next();
  };
}
