import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { p2pLedgerOver } from './ledger-client.js';
import { P2pService } from './p2p-service.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';

let db: TestDatabase | undefined;
beforeAll(async () => {
  db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
}, 120_000);
afterAll(async () => {
  await db?.drop();
}, 30_000);

// Catches: a private ad opened or taken with no link, a guessed one, another ad's, or one its maker withdrew or let run out; the check is plain code, and only a browser walk covered it.
it('a private ad opens and is taken only with a live link from its maker, and is never on the board', async () => {
  const sql = db!.sql;
  const ledger = new MemoryLedger();
  const instruments = new InstrumentService(sql);
  await instruments.registerMethodSchema({
    methodId: 'sepa',
    country: ANY_COUNTRY,
    label: 'TEST rail',
    fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
  });
  await instruments.createInstrument({
    ownerId: MAKER,
    methodId: 'sepa',
    country: 'DE',
    fiatCurrency: 'EUR',
    label: 'sepa',
    details: { account_reference: 'ref-maker' },
    instrumentId: randomUUID(),
  });
  await ledger.post(
    recipes.deposit({ userId: MAKER, assetId: 'USDT', amount: parseAmount('500'), rail: 'test', railRef: `${MAKER}:fund` }),
  );
  const p2p = new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
    instruments,
    feeBps: 0,
    shareLinkMaxSeconds: 3600,
    deadlines: {
      escrowSeconds: 120,
      paymentSeconds: 900,
      releaseSeconds: 1800,
      disputeSeconds: 604_800,
      escalationRecheckSeconds: 3_600,
    },
  });
  const ad = () =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: 'USDT',
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('20'),
      totalAmt: parseAmount('200'),
      methods: ['sepa'],
      terms: 'TEST terms',
      visibility: 'private',
    });
  const [{ id: offerId }, { id: otherId }] = [await ad(), await ad()];
  const link = (of = offerId) => p2p.createShareLink({ linkId: randomUUID(), offerId: of, makerId: MAKER });
  const take = (shareToken?: string) =>
    p2p.takeOffer({
      tradeId: randomUUID(),
      offerId,
      takerId: TAKER,
      amount: parseAmount('20'),
      method: 'sepa',
      tier: 'basic',
      ...(shareToken === undefined ? {} : { shareToken }),
    });

  const [live, withdrawn, expired, another] = [await link(), await link(), await link(), await link(otherId)];
  await expect(p2p.revokeShareLink(withdrawn.id, TAKER)).rejects.toMatchObject({ code: 'p2p.offer_not_found' });
  await p2p.revokeShareLink(withdrawn.id, MAKER);
  await sql`UPDATE p2p.offer_share_links SET expires_at = now() WHERE id = ${expired.id}`;

  expect(await p2p.listOffers({ asset: 'USDT', limit: 10 })).toEqual([]);
  for (const [token, code] of [
    [undefined, 'p2p.offer_private'],
    ['a-guessed-token', 'p2p.offer_private'],
    [another.token, 'p2p.offer_private'],
    [withdrawn.token, 'p2p.share_link_revoked'],
    [expired.token, 'p2p.share_link_expired'],
  ] as const) {
    await expect(p2p.getOffer(offerId, TAKER, token)).rejects.toMatchObject({ code });
    await expect(take(token)).rejects.toMatchObject({ code });
  }
  const held = async () => (await ledger.balances('user', MAKER)).filter((b) => b.account.kind === 'escrow' && b.amount > 0n);
  expect(await held()).toEqual([]);

  await expect(p2p.getOffer(offerId, MAKER)).resolves.toMatchObject({ id: offerId });
  await expect(p2p.getOffer(offerId, TAKER, live.token)).resolves.toMatchObject({ id: offerId });
  await expect(take(live.token)).resolves.toMatchObject({ offerId });
  expect(await held()).toHaveLength(1);
});
