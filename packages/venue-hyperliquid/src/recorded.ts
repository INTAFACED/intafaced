import { isRecord } from '@intafaced/contracts/guards';
import { DECIMALS, parseAmount } from '@intafaced/ledger-client/money';
import type { FetchLike } from './core.js';
import { isJourneyRead } from './journey-read.js';

export type HlRecordedPath = '/info' | '/exchange';

export interface HlRecordedCall {
  readonly path: HlRecordedPath;
  readonly request: unknown;
  readonly status: number;
  readonly answer: unknown;
  readonly source: 'testnet' | 'documented-shape';
  readonly journey?: true;
}

export interface HlRecording {
  readonly label: 'TEST';
  readonly note: string;
  readonly trader?: '<trader>';
  readonly calls: readonly HlRecordedCall[];
}

export class NotRecordedError extends Error {
  constructor(path: string, request: unknown) {
    super(`hl-recorded: no recorded answer for ${path} ${JSON.stringify(request).slice(0, 200)}`);
    this.name = 'NotRecordedError';
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function parseRecording(raw: unknown): HlRecording {
  if (!isRecord(raw) || raw.label !== 'TEST') throw new Error('hl-recorded: a recording must be labelled TEST');
  if (!Array.isArray(raw.calls)) throw new Error('hl-recorded: a recording lists its calls');
  const calls = raw.calls.map((c: unknown, i): HlRecordedCall => {
    if (!isRecord(c)) throw new Error(`hl-recorded: call ${i} is not an object`);
    const { path, request, status, answer, source } = c;
    if (path !== '/info' && path !== '/exchange') throw new Error(`hl-recorded: call ${i} names no venue path`);
    if (typeof status !== 'number' || !Number.isInteger(status)) throw new Error(`hl-recorded: call ${i} has no HTTP status`);
    if (source !== 'testnet' && source !== 'documented-shape') throw new Error(`hl-recorded: call ${i} names no source`);
    return c.journey === true ? { path, request, status, answer, source, journey: true } : { path, request, status, answer, source };
  });
  const note = typeof raw.note === 'string' ? raw.note : '';
  return raw.trader === TRADER ? { label: 'TEST', note, trader: TRADER, calls } : { label: 'TEST', note, calls };
}

function pathOf(url: string): HlRecordedPath {
  const path = new URL(url).pathname;
  if (path !== '/info' && path !== '/exchange') throw new Error(`hl-recorded: the adapter called ${path}, which is not /info or /exchange`);
  return path;
}

function answer(call: HlRecordedCall): Awaited<ReturnType<FetchLike>> {
  const text = JSON.stringify(call.answer) ?? 'null';
  return { ok: call.status >= 200 && call.status < 300, status: call.status, text: async () => text };
}

export const TRADER = '<trader>';
const VOLATILE = '<volatile>';
const UNPAIRED_CLOID = '<cloid>';
const UNPAIRED_AGENT = '<agent>';
const VOLATILE_KEYS = new Set(['nonce', 'time', 'startTime', 'endTime', 'expiresAfter']);
const CLOID_RE = /^0x[0-9a-f]{32}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const AGENT_EXPIRY_RE = /^(.*) valid_until (\d+)$/;

export interface ReplayMiss {
  readonly path: HlRecordedPath;
  readonly epoch: number;
  readonly key: string;
  readonly otherAccount: boolean;
}

export type ReplayFetch = FetchLike & { readonly misses: readonly ReplayMiss[] };

function swapStrings(value: unknown, swap: (s: string) => string): unknown {
  if (typeof value === 'string') return swap(value);
  if (Array.isArray(value)) return value.map((v) => swapStrings(v, swap));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swapStrings(v, swap)]));
  return value;
}

export function hideTrader(value: unknown, trader: string): unknown {
  const t = trader.toLowerCase();
  return swapStrings(value, (s) => (s.toLowerCase() === t ? TRADER : s));
}

