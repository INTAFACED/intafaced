import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pError, P2pService, type ContractDealRead } from './p2p-service.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDC';
const TOKEN = '0x000000000000000000000000000000000000d011';
const BUYER_WALLET = '0x2222222222222222222222222222222222222222';
const SELLER_WALLET = '0x3333333333333333333333333333333333333333';
const CHAIN = 84532;
const WINDOW = 300;
const CONTRACT = { chainId: CHAIN, token: TOKEN, decimals: 6, buyerWallet: BUYER_WALLET, disputeWindowSeconds: WINDOW };

async function refusal(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  return (err as P2pError).code;
}

describe('svc-p2p contract escrow (RC-p2p-02, J-p2p-21)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger!: MemoryLedger;
  let posts: string[];
  let p2p!: P2pService;
  let build!: (over?: { ledgerEscrow?: boolean }) => P2pService;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    posts = [];
    const post = ledger.post.bind(ledger);
    ledger.post = (tx: Parameters<MemoryLedger['post']>[0]) => {
      posts.push(tx.idempotencyKey);
      return post(tx);
    };
    const counting = ledger;
    const instruments = new InstrumentService(sql);
    build = (over = {}) =>
      new P2pService(sql, p2pLedgerOver(counting), new MemoryEventBus('svc-p2p'), {
        instruments,
        feeBps: 30,
        deadlines: {
          escrowSeconds: 120,
          paymentSeconds: 900,
          releaseSeconds: 1800,
          disputeSeconds: 604_800,
          escalationRecheckSeconds: 3_600,
        },
        ...over,
      });
    p2p = build();
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Test rail',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    for (const owner of [SELLER, BUYER])
      await instruments.createInstrument({
        ownerId: owner,
        methodId: 'sepa',
        country: 'DE',
        fiatCurrency: 'EUR',
        label: 'sepa',
        details: { account_reference: `ref-${owner}` },
        instrumentId: crypto.randomUUID(),
      });
    for (const owner of [SELLER, BUYER])
      await ledger.post(
        recipes.deposit({ userId: owner, assetId: ASSET, amount: parseAmount('500'), rail: 'test', railRef: `${owner}:fund` }),
      );
    posts = [];
  });

  const offer = (side: 'sell' | 'buy' = 'sell', makerId = SELLER) =>
    p2p.createOffer({
      makerId,
      side,
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('20'),
      totalAmt: parseAmount('200'),
      methods: ['sepa'],
      terms: 'TEST terms',
    });

  const takeContract = async (offerId: string, takerId = BUYER) =>
    p2p.takeOffer({
      tradeId: crypto.randomUUID(),
      offerId,
      takerId,
      amount: parseAmount('20'),
      method: 'sepa',
      tier: 'basic',
      contract: CONTRACT,
    });

  const deal = (over: Partial<ContractDealRead> = {}): ContractDealRead => ({
    dealId: '7',
    chainId: CHAIN,
    seller: SELLER_WALLET,
    buyer: BUYER_WALLET,
    token: TOKEN,
    amount: '20000000',
    arbiter: null,
    disputeWindowSeconds: WINDOW,
    disputeDeadline: null,
    timeout: 'refund_seller',
    state: 'locked',
    ...over,
  });



  it('custody off, the ledger escrow is refused by name before anything is locked; the contract escrow still takes', async () => {
    p2p = build({ ledgerEscrow: false });
    expect(p2p.ledgerEscrowOffered).toBe(false);
    const { id } = await offer();
    const tradeId = crypto.randomUUID();
    const ledgerTake = p2p.takeOffer({ tradeId, offerId: id, takerId: BUYER, amount: parseAmount('20'), method: 'sepa', tier: 'basic' });
    expect(await refusal(ledgerTake)).toBe('p2p.ledger_escrow_off');
    expect(posts).toEqual([]);
    expect(await sql`SELECT id FROM p2p.p2p_trades WHERE id = ${tradeId}`).toHaveLength(0);
    expect((await p2p.getOffer(id, BUYER)).remainingAmt).toBe(parseAmount('200'));
    const trade = await takeContract(id);
    expect(trade).toMatchObject({ status: 'created', escrowKind: 'contract' });
    expect(posts).toEqual([]);
  });

  it('custody on (unset), the ledger escrow is offered', () => {
    expect(build().ledgerEscrowOffered).toBe(true);
    expect(build({ ledgerEscrow: true }).ledgerEscrowOffered).toBe(true);
  });





  it('keeps ledger integrity clean while a contract holds escrow', async () => {
    const ad = await offer();
    const trade = await takeContract(ad.id);
    expect(await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() })).toMatchObject({
      status: 'escrowed',
    });

    expect(posts).toEqual([]);
    expect(await p2p.escrowIntegrity()).toEqual({ ok: true });
  });

  it('ledger money in a contract order’s escrow pot is drift: the contract order holds nothing in the ledger', async () => {
    const ad = await offer();
    const trade = await takeContract(ad.id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await ledger.post(
      recipes.escrowLock({ tradeId: trade.id, sellerId: SELLER, buyerId: BUYER, assetId: ASSET, amount: parseAmount('20') }),
    );

    expect(await p2p.escrowIntegrity()).toEqual({
      ok: false,
      drift: [{ tradeId: trade.id, sellerId: SELLER, asset: ASSET, expected: '0', actual: '20' }],
    });
  });




  it('syncs a contract refund after recording the dispute', async () => {
    const ad = await offer();
    const trade = await takeContract(ad.id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await p2p.markFiatSent(trade.id, BUYER);
    const disputeDeadline = Math.floor(Date.now() / 1000) - 1;
    const disputedDeal = deal({ state: 'disputed', disputeDeadline });
    const sync = (chainDeal: ContractDealRead) => p2p.syncContractDeal({ tradeId: trade.id, actorId: BUYER, deal: chainDeal });

    expect(await sync(disputedDeal)).toMatchObject({ status: 'disputed' });
    const refunded = await sync({ ...disputedDeal, state: 'refunded' }).catch((e: unknown) => e);
    expect(refunded).toMatchObject({
      status: 'cancelled',
      resolution: 'refunded',
      settledAt: expect.any(Date),
    });
    expect((await p2p.getOffer(ad.id, SELLER)).remainingAmt).toBe(ad.totalAmt);
    expect(posts).toEqual([]);
  });



});
