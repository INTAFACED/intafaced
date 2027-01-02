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
const asTreasury = () => bearer(['admin:treasury']);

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

const AGREED = { reason: 'the partner answered: no match', approvalId: 'appr-1', operationId: 'op-1' };

describe('/admin/status — control-plane summary', () => {
  it('refuses partner_cleared on the queue HTTP path without a screening partner', async () => {
    const h = await edge();
    const missing = await h.app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/disposition',
      headers: { authorization: await asOperator(), 'content-type': 'application/json' },
      payload: { itemId: 'no-such', status: 'partner_cleared', partnerRef: 'slot', ...AGREED },
    });
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({ ok: false, code: 'refuse.unknown_item' });
  });

  // Catches: one operator alone ending a case by naming a partner's answer.
  it('closes no case without a reason and a second person, whatever it is closed as', async () => {
    const h = await edge();
    const post = async (what: string, payload: Record<string, unknown>) =>
      h.app.inject({
        method: 'POST',
        url: `/admin/compliance/queue/${what}`,
        headers: { authorization: await asOperator(), 'content-type': 'application/json' },
        payload,
      });
    expect((await post('open', { id: 'case-1', kind: 'manual', subjectId: 'person-1' })).statusCode).toBe(200);
    for (const status of ['cleared', 'rejected', 'partner_cleared']) {
      const close = { itemId: 'case-1', status, partnerRef: 'ref-1' };
      expect((await post('disposition', close)).json()).toMatchObject({ code: 'edge.compliance_reason_required' });
      const alone = await post('disposition', { ...close, reason: AGREED.reason });
      expect([status, alone.statusCode]).toEqual([status, 400]);
    }
    expect((await post('disposition', { itemId: 'case-1', status: 'pending' })).statusCode).toBe(200);
  });
});

describe('trade.spot off: new risk refused, and the door out stays open', () => {
  const WHY = 'incident 2026-07-30, book quoting stale prices';

  it('REFUSES a new order once trade is halted — over tRPC and over the CCXT REST path', async () => {
    const h = await edge();
    expect((await flip(h, 'trade', true, WHY)).statusCode).toBe(200);

    const trpc = await h.app.inject({ method: 'POST', url: '/api/trade/trpc/orders.create' });
    expect(trpc.statusCode).toBe(503);
    expect(trpc.json()).toMatchObject({ code: 'edge.module_killed', module: 'trade' });

    const rest = await h.app.inject({ method: 'POST', url: '/api/v1/orders' });
    expect(rest.statusCode).toBe(503);
    expect(rest.json()).toMatchObject({ code: 'edge.module_killed', module: 'trade' });

    expect(h.reached).toEqual([]);
  });

  it('STILL LETS A USER CANCEL — over tRPC and over the CCXT REST path', async () => {
    const h = await edge();
    await flip(h, 'trade', true, WHY);

    expect((await h.app.inject({ method: 'POST', url: '/api/trade/trpc/orders.cancel' })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/v1/orders/8f3c1d2e-0000-4000-8000-000000000001' })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/v1/orders' })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/v1/orders?symbol=BTC/USDT' })).statusCode).toBe(200);

    expect(h.reached).toHaveLength(4);
  });

  it('comes back, so an incident can end', async () => {
    const h = await edge();
    await flip(h, 'trade', true, WHY);
    expect((await h.app.inject({ method: 'POST', url: '/api/v1/orders' })).statusCode).toBe(503);

    await flip(h, 'trade', false, 'feed recovered, resuming the market');
    expect((await h.app.inject({ method: 'POST', url: '/api/v1/orders' })).statusCode).toBe(200);
  });
});

