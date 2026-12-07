import { isRecord } from '@intafaced/contracts/guards';
import { DECIMALS, parseAmount } from '@intafaced/ledger-client/money';
import type { FetchLike } from './core.js';
import { isJourneyRead } from './journey-read.js';

/**
 * RECORDED ANSWERS (`hl-recorded`): the Hyperliquid test network's answers kept in a file and played back, so the venue
 * runs with no network at all (CI, a stack with no outside access). Every figure in a recording is TEST.
 *
 * A recording is the list of calls the adapter made: the path (`/info` or `/exchange`), the exact request body, and the
 * HTTP status and body the venue answered. `source` says where each answer came from: `testnet` (captured from the
 * live test network by `recordingFetch`) or `documented-shape` (written by hand to the venue's documented answer, for a
 * call that needs a funded test account to capture). Nothing in a recording is ever read as a real figure.
 *
 * Playback (`replayRecording`) matches a request by its key: its path and its body, with what changes between two runs
 * of the same steps normalised out:
 *   · the trader the recording names (`trader`) is `<trader>`, and the current run's trader is written back into every
 *     answer, so a run signing with another wallet replays the same steps;
 *   · the signature is dropped; nonces, action times and read windows (`nonce`, `time`, `startTime`, `endTime`,
 *     `expiresAfter`) are `<volatile>`;
 *   · a client order id (16 bytes of hex) is the recorded one it was paired with at an earlier write, else `<cloid>`; a
 *     replayed write pairs the recorded ids with the current ones, and every later answer carries the current ids;
 *   · an approved agent (`approveAgent`'s `agentAddress`, a key made fresh each run) is paired the same way, else
 *     `<agent>`, and the expiry its name carries (`<name> valid_until <ms>`, taken from the run's clock) is `<volatile>`:
 *     a replayed approval pairs the recorded address and expiry with the current ones, so the agent list answered
 *     after it names this run's agent, valid until this run's expiry.
 * Writes order time: each read belongs to its epoch, the number of writes recorded before it. A read answers the last
 * recorded answer to its key at the latest epoch not after the current one, so reads may come in any order and number
 * (the service's and a journey's own), and a poll sees the state its epoch settled on. Writes answer in recorded order.
 * An order write may differ from the next recorded one in its prices alone (`repriced`): live, a price can come from a
 * book the service still kept from an earlier poll, which reached no network and so is in no recording, while the replay
 * answers the epoch's last book. Such a write is the recorded one when each price that differs stands to the book the
 * replay last answered exactly as the recorded price stood to another book recorded in this epoch or the one before
 * (within one unit in the last place shown): the same rule on the same venue's book, from the other poll. Or it stands so
 * to a book the replay answered in an earlier epoch as the recorded one to a book recorded in that same epoch: a price
 * read once and used for several orders (a journey's opening order, its take profit and stop loss) came from the book
 * of the epoch it was read in, live and in the replay alike. Once such a write is answered, the venue's later answers
 * name that order (by its client id or order id, never another order at the same price) by the price the replay sent
 * (`limitPx`, `triggerPx`), as they name it by the client id it sent.
 * A journey's own read (`journeyRead`, journey-read.ts) is recorded as the journey's (`journey`), and replayed as the
 * answer it got live: the replay's nth such read of a key answers the nth recorded one, when that one was recorded at or
 * before the current epoch; otherwise it is answered as any read is. So a journey that prices its orders from one read
 * sends the recorded prices and sizes, whichever book its epoch recorded last.
 * The trader's status lookup (`orderStatus`) of a client order id no write has sent yet answers `unknownOid`, as the venue
 * does: the app may ask after an order a moment before its submit arrives, which the live run need not have done. It stays
 * a miss until the recorded write with that id arrives, so a lookup of an id the run never sends still fails the run.
 * A request with no answer is never sent on and never given another request's answer: the fetch throws
 * `NotRecordedError` (the adapter reads it as the venue down, or a submit's answer lost) and the request is kept in the
 * replay's `misses`, so a run can fail on it by name.
 */

