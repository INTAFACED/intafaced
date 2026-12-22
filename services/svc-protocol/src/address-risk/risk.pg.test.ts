import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { assertTestDatabase, createDb, postgresAvailable } from '@intafaced/db';
import { PostgresComplianceStore } from './compliance.pg.js';
import { PostgresAddressRiskStore } from './risk.pg.js';
import { readAddressRisk, submitReport } from './risk.js';
import { PostgresTrustDeskStore } from './trust-desk.pg.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migrations = [
  '20261029070000_protocol_listing_ownership.sql',
  '20261030193000_protocol_listing_spent_expiry.sql',
  '20261031001738_protocol_listing_chain_identity.sql',
  '20261107073648_protocol_address_risk.sql',
  '20261112090000_protocol_compliance_queue.sql',
  '20261113040000_protocol_trust_desk.sql',
  '20261114150000_protocol_name_tags.sql',
  '20261122090000_protocol_token_blocklist.sql',
].map((f) => join(here, '..', '..', 'drizzle', f));
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 2 }, {});
const sql: Sql = db.sql;
const CHAIN_ID = 84532;
const SUSPECT = getAddress('0x000000000000000000000000000000000000bad1');
const REPORTER = '44444444-4444-4444-8444-444444444444';
const ASKER = '55555555-5555-4555-8555-555555555555';
const SECOND = '66666666-6666-4666-8666-666666666666';
const TOKEN = '0x000000000000000000000000000000000000bad2';