function showTrader(value: unknown, trader: string): unknown {
  return swapStrings(value, (s) => (s === TRADER ? trader : s));
}

export function requestKey(path: HlRecordedPath, request: unknown, pairedAs: (cloid: string) => string | undefined): string {
  const walk = (value: unknown, key: string | null, top: boolean): unknown => {
    if (key !== null && VOLATILE_KEYS.has(key)) return VOLATILE;
    if (key === 'agentAddress' && typeof value === 'string' && ADDRESS_RE.test(value))
      return pairedAs(value.toLowerCase()) ?? UNPAIRED_AGENT;
    if (key === 'agentName' && typeof value === 'string' && AGENT_EXPIRY_RE.test(value))
      return value.replace(AGENT_EXPIRY_RE, `$1 valid_until ${VOLATILE}`);
    if (typeof value === 'string') return CLOID_RE.test(value) ? (pairedAs(value.toLowerCase()) ?? UNPAIRED_CLOID) : value;
    if (Array.isArray(value)) return value.map((v) => walk(v, null, false));
    if (isRecord(value))
      return Object.fromEntries(
        Object.entries(value)
          .filter(([k]) => !(top && k === 'signature'))
          .map(([k, v]) => [k, walk(v, k, false)]),
      );
    return value;
  };
  return `${path} ${canonicalJson(walk(request, null, true))}`;
}

interface Pairs {
  readonly ids: Map<string, string>;
  readonly expiries: Map<number, number>;
}

function pairCloids(recorded: unknown, current: unknown, into: Pairs): void {
  const walk = (r: unknown, c: unknown, key: string | null): void => {
    if (typeof r === 'string' && typeof c === 'string') {
      if (CLOID_RE.test(r) && CLOID_RE.test(c)) into.ids.set(r.toLowerCase(), c.toLowerCase());
      if (key === 'agentAddress' && ADDRESS_RE.test(r) && ADDRESS_RE.test(c)) into.ids.set(r.toLowerCase(), c.toLowerCase());
      const re = key === 'agentName' ? AGENT_EXPIRY_RE.exec(r) : null;
      const ce = key === 'agentName' ? AGENT_EXPIRY_RE.exec(c) : null;
      if (re && ce) into.expiries.set(Number(re[2]), Number(ce[2]));
    } else if (Array.isArray(r) && Array.isArray(c)) {
      r.forEach((v, i) => walk(v, c[i], null));
    } else if (isRecord(r) && isRecord(c)) {
      for (const [k, v] of Object.entries(r)) walk(v, c[k], k);
    }
  };
  walk(recorded, current, null);
}

const PRICE_KEYS = new Set(['p', 'triggerPx']);
const REPRICED = '<price>';

function orderPrices(request: unknown): string[] | null {
  if (!isRecord(request) || !isRecord(request.action) || request.action.type !== 'order') return null;
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (isRecord(value))
      for (const [k, v] of Object.entries(value)) {
        if (PRICE_KEYS.has(k) && typeof v === 'string') found.push(v);
        else walk(v);
      }
  };
  walk(request.action.orders);
  return found;
}

function withoutPrices(request: unknown): unknown {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (isRecord(value))
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, PRICE_KEYS.has(k) && typeof v === 'string' ? REPRICED : walk(v)]),
      );
    return value;
  };
  return isRecord(request) && isRecord(request.action) ? { ...request, action: walk(request.action) } : request;
}

const ANSWER_PRICE_KEYS = new Set(['limitPx', 'triggerPx']);

const answerField = (k: string) => (k === 'p' ? 'limitPx' : k);

const movedKey = (order: string, field: string, recorded: bigint) => `${order} ${field} ${recorded}`;

function orderIdsOf(value: Record<string, unknown>): string[] {
  const ids: string[] = [];
  if (typeof value.cloid === 'string') ids.push(`cloid:${value.cloid.toLowerCase()}`);
  if (typeof value.oid === 'number' || typeof value.oid === 'string') ids.push(`oid:${String(value.oid)}`);
  return ids;
}

