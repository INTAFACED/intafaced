#!/usr/bin/env node
// The svc-dex request set for the shadow bench (project-state#4572): JSON lines {kind, method, path, headers, body} for
// shadow-drive (drive-rs). Every call a signed-in wallet makes, each with its valid input, signed by a real key, so the
// service does its whole work (EIP-712 recovery, the order file's fsync), not an early refusal.
// Usage: node dex-requests.mjs --n 3000 [--kind order.validate] [--run <id>] > requests.jsonl
// Needs @intafaced/contracts and @intafaced/ledger-client built, and EDGE_PRINCIPAL_SECRET plus the DEX_ORDER_DOMAIN the
// service runs with. It loads them through svc-indexer, a workspace that depends on both and on viem.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SVC = path.join(ROOT, 'services', 'svc-indexer');
const req = createRequire(path.join(SVC, 'package.json'));
const contracts = await import(pathToFileURL(req.resolve('@intafaced/contracts')).href);
const viemAccounts = await import(pathToFileURL(req.resolve('viem/accounts')).href);
const money = await import(pathToFileURL(req.resolve('@intafaced/ledger-client/money')).href);

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const N = Number(opt('n', '3000'));
const ONLY = opt('kind', null);
const RUN = opt('run', String(Date.now()));
const EDGE = process.env.EDGE_PRINCIPAL_SECRET;
const DOMAIN = JSON.parse(process.env.DEX_ORDER_DOMAIN);
const SLIPPAGE = BigInt(process.env.DEX_ORDER_SLIPPAGE_BPS);
if (!EDGE || !DOMAIN) throw new Error('EDGE_PRINCIPAL_SECRET and DEX_ORDER_DOMAIN must be set');

const TYPES = {
  PriceOrder: [
    { name: 'variant', type: 'string' },
    { name: 'maker', type: 'address' },
    { name: 'tokenIn', type: 'address' },
    { name: 'tokenOut', type: 'address' },
    { name: 'amountIn', type: 'uint256' },
    { name: 'triggerPrice', type: 'uint256' },
    { name: 'minOut', type: 'uint256' },
    { name: 'expiry', type: 'uint256' },
    { name: 'slippageBps', type: 'uint256' },
  ],
};
const WALLETS = Array.from({ length: 20 }, (_, i) => viemAccounts.privateKeyToAccount(`0x${(i + 1).toString(16).padStart(64, '0')}`));
const USERS = WALLETS.map((_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
const TOKEN_IN = `0x${'b'.repeat(40)}`;
const TOKEN_OUT = `0x${'c'.repeat(40)}`;
const EXPIRY = '2099-01-01T00:00:00.000Z';

function headers(i) {
  const user = USERS[i % USERS.length];
  const raw = contracts.encodePrincipal({
    sub: user,
    userId: user,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: [],
    tier: 'none',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  });
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': contracts.signPrincipalHeader(raw, EDGE, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

/** A signed price order; `amount` differs per request so each createTrigger stores a new order. */
async function signedOrder(i) {
  const w = WALLETS[i % WALLETS.length];
  const amountIn = `${10 + i}.${RUN.slice(-6)}`;
  const typedOrder = {
    variant: 'buy_below',
    maker: w.address,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn,
    triggerPrice: '100',
    minOut: '0.09',
    expiry: EXPIRY,
  };
  const signature = await w.signTypedData({
    domain: DOMAIN,
    types: TYPES,
    primaryType: 'PriceOrder',
    message: {
      variant: 'buy_below',
      maker: w.address,
      tokenIn: TOKEN_IN,
      tokenOut: TOKEN_OUT,
      amountIn: money.parseAmount(amountIn),
      triggerPrice: money.parseAmount('100'),
      minOut: money.parseAmount('0.09'),
      expiry: BigInt(Date.parse(EXPIRY)),
      slippageBps: SLIPPAGE,
    },
  });
  return { typedOrder, signature };
}

const query = (proc, input) => `/trpc/${proc}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;
const KINDS = {
  health: (i) => ({ method: 'GET', path: query('health'), headers: headers(i), body: null }),
  routePreview: (i) => ({
    method: 'GET',
    path: query('routePreview', {
      side: i % 2 ? 'sell' : 'buy',
      qty: '2',
      quotes: [
        { venue: 'a', kind: 'book', fillableQty: '1', quoteAmount: '100', feeBps: 5, settlementCost: '0' },
        { venue: 'b', kind: 'pool', fillableQty: '5', quoteAmount: '510', feeBps: 30, settlementCost: '0.1' },
      ],
    }),
    headers: headers(i),
    body: null,
  }),
  quote: (i) => ({
    method: 'GET',
    path: query('quote', { symbol: 'IFC-USD', side: i % 2 ? 'sell' : 'buy', qty: '1' }),
    headers: headers(i),
    body: null,
  }),
  limitOrder: (i) => ({
    method: 'POST',
    path: '/trpc/limitOrder',
    headers: { ...headers(i), 'content-type': 'application/json' },
    body: JSON.stringify({
      symbol: 'IFC-USD',
      side: 'buy',
      price: '100',
      size: '1',
      window: { startsAt: '2026-11-19T00:00:00Z', endsAt: '2099-01-01T00:00:00Z' },
    }),
  }),
  'order.validate': async (i) => ({
    method: 'POST',
    path: '/trpc/order.validate',
    headers: { ...headers(i), 'content-type': 'application/json' },
    body: JSON.stringify(await signedOrder(i)),
  }),
  'order.createTrigger': async (i) => ({
    method: 'POST',
    path: '/trpc/order.createTrigger',
    headers: { ...headers(i), 'content-type': 'application/json' },
    body: JSON.stringify(await signedOrder(i)),
  }),
  'order.get': (i) => ({ method: 'GET', path: query('order.get', { orderHash: `0x${'d'.repeat(64)}` }), headers: headers(i), body: null }),
  'orders.count': (i) => ({
    method: 'POST',
    path: '/trpc/orders.count',
    headers: { ...headers(i), 'content-type': 'application/json' },
    body: JSON.stringify({ wallet: WALLETS[i % WALLETS.length].address.toLowerCase() }),
  }),
  'auth.challenge': (i) => ({
    method: 'POST',
    path: '/trpc/auth.challenge',
    headers: { ...headers(i), 'content-type': 'application/json' },
    body: JSON.stringify({ address: WALLETS[i % WALLETS.length].address, chainId: 1 }),
  }),
};
const names = ONLY ? [ONLY] : Object.keys(KINDS);
for (let i = 0; i < N; i += 1) {
  const kind = names[i % names.length];
  process.stdout.write(`${JSON.stringify({ kind, ...(await KINDS[kind](i)) })}\n`);
}