export type HlRecordedPath = '/info' | '/exchange';

export interface HlRecordedCall {
  readonly path: HlRecordedPath;
  readonly request: unknown;
  readonly status: number;
  readonly answer: unknown;
  readonly source: 'testnet' | 'documented-shape';
  /** The answer a journey's own read got (`journeyRead`); absent for every other call. */
  readonly journey?: true;
}

export interface HlRecording {
  readonly label: 'TEST';
  readonly note: string;
  /**
   * The trader the recording was made for, when its requests and answers name it as `<trader>` (a live run records it so:
   * the address only, never a key). Absent, the recording names its addresses as they were.
   */
  readonly trader?: '<trader>';
  readonly calls: readonly HlRecordedCall[];
}

/** Thrown by a replaying fetch for a request the recording has no answer for. */
export class NotRecordedError extends Error {
  constructor(path: string, request: unknown) {
    super(`hl-recorded: no recorded answer for ${path} ${JSON.stringify(request).slice(0, 200)}`);
    this.name = 'NotRecordedError';
  }
}

/** The same JSON with every object's keys in order, so two bodies that differ only in key order compare equal. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** A recording read from its file, checked: labelled TEST, and every call a path, a request, a status and an answer. */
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
/** An agent name's expiry, as the venue reads it (venue.ts EXPIRY_IN_NAME). */
const AGENT_EXPIRY_RE = /^(.*) valid_until (\d+)$/;

/**
 * One request a replay had no answer for: its path, the epoch it came in and its key. `otherAccount` is true only when
 * the request is about an account (`user`) that is neither the run's trader nor any address the recording names, and
 * that the replay was already asked about before the run's trader or any write came in: an account the stack held
 * before this run did anything, so none of its steps can have made it. It is refused like any miss. An address first
 * asked about once the run has started is never another account's, whatever it is.
 */
export interface ReplayMiss {
  readonly path: HlRecordedPath;
  readonly epoch: number;
  readonly key: string;
  readonly otherAccount: boolean;
}

/** A replaying fetch, with every request it had no answer for. */
export type ReplayFetch = FetchLike & { readonly misses: readonly ReplayMiss[] };

/** Every string in `value` through `swap`. */
function swapStrings(value: unknown, swap: (s: string) => string): unknown {
  if (typeof value === 'string') return swap(value);
  if (Array.isArray(value)) return value.map((v) => swapStrings(v, swap));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swapStrings(v, swap)]));
  return value;
}

/** `trader` written as `<trader>`, as a recording keeps it. */
export function hideTrader(value: unknown, trader: string): unknown {
  const t = trader.toLowerCase();
  return swapStrings(value, (s) => (s.toLowerCase() === t ? TRADER : s));
}

/** `<trader>` written back as `trader`. */
function showTrader(value: unknown, trader: string): unknown {
  return swapStrings(value, (s) => (s === TRADER ? trader : s));
}

/** The key a request is matched by (the module comment): `pairedAs` names a client order id already paired. */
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

/** What a replayed write pairs: each recorded id or agent with the current one, and each agent expiry. */
interface Pairs {
  readonly ids: Map<string, string>;
  readonly expiries: Map<number, number>;
}

/** Each client order id and approved agent in `recorded` paired with the one at the same place in `current`. */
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

/** An order write's prices (`p`, `triggerPx`) in order, or null when `request` is no order write. */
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

/** `request` with each order price as `<price>`: what two writes that differ only in their prices share. */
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

/** The venue's order-price fields in its answers (an open order's, a status's, a history entry's). */
const ANSWER_PRICE_KEYS = new Set(['limitPx', 'triggerPx']);

/** A write's order field as the venue's answers name it: `p` is the order's `limitPx`. */
const answerField = (k: string) => (k === 'p' ? 'limitPx' : k);

/**
 * Where a repriced order's sent price goes in the venue's answers: by the order (its recorded client id `cloid:<id>` or
 * order id `oid:<n>`), the answer field, and the recorded price's scaled value.
 */