function swapOrderPrices(value: unknown, moved: ReadonlyMap<string, string>): unknown {
  if (moved.size === 0) return value;
  if (Array.isArray(value)) return value.map((v) => swapOrderPrices(v, moved));
  if (!isRecord(value)) return value;
  const ids = orderIdsOf(value);
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (!ANSWER_PRICE_KEYS.has(k) || typeof v !== 'string') return [k, swapOrderPrices(v, moved)];
      const recorded = amountOf(v);
      if (recorded === null) return [k, v];
      for (const id of ids) {
        const now = moved.get(movedKey(id, k, recorded));
        if (now !== undefined) return [k, now];
      }
      return [k, v];
    }),
  );
}

function ordersOf(request: unknown): { prices: [string, string][]; cloid: string | null }[] {
  if (!isRecord(request) || !isRecord(request.action) || request.action.type !== 'order' || !Array.isArray(request.action.orders))
    return [];
  return request.action.orders.map((o: unknown) => {
    const prices: [string, string][] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (isRecord(value))
        for (const [k, v] of Object.entries(value)) {
          if (PRICE_KEYS.has(k) && typeof v === 'string') prices.push([k, v]);
          else walk(v);
        }
    };
    walk(o);
    const c = isRecord(o) && typeof o.c === 'string' ? o.c.toLowerCase() : null;
    return { prices, cloid: c };
  });
}

function answeredOids(answer: unknown): (string | null)[] {
  const response = isRecord(answer) && isRecord(answer.response) ? answer.response : null;
  const data = response && isRecord(response.data) ? response.data : null;
  const statuses = data && Array.isArray(data.statuses) ? data.statuses : [];
  return statuses.map((st: unknown) => {
    if (!isRecord(st)) return null;
    const placed = isRecord(st.resting) ? st.resting : isRecord(st.filled) ? st.filled : null;
    const oid = placed?.oid;
    return typeof oid === 'number' || typeof oid === 'string' ? String(oid) : null;
  });
}

function amountOf(text: string): bigint | null {
  try {
    return parseAmount(text);
  } catch {
    return null;
  }
}
const placesOf = (text: string) => text.split('.')[1]?.length ?? 0;

function touchOf(answer: unknown): [string | null, string | null] {
  const levels = isRecord(answer) && Array.isArray(answer.levels) ? answer.levels : [];
  const px = (side: unknown) => {
    const top: unknown = Array.isArray(side) ? side[0] : undefined;
    return isRecord(top) && typeof top.px === 'string' ? top.px : null;
  };
  return [px(levels[0]), px(levels[1])];
}

function samePricing(p: { current: string; recorded: string; served: string; earlier: string }): boolean {
  const [c, r, s, t] = [p.current, p.recorded, p.served, p.earlier].map(amountOf);
  if (c == null || r == null || s == null || t == null || s === t || t <= 0n) return false;
  const unit = 10n ** BigInt(Math.max(0, DECIMALS - Math.max(placesOf(p.current), placesOf(p.recorded))));
  const gap = c * t - r * s;
  return (gap < 0n ? -gap : gap) <= unit * t;
}

function swapNumbers(value: unknown, swap: (n: number) => number): unknown {
  if (typeof value === 'number') return swap(value);
  if (Array.isArray(value)) return value.map((v) => swapNumbers(v, swap));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swapNumbers(v, swap)]));
  return value;
}

function addressesIn(value: unknown, into: Set<string>): void {
  if (typeof value === 'string' && ADDRESS_RE.test(value)) into.add(value.toLowerCase());
  else if (Array.isArray(value)) value.forEach((v) => addressesIn(v, into));
  else if (isRecord(value)) Object.values(value).forEach((v) => addressesIn(v, into));
}

function cloidsIn(value: unknown, into: Set<string>, key: string | null = null): void {
  if (typeof value === 'string' && (CLOID_RE.test(value) || (key === 'agentAddress' && ADDRESS_RE.test(value))))
    into.add(value.toLowerCase());
  else if (Array.isArray(value)) value.forEach((v) => cloidsIn(v, into));
  else if (isRecord(value)) Object.entries(value).forEach(([k, v]) => cloidsIn(v, into, k));
}