describe('an errored switch check behaves as ENGAGED', () => {
  it('refuses every write when the switch itself throws', async () => {
    const app = Fastify({ logger: false });
    const reached: string[] = [];

    const broken = new KillSwitchState();
    broken.decide = () => {
      throw new Error('flag store unreachable');
    };

    registerKillSwitchGuard(app, broken);
    app.all('/api/*', async (req) => {
      reached.push(req.url);
      return { ok: true };
    });
    await app.ready();
    harness = { app, state: broken, reached };

    const res = await app.inject({ method: 'POST', url: '/api/v1/orders' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'edge.kill_switch_undecidable' });
    expect(reached).toEqual([]);
  });
});

describe('who can actually reach the switch', () => {
  const WHY = 'incident 2026-07-30, book quoting stale prices';

  it('refuses an operator who has not passed a second factor', async () => {
    const h = await edge();
    const res = await flip(h, 'trade', true, WHY, await bearer(['admin:write'], false));
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'mfa.required' });
    expect(h.state.isKilled('trade')).toBe(false);
  });

  it('refuses a halt with no usable reason', async () => {
    const h = await edge();
    expect((await flip(h, 'trade', true, 'oops')).statusCode).toBe(400);
    expect(h.state.isKilled('trade')).toBe(false);
  });

  it('refuses a halt with no approval ids — a typed-in second name is not approval', async () => {
    const h = await edge();
    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/kill-switches',
      headers: { authorization: await asOperator() },
      payload: { module: 'trade', disabled: true, reason: WHY, confirmOperatorId: CONFIRM },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'action_approval.missing' });
    expect(h.state.isKilled('trade')).toBe(false);
  });

  it('accepts two distinct operators and records the confirmer', async () => {
    const h = await edge();
    const res = await flip(h, 'trade', true, WHY);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ confirmOperatorId: CONFIRM, disabledModules: ['trade'] });
    expect(h.state.auditTrail()[0]).toMatchObject({ actor: OPERATOR, confirmOperatorId: CONFIRM });
  });

  it('refuses a module that does not exist rather than inventing one', async () => {
    const h = await edge();
    expect((await flip(h, 'not-a-module', true, WHY)).statusCode).toBe(400);
  });
});

describe('the console cannot arm a kill the edge cannot enforce', () => {
  const WHY = 'incident drill, attempting to halt a module outside the edge';

  it('refuses to halt `ws`, because svc-ws does not sit behind this edge', async () => {
    const h = await edge();
    const res = await flip(h, 'ws', true, WHY);

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('edge.invalid_kill_switch');
    expect(res.json().error).toContain('not through this edge');
    expect(h.state.isKilled('ws')).toBe(false);
  });
});

describe('the audit trail, read back over HTTP', () => {
  it('names who pulled it, when, what, and what it was before', async () => {
    const h = await edge();
    await flip(h, 'trade', true, 'incident 2026-07-30, book quoting stale prices');

    const read = await h.app.inject({ method: 'GET', url: '/admin/kill-switches', headers: { authorization: await asOperator() } });
    const [entry] = read.json().audit;

    expect(entry).toMatchObject({
      module: 'trade',
      actor: OPERATOR,
      reason: 'incident 2026-07-30, book quoting stale prices',
      previous: false,
      next: true,
      changed: true,
    });
    expect(Date.parse(entry.at)).not.toBeNaN();
  });
});

