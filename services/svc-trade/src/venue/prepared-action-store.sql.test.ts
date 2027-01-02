import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guardSchema } from '@intafaced/contracts/actions/guard';
import { makeRef } from '@intafaced/contracts/actions/ref';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, withdrawalAssetOf, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { MarketHeld, type MarketClaim } from './market-claim.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';
import { SameOrderSent } from './same-order.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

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
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('never replaces a definite accept, not even with a definite refusal', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:9184`;
    await store.insertOnce(USER, key, prepared('9184', '60000'), new Date('2026-06-01T00:00:00.000Z'));
    await store.signOnce(USER, key, { digest: '0xdigest9184', signature: '0xsig', signedBy: OWNER }, new Date('2026-06-01T00:00:00.000Z'));
    const refused = {
      definite: true as const,
      accepted: false as const,
      refusal: { venueId: 'venue-test', code: 'nonce_rejected' as const, detail: 'Invalid nonce: nonce too low' },
      asOf: new Date(1),
    };
    expect(await store.recordOutcome(USER, key, refused, new Date('2026-06-01T00:00:00.000Z'))).toMatchObject({
      outcome: { definite: true, accepted: false },
      recorded: true,
      claimCleared: false,
    });
    const accepted = { definite: true as const, accepted: true as const, venueRef: '1', order: null, asOf: new Date(0) };
    expect(await store.recordOutcome(USER, key, accepted, new Date('2026-06-01T00:00:00.000Z'))).toMatchObject({
      outcome: { definite: true, accepted: true },
      recorded: true,
      claimCleared: false,
    });
    expect(await store.recordOutcome(USER, key, refused, new Date('2026-06-01T00:00:00.000Z'))).toMatchObject({
      outcome: { definite: true, accepted: true },
      recorded: false,
      claimCleared: false,
    });
    expect(
      await store.recordOutcome(USER, key, { definite: false, reason: 'timeout' }, new Date('2026-06-01T00:00:00.000Z')),
    ).toMatchObject({
      outcome: { definite: true, accepted: true },
      recorded: false,
      claimCleared: false,
    });
  });

  it('lists what one person signed in one market, the newest first, and nobody else', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const base = prepared('9301', '60000');
    const one = base.intent as Extract<PreparedVenueAction['intent'], { kind: 'place_order' }>;
    const put = async (who: string, name: string, minute: number, intent: PreparedVenueAction['intent']) => {
      const at = new Date(Date.UTC(2026, 11, 24, 12, minute));
      const key = `order:${who}:market:${name}`;
      await store.insertOnce(who, key, { ...base, intent, digest: `0x${name}` }, at);
      await store.signOnce(who, key, { digest: `0x${name}`, signature: '0xsig', signedBy: OWNER }, at);
    };
    const other = '11111111-1111-4111-8111-1111111111b9';
    const several = [
      { ...one, symbol: 'SOL-PERP' },
      { ...one, symbol: 'XRP-PERP' },
    ];
    await put(USER, 'together', 1, { kind: 'place_orders', orders: several, actionKey: 'together' });
    await put(USER, 'alone', 2, { ...one, symbol: 'SOL-PERP' });
    await put(USER, 'elsewhere', 3, { ...one, symbol: 'XRP-PERP' });
    await put(other, 'theirs', 4, { ...one, symbol: 'SOL-PERP' });
    const ask = {
      userId: USER,
      account: { venueId: base.venueId, owner: OWNER.toUpperCase().replace('0X', '0x'), subAccount: null },
      symbol: 'SOL-PERP',
      since: new Date('2026-12-24T12:00:00.000Z'),
      until: null,
      kinds: ['place_order', 'place_orders'],
      limit: 10,
    } as const;
    const read = await store.signedInMarket(ask);
    expect(read.map((row) => row.businessKey.split(':').at(-1))).toEqual(['alone', 'together']);
    expect(read[0]!.sentAt).toEqual(new Date('2026-12-24T12:02:00.000Z'));
    expect(await store.signedInMarket({ ...ask, limit: 1 })).toHaveLength(1);
    const early = await store.signedInMarket({ ...ask, until: new Date('2026-12-24T12:01:30.000Z') });
    expect(early.map((row) => row.businessKey.split(':').at(-1))).toEqual(['together']);
    expect(await store.signedInMarket({ ...ask, kinds: ['place_order'] })).toHaveLength(1);
  });

  it("#13295: each order's undiscounted builder fee is kept with the key, read back exactly, and never rewritten", async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:fee-bases`;
    const bases = { [`order:${USER}:sql:1`]: parseAmount('0.5') };
    const at = new Date('2026-06-01T00:00:00.000Z');
    const stored = await store.insertOnce(USER, key, prepared('250', '61500'), at, { builderFeeBases: bases });
    expect(stored.builderFeeBases).toEqual(bases);
    expect((await store.find(USER, key))?.builderFeeBases).toEqual(bases);
    await expect(
      db!.sql`UPDATE trade.user_venue_actions SET builder_fee_bases = '{"x":"0.1"}'::jsonb WHERE business_key = ${key}`,
    ).rejects.toThrow(/only the first signature/);
    const older = `order:${USER}:sql:fee-bases-older`;
    await store.insertOnce(USER, older, prepared('251', '61500'), new Date('2026-06-01T00:00:00.000Z'));
    expect((await store.find(USER, older))?.builderFeeBases).toBeNull();
  });

  // Catches: two requests at the same moment both holding one market, or an action signed after another took its place. Only real connections racing on real rows show either.
  it('gives a market to one action at a time, and takes it again in the same step as the signature', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const start = new Date('2026-06-01T00:00:00.000Z');
    const later = (ms: number) => new Date(start.getTime() + ms);
    const claimOf = (n: number, market = 'ETH-PERP'): MarketClaim => ({
      userId: USER,
      businessKey: `order:${USER}:claim:${n}`,
      holds: [{ market: `test-venue-sim|${OWNER}||${market}`, slot: 'any', alone: true }],
    });
    const tabs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => claimOf(n));
    const sign = (claim: MarketClaim, at: Date) =>
      store.signOnce(USER, claim.businessKey, { digest: '0xd', signature: '0xsig', signedBy: OWNER }, at, claim);
    for (const [i, tab] of tabs.entries()) await store.insertOnce(USER, tab.businessKey, prepared(String(9300 + i), '60000'), start);

    const claims = await Promise.allSettled(tabs.map((tab) => store.claimMarkets(tab, start, later(15_000))));
    expect(claims.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    for (const c of claims) if (c.status === 'rejected') expect(c.reason).toBeInstanceOf(MarketHeld);
    await store.claimMarkets(claimOf(9, 'BTC-PERP'), start, later(15_000));

    const signed = await Promise.allSettled(tabs.map((tab) => sign(tab, later(15_000))));
    expect(signed.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    const winner = tabs[signed.findIndex((c) => c.status === 'fulfilled')]!;
    for (const tab of tabs) expect((await store.find(USER, tab.businessKey))?.signature !== null).toBe(tab === winner);

    const loser = tabs.find((tab) => tab !== winner)!;
    await store.claimMarkets(winner, later(16_000), later(31_000));
    await store.abandonMarkets(winner);
    await expect(store.claimMarkets(loser, later(86_400_000), later(86_415_000))).rejects.toMatchObject({
      holder: { businessKey: winner.businessKey, until: null },
    });
    const refused = { definite: true, accepted: false, refusal: { venueId: 'v', code: 'order_final', detail: 'x' }, asOf: start } as const;
    await store.recordOutcome(USER, winner.businessKey, { definite: false, reason: 'timeout' }, later(16_000));
    await expect(store.claimMarkets(loser, later(17_000), later(32_000))).rejects.toBeInstanceOf(MarketHeld);
    await store.recordOutcome(USER, winner.businessKey, refused, later(18_000));
    await store.claimMarkets(loser, later(18_000), later(33_000));
    await store.abandonMarkets(loser);
    await store.claimMarkets(claimOf(10), later(18_000), later(33_000));
  });

  // Catches: a market given back in the same moment in which its order is signed, so that the next order goes out beside it. Only real connections racing on real rows show it.
  it('keeps the market of an action that is signed while it is given back', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const start = new Date('2026-06-01T00:00:00.000Z');
    const until = new Date(start.getTime() + 15_000);
    const claimOf = (n: number, side: string): MarketClaim => ({
      userId: USER,
      businessKey: `order:${USER}:give-back:${n}:${side}`,
      holds: [{ market: `test-venue-sim|${OWNER}||GIVE-BACK-${n}`, slot: 'any', alone: true }],
    });
    const races = Array.from({ length: 12 }, (_, n) => n);
    await Promise.all(
      races.map(async (n) => {
        const mine = claimOf(n, 'mine');
        await store.insertOnce(USER, mine.businessKey, prepared(String(9400 + n), '60000'), start);
        await store.claimMarkets(mine, start, until);
        const signature = { digest: '0xd', signature: '0xsig', signedBy: OWNER };
        const both = [() => store.signOnce(USER, mine.businessKey, signature, start, mine), () => store.abandonMarkets(mine)];
        await Promise.all((n % 2 === 0 ? both : both.reverse()).map((run) => run()));
        await expect(store.claimMarkets(claimOf(n, 'next'), start, until)).rejects.toMatchObject({
          holder: { businessKey: mine.businessKey, until: null },
        });
      }),
    );

    const unsigned = claimOf(99, 'mine');
    await store.claimMarkets(unsigned, start, until);
    await store.abandonMarkets(unsigned);
    await store.claimMarkets(claimOf(99, 'next'), start, until);
  });

  // Catches: the same reviewed order signed from several tabs in the same moment, on a market no claim holds (spot), and each of them sent.
  it('signs one of the same order when its reviews are confirmed together, and another once that one was refused', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const start = new Date('2026-06-03T00:00:00.000Z');
    const keys = [1, 2, 3, 4, 5, 6].map((n) => `order:${USER}:once:${n}`);
    for (const [i, key] of keys.entries())
      await store.insertOnce(USER, key, prepared(String(9500 + i), '60000'), start, { reviewedAt: start });
    const at = new Date(start.getTime() + 1000);
    const sign = (key: string) => store.signOnce(USER, key, { digest: '0xd', signature: '0xsig', signedBy: OWNER }, at);

    const signed = await Promise.allSettled(keys.map(sign));
    expect(signed.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    for (const s of signed) if (s.status === 'rejected') expect(s.reason).toBeInstanceOf(SameOrderSent);
    const winner = keys[signed.findIndex((s) => s.status === 'fulfilled')]!;
    const refusal = { venueId: 'v', code: 'order_final', detail: 'x' } as const;
    await store.recordOutcome(USER, winner, { definite: true, accepted: false, refusal, asOf: at }, at);
    expect((await sign(keys.find((key) => key !== winner)!)).signature).not.toBeNull();
  });

  // Catches: a plain order and a close of another size that reach an empty market in the same moment and both get it, because no row is there yet to lock.
  it('gives an empty market to one of several different actions that arrive together', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const start = new Date('2026-06-02T00:00:00.000Z');
    const slots = ['any', 'close:long:100', 'close:long:60', 'close:short:100'] as const;
    for (let round = 0; round < 10; round += 1) {
      const claims = await Promise.allSettled(
        slots.map((slot) => {
          const holds = [{ market: `test-venue-sim|${OWNER}||RACE-${round}`, slot, alone: true }];
          return store.claimMarkets(
            { userId: USER, businessKey: `order:race:${round}:${slot}`, holds },
            start,
            new Date(start.getTime() + 15_000),
          );
        }),
      );
      expect(claims.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    }
  });

  it('J-developer-05: one request holds the send of a key at a time, and the signed orders of a person page oldest first, each once', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const key = `order:${USER}:sql:claim`;
    await store.insertOnce(USER, key, prepared('300', '62000'), new Date('2026-11-10T00:00:00.000Z'));
    const t0 = new Date('2026-11-10T00:00:01.000Z');
    const claim1Until = new Date(t0.getTime() + 30_000);
    const claim2Until = new Date(t0.getTime() + 60_000);
    expect(await store.claimSend(USER, key, { at: t0, until: claim1Until })).toBe(true);
    expect(await store.claimSend(USER, key, { at: new Date(t0.getTime() + 1_000), until: new Date(t0.getTime() + 31_000) })).toBe(false);
    expect(await store.claimSend(USER, key, { at: new Date(t0.getTime() + 30_000), until: claim2Until })).toBe(true);
    // Stale owner cannot clear successor's claim.
    await store.releaseSend(USER, key, claim1Until);
    expect(await store.claimSend(USER, key, { at: new Date(t0.getTime() + 30_001), until: new Date(t0.getTime() + 60_001) })).toBe(false);
    await store.releaseSend(USER, key, claim2Until);
    expect(await store.claimSend(USER, key, { at: new Date(t0.getTime() + 30_001), until: new Date(t0.getTime() + 60_001) })).toBe(true);

    const pageUser = '11111111-1111-4111-8111-1111111111c5';
    const keys: string[] = [];
    for (let n = 0; n < 5; n += 1) {
      const k = `order:api:page-${n}`;
      await store.insertOnce(pageUser, k, prepared(String(400 + n), '62000'), new Date(Date.UTC(2026, 10, 10, 1, 0, n)));
      await store.signOnce(
        pageUser,
        k,
        { digest: `0xdigest${400 + n}`, signature: '0xsig', signedBy: OWNER },
        new Date('2026-06-01T00:00:00.000Z'),
      );
      keys.push(k);
    }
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
    await store.insertOnce(USER, `session-key:${USER}:testXvenue:fam.1`, prepared('302', '60000'), new Date('2026-11-09T10:00:02.000Z'));
    await store.insertOnce(
      '22222222-2222-4222-8222-2222222222b2',
      `${base}fam.1`,
      prepared('303', '60000'),
      new Date('2026-06-01T00:00:00.000Z'),
    );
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
    await store.insertOnce(USER, `session-key:${USER}:test-venue-sim:fam.1`, approval('400'), new Date('2026-06-01T00:00:00.000Z'));
    await store.insertOnce(USER, `agent-approve:${USER}:tool`, approval('401'), new Date('2026-06-01T00:00:00.000Z'));
    await store.insertOnce(
      '22222222-2222-4222-8222-2222222222b2',
      `agent-approve:other:tool`,
      approval('402'),
      new Date('2026-06-01T00:00:00.000Z'),
    );
    const found = await store.agentApprovals(USER, agent.toLowerCase());
    expect(found.map((r) => r.businessKey).sort()).toEqual([`agent-approve:${USER}:tool`, `session-key:${USER}:test-venue-sim:fam.1`]);
    expect(await store.agentApprovals(USER, '0x00000000000000000000000000000000000000cd')).toEqual([]);
  });

  // Catches: a device that loses its permission because its last order was missed, or counted for another person or key (#21842).
  it('says when each key last signed an order of one person, whatever the letters of its address, and nothing it only prepared', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const person = '11111111-1111-4111-8111-1111111111c7';
    const other = '11111111-1111-4111-8111-1111111111c8';
    const [laptop, tablet] = ['0x00000000000000000000000000000000000000AA', '0x00000000000000000000000000000000000000bb'];
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 12, minute));
    const put = async (who: string, name: string, signer: string, minute: number, signed = true) => {
      const key = `order:${who}:last:${name}`;
      const of = { ...prepared('9401', '60000'), signer: { role: 'agent' as const, address: signer }, digest: `0xlast${name}` };
      await store.insertOnce(who, key, of, at(minute));
      if (signed) await store.signOnce(who, key, { digest: of.digest, signature: '0xsig', signedBy: signer }, at(minute));
    };
    await put(person, 'one', laptop, 1);
    await put(person, 'two', laptop, 5);
    await put(person, 'unsigned', laptop, 7, false);
    await put(person, 'early', tablet, 0);
    await put(other, 'theirs', tablet, 9);
    const last = await store.lastOrdersSignedBy(person, { signers: [laptop.toLowerCase(), tablet], since: at(1) });
    expect([...last]).toEqual([[laptop.toLowerCase(), at(5)]]);
  });

  it('lists the venue accounts whose owner signed an action this person stored, and no other (J-cex-spot-01 #11)', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const PERSON = '11111111-1111-4111-8111-1111111111b9';
    const SUB = '0x00000000000000000000000000000000000000c1';
    const AGENT = '0x00000000000000000000000000000000000000d1';
    for (const [n, sub] of [
      ['300', null],
      ['301', null],
      ['302', SUB],
    ] as const) {
      const key = `order:${PERSON}:own:${n}`;
      const action = { ...prepared(n, '60000'), account: { venueId: 'test-venue-sim', owner: OWNER, subAccount: sub } };
      await store.insertOnce(PERSON, key, action, new Date('2026-06-01T00:00:00.000Z'));
      await store.signOnce(
        PERSON,
        key,
        { digest: `0xdigest${n}`, signature: '0xsig', signedBy: OWNER },
        new Date('2026-06-01T00:00:00.000Z'),
      );
    }
    const other = '0x00000000000000000000000000000000000000e1';
    await store.insertOnce(
      PERSON,
      `order:${PERSON}:own:303`,
      {
        ...prepared('303', '60000'),
        account: { venueId: 'test-venue-sim', owner: other, subAccount: null },
        signer: { role: 'owner', address: other },
      },
      new Date('2026-06-01T00:00:00.000Z'),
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
      new Date('2026-06-01T00:00:00.000Z'),
    );
    await store.signOnce(
      PERSON,
      agentKey,
      { digest: '0xdigest304', signature: '0xsig', signedBy: AGENT },
      new Date('2026-06-01T00:00:00.000Z'),
    );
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

  it("J-cex-spot-18 #1: the signed order a person placed under a venue client id, never another person's or an unsigned one", async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const mine = '11111111-1111-4111-8111-1111111111d1';
    const theirs = '11111111-1111-4111-8111-1111111111d2';
    const at = new Date('2026-11-18T00:00:00.000Z');
    const order = (cloid: string): PreparedVenueAction => ({ ...prepared('400', '60000'), venueClientOrderId: cloid });
    await store.insertOnce(mine, 'order:j18:placed', order('0x0401'), at);
    await store.signOnce(mine, 'order:j18:placed', { digest: '0xdigest400', signature: '0xs', signedBy: OWNER }, at);
    await store.insertOnce(mine, 'order:j18:unsigned', order('0x0402'), at);
    await store.insertOnce(theirs, 'order:j18:theirs', order('0x0403'), at);
    await store.signOnce(theirs, 'order:j18:theirs', { digest: '0xdigest400', signature: '0xs', signedBy: OWNER }, at);

    expect((await store.placedOrder(mine, '0x0401'))?.businessKey).toBe('order:j18:placed');
    expect(await store.orderedSince('test-venue-sim', new Date(at.getTime() + 1))).not.toContainEqual({
      owner: OWNER,
      subAccount: null,
      at,
    });
    const later = new Date('2099-01-01T00:00:00.000Z');
    await store.insertOnce(mine, 'order:j18:later', order('0x0404'), at);
    await store.signOnce(mine, 'order:j18:later', { digest: '0xdigest400', signature: '0xs', signedBy: OWNER }, later);
    expect(await store.orderedSince('test-venue-sim', later)).toEqual([{ owner: OWNER, subAccount: null, at: later }]);
    expect(await store.placedOrder(mine, '0x0402')).toBeNull();
    expect(await store.placedOrder(mine, '0x0403')).toBeNull();
    expect((await store.placedOrder(theirs, '0x0403'))?.userId).toBe(theirs);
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

    await store.insertOnce(u, 'agent:12651:null', action('801', subA), at);
    await store.signOnce(u, 'agent:12651:null', sig('801'), at);
    await store.insertOnce(u, 'agent:12651:timeout', action('802', subA), new Date(at.getTime() + 1000));
    await store.signOnce(u, 'agent:12651:timeout', sig('802'), new Date(at.getTime() + 1000));
    await store.recordOutcome(u, 'agent:12651:timeout', { definite: false, reason: 'timeout' }, new Date(at.getTime() + 1000));
    await store.insertOnce(
      u,
      'agent:12651:lev',
      action('803', subA, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'isolated' }),
      new Date(at.getTime() + 2000),
    );
    await store.signOnce(u, 'agent:12651:lev', sig('803'), new Date(at.getTime() + 2000));

    await store.insertOnce(u, 'agent:12651:unsigned', action('804', subA), at);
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
    await store.insertOnce(
      u,
      'agent:12651:cancel',
      action('807', subA, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'k' }),
      at,
    );
    await store.signOnce(u, 'agent:12651:cancel', sig('807'), at);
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

  it('listSignedWithdrawals returns only signed withdrawals for that user, oldest first', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '66666666-6666-4666-8666-6666666666f1';
    const other = '66666666-6666-4666-8666-6666666666f2';
    const at = (s: number) => new Date(Date.parse('2026-12-05T00:00:00.000Z') + s * 1000);
    const withdrawal = (nonce: string, key: string): PreparedVenueAction => ({
      ...prepared(nonce, '60000'),
      venueClientOrderId: null,
      builderFee: null,
      intent: {
        kind: 'withdraw',
        asset: withdrawalAssetOf({}, 'USDC'),
        amount: parseAmount('25'),
        destination: OWNER,
        withdrawalKey: key,
      },
    });
    const put = async (who: string, key: string, action: PreparedVenueAction, s: number, signed = true) => {
      await store.insertOnce(who, key, action, at(s));
      if (signed) await store.signOnce(who, key, { digest: action.digest, signature: '0xsig', signedBy: OWNER }, at(s));
    };
    await put(u, 'withdraw:f1:b', withdrawal('1002', 'withdraw:f1:b'), 20);
    await put(u, 'withdraw:f1:a', withdrawal('1001', 'withdraw:f1:a'), 10);
    await put(u, 'withdraw:f1:unsigned', withdrawal('1003', 'withdraw:f1:unsigned'), 30, false);
    await put(u, 'order:f1:1', prepared('1004', '60000'), 15);
    await put(other, 'withdraw:f2:a', withdrawal('1005', 'withdraw:f2:a'), 5);

    const rows = await store.listSignedWithdrawals(u);
    expect(rows.map((r) => r.businessKey)).toEqual(['withdraw:f1:a', 'withdraw:f1:b']);
  });

  it('orderLabels narrows place_order, replace_order, and place_orders legs by cloid in SQL without missing any label', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '77777777-7777-4777-8777-7777777777f1';
    const account = { venueId: 'test-venue-sim', owner: OWNER, subAccount: null };
    const at = (s: number) => new Date(Date.parse('2026-12-06T00:00:00.000Z') + s * 1000);
    const baseOrder = prepared('1100', '60000').intent as Extract<PreparedVenueAction['intent'], { kind: 'place_order' }>;
    const put = async (key: string, action: PreparedVenueAction, s: number) => {
      await store.insertOnce(u, key, action, at(s));
      await store.signOnce(u, key, { digest: action.digest, signature: '0xsig', signedBy: OWNER }, at(s));
    };

    const singleKey = `order:${OWNER}:lbl:single`;
    const singleId = venueClientOrderId('test-venue-sim', singleKey);
    await put(
      singleKey,
      {
        ...prepared('1101', '60000'),
        venueClientOrderId: singleId,
        intent: { ...baseOrder, clientOrderKey: singleKey, label: 'single-1' },
      },
      10,
    );

    const replaceKey = `order:${OWNER}:lbl:replaced`;
    const replaceId = venueClientOrderId('test-venue-sim', replaceKey);
    await put(
      `replace:${OWNER}:lbl:1`,
      {
        ...prepared('1102', '60000'),
        venueClientOrderId: null,
        intent: {
          kind: 'replace_order',
          symbol: 'BTC-USDC',
          venueClientOrderId: singleId,
          order: { ...baseOrder, type: 'limit', clientOrderKey: replaceKey, label: 'replaced-1' },
        },
      },
      20,
    );

    const legAKey = `reverse:${OWNER}:lbl:close`;
    const legBKey = `reverse:${OWNER}:lbl:open`;
    const legAId = venueClientOrderId('test-venue-sim', legAKey);
    const legBId = venueClientOrderId('test-venue-sim', legBKey);
    await put(
      `reverse:${OWNER}:lbl`,
      {
        ...prepared('1103', '60000'),
        venueClientOrderId: null,
        intent: {
          kind: 'place_orders',
          actionKey: `reverse:${OWNER}:lbl`,
          orders: [
            { ...baseOrder, type: 'market', clientOrderKey: legAKey, label: 'leg-close' },
            { ...baseOrder, type: 'market', clientOrderKey: legBKey, label: 'leg-open' },
          ],
        },
      },
      30,
    );

    const unrelatedKey = `reverse:${OWNER}:lbl:other`;
    await put(
      `reverse:${OWNER}:lbl:other-action`,
      {
        ...prepared('1104', '60000'),
        venueClientOrderId: null,
        intent: {
          kind: 'place_orders',
          actionKey: `reverse:${OWNER}:lbl:other-action`,
          orders: [
            { ...baseOrder, clientOrderKey: `${unrelatedKey}:1`, label: 'unrelated-1' },
            { ...baseOrder, clientOrderKey: `${unrelatedKey}:2`, label: 'unrelated-2' },
          ],
        },
      },
      40,
    );

    const onlyLegB = await store.orderLabels(u, account, [legBId.toUpperCase()]);
    expect([...onlyLegB.labels.entries()]).toEqual([[legBId, 'leg-open']]);
    expect([...onlyLegB.types.entries()]).toEqual([[legBId, 'market']]);

    const mixed = await store.orderLabels(u, account, [singleId, replaceId, legAId]);
    expect([...mixed.labels.entries()].sort()).toEqual(
      [
        [legAId, 'leg-close'],
        [replaceId, 'replaced-1'],
        [singleId, 'single-1'],
      ].sort(),
    );

    const all = await store.orderLabels(u, account);
    expect(all.labels.get(singleId)).toBe('single-1');
    expect(all.labels.get(replaceId)).toBe('replaced-1');
    expect(all.labels.get(legAId)).toBe('leg-close');
    expect(all.labels.get(legBId)).toBe('leg-open');
  });

  it('listSignedTriggerOrders and listSignedPlaceOrders return only matching signed rows, bounded to newest limit in oldest-first order', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '88888888-8888-4888-8888-8888888888f1';
    const account = { venueId: 'test-venue-sim', owner: OWNER };
    const at = (s: number) => new Date(Date.parse('2026-12-07T00:00:00.000Z') + s * 1000);
    const baseOrder = prepared('1200', '60000').intent as Extract<PreparedVenueAction['intent'], { kind: 'place_order' }>;
    const put = async (key: string, action: PreparedVenueAction, s: number, signed = true) => {
      await store.insertOnce(u, key, action, at(s));
      if (signed) await store.signOnce(u, key, { digest: action.digest, signature: '0xsig', signedBy: OWNER }, at(s));
    };

    await put('order:f1:plain', prepared('1201', '60000'), 1);
    for (const [n, s] of [
      [1, 10],
      [2, 20],
      [3, 30],
    ] as const) {
      await put(
        `protection:${OWNER}:stop_loss:${n}`,
        {
          ...prepared(String(1210 + n), '60000'),
          intent: {
            ...baseOrder,
            reduceOnly: true,
            trigger: { price: parseAmount('55000'), source: 'mark', role: 'stop_loss' },
            clientOrderKey: `protection:${OWNER}:stop_loss:${n}`,
          },
        },
        s,
      );
    }
    await put(
      `protection:${OWNER}:stop_loss:unsigned`,
      {
        ...prepared('1219', '60000'),
        intent: {
          ...baseOrder,
          reduceOnly: true,
          trigger: { price: parseAmount('55000'), source: 'mark', role: 'stop_loss' },
          clientOrderKey: `protection:${OWNER}:stop_loss:unsigned`,
        },
      },
      40,
      false,
    );
    for (const [n, s] of [
      [1, 10],
      [2, 20],
      [3, 30],
    ] as const) {
      await put(
        `order:${OWNER}:group:${n}`,
        {
          ...prepared(String(1220 + n), '60000'),
          venueClientOrderId: null,
          intent: {
            kind: 'place_orders',
            actionKey: `order:${OWNER}:group:${n}`,
            orders: [
              { ...baseOrder, clientOrderKey: `order:${OWNER}:group:${n}:entry` },
              { ...baseOrder, reduceOnly: true, clientOrderKey: `order:${OWNER}:group:${n}:stop_loss` },
            ],
          },
        },
        s,
      );
    }

    const triggers = await store.listSignedTriggerOrders(u, account, 2);
    expect(triggers.map((r) => r.businessKey)).toEqual([`protection:${OWNER}:stop_loss:2`, `protection:${OWNER}:stop_loss:3`]);
    for (const row of triggers) {
      expect(row.prepared.typedData).toBeUndefined();
      expect(row.signature).not.toBeNull();
      expect(row.prepared.intent.kind).toBe('place_order');
      expect(row.prepared.account.owner).toBe(OWNER);
      expect(row.prepared.signer.address).toBe(OWNER);
    }
    const groups = await store.listSignedPlaceOrders(u, account, 2);
    expect(groups.map((r) => r.businessKey)).toEqual([`order:${OWNER}:group:2`, `order:${OWNER}:group:3`]);
    for (const row of groups) {
      expect(row.prepared.typedData).toBeUndefined();
      expect(row.signature).not.toBeNull();
      expect(row.prepared.intent.kind).toBe('place_orders');
      expect(row.prepared.account.owner).toBe(OWNER);
      expect(row.prepared.signer.address).toBe(OWNER);
    }
  });

  it('recordOutcome clears sending_until in one UPDATE only for the matching owner, preserves market-claim release rules, and leaves claim intact on 0-row match', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '99999999-9999-4999-8999-9999999999a1';
    const key = `order:${u}:sql:claim-release`;
    const t0 = new Date('2026-12-08T00:00:00.000Z');
    const later = (ms: number) => new Date(t0.getTime() + ms);
    const marketClaim: MarketClaim = {
      userId: u,
      businessKey: key,
      holds: [{ market: `test-venue-sim|${OWNER}||CLAIM-REL`, slot: 'any', alone: true }],
    };
    await store.insertOnce(u, key, prepared('1300', '60000'), t0);
    await store.signOnce(u, key, { digest: '0xdigest1300', signature: '0xsig', signedBy: OWNER }, t0, marketClaim);

    // 1. Matching owner clears claim in the same UPDATE, while non-definite outcome keeps the market claim held.
    const c1 = later(30_000);
    expect(await store.claimSend(u, key, { at: t0, until: c1 })).toBe(true);
    expect(await store.recordOutcome(u, key, { definite: false, reason: 'timeout' }, later(1_000), c1)).toMatchObject({
      outcome: { definite: false, reason: 'timeout' },
      recorded: true,
      claimCleared: true,
    });
    expect(await store.marketHolders([marketClaim.holds[0]!.market])).toHaveLength(1);
    const c2 = later(32_000);
    expect(await store.claimSend(u, key, { at: later(2_000), until: c2 })).toBe(true);

    // 2. Non-claim caller (without releaseClaimUntil) NEVER clears an active sending_until, while definite refusal releases market claims.
    const refused = {
      definite: true as const,
      accepted: false as const,
      refusal: { venueId: 'test-venue-sim', code: 'venue_rejected' as const, detail: 'rejected' },
      asOf: later(3_000),
    };
    expect(await store.recordOutcome(u, key, refused, later(3_000))).toMatchObject({
      outcome: { definite: true, accepted: false },
      recorded: true,
      claimCleared: false,
    });
    expect(await store.marketHolders([marketClaim.holds[0]!.market])).toHaveLength(0);
    expect(await store.claimSend(u, key, { at: later(4_000), until: later(34_000) })).toBe(false);

    // 3. After c2 expires and successor acquires c3, stale owner c2 cannot clear c3 via recordOutcome OR releaseSend.
    const c3 = later(62_000);
    expect(await store.claimSend(u, key, { at: c2, until: c3 })).toBe(true);
    const accepted = { definite: true as const, accepted: true as const, venueRef: 'v-1300', order: null, asOf: later(33_000) };
    expect(await store.recordOutcome(u, key, accepted, later(33_000), c2)).toMatchObject({
      outcome: { definite: true, accepted: true },
      recorded: true,
      claimCleared: false,
    });
    expect(await store.claimSend(u, key, { at: later(33_001), until: later(63_001) })).toBe(false);
    await store.releaseSend(u, key, c2);
    expect(await store.claimSend(u, key, { at: later(33_002), until: later(63_002) })).toBe(false);

    // 4. When recordOutcome matches 0 rows (definite accept already stored), claimCleared is false and c3 stays set until releaseSend(c3).
    expect(await store.recordOutcome(u, key, refused, later(34_000), c3)).toMatchObject({
      outcome: { definite: true, accepted: true },
      recorded: false,
      claimCleared: false,
    });
    expect(await store.claimSend(u, key, { at: later(34_001), until: later(64_001) })).toBe(false);
    await store.releaseSend(u, key, c3);
    expect(await store.claimSend(u, key, { at: later(34_002), until: later(64_002) })).toBe(true);

    // 5. A stale send-claim owner cannot record a definite refusal or delete market claims once superseded.
    const key2 = `order:${u}:sql:stale-refusal`;
    const mClaim2: MarketClaim = {
      userId: u,
      businessKey: key2,
      holds: [{ market: `test-venue-sim|${OWNER}||STALE-REF`, slot: 'any', alone: true }],
    };
    await store.insertOnce(u, key2, prepared('1301', '60000'), t0);
    await store.signOnce(u, key2, { digest: '0xdigest1301', signature: '0xsig', signedBy: OWNER }, t0, mClaim2);
    expect(await store.claimSend(u, key2, { at: t0, until: c1 })).toBe(true);
    expect(await store.claimSend(u, key2, { at: later(31_000), until: c3 })).toBe(true);
    expect(await store.recordOutcome(u, key2, refused, later(32_000), c1)).toMatchObject({
      outcome: { definite: false, reason: 'already_submitted' },
      recorded: false,
      claimCleared: false,
    });
    expect((await store.find(u, key2))?.lastOutcome).toBeNull();
    expect(await store.marketHolders([mClaim2.holds[0]!.market])).toHaveLength(1);

    // 6. signOnce refuses to sign or claim markets for an action that already has a definite refusal (e.g. withdrawn).
    const key3 = `order:${u}:sql:withdrawn-before-sign`;
    const mClaim3: MarketClaim = {
      userId: u,
      businessKey: key3,
      holds: [{ market: `test-venue-sim|${OWNER}||WITHDRAWN-SIGN`, slot: 'any', alone: true }],
    };
    await store.insertOnce(u, key3, prepared('1302', '60000'), t0);
    await store.recordOutcome(u, key3, refused, later(1_000));
    const afterSign = await store.signOnce(u, key3, { digest: '0xdigest1302', signature: '0xsig', signedBy: OWNER }, later(2_000), mClaim3);
    expect(afterSign.signature).toBeNull();
    expect(afterSign.lastOutcome).toMatchObject({ definite: true, accepted: false });
    expect(await store.marketHolders([mClaim3.holds[0]!.market])).toHaveLength(0);
  });

  it('listByPrefix preserves guard so reviewedOrderKey can reuse retry rows without re-reading them', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '99999999-9999-4999-8999-9999999999a2';
    const base = `order:${u}:sql:guard-prefix`;
    const t0 = new Date('2026-12-08T01:00:00.000Z');
    const guard = guardSchema.parse({
      account: `acc-${'a'.repeat(32)}`,
      target: { ref: makeRef({ kind: 'market', venue: 'test-venue-sim', symbol: 'BTC-USDC' }), version: 'flat' },
      side: 'buy',
      size: '0.123456789012345678',
      reduceOnly: false,
      worstPrice: '60000',
      maxFee: '10',
      quotedAt: t0.toISOString(),
      maxAgeMs: 15_000,
      deadline: new Date(t0.getTime() + 15_000).toISOString(),
    });
    await store.insertOnce(u, `${base}:retry:2`, prepared('1310', '60000'), t0, { guard });
    const listed = await store.listByPrefix(u, `${base}:retry:`);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.guard).toEqual(guard);
  });

  it('signOnce skips trade.same_order advisory lock for non-placing kinds while keeping it for unreviewed place_order and place_orders', async () => {
    const store = new SqlPreparedActionStore(db!.sql);
    const u = '99999999-9999-4999-8999-9999999999a3';
    const t0 = new Date('2026-12-08T02:00:00.000Z');
    const baseOrder = prepared('1320', '60000').intent as Extract<PreparedVenueAction['intent'], { kind: 'place_order' }>;
    const sig = (nonce: string) => ({ digest: `0xdigest${nonce}`, signature: '0xsig', signedBy: OWNER });

    const cancelKey = `cancel:${u}:1`;
    await store.insertOnce(
      u,
      cancelKey,
      {
        ...prepared('1321', '60000'),
        venueClientOrderId: null,
        builderFee: null,
        intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'k1' },
      },
      t0,
    );
    const replaceKey = `replace:${u}:1`;
    await store.insertOnce(
      u,
      replaceKey,
      {
        ...prepared('1322', '60000'),
        venueClientOrderId: null,
        intent: { kind: 'replace_order', symbol: 'BTC-USDC', venueClientOrderId: '0x0123', order: baseOrder },
      },
      t0,
    );
    const approveKey = `approve:${u}:1`;
    await store.insertOnce(
      u,
      approveKey,
      {
        ...prepared('1323', '60000'),
        venueClientOrderId: null,
        builderFee: null,
        intent: {
          kind: 'approve_agent',
          agentAddress: '0x00000000000000000000000000000000000000fe',
          agentName: '',
          validUntil: new Date('2026-12-09T00:00:00.000Z'),
        },
      },
      t0,
    );
    const placeOneKey = `order:${u}:unreviewed:1`;
    await store.insertOnce(u, placeOneKey, prepared('1324', '60000'), t0);
    const placeManyKey = `order:${u}:unreviewed:group`;
    await store.insertOnce(
      u,
      placeManyKey,
      {
        ...prepared('1325', '60000'),
        venueClientOrderId: null,
        intent: { kind: 'place_orders', actionKey: placeManyKey, orders: [baseOrder] },
      },
      t0,
    );

    const holdSameOrderLock = async (body: (holderPid: number) => Promise<void>) => {
      let lockedResolve!: (pid: number) => void;
      const locked = new Promise<number>((r) => {
        lockedResolve = r;
      });
      let releaseResolve!: () => void;
      const release = new Promise<void>((r) => {
        releaseResolve = r;
      });
      const holder = db!.sql.begin('isolation level read committed', async (tx) => {
        const [row] = await tx<Array<{ pid: number }>>`
          SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtextextended(${`trade.same_order:${u}`}, 0))`;
        lockedResolve(row!.pid);
        await release;
      });
      const holderPid = await locked;
      try {
        await body(holderPid);
      } finally {
        releaseResolve();
        await holder;
      }
    };

    const waitUntilBlockedOnLock = async (holderPid: number): Promise<boolean> => {
      for (let i = 0; i < 500; i += 1) {
        const [row] = await db!.sql<Array<{ waiting: boolean }>>`
          SELECT EXISTS (
            SELECT 1
            FROM pg_locks waiting
            JOIN pg_locks held
              ON held.locktype = 'advisory'
             AND held.pid = ${holderPid}
             AND held.granted
             AND waiting.locktype = 'advisory'
             AND NOT waiting.granted
             AND waiting.classid = held.classid
             AND waiting.objid = held.objid
             AND waiting.objsubid = held.objsubid
          ) AS waiting`;
        if (row?.waiting) return true;
      }
      return false;
    };

    let placeOnePromise!: ReturnType<SqlPreparedActionStore['signOnce']>;
    await holdSameOrderLock(async (holderPid) => {
      // Non-placing kinds sign immediately without waiting on trade.same_order.
      expect((await store.signOnce(u, cancelKey, sig('1321'), t0)).signature).not.toBeNull();
      expect((await store.signOnce(u, replaceKey, sig('1322'), t0)).signature).not.toBeNull();
      expect((await store.signOnce(u, approveKey, sig('1323'), t0)).signature).not.toBeNull();

      // Unreviewed place_order STILL acquires trade.same_order (blocks on holderPid's advisory lock until released).
      placeOnePromise = store.signOnce(u, placeOneKey, sig('1324'), t0);
      expect(await waitUntilBlockedOnLock(holderPid)).toBe(true);
    });
    expect((await placeOnePromise).signature).not.toBeNull();

    // Unreviewed place_orders STILL acquires trade.same_order too.
    let placeManyPromise!: ReturnType<SqlPreparedActionStore['signOnce']>;
    await holdSameOrderLock(async (holderPid) => {
      placeManyPromise = store.signOnce(u, placeManyKey, sig('1325'), t0);
      expect(await waitUntilBlockedOnLock(holderPid)).toBe(true);
    });
    expect((await placeManyPromise).signature).not.toBeNull();
  });
});