interface SignedAt {
  readonly recorded: number;
  readonly now: number;
}

const STAMP_KEYS = new Set(['time', 'timestamp', 'statusTimestamp']);

const nonceOf = (request: unknown): number | null => (isRecord(request) && typeof request.nonce === 'number' ? request.nonce : null);

// External: Hyperliquid stamps a fill or an order after the millisecond nonce of the write that made it.
function onThisRunsClock(value: unknown, writes: readonly SignedAt[], key: string | null = null): unknown {
  if (typeof value === 'number') {
    if (key === null || !STAMP_KEYS.has(key)) return value;
    const after = writes.findLast((w) => w.recorded <= value);
    return after ? after.now + (value - after.recorded) : value;
  }
  if (Array.isArray(value)) return value.map((v) => onThisRunsClock(v, writes));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, onThisRunsClock(v, writes, k)]));
  return value;
}

// External: an agent's validUntil is a stamp too, set when it was approved, possibly before the recording's first write.
function agentsOnThisRunsClock(answer: unknown, drift: number, paired: ReadonlyMap<number, number>): unknown {
  if (!Array.isArray(answer)) return answer;
  return answer.map((agent) =>
    isRecord(agent) && typeof agent.validUntil === 'number' && !paired.has(agent.validUntil)
      ? { ...agent, validUntil: agent.validUntil + drift }
      : agent,
  );
}

