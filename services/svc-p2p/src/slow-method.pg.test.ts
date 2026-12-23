import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';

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

// Catches: a slow payment method its seller never agreed to, and a receipt for an order that was never completed; only
// browser walks went through these two rules.
it('a slow payment needs the consent of the seller, and has a receipt only once released', async () => {
  const sql = db!.sql;
  const instruments = new InstrumentService(sql);
  await instruments.registerMethodSchema({
    methodId: 'slow_bank',
    country: ANY_COUNTRY,
    label: 'TEST slow bank transfer',
    fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    settlement: { instant: false, windowSeconds: 86_400 },
  });
  await instruments.createInstrument({
    ownerId: MAKER,
    methodId: 'slow_bank',
    country: 'DE',
    fiatCurrency: 'EUR',
    label: 'slow_bank',
    details: { account_reference: 'ref-maker' },
    instrumentId: randomUUID(),
  });
  const p2p = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
    instruments,
    feeBps: 0,
    exportPolicy: { receiptDailyQuota: 5, receiptPerTradeQuota: 5 },
    deadlines: {
      escrowSeconds: 120,
      paymentSeconds: 900,
      releaseSeconds: 1800,
      disputeSeconds: 604_800,
      escalationRecheckSeconds: 3_600,
    },
  });
  const deals = testDeals(() => p2p);
  const offer = (acceptsNonInstant: boolean) =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: 'USDT',
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('20'),
      totalAmt: parseAmount('100'),
      methods: ['slow_bank'],
      terms: 'TEST terms',
      acceptsNonInstant,
    });
  await expect(offer(false)).rejects.toMatchObject({ code: 'p2p.non_instant_not_accepted' });
  const { id: offerId } = await offer(true);
  const take = () =>
    deals.take({ tradeId: randomUUID(), offerId, takerId: TAKER, amount: parseAmount('20'), method: 'slow_bank', tier: 'basic' });

  const paid = await take();
  await deals.paid(paid.id);
  await expect(p2p.tradeReceipt({ userId: TAKER, tradeId: paid.id })).rejects.toMatchObject({ code: 'p2p.receipt_not_available' });

  const released = await take();
  await deals.paid(released.id);
  await deals.released(released.id);
  await expect(p2p.tradeReceipt({ userId: TAKER, tradeId: released.id })).resolves.toMatchObject({ receipt: { tradeId: released.id } });
});
