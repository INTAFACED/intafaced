import { describe, expect, it } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
} from '@intafaced/contracts';
import { TRADE_LIVE_RUNS_LIST } from '@intafaced/contracts/trade-live-runs-procedures';
import { NO_JUDGEMENT } from '../engine/run.js';
import { createMemoryLifecycleRepository } from '../lifecycle/memory-repository.js';
import { createQuantRouter } from '../router.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import {
  forwardedPrincipal,
  memoryAgentPermissionRead,
  missingAgentPermissionRead,
  tradeAgentPermissionRead,
  type AgentPermissionRead,
} from './agent-permission.js';

// J-algo-dev-06 #5 (AL-risk-01) at svc-quant's risk door: the trading switch only turns on with every cap set and, while
// the platform's live switch is on, the agent permission the person's wallet signed for the version on its sub-account,
// as svc-trade lists it; while live is off every answer says so, for the screen to put in words. All values are TEST.
const SECRET = 'a-quant-risk-agent-permission-test-edge-secret';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OPERATOR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CAPS = { depositPercent: '10', maxPositionNotional: '500', maxDailyLoss: '50', equityFloor: '900' };
const SUB = '0x00000000000000000000000000000000000000a1';

function headersOf(userId: string, scopes: string[]) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return { 'x-intafaced-region': 'DE', [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE') };
}

/** The tRPC context as index.ts builds it: the edge principal and the person's own headers, to ask svc-trade as them. */
function ctxOf(userId: string, scopes: string[] = ['trade:read']) {
  const headers = headersOf(userId, scopes);
  return { ...edgeContext({ headers, id: `req-${userId}` }), forwarded: forwardedPrincipal(headers) };
}

function setup(agentPermissions?: AgentPermissionRead) {
  const app = createQuantRouter({
    wired: true,
    venueVaultSet: false,
    limits: { maxOps: 5_000, maxSource: 8_000 },
    strategies: createMemoryStrategyRepository(),
    runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
    lifecycle: createMemoryLifecycleRepository(),
    judgement: NO_JUDGEMENT,
    ...(agentPermissions ? { agentPermissions } : {}),
  });
  const writer = app.createCaller(ctxOf(OPERATOR, ['admin:write']));
  let n = 0;
  return {
    a: app.createCaller(ctxOf(ACCOUNT_A)),
    live: (value: string | null) =>
      writer.ops.criteria.set({ name: 'live.enabled', value, reason: 'LOCAL TEST', idempotencyKey: `live:${(n += 1)}` }),
  };
}

async function saved(a: ReturnType<typeof setup>['a'], name = 'TEST blocks') {
  const s = await a.studio.save({
    name,
    blocks: [{ side: 'buy', symbol: 'BTC-PERP', qty: '0.001' }],
    modules: null,
    risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
    cash: '1000',
    environment: 'paper',
    clientStrategyId: `client-${name}`,
    idempotencyKey: `save-${name}`,
  });
  await a.risk.set({ strategyId: s.id, caps: CAPS, floorPolicy: '' });
  return s;
}

describe('J-algo-dev-06 #5: the trading switch turns on only with every cap set and the wallet’s signed agent permission', () => {
  it('J-algo-dev-06 #5 while the platform live flag is off every risk answer says live is off, for the screen to put in words', async () => {
    const t = setup(memoryAgentPermissionRead());
    const s = await saved(t.a);
    expect((await t.a.risk.get({ strategyId: s.id })).liveEnabled).toBe(false);
    // Off, the switch governs nothing live: it turns on with the caps alone and still says live is off.
    const on = await t.a.risk.trading({ strategyId: s.id, on: true });
    expect(on).toMatchObject({ liveEnabled: false, trading: { on: true, version: 1 } });
    await t.live('on');
    expect((await t.a.risk.get({ strategyId: s.id })).liveEnabled).toBe(true);
    await t.live(null);
    expect((await t.a.risk.get({ strategyId: s.id })).liveEnabled).toBe(false);
  });

  it('J-algo-dev-06 #5 with live on, a blank cap refuses by name first and the switch stays off', async () => {
    const t = setup(memoryAgentPermissionRead());
    const s = await saved(t.a);
    await t.live('on');
    await t.a.risk.set({ strategyId: s.id, caps: { ...CAPS, maxDailyLoss: '' }, floorPolicy: '' });
    await expect(t.a.risk.trading({ strategyId: s.id, on: true })).rejects.toThrow(
      /^quant\.risk_cap_unset — trading stays off — still blank: Daily loss cap$/,
    );
    expect((await t.a.risk.get({ strategyId: s.id })).trading.on).toBe(false);
  });

  it('J-algo-dev-06 #5 with live on and every cap set, no signed agent permission refuses naming it and the switch stays off', async () => {
    const read = memoryAgentPermissionRead();
    const t = setup(read);
    const s = await saved(t.a);
    await t.live('on');
    // Still signing, revoked, another version or another strategy: none is the wallet's signed permission for this one.
    read.rows.push(
      { runId: 'r-1', strategyId: s.id, strategyVersion: 1, subAccount: SUB, permission: 'signing' },
      { runId: 'r-2', strategyId: s.id, strategyVersion: 1, subAccount: SUB, permission: 'revoked' },
      { runId: 'r-3', strategyId: s.id, strategyVersion: 2, subAccount: SUB, permission: 'active' },
      { runId: 'r-4', strategyId: 'another', strategyVersion: 1, subAccount: SUB, permission: 'active' },
    );
    await expect(t.a.risk.trading({ strategyId: s.id, on: true })).rejects.toThrow(
      /^quant\.agent_permission_unsigned — trading stays off — your wallet has not signed the agent permission for version 1 on its sub-account$/,
    );
    expect((await t.a.risk.get({ strategyId: s.id })).trading).toEqual({ on: false, version: null, offByNewVersion: false });
  });

  it('J-algo-dev-06 #5 with live on, every cap set and the venue listing the signed agent permission, the switch turns on', async () => {
    const read = memoryAgentPermissionRead();
    const t = setup(read);
    const s = await saved(t.a);
    await t.live('on');
    read.rows.push({ runId: 'r-1', strategyId: s.id, strategyVersion: 1, subAccount: SUB, permission: 'active' });
    const on = await t.a.risk.trading({ strategyId: s.id, on: true });
    expect(on).toMatchObject({ liveEnabled: true, unset: [], trading: { on: true, version: 1, offByNewVersion: false } });
    // Turning it off asks nothing.
    read.down = true;
    expect((await t.a.risk.trading({ strategyId: s.id, on: false })).trading.on).toBe(false);
  });

  it('J-algo-dev-06 #5 a permission that cannot be read is never read as signed: unwired or down refuses and the switch stays off', async () => {
    const unwired = setup(missingAgentPermissionRead());
    const s1 = await saved(unwired.a);
    await unwired.live('on');
    await expect(unwired.a.risk.trading({ strategyId: s1.id, on: true })).rejects.toThrow(
      /^quant\.agent_permission_unavailable — the trading switch stays off — svc-trade is not wired \(TRADE_URL is unset\)/,
    );
    const read = memoryAgentPermissionRead();
    read.down = true;
    const down = setup(read);
    const s2 = await saved(down.a);
    await down.live('on');
    await expect(down.a.risk.trading({ strategyId: s2.id, on: true })).rejects.toThrow(/^quant\.agent_permission_unavailable/);
    expect((await down.a.risk.get({ strategyId: s2.id })).trading.on).toBe(false);
  });
});

describe('J-algo-dev-06 #5: svc-trade is asked through its record, as the person', () => {
  const headers = headersOf(ACCOUNT_A, ['trade:read']);
  const forwarded = forwardedPrincipal(headers);

  function fake(status: number, body: unknown) {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { seen, read: tradeAgentPermissionRead({ tradeUrl: 'http://svc-trade.test/', fetchFn }) };
  }

  it('J-algo-dev-06 #5 reads the record’s route with the person’s own principal byte for byte, and picks the active permission for the version', async () => {
    const { seen, read } = fake(200, {
      runs: [
        { runId: 'r-1', strategyId: 's-1', strategyVersion: 1, subAccount: SUB, permission: 'revoked', state: 'stopped' },
        { runId: 'r-2', strategyId: 's-1', strategyVersion: 1, subAccount: SUB, permission: 'active', state: 'running' },
      ],
    });
    expect(await read.activeFor(forwarded, 's-1', 1)).toEqual({
      runId: 'r-2',
      strategyId: 's-1',
      strategyVersion: 1,
      subAccount: SUB,
      permission: 'active',
    });
    expect(await read.activeFor(forwarded, 's-1', 2)).toBeNull();
    expect(seen[0]!.url).toBe(`http://svc-trade.test${TRADE_LIVE_RUNS_LIST.path}`);
    expect(seen[0]!.headers[EDGE_PRINCIPAL_HEADER]).toBe(headers[EDGE_PRINCIPAL_HEADER]);
    expect(seen[0]!.headers[EDGE_SIGNATURE_HEADER]).toBe(headers[EDGE_SIGNATURE_HEADER]);
  });

  it('J-algo-dev-06 #5 a refusal, an answer outside the record or no principal to forward refuses unavailable; nothing is assumed', async () => {
    await expect(fake(404, { intafacedCode: 'trade.user_venue_off' }).read.activeFor(forwarded, 's-1', 1)).rejects.toThrow(
      /^quant\.agent_permission_unavailable — the trading switch stays off — svc-trade refused the read \(404\)/,
    );
    await expect(fake(200, { runs: [{ runId: 'r-1' }] }).read.activeFor(forwarded, 's-1', 1)).rejects.toThrow(
      /^quant\.agent_permission_unavailable — .* did not answer within its record/,
    );
    const { seen, read } = fake(200, { runs: [] });
    await expect(read.activeFor({}, 's-1', 1)).rejects.toThrow(/can only be asked as the signed-in person/);
    expect(seen).toHaveLength(0);
  });
});
