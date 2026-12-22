import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cancelGovernanceProposal, setGovernanceRole } from './governance-settings.js';
import { createTokenRouter } from './router.js';
import type { TokenService } from './token-service.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
const url = process.env.TEST_DATABASE_URL?.trim();
if (!url) throw new Error('TEST_DATABASE_URL is required');

const SECRET = 'e'.repeat(32);
const FOUNDER = '11111111-1111-4111-8111-111111111111';
const OTHER_FOUNDER = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const PROPOSAL = '44444444-4444-4444-8444-444444444444';
const now = new Date('2026-12-22T00:00:00.000Z');

describe('governance roles', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'token', url, migrations });
    await db.sql`
      INSERT INTO token.proposals (id, kind, body, status, opens_at, closes_at)
      VALUES (${PROPOSAL}, 'fee_param', '{}'::jsonb, 'open', '2026-12-21T00:00:00Z', '2026-12-28T00:00:00Z')`;
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: anybody cancelling a vote; the role is read in plain code, no scope or schema asks for it.
  it('only a moderator, admin or controller cancels a proposal', async () => {
    const cancel = () =>
      cancelGovernanceProposal(db.sql, { proposalId: PROPOSAL, reason: 'TEST reason, long enough', actorId: MEMBER, now });
    const status = async () => (await db.sql<{ status: string }[]>`SELECT status FROM token.proposals WHERE id = ${PROPOSAL}`)[0]?.status;
    await expect(cancel()).rejects.toMatchObject({ code: 'token.permission_denied' });
    const grant = { userId: MEMBER, expectedRevision: 0, role: 'moderator' as const };
    await expect(setGovernanceRole(db.sql, { ...grant, actorId: FOUNDER, approverId: MEMBER })).rejects.toMatchObject({
      code: 'token.role_invalid',
    });
    await expect(setGovernanceRole(db.sql, { ...grant, actorId: MEMBER, approverId: FOUNDER })).rejects.toMatchObject({
      code: 'token.role_invalid',
    });
    await expect(cancel()).rejects.toMatchObject({ code: 'token.permission_denied' });
    expect(await status()).toBe('open');

    await setGovernanceRole(db.sql, { ...grant, actorId: FOUNDER, approverId: OTHER_FOUNDER });
    expect((await cancel()).status).toBe('cancelled');
    expect(await status()).toBe('cancelled');
  });

  // Catches: the role door without its passkey or code check; the router calls it by hand.
  it('gives a role only after the founder confirmed it with a passkey or code', async () => {
    const setRole = vi.fn();
    const token = partial<TokenService>({ precheckGovernanceRole: async () => undefined, setGovernanceRole: setRole });
    const consume = vi.fn();
    const principal: Principal = {
      sub: FOUNDER,
      userId: FOUNDER,
      sid: OTHER_FOUNDER,
      scopes: ['admin:write'],
      tier: 'full',
      mfa: true,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    };
    const raw = encodePrincipal(principal);
    const ctx = createEdgeContext({ serviceName: 'svc-token', secret: SECRET })({
      id: 'TEST',
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
    });
    const refuses = {
      require: vi.fn(async () => {
        throw new StepUpCheckError('Confirm this with your passkey or authenticator code first', 'identity.step_up_required');
      }),
    };
    const ask = { userId: MEMBER, role: 'moderator' as const, expectedRevision: 0, approvalId: 'TEST approval' };
    for (const [stepUp, code] of [
      [refuses, 'FORBIDDEN'],
      [null, 'SERVICE_UNAVAILABLE'],
    ] as const) {
      const caller = createTokenRouter(token, { stepUp, approvals: { consume } }).createCaller(ctx);
      await expect(caller.governance.setRole(ask)).rejects.toMatchObject({ code });
    }
    expect(refuses.require).toHaveBeenCalledTimes(1);
    expect(consume).not.toHaveBeenCalled();
    expect(setRole).not.toHaveBeenCalled();
  });
});
