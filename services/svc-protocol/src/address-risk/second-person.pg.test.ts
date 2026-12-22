import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { PostgresComplianceStore } from './compliance.pg.js';
import { PostgresAddressRiskStore } from './risk.pg.js';
import { submitReport } from './risk.js';
import { PostgresTrustDeskStore } from './trust-desk.pg.js';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const chainId = 84532;
const ADDRESS = '0x000000000000000000000000000000000000bad2';
const ASKER = 'TEST-asker';
const SECOND = 'TEST-second';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase({ service: 'protocol', url, migrations });
}, 120_000);
afterAll(async () => {
  await db?.drop();
}, 30_000);

describe('the compliance and trust desks need a second person', () => {
  // Catches: a dropped requester check. The tables refuse such a row too, but the desk then crashes instead of saying why.
  it('refuses the asker’s own approval of a label, a token tier, a pool and a name tag, and takes a second person’s', async () => {
    const compliance = new PostgresComplianceStore(db.sql);
    const trust = new PostgresTrustDeskStore(db.sql);

    const report = await submitReport(new PostgresAddressRiskStore(db.sql), {
      chainId,
      reporterId: 'TEST-reporter',
      address: ADDRESS,
      kind: 'scam',
    });
    const asked = await compliance.ask({ chainId, reportId: report.id, kind: 'sanctioned', reason: 'TEST', requesterId: ASKER });
    if (asked.kind !== 'asked') throw new Error(asked.kind);
    const label = (approverId: string) => compliance.approve({ chainId, reviewId: asked.review.id, approverId });
    expect(await label(ASKER)).toEqual({ kind: 'same_reviewer' });
    expect(await db.sql`SELECT id FROM protocol.address_labels`).toHaveLength(0);
    expect((await label(SECOND)).kind).toBe('published');

    const tier = await trust.askTier({ chainId, token: ADDRESS, tier: 'verified', reason: 'TEST', requesterId: ASKER });
    if (tier.kind !== 'asked') throw new Error(tier.kind);
    const approveTier = (approverId: string) => trust.approveTier({ chainId, requestId: tier.tier.pending!.id, approverId });
    expect(await approveTier(ASKER)).toEqual({ kind: 'same_approver' });
    expect((await approveTier(SECOND)).kind).toBe('approved');

    const pool = await trust.openChecklist({
      chainId,
      pool: 'TEST pool',
      legalEntity: 'TEST entity',
      tokenContract: ADDRESS,
      checkerAddress: ADDRESS,
      wrapperAddress: ADDRESS,
      routingRegistration: 'TEST route',
      openedBy: ASKER,
    });
    if (pool.kind !== 'opened') throw new Error(pool.kind);
    const approvePool = (approverId: string) =>
      trust.approveChecklist({ chainId, checklistId: pool.checklist.id, approverId, reason: 'TEST' });
    expect(await approvePool(ASKER)).toEqual({ kind: 'same_approver' });
    expect((await approvePool(SECOND)).kind).toBe('approved');

    const tag = await trust.requestNameTag({ chainId, address: ADDRESS, tag: 'TEST name', reason: 'TEST', requesterId: ASKER });
    if (tag.kind !== 'requested') throw new Error(tag.kind);
    const approveTag = (approverId: string) => trust.approveNameTag({ chainId, requestId: tag.request.id, approverId });
    expect(await approveTag(ASKER)).toEqual({ kind: 'no_proof' });
    await db.sql`
      INSERT INTO protocol.listing_challenges (nonce, chain_id, token, message, issued_at, expires_at)
      VALUES ('TEST-nonce', ${chainId}, ${ADDRESS}, 'TEST', now(), now() + interval '1 hour')`;
    await db.sql`
      INSERT INTO protocol.listing_ownership_proofs (nonce, chain_id, token, signer, message_hash, signature, block_number)
      VALUES ('TEST-nonce', ${chainId}, ${ADDRESS}, ${ADDRESS}, 'TEST', 'TEST', 1)`;
    expect(await approveTag(ASKER)).toMatchObject({ kind: 'approved', request: { status: 'pending' } });
    expect(await approveTag(ASKER)).toEqual({ kind: 'same_approver' });
    expect(await approveTag(SECOND)).toMatchObject({ kind: 'approved', request: { status: 'public' } });
  });
});
