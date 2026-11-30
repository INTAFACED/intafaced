import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { createTokenRouter } from './router.js';
import { TokenService } from './token-service.js';
import { testVoteSignatures } from './vote-signature.testkit.js';
import { tokenLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const SECRET = 'e'.repeat(32);
const AUTHOR_ID = '11111111-1111-4111-8111-111111111111';
const OPERATOR_ID = '22222222-2222-4222-8222-222222222222';
const buildCtx = createEdgeContext({ serviceName: 'svc-token', secret: SECRET });

function ctxFor(userId: string, scopes: Principal['scopes']) {
  const principal: Principal = {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes,
    tier: 'full',
    mfa: true,
    expiresAt: new Date(Date.now() + 600_000),
  };
  const raw = encodePrincipal(principal);
  return buildCtx({
    id: 'req-hunt',
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
  });
}

describe('editProposal operator access', () => {
  let stopPg: () => Promise<void> = async () => undefined;
  let db: TestDatabase;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine')
        .withDatabase('intafaced_token_test')
        .withUsername('intafaced')
        .withPassword('intafaced')
        .start();
      url = container.getConnectionUri();
      stopPg = async () => {
        await container.stop();
      };
    }
    db = await createTestDatabase({ service: 'token', url, migrations });
    await db.sql`
      UPDATE token.governance_proposer
         SET kind = 'stake', min_stake = 0, accounts = NULL, period_limit = 10, period_ms = 604800000
       WHERE id = true
    `;
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
    await stopPg();
  });

  it('allows an operator with admin:write to edit a member draft proposal', async () => {
    const token = new TokenService(db.sql, tokenLedgerOver(new MemoryLedger()), new MemoryEventBus(), {
      assetId: 'IFC',
      emission: DEFAULT_EMISSION_PARAMS,
      buyback: DEFAULT_BUYBACK_PARAMS,
      loadParamsFromDb: false,
      feeScheduleTtlMs: 0,
      emissionEpochMs: 0,
      governanceQuorumBps: 1000,
      governanceThresholdBps: 5000,
      voteRule: 'power:0',
      voteSignatures: testVoteSignatures(),
    });
    const appRouter = createTokenRouter(token);

    const opensAt = new Date(Date.now() + 86_400_000).toISOString();
    const closesAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const draft = await appRouter.createCaller(ctxFor(AUTHOR_ID, ['token:stake'])).createProposal({
      kind: 'listing',
      title: 'Original draft title',
      handle: 'hunt-draft-1',
      opensAt,
      closesAt,
    });
    expect(draft.status).toBe('draft');

    const edited = await appRouter
      .createCaller(ctxFor(OPERATOR_ID, ['admin:write']))
      .editProposal({ proposalId: draft.id, title: 'Operator revised title' })
      .catch((err: unknown) => ({ refused: err instanceof Error ? err.message : String(err) }));
    expect(edited).toMatchObject({ title: 'Operator revised title', revision: 2 });

    // Each revision names the caller who wrote it, so an operator's change to a member's draft is on record.
    const authorEdit = await appRouter
      .createCaller(ctxFor(AUTHOR_ID, ['token:stake']))
      .editProposal({ proposalId: draft.id, bodyMd: 'Author answers the operator' });
    expect(authorEdit).toMatchObject({ revision: 3 });
    const unchanged = await appRouter
      .createCaller(ctxFor(OPERATOR_ID, ['admin:write']))
      .editProposal({ proposalId: draft.id, bodyMd: 'Author answers the operator' });
    expect(unchanged).toMatchObject({ revision: 3 });
    const [log] = await db.sql<Array<{ present: boolean }>>`SELECT to_regclass('token.proposal_edits') IS NOT NULL AS present`;
    expect(log?.present).toBe(true);
    const edits = await db.sql<Array<{ revision: number; editor_id: string }>>`
      SELECT revision, editor_id FROM token.proposal_edits WHERE proposal_id = ${draft.id} ORDER BY revision
    `;
    expect(edits.map((e) => ({ revision: e.revision, editorId: e.editor_id }))).toEqual([
      { revision: 2, editorId: OPERATOR_ID },
      { revision: 3, editorId: AUTHOR_ID },
    ]);

    const OTHER_MEMBER_ID = '44444444-4444-4444-8444-444444444444';
    await expect(
      appRouter.createCaller(ctxFor(OTHER_MEMBER_ID, ['token:stake'])).editProposal({ proposalId: draft.id, title: 'Stolen' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