describe('address risk store (Postgres)', () => {
  const cleanup = async () => {
    await sql`DELETE FROM protocol.name_tag_requests WHERE address = ${TOKEN}`;
    await sql`DELETE FROM protocol.listing_ownership_proofs WHERE token = ${TOKEN}`;
    await sql`DELETE FROM protocol.listing_challenges WHERE token = ${TOKEN}`;
    await sql`DELETE FROM protocol.token_tiers WHERE token = ${TOKEN}`;
    await sql`DELETE FROM protocol.token_tier_requests WHERE token = ${TOKEN}`;
    await sql`DELETE FROM protocol.address_label_reviews
              WHERE report_id IN (SELECT id FROM protocol.address_reports WHERE address = ${SUSPECT})`;
    await sql`DELETE FROM protocol.address_reports WHERE address = ${SUSPECT}`;
    await sql`DELETE FROM protocol.address_label_history
              WHERE label_id IN (SELECT id FROM protocol.address_labels WHERE lower(address) IN (${SUSPECT.toLowerCase()}, ${TOKEN}))`;
    await sql`DELETE FROM protocol.address_labels WHERE lower(address) = ${TOKEN}`;
    await sql`DELETE FROM protocol.address_labels WHERE lower(address) = ${SUSPECT.toLowerCase()}`;
  };
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol risk.pg.test');
    await sql`CREATE SCHEMA IF NOT EXISTS protocol`;
    for (const m of migrations) await sql.unsafe(readFileSync(m, 'utf8'));
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  it('refuses an evidence link that is not http(s) in the table itself', async () => {
    await expect(
      sql`INSERT INTO protocol.address_labels (chain_id, address, kind, value, source, reputation, reason, set_by, evidence_url)
             VALUES (${CHAIN_ID}, ${SUSPECT}, 'risk', 'TEST', 'curator', 'CAUTION', 'TEST', 'TEST', 'javascript:alert(1)')`,
    ).rejects.toThrow(/address_labels_evidence_ck/);
  });

  it('one open report per person and address, enforced by the database; the count reads it', async () => {
    const store = new PostgresAddressRiskStore(sql);
    const input = { chainId: CHAIN_ID, reporterId: REPORTER, address: SUSPECT.toLowerCase(), kind: 'scam' as const };
    const receipt = await submitReport(store, input);
    expect(receipt.address).toBe(SUSPECT);
    await expect(submitReport(store, input)).rejects.toMatchObject({ code: 'protocol.reports.duplicate' });
    await Promise.allSettled([submitReport(store, input), submitReport(store, input)]);
    expect((await readAddressRisk(store, { chainId: CHAIN_ID, address: SUSPECT, screeningLoaded: false })).openReports).toBe(1);
  });

  it('reads a published label with its reason, whatever letter case it was stored in', async () => {
    await sql`
        INSERT INTO protocol.address_labels (chain_id, address, kind, value, source, reputation, reason, set_by)
        VALUES (${CHAIN_ID}, ${SUSPECT.toLowerCase()}, 'phishing', 'TEST phishing', 'curator', 'UNSAFE', 'TEST: drains approvals', 'TEST')`;
    const risk = await readAddressRisk(new PostgresAddressRiskStore(sql), {
      chainId: CHAIN_ID,
      address: SUSPECT,
      screeningLoaded: false,
    });
    expect(risk.reputation).toBe('UNSAFE');
    expect(risk.labels[0]).toMatchObject({ kind: 'phishing', reason: 'TEST: drains approvals', version: 1 });
    expect(Number.isNaN(Date.parse(risk.labels[0]!.setAt))).toBe(false);
  });

  // Catches: one operator deciding alone; for a label and a tier only plain code compares the two people.
  it('publishes a label, a token tier and a name tag only when a second operator approves', async () => {
    const compliance = new PostgresComplianceStore(sql);
    const desk = new PostgresTrustDeskStore(sql);
    const ask = { chainId: CHAIN_ID, reason: 'TEST', requesterId: ASKER };

    const [report] = await sql<{ id: string }[]>`SELECT id FROM protocol.address_reports WHERE address = ${SUSPECT}`;
    const asked = await compliance.ask({ ...ask, reportId: report!.id, kind: 'scam' });
    if (asked.kind !== 'asked') throw new Error(asked.kind);
    const review = { chainId: CHAIN_ID, reviewId: asked.review.id };
    expect(await compliance.approve({ ...review, approverId: ASKER })).toEqual({ kind: 'same_reviewer' });
    expect(await sql`SELECT 1 FROM protocol.address_labels WHERE set_by = ${ASKER}`).toHaveLength(0);
    expect((await compliance.approve({ ...review, approverId: SECOND })).kind).toBe('published');

    expect((await desk.askTier({ ...ask, token: TOKEN, tier: 'verified' })).kind).toBe('asked');
    const [request] = await sql<{ id: string }[]>`SELECT id FROM protocol.token_tier_requests WHERE token = ${TOKEN}`;
    const tier = { chainId: CHAIN_ID, requestId: request!.id };
    expect(await desk.approveTier({ ...tier, approverId: ASKER })).toEqual({ kind: 'same_approver' });
    expect(await sql`SELECT 1 FROM protocol.token_tiers WHERE token = ${TOKEN}`).toHaveLength(0);
    expect((await desk.approveTier({ ...tier, approverId: SECOND })).kind).toBe('approved');

    await sql`
      INSERT INTO protocol.listing_challenges (nonce, chain_id, token, message, issued_at, expires_at)
      VALUES ('TEST-second-person', ${CHAIN_ID}, ${TOKEN}, 'TEST', now(), now() + interval '1 hour')`;
    await sql`
      INSERT INTO protocol.listing_ownership_proofs (nonce, chain_id, token, signer, message_hash, signature, block_number)
      VALUES ('TEST-second-person', ${CHAIN_ID}, ${TOKEN}, ${SUSPECT}, 'TEST', 'TEST', 1)`;
    const tagged = await desk.requestNameTag({ ...ask, address: TOKEN, tag: 'TEST token' });
    if (tagged.kind !== 'requested') throw new Error(tagged.kind);
    const tag = { chainId: CHAIN_ID, requestId: tagged.request.id };
    expect(await desk.approveNameTag({ ...tag, approverId: ASKER })).toMatchObject({ kind: 'approved', request: { status: 'pending' } });
    expect(await desk.approveNameTag({ ...tag, approverId: ASKER })).toEqual({ kind: 'same_approver' });
    expect(await desk.approveNameTag({ ...tag, approverId: SECOND })).toMatchObject({ kind: 'approved', request: { status: 'public' } });
  });
});