export function replayRecording(recording: HlRecording, opts: { trader?: string; now?: () => number } = {}): ReplayFetch {
  if (String(recording.label) !== 'TEST') throw new Error('hl-recorded: a recording must be labelled TEST');
  const trader = opts.trader?.toLowerCase() ?? null;
  if (recording.trader === TRADER && (trader === null || !ADDRESS_RE.test(trader)))
    throw new Error('hl-recorded: this recording is made for <trader>; replaying it needs the trader address the run signs as');
  const hide = (v: unknown) => (recording.trader === TRADER && trader ? hideTrader(v, trader) : v);
  const show = (v: unknown) => (recording.trader === TRADER && trader ? showTrader(v, trader) : v);
  const reads = new Map<string, { epoch: number; call: HlRecordedCall }[]>();
  const writes: { key: string; unpriced: string; call: HlRecordedCall }[] = [];
  const books = new Set<string>();
  const servedBook = new Map<string, HlRecordedCall>();
  const movedPrices = new Map<string, string>();
  const journeyReads = new Map<string, { epoch: number; call: HlRecordedCall }[]>();
  const journeyAsked = new Map<string, number>();
  const servedIn = new Map<string, { epoch: number; call: HlRecordedCall }[]>();
  const seen = new Set<string>();
  const named = new Set<string>();
  for (const call of recording.calls) {
    addressesIn(call.request, named);
    const pairedAs = (c: string) => (seen.has(c) ? c : undefined);
    const key = requestKey(call.path, call.request, pairedAs);
    if (call.path === '/exchange') {
      writes.push({ key, unpriced: requestKey(call.path, withoutPrices(call.request), pairedAs), call });
      cloidsIn(call.request, seen);
    } else {
      const list = reads.get(key) ?? [];
      list.push({ epoch: writes.length, call });
      reads.set(key, list);
      if (call.journey) journeyReads.set(key, [...(journeyReads.get(key) ?? []), { epoch: writes.length, call }]);
      if (isRecord(call.request) && call.request.type === 'l2Book') books.add(key);
    }
  }
  const toCurrent = new Map<string, string>();
  const toRecorded = new Map<string, string>();
  const expiryNow = new Map<number, number>();
  const signedAt: SignedAt[] = [];
  const replayTimeBySnapshot = new Map<string, number>();
  const clock = opts.now ?? Date.now;
  const misses: ReplayMiss[] = [];
  const earlier = new Set<string>();
  const sentCloids = new Set<string>();
  const askedBeforeSent = new Map<ReplayMiss, string>();
  let started = false;
  let epoch = 0;
  const repriced = (request: unknown, next: (typeof writes)[number]): boolean => {
    const now = orderPrices(request);
    const then = orderPrices(next.call.request);
    if (now === null || then === null || now.length !== then.length) return false;
    if (requestKey('/exchange', withoutPrices(request), (c) => toRecorded.get(c)) !== next.unpriced) return false;
    return now.every((price, i) => {
      const recorded = then[i];
      if (recorded === undefined) return false;
      if (price === recorded) return true;
      const stands = (served: HlRecordedCall, earlier: HlRecordedCall) => {
        const touchNow = touchOf(served.answer);
        const touchThen = touchOf(earlier.answer);
        return ([0, 1] as const).some((side) => {
          const s = touchNow[side];
          const t = touchThen[side];
          return s !== null && t !== null && samePricing({ current: price, recorded, served: s, earlier: t });
        });
      };
      for (const book of books) {
        const entries = reads.get(book) ?? [];
        const last = servedBook.get(book);
        if (last && entries.some((e) => (e.epoch === epoch || e.epoch === epoch - 1) && stands(last, e.call))) return true;
        for (const served of servedIn.get(book) ?? [])
          if (entries.some((e) => e.epoch === served.epoch && stands(served.call, e.call))) return true;
      }
      return false;
    });
  };
  const replay = async (input: string, init: { body: string }) => {
    const path = pathOf(input);
    const parsed: unknown = JSON.parse(init.body);
    const request = hide(parsed);
    const key = requestKey(path, request, (c) => toRecorded.get(c));
    const user = isRecord(request) && typeof request.user === 'string' ? request.user.toLowerCase() : null;
    if (path === '/exchange' || user === TRADER) started = true;
    if (!started && user !== null && ADDRESS_RE.test(user)) earlier.add(user);
    let found: HlRecordedCall | null = null;
    if (path === '/exchange') {
      cloidsIn(request, sentCloids);
      const next = writes[epoch];
      if (next && (next.key === key || repriced(request, next))) {
        const pairs = new Map<string, string>();
        pairCloids(next.call.request, request, { ids: pairs, expiries: expiryNow });
        for (const [recorded, current] of pairs) {
          toCurrent.set(recorded, current);
          toRecorded.set(current, recorded);
        }
        for (const [miss, cloid] of askedBeforeSent) {
          if (!toRecorded.has(cloid)) continue;
          misses.splice(misses.indexOf(miss), 1);
          askedBeforeSent.delete(miss);
        }
        const [recordedNonce, sentNonce] = [nonceOf(next.call.request), nonceOf(request)];
        if (recordedNonce !== null && sentNonce !== null) signedAt.push({ recorded: recordedNonce, now: sentNonce });
        const sentOrders = ordersOf(request);
        const oids = answeredOids(next.call.answer);
        ordersOf(next.call.request).forEach((was, i) => {
          const ids = [...(was.cloid ? [`cloid:${was.cloid}`] : []), ...(oids[i] ? [`oid:${oids[i]}`] : [])];
          was.prices.forEach(([field, price], j) => {
            const now = sentOrders[i]?.prices[j]?.[1];
            const recorded = amountOf(price);
            if (now === undefined || now === price || recorded === null) return;
            for (const id of ids) movedPrices.set(movedKey(id, answerField(field), recorded), now);
          });
        });
        epoch += 1;
        found = next.call;
      }
    } else {
      const asked = isJourneyRead() ? (journeyAsked.get(key) ?? 0) : null;
      const own = asked === null ? undefined : journeyReads.get(key)?.[asked];
      if (asked !== null) journeyAsked.set(key, asked + 1);
      if (own && own.epoch <= epoch) found = own.call;
      else for (const entry of reads.get(key) ?? []) if (entry.epoch <= epoch) found = entry.call;
      const served = found;
      if (served && books.has(key)) {
        servedBook.set(key, served);
        const list = servedIn.get(key) ?? [];
        if (!list.some((e) => e.epoch === epoch && e.call === served)) list.push({ epoch, call: served });
        servedIn.set(key, list);
      }
    }
    if (!found) {
      const otherAccount = user !== null && earlier.has(user) && !named.has(user);
      const miss = { path, epoch, key, otherAccount };
      misses.push(miss);
      const cloid = user === TRADER && isRecord(request) && request.type === 'orderStatus' ? String(request.oid).toLowerCase() : '';
      if (CLOID_RE.test(cloid) && !sentCloids.has(cloid)) {
        askedBeforeSent.set(miss, cloid);
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'unknownOid' }) };
      }
      throw new NotRecordedError(path, request);
    }
    const type = isRecord(request) ? request.type : undefined;
    const drift = () => {
      const last = signedAt.at(-1);
      if (last) return last.now - last.recorded;
      const next = writes[epoch];
      const recordedNonce = next ? nonceOf(next.call.request) : null;
      return recordedNonce === null ? 0 : clock() - recordedNonce;
    };
    let stamped = found.answer;
    if (type === 'extraAgents') stamped = agentsOnThisRunsClock(stamped, drift(), expiryNow);
    if (type === 'l2Book' && isRecord(stamped) && typeof stamped.time === 'number') {
      const snapshot = `${key}:${stamped.time}`;
      const time = replayTimeBySnapshot.get(snapshot) ?? stamped.time + drift();
      replayTimeBySnapshot.set(snapshot, time);
      stamped = { ...stamped, time };
    }
    const swapped = swapNumbers(
      swapStrings(swapOrderPrices(stamped, movedPrices), (s) =>
        CLOID_RE.test(s) || ADDRESS_RE.test(s) ? (toCurrent.get(s.toLowerCase()) ?? s) : s,
      ),
      (n) => expiryNow.get(n) ?? n,
    );
    const timed =
      type === 'clearinghouseState' && isRecord(swapped) && typeof swapped.time === 'number'
        ? { ...swapped, time: clock() }
        : user === TRADER
          ? onThisRunsClock(swapped, signedAt)
          : swapped;
    return answer({ ...found, answer: show(timed) });
  };
  const replaying: ReplayFetch = Object.assign(replay, { misses });
  return replaying;
}

