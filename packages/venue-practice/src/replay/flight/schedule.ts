import {
  FlightScheduleError,
  type FlightBeliefEvent,
  type FlightDivergence,
  type FlightEvent,
  type FlightFaultEvent,
  type FlightHttpBodyEvent,
  type FlightHttpStartEvent,
  type FlightPerturbation,
  type FlightSliceOptions,
  type FlightTape,
  type FlightVerdict,
  type FlightVerdictReason,
  type FlightWsInEvent,
  type FlightWsOpenEvent,
} from './types.js';

export const DEFAULT_MAX_FULL_SESSION_MS = 10 * 60_000;
export const DEFAULT_SLICE_WINDOW_MS = 90_000;
export const DROPPED_BY_PERTURBATION = 'dropped_by_perturbation';

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMergeJson(base: Readonly<Record<string, unknown>>, patch: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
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

function withSeqAndTime(event: FlightEvent, seq: number, tMs: number): FlightEvent {
  return { ...event, seq, tMs };
}

function withShiftedTime(event: FlightEvent, cutoffMs: number): FlightEvent {
  const tMs = Math.max(0, event.tMs - cutoffMs);
  if (event.kind === 'ui.hold') {
    return {
      ...event,
      tMs,
      downMs: Math.max(0, event.downMs - cutoffMs),
      upMs: Math.max(0, event.upMs - cutoffMs),
    };
  }
  return { ...event, tMs };
}

/**
 * Validates a flight tape, sorts all events strictly by ascending `seq`, and hydrates
 * `http.body` events from `tape.blobs` whenever `body === undefined` and `bodyRef` is present.
 */
export function normalizeTape(tape: FlightTape): FlightTape {
  if (tape.version !== 1) {
    throw new FlightScheduleError('invalid_tape', `unsupported flight tape version: ${String(tape.version)}`);
  }
  if (!Number.isFinite(tape.startedAtMs)) {
    throw new FlightScheduleError('invalid_tape', 'flight tape startedAtMs must be a finite timestamp');
  }
  const seen = new Set<number>();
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
  const hydrated: FlightEvent[] = sorted.map((event) => {
    if (event.kind === 'http.body' && event.body === undefined && event.bodyRef && blobs && Object.hasOwn(blobs, event.bodyRef)) {
      return { ...event, body: blobs[event.bodyRef] };
    }
    return event;
  });

  return { ...tape, events: hydrated };
}

function applySwap(events: readonly FlightEvent[], seqA: number, seqB: number): FlightEvent[] {
  const indexA = events.findIndex((e) => e.seq === seqA);
  if (indexA < 0) throw new FlightScheduleError('missing_seq', `cannot swap: event seq ${seqA} does not exist`);
  const indexB = events.findIndex((e) => e.seq === seqB);
  if (indexB < 0) throw new FlightScheduleError('missing_seq', `cannot swap: event seq ${seqB} does not exist`);
  if (indexA === indexB) return [...events];

  const eventA = events[indexA];
  const eventB = events[indexB];
  if (!eventA || !eventB) throw new FlightScheduleError('missing_seq', `cannot swap: missing event at ${seqA} or ${seqB}`);

  const next = [...events];
  // Swap both seq and tMs slots so the two events trade causal positions deterministically while keeping their payloads intact.
  next[indexA] = withSeqAndTime(eventA, eventB.seq, eventB.tMs);
  next[indexB] = withSeqAndTime(eventB, eventA.seq, eventA.tMs);
  return next.sort((a, b) => a.seq - b.seq);
}

function applyDelay(events: readonly FlightEvent[], seq: number, deltaMs: number): FlightEvent[] {
  if (!Number.isFinite(deltaMs)) {
    throw new FlightScheduleError('invalid_perturbation', `delay deltaMs must be finite, got ${String(deltaMs)}`);
  }
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot delay: event seq ${seq} does not exist`);

  const target = events[index];
  if (!target) throw new FlightScheduleError('missing_seq', `cannot delay: event seq ${seq} does not exist`);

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

function applyDrop(events: readonly FlightEvent[], seq: number): FlightEvent[] {
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot drop: event seq ${seq} does not exist`);

  const target = events[index];
  if (!target) throw new FlightScheduleError('missing_seq', `cannot drop: event seq ${seq} does not exist`);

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
    const out: FlightEvent[] = [];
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

function applyOverride(events: readonly FlightEvent[], seq: number, patch: Readonly<Record<string, unknown>>): FlightEvent[] {
  const index = events.findIndex((e) => e.seq === seq);
  if (index < 0) throw new FlightScheduleError('missing_seq', `cannot override: event seq ${seq} does not exist`);

  const target = events[index];
  if (!target) throw new FlightScheduleError('missing_seq', `cannot override: event seq ${seq} does not exist`);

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

/**
 * Applies a deterministic sequence of causal perturbations (swap, delay, drop, override)
 * to a normalized copy of a FlightTape without mutating the original.
 */
export function applyPerturbations(tape: FlightTape, perturbations: readonly FlightPerturbation[]): FlightTape {
  const normalized = normalizeTape(tape);
  let events: FlightEvent[] = [...normalized.events];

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
    }
  }

  return { ...normalized, events };
}

