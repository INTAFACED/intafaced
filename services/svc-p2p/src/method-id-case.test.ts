import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';

describe('case-insensitive methodId matching on board filter and bank-rail validation', () => {
  let db: TestDatabase | undefined;
  let p2p!: P2pService;
  let railAsked: string[] = [];

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    railAsked = [];
    const ledger = new MemoryLedger();
    const instruments = new InstrumentService(db!.sql);
    p2p = new P2pService(db!.sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 100,
      paymentRail: {
        methods: new Set(['bank_transfer']),
        confirmation: async (order) => {
          railAsked.push(order.method);
          return null;
        },
      },
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    await instruments.registerMethodSchema({
      methodId: 'Bank_Transfer',
      country: ANY_COUNTRY,
      label: 'Bank transfer',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    await instruments.createInstrument({
      ownerId: MAKER,
      methodId: 'BANK_TRANSFER',
      country: 'DE',
      fiatCurrency: 'USD',
      label: 'Main',
      details: { account_reference: 'DE00-1234' },
      instrumentId: crypto.randomUUID(),
    });
    await ledger.post(
      recipes.deposit({
        userId: MAKER,
        assetId: ASSET,
        amount: parseAmount('100'),
        rail: 'test',
        railRef: `dep-${crypto.randomUUID()}`,
      }),
    );
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('board filter: a capitalised offer method matches the canonical lowercase methodId', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: ['Bank_Transfer'],
    });
    const board = await p2p.listOfferBoard({ methodId: 'bank_transfer', limit: 20 });
    expect(board.offers.map((o) => o.id)).toEqual([offer.id]);
  });

  it('bank rail: a capitalised trade method is rail-validated against the canonical id', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: ['Bank_Transfer'],
    });
    const trade = await p2p.takeOffer({
      tradeId: crypto.randomUUID(),
      offerId: offer.id,
      takerId: TAKER,
      amount: parseAmount('10'),
      method: 'Bank_Transfer',
    });
    expect(p2p.paymentValidationBlocker(trade)).toBeNull();
  });

  it('board filter: an offer method padded with Unicode whitespace matches the canonical methodId', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: [' \u000bBank_Transfer　﻿'],
    });
    const board = await p2p.listOfferBoard({ methodId: 'bank_transfer', limit: 20 });
    expect(board.offers.map((o) => o.id)).toEqual([offer.id]);
  });

  it('board filter: a methodId padded with Unicode whitespace matches the offer method', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: [{ id: 'bank_transfer' }],
    });
    const board = await p2p.listOfferBoard({ methodId: ' Bank_Transfer  ', limit: 20 });
    expect(board.offers.map((o) => o.id)).toEqual([offer.id]);
  });

  it('board filter: inner whitespace is still meaning, so a different method does not match', async () => {
    await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: ['Bank_Transfer'],
    });
    const board = await p2p.listOfferBoard({ methodId: 'bank _transfer', limit: 20 });
    expect(board.offers).toEqual([]);
  });

  it('board filter: an offer method padded with a tab matches the canonical methodId', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: ['\tBank_Transfer\n'],
    });
    const board = await p2p.listOfferBoard({ methodId: 'bank_transfer', limit: 20 });
    expect(board.offers.map((o) => o.id)).toEqual([offer.id]);
  });

  it('bank rail: the confirmation is asked for the canonical method id', async () => {
    const offer = await p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('100'),
      methods: ['Bank_Transfer'],
    });
    const trade = await p2p.takeOffer({
      tradeId: crypto.randomUUID(),
      offerId: offer.id,
      takerId: TAKER,
      amount: parseAmount('10'),
      method: 'Bank_Transfer',
    });
    await p2p.markFiatSent(trade.id, TAKER);
    await expect(p2p.validatePayment(trade.id, MAKER)).resolves.toMatchObject({ outcome: 'pending' });
    expect(railAsked).toEqual(['bank_transfer']);
  });
});