export type RecordingFetch = FetchLike & { readonly streamed: (request: unknown, text: string) => void };

export function recordingFetch(inner: FetchLike, into: HlRecordedCall[]): RecordingFetch {
  let writing = 0;
  let held: HlRecordedCall[] = [];
  const settle = () => {
    if (writing > 0 || held.length === 0) return;
    into.push(...held);
    held = [];
  };
  const fetch: FetchLike = async (input, init) => {
    const path = pathOf(input);
    const write = path === '/exchange';
    if (write) writing += 1;
    const journey = !write && isJourneyRead();
    let call: HlRecordedCall;
    let res: Awaited<ReturnType<FetchLike>>;
    let text: string;
    try {
      res = await inner(input, init);
      text = await res.text();
      call = { path, request: JSON.parse(init.body), status: res.status, answer: JSON.parse(text), source: 'testnet' };
      if (journey) call = { ...call, journey: true };
    } catch (err) {
      if (write) writing -= 1;
      settle();
      throw err;
    }
    if (write) {
      writing -= 1;
      into.push(call);
    } else if (writing > 0) held.push(call);
    else into.push(call);
    settle();
    return { ok: res.ok, status: res.status, text: async () => text };
  };
  const streamed = (request: unknown, text: string) => {
    const call: HlRecordedCall = { path: '/info', request, status: 200, answer: JSON.parse(text), source: 'testnet' };
    if (writing > 0) held.push(call);
    else into.push(call);
  };
  return Object.assign(fetch, { streamed });
}

