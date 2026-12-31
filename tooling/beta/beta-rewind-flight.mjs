import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { assertZeroLeaks, classifyHttpPath, scrubRoute } from './beta-rewind-scrub.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(HERE, '..', '..');
const SHA256_RE = /^[0-9a-f]{64}$/i;

function resolveMainCheckoutRoot(repoRoot = DEFAULT_REPO_ROOT) {
  const fromEnv = typeof process.env.INTAFACED_REPO_ROOT === 'string' ? process.env.INTAFACED_REPO_ROOT.trim() : '';
  if (fromEnv) return path.resolve(fromEnv);
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    if (common && path.basename(common) === '.git') return path.dirname(common);
  } catch {
    // not inside a git worktree
  }
  return path.resolve(repoRoot);
}

export const DEFAULT_MAX_FULL_SESSION_MS = 10 * 60_000;
export const DEFAULT_SLICE_WINDOW_MS = 90_000;
export const DROPPED_BY_PERTURBATION = 'dropped_by_perturbation';

export class FlightScheduleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FlightScheduleError';
    this.code = code;
  }
}

function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMergeJson(base, patch) {
  const out = { ...base };
  for (const [key, nextVal] of Object.entries(patch)) {
    const prevVal = out[key];
    if (isJsonObject(prevVal) && isJsonObject(nextVal)) {
      out[key] = deepMergeJson(prevVal, nextVal);
    } else {
      out[key] = nextVal;
    }
  }
  return out;
}

function withSeqAndTime(event, seq, tMs) {
  return { ...event, seq, tMs };
}

function withShiftedTime(event, cutoffMs) {
  const tMs = Math.max(0, event.tMs - cutoffMs);
  if (event.kind === 'ui.hold') {
    return {
      ...event,
      tMs,
      downMs: Math.max(0, event.downMs - cutoffMs),
      upMs: Math.max(0, event.upMs - cutoffMs),
      ...(Number.isFinite(event.peakAtMs) ? { peakAtMs: Math.max(0, event.peakAtMs - cutoffMs) } : {}),
    };
  }
  return { ...event, tMs };
}

/**
 * Zero-dependency JS fallback matching `packages/venue-practice/src/replay/flight/schedule.ts`.
 */
export function normalizeTapeFallback(tape) {
  if (!tape || tape.version !== 1) {
    throw new FlightScheduleError('invalid_tape', `unsupported flight tape version: ${String(tape?.version)}`);
  }
  if (!Number.isFinite(tape.startedAtMs)) {
    throw new FlightScheduleError('invalid_tape', 'flight tape startedAtMs must be a finite timestamp');
  }
  const seen = new Set();
  for (const event of tape.events) {
    if (!Number.isSafeInteger(event.seq) || event.seq < 0) {
      throw new FlightScheduleError('invalid_tape', `event seq must be a non-negative integer, got ${String(event.seq)}`);
    }
    if (!Number.isFinite(event.tMs) || event.tMs < 0) {
      throw new FlightScheduleError('invalid_tape', `event ${event.seq} tMs must be a non-negative finite number`);
    }
    if (seen.has(event.seq)) {
      throw new FlightScheduleError('duplicate_seq', `duplicate event seq ${event.seq} in flight tape ${tape.sessionId}`);
    }
    seen.add(event.seq);
  }

  const blobs = tape.blobs;
  const sorted = [...tape.events].sort((a, b) => a.seq - b.seq);
  const hydrated = sorted.map((event) => {
    if (event.kind === 'http.body' && event.body === undefined && event.bodyRef && blobs && Object.hasOwn(blobs, event.bodyRef)) {
      return { ...event, body: blobs[event.bodyRef] };
    }
    return event;
  });

  return { ...tape, events: hydrated };
}

function applySwap(events, seqA, seqB) {
  const indexA = events.findIndex((e) => e.seq === seqA);
  if (indexA < 0) throw new FlightScheduleError('missing_seq', `cannot swap: event seq ${seqA} does not exist`);
  const indexB = events.findIndex((e) => e.seq === seqB);
  if (indexB < 0) throw new FlightScheduleError('missing_seq', `cannot swap: event seq ${seqB} does not exist`);
  if (indexA === indexB) return [...events];

  const eventA = events[indexA];
  const eventB = events[indexB];
  const next = [...events];
  next[indexA] = withSeqAndTime(eventA, eventB.seq, eventB.tMs);
  next[indexB] = withSeqAndTime(eventB, eventA.seq, eventA.tMs);
  return next.sort((a, b) => a.seq - b.seq);
}

function applyDelay(events, seq, deltaMs) {
  if (!Number.isFinite(deltaMs)) {
    throw new FlightScheduleError('invalid_perturbation', `delay deltaMs must be finite, got ${String(deltaMs)}`);
  }
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot delay: event seq ${seq} does not exist`);

  const target = events[index];
  const seqSlots = events.map((e) => e.seq);
  const delayedTMs = Math.max(0, target.tMs + deltaMs);
  const tagged = events.map((event, idx) => ({
    event: idx === index ? withSeqAndTime(event, event.seq, delayedTMs) : event,
    originalSeq: event.seq,
  }));

  tagged.sort((a, b) => a.event.tMs - b.event.tMs || a.originalSeq - b.originalSeq);
  return tagged.map((entry, idx) => {
    const slot = seqSlots[idx] ?? idx + 1;
    return withSeqAndTime(entry.event, slot, entry.event.tMs);
  });
}

function applyDrop(events, seq) {
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot drop: event seq ${seq} does not exist`);

  const target = events[index];
  if (target.kind === 'http.body') {
    const next = [...events];
    next[index] = {
      kind: 'http.error',
      seq: target.seq,
      tMs: target.tMs,
      rid: target.rid,
      error: DROPPED_BY_PERTURBATION,
    };
    return next;
  }

  if (target.kind === 'http.headers') {
    const out = [];
    for (const event of events) {
      if (event.seq === target.seq) {
        out.push({
          kind: 'http.error',
          seq: target.seq,
          tMs: target.tMs,
          rid: target.rid,
          error: DROPPED_BY_PERTURBATION,
        });
        continue;
      }
      if ((event.kind === 'http.body' || event.kind === 'http.error') && event.rid === target.rid && event.seq > target.seq) {
        continue;
      }
      out.push(event);
    }
    return out;
  }

  if (target.kind === 'http.start') {
    return events.filter((event) => {
      if (event.seq === target.seq) return false;
      if ((event.kind === 'http.headers' || event.kind === 'http.body' || event.kind === 'http.error') && event.rid === target.rid) {
        return false;
      }
      return true;
    });
  }

  return events.filter((event) => event.seq !== seq);
}

