import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { createAdminApi, type LedgerOperatorCall } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerKillSwitchGuard } from './control-plane.js';
import { KillSwitchState } from './kill-switch.js';
import { describeQuantHonestyDoorStatus } from './quant-honesty-status.js';

vi.stubEnv('APP_ENV', 'test');

const tokens: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const CONFIRM = '44444444-4444-4444-8444-444444444444';
const SESSION = '22222222-2222-4222-8222-222222222222';

async function bearer(scopes: string[], mfa = true, userId = OPERATOR): Promise<string> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'institutional', mfa }, tokens);
  return `Bearer ${token}`;
}

const asOperator = () => bearer(['admin:write']);

interface Harness {
  app: FastifyInstance;
  state: KillSwitchState;
  reached: string[];
}

let harness: Harness | null = null;

async function edge(ledger: LedgerOperatorCall | null = null, statePath?: string): Promise<Harness> {
  const app = Fastify({ logger: false });
  const state = new KillSwitchState({ statePath });
  const reached: string[] = [];

  registerKillSwitchGuard(app, state);
  registerAdminRoutes(app, createAdminApi(state, { tokens, ledger, approvals: stubApprovalConsumer(CONFIRM) }));

  app.all('/api/*', async (req) => {
    reached.push(`${req.method} ${req.url}`);
    return { ok: true };
  });

  await app.ready();
  harness = { app, state, reached };
  return harness;
}

afterEach(async () => {
  await harness?.app.close();
  harness = null;
});

async function flip(
  h: Harness,
  module: string,
  disabled: boolean,
  reason: string,
  auth?: string,
  confirmOperatorId: string | null = CONFIRM,
) {
  return h.app.inject({
    method: 'POST',
    url: '/admin/kill-switches',
    headers: { authorization: auth ?? (await asOperator()) },
    payload: { module, disabled, reason, confirmOperatorId, approvalId: 'appr-1', operationId: 'op-1' },
  });
}