describe('the ledger freeze — the switch that halts all value movement', () => {
  const WHY = 'reconciliation mismatch on BTC, halting posting';

  function stubLedger() {
    const calls: { path: string; bearer: string; body: unknown }[] = [];
    const call: LedgerOperatorCall = async (path, _method, bearerHeader, body) => {
      calls.push({ path, bearer: bearerHeader, body });
      return { status: 200, body: { frozen: path === '/operator/freeze', actor: OPERATOR } };
    };
    return { calls, call };
  }

  it('refuses admin:write — halting a market is not the authority to halt the money plane', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/freeze',
      headers: { authorization: await asOperator() },
      payload: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('a founder with ledger:ops stops the books and reads them, without the second factor neither, and opens nothing else of the treasury', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);
    const ask = async (method: 'GET' | 'POST', url: string, mfa: boolean) =>
      (
        await h.app.inject({
          method,
          url,
          headers: { authorization: await bearer(['ledger:ops'], mfa) },
          ...(method === 'POST' ? { payload: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' } } : {}),
        })
      ).statusCode;
    for (const [method, url] of [
      ['GET', '/admin/ledger/freeze'],
      ['POST', '/admin/ledger/freeze'],
      ['POST', '/admin/ledger/unfreeze'],
    ] as const) {
      const before = calls.length;
      expect(await ask(method, url, false), url).toBe(401);
      expect(calls).toHaveLength(before);
      expect(await ask(method, url, true), url).toBe(200);
    }
    const before = calls.length;
    expect(await ask('POST', '/admin/ledger/reconcile', true)).toBe(403);
    expect(calls).toHaveLength(before);
  });

  it('accepts admin:treasury and forwards the operator OWN token', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);
    const auth = await asTreasury();

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/freeze',
      headers: { authorization: auth },
      payload: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(res.statusCode).toBe(200);

    expect(calls).toEqual([
      {
        path: '/operator/freeze',
        bearer: auth,
        body: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' },
      },
    ]);
  });

  it('refuses an unexplained freeze before it leaves the edge', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/freeze',
      headers: { authorization: await asTreasury() },
      payload: { reason: 'x' },
    });
    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('thaws, and carries no reason because a cleared freeze has none', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/unfreeze',
      headers: { authorization: await asTreasury() },
      payload: { approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(calls[0]).toMatchObject({
      path: '/operator/unfreeze',
      body: { approvalId: 'appr-1', operationId: 'op-1' },
    });
  });

  it('is not a proxy — an unnamed action is a 404, not a pass-through', async () => {
    const { calls, call } = stubLedger();
    const h = await edge(call);

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/post',
      headers: { authorization: await asTreasury() },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(calls).toEqual([]);
  });

  it('never turns an unreachable ledger into a success', async () => {
    const h = await edge(null);
    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/freeze',
      headers: { authorization: await asTreasury() },
      payload: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'edge.ledger_unreachable' });
  });

  it('passes a failing ledger through with its own status', async () => {
    const failing: LedgerOperatorCall = async () => ({ status: 502, body: { code: 'edge.ledger_unavailable' } });
    const h = await edge(failing);

    const res = await h.app.inject({
      method: 'POST',
      url: '/admin/ledger/freeze',
      headers: { authorization: await asTreasury() },
      payload: { reason: WHY, approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(res.statusCode).toBe(502);
  });
});

describe('money modules — same kill surface (D26-P2-10)', () => {
  const MONEY_MODULES = ['trade', 'pay', 'bank', 'p2p', 'agents'] as const;

  const SAMPLE_DOOR: Record<(typeof MONEY_MODULES)[number], string> = {
    trade: '/api/trade/trpc/convert.accept',
    pay: '/api/pay/v1/payments',
    bank: '/api/bank/trpc/spaces.create',
    p2p: '/api/p2p/trpc/disputes.open',
    agents: '/api/agents/trpc/run.complete',
  };

  it('REFUSES each money module sample door once killed — upstream never reached', async () => {
    const h = await edge();
    for (const module of MONEY_MODULES) {
      h.reached.length = 0;
      await flip(h, module, true, `D26-P2-10 refuse proof for ${module} public money door`);
      const res = await h.app.inject({ method: 'POST', url: SAMPLE_DOOR[module] });
      expect(res.statusCode, module).toBe(503);
      expect(res.json(), module).toMatchObject({ code: 'edge.module_killed', module });
      expect(h.reached, module).toEqual([]);
      await flip(h, module, false, `D26-P2-10 resume ${module} after refuse proof`);
    }
  });

  it('still points ledger at /admin/ledger/freeze — not a module flag on the same board family', async () => {
    const h = await edge();
    const res = await flip(h, 'ledger', true, 'D26-P2-10 must not arm a fake ledger module kill');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('/admin/ledger/freeze');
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
