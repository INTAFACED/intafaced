/**
 * THE DEMO WORLD: the Customer app as the hosted beta runs it, with the venue on (Hyperliquid's test network, every
 * figure TEST), for dev pictures and `pnpm shots`. Two layers:
 *   1. tooling/shots/recording/: every market read the beta's rooms made, signed out and signed in, recorded from the beta by
 *      tooling/shots/record-demo.mjs (TEST figures from the test network; nothing about the recording's tester kept);
 *   2. the seeded trader (seed.mjs): their venue balances, positions, orders and fills, priced from the recording;
 *   3. the look gate's TEST account (tooling/ci/look-gate's fixture answers): the signed-in person, their balances, bank, identity and
 *      notices, and their venue wallet;
 *   4. last, a module's own read the recording's tester made (verification levels, deposit assets, notices) where the
 *      TEST account has no fixture; never a sign-in, session or key call.
 * Over all four, the options world (options.mjs): paper TEST option contracts after the recorded markets, the options
 * policy and, signed in, the catalogue's TEST figures, so the desk's Options layout draws a chain; and the TEST headlines
 * (headlines.mjs), so the asset panel's Recent headlines lists some.
 * A read the recording has under the same path with another query (a desk polled at another depth) answers from it, so
 * a room asking a little differently still gets the venue's figures. A call neither layer answers is refused, so a room
 * with no data says so honestly. The person's account records (`preferences.get` and `.set`) are the exception: each
 * is answered for the namespace asked alone, from one page's own store (demoPreferences), never from another record.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fixtureAnswer } from '../../../../tooling/ci/look-gate/fixture-answer.mjs';
import { headlinesAnswer } from './headlines.mjs';
import { optionsAnswer } from './options.mjs';
import { seededAccount } from './seed.mjs';

/**
 * The recording (tooling/shots/recording/, written by record-demo.mjs): the beta's own reads (beta.json), and each market's venue feed
 * (feed-<symbol>.json), which answers signed in or out alike and wins over a read the beta refused.
 */
function load() {
  const dir = new URL('../../../../tooling/shots/recording/', import.meta.url);
  const beta = JSON.parse(readFileSync(new URL('beta.json', dir), 'utf8'));
  const calls = { signedOut: { ...beta.calls.signedOut }, signedIn: { ...beta.calls.signedIn } };
  for (const name of readdirSync(dir)
    .filter((f) => f.startsWith('feed-') && f.endsWith('.json'))
    .sort()) {
    const feed = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    if (feed.label !== 'TEST') throw new Error(`demo world: ${name} is not labelled TEST`);
    Object.assign(calls.signedOut, feed.calls);
    Object.assign(calls.signedIn, feed.calls);
  }
  return { label: beta.label, at: beta.at, source: beta.source, calls, trpc: beta.calls.trpc ?? {} };
}

export const RECORDING = load();

/** The time every demo picture is drawn at: when the recording was made, so its "as of" lines read as fresh. */
export const DEMO_NOW = Date.parse(RECORDING.at);

/** A call's key, as record-demo.mjs writes it: the method, the path, and its query in name order. */
export function callKey(method, href) {
  const u = new URL(href, 'http://x');
  const q = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return `${method} ${u.pathname}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
}

/** The recorded answer for one read, signed in or out: exact, else the same read at another depth or length. */
export function recordedAnswer(href, method, { signedIn }) {
  if (method !== 'GET') return null;
  // Signed in, a public read the recording made only signed out (the fee page) answers too.
  const calls = signedIn ? { ...RECORDING.calls.signedOut, ...RECORDING.calls.signedIn } : RECORDING.calls.signedOut;
  const key = callKey(method, href);
  if (Object.hasOwn(calls, key)) return calls[key];
  const u = new URL(href, 'http://x');
  // The same read asked at another depth or length, or naming the recorded venue: every other part of the query (the
  // market, the interval) must agree.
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

const PREFERENCES_GET = '/api/identity/trpc/preferences.get';
const PREFERENCES_SET = '/api/identity/trpc/preferences.set';

/** svc-identity's refusal of a write made against a version the record has moved on from. */
const VERSION_CONFLICT = {
  status: 409,
  json: { error: { message: 'preferences.version_conflict', code: -32009, data: { code: 'CONFLICT', httpStatus: 409 } } },
};

/**
 * One page's account records, as svc-identity keeps them: a read answers the namespace asked (what the page stored, else
 * what the recording's tester had stored, else nothing stored at version 0), and a write is a compare-and-set on
 * `ifVersion` that a read then gives back. A request sent again under its `clientRequestId` answers as it did the first
 * time; saving what the record already holds keeps its version. The store lives as long as the page, reloads included.
 */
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

/** A `preferences.get` or `.set` answered from `store`; a malformed call is refused (null). With no store, nothing is written. */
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

/**
 * What the demo world answers for one service call: `{ status, json }`, or null (the caller refuses it). `preferences`
 * is the page's own store of account records (demoPreferences); with none, a record reads as recorded and a write is refused.
 */
export function demoAnswer(href, method, body, { signedIn, now = DEMO_NOW, preferences }) {
  const url = new URL(href, 'http://x');
  if (signedIn && (url.pathname === PREFERENCES_GET || url.pathname === PREFERENCES_SET))
    return preferencesAnswer(url, method, body, preferences);
  const options = optionsAnswer(url, method, { signedIn, recorded: () => recordedAnswer(href, method, { signedIn }) });
  if (options) return options;
  const headlines = headlinesAnswer(url, method, { now });
  if (headlines) return headlines;
  if (signedIn && method === 'GET' && Object.hasOwn(SEEDED, url.pathname)) {
    const seeded = SEEDED[url.pathname];
    return typeof seeded === 'function' ? seeded(url) : seeded;
  }
  // The person's verification is one story, told whole by one layer: the recording holds every `kyc.*` read its
  // tester made (level, ladder, cases, capabilities, proof of address), so the TEST account's lone `kyc.status` never
  // mixes a second person's level into it.
  if (signedIn && url.pathname.startsWith('/api/identity/trpc/kyc.')) {
    const told = recordedTrpc(href, method);
    if (told) return told;
  }
  const chart = chartCandlesAnswer(url, method, { signedIn });
  if (chart) return chart;
  return (
    recordedAnswer(href, method, { signedIn }) ??
    fixtureAnswer(href, method, body, { signedIn, now }) ??
    (signedIn ? recordedTrpc(href, method) : null)
  );
}

/** The most candles a chart read may ask for, as svc-trade's door answers it (UserVenueDoor.CHART_CANDLE_DEPTH). */
const CHART_CANDLE_DEPTH = 720;

/**
 * `/venue/chart-candles`, the chart's read the recording predates: the venue's candles for that market and interval, as the
 * door serves them (svc-trade's chartCandles is the same market read with its depth), so the asset panel's day and year
 * ranges and the watchlist's day lines draw from the recorded venue. The newest `limit` candles, as the venue answers.
 */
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

/** The last layer: a tRPC read the recording's tester made, exact or the same procedure with other input. */
function recordedTrpc(href, method) {
  if (method !== 'GET') return null;
  const key = callKey(method, href);
  if (Object.hasOwn(RECORDING.trpc, key)) return RECORDING.trpc[key];
  const path = new URL(href, 'http://x').pathname;
  const near = Object.keys(RECORDING.trpc).find((k) => new URL(k.slice(k.indexOf(' ') + 1), 'http://x').pathname === path);
  return near ? RECORDING.trpc[near] : null;
}