describe('/admin/status — control-plane summary', () => {

  it('returns disabled count and ledgerConfigured without requiring treasury', async () => {
    const h = await edge();
    const WHY = 'status probe after manual halt of trade for book review';
    expect((await flip(h, 'trade', true, WHY)).statusCode).toBe(200);

    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      ok: boolean;
      disabledModules: string[];
      disabledCount: number;
      ledgerConfigured: boolean;
      auditCount: number;
      lastChange: { module: string } | null;
    };
    expect(body.ok).toBe(true);
    expect(body.disabledModules).toEqual(['trade']);
    expect(body.disabledCount).toBe(1);
    expect(body.ledgerConfigured).toBe(false);
    expect(body.auditCount).toBeGreaterThanOrEqual(1);
    expect(body.lastChange?.module).toBe('trade');
  });

  it('names modules outside the door and process-local kill durability', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      outsideTheDoor: Record<string, string>;
      enforceableModules: string[];
      killState: { persistence: string; multiReplicaShared: boolean; note: string };
      disabledModules: string[];
    };

    expect((body as { killMutateDualControl?: boolean }).killMutateDualControl).toBe(true);
    expect(body.outsideTheDoor.ws).toMatch(/socket\.ws-behind-the-edge|not through this edge/i);
    expect(body.outsideTheDoor.ledger).toMatch(/posting_freeze|admin\/ledger\/freeze/i);
    expect(body.outsideTheDoor.matching).toBeTruthy();
    expect(body.disabledModules).not.toContain('ws');
    expect(body.enforceableModules).toContain('trade');
    expect(body.enforceableModules).not.toContain('ws');
    expect(body.killState.multiReplicaShared).toBe(false);
    expect(body.killState.persistence === 'file' || body.killState.persistence === 'memory').toBe(true);
    expect(body.killState.note.length).toBeGreaterThan(20);
  });

  it('names edge.gateway as unenforced so status cannot invent a flag-only halt', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      liveKillControl: string;
      flagEdgeGateway: { key: string; enforced: boolean; note: string };
    };
    expect(body.liveKillControl).toBe('operator-kill-switch');
    expect(body.flagEdgeGateway).toMatchObject({ key: 'edge.gateway', enforced: false });
    expect(body.flagEdgeGateway.note).toMatch(/NOT_ENFORCED|does not stop the proxy/i);
  });

  it('surfaces network/freeze/compliance/analytics honesty on status', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      networkSignal: { declaration: string; partnerConfigured: boolean; accessCode: string };
      freezeAuthority: {
        soleKey: string;
        inventTradeFreezeOk: boolean;
        ledgerPostingOk: boolean;
      };
      complianceQueue: { empty: boolean; partnerConfigured: boolean };
      analytics: { mayLabelLive: boolean; surfaceStatus: string };
    };
    expect(body.networkSignal.declaration).toBe('unset');
    expect(body.networkSignal.partnerConfigured).toBe(false);
    expect(body.freezeAuthority.soleKey).toBe('ledger.posting');
    expect(body.freezeAuthority.inventTradeFreezeOk).toBe(false);
    expect(body.freezeAuthority.ledgerPostingOk).toBe(true);
    expect(body.complianceQueue.empty).toBe(true);
    expect(body.analytics.mayLabelLive).toBe(false);
    expect(body.analytics.surfaceStatus).not.toBe('ok');
  });

  it('surfaces quant honesty door status including composite assess path', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      quantHonesty: {
        compositeHonestyWired: boolean;
        inventsReturns: boolean;
        edgeDoorPathsAlignedWithDataLake: boolean;
        mountedOnControlPlane: boolean;
        notProxiedToSvcQuant: boolean;
        statusLine: string;
        doors: { path: string; package: string; method: string }[];
      };
    };
    expect(body.quantHonesty.compositeHonestyWired).toBe(true);
    expect(body.quantHonesty.inventsReturns).toBe(false);
    expect(body.quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(body.quantHonesty.mountedOnControlPlane).toBe(true);
    expect(body.quantHonesty.notProxiedToSvcQuant).toBe(true);
    expect(body.quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(body.quantHonesty.statusLine).toMatch(/backtest/i);
    expect(body.quantHonesty.statusLine).toMatch(/surface render/i);
    expect(body.quantHonesty.statusLine).toMatch(/composite assess/i);
    const doorPaths = body.quantHonesty.doors.map((door) => door.path);
    expect(doorPaths).toContain('/quant/honesty/assess-composite');
    expect(doorPaths).toContain('/quant/honesty/assess-surface-render');
    expect(doorPaths).toContain('/quant/honesty/assess-comparison-order');
    const byPath = Object.fromEntries(body.quantHonesty.doors.map((door) => [door.path, door.package]));
    expect(byPath['/quant/honesty/assess-surface-render']).toBe('@intafaced/connect-data-lake');
    expect(byPath['/quant/honesty/assess-composite']).toBe('composite');
    expect(byPath['/quant/honesty/assess-backtest']).toBe('@intafaced/quant-honesty');
    expect(byPath['/quant/honesty/assess-comparison-order']).toBe('@intafaced/quant-honesty');
    const methodsByPath = Object.fromEntries(body.quantHonesty.doors.map((door) => [door.path, door.method]));
    expect(methodsByPath['/quant/honesty/performance-labels']).toBe('GET');
    expect(methodsByPath['/quant/honesty/assess-backtest']).toBe('POST');
    expect(methodsByPath['/quant/honesty/assess-comparison-order']).toBe('POST');
    expect(methodsByPath['/quant/honesty/assess-surface-render']).toBe('POST');
    expect(body.quantHonesty.doors).toHaveLength(5);
    expect(doorPaths.sort()).toEqual(
      [
        '/quant/honesty/assess-backtest',
        '/quant/honesty/assess-comparison-order',
        '/quant/honesty/assess-composite',
        '/quant/honesty/assess-surface-render',
        '/quant/honesty/performance-labels',
      ].sort(),
    );
  });

  it('quant honesty status reports five unique doors with mount honesty flags (D65)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const { quantHonesty } = res.json() as {
      quantHonesty: {
        doors: { path: string }[];
        mountedOnControlPlane: boolean;
        notProxiedToSvcQuant: boolean;
        inventsReturns: boolean;
        compositeHonestyWired: boolean;
        edgeDoorPathsAlignedWithDataLake: boolean;
      };
    };
    expect(new Set(quantHonesty.doors.map((door) => door.path)).size).toBe(5);
    expect(quantHonesty.mountedOnControlPlane).toBe(true);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.compositeHonestyWired).toBe(true);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
  });

  it('quant honesty statusLine names all door families over HTTP (D67)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const { quantHonesty } = res.json() as {
      quantHonesty: { statusLine: string; doors: unknown[] };
    };
    expect(quantHonesty.statusLine).toMatch(/backtest/i);
    expect(quantHonesty.statusLine).toMatch(/comparison/i);
    expect(quantHonesty.statusLine).toMatch(/labels/i);
    expect(quantHonesty.statusLine).toMatch(/surface render/i);
    expect(quantHonesty.statusLine).toMatch(/composite assess/i);
    expect(quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(quantHonesty.doors).toHaveLength(5);
  });

  it('quant honesty doors report package and method per path over HTTP (D71)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const { quantHonesty } = res.json() as {
      quantHonesty: { doors: { path: string; package: string; method: string }[] };
    };
    const byPath = Object.fromEntries(quantHonesty.doors.map((door) => [door.path, door]));
    expect(byPath['/quant/honesty/assess-backtest']).toMatchObject({ method: 'POST', package: '@intafaced/quant-honesty' });
    expect(byPath['/quant/honesty/assess-comparison-order']).toMatchObject({ method: 'POST', package: '@intafaced/quant-honesty' });
    expect(byPath['/quant/honesty/performance-labels']).toMatchObject({ method: 'GET', package: '@intafaced/quant-honesty' });
    expect(byPath['/quant/honesty/assess-surface-render']).toMatchObject({ method: 'POST', package: '@intafaced/connect-data-lake' });
    expect(byPath['/quant/honesty/assess-composite']).toMatchObject({ method: 'POST', package: 'composite' });
    expect(quantHonesty.doors).toHaveLength(5);
  });

  it('quant honesty HTTP admin status mirrors describeQuantHonestyDoorStatus board (D75)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const { quantHonesty } = res.json() as {
      quantHonesty: {
        statusLine: string;
        mountedOnControlPlane: boolean;
        notProxiedToSvcQuant: boolean;
        inventsReturns: boolean;
        compositeHonestyWired: boolean;
        edgeDoorPathsAlignedWithDataLake: boolean;
        doors: { path: string; package: string; method: string }[];
      };
    };
    const status = describeQuantHonestyDoorStatus();
    expect(quantHonesty.mountedOnControlPlane).toBe(status.mountedOnControlPlane);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(status.notProxiedToSvcQuant);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.compositeHonestyWired).toBe(status.compositeHonestyWired);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(quantHonesty.doors.map((door) => door.path).sort()).toEqual(status.doors.map((door) => door.path).sort());
  });

  it('quant honesty HTTP admin status full board complete (D77)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const { quantHonesty } = res.json() as {
      quantHonesty: {
        statusLine: string;
        mountedOnControlPlane: boolean;
        notProxiedToSvcQuant: boolean;
        inventsReturns: boolean;
        compositeHonestyWired: boolean;
        edgeDoorPathsAlignedWithDataLake: boolean;
        doors: { path: string; package: string; method: string }[];
      };
    };
    const status = describeQuantHonestyDoorStatus();
    expect(quantHonesty.statusLine).toBe(status.statusLine);
    expect(quantHonesty.mountedOnControlPlane).toBe(true);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.compositeHonestyWired).toBe(true);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.doors).toHaveLength(5);
    for (const door of status.doors) {
      expect(quantHonesty.doors).toContainEqual(door);
    }
  });

  it('quant honesty HTTP admin status denon board complete (D79)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
  });

  it('quant honesty HTTP admin status denon board complete (D81)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(quantHonesty.mountedOnControlPlane).toBe(true);
    expect(quantHonesty.compositeHonestyWired).toBe(true);
    expect(quantHonesty.doors.map((door) => door.package)).toEqual([
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/connect-data-lake',
      'composite',
    ]);
  });

  it('quant honesty HTTP admin status denon board complete (D83)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D85)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(quantHonesty.mountedOnControlPlane).toBe(true);
    expect(quantHonesty.compositeHonestyWired).toBe(true);
    expect(quantHonesty.doors.map((door) => door.package)).toEqual([
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/connect-data-lake',
      'composite',
    ]);
  });

  it('quant honesty HTTP admin status denon board complete (D87)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D89)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.statusLine).toMatch(/not proxied to svc-quant/i);
    expect(quantHonesty.mountedOnControlPlane).toBe(true);
    expect(quantHonesty.compositeHonestyWired).toBe(true);
    expect(quantHonesty.doors.map((door) => door.package)).toEqual([
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/quant-honesty',
      '@intafaced/connect-data-lake',
      'composite',
    ]);
  });

  it('quant honesty HTTP admin status denon board complete (D91)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D93)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D95)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D97)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D99)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D101)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D103)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D105)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D107)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D109)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D111)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D113)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D115)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D117)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('quant honesty HTTP admin status denon board complete (D119)', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: await asOperator() },
    });
    expect(res.statusCode).toBe(200);
    const status = describeQuantHonestyDoorStatus();
    const { quantHonesty } = res.json() as { quantHonesty: ReturnType<typeof describeQuantHonestyDoorStatus> };
    expect(quantHonesty).toEqual(status);
    expect(quantHonesty.doors).toHaveLength(5);
    expect(quantHonesty.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(quantHonesty.inventsReturns).toBe(false);
    expect(quantHonesty.notProxiedToSvcQuant).toBe(true);
  });

  it('refuses partner_cleared on the queue HTTP path without a screening partner', async () => {
    const h = await edge();
    const missing = await h.app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/disposition',
      headers: { authorization: await asOperator(), 'content-type': 'application/json' },
      payload: { itemId: 'no-such', status: 'partner_cleared', partnerRef: 'slot' },
    });
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({ ok: false, code: 'refuse.unknown_item' });
  });
});











