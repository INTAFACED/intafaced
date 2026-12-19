import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoChain } from '../../tests/demo-world/chain.mjs';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../../tests/demo-world/index.mjs';
import { walletAnswer, walletPath } from '../../tests/demo-world/wallet.mjs';
import { morePositions } from '../b-more';

/**
 * Direction B as one folder that runs on a Mac without the repository: `node serve.mjs [port]`.
 * It answers /api from the demo world, as the dev server does, and serves the built site. Only this computer can reach it.
 */
const site = fileURLToPath(new URL('./site', import.meta.url));
const port = Number(process.argv[2] ?? 47312);
const CHAIN = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;
const preferences = demoPreferences();
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

const BTC_SPOT = 'BTC-USDC';
async function answer(req: IncomingMessage, res: ServerResponse, next: () => void) {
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
    const own = told.json.value.filter((m: { symbol: string }) => m.symbol !== BTC_SPOT);
    const known = new Set([BTC_SPOT, ...own.map((m: { symbol: string }) => m.symbol)]);
    const extra = (ask('http://x/api/v1/venue/markets', '/home')?.json?.value ?? []).filter(
      (m: { symbol: string }) => !known.has(m.symbol),
    );
    const like = own[0];
    return json(told.status ?? 200, {
      ...told.json,
      value: [...own, ...extra.map((m: Record<string, unknown>) => Object.fromEntries(Object.keys(like).map((k) => [k, m[k] ?? like[k]])))],
    });
  }
  const v = told?.json?.value;
  if (everywhere && Array.isArray(v?.markets))
    return json(200, { ...told.json, value: { ...v, markets: v.markets.filter((m: { symbol: string }) => m.symbol !== BTC_SPOT) } });
  if (everywhere && url.pathname.endsWith('/markets') && Array.isArray(v))
    return json(200, { ...told.json, value: v.filter((m: { symbol: string }) => m.symbol !== BTC_SPOT) });
  if (everywhere && url.pathname.endsWith('/tickers') && v)
    return json(200, { ...told.json, value: Object.fromEntries(Object.entries(v).filter(([k]) => k !== BTC_SPOT)) });
  const reply = (walletPath(room) && walletAnswer(url.href, method, { now: DEMO_NOW, status: told })) || told;
  if (reply) return json(reply.status ?? 200, reply.json);
  return json(503, { code: 'demo.no_answer', message: 'The demo has no answer for this.' });
}

const more = morePositions();
createServer((req, res) => {
  more(
    req,
    res,
    () =>
      void answer(req, res, () => {
        const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
        const asked = join(site, path);
        const file =
          asked.startsWith(site) && existsSync(asked) && statSync(asked).isFile() ? asked : extname(path) ? null : join(site, 'index.html');
        if (!file) {
          res.statusCode = 404;
          return void res.end();
        }
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.setHeader('cache-control', file.endsWith('.html') ? 'no-cache' : 'max-age=31536000, immutable');
        createReadStream(file).pipe(res);
      }),
  );
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/trade/futures`));
