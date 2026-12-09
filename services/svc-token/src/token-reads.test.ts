import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { createTokenRouter } from './router.js';
import { TokenService } from './token-service.js';
import { tokenLedgerOver } from './ledger-client.js';

/**
 * Owner reads: published terms, stake/unstake preview, yield and revenue-share
 * history, vote history, emission schedule. Reads do not mint, stake, or unstake.
 *
 * Postgres is the shared test server (TEST_DATABASE_URL). This file does not
 * start Docker when that variable is set. The admin database name must end in
 * `_test` — `assertTestDatabase` refuses the shared name `test`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const EDGE_SECRET = 'a-token-owner-reads-test-edge-secret-long';
const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-token' });

/** A signed edge context for `userId` holding token:read, so a read goes through the router and its output check. */
function signedReader(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['token:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-token-owner-reads',
  });
}

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_h8a_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

describe('token owner reads', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let token: TokenService;
  let scheduled: TokenService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'token', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await sql`TRUNCATE token.governance_votes, token.proposals, token.stakes, token.buyback_runs, token.emission_epochs, token.yield_payouts, token.yield_windows RESTART IDENTITY CASCADE`;
    await sql`
      UPDATE token.token_params
         SET total_supply = NULL,
             emission_curve = NULL,
             halving_interval = NULL,
             fee_discount_schedule = NULL,
             buyback_bps = NULL,
             burn_split_bps = NULL
       WHERE id = true
    `;
    ledger = new MemoryLedger();
    const bus = new MemoryEventBus('svc-token');
    token = new TokenService(sql, tokenLedgerOver(ledger), bus, {
      assetId: 'IFC',
      loadParamsFromDb: false,
      emission: { initialEpochReward: amt('1'), halvingIntervalEpochs: 2, maxSupply: amt('10') },
      buyback: { buybackBps: 5_000, burnSplitBps: 6_000 },
      feeScheduleTtlMs: 0,
      emissionEpochMs: 0,
    });
    scheduled = new TokenService(sql, tokenLedgerOver(ledger), bus, {
      assetId: 'IFC',
      loadParamsFromDb: true,
      feeScheduleTtlMs: 0,
      emissionEpochMs: 0,
    });
  });

  it('lists an approval, a weighted and a ranked ballot through the router, each with its stored ballot and no basic choice', async () => {
    const votes = [
      { n: 1, type: 'approval', choice: null, ballot: { kind: 'pick', choices: [0, 2] } },
      {
        n: 2,
        type: 'weighted',
        choice: null,
        ballot: {
          kind: 'split',
          parts: [
            { choice: 0, bps: 6_000 },
            { choice: 1, bps: 4_000 },
          ],
        },
      },
      { n: 3, type: 'ranked_choice', choice: null, ballot: { kind: 'pick', choices: [2, 0, 1] } },
      { n: 4, type: 'approval', choice: null, ballot: { kind: 'abstain' } },
      { n: 5, type: 'basic', choice: 'for', ballot: null },
    ] as const;
    const idOf = (n: number) => `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`;
    for (const vote of votes) {
      await sql`
        INSERT INTO token.proposals (id, kind, body, status, opens_at, closes_at, voting_type, choices)
        VALUES (
          ${idOf(vote.n)}, 'fee_param', ${sql.json({ title: `TEST ${vote.type} ${vote.n}` })}, 'open',
          '2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z', ${vote.type}, ${vote.type === 'basic' ? null : sql.json(['A', 'B', 'C'])}
        )
      `;
      await sql`
        INSERT INTO token.governance_votes (id, proposal_id, user_id, weight, choice, ballot, cast_at)
        VALUES (
          ${crypto.randomUUID()}, ${idOf(vote.n)}, ${USER_A}, '3'::numeric, ${vote.choice},
          ${vote.ballot === null ? null : sql.json(vote.ballot)}, ${`2026-06-0${vote.n}T00:00:00.000001Z`}::timestamptz
        )
      `;
    }

    const page = await createTokenRouter(token).createCaller(signedReader(USER_A)).myVotes({ limit: 10 });
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((vote) => [vote.proposalId, vote.title, vote.votingType, vote.choice, vote.ballot, vote.weight])).toEqual(
      [...votes].reverse().map((vote) => [idOf(vote.n), `TEST ${vote.type} ${vote.n}`, vote.type, vote.choice, vote.ballot, '3']),
    );
  });

  it('refuses my vote history with a typed precondition, not a 500 or a bad request, when a stored ballot cannot be read', async () => {
    const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9';
    await sql`
      INSERT INTO token.proposals (id, kind, body, status, opens_at, closes_at, voting_type, choices)
      VALUES (${id}, 'fee_param', ${sql.json({ title: 'TEST unreadable' })}, 'open', '2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z',
              'approval', ${sql.json(['A', 'B'])})
    `;
    // Not a list, an empty pick, a choice index out of range, and a part with zero basis points.
    const unreadable = [
      { kind: 'pick', choices: 'A' },
      { kind: 'pick', choices: [] },
      { kind: 'pick', choices: [20] },
      { kind: 'split', parts: [{ choice: 0, bps: 0 }] },
    ];
    for (const ballot of unreadable) {
      await sql`TRUNCATE token.governance_votes`;
      await sql`
        INSERT INTO token.governance_votes (id, proposal_id, user_id, weight, choice, ballot, cast_at)
        VALUES (${crypto.randomUUID()}, ${id}, ${USER_A}, '3'::numeric, NULL, ${sql.json(ballot)}, now())
      `;
      await expect(createTokenRouter(token).createCaller(signedReader(USER_A)).myVotes({ limit: 10 })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: 'A vote recorded by this service could not be read.',
        cause: { code: 'token.vote_history_unreadable' },
      });
    }
  });
});