const movedKey = (order: string, field: string, recorded: bigint) => `${order} ${field} ${recorded}`;

/** The ids an order in a venue answer is named by (`cloid`, `oid`), as `movedKey` keys them. */
function orderIdsOf(value: Record<string, unknown>): string[] {
  const ids: string[] = [];
  if (typeof value.cloid === 'string') ids.push(`cloid:${value.cloid.toLowerCase()}`);
  if (typeof value.oid === 'number' || typeof value.oid === 'string') ids.push(`oid:${String(value.oid)}`);
  return ids;
}

/**
 * `value` with each price the replay sent in place of a recorded one swapped in, on the order it was sent for only
 * (`moved`, by `movedKey`): another order at the same recorded price keeps its own.
 */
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

/** Each order of an order write, in order: its prices by field (`p`, `triggerPx`) and its client id when it has one. */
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

/** The order id the venue answered each order of a write with (`statuses[i].resting.oid` or `.filled.oid`), or null. */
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

/** A plain decimal string as the scaled bigint (`parseAmount`), or null when it is none. */
function amountOf(text: string): bigint | null {
  try {
    return parseAmount(text);
  } catch {
    return null;
  }
}
/** How many decimal places a decimal string shows. */
const placesOf = (text: string) => text.split('.')[1]?.length ?? 0;

/** A book answer's best bid and best ask (`levels[0][0].px`, `levels[1][0].px`), each null when absent. */
function touchOf(answer: unknown): [string | null, string | null] {
  const levels = isRecord(answer) && Array.isArray(answer.levels) ? answer.levels : [];
  const px = (side: unknown) => {
    const top: unknown = Array.isArray(side) ? side[0] : undefined;
    return isRecord(top) && typeof top.px === 'string' ? top.px : null;
  };
  return [px(levels[0]), px(levels[1])];
}

/**
 * Whether the price `current` stands to the touch `served` as `recorded` stood to the touch `earlier`: current × earlier
 * equals recorded × served within one unit in the last place either price shows, times `earlier`. A touch that did not
 * move proves nothing here, so it never matches: the price must then be the recorded one exactly.
 */
function samePricing(p: { current: string; recorded: string; served: string; earlier: string }): boolean {
  const [c, r, s, t] = [p.current, p.recorded, p.served, p.earlier].map(amountOf);
  if (c == null || r == null || s == null || t == null || s === t || t <= 0n) return false;
  const unit = 10n ** BigInt(Math.max(0, DECIMALS - Math.max(placesOf(p.current), placesOf(p.recorded))));
  const gap = c * t - r * s;
  return (gap < 0n ? -gap : gap) <= unit * t;
}

/** Every number in `value` through `swap`. */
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

/** Each client order id and approved agent address in `value`: what a write pairs. */
function cloidsIn(value: unknown, into: Set<string>, key: string | null = null): void {
  if (typeof value === 'string' && (CLOID_RE.test(value) || (key === 'agentAddress' && ADDRESS_RE.test(value))))
    into.add(value.toLowerCase());
  else if (Array.isArray(value)) value.forEach((v) => cloidsIn(v, into));
  else if (isRecord(value)) Object.entries(value).forEach(([k, v]) => cloidsIn(v, into, k));
}

/**
 * A fetch that answers from a recording (the rules above) and never reaches a network. `trader` is the address the run
 * signs as; it must be given for a recording made for `<trader>`.
 */
