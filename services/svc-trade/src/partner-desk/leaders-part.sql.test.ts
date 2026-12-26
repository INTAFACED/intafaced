import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { DeskTerms } from '@intafaced/partner-desk-contract';
import { venueClientOrderId, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { SqlPreparedActionStore } from '../venue/prepared-action-store.js';
import { SqlLeaderPartOrders, missedLeaderParts } from './desk-orders.js';
import { SqlLastKnownTerms, type LeaderPartNote } from './desk-terms.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error("TEST_DATABASE_URL is unset. The test of the leaders' parts does not start Docker.");
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111157d2';
const VENUE = 'hyperliquid-testnet';
const OWNER = '0x00000000000000000000000000000000000000a2';
const BUILDER = '0x00000000000000000000000000000000000000b1';
const LEADER = '0x00000000000000000000000000000000000000d1';
const TERMS: DeskTerms = {
  deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  version: 3,
  builder: BUILDER,
  agreedMaxTenthsBp: 25,
  recipients: [{ address: LEADER, share: 60_000 }],
};
const at = new Date('2026-12-26T12:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
const keyOf = (n: number) => `order:${USER}:leader:${n}`;
const prepared = (n: number): PreparedVenueAction => {
  const builderFee = { builder: BUILDER, feeBps: parseAmount('2.5'), shares: [{ address: LEADER, perHundredThousand: 60_000 }] };
  return {
    venueId: VENUE,
    account: { venueId: VENUE, owner: OWNER, subAccount: null },
    signer: { role: 'owner', address: OWNER },
    intent: {
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      amount: parseAmount('0.01'),
      price: parseAmount('61000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: keyOf(n),
      builderFee,
    },
    nonce: String(n),
    venueClientOrderId: venueClientOrderId(VENUE, keyOf(n)),
    typedData: {},
    digest: `0xleader${n}`,
    builderFee,
    preparedAt: at,
  };
};

describe('what an order leaves open about a leader, on Postgres', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const place = async (n: number, leaderPart: LeaderPartNote | null, how: 'unsigned' | 'signed' | 'answered') => {
    const actions = new SqlPreparedActionStore(db!.sql);
    await actions.insertOnce(USER, keyOf(n), prepared(n), at, { leaderPart });
    if (how === 'unsigned') return;
    await actions.signOnce(USER, keyOf(n), { digest: `0xleader${n}`, signature: '0xsig', signedBy: OWNER }, later(n * 1_000));
    if (how === 'answered')
      await actions.recordOutcome(USER, keyOf(n), { definite: true, accepted: true, venueRef: String(n), order: null, asOf: at }, at);
  };
  const row = async (n: number) => {
    const [found] = await db!.sql<{ leader_part: unknown; leader_part_state: string | null }[]>`
      SELECT leader_part, leader_part_state FROM trade.user_venue_actions WHERE business_key = ${keyOf(n)}`;
    return found!;
  };

  it('an order is due once it is answered, or two minutes without an answer; what is over is never due again', async () => {
    const orders = new SqlLeaderPartOrders(db!.sql);
    const carries: LeaderPartNote = { basis: 'answered', terms: TERMS, state: 'to_report' };
    await place(1, carries, 'answered');
    await place(2, { basis: 'unknown', terms: null, state: 'to_check' }, 'answered');
    await place(3, carries, 'signed');
    await place(4, carries, 'unsigned');
    await place(5, null, 'answered');
    expect((await new SqlPreparedActionStore(db!.sql).find(USER, keyOf(1)))?.leaderPart).toEqual(carries);
    const due = async (since: Date, venues = [VENUE]) => (await orders.due(venues, since, 10)).map((one) => one.businessKey);
    expect(await due(at)).toEqual([keyOf(1), keyOf(2)]);
    expect(await due(later(3_000))).toEqual([keyOf(1), keyOf(2), keyOf(3)]);
    expect(await due(later(3_000), ['another-venue'])).toEqual([]);

    const [first, second] = await orders.due([VENUE], at, 10);
    expect(first).toMatchObject({ prepared: prepared(1), leaderPart: carries, lastOutcome: { venueRef: '1' } });
    await orders.settle(first!, 'done');
    await orders.settle(second!, 'missed', TERMS);
    expect(await due(at)).toEqual([]);
    expect(await row(2)).toEqual({ leader_part: { basis: 'unknown', terms: TERMS }, leader_part_state: 'missed' });
    expect(await missedLeaderParts(db!.sql, VENUE, later(60_000))).toEqual([
      { venueClientOrderIds: [venueClientOrderId(VENUE, keyOf(2))], shares: [{ address: LEADER, perHundredThousand: 60_000 }] },
    ]);
  });

  // Catches: what an order said about its leader that somebody rewrites afterwards, or an owed part that vanishes from the list.
  it('what an order carried is never rewritten, and what is over stays over', async () => {
    const write = (n: number, set: string) =>
      db!.sql.unsafe(`UPDATE trade.user_venue_actions SET ${set} WHERE business_key = '${keyOf(n)}'`);
    await expect(write(3, `leader_part = '{"basis":"answered","terms":null}'`)).rejects.toThrow(/only the first signature/);
    await expect(write(2, `leader_part_state = 'done'`)).rejects.toThrow(/only the first signature/);
    await expect(write(1, `leader_part_state = 'to_report'`)).rejects.toThrow(/only the first signature/);
    await expect(write(3, `leader_part_state = NULL`)).rejects.toThrow(/only the first signature/);
    await expect(write(5, `leader_part_state = 'to_check'`)).rejects.toThrow(/only the first signature/);
  });

  it('the last known terms follow the newest answer, and nobody without a desk gets a row', async () => {
    const known = new SqlLastKnownTerms(db!.sql);
    await known.write(OWNER, null, at);
    expect(await db!.sql`SELECT 1 FROM trade.partner_desk_terms`).toHaveLength(0);
    await known.write(OWNER, { ...TERMS, version: 4 }, later(2_000));
    await known.write(OWNER, TERMS, later(1_000));
    await known.write(OWNER, null, later(1_500));
    expect((await known.read(OWNER))?.version).toBe(4);
    await known.write(OWNER, null, later(3_000));
    expect(await known.read(OWNER)).toBeNull();
  });
});