function wsChannelKey(event: FlightWsInEvent): { readonly key: string; readonly isMarksMap: boolean } {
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

function mergeMarksFrame(prev: FlightWsInEvent, next: FlightWsInEvent): FlightWsInEvent {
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

/**
 * Slices a FlightTape into either a full-session replay (`warmStart: false`) when total duration
 * fits within `maxFullSessionMs` (default 10 min), or a warm-start replay of `[targetMs - windowMs, targetMs]`
 * (`warmStart: true`) seeded at `tMs = 0` with the latest HTTP response per `(method, path)` and latest WS frame
 * per market/channel from before `cutoffMs`.
 */
export function sliceWindow(tape: FlightTape, options: FlightSliceOptions = {}): FlightTape {
  const normalized = normalizeTape(tape);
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
  const storageAtCutoff: Record<string, string> = { ...normalized.initialStorage };

  const startsByRid = new Map<string, FlightHttpStartEvent>();
  const latestHttpByEndpoint = new Map<string, { readonly start: FlightHttpStartEvent; readonly body: FlightHttpBodyEvent }>();
  const openWsByConn = new Map<string, FlightWsOpenEvent>();
  const latestWsByKey = new Map<string, FlightWsInEvent>();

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

  // Collect any in-flight HTTP starts or already-open WS connections referenced inside the sliced window.
  const emittedStartRids = new Set<string>();
  const emittedWsOpenIds = new Set<string>();
  const seedEvents: FlightEvent[] = [];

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

  const neededWsConnIds = new Set<string>();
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

function pushIfDifferent(
  out: FlightDivergence[],
  meta: { readonly seq: number; readonly index: number; readonly field: string },
  pair: { readonly recorded: unknown; readonly replayed: unknown },
): void {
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

/**
 * Compares recorded belief snapshots against replayed belief snapshots in order and returns
 * every field-level divergence with exact `seq`, `field`, `recorded`, and `replayed`.
 */
export function compareBeliefs(
  recorded: readonly FlightBeliefEvent[],
  replayed: readonly FlightBeliefEvent[],
): readonly FlightDivergence[] {
  const divergences: FlightDivergence[] = [];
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

function eventsOf(source: FlightTape | readonly FlightEvent[]): readonly FlightEvent[] {
  return 'events' in source ? source.events : source;
}

function isBeliefEvent(event: FlightEvent): event is FlightBeliefEvent {
  return event.kind === 'belief';
}

function isFaultEvent(event: FlightEvent): event is FlightFaultEvent {
  return event.kind === 'fault';
}

const UNCAUGHT_PREFIX_RE = /^Uncaught\s+/i;
const NAMED_ERROR_PREFIX_RE = /^((?:[A-Za-z_$][\w$]*)?Error|DOMException):\s*(.*)$/;

function normalizeFaultSignature(fault: FlightFaultEvent): { readonly name: string; readonly message: string } {
  let name = fault.name.trim();
  let message = fault.message.replace(/\s+/g, ' ').trim();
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

function faultReasonKey(fault: FlightFaultEvent): string {
  const sig = normalizeFaultSignature(fault);
  return `${fault.faultKind}:${sig.name}:${sig.message}`;
}

function formatFaultSummary(fault: FlightFaultEvent): string {
  const sig = normalizeFaultSignature(fault);
  return `${fault.faultKind} ${sig.name}: ${sig.message}`;
}

export interface ComputeVerdictInput {
  readonly recorded: FlightTape | readonly FlightEvent[];
  readonly replayed: FlightTape | readonly FlightEvent[];
  readonly elapsedMs: number;
}

/**
 * Compares recorded vs replayed faults and beliefs and computes a deterministic reproduction verdict.
 * `reproduced` is true when all recorded faults matched for the same reason, or (when no faults were recorded)
 * when the recorded belief sequence reproduced cleanly with no unexpected faults.
 */
export function computeVerdict(input: ComputeVerdictInput): FlightVerdict {
  const recordedEvents = eventsOf(input.recorded);
  const replayedEvents = eventsOf(input.replayed);

  const recordedBeliefs = recordedEvents.filter(isBeliefEvent);
  const replayedBeliefs = replayedEvents.filter(isBeliefEvent);
  const recordedFaults = recordedEvents.filter(isFaultEvent);
  const replayedFaults = replayedEvents.filter(isFaultEvent);

  const faultDivergences: FlightDivergence[] = [];
  const usedReplayed = new Set<number>();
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

  const beliefDivergences = compareBeliefs(recordedBeliefs, replayedBeliefs);
  const divergences = [...faultDivergences, ...beliefDivergences].sort((a, b) => a.seq - b.seq || a.index - b.index);
  const firstDivergence = divergences[0] ?? null;

  let reproduced: boolean;
  let matchedReason: FlightVerdictReason;
  let summary: string;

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