it('a failed durable resume returns an error and keeps new commitments halted', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'edge-durable-http-'));
  const statePath = join(directory, 'state.json');
  try {
    writeFileSync(statePath, JSON.stringify({ killed: [] }));
    const h = await edge(null, statePath);
    expect((await flip(h, 'trade', true, 'incident requires durable halt')).statusCode).toBe(200);
    const auditBefore = h.state.auditTrail();
    unlinkSync(statePath);
    mkdirSync(statePath);
    const refused = await flip(h, 'trade', false, 'attempt durable incident resume');
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ code: 'edge.invalid_kill_switch' });
    expect(refused.json()).not.toHaveProperty('changed');
    expect(h.state.isKilled('trade')).toBe(true);
    expect(h.state.auditTrail()).toEqual(auditBefore);
    expect((await h.app.inject({ method: 'POST', url: '/api/v1/orders' })).statusCode).toBe(503);
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/orders' })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/v1/orders/id' })).statusCode).toBe(200);
    expect(new KillSwitchState({ statePath }).isKilled('trade')).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([undefined, '{corrupt'])(
  'untrusted file-backed startup blocks commitments but permits reads and cancellation (%s)',
  async (body) => {
    const directory = mkdtempSync(join(tmpdir(), 'edge-boot-http-'));
    const statePath = join(directory, 'state.json');
    try {
      if (body !== undefined) writeFileSync(statePath, body);
      const h = await edge(null, statePath);
      expect(h.state.isKilled('trade')).toBe(true);
      expect((await h.app.inject({ method: 'POST', url: '/api/v1/orders' })).statusCode).toBe(503);
      expect((await h.app.inject({ method: 'GET', url: '/api/v1/orders' })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'DELETE', url: '/api/v1/orders/id' })).statusCode).toBe(200);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
