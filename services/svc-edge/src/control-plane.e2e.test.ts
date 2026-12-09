import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { createAdminApi, type LedgerOperatorCall } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerKillSwitchGuard } from './control-plane.js';
import { KillSwitchState } from './kill-switch.js';

// These suites read the live process env for the sanctions-screening posture. An
// unset APP_ENV is production-like and refuses by design, so they declare the test env.
vi.stubEnv('APP_ENV', 'test');

/**
 * PULLING THE SWITCH, END TO END (§14.6).
 *
 * The DoD gate lists "kill-switch verified reachable from apps/admin" as a
 * manual sign-off item, and a kill-switch nobody has ever pulled is not a
 * kill-switch. So this file does not assert that an endpoint returns 200. It
 * mints a real operator token, sends a real HTTP request to the real
 * `/admin/kill-switches` route, and then sends real traffic at the modules to
 * prove the BEHAVIOUR changed.
 *
 * ── Why this is end-to-end and not a mock of one ────────────────────────────
 *
 * `registerKillSwitchGuard` and `registerAdminRoutes` are the same two functions
 * `index.ts` calls, in the same order, on the same kind of Fastify instance.
 * Nothing here is a parallel copy of the rule — a switch verified only through a
 * test-only path is not verified. What is stubbed is only what is on the far
 * side of the perimeter: the upstream services, which stand in for svc-trade,
 * svc-protocol and svc-token, and answer 200 so that a refusal can only have
 * come from the switch.
 *
 * The one thing this cannot cover is the proxy handler in `index.ts`, which
 * reads `env` and listens at module scope. It does not need to: the guard is an
 * `onRequest` hook, so it runs strictly before any handler, and a request that
 * the hook refuses never reaches one.
 */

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

/** An operator who may halt a module. */
const asOperator = () => bearer(['admin:write']);

interface Harness {
  app: FastifyInstance;
  state: KillSwitchState;
  /** Every upstream call the stub services saw. Empty means nothing got through. */
  reached: string[];
}

let harness: Harness | null = null;

async function edge(ledger: LedgerOperatorCall | null = null, statePath?: string): Promise<Harness> {
  const app = Fastify({ logger: false });
  const state = new KillSwitchState({ statePath });
  const reached: string[] = [];

  // THE SAME TWO CALLS `index.ts` MAKES, in the same order.
  registerKillSwitchGuard(app, state);
  registerAdminRoutes(app, createAdminApi(state, { tokens, ledger, approvals: stubApprovalConsumer(CONFIRM) }));

  // The far side of the perimeter. Answers 200 to everything, so a non-200 can
  // only have come from the switch — which is the whole point of the assertion.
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

/** Flip a switch the way an operator does: over HTTP, with a token, a reason, and a confirmer. */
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

// ─────────────────────────────────────────────────────────────────────────────
// A-P5-OPS — operator status surface (summary without treasury)
// ─────────────────────────────────────────────────────────────────────────────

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

  /**
   * THE residual that made a green console a lie: `ws` is not behind this edge.
   * Status must name the gap so an operator never reads "disabledModules"
   * and invents a halted market-data socket. Multi-replica share must stay
   * explicitly false — inventing a shared store is fenced (§13).
   */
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
    // A halted list that contains `ws` would be the old green-while-live failure.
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

  /**
   * Wave 10 ops residual: #1551 config honesty must reach the door.
   * unset network ≠ clear; invent freezes refused; analytics never live without lag.
   */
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
});

// ─────────────────────────────────────────────────────────────────────────────
// trade.spot — §14's own worked example, and the asymmetry that is the point
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// The relay, and emissions
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Fail closed
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Authorisation — an operator control any authenticated user can reach is not a control
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// A switch that cannot be enforced must not be armable
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// The audit trail
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// The money plane
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// D26-P2-10 — every money module killable from the SAME surface, proven over HTTP
// ─────────────────────────────────────────────────────────────────────────────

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