export function replayRecording(recording: HlRecording, opts: { trader?: string } = {}): ReplayFetch {
  if (String(recording.label) !== 'TEST') throw new Error('hl-recorded: a recording must be labelled TEST');
  const trader = opts.trader?.toLowerCase() ?? null;
  if (recording.trader === TRADER && (trader === null || !ADDRESS_RE.test(trader)))
    throw new Error('hl-recorded: this recording is made for <trader>; replaying it needs the trader address the run signs as');
  const hide = (v: unknown) => (recording.trader === TRADER && trader ? hideTrader(v, trader) : v);
  const show = (v: unknown) => (recording.trader === TRADER && trader ? showTrader(v, trader) : v);
  const reads = new Map<string, { epoch: number; call: HlRecordedCall }[]>();
  const writes: { key: string; unpriced: string; call: HlRecordedCall }[] = [];
  /** The read keys that are a market's book (`l2Book`), and the book each was last answered with. */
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
  const misses: ReplayMiss[] = [];
  /** Addresses asked about before the run's trader or any write came in: the stack's, not this run's. */
  const earlier = new Set<string>();
  const sentCloids = new Set<string>();
  const askedBeforeSent = new Map<ReplayMiss, string>();
  let started = false;
  let epoch = 0;
  /**
   * Whether `request` is the next recorded write `next` with only its prices moved, each priced from the book the replay
   * last answered as the recorded one was from another book recorded in this epoch or the one before, or from a book it
   * answered in an earlier epoch as the recorded one was from a book recorded in that epoch (the module comment).
   */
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
    const swapped = swapNumbers(
      swapStrings(swapOrderPrices(found.answer, movedPrices), (s) =>
        CLOID_RE.test(s) || ADDRESS_RE.test(s) ? (toCurrent.get(s.toLowerCase()) ?? s) : s,
      ),
      (n) => expiryNow.get(n) ?? n,
    );
    return answer({ ...found, answer: show(swapped) });
  };
  const replaying: ReplayFetch = Object.assign(replay, { misses });
  return replaying;
}

/**
 * A fetch that passes each call to `inner` (the live test network) and appends what it answered to `into`. A read that
 * comes back while a write is still in flight may already show that write (the venue applied it before its answer
 * reached us), so it is kept after the writes in flight, never before them: otherwise a replay answers the write's effect
 * at an epoch before the write is sent, and a check for what already rests finds the order about to be placed.
 */
export function recordingFetch(inner: FetchLike, into: HlRecordedCall[]): FetchLike {
  let writing = 0;
  let held: HlRecordedCall[] = [];
  const settle = () => {
    if (writing > 0 || held.length === 0) return;
    into.push(...held);
    held = [];
  };
  return async (input, init) => {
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
      // A write that got no answer: what came back during it is kept, after it would have been.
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
}

/**
 * What a live run's calls are kept as (`hl-testnet` with a recording named): each request without its signature, and the
 * trader as `<trader>` everywhere, so a run signing with another wallet replays it. The address only: never a key.
 */
export function traderRecording(calls: readonly HlRecordedCall[], trader: string, note: string): HlRecording {
  if (!ADDRESS_RE.test(trader)) throw new Error(`hl-recorded: the trader must be an address, got ${JSON.stringify(trader)}`);
  const unsigned = (request: unknown) =>
    isRecord(request) ? Object.fromEntries(Object.entries(request).filter(([k]) => k !== 'signature')) : request;
  return {
    label: 'TEST',
    note,
    trader: TRADER,
    calls: calls.map((c) => ({
      ...c,
      request: hideTrader(unsigned(c.request), trader),
      answer: hideTrader(withoutTokenIds(c.request, c.answer), trader),
    })),
  };
}

/**
 * A spot listing's answer without each token's `tokenId`, as scripts/record-order.ts keeps it: the adapter never reads it,
 * and a 32-hex id reads to a secret scanner as a key (Gitleaks finds one per token). `spotMeta` answers
 * `{ tokens }`, `spotMetaAndAssetCtxs` answers `[{ tokens }, ctxs]`; every other answer is kept as it is.
 */
function withoutTokenIds(request: unknown, answer: unknown): unknown {
  const type = isRecord(request) ? request.type : undefined;
  const strip = (meta: unknown) =>
    isRecord(meta) && Array.isArray(meta.tokens)
      ? {
          ...meta,
          tokens: meta.tokens.map((t) => (isRecord(t) ? Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'tokenId')) : t)),
        }
      : meta;
  if (type === 'spotMeta') return strip(answer);
  if (type === 'spotMetaAndAssetCtxs' && Array.isArray(answer)) return [strip(answer[0]), ...answer.slice(1)];
  return answer;
}
