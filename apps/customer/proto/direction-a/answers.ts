import type { IncomingMessage, ServerResponse } from 'node:http';
import { demoChain } from '../../tests/demo-world/chain.mjs';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../../tests/demo-world/index.mjs';
import { walletAnswer, walletPath } from '../../tests/demo-world/wallet.mjs';

const CHAIN = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;

/**
 * Direction A's desk is judged with five positions in view at 1440x900, so the demo account holds three more
 * perpetuals than the shared demo world. Demo data only: none of this exists on any venue.
 */
const MORE_POSITIONS = [
  {
    symbol: 'SOL-PERP',
    side: 'long',
    size: '45',
    entryPrice: '91.80',
    markPrice: '96.42',
    unrealisedPnl: '207.9',
    marginMode: 'cross',
    margin: '867.78',
    leverageBps: 50000,
    liquidationPrice: { known: true, value: '74.95' },
    maintenanceMargin: { known: true, value: '216.94' },
  },
  {
    symbol: 'HYPE-PERP',
    side: 'short',
    size: '150',
    entryPrice: '28.95',
    markPrice: '28.04',
    unrealisedPnl: '136.5',
    marginMode: 'cross',
    margin: '1402',
    leverageBps: 30000,
    liquidationPrice: { known: true, value: '37.12' },
    maintenanceMargin: { known: true, value: '350.5' },
  },
  {
    symbol: 'LINK-PERP',
    side: 'long',
    size: '220',
    entryPrice: '13.52',
    markPrice: '13.37',
    unrealisedPnl: '-33',
    marginMode: 'cross',
    margin: '735.35',
    leverageBps: 40000,
    liquidationPrice: { known: true, value: '10.31' },
    maintenanceMargin: { known: true, value: '183.84' },
  },
];

/** Answers /api and /__demo/rpc from the demo world, for vite's own server and for the built folder alike. */
export function demoHandler() {
  const preferences = demoPreferences();
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const rpc = url.pathname === '/__demo/rpc';
    const order = url.pathname === '/__demo/order';
    if (!rpc && !order && !url.pathname.startsWith('/api/')) return next();
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status: number, value: unknown) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(value));
    };
    // A demo order goes nowhere: the trial only hears that it was asked for.
    if (order) return json(req.method === 'POST' ? 200 : 405, { ok: req.method === 'POST' });
    if (rpc) {
      const call = JSON.parse(body);
      return json(200, demoChain(call.method, call.params, { now: DEMO_NOW, chainId: CHAIN }));
    }
    const method = req.method ?? 'GET';
    const room = new URL(req.headers.referer ?? 'http://x/home').pathname;
    // The added coins (SOL and so on) belong to Home's demo world; the trial shows them on every page.
    const ask = (path: string, at: string) =>
      demoAnswer(path, method, body || null, { signedIn: true, now: DEMO_NOW, room: at, preferences });
    const everywhere = method === 'GET' && /^\/api\/v1\/venue\/(markets|market-states|tickers|candles|chart-candles)$/.test(url.pathname);
    const told = ask(url.href, everywhere ? '/home' : room);
    if (method === 'GET' && url.pathname === '/api/v1/venue/chart-markets' && Array.isArray(told?.json?.value)) {
      const own = told.json.value.filter((m: { symbol: string }) => m.symbol !== 'BTC-USDC');
      const known = new Set(['BTC-USDC', ...own.map((m: { symbol: string }) => m.symbol)]);
      const extra = (ask('http://x/api/v1/venue/markets', '/home')?.json?.value ?? []).filter(
        (m: { symbol: string }) => !known.has(m.symbol),
      );
      const like = own[0];
      return json(told.status ?? 200, {
        ...told.json,
        value: [
          ...own,
          ...extra.map((m: Record<string, unknown>) => Object.fromEntries(Object.keys(like).map((k) => [k, m[k] ?? like[k]]))),
        ],
      });
    }
    // The recording's spot Bitcoin last traded at 6,100 against 58,847 on futures. The trial shows one Bitcoin price.
    const v = told?.json?.value;
    if (everywhere && Array.isArray(v?.markets))
      return json(200, { ...told.json, value: { ...v, markets: v.markets.filter((m: { symbol: string }) => m.symbol !== 'BTC-USDC') } });
    if (everywhere && url.pathname.endsWith('/markets') && Array.isArray(v))
      return json(200, { ...told.json, value: v.filter((m: { symbol: string }) => m.symbol !== 'BTC-USDC') });
    if (everywhere && url.pathname.endsWith('/tickers') && v)
      return json(200, { ...told.json, value: Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'BTC-USDC')) });
    if (method === 'GET' && url.pathname === '/api/v1/venue/positions' && Array.isArray(told?.json?.value))
      return json(told.status ?? 200, { ...told.json, value: [...told.json.value, ...MORE_POSITIONS] });
    const answer = (walletPath(room) && walletAnswer(url.href, method, { now: DEMO_NOW, status: told })) || told;
    if (answer) return json(answer.status ?? 200, answer.json);
    console.log(`[demo] no answer: ${method} ${url.pathname}${url.search.slice(0, 120)} (${room})`);
    return json(503, { code: 'demo.no_answer', message: 'The demo has no answer for this.' });
  };
}
