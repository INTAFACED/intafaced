import type { IncomingMessage, ServerResponse } from 'node:http';
import { demoChain } from '../tests/demo-world/chain.mjs';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../tests/demo-world/index.mjs';
import { walletAnswer, walletPath } from '../tests/demo-world/wallet.mjs';

const CHAIN = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;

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
    if (order) return json(req.method === 'POST' ? 200 : 405, { ok: req.method === 'POST' });
    if (rpc) {
      const call = JSON.parse(body);
      return json(200, demoChain(call.method, call.params, { now: DEMO_NOW, chainId: CHAIN }));
    }
    const method = req.method ?? 'GET';
    const room = new URL(req.headers.referer ?? 'http://x/home').pathname;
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
    const v = told?.json?.value;
    if (everywhere && Array.isArray(v?.markets))
      return json(200, {
        ...told.json,
        value: { ...v, markets: v.markets.filter((m: { symbol: string }) => m.symbol !== 'BTC-USDC') },
      });
    if (everywhere && url.pathname.endsWith('/markets') && Array.isArray(v))
      return json(200, { ...told.json, value: v.filter((m: { symbol: string }) => m.symbol !== 'BTC-USDC') });
    if (everywhere && url.pathname.endsWith('/tickers') && v)
      return json(200, { ...told.json, value: Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'BTC-USDC')) });
    const answer = (walletPath(room) && walletAnswer(url.href, method, { now: DEMO_NOW, status: told })) || told;
    if (answer) return json(answer.status ?? 200, answer.json);
    return json(503, { code: 'demo.no_answer', message: 'The demo has no answer for this.' });
  };
}
