import { describe, expect, it } from 'vitest';
import { add, formatAmount, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import { roundToCent } from '../types.js';
import {
  applyPerturbations,
  buildFlightPublicScenario,
  compareBeliefs,
  computeVerdict,
  DROPPED_BY_PERTURBATION,
  FlightScheduleError,
  flightTapeToScenario,
  normalizeTape,
  replayFlightCounterfactual,
  sliceWindow,
  type FlightBeliefEvent,
  type FlightEvent,
  type FlightFaultEvent,
  type FlightTape,
} from './index.js';

function makeTape(events: readonly FlightEvent[], overrides: Partial<FlightTape> = {}): FlightTape {
  return {
    version: 1,
    sessionId: 'sess-flight-001',
    actor: 'beta-tester-a',
    startedAtMs: 1798136100000,
    servedCommit: '4e09fc810e940d30090a33dc6f76a73ea9d3bde5',
    initialRoute: '/trade/BTC-PERP',
    viewport: { width: 1440, height: 900, dpr: 2 },
    reducedMotion: false,
    initialStorage: { theme: 'dark' },
    events,
    ...overrides,
  };
}

function makeBelief(seq: number, tMs: number, overrides: Partial<FlightBeliefEvent> = {}): FlightBeliefEvent {
  return {
    kind: 'belief',
    seq,
    tMs,
    route: '/trade/BTC-PERP',
    product: 'desk',
    mode: 'perps',
    signedIn: true,
    market: 'BTC-PERP',
    quote: { symbol: 'BTC-PERP', mark: '49199', bid: '49198', ask: '49200' },
    account: { equity: '4297.5', cash: '1800', free: '1800' },
    positions: [
      {
        symbol: 'BTC-PERP',
        side: 'long',
        size: '2.5',
        entry: '49380',
        mark: '49199',
        unrealisedPnl: '-452.5',
      },
    ],
    ordersCount: 0,
    openOrderIds: [],
    holdsCount: 0,
    copyAt: null,
    ...overrides,
  };
}

describe('flight tape schedule, perturbations, verdicts, and counterfactual bridge', () => {
  // Catches: out-of-order HTTP/WS race events losing causal seq order or failing blob hydration, and swap failing to flip arrival order deterministically; types and existing replay tests do not cover causal flight schedules.
  it('preserves out-of-order http.headers -> ws.in -> http.body races and deterministically swaps arrival order', () => {
    const staleBody = { venueId: 'intafaced-practice', value: [{ symbol: 'BTC-PERP', markPrice: '49200' }] };
    // Intentionally pass events out of seq order to verify normalizeTape sorts strictly by seq and hydrates blobs.
    const tape = makeTape(
      [
        {
          kind: 'http.body',
          seq: 4,
          tMs: 140,
          rid: 'req-a',
          status: 200,
          ok: true,
          bodyRef: 'sha256:stale-pos',
          authProjection: {
            authenticated: true,
            syntheticUserId: '11111111-2222-4333-8444-555555555555',
            tier: 'basic',
            trd: true,
          },
        },
        {
          kind: 'http.start',
          seq: 1,
          tMs: 80,
          rid: 'req-a',
          method: 'GET',
          path: '/api/v1/venue/positions',
        },
        {
          kind: 'ws.in',
          seq: 3,
          tMs: 120,
          connId: 'ws-marks',
          data: { type: 'update', marks: { 'BTC-PERP': '48700' } },
        },
        {
          kind: 'http.headers',
          seq: 2,
          tMs: 100,
          rid: 'req-a',
          status: 200,
          ok: true,
          contentType: 'application/json',
        },
      ],
      { blobs: { 'sha256:stale-pos': staleBody } },
    );

    const normalized = normalizeTape(tape);
    expect(normalized.events.map((e) => `${e.seq}:${e.kind}`)).toEqual(['1:http.start', '2:http.headers', '3:ws.in', '4:http.body']);
    const hydratedBody = normalized.events[3];
    expect(hydratedBody?.kind === 'http.body' ? hydratedBody.body : null).toEqual(staleBody);

    // Flip seq 3 (ws.in mark drop) and seq 4 (stale http.body A) so http.body arrives BEFORE ws.in.
    const swapped = applyPerturbations(tape, [{ kind: 'swap', seqA: 3, seqB: 4 }]);
    expect(swapped.events.map((e) => `${e.seq}@${e.tMs}:${e.kind}`)).toEqual([
      '1@80:http.start',
      '2@100:http.headers',
      '3@120:http.body',
      '4@140:ws.in',
    ]);
    const swappedBody = swapped.events[2];
    const swappedWs = swapped.events[3];
    expect(swappedBody?.kind === 'http.body' ? swappedBody.body : null).toEqual(staleBody);
    expect(swappedWs?.kind === 'ws.in' ? swappedWs.data : null).toEqual({ type: 'update', marks: { 'BTC-PERP': '48700' } });

    // Missing seq throws typed FlightScheduleError.
    expect(() => applyPerturbations(tape, [{ kind: 'swap', seqA: 3, seqB: 999 }])).toThrowError(FlightScheduleError);
    try {
      applyPerturbations(tape, [{ kind: 'swap', seqA: 3, seqB: 999 }]);
    } catch (err) {
      expect(err).toBeInstanceOf(FlightScheduleError);
      if (err instanceof FlightScheduleError) expect(err.code).toBe('missing_seq');
    }

    // Duplicate seq throws typed FlightScheduleError.
    const dupTape = makeTape([
      { kind: 'ws.open', seq: 1, tMs: 0, connId: 'w1', path: '/ws' },
      { kind: 'ws.close', seq: 1, tMs: 10, connId: 'w1' },
    ]);
    try {
      normalizeTape(dupTape);
      throw new Error('expected duplicate_seq error');
    } catch (err) {
      expect(err).toBeInstanceOf(FlightScheduleError);
      if (err instanceof FlightScheduleError) expect(err.code).toBe('duplicate_seq');
    }
  });

  // Catches: delay failing to re-sort monotonic seqs, drop leaving dangling HTTP bodies instead of http.error, or override mutating wrong fields/losing input length; schema checks alone cannot verify schedule transforms.
  it('applies delay, drop, and override perturbations cleanly without mutating the source tape', () => {
    const tape = makeTape([
      { kind: 'http.start', seq: 1, tMs: 10, rid: 'r1', method: 'GET', path: '/api/v1/venue/balances' },
      { kind: 'http.headers', seq: 2, tMs: 20, rid: 'r1', status: 200, ok: true },
      {
        kind: 'http.body',
        seq: 3,
        tMs: 30,
        rid: 'r1',
        status: 200,
        ok: true,
        bodyRef: 'blob-1',
        body: { nested: { keep: 'yes', free: '1800' } },
      },
      { kind: 'ws.in', seq: 4, tMs: 40, connId: 'w1', data: { type: 'update', marks: { 'BTC-PERP': '49000', 'ETH-PERP': '1560' } } },
      { kind: 'ui.input', seq: 5, tMs: 50, target: { tag: 'input', testId: 'order-size' }, value: '1.5', length: 3 },
      { kind: 'ui.press', seq: 6, tMs: 60, target: { tag: 'button', testId: 'submit-order' }, button: 0 },
    ]);

    // 1. delay seq 2 by +35ms (tMs 20 -> 55), placing it between seq 5 (50ms) and seq 6 (60ms) with clean monotonic seq.
    const delayed = applyPerturbations(tape, [{ kind: 'delay', seq: 2, deltaMs: 35 }]);
    expect(delayed.events.map((e) => `${e.seq}@${e.tMs}:${e.kind}`)).toEqual([
      '1@10:http.start',
      '2@30:http.body',
      '3@40:ws.in',
      '4@50:ui.input',
      '5@55:http.headers',
      '6@60:ui.press',
    ]);

    // 2. drop http.body converts to http.error('dropped_by_perturbation'), drop ws.in and ui.press removes them cleanly.
    const droppedBody = applyPerturbations(tape, [
      { kind: 'drop', seq: 3 },
      { kind: 'drop', seq: 4 },
      { kind: 'drop', seq: 6 },
    ]);
    expect(droppedBody.events.map((e) => `${e.seq}:${e.kind}`)).toEqual(['1:http.start', '2:http.headers', '3:http.error', '5:ui.input']);
    const errEv = droppedBody.events[2];
    expect(errEv?.kind === 'http.error' ? { rid: errEv.rid, error: errEv.error } : null).toEqual({
      rid: 'r1',
      error: DROPPED_BY_PERTURBATION,
    });

    // 3. drop http.headers converts headers to http.error AND removes the orphaned http.body for the same rid.
    const droppedHeaders = applyPerturbations(tape, [{ kind: 'drop', seq: 2 }]);
    expect(droppedHeaders.events.map((e) => `${e.seq}:${e.kind}`)).toEqual([
      '1:http.start',
      '2:http.error',
      '4:ws.in',
      '5:ui.input',
      '6:ui.press',
    ]);

    // 4. override deep-merges into http.body.body (clearing bodyRef), ws.in.data, and ui.input (recomputing length).
    const overridden = applyPerturbations(tape, [
      { kind: 'override', seq: 3, patch: { nested: { free: '0' } } },
      { kind: 'override', seq: 4, patch: { marks: { 'BTC-PERP': '48500' } } },
      { kind: 'override', seq: 5, patch: { value: '0.25' } },
    ]);
    const ovBody = overridden.events[2];
    expect(ovBody?.kind === 'http.body' ? { bodyRef: ovBody.bodyRef, body: ovBody.body } : null).toEqual({
      bodyRef: null,
      body: { nested: { keep: 'yes', free: '0' } },
    });
    const ovWs = overridden.events[3];
    expect(ovWs?.kind === 'ws.in' ? ovWs.data : null).toEqual({
      type: 'update',
      marks: { 'BTC-PERP': '48500', 'ETH-PERP': '1560' },
    });
    const ovInput = overridden.events[4];
    expect(ovInput?.kind === 'ui.input' ? { value: ovInput.value, length: ovInput.length } : null).toEqual({
      value: '0.25',
      length: 4,
    });

    // Source tape was never mutated.
    const origBody = tape.events[2];
    expect(origBody?.kind === 'http.body' ? origBody.bodyRef : null).toBe('blob-1');
  });

  // Catches: long sessions losing pre-cutoff endpoint snapshots, WS marks, route/storage state, or misreporting warmStart when slicing; existing tests do not exercise warm-start window slicing.
  it('keeps short sessions full (warmStart: false) and warm-start slices long sessions with latest snapshots at tMs = 0', () => {
    const shortTape = makeTape([
      { kind: 'ws.open', seq: 1, tMs: 0, connId: 'w1', path: '/ws/marks' },
      { kind: 'ws.in', seq: 2, tMs: 120_000, connId: 'w1', data: { type: 'snapshot', marks: { 'BTC-PERP': '49100' } } },
    ]);
    const shortSliced = sliceWindow(shortTape);
    expect(shortSliced.warmStart).toBe(false);
    expect(shortSliced.events).toHaveLength(2);
    expect(shortSliced.startedAtMs).toBe(shortTape.startedAtMs);

    // 15-minute session (> 10-minute default maxFullSessionMs) sliced to last 90s [810_000, 900_000].
    const longTape = makeTape([
      { kind: 'ui.nav', seq: 1, tMs: 10_000, route: '/trade/ETH-PERP', navKind: 'push' },
      { kind: 'ui.storage', seq: 2, tMs: 15_000, area: 'local', op: 'set', key: 'desk.leverage', value: '25' },
      { kind: 'http.start', seq: 3, tMs: 20_000, rid: 'bal-old', method: 'GET', path: '/api/v1/venue/balances' },
      {
        kind: 'http.body',
        seq: 4,
        tMs: 20_100,
        rid: 'bal-old',
        status: 200,
        ok: true,
        body: { value: [{ asset: 'USDC', total: '1000' }] },
      },
      { kind: 'http.start', seq: 5, tMs: 400_000, rid: 'bal-new', method: 'GET', path: '/api/v1/venue/balances' },
      {
        kind: 'http.body',
        seq: 6,
        tMs: 400_100,
        rid: 'bal-new',
        status: 200,
        ok: true,
        body: { value: [{ asset: 'USDC', total: '2500' }] },
      },
      { kind: 'ws.open', seq: 7, tMs: 30_000, connId: 'w-marks', path: '/ws/marks' },
      {
        kind: 'ws.in',
        seq: 8,
        tMs: 100_000,
        connId: 'w-marks',
        data: { type: 'snapshot', marks: { 'BTC-PERP': '49200', 'ETH-PERP': '1580' } },
      },
      { kind: 'ws.in', seq: 9, tMs: 500_000, connId: 'w-marks', data: { type: 'update', marks: { 'BTC-PERP': '49050' } } },
      // In-flight HTTP request started 50ms before cutoff (809_950) whose body arrives inside the window (810_050).
      { kind: 'http.start', seq: 10, tMs: 809_950, rid: 'inflight', method: 'GET', path: '/api/v1/venue/positions' },
      { kind: 'http.body', seq: 11, tMs: 810_050, rid: 'inflight', status: 200, ok: true, body: { value: [] } },
      { kind: 'ws.in', seq: 12, tMs: 860_000, connId: 'w-marks', data: { type: 'update', marks: { 'BTC-PERP': '48900' } } },
      {
        kind: 'ui.hold',
        seq: 13,
        tMs: 900_000,
        target: { tag: 'button', testId: 'close-half' },
        downMs: 899_000,
        upMs: 900_000,
        durationMs: 1000,
        cancelled: false,
      },
    ]);

    const sliced = sliceWindow(longTape);
    expect(sliced.warmStart).toBe(true);
    expect(sliced.startedAtMs).toBe(longTape.startedAtMs + 810_000);
    expect(sliced.initialRoute).toBe('/trade/ETH-PERP');
    expect(sliced.initialStorage).toEqual({ theme: 'dark', 'desk.leverage': '25' });

    // Seed events at tMs = 0 keep ONLY the latest balances response (2500, NOT 1000), the in-flight positions start,
    // the ws.open, and merged marks carrying BOTH BTC-PERP (49050) and ETH-PERP (1580).
    const seeds = sliced.events.filter((e) => e.tMs === 0);
    const balBodies = seeds.filter((e) => e.kind === 'http.body');
    expect(balBodies).toHaveLength(1);
    expect(balBodies[0]?.kind === 'http.body' ? balBodies[0].body : null).toEqual({ value: [{ asset: 'USDC', total: '2500' }] });
    expect(seeds.some((e) => e.kind === 'http.start' && e.rid === 'inflight')).toBe(true);
    const seedWs = seeds.find((e) => e.kind === 'ws.in');
    expect(seedWs?.kind === 'ws.in' ? seedWs.data : null).toEqual({
      type: 'update',
      marks: { 'BTC-PERP': '49050', 'ETH-PERP': '1580' },
    });

    // Window events are rebased relative to cutoff (810_000) with monotonic seq.
    expect(sliced.events.map((e) => e.seq)).toEqual(sliced.events.map((_, i) => i + 1));
    const holdEv = sliced.events.find((e) => e.kind === 'ui.hold');
    expect(holdEv?.kind === 'ui.hold' ? { tMs: holdEv.tMs, downMs: holdEv.downMs, upMs: holdEv.upMs } : null).toEqual({
      tMs: 90_000,
      downMs: 89_000,
      upMs: 90_000,
    });
  });

  // Catches: verdict falsely marking a different crash as reproduced, or failing to pinpoint exact firstDivergence seq and field when beliefs diverge; types cannot enforce semantic verdict matching.
  it('detects exact firstDivergence in compareBeliefs and requires same-reason fault matching in computeVerdict', () => {
    const recB1 = makeBelief(10, 1000);
    const recB2 = makeBelief(20, 2000, {
      quote: { symbol: 'BTC-PERP', mark: '48800', bid: '48799', ask: '48801' },
      account: { equity: '3300', cash: '1800', free: '1800' },
    });
    const repB2Diverged = makeBelief(20, 2000, {
      quote: { symbol: 'BTC-PERP', mark: '49199', bid: '48799', ask: '48801' },
      account: { equity: '4297.5', cash: '1800', free: '1800' },
    });

    const diffs = compareBeliefs([recB1, recB2], [recB1, repB2Diverged]);
    expect(diffs[0]).toEqual({
      seq: 20,
      index: 1,
      kind: 'belief',
      field: 'quote.mark',
      recorded: '48800',
      replayed: '49199',
    });
    expect(diffs.some((d) => d.field === 'account.equity' && d.recorded === '3300' && d.replayed === '4297.5')).toBe(true);

    const recFault: FlightFaultEvent = {
      kind: 'fault',
      seq: 25,
      tMs: 2500,
      faultKind: 'error',
      name: 'TypeError',
      message: 'Cannot read mark of undefined',
    };
    const sameFault: FlightFaultEvent = { ...recFault, seq: 26, tMs: 2510 };
    const differentFault: FlightFaultEvent = {
      ...recFault,
      name: 'RangeError',
      message: 'Maximum call stack size exceeded',
    };

    // Matching fault + matching beliefs -> reproduced: true, firstDivergence: null.
    const matched = computeVerdict({
      recorded: [recB1, recB2, recFault],
      replayed: [recB1, recB2, sameFault],
      elapsedMs: 42,
    });
    expect(matched.reproduced).toBe(true);
    expect(matched.matchedReason).toBe('fault');
    expect(matched.firstDivergence).toBeNull();
    expect(matched.matchedFaultCount).toBe(1);

    // Different fault reason -> reproduced: false (never false-positive on unrelated fault).
    const wrongFault = computeVerdict({
      recorded: [recB1, recFault],
      replayed: [recB1, differentFault],
      elapsedMs: 55,
    });
    expect(wrongFault.reproduced).toBe(false);
    expect(wrongFault.matchedReason).toBe('none');
    expect(wrongFault.firstDivergence?.field).toBe('fault.reason');
    expect(wrongFault.firstDivergence?.seq).toBe(25);

    // Fault vanished after perturbation -> reproduced: false with exact fault.missing divergence.
    const fixed = computeVerdict({
      recorded: [recB1, recFault],
      replayed: [recB1],
      elapsedMs: 38,
    });
    expect(fixed.reproduced).toBe(false);
    expect(fixed.firstDivergence?.field).toBe('fault.missing');

    // Fault-free recorded belief anomaly reproduced identically -> reproduced: true (belief).
    const beliefMatch = computeVerdict({
      recorded: [recB1, recB2],
      replayed: [recB1, recB2],
      elapsedMs: 21,
    });
    expect(beliefMatch.reproduced).toBe(true);
    expect(beliefMatch.matchedReason).toBe('belief');
    expect(beliefMatch.firstDivergence).toBeNull();
  });

  // Catches: flight-to-replay bridge mis-accounting isolated margin vs cash, dropping WS price ticks, inventing missing prices, or failing exact-cent receipt reconciliation in runTwinFutures; guards money math across the new REWIND counterfactual path.
  it('converts a recorded beta trading tape into ReplayScenarioInternal and reconciles counterfactual twin futures to the exact cent', async () => {
    const startMs = Date.parse('2026-12-24T18:15:00.000Z');
    // Matches a real isolated 2.5 BTC long @ 49,380 with 2,950 isolated margin + 1,800 free cross cash (total 4,750 USDC).
    // Price sells off from 49,199 down to 48,711 (crossing isolated liquidation around 48,808) then bounces to 48,838.
    const betaTape = makeTape(
      [
        { kind: 'http.start', seq: 1, tMs: 0, rid: 'm1', method: 'GET', path: '/api/v1/venue/markets' },
        {
          kind: 'http.body',
          seq: 2,
          tMs: 10,
          rid: 'm1',
          status: 200,
          ok: true,
          body: {
            venueId: 'intafaced-practice',
            value: [
              {
                symbol: 'BTC-PERP',
                kind: 'perpetual',
                baseAsset: 'BTC',
                quoteAsset: 'USDC',
                lotSize: '0.00001',
                maxLeverageBps: 400_000,
                marginModes: ['cross', 'isolated'],
                marginTiers: {
                  known: true,
                  value: [
                    { fromNotional: '0', maxLeverageBps: 400_000 },
                    { fromNotional: '150000000', maxLeverageBps: 200_000 },
                  ],
                },
              },
            ],
          },
        },
        { kind: 'http.start', seq: 3, tMs: 20, rid: 'b1', method: 'GET', path: '/api/v1/venue/balances' },
        {
          kind: 'http.body',
          seq: 4,
          tMs: 30,
          rid: 'b1',
          status: 200,
          ok: true,
          body: {
            venueId: 'intafaced-practice',
            value: [{ asset: 'USDC', free: '1800', locked: '2950', total: '4750' }],
          },
        },
        { kind: 'http.start', seq: 5, tMs: 40, rid: 'p1', method: 'GET', path: '/api/v1/venue/positions' },
        {
          kind: 'http.body',
          seq: 6,
          tMs: 50,
          rid: 'p1',
          status: 200,
          ok: true,
          body: {
            venueId: 'intafaced-practice',
            value: [
              {
                symbol: 'BTC-PERP',
                side: 'long',
                size: '2.5',
                entryPrice: '49380',
                markPrice: '49199',
                unrealisedPnl: '-452.5',
                marginMode: 'isolated',
                margin: '2950',
                leverageBps: 400_000,
              },
            ],
          },
        },
        { kind: 'http.start', seq: 7, tMs: 60, rid: 'o1', method: 'GET', path: '/api/v1/venue/orders/open' },
        { kind: 'http.body', seq: 8, tMs: 70, rid: 'o1', status: 200, ok: true, body: { venueId: 'intafaced-practice', value: [] } },
        { kind: 'ws.open', seq: 9, tMs: 80, connId: 'ws-1', path: '/ws/mux' },
        {
          kind: 'ws.in',
          seq: 10,
          tMs: 1_000,
          connId: 'ws-1',
          data: { type: 'snapshot', marketId: 'BTC-PERP', bids: [['49198', '10']], asks: [['49200', '10']] },
        },
        { kind: 'ws.in', seq: 11, tMs: 1_000, connId: 'ws-1', data: { type: 'snapshot', marks: { 'BTC-PERP': '49199' } } },
        {
          kind: 'ws.in',
          seq: 12,
          tMs: 60_000,
          connId: 'ws-1',
          data: { type: 'snapshot', marketId: 'BTC-PERP', bids: [['49048', '10']], asks: [['49050', '10']] },
        },
        { kind: 'ws.in', seq: 13, tMs: 60_000, connId: 'ws-1', data: { type: 'update', marks: { 'BTC-PERP': '49049' } } },
        {
          kind: 'ws.in',
          seq: 14,
          tMs: 120_000,
          connId: 'ws-1',
          data: { type: 'snapshot', marketId: 'BTC-PERP', bids: [['48710', '10']], asks: [['48712', '10']] },
        },
        { kind: 'ws.in', seq: 15, tMs: 120_000, connId: 'ws-1', data: { type: 'update', marks: { 'BTC-PERP': '48711' } } },
        {
          kind: 'ws.in',
          seq: 16,
          tMs: 180_000,
          connId: 'ws-1',
          data: { type: 'snapshot', marketId: 'BTC-PERP', bids: [['48837', '10']], asks: [['48839', '10']] },
        },
        { kind: 'ws.in', seq: 17, tMs: 180_000, connId: 'ws-1', data: { type: 'update', marks: { 'BTC-PERP': '48838' } } },
      ],
      { startedAtMs: startMs },
    );

    const scenario = flightTapeToScenario(betaTape);
    expect(scenario.primaryMarket).toBe('BTC-PERP');
    expect(scenario.steps).toHaveLength(4);
    expect(formatAmount(scenario.initialCash)).toBe('1800');
    expect(scenario.initialPositions).toHaveLength(1);
    expect(formatAmount(scenario.initialPositions[0]?.margin ?? ZERO)).toBe('2950');
    expect(scenario.steps[0]?.quotes[0]?.bid).toBe(parseAmount('49198'));
    expect(scenario.steps[0]?.quotes[0]?.ask).toBe(parseAmount('49200'));
    // Honest gap reported for unrecorded funding & leading candles.
    expect(scenario.gaps.some((g) => /funding/i.test(g))).toBe(true);

    // Public snapshot matches T0 equity = 1800 cash + 2950 margin + 2.5*(49199 - 49380) = 4297.50 USDC.
    const pub = buildFlightPublicScenario(betaTape);
    expect(pub.startEquity).toBe(parseAmount('4297.5'));
    expect(pub.startCash).toBe(parseAmount('1800'));

    // Identical decisions produce zero difference.
    const same = await replayFlightCounterfactual(betaTape, { decisionB: null, decisionA: null });
    expect(same.identical).toBe(true);
    expect(same.difference).toBe(ZERO);
    expect(same.differenceCents).toBe(ZERO);

    // Setting a stop at 49,050 avoids forced liquidation at 48,711 and reconciles every dollar & cent.
    const withStop = await replayFlightCounterfactual(betaTape, {
      decisionB: {
        kind: 'protect',
        symbol: 'BTC-PERP',
        stopAction: 'set',
        stopPrice: parseAmount('49050'),
        targetAction: 'keep',
        targetPrice: null,
      },
    });
    expect(withStop.identical).toBe(false);
    expect(withStop.baseline.events.some((e) => e.what === 'liquidation')).toBe(true);
    expect(withStop.changed.events.some((e) => e.what === 'stop')).toBe(true);
    expect(withStop.changed.events.some((e) => e.what === 'liquidation')).toBe(false);
    expect(withStop.difference > ZERO).toBe(true);
    expect(withStop.receipt.reduce((s, line) => add(s, line.amount), ZERO)).toBe(withStop.difference);
    expect(withStop.receipt.reduce((s, line) => add(s, line.cents), ZERO)).toBe(withStop.differenceCents);
    expect(withStop.differenceCents).toBe(sub(roundToCent(withStop.changed.endEquity), roundToCent(withStop.baseline.endEquity)));

    // Candle-only fallback produces steps honestly and names the tick-by-tick gap.
    const candleOnlyTape = makeTape([
      { kind: 'http.start', seq: 1, tMs: 0, rid: 'c1', method: 'GET', path: '/api/v1/venue/candles', query: { symbol: 'ETH-PERP' } },
      {
        kind: 'http.body',
        seq: 2,
        tMs: 25,
        rid: 'c1',
        status: 200,
        ok: true,
        body: {
          value: [
            {
              openAt: '2026-12-24T18:15:00.000Z',
              openPrice: '1580',
              highPrice: '1585',
              lowPrice: '1575',
              closePrice: '1582',
              baseVolume: '100',
            },
          ],
        },
      },
    ]);
    const candleScenario = flightTapeToScenario(candleOnlyTape);
    expect(candleScenario.steps.length).toBe(4);
    expect(candleScenario.gaps.some((g) => /1-minute candles/i.test(g))).toBe(true);

    // Tape with no prices or candles refuses with a typed FlightScheduleError rather than inventing prices.
    const emptyTape = makeTape([{ kind: 'ui.press', seq: 1, tMs: 10, target: { tag: 'button' } }]);
    try {
      flightTapeToScenario(emptyTape);
      throw new Error('expected invalid_tape error');
    } catch (err) {
      expect(err).toBeInstanceOf(FlightScheduleError);
      if (err instanceof FlightScheduleError) expect(err.code).toBe('invalid_tape');
    }
  });

  // Catches: browser window.error "Uncaught TypeError: ..." prefix failing to match Playwright/sequencer pageerror verdicts; types do not cover runtime exception string formats.
  it('normalizes browser Uncaught prefixes and rejection name prefixes in computeVerdict without matching distinct faults', () => {
    const recordedError = makeTape([
      { kind: 'fault', seq: 1, tMs: 50, faultKind: 'error', name: 'Error', message: 'Uncaught TypeError: cannot read remainder' },
    ]);
    const replayedError = makeTape([
      { kind: 'fault', seq: 1, tMs: 55, faultKind: 'error', name: 'TypeError', message: 'cannot read remainder' },
    ]);
    const matched = computeVerdict({ recorded: recordedError, replayed: replayedError, elapsedMs: 120 });
    expect(matched.reproduced).toBe(true);
    expect(matched.matchedReason).toBe('fault');
    expect(matched.matchedFaultCount).toBe(1);

    const recordedRejection = makeTape([
      { kind: 'fault', seq: 1, tMs: 60, faultKind: 'rejection', name: 'UnhandledRejection', message: 'Error: stale bid 65432.50' },
    ]);
    const replayedRejection = makeTape([
      { kind: 'fault', seq: 1, tMs: 62, faultKind: 'rejection', name: 'Error', message: 'stale bid 65432.50' },
    ]);
    const matchedRej = computeVerdict({ recorded: recordedRejection, replayed: replayedRejection, elapsedMs: 120 });
    expect(matchedRej.reproduced).toBe(true);
    expect(matchedRej.matchedReason).toBe('fault');

    const distinctError = makeTape([
      { kind: 'fault', seq: 1, tMs: 55, faultKind: 'error', name: 'RangeError', message: 'cannot read remainder' },
    ]);
    const mismatched = computeVerdict({ recorded: recordedError, replayed: distinctError, elapsedMs: 120 });
    expect(mismatched.reproduced).toBe(false);
    expect(mismatched.firstDivergence?.field).toBe('fault.reason');
  });
});