function dedupeRecordedCalls(calls: readonly HlRecordedCall[]): HlRecordedCall[] {
  const seen = new Set<string>();
  let epoch = 0;
  const tagged = calls.map((call, index) => {
    const key = requestKey(call.path, call.request, (c) => (seen.has(c) ? c : undefined));
    if (call.path === '/exchange') {
      const entry = { index, epoch, kind: 'write' as const, key, call };
      cloidsIn(call.request, seen);
      epoch += 1;
      return entry;
    }
    const rtype = isRecord(call.request) ? call.request.type : undefined;
    const kind = call.journey === true ? ('journey' as const) : rtype === 'l2Book' ? ('book' as const) : ('read' as const);
    return { index, epoch, kind, key, call };
  });
  const lastRead = new Map<string, number>();
  const lastBook = new Map<string, number>();
  for (const t of tagged) {
    if (t.kind === 'read') lastRead.set(`${t.epoch}\0${t.key}`, t.index);
    else if (t.kind === 'book') lastBook.set(`${t.epoch}\0${t.key}\0${canonicalJson(t.call.answer)}`, t.index);
  }
  const prevSig = new Map<string, string>();
  const out: HlRecordedCall[] = [];
  for (const t of tagged) {
    if (t.kind === 'write' || t.kind === 'journey') {
      out.push(t.call);
    } else if (t.kind === 'book') {
      if (lastBook.get(`${t.epoch}\0${t.key}\0${canonicalJson(t.call.answer)}`) === t.index) out.push(t.call);
    } else if (lastRead.get(`${t.epoch}\0${t.key}`) === t.index) {
      const sig = canonicalJson([t.call.status, t.call.source, t.call.answer]);
      if (prevSig.get(t.key) !== sig) {
        prevSig.set(t.key, sig);
        out.push(t.call);
      }
    }
  }
  return out;
}

export function traderRecording(calls: readonly HlRecordedCall[], trader: string, note: string): HlRecording {
  if (!ADDRESS_RE.test(trader)) throw new Error(`hl-recorded: the trader must be an address, got ${JSON.stringify(trader)}`);
  const unsigned = (request: unknown) =>
    isRecord(request) ? Object.fromEntries(Object.entries(request).filter(([k]) => k !== 'signature')) : request;
  const cleaned = calls.map((c) => ({
    ...c,
    request: hideTrader(unsigned(c.request), trader),
    answer: hideTrader(c.answer, trader),
  }));
  return {
    label: 'TEST',
    note,
    trader: TRADER,
    calls: dedupeRecordedCalls(onlyWhatTheRunReads(cleaned)),
  };
}

const LISTINGS = new Set(['meta', 'metaAndAssetCtxs', 'spotMeta', 'spotMetaAndAssetCtxs', 'perpDexs', 'predictedFundings']);

const HISTORIES = new Set(['historicalOrders', 'userFillsByTime', 'userTwapSliceFillsByTime']);

const HISTORY_KEPT_MS = 12 * 3_600_000;
const CANDLES_KEPT = 120;

const typeOf = (request: unknown): unknown => (isRecord(request) ? request.type : undefined);

const rowsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const isNamed = (value: unknown, names: ReadonlySet<unknown>, key = 'name') => isRecord(value) && names.has(value[key]);

const isTree = (value: unknown) => isRecord(value) || Array.isArray(value);

const addTo = (set: Set<unknown>, values: readonly unknown[]) => values.forEach((v) => set.add(v));

function valuesUnder(keys: readonly string[], value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value.flatMap((v) => valuesUnder(keys, v));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => (isTree(v) ? valuesUnder(keys, v) : keys.includes(k) ? [v] : []));
}

