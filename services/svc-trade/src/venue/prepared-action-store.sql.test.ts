import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { SqlPreparedActionStore } from './prepared-action-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The user-venue store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111111b1';
const OWNER = '0x00000000000000000000000000000000000000a1';

const prepared = (nonce: string, price: string): PreparedVenueAction => ({
  venueId: 'test-venue-sim',
  account: { venueId: 'test-venue-sim', owner: OWNER, subAccount: null },
  signer: { role: 'owner', address: OWNER },
  intent: {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: parseAmount('0.123456789012345678'),
    price: parseAmount(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:sql:1`,
    builderFee: { builder: OWNER, feeBps: parseAmount('0.5') },
  },
  nonce,
  venueClientOrderId: '0x0123',
  typedData: { domain: { chainId: 84532 }, message: { payload: '{"amount":"0.123456789012345678"}' } },
  digest: `0xdigest${nonce}`,
  builderFee: { builder: OWNER, feeBps: parseAmount('0.5') },
  preparedAt: new Date('2026-11-08T19:00:00.000Z'),
});

describe('SqlPreparedActionStore on Postgres (trade.user_venue_actions)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('keeps one action per key, exactly as prepared, and the first signature only', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:1`;
    const first = await store.insertOnce(USER, key, prepared('100', '60000'), new Date());
    expect(first.prepared).toEqual(prepared('100', '60000'));
    // A second prepare racing the first: the first stored action is the one.
    const second = await store.insertOnce(USER, key, prepared('101', '60000'), new Date());
    expect(second.prepared.nonce).toBe('100');
    expect(second.prepared.digest).toBe('0xdigest100');

    const signed = await store.signOnce(USER, key, { digest: '0xdigest100', signature: '0xsig-one', signedBy: OWNER }, new Date());
    expect(signed.signature?.signature).toBe('0xsig-one');
    const resigned = await store.signOnce(USER, key, { digest: '0xdigest100', signature: '0xsig-two', signedBy: OWNER }, new Date());
    expect(resigned.signature?.signature).toBe('0xsig-one');

    await store.recordOutcome(USER, key, { definite: false, reason: 'timeout' }, new Date());
    expect((await store.find(USER, key))?.lastOutcome).toEqual({ definite: false, reason: 'timeout' });
    // Another user's same key is their own row.
    expect(await store.find('22222222-2222-4222-8222-2222222222b2', key)).toBeNull();
  });

  it('never replaces a definite accept, not even with a definite refusal', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:9184`;
    await store.insertOnce(USER, key, prepared('9184', '60000'), new Date());
    await store.signOnce(USER, key, { digest: '0xdigest9184', signature: '0xsig', signedBy: OWNER }, new Date());
    const refused = {
      definite: true as const,
      accepted: false as const,
      refusal: { venueId: 'venue-test', code: 'nonce_rejected' as const, detail: 'Invalid nonce: nonce too low' },
      asOf: new Date(1),
    };
    // A definite refusal may still be replaced by the venue's later accept; an accept by nothing.
    expect(await store.recordOutcome(USER, key, refused, new Date())).toMatchObject({ definite: true, accepted: false });
    const accepted = { definite: true as const, accepted: true as const, venueRef: '1', order: null, asOf: new Date(0) };
    expect(await store.recordOutcome(USER, key, accepted, new Date())).toMatchObject({ definite: true, accepted: true });
    expect(await store.recordOutcome(USER, key, refused, new Date())).toMatchObject({ definite: true, accepted: true });
    expect(await store.recordOutcome(USER, key, { definite: false, reason: 'timeout' }, new Date())).toMatchObject({
      definite: true,
      accepted: true,
    });
  });

  it('the table refuses a changed action, a changed signature and a delete', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:2`;
    await store.insertOnce(USER, key, prepared('200', '61000'), new Date());
    await store.signOnce(USER, key, { digest: '0xdigest200', signature: '0xsig', signedBy: OWNER }, new Date());
    await expect(db!.sql`UPDATE trade.user_venue_actions SET digest = '0xother' WHERE business_key = ${key}`).rejects.toThrow(
      /only the first signature/,
    );
    await expect(
      db!.sql`UPDATE trade.user_venue_actions SET signature = '{"signature":"0xnew"}'::jsonb WHERE business_key = ${key}`,
    ).rejects.toThrow(/only the first signature/);
    await expect(db!.sql`DELETE FROM trade.user_venue_actions WHERE business_key = ${key}`).rejects.toThrow(/never deleted/);
    const [row] = await db!.sql<{ amount: string }[]>`
      SELECT prepared #>> '{intent,amount}' AS amount FROM trade.user_venue_actions WHERE business_key = ${key}`;
    expect(row?.amount).toBe('0.123456789012345678');
  });

  it("#13295: each order's undiscounted builder fee is kept with the key, read back exactly, and never rewritten", async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:fee-bases`;
    const bases = { [`order:${USER}:sql:1`]: parseAmount('0.5') };
    const stored = await store.insertOnce(USER, key, prepared('250', '61500'), new Date(), bases);
    expect(stored.builderFeeBases).toEqual(bases);
    expect((await store.find(USER, key))?.builderFeeBases).toEqual(bases);
    await expect(
      db!.sql`UPDATE trade.user_venue_actions SET builder_fee_bases = '{"x":"0.1"}'::jsonb WHERE business_key = ${key}`,
    ).rejects.toThrow(/only the first signature/);
    // A row stored without it reads null: a retry reprices it as before.
    const older = `order:${USER}:sql:fee-bases-older`;
    await store.insertOnce(USER, older, prepared('251', '61500'), new Date());
    expect((await store.find(USER, older))?.builderFeeBases).toBeNull();
  });

  it('J-developer-05: one request holds the send of a key at a time, and the signed orders of a person page oldest first, each once', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:claim`;
    await store.insertOnce(USER, key, prepared('300', '62000'), new Date('2026-11-10T00:00:00.000Z'));
    const t0 = new Date('2026-11-10T00:00:01.000Z');
    expect(await store.claimSend(USER, key, t0, new Date(t0.getTime() + 30_000))).toBe(true);
    expect(await store.claimSend(USER, key, new Date(t0.getTime() + 1_000), new Date(t0.getTime() + 31_000))).toBe(false);
    // A claim that ran out (a crashed request) is taken over.
    expect(await store.claimSend(USER, key, new Date(t0.getTime() + 30_000), new Date(t0.getTime() + 60_000))).toBe(true);
    await store.releaseSend(USER, key);
    expect(await store.claimSend(USER, key, new Date(t0.getTime() + 30_001), new Date(t0.getTime() + 60_001))).toBe(true);

    const pageUser = '11111111-1111-4111-8111-1111111111c5';
    const keys: string[] = [];
    for (let n = 0; n < 5; n += 1) {
      const k = `order:api:page-${n}`;
      await store.insertOnce(pageUser, k, prepared(String(400 + n), '62000'), new Date(Date.UTC(2026, 10, 10, 1, 0, n)));
      await store.signOnce(pageUser, k, { digest: `0xdigest${400 + n}`, signature: '0xsig', signedBy: OWNER }, new Date());
      keys.push(k);
    }
    // Prepared but never signed: no venue order, so never listed.
    await store.insertOnce(pageUser, 'order:api:unsigned', prepared('499', '62000'), new Date(Date.UTC(2026, 10, 10, 1, 0, 9)));
    const account = { venueId: 'test-venue-sim', owner: OWNER };
    const seen: string[] = [];
    let after: { createdAt: Date; businessKey: string } | null = null;
    for (;;) {
      const rows = await store.listSignedOrders(pageUser, account, after, 2);
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.businessKey));
      const last = rows[rows.length - 1]!;
      after = { createdAt: last.createdAt, businessKey: last.businessKey };
    }
    expect(seen).toEqual(keys);
    expect(await store.listSignedOrders(pageUser, { ...account, owner: '0x00000000000000000000000000000000000000a2' }, null, 10)).toEqual(
      [],
    );
  });

  it('lists one person’s actions under a key prefix, oldest first, reading `_` and `%` in the prefix literally (J-wallet-22 #8)', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const base = `session-key:${USER}:test_venue:`;
    await store.insertOnce(USER, `${base}fam.1`, prepared('300', '60000'), new Date('2026-11-09T10:00:00.000Z'));
    await store.insertOnce(USER, `${base}fam.2`, prepared('301', '60000'), new Date('2026-11-09T10:00:01.000Z'));
    // `_` would match any one character under LIKE: this key differs from the prefix only there, and is not listed.
    await store.insertOnce(USER, `session-key:${USER}:testXvenue:fam.1`, prepared('302', '60000'), new Date('2026-11-09T10:00:02.000Z'));
    await store.insertOnce('22222222-2222-4222-8222-2222222222b2', `${base}fam.1`, prepared('303', '60000'), new Date());
    const listed = await store.listByPrefix(USER, base);
    expect(listed.map((r) => r.businessKey)).toEqual([`${base}fam.1`, `${base}fam.2`]);
    expect(await store.listByPrefix(USER, `session-key:${USER}:%`)).toEqual([]);
  });

  it('finds every agent approval of one address, under any key, case-insensitively, and nothing else (J-wallet-22 #8)', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const agent = '0x00000000000000000000000000000000000000AB';
    const approval = (nonce: string): PreparedVenueAction => ({
      ...prepared(nonce, '60000'),
      intent: { kind: 'approve_agent', agentAddress: agent, agentName: '', validUntil: new Date('2026-11-09T18:00:00.000Z') },
      venueClientOrderId: null,
      builderFee: null,
    });
    await store.insertOnce(USER, `session-key:${USER}:test-venue-sim:fam.1`, approval('400'), new Date());
    await store.insertOnce(USER, `agent-approve:${USER}:tool`, approval('401'), new Date());
    await store.insertOnce('22222222-2222-4222-8222-2222222222b2', `agent-approve:other:tool`, approval('402'), new Date());
    const found = await store.agentApprovals(USER, agent.toLowerCase());
    expect(found.map((r) => r.businessKey).sort()).toEqual([`agent-approve:${USER}:tool`, `session-key:${USER}:test-venue-sim:fam.1`]);
    expect(await store.agentApprovals(USER, '0x00000000000000000000000000000000000000cd')).toEqual([]);
  });

  it('lists the venue accounts whose owner signed an action this person stored, and no other (J-cex-spot-01 #11)', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const PERSON = '11111111-1111-4111-8111-1111111111b9';
    const SUB = '0x00000000000000000000000000000000000000c1';
    const AGENT = '0x00000000000000000000000000000000000000d1';
    // Owner-signed, twice on the main account and once on a sub-account: two accounts, sorted, main first.
    for (const [n, sub] of [
      ['300', null],
      ['301', null],
      ['302', SUB],
    ] as const) {
      const key = `order:${PERSON}:own:${n}`;
      const action = { ...prepared(n, '60000'), account: { venueId: 'test-venue-sim', owner: OWNER, subAccount: sub } };
      await store.insertOnce(PERSON, key, action, new Date());
      await store.signOnce(PERSON, key, { digest: `0xdigest${n}`, signature: '0xsig', signedBy: OWNER }, new Date());
    }
    // Prepared but never signed, and signed by an agent: neither proves the owner's wallet.
    const other = '0x00000000000000000000000000000000000000e1';
    await store.insertOnce(
      PERSON,
      `order:${PERSON}:own:303`,
      {
        ...prepared('303', '60000'),
        account: { venueId: 'test-venue-sim', owner: other, subAccount: null },
        signer: { role: 'owner', address: other },
      },
      new Date(),
    );
    const agentKey = `order:${PERSON}:own:304`;
    await store.insertOnce(
      PERSON,
      agentKey,
      {
        ...prepared('304', '60000'),
        account: { venueId: 'test-venue-sim', owner: other, subAccount: null },
        signer: { role: 'agent', address: AGENT },
      },
      new Date(),
    );
    await store.signOnce(PERSON, agentKey, { digest: '0xdigest304', signature: '0xsig', signedBy: AGENT }, new Date());
    expect(await store.ownerSignedAccounts(PERSON, 'test-venue-sim')).toEqual([
      { owner: OWNER, subAccount: null },
      { owner: OWNER, subAccount: SUB },
    ]);
    expect(await store.ownerSignedAccounts(PERSON, 'another-venue')).toEqual([]);
    expect(await store.ownerSignedAccounts('22222222-2222-4222-8222-2222222222b9', 'test-venue-sim')).toEqual([]);
    expect((await store.ownerSignedAccountsAll('test-venue-sim')).filter((a) => a.userId === PERSON)).toEqual([
      { userId: PERSON, owner: OWNER, subAccount: null },
      { userId: PERSON, owner: OWNER, subAccount: SUB },
    ]);
    expect(await store.ownerSignedAccountsAll('another-venue')).toEqual([]);
  });

  it('reads the builder fee rate of the orders we routed, by venue client order id (J-derivatives-17 #4)', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const order = (n: string, cloid: string, fee: PreparedVenueAction['builderFee'], venueId = 'test-venue-sim'): PreparedVenueAction => ({
      ...prepared(n, '60000'),
      venueId,
      venueClientOrderId: cloid,
      builderFee: fee,
    });
    const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date() } as const;
    const route = async (key: string, p: PreparedVenueAction, outcome: 'accepted' | 'unsigned' | 'refused') => {
      await store.insertOnce(USER, key, p, new Date());
      if (outcome === 'unsigned') return;
      await store.signOnce(USER, key, { digest: p.digest, signature: '0xsig', signedBy: OWNER }, new Date());
      await store.recordOutcome(USER, key, outcome === 'accepted' ? accepted : { definite: false, reason: 'timeout' }, new Date());
    };
    await route(`order:${USER}:sql:fee-1`, order('301', '0x0301', { builder: OWNER, feeBps: parseAmount('0.5') }), 'accepted');
    await route(`order:${USER}:sql:fee-2`, order('302', '0x0302', null), 'accepted');
    await route(`order:${USER}:sql:fee-3`, order('303', '0x0303', { builder: OWNER, feeBps: parseAmount('1') }, 'other-venue'), 'accepted');
    await route(`order:${USER}:sql:fee-4`, order('304', '0x0304', { builder: OWNER, feeBps: parseAmount('1') }), 'unsigned');
    await route(`order:${USER}:sql:fee-5`, order('305', '0x0305', { builder: OWNER, feeBps: parseAmount('1') }), 'refused');
    // A second order under an id already routed: the first one prepared wins.
    await route(`order:${USER}:sql:fee-6`, order('306', '0x0301', { builder: OWNER, feeBps: parseAmount('3') }), 'accepted');
    const rates = await store.builderFeeOrders('test-venue-sim', ['0x0301', '0x0302', '0x0303', '0x0304', '0x0305', '0x0999']);
    expect([...rates]).toEqual([['0x0301', parseAmount('0.5')]]);
    expect((await store.builderFeeOrders('test-venue-sim', [])).size).toBe(0);
  });

  it("J-cex-spot-18 #1: the signed order a person placed under a venue client id, never another person's or an unsigned one", async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const mine = '11111111-1111-4111-8111-1111111111d1';
    const theirs = '11111111-1111-4111-8111-1111111111d2';
    const at = new Date('2026-11-18T00:00:00.000Z');
    const order = (cloid: string): PreparedVenueAction => ({ ...prepared('400', '60000'), venueClientOrderId: cloid });
    // Signed and placed by this person.
    await store.insertOnce(mine, 'order:j18:placed', order('0x0401'), at);
    await store.signOnce(mine, 'order:j18:placed', { digest: '0xdigest400', signature: '0xs', signedBy: OWNER }, at);
    // Prepared but never signed: not placed.
    await store.insertOnce(mine, 'order:j18:unsigned', order('0x0402'), at);
    // Another person's signed order.
    await store.insertOnce(theirs, 'order:j18:theirs', order('0x0403'), at);
    await store.signOnce(theirs, 'order:j18:theirs', { digest: '0xdigest400', signature: '0xs', signedBy: OWNER }, at);

    expect((await store.placedOrder(mine, '0x0401'))?.businessKey).toBe('order:j18:placed');
    expect(await store.placedOrder(mine, '0x0402')).toBeNull();
    expect(await store.placedOrder(mine, '0x0403')).toBeNull();
    expect((await store.placedOrder(theirs, '0x0403'))?.userId).toBe(theirs);
  });

  it('J-derivatives-33 #5: an order retried under its own client id after a refusal is the try the venue took', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const mine = '11111111-1111-4111-8111-1111111111d3';
    const at = new Date('2026-11-28T00:00:00.000Z');
    const later = new Date('2026-11-28T00:00:05.000Z');
    const order = (nonce: string): PreparedVenueAction => ({ ...prepared(nonce, '60000'), venueClientOrderId: '0x0501' });
    const sig = (nonce: string) => ({ digest: `0xdigest${nonce}`, signature: '0xs', signedBy: OWNER });
    await store.insertOnce(mine, 'close:j33:1', order('501'), at);
    await store.signOnce(mine, 'close:j33:1', sig('501'), at);
    await store.recordOutcome(
      mine,
      'close:j33:1',
      { definite: true, accepted: false, refusal: { venueId: 'test-venue-sim', code: 'venue_rejected', detail: 'TEST' }, asOf: at },
      at,
    );
    expect((await store.placedOrder(mine, '0x0501'))?.businessKey).toBe('close:j33:1');
    await store.insertOnce(mine, 'close:j33:1:retry:2', order('502'), later);
    await store.signOnce(mine, 'close:j33:1:retry:2', sig('502'), later);
    await store.recordOutcome(
      mine,
      'close:j33:1:retry:2',
      { definite: true, accepted: true, venueRef: null, order: null, asOf: later },
      later,
    );
    expect((await store.placedOrder(mine, '0x0501'))?.businessKey).toBe('close:j33:1:retry:2');
    // Both tries stay as they were written: the refused one is never changed or removed.
    expect((await store.find(mine, 'close:j33:1'))?.lastOutcome).toMatchObject({ accepted: false });
  });

  it("reads every person's owner-signed accounts in one query, one row per account, however many orders they signed (#12338)", async () => {
    const venueId = 'bench-venue';
    const writer = new SqlPreparedActionStore(db!.sql);
    const people = ['33333333-3333-4333-8333-3333333333c1', '33333333-3333-4333-8333-3333333333c2'];
    const sub = '0x00000000000000000000000000000000000000b2';
    for (const person of people) {
      for (let n = 0; n < 40; n++) {
        const key = `order:${person}:many:${n}`;
        const action = { ...prepared(`7${n}`, '60000'), venueId, account: { venueId, owner: OWNER, subAccount: n === 0 ? sub : null } };
        await writer.insertOnce(person, key, action, new Date());
        await writer.signOnce(person, key, { digest: `0xdigest7${n}`, signature: '0xsig', signedBy: OWNER }, new Date());
      }
    }
    let queries = 0;
    let rows = 0;
    const counted = postgres(db!.url, {
      max: 1,
      debug: () => void queries++,
      transform: { row: (row: unknown) => (rows++, row) },
    });
    try {
      await counted`SELECT 1`;
      queries = 0;
      rows = 0;
      const all = await new SqlPreparedActionStore(counted).ownerSignedAccountsAll(venueId);
      expect(all).toEqual(
        people.flatMap((userId) => [
          { userId, owner: OWNER, subAccount: null },
          { userId, owner: OWNER, subAccount: sub },
        ]),
      );
      expect({ queries, rows }).toEqual({ queries: 1, rows: 4 });
    } finally {
      await counted.end();
    }
  });

  it('#12651: unsettledAgentCapActions returns only signed, non-definite cap actions for the exact account', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '44444444-4444-4444-8444-4444444444d1';
    const otherUser = '44444444-4444-4444-8444-4444444444d2';
    const subA = '0x00000000000000000000000000000000000000aa';
    const subB = '0x00000000000000000000000000000000000000bb';
    const at = new Date('2026-12-03T00:00:00.000Z');
    const action = (
      nonce: string,
      subAccount: string | null,
      intent: PreparedVenueAction['intent'] = prepared(nonce, '60000').intent,
    ): PreparedVenueAction => ({
      ...prepared(nonce, '60000'),
      account: { venueId: 'test-venue-sim', owner: OWNER, subAccount },
      intent,
    });
    const sig = (nonce: string) => ({ digest: `0xdigest${nonce}`, signature: '0xsig', signedBy: OWNER });

    // Included: signed place_order with null lastOutcome on subA.
    await store.insertOnce(u, 'agent:12651:null', action('801', subA), at);
    await store.signOnce(u, 'agent:12651:null', sig('801'), at);
    // Included: signed place_order with definite:false outcome on subA.
    await store.insertOnce(u, 'agent:12651:timeout', action('802', subA), new Date(at.getTime() + 1000));
    await store.signOnce(u, 'agent:12651:timeout', sig('802'), new Date(at.getTime() + 1000));
    await store.recordOutcome(u, 'agent:12651:timeout', { definite: false, reason: 'timeout' }, new Date(at.getTime() + 1000));
    // Included: signed update_leverage with null lastOutcome on subA.
    await store.insertOnce(
      u,
      'agent:12651:lev',
      action('803', subA, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'isolated' }),
      new Date(at.getTime() + 2000),
    );
    await store.signOnce(u, 'agent:12651:lev', sig('803'), new Date(at.getTime() + 2000));

    // Excluded: unsigned place_order on subA.
    await store.insertOnce(u, 'agent:12651:unsigned', action('804', subA), at);
    // Excluded: definite accepted and definite refused on subA.
    await store.insertOnce(u, 'agent:12651:accepted', action('805', subA), at);
    await store.signOnce(u, 'agent:12651:accepted', sig('805'), at);
    await store.recordOutcome(u, 'agent:12651:accepted', { definite: true, accepted: true, venueRef: 'v1', order: null, asOf: at }, at);
    await store.insertOnce(u, 'agent:12651:refused', action('806', subA), at);
    await store.signOnce(u, 'agent:12651:refused', sig('806'), at);
    await store.recordOutcome(
      u,
      'agent:12651:refused',
      { definite: true, accepted: false, refusal: { venueId: 'test-venue-sim', code: 'venue_rejected', detail: 'x' }, asOf: at },
      at,
    );
    // Excluded: cancel_order on subA.
    await store.insertOnce(
      u,
      'agent:12651:cancel',
      action('807', subA, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'k' }),
      at,
    );
    await store.signOnce(u, 'agent:12651:cancel', sig('807'), at);
    // Excluded: different sub-account, main account, different user.
    await store.insertOnce(u, 'agent:12651:subB', action('808', subB), at);
    await store.signOnce(u, 'agent:12651:subB', sig('808'), at);
    await store.insertOnce(u, 'agent:12651:main', action('809', null), at);
    await store.signOnce(u, 'agent:12651:main', sig('809'), at);
    await store.insertOnce(otherUser, 'agent:12651:other', action('810', subA), at);
    await store.signOnce(otherUser, 'agent:12651:other', sig('810'), at);

    const rows = await store.unsettledAgentCapActions(u, {
      venueId: 'test-venue-sim',
      owner: OWNER.toUpperCase(),
      subAccount: subA.toUpperCase(),
    });
    expect(rows.map((r) => r.businessKey)).toEqual(['agent:12651:null', 'agent:12651:timeout', 'agent:12651:lev']);
    const mainRows = await store.unsettledAgentCapActions(u, { venueId: 'test-venue-sim', owner: OWNER, subAccount: null });
    expect(mainRows.map((r) => r.businessKey)).toEqual(['agent:12651:main']);
  });

  it('#13209: signedScheduledCancels returns the signed scheduled cancels of the exact account, oldest first, with their answers', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '55555555-5555-4555-8555-5555555555e1';
    const at = (s: number) => new Date(Date.parse('2026-12-04T00:00:00.000Z') + s * 1000);
    const sub = '0x00000000000000000000000000000000000000cc';
    const action = (nonce: string, subAccount: string | null, time: string | null): PreparedVenueAction => ({
      ...prepared(nonce, '60000'),
      account: { venueId: 'test-venue-sim', owner: OWNER, subAccount },
      intent: { kind: 'schedule_cancel', timeoutSec: time === null ? 0 : 60, time },
    });
    const put = async (key: string, a: PreparedVenueAction, s: number, signed = true) => {
      await store.insertOnce(u, key, a, at(s));
      if (signed) await store.signOnce(u, key, { digest: a.digest, signature: '0xsig', signedBy: OWNER }, at(s));
    };
    await put('schedule-cancel:13209:b', action('902', null, null), 20);
    await store.recordOutcome(u, 'schedule-cancel:13209:b', { definite: false, reason: 'timeout' }, at(20));
    await put('schedule-cancel:13209:a', action('901', null, at(60).toISOString()), 10);
    await store.recordOutcome(
      u,
      'schedule-cancel:13209:a',
      { definite: true, accepted: true, venueRef: null, order: null, asOf: at(10) },
      at(10),
    );
    // Excluded: unsigned, a sub-account's, a place_order, another person's.
    await put('schedule-cancel:13209:unsigned', action('903', null, null), 30, false);
    await put('schedule-cancel:13209:sub', action('904', sub, null), 30);
    await put('order:13209', prepared('905', '60000'), 30);
    await store.insertOnce('55555555-5555-4555-8555-5555555555e2', 'schedule-cancel:13209:other', action('906', null, null), at(30));

    const rows = await store.signedScheduledCancels(u, { venueId: 'test-venue-sim', owner: OWNER.toUpperCase(), subAccount: null });
    expect(rows.map((r) => [r.businessKey, r.lastOutcome?.definite ?? null])).toEqual([
      ['schedule-cancel:13209:a', true],
      ['schedule-cancel:13209:b', false],
    ]);
    const subRows = await store.signedScheduledCancels(u, { venueId: 'test-venue-sim', owner: OWNER, subAccount: sub.toUpperCase() });
    expect(subRows.map((r) => r.businessKey)).toEqual(['schedule-cancel:13209:sub']);
  });
});
