import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
  type QuantSignalRules,
} from '@intafaced/contracts';
import { QUANT_BACKTEST_GET } from '@intafaced/contracts/quant-backtest-procedures';
import { QUANT_RESULT_SHARE_EMBED } from '@intafaced/contracts/quant-result-share-procedures';
import { createQuantRouter } from '../router.js';
import { refuseQuantRepository } from '../db-open.js';
import { QUANT_DATABASE_POOL_MAX_UNSET, QUANT_DATABASE_URL_UNSET } from '../errors.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import type { RunRepository } from '../runs/repository.js';
import type { ShareLink, ShareRepository } from '../share/repository.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import { tradeFeePort, tradeHistoryPort } from '../engine/ports.js';

// J-algo-dev-02 (AL-backtest-04, AL-report-03): the stored-run read and the share embed are answered through their
// records, and every refusal either one sends is one its record declares.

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

const SECRET = 'a-quant-run-read-embed-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');
const NOW = T0 + 48 * HOUR;
const TOKEN = 'placeholder-share-token';
const ORIGIN = 'https://embed.test';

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

/** One active link per run: a token matches only the run it was made for, and only while it is not revoked. */
function shareBook(links: Map<string, { link: ShareLink; token: string }>): ShareRepository {
  const refuse = async (): Promise<never> => {
    throw new Error('not used by the embed');
  };
  return {
    list: refuse,
    create: refuse,
    revoke: refuse,
    openPublic: refuse,
    matchActive: async ({ accountId, runId, token }) => {
      const found = links.get(runId);
      return found && found.link.accountId === accountId && found.link.revokedAt === null && found.token === token ? found.link : null;
    },
  };
}

type Share = { rate: number | null; windowSec: number | null; embedOrigins: readonly string[] | null };
const SHARE_SET: Share = { rate: 5, windowSec: 60, embedOrigins: [ORIGIN] };

