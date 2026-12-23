import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureAnswer } from '../../../../tooling/ci/look-gate/fixture-answer.mjs';
import { headlinesAnswer } from './headlines.mjs';
import { homeWorld } from './home.mjs';
import { optionsAnswer } from './options.mjs';
import { postQuantumAnswer } from './post-quantum.mjs';
import { DEMO_DEPOSIT_ROUTE, DEMO_GAS_ETH, seededAccount } from './seed.mjs';
import { walkSpotMarkets } from './spot-walk.mjs';
import { DEMO_WALLET_USDC } from './wallet.mjs';

const unpacked = (_, v) => (v?.columns && v.rows ? v.rows.map((row) => Object.fromEntries(v.columns.map((k, i) => [k, row[i]]))) : v);
const repeated = (calls, from = calls) =>
  Object.fromEntries(Object.entries(calls).map(([k, v]) => [k, typeof v === 'string' ? from[v] : v]));

function load() {
  const dir = join(import.meta.dirname, '../../../../tooling/shots/recording');
  const recorded = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'), unpacked);
  const beta = recorded('beta.json');
  const prices = beta.calls.trpc?.['GET /api/ops/trpc/valuation.prices']?.json?.result?.data;
  if (prices?.test && prices.source === 'TEST price list') prices.source = "INTAFACED's beta price list";
  const calls = { signedOut: repeated(beta.calls.signedOut, beta.calls.signedIn), signedIn: { ...beta.calls.signedIn } };
  for (const group of [calls.signedOut, calls.signedIn]) {
    for (const { json } of Object.values(group)) {
      for (const venue of [json?.venue, json?.value?.venue, ...(json?.venues ?? [])]) {
        if ((venue?.id ?? venue?.venueId) === 'hyperliquid-testnet') venue.displayName = 'Hyperliquid';
      }
    }
  }
  for (const name of readdirSync(dir)
    .filter((f) => f.startsWith('feed-') && f.endsWith('.json'))
    .sort()) {
    const feed = recorded(name);
    if (feed.label !== 'TEST') throw new Error(`demo world: ${name} is not labelled TEST`);
    Object.assign(calls.signedOut, repeated(feed.calls));
    Object.assign(calls.signedIn, repeated(feed.calls));
  }
  for (const group of [calls.signedOut, calls.signedIn])
    for (const [key, { json }] of Object.entries(group))
      if (key.startsWith('GET /api/v1/venue/markets'))
        for (const market of json?.value ?? []) {
          if (market.kind === 'spot') market.priceSignificantFigures ??= 5;
          // The recording is older than this field. The exchange runs these perpetuals itself, so they charge the account's own rate.
          else if (!market.symbol.includes(':')) market.feeTerms ??= { known: true, value: { feeTimes: '1', rebateTimes: '1' } };
        }
  for (const group of ['signedOut', 'signedIn']) calls[group] = walkSpotMarkets(calls[group], Date.parse(beta.at));
  return { label: beta.label, at: beta.at, source: beta.source, calls, trpc: beta.calls.trpc ?? {} };
}

export const RECORDING = load();

export const DEMO_NOW = Date.parse(RECORDING.at);