export function onlyWhatTheRunReads(calls: readonly HlRecordedCall[], alsoRead: readonly string[] = []): HlRecordedCall[] {
  const coins = new Set<unknown>(alsoRead);
  const held = new Set<unknown>();
  const assets = new Set<unknown>();
  const dexs = new Set<unknown>();
  for (const { request, answer } of calls) {
    const type = typeOf(request);
    addTo(coins, valuesUnder(['coin'], request));
    addTo(dexs, valuesUnder(['dex'], request));
    if (isRecord(request)) addTo(assets, valuesUnder(['a', 'asset'], request.action));
    if (type === 'spotClearinghouseState') addTo(held, valuesUnder(['token'], answer));
    else if (type === 'referral') rowsOf(isRecord(answer) ? answer.tokenToState : null).forEach((row) => held.add(rowsOf(row)[0]));
    else if (!LISTINGS.has(String(type))) addTo(coins, valuesUnder(['coin'], answer));
  }
  const at = (row: unknown): number => {
    const time = isRecord(row) ? (row.statusTimestamp ?? row.time ?? (isRecord(row.fill) ? row.fill.time : null)) : null;
    return typeof time === 'number' ? time : 0;
  };
  const histories = calls.filter((c) => HISTORIES.has(String(typeOf(c.request)))).flatMap((c) => rowsOf(c.answer));
  const historyFrom = histories.reduce<number>((latest, row) => Math.max(latest, at(row)), 0) - HISTORY_KEPT_MS;
  const perps = (both: unknown, dex: unknown): unknown => {
    const [meta, ctxs] = Array.isArray(both) ? both : [both, null];
    if (!isRecord(meta) || !Array.isArray(meta.universe)) return both;
    const last = meta.universe.findLastIndex((u, i) => isNamed(u, coins) || (dex === undefined && assets.has(i)));
    const kept = { ...meta, universe: meta.universe.slice(0, last + 1) };
    return Array.isArray(both) ? [kept, rowsOf(ctxs).slice(0, last + 1), ...both.slice(2)] : kept;
  };
  const spot = (both: unknown): unknown => {
    const [meta, ctxs] = Array.isArray(both) ? both : [both, null];
    if (!isRecord(meta) || !Array.isArray(meta.universe) || !Array.isArray(meta.tokens)) return both;
    const universe = meta.universe.filter((u) => isNamed(u, coins) || (isRecord(u) && assets.has(10_000 + Number(u.index))));
    const pairs = new Set<unknown>(universe.map((u) => (isRecord(u) ? u.name : null)));
    const inPairs = new Set<unknown>(universe.flatMap((u) => (isRecord(u) ? rowsOf(u.tokens) : [])));
    const tokens = meta.tokens
      .filter((t) => isNamed(t, inPairs, 'index') || isNamed(t, held, 'index'))
      .map((t) => (isRecord(t) ? Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'tokenId')) : t));
    const kept = { ...meta, universe, tokens };
    return Array.isArray(both) ? [kept, rowsOf(ctxs).filter((c) => isNamed(c, pairs, 'coin')), ...both.slice(2)] : kept;
  };
  const trimmed = (request: unknown, answer: unknown): unknown => {
    switch (typeOf(request)) {
      case 'meta':
      case 'metaAndAssetCtxs':
        return perps(answer, isRecord(request) ? request.dex : undefined);
      case 'spotMeta':
      case 'spotMetaAndAssetCtxs':
        return spot(answer);
      case 'predictedFundings':
        return Array.isArray(answer) ? answer.filter((row) => coins.has(rowsOf(row)[0])) : answer;
      case 'perpDexs': {
        if (!Array.isArray(answer)) return answer;
        const last = answer.findLastIndex((d) => isNamed(d, dexs));
        return answer.slice(0, last + 1).map((d) => (isNamed(d, dexs) ? d : null));
      }
      case 'historicalOrders':
      case 'userFillsByTime':
      case 'userTwapSliceFillsByTime':
        return Array.isArray(answer) ? answer.filter((row) => at(row) >= historyFrom) : answer;
      case 'candleSnapshot':
        return Array.isArray(answer) ? answer.slice(-CANDLES_KEPT) : answer;
      default:
        return answer;
    }
  };
  return calls.map((c) => ({ ...c, answer: trimmed(c.request, c.answer) }));
}
