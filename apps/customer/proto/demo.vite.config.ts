import { mergeConfig, type Plugin } from 'vite';
import base from '../vite.config';
import { demoChain } from '../tests/demo-world/chain.mjs';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../tests/demo-world/index.mjs';
import { DEMO_WALLET, walletAnswer, walletPath } from '../tests/demo-world/wallet.mjs';

const CHAIN = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;

function wallet(now: number, address: string) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [now]) as []));
    }
    static now() {
      return now;
    }
  } as DateConstructor;
  const rdns = 'demo.intafaced.local';
  const provider = {
    async request({ method, params }: { method: string; params?: unknown }) {
      if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [address];
      if (!/^eth_(chainId|blockNumber|getBlockByNumber|getBalance|estimateGas|gasPrice|call)$/.test(method))
        throw Object.assign(new Error('This is a trial version with demo data. Nothing is signed or sent.'), { code: 4001 });
      const r = await fetch('/__demo/rpc', { method: 'POST', body: JSON.stringify({ method, params }) });
      const v = await r.json();
      if (v.error) throw Object.assign(new Error(v.error.message), v.error);
      return v.result;
    },
    on() {},
    removeListener() {},
  };
  const detail = Object.freeze({ provider, info: { uuid: '7cb6792e-0c52-4b5a-b4f8-111111111111', rdns, name: 'Demo Wallet', icon: '' } });
  addEventListener('eip6963:requestProvider', () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })));
  try {
    if (!sessionStorage.getItem('demo.visited')) {
      sessionStorage.setItem('if.web3.wallet', rdns);
      sessionStorage.setItem('demo.visited', 'yes');
    }
  } catch {}
}

function keepKeys() {
  const keep = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase() === 'k' || (e.code === 'KeyK' && !/^[!-~]$/.test(e.key));
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && k) {
      if (kept.typed === '' && !e.repeat) kept.menu = !kept.menu;
      kept.typed ??= '';
    } else if (kept.typed !== null && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) kept.typed += e.key;
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const kept = { typed: null as string | null, menu: false, stop: () => window.removeEventListener('keydown', keep, true) };
  (window as { __keptKeys?: typeof kept }).__keptKeys = kept;
  window.addEventListener('keydown', keep, true);
}

function demo(): Plugin {
  const preferences = demoPreferences();
  return {
    name: 'demo-world',
    enforce: 'pre',
    transformIndexHtml: () => [
      { tag: 'script', children: `(${wallet.toString()})(${DEMO_NOW}, ${JSON.stringify(DEMO_WALLET)})`, injectTo: 'head-prepend' },
      { tag: 'script', children: `(${keepKeys.toString()})()`, injectTo: 'head-prepend' },
      { tag: 'script', children: 'window.__demoWorld = true', injectTo: 'head-prepend' },
    ],
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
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
        const everywhere =
          method === 'GET' && /^\/api\/v1\/venue\/(markets|market-states|tickers|candles|chart-candles)$/.test(url.pathname);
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
        console.log(`[demo] no answer: ${method} ${url.pathname}${url.search.slice(0, 120)} (${room})`);
        return json(503, { code: 'demo.no_answer', message: 'The demo has no answer for this.' });
      });
    },
  };
}

export default (env: { mode: string; command: 'serve' | 'build' }) => {
  const own = typeof base === 'function' ? base(env as never) : base;
  return mergeConfig(own as object, {
    plugins: [demo()],
    define: { 'import.meta.env.VITE_TRIAL_BOX': JSON.stringify('1') },
    server: { proxy: {}, host: '127.0.0.1', port: 47301, strictPort: true },
  });
};
