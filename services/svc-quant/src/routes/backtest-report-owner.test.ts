import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
} from '@intafaced/contracts/edge';
import type { QuantSignalRules } from '@intafaced/contracts';
import { QUANT_BACKTEST_REPORT } from '@intafaced/contracts/quant-backtest-procedures';
import { createQuantRouter } from '../router.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import { tradeFeePort, tradeHistoryPort } from '../engine/ports.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
  vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const SECRET = 'a-quant-report-owner-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');
const NOW = T0 + 48 * HOUR;

const RULES: QuantSignalRules = {
  symbol: 'BTC/USDT',
  barSize: '1h',
  signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow: '2' },
  sizing: { kind: 'quantity', value: '1' },
  exit: { stopLossPercent: '', takeProfitPercent: '' },
};
const CLOSES = ['100', '100', '100', '110', '120', '130', '115', '100'];

function signed(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  });
  return edgeContext({
    headers: {
      'x-intafaced-region': 'DE',
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE'),
    },
    id: `req-${userId}`,
  });
}

function tradeFetch() {
  const candles = CLOSES.map((close, i) => {
    const open = i === 0 ? close : CLOSES[i - 1]!;
    const high = Number(open) > Number(close) ? open : close;
    const low = Number(open) < Number(close) ? open : close;
    return [T0 + i * HOUR, open, high, low, close, '1'];
  });
  const routes: Record<string, unknown> = {
    '/api/v1/ohlcv/BTC%2FUSDT': candles,
    '/api/v1/fees/published': { version: 'local-test:v1', fees: { 'BTC/USDT': { makerBps: 8, takerBps: 10 } } },
  };
  return async (url: string) => {
    const body = routes[url.replace('http://trade.test', '').split('?')[0]!];
    if (body === undefined) throw new Error(`no route ${url}`);
    return { ok: true, status: 200, json: async () => body };
  };
}

function setup() {
  const fetch = tradeFetch();
  const appRouter = createQuantRouter({
    wired: true,
    venueVaultSet: false,
    limits: { maxOps: 5_000, maxSource: 8_000 },
    strategies: createMemoryStrategyRepository(),
    runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
    history: tradeHistoryPort({ tradeUrl: 'http://trade.test', now: () => NOW, fetch }),
    fees: tradeFeePort({ tradeUrl: 'http://trade.test', fetch }),
    now: () => NOW,
  });
  return { a: appRouter.createCaller(signed(ACCOUNT_A)), b: appRouter.createCaller(signed(ACCOUNT_B)) };
}

async function barRun(a: ReturnType<typeof setup>['a']) {
  const strategy = await a.studio.save({
    name: 'cross',
    blocks: [],
    modules: RULES,
    risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
    cash: '1000',
    environment: 'paper',
    clientStrategyId: 'client-rules',
    idempotencyKey: 'studio.save:client-rules',
  });
  const run = await a.backtest.start({
    strategyId: strategy.id,
    strategyVersion: 1,
    cash: '1000',
    from: new Date(T0).toISOString(),
    to: new Date(T0 + CLOSES.length * HOUR).toISOString(),
    fillTiming: 'next_open',
    costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
  });
  return { strategyId: strategy.id, runId: run.runId };
}

async function refusalOf(call: Promise<unknown>): Promise<{ code: string; status: string }> {
  const err = (await call.then(
    () => null,
    (e: unknown) => e,
  )) as { message?: string; code?: string } | null;
  if (err === null) throw new Error('the call answered; a refusal was expected');
  return { code: /^(quant\.[a-z0-9_]+)/.exec(err.message ?? '')?.[1] ?? `unnamed: ${err.message}`, status: err.code ?? '' };
}

describe('backtest.report through its record', () => {
  // Catches: a report handed to another account, or a refusal sent that the record does not declare.
  it('gives the owner the report, and refuses another account and an unknown run by name', async () => {
    const { a, b } = setup();
    const { runId } = await barRun(a);
    const shown = await a.backtest.report({ runId });
    expect(QUANT_BACKTEST_REPORT.output.parse(shown)).toEqual(shown);
    expect(shown.runId).toBe(runId);

    for (const call of [b.backtest.report({ runId }), a.backtest.report({ runId: 'no-such-run' })]) {
      expect(await refusalOf(call)).toEqual({
        code: 'quant.run_not_found',
        status: QUANT_BACKTEST_REPORT.refusals['quant.run_not_found'],
      });
    }
  });
});
