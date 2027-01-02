import { parseAmount } from '@intafaced/money-math';
import type { Address, Hex } from 'viem';
import { inject } from 'vitest';
import type { App } from '../../src/app.js';
import { digestOf } from '../../src/chain/chain.js';
import { TEST_NETWORK } from '../../src/chain/network.js';
import { Lines } from '../../src/chain/line.js';
import { approve, toSign } from '../../src/domain/approvals.js';
import { firmById, type KeyHolder } from '../../src/domain/firms.js';
import { createPayout, requestApproval, versionOf, type PayoutRow } from '../../src/domain/payouts.js';
import { newId, sha256 } from '../../src/ids.js';
import { openDatabase, type Sql } from '../../src/store/db.js';
import { startPostgres } from '@intafaced/feature-test-kit';
import { copyOf, giveTables, neverWaitForTheDisk } from './database.js';
import { FINAL_SECONDS, PAID_AFTER_SECONDS, signed, type SimChain } from './sim-chain.js';

/** A database with our tables, for the tests with the chain in memory. */
export async function simDatabase(): Promise<{ sql: Sql; stop: () => Promise<void> }> {
  // The run has a Postgres with our tables already. The run of these tests alone has none.
  const ready = inject('ready');
  const { url, drop } = ready === undefined ? await own() : await copyOf(ready);
  const sql = openDatabase(url, 5);
  const stop = async () => {
    await sql.end();
    await drop();
  };
  return { sql, stop };
}
async function own(): ReturnType<typeof copyOf> {
  const postgres = await startPostgres('payout-desk', { reports: true });
  const url = await postgres.database('payout_desk_sim');
  await neverWaitForTheDisk(url);
  giveTables(url);
  return { url, drop: postgres.stop };
}

export function simApp(sql: Sql, chain: SimChain, relayer: Address, approvalSeconds: number, relayBumpSeconds = 1_000): App {
  return {
    sql,
    chain: chain.app,
    lines: new Lines(chain.app),
    settings: {
      publicUrl: 'http://localhost',
      place: TEST_NETWORK,
      paidAfterSeconds: PAID_AFTER_SECONDS,
      finalSeconds: FINAL_SECONDS,
      approvalSeconds,
      limits: { people: 400, perPerson: parseAmount('10000'), perPayout: parseAmount('100000'), twoApproversFrom: null },
      secret: 'x'.repeat(32),
      webhookTestHosts: [],
      webhookRetrySeconds: [1],
      relayRetrySeconds: 0,
      relayBumpSeconds,
      relayLimits: { maxGas: 16_000_000n, perDay: 10n ** 24n, perFirmPerDay: 10n ** 24n },
      door: null,
      accountsOnly: false,
      appUrl: null,
      accountOf: () => null,
      callerLimits: { signInRequestsPerHour: 1_000, newDesksPerDay: 1_000 },
    },
    practice: null,
    room: null,
    log: { info: () => undefined, warn: () => undefined },
    head: 0n,
    synced: false,
    syncedAt: 0,
    why: null,
    saidAt: 0,
    stopped: null,
    strayHeads: 0,
    strayedSince: 0,
    relayer: 'on',
    relayerShared: false,
    numberTaken: false,
    relayerAddress: relayer,
  };
}

/** Empties the database and puts one firm into it. */
export async function simFirm(sql: Sql, wallet: Address, second: Address | null = null): Promise<KeyHolder> {
  const holder: KeyHolder = {
    keyId: newId(),
    firmId: newId(),
    onlyPrepare: false,
    account: null,
    signedInBy: wallet,
    madeBy: wallet,
    scope: 'session',
    expiresAt: new Date(),
  };
  await sql`TRUNCATE firms, scan_cursor, scan_checkpoints, relayer_accounts CASCADE`;
  await sql`INSERT INTO firms (id, wallet, wallet_kind, signs_itself, name, second_approver)
    VALUES (${holder.firmId}, ${wallet}, 'key', false, 'Sim', ${second})`;
  await sql`
    INSERT INTO firm_keys (id, firm_id, key_hash, ending, scope, made_by, expires_at)
    VALUES (${holder.keyId}, ${holder.firmId}, ${sha256(holder.keyId)}, 'last', 'session', ${wallet}, now() + interval '1 day')`;
  return holder;
}

export interface SimLine {
  address: Address;
  amount: string;
  reference?: string;
}
export const payoutOf = async (sql: Sql, id: string): Promise<PayoutRow> =>
  (await sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`)[0]!;

export async function ask(app: App, holder: KeyHolder, id: string, payAgainFor?: string): Promise<void> {
  const { version } = await payoutOf(app.sql, id);
  const { warnings } = await versionOf(app.sql, id, version);
  await requestApproval(app, { holder, id, input: { version, acceptWarnings: warnings, payAgainFor } });
}
/** A payout that the firm has approved. Gives the call that anybody can send now. */
export async function approved(app: App, holder: KeyHolder, lines: SimLine[], title = 'Sim'): Promise<{ id: string; call: Hex }> {
  return approvedAgain(
    app,
    holder,
    await createPayout(app, { holder, keyed: { key: newId(), hash: sha256(newId()) }, input: { title, list: { lines } } }),
  );
}
/** The same for a payout that is there already. */
export async function approvedAgain(app: App, holder: KeyHolder, id: string, payAgainFor?: string): Promise<{ id: string; call: Hex }> {
  await ask(app, holder, id, payAgainFor);
  const payout = await payoutOf(app.sql, id);
  const version = await versionOf(app.sql, id, 1);
  const firm = await firmById(app.sql, holder.firmId);
  const signature = signed(firm.wallet, digestOf(toSign(app, { firm, payout, version, role: 'firm' })));
  await approve(app, payout.approval_code, { version: 1, wallet: firm.wallet, signature });
  const [job] = await app.sql<{ data: Hex }[]>`SELECT data FROM relay_jobs WHERE payout_id = ${id}`;
  return { id, call: job!.data };
}