function setup(options: { runs?: RunRepository; share?: Share } = {}) {
  const fetch = tradeFetch();
  const runs = options.runs ?? createMemoryRunRepository(RUN_RESULT_MAX_BYTES);
  const links = new Map<string, { link: ShareLink; token: string }>();
  const share = options.share ?? SHARE_SET;
  const appRouter = createQuantRouter({
    wired: true,
    venueVaultSet: false,
    limits: { maxOps: 5_000, maxSource: 8_000 },
    strategies: createMemoryStrategyRepository(),
    runs,
    history: tradeHistoryPort({ tradeUrl: 'http://trade.test', now: () => NOW, fetch }),
    fees: tradeFeePort({ tradeUrl: 'http://trade.test', fetch }),
    now: () => NOW,
    share: { repository: shareBook(links), rate: share.rate, windowSec: share.windowSec, embedOrigins: share.embedOrigins },
  });
  return { a: appRouter.createCaller(signed(ACCOUNT_A)), b: appRouter.createCaller(signed(ACCOUNT_B)), runs, links };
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

function linkFor(runId: string, accountId = ACCOUNT_A, revokedAt: string | null = null): { link: ShareLink; token: string } {
  return {
    token: TOKEN,
    link: {
      runId,
      accountId,
      seq: 0,
      key: `result.share:${runId}:0`,
      tokenHash: 'hash',
      createdAt: new Date(NOW).toISOString(),
      revokedAt,
    },
  };
}

/** The refusal's code and status as the caller receives them. */
async function refusalOf(call: Promise<unknown>): Promise<{ code: string; status: string }> {
  const err = (await call.then(
    () => null,
    (e: unknown) => e,
  )) as { message?: string; code?: string } | null;
  if (err === null) throw new Error('the call answered; a refusal was expected');
  return { code: /^(quant\.[a-z0-9_]+)/.exec(err.message ?? '')?.[1] ?? `unnamed: ${err.message}`, status: err.code ?? '' };
}

describe('backtest.get through its record', () => {
  // Catches: the stored-run read losing its owner check once it moved onto a record, so one account reads another's run
  // by its id; the record's schemas and types say nothing about whose run it is, and only a pg test covered it before.
  it('answers the owner with the run, and reads another account’s run as not found, the same as no run', async () => {
    const { a, b } = setup();
    const { strategyId, runId } = await barRun(a);
    const own = await a.backtest.get({ runId });
    expect(QUANT_BACKTEST_GET.output.parse(own)).toEqual(own);
    expect(own).toMatchObject({ runId, kind: 'backtest', strategyId, strategyVersion: 1, outcome: 'ok' });
    expect(own.finished).not.toBeNull();
    expect(await refusalOf(b.backtest.get({ runId }))).toEqual({ code: 'quant.run_not_found', status: 'NOT_FOUND' });
    expect(await refusalOf(a.backtest.get({ runId: 'no-such-run' }))).toEqual({ code: 'quant.run_not_found', status: 'NOT_FOUND' });
  });

  // Catches: a blank database setting answering as an unnamed server error, or as a code the record does not declare
  // (strict mode throws then); nothing else drives the read against a refused repository.
  it('refuses by name when the database settings are blank, each with the status its record declares', async () => {
    for (const code of [QUANT_DATABASE_URL_UNSET, QUANT_DATABASE_POOL_MAX_UNSET]) {
      const { a } = setup({ runs: refuseQuantRepository<RunRepository>(code, 'blank') });
      expect(await refusalOf(a.backtest.get({ runId: 'r-1' }))).toEqual({ code, status: QUANT_BACKTEST_GET.refusals[code] });
    }
  });
});

describe('result.share.embed through its record', () => {
  // Catches: the snippet handed out for a token that is not this run's active link (another run's, a revoked one, or
  // another account's run), or a refusal sent that the record does not declare; no other test calls the embed in memory.
  it('gives the owner the snippet for the active link, and refuses every other case by name', async () => {
    const { a, b, links } = setup();
    const { runId } = await barRun(a);
    links.set(runId, linkFor(runId));
    const shown = await a.result.share.embed({ runId, token: TOKEN });
    expect(QUANT_RESULT_SHARE_EMBED.output.parse(shown)).toEqual(shown);
    expect(shown.origins).toEqual([ORIGIN]);
    expect(shown.snippet).toContain(TOKEN);

    const refusals: [string, Promise<unknown>][] = [
      ['quant.share_token_unset', a.result.share.embed({ runId })],
      ['quant.share_token_unset', a.result.share.embed({ runId, token: '  ' })],
      ['quant.share_token_unset', a.result.share.embed({ runId, token: 7 })],
      ['quant.share_not_found', a.result.share.embed({ runId, token: 'another-token' })],
      ['quant.run_not_found', b.result.share.embed({ runId, token: TOKEN })],
      ['quant.run_not_found', a.result.share.embed({ runId: 'no-such-run', token: TOKEN })],
    ];
    for (const [code, call] of refusals) {
      expect(await refusalOf(call)).toEqual({ code, status: QUANT_RESULT_SHARE_EMBED.refusals[code] });
    }

    links.set(runId, linkFor(runId, ACCOUNT_A, new Date(NOW).toISOString()));
    expect(await refusalOf(a.result.share.embed({ runId, token: TOKEN }))).toEqual({ code: 'quant.share_not_found', status: 'NOT_FOUND' });
  });

  // Catches: a blank owner setting (embed origins, share rate or window) handing out a snippet or
  // failing unnamed; the owner leaves each blank on purpose and the record must name each refusal.
  it('refuses by name when an owner setting is blank, before it reads the link', async () => {
    const cases: [string, Share][] = [
      ['quant.embed_origins_unset', { ...SHARE_SET, embedOrigins: null }],
      ['quant.embed_origins_unset', { ...SHARE_SET, embedOrigins: [] }],
      ['quant.share_rate_unset', { ...SHARE_SET, rate: null }],
      ['quant.share_window_unset', { ...SHARE_SET, windowSec: null }],
    ];
    for (const [code, share] of cases) {
      const { a, links } = setup({ share });
      const { runId } = await barRun(a);
      links.set(runId, linkFor(runId));
      expect(await refusalOf(a.result.share.embed({ runId, token: TOKEN }))).toEqual({
        code,
        status: QUANT_RESULT_SHARE_EMBED.refusals[code],
      });
    }
  });
});