function callKey(method, href) {
  const u = new URL(href, 'http://x');
  const q = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return `${method} ${u.pathname}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
}

export function recordedAnswer(href, method, { signedIn }) {
  if (method !== 'GET') return null;
  const calls = signedIn ? { ...RECORDING.calls.signedOut, ...RECORDING.calls.signedIn } : RECORDING.calls.signedOut;
  const key = callKey(method, href);
  if (Object.hasOwn(calls, key)) return calls[key];
  const u = new URL(href, 'http://x');
  const rest = (x) =>
    [...x.searchParams.entries()]
      .filter(([k, v]) => k !== 'depth' && k !== 'limit' && !(k === 'venueId' && v === VENUE_ID))
      .sort(([a], [b]) => a.localeCompare(b))
      .join('&');
  const near = Object.keys(calls).find((k) => {
    const r = new URL(k.slice(k.indexOf(' ') + 1), 'http://x');
    return r.pathname === u.pathname && rest(r) === rest(u);
  });
  return near ? calls[near] : null;
}

const VENUE_ID = RECORDING.calls.signedIn['GET /api/v1/venue/status']?.json?.venue?.id ?? 'test-venue';
const SEEDED = seededAccount(RECORDING.calls.signedIn, { now: DEMO_NOW, venueId: VENUE_ID });
const SIGNED_IN_CALLS = { ...RECORDING.calls.signedOut, ...RECORDING.calls.signedIn };
const ETH_USD = Number(
  SIGNED_IN_CALLS['GET /api/v1/venue/candles?interval=1h&limit=240&symbol=ETH-PERP']?.json?.value?.at(-1)?.closePrice ?? '1650',
);
const homeAnswer = homeWorld(SIGNED_IN_CALLS, { now: DEMO_NOW, eth: ETH_USD, total: demoTotal() });

function demoTotal() {
  const held = Object.fromEntries(SEEDED['/api/v1/venue/balances'].json.value.map((row) => [row.asset, Number(row.total)]));
  const purr = Number(SIGNED_IN_CALLS['GET /api/v1/venue/tickers']?.json?.value?.['PURR-USDC']?.last ?? '0');
  const wallet = Number(DEMO_WALLET_USDC) / 10 ** DEMO_DEPOSIT_ROUTE.tokenDecimals + DEMO_GAS_ETH * ETH_USD;
  return held.USDC + held['USDC-PERP'] + held.PURR * purr + wallet;
}

export const SEEDED_READS = Object.keys(SEEDED);

const PREFERENCES_GET = '/api/identity/trpc/preferences.get';
const PREFERENCES_SET = '/api/identity/trpc/preferences.set';

const VERSION_CONFLICT = {
  status: 409,
  json: { error: { message: 'preferences.version_conflict', code: -32009, data: { code: 'CONFLICT', httpStatus: 409 } } },
};

export function demoPreferences() {
  const records = new Map();
  const receipts = new Map();
  const held = (namespace) => {
    if (records.has(namespace)) return records.get(namespace);
    const recorded = RECORDING.trpc[callKey('GET', `${PREFERENCES_GET}?${new URLSearchParams({ input: JSON.stringify({ namespace }) })}`)];
    const data = recorded?.status === 200 ? recorded.json?.result?.data : null;
    return data?.namespace === namespace ? { version: data.version, value: data.value } : { version: 0, value: null };
  };
  const ok = (data) => ({ status: 200, json: { result: { data } } });
  return {
    read(namespace) {
      return ok({ namespace, ...held(namespace) });
    },
    write({ namespace, value = null, ifVersion, clientRequestId }) {
      const receipt = clientRequestId && receipts.get(clientRequestId);
      if (receipt)
        return receipt.outcome === 'stored' ? ok({ namespace, version: receipt.version, value, outcome: 'stored' }) : VERSION_CONFLICT;
      const now = held(namespace);
      if (now.version !== ifVersion) {
        if (clientRequestId) receipts.set(clientRequestId, { outcome: 'conflict' });
        return VERSION_CONFLICT;
      }
      if (now.version > 0 && JSON.stringify(now.value) === JSON.stringify(value)) return ok({ namespace, ...now, outcome: 'stored' });
      const next = { version: now.version + 1, value };
      records.set(namespace, next);
      if (clientRequestId) receipts.set(clientRequestId, { outcome: 'stored', version: next.version });
      return ok({ namespace, ...next, outcome: 'stored' });
    },
  };
}

function preferencesAnswer(url, method, body, store) {
  try {
    if (url.pathname === PREFERENCES_GET && method === 'GET') {
      const { namespace } = JSON.parse(url.searchParams.get('input') ?? '{}');
      return typeof namespace === 'string' && namespace ? (store ?? demoPreferences()).read(namespace) : null;
    }
    if (url.pathname === PREFERENCES_SET && method === 'POST' && store) {
      const input = JSON.parse(body ?? '{}');
      if (typeof input.namespace !== 'string' || !input.namespace || typeof input.ifVersion !== 'number') return null;
      return store.write(input);
    }
  } catch {
    return null;
  }
  return null;
}

const HOME_WORLD_ROOMS = new Set(['/home', '/money', '/money/move', '/trade', '/exchange']);

export function demoAnswer(href, method, body, { signedIn, now = DEMO_NOW, preferences, room }) {
  const url = new URL(href, 'http://x');
  if (signedIn && (url.pathname === PREFERENCES_GET || url.pathname === PREFERENCES_SET))
    return preferencesAnswer(url, method, body, preferences);
  const options = optionsAnswer(url, method, { signedIn, recorded: () => recordedAnswer(href, method, { signedIn }) });
  if (options) return options;
  const headlines = headlinesAnswer(url, method, { now });
  if (headlines) return headlines;
  const home = signedIn && HOME_WORLD_ROOMS.has(room) ? homeAnswer(url, method) : null;
  if (home) return home;
  const postQuantum = postQuantumAnswer(url, method, { signedIn, now });
  if (postQuantum) return postQuantum;
  if (signedIn && method === 'GET' && Object.hasOwn(SEEDED, url.pathname)) {
    const seeded = SEEDED[url.pathname];
    return typeof seeded === 'function' ? seeded(url) : seeded;
  }
  if (signedIn && url.pathname.startsWith('/api/identity/trpc/kyc.')) {
    const told = recordedTrpc(href, method);
    if (told) return told;
  }
  if (signedIn && method === 'GET' && url.pathname === INBOX) return inboxAnswer(url);
  if (room?.startsWith('/coin/') && method === 'GET' && url.pathname === '/api/v1/venue/chart-markets') {
    const recorded = recordedAnswer(href, method, { signedIn });
    if (recorded) return recorded;
    const markets = recordedAnswer('/api/v1/venue/markets' + url.search, method, { signedIn });
    const status = recordedAnswer('/api/v1/venue/status', method, { signedIn })?.json;
    if (Array.isArray(markets?.json?.value) && status?.venue)
      return {
        ...markets,
        json: {
          ...markets.json,
          value: markets.json.value.map(({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, listing }) => ({
            symbol,
            kind,
            baseAsset,
            quoteAsset,
            tickSize,
            lotSize,
            listing,
          })),
          test: status.test,
          venueName: status.venue.displayName,
          intervals: ['5m', '15m', '1h', '4h', '1d'],
        },
      };
  }
  if (method === 'GET' && url.pathname === '/api/v1/venue/markets') return withMarginBalance(recordedAnswer(href, method, { signedIn }));
  const chart = chartCandlesAnswer(url, method, { signedIn });
  if (chart) return chart;
  return (
    recordedAnswer(href, method, { signedIn }) ??
    fixtureAnswer(href, method, body, { signedIn, now }) ??
    (signedIn ? recordedTrpc(href, method) : null)
  );
}

const PERP_BALANCE = 'USDC-PERP';

function withMarginBalance(markets) {
  if (!Array.isArray(markets?.json?.value)) return markets;
  const value = markets.json.value.map((row) => ({ marginBalance: row.kind === 'perpetual' ? PERP_BALANCE : null, ...row }));
  return { ...markets, json: { ...markets.json, value } };
}

const INBOX = '/api/notify/trpc/notify.list';

function inboxAnswer(url) {
  const { unreadOnly, ...page } = JSON.parse(url.searchParams.get('input') ?? '{}');
  const told = recordedTrpc(`${INBOX}?${new URLSearchParams({ input: JSON.stringify(page) })}`, 'GET');
  if (!told || !unreadOnly) return told;
  const { data } = told.json.result;
  return { ...told, json: { result: { data: { ...data, items: data.items.filter((item) => item.readAt === null) } } } };
}

const CHART_CANDLE_DEPTH = 720;

function chartCandlesAnswer(url, method, { signedIn }) {
  if (method !== 'GET' || url.pathname !== '/api/v1/venue/chart-candles') return null;
  const read = new URL(url);
  read.pathname = '/api/v1/venue/candles';
  const recorded = recordedAnswer(`${read.pathname}${read.search}`, method, { signedIn });
  if (!recorded?.json || !Array.isArray(recorded.json.value)) return null;
  const limit = Number(url.searchParams.get('limit') ?? 240);
  const value = Number.isInteger(limit) && limit > 0 ? recorded.json.value.slice(-limit) : recorded.json.value;
  return { ...recorded, json: { ...recorded.json, value, depth: CHART_CANDLE_DEPTH } };
}

function withoutLimit(href) {
  const url = new URL(href, 'http://x');
  const asked = Object.entries(JSON.parse(url.searchParams.get('input') ?? '{}') ?? {}).filter(([key]) => key !== 'limit');
  return `${url.pathname} ${JSON.stringify(asked.sort(([a], [b]) => a.localeCompare(b)))}`;
}

function recordedTrpc(href, method) {
  if (method !== 'GET') return null;
  const key = callKey(method, href);
  if (Object.hasOwn(RECORDING.trpc, key)) return RECORDING.trpc[key];
  const asked = withoutLimit(href);
  const near = Object.keys(RECORDING.trpc).find((k) => withoutLimit(k.slice(k.indexOf(' ') + 1)) === asked);
  return near ? RECORDING.trpc[near] : null;
}