function applyOverride(events, seq, patch) {
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot override: event seq ${seq} does not exist`);

  const target = events[index];
  const next = [...events];
  if (target.kind === 'http.body') {
    const mergedBody = isJsonObject(target.body) ? deepMergeJson(target.body, patch) : { ...patch };
    next[index] = {
      ...target,
      bodyRef: null,
      body: mergedBody,
    };
    return next;
  }

  if (target.kind === 'ws.in' || target.kind === 'ws.out') {
    const mergedData = isJsonObject(target.data) ? deepMergeJson(target.data, patch) : { ...patch };
    next[index] = {
      ...target,
      data: mergedData,
    };
    return next;
  }

  if (target.kind === 'ui.input') {
    const nextValue = typeof patch.value === 'string' ? patch.value : target.value;
    const nextRedacted = typeof patch.redacted === 'boolean' ? patch.redacted : target.redacted;
    const nextLength =
      typeof patch.length === 'number' && Number.isSafeInteger(patch.length) && patch.length >= 0
        ? patch.length
        : typeof patch.value === 'string'
          ? patch.value.length
          : target.length;
    next[index] = {
      ...target,
      ...(nextValue !== undefined ? { value: nextValue } : {}),
      ...(nextRedacted !== undefined ? { redacted: nextRedacted } : {}),
      length: nextLength,
    };
    return next;
  }

  throw new FlightScheduleError(
    'invalid_perturbation',
    `override perturbation is only supported on http.body, ws.in, ws.out, or ui.input (got ${target.kind} at seq ${seq})`,
  );
}

export function applyPerturbationsFallback(tape, perturbations) {
  const normalized = normalizeTapeFallback(tape);
  let events = [...normalized.events];

  for (const perturbation of perturbations) {
    switch (perturbation.kind) {
      case 'swap':
        events = applySwap(events, perturbation.seqA, perturbation.seqB);
        break;
      case 'delay':
        events = applyDelay(events, perturbation.seq, perturbation.deltaMs);
        break;
      case 'drop':
        events = applyDrop(events, perturbation.seq);
        break;
      case 'override':
        events = applyOverride(events, perturbation.seq, perturbation.patch);
        break;
      default:
        throw new FlightScheduleError('invalid_perturbation', `unknown perturbation kind: ${String(perturbation?.kind)}`);
    }
  }

  return { ...normalized, events };
}

function wsChannelKey(event) {
  if (!isJsonObject(event.data)) {
    return { key: `${event.connId}:raw`, isMarksMap: false };
  }
  const data = event.data;
  if (isJsonObject(data.marks)) {
    return { key: `${event.connId}:marks`, isMarksMap: true };
  }
  const channel = typeof data.channel === 'string' && data.channel.length > 0 ? data.channel : null;
  const type = typeof data.type === 'string' && data.type.length > 0 ? data.type : null;
  const market =
    typeof data.symbol === 'string' && data.symbol.length > 0
      ? data.symbol
      : typeof data.marketId === 'string' && data.marketId.length > 0
        ? data.marketId
        : typeof data.coin === 'string' && data.coin.length > 0
          ? data.coin
          : null;
  const tag = channel ?? type ?? 'message';
  return { key: market ? `${event.connId}:${tag}:${market}` : `${event.connId}:${tag}`, isMarksMap: false };
}

function mergeMarksFrame(prev, next) {
  if (!isJsonObject(prev.data) || !isJsonObject(next.data)) return next;
  const prevMarks = prev.data.marks;
  const nextMarks = next.data.marks;
  if (!isJsonObject(prevMarks) || !isJsonObject(nextMarks)) return next;
  if (next.data.type === 'snapshot') return next;
  return {
    ...next,
    data: {
      ...next.data,
      marks: { ...prevMarks, ...nextMarks },
    },
  };
}

export function sliceWindowFallback(tape, options = {}) {
  const normalized = normalizeTapeFallback(tape);
  const maxFullSessionMs = options.maxFullSessionMs ?? DEFAULT_MAX_FULL_SESSION_MS;
  const windowMs = options.windowMs ?? DEFAULT_SLICE_WINDOW_MS;

  if (!Number.isFinite(maxFullSessionMs) || maxFullSessionMs < 0) {
    throw new FlightScheduleError('invalid_window', `maxFullSessionMs must be non-negative, got ${String(maxFullSessionMs)}`);
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new FlightScheduleError('invalid_window', `windowMs must be positive, got ${String(windowMs)}`);
  }

  if (normalized.events.length === 0) {
    return { ...normalized, warmStart: false };
  }

  const maxEventMs = normalized.events.reduce((max, e) => (e.tMs > max ? e.tMs : max), 0);
  const targetMs = options.targetMs ?? maxEventMs;
  if (!Number.isFinite(targetMs) || targetMs < 0) {
    throw new FlightScheduleError('invalid_window', `targetMs must be non-negative, got ${String(targetMs)}`);
  }

  const cutoffMs = targetMs - windowMs;
  if (maxEventMs <= maxFullSessionMs || cutoffMs <= 0) {
    const kept = normalized.events.filter((e) => e.tMs <= targetMs);
    return { ...normalized, events: kept, warmStart: false };
  }

  let routeAtCutoff = normalized.initialRoute;
  let widthAtCutoff = normalized.viewport.width;
  let heightAtCutoff = normalized.viewport.height;
  const storageAtCutoff = { ...normalized.initialStorage };

  const startsByRid = new Map();
  const latestHttpByEndpoint = new Map();
  const openWsByConn = new Map();
  const latestWsByKey = new Map();

  for (const event of normalized.events) {
    if (event.tMs >= cutoffMs) break;
    switch (event.kind) {
      case 'http.start':
        startsByRid.set(event.rid, event);
        break;
      case 'http.body': {
        const start = startsByRid.get(event.rid);
        if (start) {
          const endpointKey = `${start.method.toUpperCase()} ${start.path}`;
          latestHttpByEndpoint.set(endpointKey, { start, body: event });
        }
        break;
      }
      case 'ws.open':
        openWsByConn.set(event.connId, event);
        break;
      case 'ws.close':
        openWsByConn.delete(event.connId);
        break;
      case 'ws.in': {
        const { key, isMarksMap } = wsChannelKey(event);
        const prev = latestWsByKey.get(key);
        latestWsByKey.set(key, prev && isMarksMap ? mergeMarksFrame(prev, event) : event);
        break;
      }
      case 'ui.nav':
        routeAtCutoff = event.route;
        break;
      case 'ui.resize':
        widthAtCutoff = event.width;
        heightAtCutoff = event.height;
        break;
      case 'ui.storage':
        if (event.area === 'local') {
          if (event.op === 'clear') {
            for (const key of Object.keys(storageAtCutoff)) delete storageAtCutoff[key];
          } else if (event.op === 'remove' && event.key !== undefined) {
            delete storageAtCutoff[event.key];
          } else if (event.op === 'set' && event.key !== undefined && event.value !== undefined) {
            storageAtCutoff[event.key] = event.value;
          }
        }
        break;
      default:
        break;
    }
  }

  const windowEvents = normalized.events.filter((e) => e.tMs >= cutoffMs && e.tMs <= targetMs);
  const emittedStartRids = new Set();
  const emittedWsOpenIds = new Set();
  const seedEvents = [];

  for (const { start, body } of latestHttpByEndpoint.values()) {
    emittedStartRids.add(start.rid);
    seedEvents.push({ ...start, tMs: 0 });
    seedEvents.push({ ...body, tMs: 0 });
  }

  for (const event of windowEvents) {
    if ((event.kind === 'http.headers' || event.kind === 'http.body' || event.kind === 'http.error') && !emittedStartRids.has(event.rid)) {
      const preStart = startsByRid.get(event.rid);
      if (preStart) {
        emittedStartRids.add(preStart.rid);
        seedEvents.push({ ...preStart, tMs: 0 });
      }
    }
  }

  const neededWsConnIds = new Set();
  for (const wsEvent of latestWsByKey.values()) neededWsConnIds.add(wsEvent.connId);
  for (const event of windowEvents) {
    if (event.kind === 'ws.in' || event.kind === 'ws.out' || event.kind === 'ws.close' || event.kind === 'ws.error') {
      neededWsConnIds.add(event.connId);
    }
  }
  for (const connId of neededWsConnIds) {
    const wsOpen = openWsByConn.get(connId);
    if (wsOpen && !emittedWsOpenIds.has(connId)) {
      emittedWsOpenIds.add(connId);
      seedEvents.push({ ...wsOpen, tMs: 0 });
    }
  }
  for (const wsEvent of latestWsByKey.values()) {
    seedEvents.push({ ...wsEvent, tMs: 0 });
  }

  const rebasedWindow = windowEvents.map((event) => withShiftedTime(event, cutoffMs));
  const combined = [...seedEvents, ...rebasedWindow].map((event, idx) => withSeqAndTime(event, idx + 1, event.tMs));

  return {
    ...normalized,
    startedAtMs: normalized.startedAtMs + cutoffMs,
    initialRoute: routeAtCutoff,
    viewport: { ...normalized.viewport, width: widthAtCutoff, height: heightAtCutoff },
    initialStorage: storageAtCutoff,
    events: combined,
    warmStart: true,
  };
}

function pushIfDifferent(out, meta, pair) {
  if (pair.recorded !== pair.replayed) {
    out.push({
      seq: meta.seq,
      index: meta.index,
      kind: 'belief',
      field: meta.field,
      recorded: pair.recorded,
      replayed: pair.replayed,
    });
  }
}

export function compareBeliefsFallback(recorded, replayed) {
  const divergences = [];
  const shared = Math.min(recorded.length, replayed.length);

  for (let i = 0; i < shared; i += 1) {
    const rec = recorded[i];
    const rep = replayed[i];
    if (!rec || !rep) continue;
    const seq = rec.seq;

    pushIfDifferent(divergences, { seq, index: i, field: 'route' }, { recorded: rec.route, replayed: rep.route });
    pushIfDifferent(divergences, { seq, index: i, field: 'product' }, { recorded: rec.product, replayed: rep.product });
    pushIfDifferent(divergences, { seq, index: i, field: 'mode' }, { recorded: rec.mode, replayed: rep.mode });
    pushIfDifferent(divergences, { seq, index: i, field: 'signedIn' }, { recorded: rec.signedIn, replayed: rep.signedIn });
    pushIfDifferent(divergences, { seq, index: i, field: 'market' }, { recorded: rec.market ?? null, replayed: rep.market ?? null });
    pushIfDifferent(
      divergences,
      { seq, index: i, field: 'ordersCount' },
      { recorded: rec.ordersCount ?? null, replayed: rep.ordersCount ?? null },
    );
    pushIfDifferent(
      divergences,
      { seq, index: i, field: 'holdsCount' },
      { recorded: rec.holdsCount ?? null, replayed: rep.holdsCount ?? null },
    );
    pushIfDifferent(divergences, { seq, index: i, field: 'copyAt' }, { recorded: rec.copyAt ?? null, replayed: rep.copyAt ?? null });

    const recQuote = rec.quote ?? null;
    const repQuote = rep.quote ?? null;
    if (recQuote === null || repQuote === null) {
      pushIfDifferent(divergences, { seq, index: i, field: 'quote' }, { recorded: recQuote, replayed: repQuote });
    } else {
      pushIfDifferent(divergences, { seq, index: i, field: 'quote.symbol' }, { recorded: recQuote.symbol, replayed: repQuote.symbol });
      pushIfDifferent(divergences, { seq, index: i, field: 'quote.mark' }, { recorded: recQuote.mark, replayed: repQuote.mark });
      pushIfDifferent(divergences, { seq, index: i, field: 'quote.bid' }, { recorded: recQuote.bid, replayed: repQuote.bid });
      pushIfDifferent(divergences, { seq, index: i, field: 'quote.ask' }, { recorded: recQuote.ask, replayed: repQuote.ask });
    }

    const recAccount = rec.account ?? null;
    const repAccount = rep.account ?? null;
    if (recAccount === null || repAccount === null) {
      pushIfDifferent(divergences, { seq, index: i, field: 'account' }, { recorded: recAccount, replayed: repAccount });
    } else {
      pushIfDifferent(
        divergences,
        { seq, index: i, field: 'account.equity' },
        { recorded: recAccount.equity, replayed: repAccount.equity },
      );
      pushIfDifferent(divergences, { seq, index: i, field: 'account.cash' }, { recorded: recAccount.cash, replayed: repAccount.cash });
      pushIfDifferent(divergences, { seq, index: i, field: 'account.free' }, { recorded: recAccount.free, replayed: repAccount.free });
    }

    const recPositions = rec.positions ?? [];
    const repPositions = rep.positions ?? [];
    if (recPositions.length !== repPositions.length) {
      divergences.push({
        seq,
        index: i,
        kind: 'belief',
        field: 'positions.length',
        recorded: recPositions.length,
        replayed: repPositions.length,
      });
    }
    const posShared = Math.min(recPositions.length, repPositions.length);
    for (let p = 0; p < posShared; p += 1) {
      const rp = recPositions[p];
      const ep = repPositions[p];
      if (!rp || !ep) continue;
      pushIfDifferent(divergences, { seq, index: i, field: `positions[${p}].symbol` }, { recorded: rp.symbol, replayed: ep.symbol });
      pushIfDifferent(divergences, { seq, index: i, field: `positions[${p}].side` }, { recorded: rp.side, replayed: ep.side });
      pushIfDifferent(divergences, { seq, index: i, field: `positions[${p}].size` }, { recorded: rp.size, replayed: ep.size });
      pushIfDifferent(divergences, { seq, index: i, field: `positions[${p}].entry` }, { recorded: rp.entry, replayed: ep.entry });
      pushIfDifferent(divergences, { seq, index: i, field: `positions[${p}].mark` }, { recorded: rp.mark, replayed: ep.mark });
      pushIfDifferent(
        divergences,
        { seq, index: i, field: `positions[${p}].unrealisedPnl` },
        { recorded: rp.unrealisedPnl, replayed: ep.unrealisedPnl },
      );
    }

    const recOrderIds = rec.openOrderIds ?? [];
    const repOrderIds = rep.openOrderIds ?? [];
    if (recOrderIds.length !== repOrderIds.length) {
      divergences.push({
        seq,
        index: i,
        kind: 'belief',
        field: 'openOrderIds.length',
        recorded: recOrderIds.length,
        replayed: repOrderIds.length,
      });
    } else {
      for (let o = 0; o < recOrderIds.length; o += 1) {
        pushIfDifferent(
          divergences,
          { seq, index: i, field: `openOrderIds[${o}]` },
          { recorded: recOrderIds[o], replayed: repOrderIds[o] },
        );
      }
    }
  }

  for (let i = shared; i < recorded.length; i += 1) {
    const rec = recorded[i];
    if (!rec) continue;
    divergences.push({
      seq: rec.seq,
      index: i,
      kind: 'belief',
      field: 'belief.missing',
      recorded: rec,
      replayed: null,
    });
  }

  for (let i = shared; i < replayed.length; i += 1) {
    const rep = replayed[i];
    if (!rep) continue;
    divergences.push({
      seq: rep.seq,
      index: i,
      kind: 'belief',
      field: 'belief.unexpected',
      recorded: null,
      replayed: rep,
    });
  }

  return divergences;
}

function eventsOf(source) {
  return source && typeof source === 'object' && 'events' in source ? source.events : source;
}

// Keep the zero-dependency CLI in sync with venue-practice/replay/flight/schedule.ts.
const UNCAUGHT_PREFIX_RE = /^Uncaught\s+/i;
const NAMED_ERROR_PREFIX_RE = /^((?:[A-Za-z_$][\w$]*)?Error|DOMException):\s*(.*)$/;

function normalizeFaultSignature(fault) {
  let name = String(fault.name ?? '').trim();
  let message = String(fault.message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  message = message.replace(UNCAUGHT_PREFIX_RE, '').trim();

  const embedded = NAMED_ERROR_PREFIX_RE.exec(message);
  if (embedded) {
    const [, embeddedName, rest] = embedded;
    if (embeddedName && (name === '' || name === 'Error' || name === 'UnhandledRejection' || name === embeddedName)) {
      name = embeddedName;
      message = (rest ?? '').trim();
    }
  } else if (name !== '' && message.startsWith(`${name}:`)) {
    message = message.slice(name.length + 1).trim();
  }

  return { name: name || 'Error', message };
}

function faultReasonKey(fault) {
  const sig = normalizeFaultSignature(fault);
  return `${fault.faultKind}:${sig.name}:${sig.message}`;
}

function formatFaultSummary(fault) {
  const sig = normalizeFaultSignature(fault);
  return `${fault.faultKind} ${sig.name}: ${sig.message}`;
}

export function computeVerdictFallback(input) {
  const recordedEvents = eventsOf(input.recorded);
  const replayedEvents = eventsOf(input.replayed);

  const recordedBeliefs = recordedEvents.filter((e) => e.kind === 'belief');
  const replayedBeliefs = replayedEvents.filter((e) => e.kind === 'belief');
  const recordedFaults = recordedEvents.filter((e) => e.kind === 'fault');
  const replayedFaults = replayedEvents.filter((e) => e.kind === 'fault');

  const faultDivergences = [];
  const usedReplayed = new Set();
  let matchedFaultCount = 0;

  for (let i = 0; i < recordedFaults.length; i += 1) {
    const rec = recordedFaults[i];
    if (!rec) continue;
    const key = faultReasonKey(rec);
    const matchIdx = replayedFaults.findIndex((rep, idx) => !usedReplayed.has(idx) && faultReasonKey(rep) === key);
    if (matchIdx >= 0) {
      usedReplayed.add(matchIdx);
      matchedFaultCount += 1;
    } else {
      const candidate = replayedFaults.find((_, idx) => !usedReplayed.has(idx)) ?? null;
      faultDivergences.push({
        seq: rec.seq,
        index: i,
        kind: 'fault',
        field: candidate ? 'fault.reason' : 'fault.missing',
        recorded: formatFaultSummary(rec),
        replayed: candidate ? formatFaultSummary(candidate) : null,
      });
    }
  }

  for (let i = 0; i < replayedFaults.length; i += 1) {
    if (usedReplayed.has(i)) continue;
    const rep = replayedFaults[i];
    if (!rep) continue;
    faultDivergences.push({
      seq: rep.seq,
      index: i,
      kind: 'fault',
      field: 'fault.unexpected',
      recorded: null,
      replayed: formatFaultSummary(rep),
    });
  }

  const beliefDivergences = compareBeliefsFallback(recordedBeliefs, replayedBeliefs);
  const divergences = [...faultDivergences, ...beliefDivergences].sort((a, b) => a.seq - b.seq || a.index - b.index);
  const firstDivergence = divergences[0] ?? null;

  let reproduced;
  let matchedReason;
  let summary;

  if (recordedFaults.length > 0) {
    reproduced = matchedFaultCount === recordedFaults.length;
    matchedReason = reproduced ? 'fault' : 'none';
    summary = reproduced
      ? `Reproduced ${matchedFaultCount}/${recordedFaults.length} recorded fault(s) for the same reason`
      : `Did not reproduce recorded fault(s): matched ${matchedFaultCount}/${recordedFaults.length}`;
  } else if (replayedFaults.length > 0) {
    reproduced = false;
    matchedReason = 'none';
    summary = `Replay raised ${replayedFaults.length} unexpected fault(s) not present in recording`;
  } else if (recordedBeliefs.length > 0) {
    reproduced = beliefDivergences.length === 0;
    matchedReason = reproduced ? 'belief' : 'none';
    summary = reproduced
      ? `Reproduced all ${recordedBeliefs.length} recorded belief snapshot(s)`
      : `Belief diverged at seq ${firstDivergence?.seq ?? 0} (${firstDivergence?.field ?? 'unknown'})`;
  } else {
    reproduced = replayedBeliefs.length === 0;
    matchedReason = reproduced ? 'clean' : 'none';
    summary = reproduced ? 'Clean replay with no faults or belief divergences' : 'Replay produced unexpected belief snapshots';
  }

  return {
    reproduced,
    matchedReason,
    elapsedMs: input.elapsedMs,
    recordedBeliefCount: recordedBeliefs.length,
    replayedBeliefCount: replayedBeliefs.length,
    recordedFaultCount: recordedFaults.length,
    replayedFaultCount: replayedFaults.length,
    matchedFaultCount,
    firstDivergence,
    divergences,
    summary,
  };
}

export function createFallbackFlightEngine() {
  return {
    engineSource: 'fallback',
    counterfactualAvailable: false,
    DEFAULT_MAX_FULL_SESSION_MS,
    DEFAULT_SLICE_WINDOW_MS,
    DROPPED_BY_PERTURBATION,
    FlightScheduleError,
    normalizeTape: normalizeTapeFallback,
    applyPerturbations: applyPerturbationsFallback,
    sliceWindow: sliceWindowFallback,
    compareBeliefs: compareBeliefsFallback,
    computeVerdict: computeVerdictFallback,
    async replayFlightCounterfactual() {
      throw new Error(
        'Counterfactual --what-if requires the built @intafaced/venue-practice flight engine (packages/venue-practice/dist/replay/flight/index.js). Build it with: pnpm --filter @intafaced/venue-practice build',
      );
    },
    buildFlightPublicScenario() {
      throw new Error(
        'buildFlightPublicScenario requires packages/venue-practice/dist/replay/flight/index.js. Build it with: pnpm --filter @intafaced/venue-practice build',
      );
    },
    flightTapeToScenario() {
      throw new Error(
        'flightTapeToScenario requires packages/venue-practice/dist/replay/flight/index.js. Build it with: pnpm --filter @intafaced/venue-practice build',
      );
    },
  };
}

/**
 * Loads the built TypeScript flight engine from `packages/venue-practice/dist/replay/flight/index.js`
 * when present, falling back transparently to the faithful zero-dependency JS implementation.
 */
export async function loadFlightEngine({ repoRoot = DEFAULT_REPO_ROOT, preferFallback = false } = {}) {
  if (preferFallback) return createFallbackFlightEngine();
  const underTest = Boolean(process.env.NODE_TEST_CONTEXT) || process.execArgv.includes('--test');
  const mainCheckout = resolveMainCheckoutRoot(repoRoot);
  const candidates = [
    path.join(path.resolve(repoRoot), 'packages', 'venue-practice', 'dist', 'replay', 'flight', 'index.js'),
    path.join(mainCheckout, 'packages', 'venue-practice', 'dist', 'replay', 'flight', 'index.js'),
  ];
  if (!underTest) {
    candidates.push(
      path.join(os.homedir(), '.intafaced', 'beta', 'checkout', 'packages', 'venue-practice', 'dist', 'replay', 'flight', 'index.js'),
    );
  }

  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (!fs.existsSync(resolved)) continue;
    try {
      const mod = await import(pathToFileURL(resolved).href);
      if (
        typeof mod.normalizeTape === 'function' &&
        typeof mod.applyPerturbations === 'function' &&
        typeof mod.sliceWindow === 'function' &&
        typeof mod.compareBeliefs === 'function' &&
        typeof mod.computeVerdict === 'function'
      ) {
        return {
          engineSource: 'venue-practice',
          enginePath: resolved,
          counterfactualAvailable: typeof mod.replayFlightCounterfactual === 'function',
          DEFAULT_MAX_FULL_SESSION_MS: mod.DEFAULT_MAX_FULL_SESSION_MS ?? DEFAULT_MAX_FULL_SESSION_MS,
          DEFAULT_SLICE_WINDOW_MS: mod.DEFAULT_SLICE_WINDOW_MS ?? DEFAULT_SLICE_WINDOW_MS,
          DROPPED_BY_PERTURBATION: mod.DROPPED_BY_PERTURBATION ?? DROPPED_BY_PERTURBATION,
          FlightScheduleError: mod.FlightScheduleError ?? FlightScheduleError,
          normalizeTape: mod.normalizeTape,
          applyPerturbations: mod.applyPerturbations,
          sliceWindow(tape, options) {
            // The built engine shifts downMs and upMs, but does not know the probe's absolute peakAtMs.
            const sliced = mod.sliceWindow(tape, options);
            const offset = sliced.startedAtMs - tape.startedAtMs;
            if (!offset) return sliced;
            const events = sliced.events.map((ev) =>
              ev.kind === 'ui.hold' && Number.isFinite(ev.peakAtMs) ? { ...ev, peakAtMs: Math.max(0, ev.peakAtMs - offset) } : ev,
            );
            return { ...sliced, events };
          },
          compareBeliefs: mod.compareBeliefs,
          computeVerdict: mod.computeVerdict,
          buildFlightPublicScenario: mod.buildFlightPublicScenario,
          flightTapeToScenario: mod.flightTapeToScenario,
          replayFlightCounterfactual: mod.replayFlightCounterfactual,
        };
      }
    } catch {
      // Fall through to next candidate or fallback.
    }
  }

  return createFallbackFlightEngine();
}

function splitUrlAndQuery(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return { path: '/', query: undefined };
  let parsed;
  try {
    parsed = new URL(rawUrl, 'http://front.invalid');
  } catch {
    return { path: rawUrl.split(/[?#]/)[0] || '/', query: undefined };
  }
  const query = {};
  let hasQuery = false;
  for (const [k, v] of parsed.searchParams.entries()) {
    query[k] = v;
    hasQuery = true;
  }
  const cleanPath = parsed.pathname || '/';
  const fullPath = parsed.search ? `${cleanPath}${parsed.search}` : cleanPath;
  return { path: fullPath, query: hasQuery ? query : undefined };
}

function normalizeTarget(raw) {
  if (!isJsonObject(raw)) return { tag: 'unknown' };
  const out = {
    tag: typeof raw.tag === 'string' && raw.tag ? raw.tag : 'unknown',
  };
  if (raw.testId !== undefined) out.testId = raw.testId;
  if (raw.role !== undefined) out.role = raw.role;
  if (raw.ariaLabel !== undefined) out.ariaLabel = raw.ariaLabel;
  if (raw.name !== undefined) out.name = raw.name;
  if (raw.cssPath !== undefined) out.cssPath = raw.cssPath;
  if (raw.text !== undefined) out.text = raw.text;
  if (typeof raw.x === 'number' && Number.isFinite(raw.x)) out.x = raw.x;
  if (typeof raw.y === 'number' && Number.isFinite(raw.y)) out.y = raw.y;
  return out;
}

function extractProjections(urlPath, body, serverMode) {
  const cls = typeof urlPath === 'string' ? classifyHttpPath(urlPath) : { mode: 'meta_only' };
  const mode = serverMode || cls.mode;
  let authProjection = null;
  let walletProjection = null;
  if (mode === 'project_auth' && isJsonObject(body) && typeof body.authenticated === 'boolean') {
    authProjection = body;
  } else if (mode === 'project_wallet' && isJsonObject(body) && typeof body.hasWallet === 'boolean') {
    walletProjection = body;
  }
  return { authProjection, walletProjection };
}

function collectAllowedBodyRefs(tape) {
  const refs = new Set();
  if (isJsonObject(tape?.blobs)) {
    for (const k of Object.keys(tape.blobs)) {
      if (SHA256_RE.test(k)) refs.add(k);
    }
  }
  for (const ev of tape?.events ?? []) {
    if (typeof ev?.bodyRef === 'string' && SHA256_RE.test(ev.bodyRef)) refs.add(ev.bodyRef);
    if (typeof ev?.reqBodyRef === 'string' && SHA256_RE.test(ev.reqBodyRef)) refs.add(ev.reqBodyRef);
  }
  return [...refs];
}

function computeEventTMs(ev, startedAtMs) {
  if (typeof ev.tMs === 'number' && Number.isFinite(ev.tMs) && ev.tMs >= 0) return Math.round(ev.tMs);
  if (typeof ev.ts === 'number' && Number.isFinite(ev.ts)) return Math.max(0, Math.round(ev.ts - startedAtMs));
  return 0;
}

function convertRawEvent(ev, startedAtMs, httpByRid) {
  if (!isJsonObject(ev)) return null;
  const rawKind = typeof ev.kind === 'string' ? ev.kind : typeof ev.type === 'string' ? ev.type : null;
  if (!rawKind || rawKind === 'header') return null;
  const tMs = computeEventTMs(ev, startedAtMs);
  const srv = typeof ev.rid === 'string' && isJsonObject(httpByRid) ? httpByRid[ev.rid] : null;

  switch (rawKind) {
    case 'http.start':
    case 'http_start': {
      const { path: urlPath, query } = splitUrlAndQuery(ev.path ?? ev.url ?? srv?.url ?? '/');
      const reqBody = ev.reqBody !== undefined ? ev.reqBody : srv?.reqBody;
      return {
        kind: 'http.start',
        seq: ev.seq,
        tMs,
        rid: String(ev.rid ?? `rid-${tMs}`),
        method: String(ev.method ?? srv?.method ?? 'GET').toUpperCase(),
        path: urlPath,
        ...(ev.query ? { query: ev.query } : query ? { query } : {}),
        ...(reqBody !== undefined ? { reqBody } : {}),
      };
    }

    case 'http.headers':
    case 'http_headers': {
      const status = typeof ev.status === 'number' ? ev.status : typeof srv?.status === 'number' ? srv.status : 200;
      const ok = typeof ev.ok === 'boolean' ? ev.ok : typeof srv?.ok === 'boolean' ? srv.ok : status >= 200 && status < 400;
      const retryAfter = ev.headers?.['retry-after'];
      return {
        kind: 'http.headers',
        ...((typeof retryAfter === 'string' || typeof retryAfter === 'number') && /^[0-9]+$/.test(retryAfter)
          ? { headers: { 'retry-after': String(retryAfter) } }
          : {}),
        seq: ev.seq,
        tMs,
        rid: String(ev.rid ?? `rid-${tMs}`),
        status,
        ok,
        ...(ev.contentType !== undefined ? { contentType: ev.contentType } : {}),
        ...(ev.omitted !== undefined ? { omitted: ev.omitted } : {}),
      };
    }

    case 'http.body':
    case 'http_body':
    case 'http_meta': {
      const status = typeof ev.status === 'number' ? ev.status : typeof srv?.status === 'number' ? srv.status : 200;
      const ok = typeof ev.ok === 'boolean' ? ev.ok : typeof srv?.ok === 'boolean' ? srv.ok : status >= 200 && status < 400;
      // The store joins server bytes onto the client marker even if the browser failed to read them.
      if (ev.error) {
        return {
          kind: 'http.body',
          seq: ev.seq,
          tMs,
          rid: String(ev.rid ?? `rid-${tMs}`),
          status,
          ok,
          error: isJsonObject(ev.error) ? (ev.error.name ?? 'Error') : ev.error,
          errorMessage: ev.errorMessage ?? ev.error.message ?? '',
        };
      }
      const body = ev.body !== undefined ? ev.body : srv?.body;
      const urlPath = ev.path ?? ev.url ?? srv?.url ?? '';
      const serverMode = ev.serverMode ?? ev.mode ?? srv?.mode;
      const { authProjection, walletProjection } = extractProjections(urlPath, body, serverMode);
      const omitted = ev.omitted ?? ev.bodyOmitted ?? srv?.bodyOmitted ?? (rawKind === 'http_meta' ? (ev.reason ?? 'meta_only') : null);
      return {
        kind: 'http.body',
        seq: ev.seq,
        tMs,
        rid: String(ev.rid ?? `rid-${tMs}`),
        status,
        ok,
        ...(ev.bodyRef !== undefined ? { bodyRef: ev.bodyRef } : srv?.bodyRef ? { bodyRef: srv.bodyRef } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(ev.authProjection !== undefined ? { authProjection: ev.authProjection } : authProjection ? { authProjection } : {}),
        ...(ev.walletProjection !== undefined ? { walletProjection: ev.walletProjection } : walletProjection ? { walletProjection } : {}),
        ...(omitted ? { omitted } : {}),
        ...(ev.error !== undefined ? { error: ev.error } : {}),
      };
    }

    case 'http.error':
    case 'http_error':
      return {
        kind: 'http.error',
        seq: ev.seq,
        tMs,
        rid: String(ev.rid ?? `rid-${tMs}`),
        error: String(ev.error ?? ev.message ?? 'network_error'),
      };

    case 'ws.open':
    case 'ws_open':
      return {
        kind: 'ws.open',
        seq: ev.seq,
        tMs,
        connId: String(ev.connId ?? ev.id ?? 'ws-1'),
        path: String(ev.path ?? ev.url ?? '/ws'),
      };

    case 'ws.in':
    case 'ws_in':
      return {
        kind: 'ws.in',
        seq: ev.seq,
        tMs,
        connId: String(ev.connId ?? ev.id ?? 'ws-1'),
        data: ev.frame ?? ev.data,
      };

    case 'ws.out':
    case 'ws_out':
      return {
        kind: 'ws.out',
        seq: ev.seq,
        tMs,
        connId: String(ev.connId ?? ev.id ?? 'ws-1'),
        data: ev.frame ?? ev.data,
      };

    case 'ws.close':
    case 'ws_close':
      return {
        kind: 'ws.close',
        seq: ev.seq,
        tMs,
        connId: String(ev.connId ?? ev.id ?? 'ws-1'),
        ...(typeof ev.code === 'number' ? { code: ev.code } : {}),
        ...(typeof ev.reason === 'string' ? { reason: ev.reason } : {}),
      };

    case 'ws.error':
    case 'ws_error':
      return {
        kind: 'ws.error',
        seq: ev.seq,
        tMs,
        connId: String(ev.connId ?? ev.id ?? 'ws-1'),
      };

    case 'ui.press':
    case 'ui_press':
    case 'press':
    case 'click':
      return {
        kind: 'ui.press',
        seq: ev.seq,
        tMs,
        target: normalizeTarget(ev.target),
        ...(typeof ev.button === 'number' ? { button: ev.button } : {}),
      };

    case 'ui.hold':
    case 'ui_hold':
    case 'hold': {
      const durationMs = typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs) ? Math.max(0, Math.round(ev.durationMs)) : 0;
      const downMs =
        typeof ev.downMs === 'number' && Number.isFinite(ev.downMs) ? Math.max(0, Math.round(ev.downMs)) : Math.max(0, tMs - durationMs);
      const upMs = typeof ev.upMs === 'number' && Number.isFinite(ev.upMs) ? Math.max(downMs, Math.round(ev.upMs)) : downMs + durationMs;
      return {
        kind: 'ui.hold',
        seq: ev.seq,
        tMs: downMs,
        target: normalizeTarget(ev.target),
        downMs,
        upMs,
        durationMs: upMs - downMs,
        cancelled: Boolean(ev.cancelled),
        ...(Number.isFinite(ev.peakDx) ? { peakDx: ev.peakDx } : {}),
        ...(Number.isFinite(ev.peakDy) ? { peakDy: ev.peakDy } : {}),
        ...(Number.isFinite(ev.peakAtMs) ? { peakAtMs: ev.peakAtMs } : {}),
        ...(Number.isFinite(ev.endDx) ? { endDx: ev.endDx } : {}),
        ...(Number.isFinite(ev.endDy) ? { endDy: ev.endDy } : {}),
        ...(typeof ev.movedPx === 'number' && Number.isFinite(ev.movedPx) ? { movedPx: ev.movedPx } : {}),
      };
    }

    case 'ui.key':
    case 'ui_key':
    case 'key':
      return {
        kind: 'ui.key',
        seq: ev.seq,
        tMs,
        key: String(ev.key ?? ''),
        ...(typeof ev.code === 'string' ? { code: ev.code } : {}),
        ...(ev.ctrl ? { ctrl: true } : {}),
        ...(ev.meta ? { meta: true } : {}),
        ...(ev.alt ? { alt: true } : {}),
        ...(ev.shift ? { shift: true } : {}),
        ...(ev.target ? { target: normalizeTarget(ev.target) } : {}),
        ...(ev.redacted ? { redacted: true } : {}),
      };

    case 'ui.input':
    case 'ui_input':
    case 'input':
      return {
        kind: 'ui.input',
        seq: ev.seq,
        tMs,
        target: normalizeTarget(ev.target),
        ...(typeof ev.value === 'string' ? { value: ev.value } : {}),
        ...(ev.redacted ? { redacted: true } : {}),
        length:
          typeof ev.length === 'number' && Number.isSafeInteger(ev.length) ? ev.length : typeof ev.value === 'string' ? ev.value.length : 0,
      };

    case 'ui.nav':
    case 'ui_nav':
    case 'nav':
      return {
        kind: 'ui.nav',
        seq: ev.seq,
        tMs,
        route: scrubRoute(String(ev.route ?? '/')),
        navKind: ev.navKind === 'replace' || ev.navKind === 'pop' ? ev.navKind : 'push',
      };

    case 'ui.resize':
    case 'ui_resize':
    case 'resize':
      return {
        kind: 'ui.resize',
        seq: ev.seq,
        tMs,
        width: Number.isFinite(ev.width) ? Math.round(ev.width) : 1280,
        height: Number.isFinite(ev.height) ? Math.round(ev.height) : 800,
      };

    case 'ui.visibility':
    case 'ui_visibility':
    case 'visibility':
      return {
        kind: 'ui.visibility',
        seq: ev.seq,
        tMs,
        state: ev.state === 'hidden' ? 'hidden' : 'visible',
      };

    case 'ui.network':
    case 'ui_network':
    case 'network':
      return {
        kind: 'ui.network',
        seq: ev.seq,
        tMs,
        online: ev.online !== false,
      };

    case 'ui.storage':
    case 'ui_storage':
    case 'storage': {
      const area = ev.area === 'session' || ev.area === 'sessionStorage' ? 'session' : 'local';
      const op = ev.op === 'remove' || ev.op === 'clear' ? ev.op : 'set';
      return {
        kind: 'ui.storage',
        seq: ev.seq,
        tMs,
        area,
        op,
        ...(typeof ev.key === 'string' ? { key: ev.key } : {}),
        ...(ev.value !== undefined && ev.value !== null
          ? { value: typeof ev.value === 'string' ? ev.value : JSON.stringify(ev.value) }
          : {}),
      };
    }

    case 'session.coord':
    case 'session_coord':
      return {
        kind: 'session.coord',
        seq: ev.seq,
        tMs,
        outcome: String(ev.outcome ?? 'unavailable'),
      };

    case 'belief': {
      const snap = isJsonObject(ev.snapshot) ? ev.snapshot : ev;
      return {
        kind: 'belief',
        seq: ev.seq,
        tMs,
        route: scrubRoute(String(snap.route ?? '/')),
        product: snap.product === 'desk' || snap.product === 'phone' ? snap.product : 'home',
        mode: String(snap.mode ?? 'unknown'),
        signedIn: Boolean(snap.signedIn),
        ...(snap.market !== undefined ? { market: snap.market } : {}),
        ...(snap.quote !== undefined ? { quote: snap.quote } : {}),
        ...(snap.account !== undefined ? { account: snap.account } : {}),
        ...(Array.isArray(snap.positions) ? { positions: snap.positions } : {}),
        ...(typeof snap.ordersCount === 'number' ? { ordersCount: snap.ordersCount } : {}),
        ...(Array.isArray(snap.openOrderIds) ? { openOrderIds: snap.openOrderIds } : {}),
        ...(typeof snap.holdsCount === 'number' ? { holdsCount: snap.holdsCount } : {}),
        ...(snap.copyAt !== undefined ? { copyAt: snap.copyAt } : {}),
      };
    }

    case 'fault':
    case 'error':
    case 'rejection':
    case 'boundary': {
      const faultKind =
        ev.faultKind === 'rejection' || ev.source === 'rejection' || rawKind === 'rejection'
          ? 'rejection'
          : ev.faultKind === 'boundary' || ev.source === 'boundary' || rawKind === 'boundary'
            ? 'boundary'
            : 'error';
      return {
        kind: 'fault',
        seq: ev.seq,
        tMs,
        faultKind,
        name: String(ev.name ?? (faultKind === 'rejection' ? 'UnhandledRejection' : 'Error')),
        message: String(ev.message ?? ''),
        ...(ev.source !== undefined ? { source: ev.source } : {}),
        ...(ev.line !== undefined ? { line: ev.line } : {}),
        ...(ev.col !== undefined ? { col: ev.col } : {}),
      };
    }

    default:
      return null;
  }
}

/**
 * Converts a `RewindStore.loadSessionTape(sessionId)` result (or standalone tape object)
 * into a canonical, normalized `FlightTape` (`version: 1`) and asserts zero raw secrets.
 */
export function sessionRecordToFlightTape(loadedSession, opts = {}) {
  if (!isJsonObject(loadedSession)) {
    throw new FlightScheduleError('invalid_tape', 'loaded session must be a non-null object');
  }

  const canaryContext = opts.canaryContext ?? {};

  // Fast path: already a canonical version 1 FlightTape.
  if (loadedSession.version === 1 && Array.isArray(loadedSession.events)) {
    const baseTape = {
      version: 1,
      sessionId: String(loadedSession.sessionId ?? 'session'),
      actor: String(loadedSession.actor ?? 'a_0000000000000000'),
      startedAtMs: Number.isFinite(loadedSession.startedAtMs) ? loadedSession.startedAtMs : 0,
      servedCommit: String(loadedSession.servedCommit ?? 'unknown'),
      initialRoute: scrubRoute(String(loadedSession.initialRoute ?? '/')),
      viewport: {
        width: Number.isFinite(loadedSession.viewport?.width) ? loadedSession.viewport.width : 1280,
        height: Number.isFinite(loadedSession.viewport?.height) ? loadedSession.viewport.height : 800,
        dpr: Number.isFinite(loadedSession.viewport?.dpr) ? loadedSession.viewport.dpr : 1,
      },
      reducedMotion: Boolean(loadedSession.reducedMotion),
      initialStorage: isJsonObject(loadedSession.initialStorage) ? { ...loadedSession.initialStorage } : {},
      events: loadedSession.events.map((ev, idx) => {
        // Standalone tapes can contain probe envelopes alongside already normalized events.
        const probeEvent =
          (ev.kind === 'belief' && ev.snapshot) ||
          (ev.kind === 'fault' && !ev.faultKind) ||
          ((ev.kind === 'ws.in' || ev.kind === 'ws.out') && ev.frame !== undefined) ||
          (ev.kind === 'http.body' && ev.error);
        return {
          ...(probeEvent ? convertRawEvent(ev, loadedSession.startedAtMs, null) : ev),
          seq: Number.isSafeInteger(ev.seq) && ev.seq >= 0 ? ev.seq : idx + 1,
          tMs: Number.isFinite(ev.tMs) && ev.tMs >= 0 ? ev.tMs : 0,
        };
      }),
      ...(isJsonObject(loadedSession.blobs) ? { blobs: loadedSession.blobs } : {}),
      ...(typeof loadedSession.warmStart === 'boolean' ? { warmStart: loadedSession.warmStart } : {}),
      ...(typeof loadedSession.truncated === 'boolean' ? { truncated: loadedSession.truncated } : {}),
    };
    const normalized = normalizeTapeFallback(baseTape);
    assertZeroLeaks(JSON.stringify(normalized), {
      ...canaryContext,
      allowedSessionId: normalized.sessionId,
      allowedBodyRefs: collectAllowedBodyRefs(normalized),
    });
    return normalized;
  }

  const rawEvents = Array.isArray(loadedSession.events) ? loadedSession.events : [];
  const httpByRid = isJsonObject(loadedSession.httpByRid) ? loadedSession.httpByRid : {};
  const header = isJsonObject(loadedSession.header)
    ? loadedSession.header
    : (rawEvents.find((e) => isJsonObject(e) && e.type === 'header') ?? null);

  // The server dates the header on receipt of the first batch. Browser event
  // times are relative to the start of navigation, which can be seconds earlier.
  const anchor = rawEvents.find((ev) => Number.isFinite(ev?.ts) && Number.isFinite(ev.tMs) && ev.tMs >= 0);
  let startedAtMs = Number.isFinite(loadedSession.startedAtMs)
    ? loadedSession.startedAtMs
    : anchor
      ? anchor.ts - anchor.tMs
      : Number.isFinite(header?.ts)
        ? header.ts
        : null;

  if (startedAtMs === null) {
    let minTs = Number.POSITIVE_INFINITY;
    for (const ev of rawEvents) {
      if (typeof ev?.ts === 'number' && Number.isFinite(ev.ts) && ev.ts < minTs) minTs = ev.ts;
    }
    for (const srv of Object.values(httpByRid)) {
      if (typeof srv?.ts === 'number' && Number.isFinite(srv.ts) && srv.ts < minTs) minTs = srv.ts;
    }
    startedAtMs = Number.isFinite(minTs) ? minTs : 0;
  }

  // First pass: identify which rids have client HTTP lifecycle markers so server-only records don't duplicate them.
  const clientStartRids = new Set();
  const clientTerminalRids = new Set();
  for (const ev of rawEvents) {
    if (!isJsonObject(ev) || typeof ev.rid !== 'string') continue;
    const k = ev.kind ?? ev.type;
    if (k === 'http.start' || k === 'http_start') clientStartRids.add(ev.rid);
    else if (k === 'http.error' || k === 'http_error' || k === 'http.body' || (k === 'http_body' && ev.client === true)) {
      clientTerminalRids.add(ev.rid);
    }
  }

  const converted = [];
  const emittedServerOnlyRids = new Set();

  for (let idx = 0; idx < rawEvents.length; idx += 1) {
    const ev = rawEvents[idx];
    if (!isJsonObject(ev)) continue;
    const rawKind = ev.kind ?? ev.type;
    if (rawKind === 'header') continue;

    // Raw server-side records in RewindStore (`type: 'http_body' | 'http_meta'`) share `rid` with client markers.
    if ((rawKind === 'http_body' || rawKind === 'http_meta') && ev.client !== true && typeof ev.rid === 'string') {
      if (clientStartRids.has(ev.rid)) {
        // A client rejection wins over server bytes, even if the server finished first.
        if (!clientTerminalRids.has(ev.rid)) {
          const bodyEv = convertRawEvent(ev, startedAtMs, httpByRid);
          if (bodyEv) {
            clientTerminalRids.add(ev.rid);
            converted.push({ event: bodyEv, order: idx });
          }
        }
        continue;
      }
      // Server-only exchange (e.g. `early-question.ts` fired before probe attached): synthesize start + headers + body.
      if (!emittedServerOnlyRids.has(ev.rid)) {
        emittedServerOnlyRids.add(ev.rid);
        const srv = httpByRid[ev.rid] ?? ev;
        const synthTMs = computeEventTMs(srv, startedAtMs);
        const { path: urlPath, query } = splitUrlAndQuery(srv.url ?? srv.path ?? '/');
        const status = typeof srv.status === 'number' ? srv.status : 200;
        const ok = typeof srv.ok === 'boolean' ? srv.ok : status >= 200 && status < 400;
        const { authProjection, walletProjection } = extractProjections(urlPath, srv.body, srv.mode);
        converted.push({
          event: {
            kind: 'http.start',
            seq: 0,
            tMs: synthTMs,
            rid: ev.rid,
            method: String(srv.method ?? 'GET').toUpperCase(),
            path: urlPath,
            ...(query ? { query } : {}),
            ...(srv.reqBody !== undefined ? { reqBody: srv.reqBody } : {}),
          },
          order: idx,
        });
        if (clientTerminalRids.has(ev.rid)) continue;
        converted.push({
          event: {
            kind: 'http.headers',
            seq: 0,
            tMs: synthTMs,
            rid: ev.rid,
            status,
            ok,
            contentType: 'application/json',
          },
          order: idx + 0.1,
        });
        converted.push({
          event: {
            kind: 'http.body',
            seq: 0,
            tMs: synthTMs,
            rid: ev.rid,
            status,
            ok,
            ...(srv.bodyRef ? { bodyRef: srv.bodyRef } : {}),
            ...(srv.body !== undefined ? { body: srv.body } : {}),
            ...(authProjection ? { authProjection } : {}),
            ...(walletProjection ? { walletProjection } : {}),
            ...(srv.bodyOmitted ? { omitted: srv.bodyOmitted } : srv.mode === 'meta_only' ? { omitted: srv.reason ?? 'meta_only' } : {}),
          },
          order: idx + 0.2,
        });
      }
      continue;
    }

    const mapped = convertRawEvent(ev, startedAtMs, httpByRid);
    if (mapped) converted.push({ event: mapped, order: idx });
  }

  // Synthesize any `httpByRid` entry that wasn't present in `rawEvents` at all.
  let synthIdx = rawEvents.length;
  for (const [rid, srv] of Object.entries(httpByRid)) {
    if (!isJsonObject(srv)) continue;
    if (clientStartRids.has(rid)) {
      if (!clientTerminalRids.has(rid)) {
        const bodyEv = convertRawEvent({ ...srv, type: 'http_body', rid }, startedAtMs, httpByRid);
        if (bodyEv) {
          clientTerminalRids.add(rid);
          converted.push({ event: bodyEv, order: (synthIdx += 1) });
        }
      }
      continue;
    }
    if (emittedServerOnlyRids.has(rid)) continue;
    emittedServerOnlyRids.add(rid);
    const synthTMs = computeEventTMs(srv, startedAtMs);
    const { path: urlPath, query } = splitUrlAndQuery(srv.url ?? srv.path ?? '/');
    const status = typeof srv.status === 'number' ? srv.status : 200;
    const ok = typeof srv.ok === 'boolean' ? srv.ok : status >= 200 && status < 400;
    const { authProjection, walletProjection } = extractProjections(urlPath, srv.body, srv.mode);
    converted.push({
      event: {
        kind: 'http.start',
        seq: 0,
        tMs: synthTMs,
        rid,
        method: String(srv.method ?? 'GET').toUpperCase(),
        path: urlPath,
        ...(query ? { query } : {}),
        ...(srv.reqBody !== undefined ? { reqBody: srv.reqBody } : {}),
      },
      order: (synthIdx += 1),
    });
    if (clientTerminalRids.has(rid)) continue;
    converted.push({
      event: {
        kind: 'http.headers',
        seq: 0,
        tMs: synthTMs,
        rid,
        status,
        ok,
        contentType: 'application/json',
      },
      order: synthIdx + 0.1,
    });
    converted.push({
      event: {
        kind: 'http.body',
        seq: 0,
        tMs: synthTMs,
        rid,
        status,
        ok,
        ...(srv.bodyRef ? { bodyRef: srv.bodyRef } : {}),
        ...(srv.body !== undefined ? { body: srv.body } : {}),
        ...(authProjection ? { authProjection } : {}),
        ...(walletProjection ? { walletProjection } : {}),
        ...(srv.bodyOmitted ? { omitted: srv.bodyOmitted } : srv.mode === 'meta_only' ? { omitted: srv.reason ?? 'meta_only' } : {}),
      },
      order: synthIdx + 0.2,
    });
  }

  // Preserve original client causal seq when every event had a valid unique positive seq; otherwise sort by (tMs, order) and assign 1..N.
  const allHaveSeq = converted.length > 0 && converted.every((c) => Number.isSafeInteger(c.event.seq) && c.event.seq > 0);
  const seqSet = new Set(converted.map((c) => c.event.seq));
  if (allHaveSeq && seqSet.size === converted.length) {
    converted.sort((a, b) => a.event.seq - b.event.seq);
  } else {
    converted.sort((a, b) => a.event.tMs - b.event.tMs || a.order - b.order);
  }

  const finalEvents = converted.map((entry, idx) => ({
    ...entry.event,
    seq: idx + 1,
    tMs: Math.max(0, entry.event.tMs),
  }));

  const viewportRaw = loadedSession.viewport ?? header?.viewport ?? {};
  const initialStorageRaw = loadedSession.initialStorage ?? header?.initialStorage ?? {};
  // The recorder keeps next to nothing of a browser's storage, and the app welcomes a browser that keeps nothing. That card would stand over what they saw.
  const initialStorage = { 'intafaced.next.around': 'seen' };
  if (isJsonObject(initialStorageRaw)) {
    for (const [k, v] of Object.entries(initialStorageRaw)) {
      if (v !== undefined && v !== null) initialStorage[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }

  const tape = {
    version: 1,
    sessionId: String(loadedSession.sessionId ?? header?.sessionId ?? 'session'),
    actor: String(loadedSession.actor ?? header?.actor ?? 'a_0000000000000000'),
    startedAtMs,
    servedCommit: String(loadedSession.servedCommit ?? header?.servedCommit ?? 'unknown'),
    initialRoute: scrubRoute(String(loadedSession.initialRoute ?? header?.route ?? '/')),
    viewport: {
      width: Number.isFinite(viewportRaw?.width) ? Math.round(viewportRaw.width) : 1280,
      height: Number.isFinite(viewportRaw?.height) ? Math.round(viewportRaw.height) : 800,
      dpr: Number.isFinite(viewportRaw?.dpr) ? viewportRaw.dpr : 1,
    },
    reducedMotion: Boolean(loadedSession.reducedMotion ?? header?.reducedMotion ?? false),
    initialStorage,
    events: finalEvents,
    ...(isJsonObject(loadedSession.blobs) ? { blobs: loadedSession.blobs } : {}),
    ...(typeof loadedSession.warmStart === 'boolean' ? { warmStart: loadedSession.warmStart } : {}),
    ...(typeof loadedSession.truncated === 'boolean' ? { truncated: loadedSession.truncated } : {}),
  };

  const normalized = normalizeTapeFallback(tape);
  assertZeroLeaks(JSON.stringify(normalized), {
    ...canaryContext,
    allowedSessionId: normalized.sessionId,
    allowedBodyRefs: collectAllowedBodyRefs(normalized),
  });
  return normalized;
}

/**
 * Loads a standalone `.json`, `.json.gz`, `.ndjson`, or `.ndjson.gz` flight tape file
 * and converts + validates it as a zero-leak `FlightTape`.
 */
export function readTapeFile(filePath, opts = {}) {
  const rawBuf = fs.readFileSync(filePath);
  const isGz = filePath.endsWith('.gz') || (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b);
  const text = (isGz ? gunzipSync(rawBuf) : rawBuf).toString('utf8').trim();
  if (!text) throw new FlightScheduleError('invalid_tape', `tape file ${filePath} is empty`);

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      return sessionRecordToFlightTape(parsed, opts);
    } catch (err) {
      // Fall through to NDJSON parsing when file contains multiple JSON lines.
      if (!text.includes('\n')) throw err;
    }
  }

  const lines = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    lines.push(JSON.parse(trimmed));
  }
  const header = lines.find((l) => l?.type === 'header') ?? null;
  const httpByRid = {};
  for (const l of lines) {
    if ((l?.type === 'http_body' || l?.type === 'http_meta') && typeof l.rid === 'string') {
      httpByRid[l.rid] = l;
    }
  }
  const baseName = path
    .basename(filePath)
    .replace(/\.(ndjson|json)(\.gz)?$/i, '')
    .replace(/[^A-Za-z0-9_-]/g, '_');

  return sessionRecordToFlightTape(
    {
      sessionId: header?.sessionId ?? (baseName || 'tape'),
      actor: header?.actor ?? 'a_0000000000000000',
      header,
      events: lines,
      httpByRid,
    },
    opts,
  );
}
