import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { stubApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { createAdminApi } from './admin-api.js';
import { registerAdminRoutes } from './control-plane.js';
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

let app: FastifyInstance | null = null;
let dir: string | null = null;

afterEach(async () => {
  await app?.close();
  app = null;
  if (dir) {
    rmSync(dir, { recursive: true, force: true });
    dir = null;
  }
});

describe('corrupt compliance queue file refuses writes cleanly without mutating state or burning approvals', () => {
  it('returns 503 edge.compliance_queue_unreadable on open and disposition without consuming approvals or leaking into memory', async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-compliance-unreadable-'));
    const statePath = join(dir, 'edge-compliance-queue.json');
    writeFileSync(statePath, '{not-valid-json', 'utf8');

    let approvalsConsumed = 0;
    const baseApprovals = stubApprovalConsumer(CONFIRM);
    const approvals: ActionApprovalConsumer = {
      async consume(input, op) {
        approvalsConsumed += 1;
        return baseApprovals.consume(input, op);
      },
    };

    app = Fastify({ logger: false });
    const admin = createAdminApi(new KillSwitchState(), {
      tokens,
      ledger: null,
      approvals,
      complianceQueuePath: statePath,
    });
    registerAdminRoutes(app, admin);
    await app.ready();

    const { token } = await issueAccessToken(
      { userId: OPERATOR, sessionId: SESSION, scopes: ['admin:write'], tier: 'institutional', mfa: true },
      tokens,
    );
    const headers = { authorization: `Bearer ${token}` };

    const getRes = await app.inject({ method: 'GET', url: '/admin/compliance/queue', headers });
    expect.soft(getRes.statusCode).toBe(503);
    expect.soft(getRes.json().code).toBe('edge.compliance_queue_unreadable');

    const dispRes = await app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/disposition',
      headers,
      payload: {
        itemId: 'case-1',
        status: 'cleared',
        reason: 'verified clear after manual review',
        approvalId: 'appr-1',
        operationId: 'op-1',
      },
    });
    expect.soft(dispRes.statusCode).toBe(503);
    expect.soft(dispRes.json().code).toBe('edge.compliance_queue_unreadable');
    expect.soft(approvalsConsumed).toBe(0);

    const open1 = await app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/open',
      headers,
      payload: { id: 'case-corrupt-1', kind: 'manual', subjectId: 'user-1' },
    });
    expect.soft(open1.statusCode).toBe(503);
    expect.soft(open1.json().code).toBe('edge.compliance_queue_unreadable');

    const open2 = await app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/open',
      headers,
      payload: { id: 'case-corrupt-1', kind: 'manual', subjectId: 'user-1' },
    });
    expect.soft(open2.statusCode).toBe(503);
    expect.soft(open2.json().code).toBe('edge.compliance_queue_unreadable');
  });
});
