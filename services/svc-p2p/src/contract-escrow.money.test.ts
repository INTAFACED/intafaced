import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { contractOrderRef, contractUnitsOf, P2pError, P2pService, type ContractDealRead } from './p2p-service.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const MODERATOR = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USDC';
const TOKEN = '0x000000000000000000000000000000000000d011';
const BUYER_WALLET = '0x2222222222222222222222222222222222222222';
const SELLER_WALLET = '0x3333333333333333333333333333333333333333';
const CHAIN = 84532;
const ESCROW = '0x00000000000000000000000000000000000E5C01';
const JUDGE = '0x00000000000000000000000000000000000E5C02';
const WINDOW = 900;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const CONTRACT = { chainId: CHAIN, token: TOKEN, decimals: 6, buyerWallet: BUYER_WALLET, escrow: ESCROW, judge: JUDGE };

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
      tradeId: (lastTakenOrder = crypto.randomUUID()),
      offerId,
      takerId,
      amount: parseAmount('20'),
      method: 'sepa',
      tier: 'basic',
      contract: CONTRACT,
    });

  let lastTakenOrder = '';
  const deal = (over: Partial<ContractDealRead> = {}): ContractDealRead => ({
    dealId: '7',
    chainId: CHAIN,
    escrow: ESCROW.toLowerCase(),
    orderRef: contractOrderRef(lastTakenOrder),
    seller: SELLER_WALLET,
    buyer: BUYER_WALLET,
    token: TOKEN,
    amount: '20000000',
    arbiter: JUDGE.toLowerCase(),
    paymentWindowSeconds: WINDOW,
    paymentDeadline: nowSeconds() + WINDOW + 1,
    state: 'locked',
    disputedBy: over.state === 'disputed' ? BUYER_WALLET : null,
    pendingRuling: null,
    ...over,
  });

  const sync = (tradeId: string, chainDeal: ContractDealRead, actorId = BUYER) =>
    p2p.syncContractDeal({ tradeId, by: { party: actorId }, deal: chainDeal });

  it('a contract take holds nothing in the ledger and waits for the seller to fund the deal', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    expect(trade).toMatchObject({ status: 'created', escrowKind: 'contract', feeBps: 0 });
    expect(trade.contract).toMatchObject({
      chainId: CHAIN,
      token: TOKEN,
      units: '20000000',
      buyerWallet: BUYER_WALLET,
      paymentWindowSeconds: WINDOW,
      dealId: null,
    });
    expect(posts).toEqual([]);
  });

  it('a ledger take is unchanged: one escrowLock under p2p.escrow.lock:<tradeId>', async () => {
    const { id } = await offer();
    const trade = await p2p.takeOffer({
      tradeId: crypto.randomUUID(),
      offerId: id,
      takerId: BUYER,
      amount: parseAmount('20'),
      method: 'sepa',
      tier: 'basic',
    });
    expect(trade).toMatchObject({ status: 'escrowed', escrowKind: 'ledger', contract: null });
    expect(posts).toEqual([`p2p.escrow.lock:${trade.id}`]);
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

  it('the contract escrow is the buyer’s choice on a sell ad; a seller taking a buy ad is refused', async () => {
    const { id } = await offer('buy', BUYER);
    expect(await refusal(takeContract(id, SELLER))).toBe('p2p.contract_escrow_unavailable');
    expect(posts).toEqual([]);
  });

  it('attaches only a locked deal carrying exactly the order’s terms, once', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    const attach = (d: ContractDealRead, actorId = SELLER) => p2p.attachContractDeal({ tradeId: trade.id, actorId, deal: d });
    expect(await refusal(attach(deal(), BUYER))).toBe('p2p.not_the_seller');
    for (const wrong of [
      { amount: '19000000' },
      { buyer: SELLER_WALLET },
      { token: '0x000000000000000000000000000000000000beef' },
      { chainId: 1 },
      { arbiter: SELLER_WALLET },
      { arbiter: null },
      { escrow: SELLER_WALLET },
      { orderRef: contractOrderRef(crypto.randomUUID()) },
      { paymentWindowSeconds: 60 },
      { state: 'open' as const },
    ])
      expect(await refusal(attach(deal(wrong)))).toBe('p2p.escrow_deal_mismatch');
    const escrowed = await attach(deal());
    expect(escrowed).toMatchObject({ status: 'escrowed', contract: { dealId: '7', sellerWallet: SELLER_WALLET } });
    expect((await attach(deal())).status).toBe('escrowed');
    expect(await refusal(attach(deal({ dealId: '8' })))).toBe('p2p.escrow_deal_mismatch');
    expect(posts).toEqual([]);
  });

  // Catches: a buyer told to pay against a deal whose window has mostly or wholly run out.
  it('refuses a deal locked too long ago, and takes the payment deadline from the contract', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    const attach = (d: ContractDealRead) => p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: d });
    for (const paymentDeadline of [nowSeconds() - 60, nowSeconds() + WINDOW - 121, null])
      expect(await refusal(attach(deal({ paymentDeadline })))).toBe('p2p.escrow_deal_mismatch');
    const paymentDeadline = nowSeconds() + WINDOW - 60;
    const escrowed = await attach(deal({ paymentDeadline }));
    expect(escrowed.deadlineAt?.getTime()).toBe(paymentDeadline * 1000);
    expect(escrowed.deadlines.paymentBy).toBe(new Date(paymentDeadline * 1000).toISOString());
  });

  // Catches: a deal that moved on before the order recorded it refused for good, its coins held with no control in the app.
  it('attaches a deal in the state the contract is in, and tells the seller when it is already paid', async () => {
    const { id } = await offer();
    for (const [index, [state, status]] of (
      [
        ['paid', 'fiat_sent'],
        ['disputed', 'disputed'],
        ['released', 'released'],
        ['refunded', 'cancelled'],
      ] as const
    ).entries()) {
      const trade = await takeContract(id);
      const attached = await p2p.attachContractDeal({
        tradeId: trade.id,
        actorId: SELLER,
        deal: deal({ dealId: String(100 + index), state, paymentDeadline: nowSeconds() - 60 }),
      });
      expect(attached).toMatchObject({ status, contract: { dealId: String(100 + index) } });
      const notices = await sql`SELECT 1 FROM p2p.fiat_sent_notices WHERE trade_id = ${trade.id} AND handed_at IS NOT NULL`;
      expect(notices).toHaveLength(state === 'paid' ? 1 : 0);
    }
  });

  it('one deal backs one order, per contract, and only the order it names', async () => {
    const { id } = await offer();
    const first = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: first.id, actorId: SELLER, deal: deal() });
    const firstDeal = deal();
    const second = await takeContract(id);
    const attachSecond = (d: ContractDealRead) => p2p.attachContractDeal({ tradeId: second.id, actorId: SELLER, deal: d });
    expect(await refusal(attachSecond(firstDeal))).toBe('p2p.escrow_deal_mismatch');
    expect(await refusal(attachSecond(deal()))).toBe('p2p.escrow_deal_mismatch');
    await expect(
      sql`UPDATE p2p.p2p_trades SET contract_deal_id = 7, contract_seller_wallet = ${SELLER_WALLET} WHERE id = ${second.id}`,
    ).rejects.toThrow(/p2p_trades_contract_deal_uq/);
    expect((await attachSecond(deal({ dealId: '8' }))).status).toBe('escrowed');
  });

  // Catches: an order settled by the same deal number on another contract, where numbers start again at 1.
  it('a deal on another contract never moves an order, and an order from before contracts were recorded is only readable', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    const elsewhere = deal({ escrow: SELLER_WALLET, state: 'released' });
    expect(await refusal(sync(trade.id, elsewhere))).toBe('p2p.escrow_deal_mismatch');
    await sql.begin(async (tx) => {
      await tx`ALTER TABLE p2p.p2p_trades DISABLE TRIGGER p2p_trades_contract_escrow_fixed_trg`;
      await tx`UPDATE p2p.p2p_trades SET contract_escrow = NULL, contract_payment_window_seconds = NULL,
                 contract_dispute_window_seconds = 300 WHERE id = ${trade.id}`;
      await tx`ALTER TABLE p2p.p2p_trades ENABLE TRIGGER p2p_trades_contract_escrow_fixed_trg`;
    });
    expect(await p2p.getTrade(trade.id)).toMatchObject({
      status: 'escrowed',
      contract: { escrow: null, paymentWindowSeconds: null, dealId: '7' },
    });
    expect(await refusal(sync(trade.id, deal({ state: 'released' })))).toBe('p2p.escrow_deal_mismatch');
    expect((await p2p.getTrade(trade.id)).status).toBe('escrowed');
  });

  it('an order reads paid only once the contract does; then the seller cannot cancel, and no ledger door moves it', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    expect(await refusal(p2p.markFiatSent(trade.id, BUYER))).toBe('p2p.escrow_contract_held');
    expect((await sync(trade.id, deal())).status).toBe('escrowed');
    const paid = await sync(trade.id, deal({ state: 'paid' }));
    expect(paid.status).toBe('fiat_sent');
    expect(paid.fiatSentAt).not.toBeNull();
    expect((await sync(trade.id, deal({ state: 'paid' }))).fiatSentAt).toEqual(paid.fiatSentAt);
    expect(await sql`SELECT handed_at IS NOT NULL AS handed FROM p2p.fiat_sent_notices WHERE trade_id = ${trade.id}`).toEqual([
      { handed: true },
    ]);
    expect(await refusal(p2p.cancelTrade(trade.id, SELLER))).toBe('p2p.cancel_after_paid');
    expect(await refusal(p2p.confirmFiatReceived(trade.id, SELLER))).toBe('p2p.escrow_contract_held');
    expect(await refusal(p2p.openDispute({ tradeId: trade.id, openedBy: SELLER }))).toBe('p2p.escrow_contract_held');
    expect(await refusal(p2p.settle(trade.id))).toBe('p2p.escrow_missing');
    expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');
    expect(posts).toEqual([]);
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

  it('the contract’s release completes the order once, with no ledger post', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await sync(trade.id, deal({ state: 'paid' }));
    expect((await p2p.syncContractDeal({ tradeId: trade.id, by: { party: BUYER }, deal: deal() })).status).toBe('fiat_sent');
    const released = await p2p.syncContractDeal({ tradeId: trade.id, by: { party: BUYER }, deal: deal({ state: 'released' }) });
    expect(released).toMatchObject({ status: 'released', resolution: 'released' });
    expect(released.settledAt).not.toBeNull();
    const again = await p2p.syncContractDeal({ tradeId: trade.id, by: { party: SELLER }, deal: deal({ state: 'released' }) });
    expect(again.resolvedAt?.toISOString()).toBe(released.resolvedAt?.toISOString());
    expect(posts).toEqual([]);
  });

  it('the contract’s refund cancels the order and puts the amount back on the ad', async () => {
    const created = await offer();
    const trade = await takeContract(created.id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    const refunded = await p2p.syncContractDeal({ tradeId: trade.id, by: { party: SELLER }, deal: deal({ state: 'refunded' }) });
    expect(refunded).toMatchObject({ status: 'cancelled', resolution: 'refunded' });
    expect((await p2p.getOffer(created.id, SELLER)).remainingAmt).toBe(parseAmount('200'));
    expect(posts).toEqual([]);
  });

  // Catches: a dispute opened on the contract that support never sees (project-state#4984).
  it('the contract’s dispute reaches support’s queue from the person who opened it, and escalates when nobody rules', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await sync(trade.id, deal({ state: 'paid' }));
    expect(await sync(trade.id, deal({ state: 'disputed' }), SELLER)).toMatchObject({ status: 'disputed', resolution: null });
    const queue = () => p2p.listDisputes({ moderatorId: MODERATOR, status: 'open', limit: 50 });
    expect((await queue()).disputes).toMatchObject([{ tradeId: trade.id, openedBy: BUYER, openedVia: 'party', status: 'open' }]);
    expect(
      (await p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: BUYER, evidence: [{ kind: 'note', text: 'TEST receipt' }] })).evidence,
    ).toHaveLength(1);
    const later = await p2p.sweepDeadlines(new Date('2100-01-01T00:00:00Z'), 50);
    expect(later).toMatchObject({ swept: 0, escalated: 1, failed: 0 });
    expect((await p2p.getTrade(trade.id)).status).toBe('disputed');
    expect(posts).toEqual([]);
  });

  async function disputed() {
    const ad = await offer();
    const trade = await takeContract(ad.id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await sync(trade.id, deal({ state: 'disputed', disputedBy: SELLER_WALLET }), SELLER);
    return { ad, trade };
  }
  const rule = (tradeId: string, resolution: 'release' | 'refund', consumeApproval?: () => Promise<void>) =>
    p2p.resolveDispute({
      tradeId,
      moderatorId: MODERATOR,
      resolution,
      notes: 'TEST ruling',
      ...(consumeApproval ? { fourEyes: true, consumeApproval } : {}),
    });

  // Catches: one person's ruling on a contract deal, or an order closed by a ruling the chain has not carried out.
  it('a ruling on a contract deal needs a second person, and the order closes only when the chain shows it', async () => {
    const { ad, trade } = await disputed();
    expect(await refusal(rule(trade.id, 'release'))).toBe('p2p.dispute_resolve_no_four_eyes');
    const refused = rule(trade.id, 'release', () => Promise.reject(new P2pError('not approved', 'p2p.dispute_resolve_no_four_eyes')));
    expect(await refusal(refused)).toBe('p2p.dispute_resolve_no_four_eyes');
    expect(await p2p.getDispute(trade.id)).toMatchObject({ openedBy: SELLER, status: 'open', resolution: null });

    expect(await rule(trade.id, 'refund', async () => {})).toMatchObject({ status: 'disputed', resolution: null });
    expect(await p2p.getDispute(trade.id)).toMatchObject({
      status: 'resolved',
      resolution: 'refund',
      moderatorId: MODERATOR,
      fourEyes: true,
    });
    const unsigned = () => p2p.listDisputes({ moderatorId: MODERATOR, status: 'unsigned', limit: 50 });
    expect((await unsigned()).disputes).toHaveLength(1);
    expect((await p2p.sweepDeadlines(new Date('2100-01-01T00:00:00Z'), 50)).failures).toEqual([]);
    expect((await p2p.getOffer(ad.id, SELLER)).remainingAmt).toBe(parseAmount('180'));

    const closed = await p2p.syncContractDeal({ tradeId: trade.id, by: 'support', deal: deal({ state: 'refunded' }) });
    expect(closed).toMatchObject({ status: 'cancelled', resolution: 'refunded' });
    expect((await unsigned()).disputes).toEqual([]);
    expect((await p2p.getOffer(ad.id, SELLER)).remainingAmt).toBe(parseAmount('200'));
    expect(posts).toEqual([]);
  });

  it('a dispute the two people end themselves leaves support’s queue, and cannot be ruled on', async () => {
    const { trade } = await disputed();
    await sync(trade.id, deal({ state: 'released' }), SELLER);
    expect((await p2p.listDisputes({ moderatorId: MODERATOR, status: 'open', limit: 50 })).disputes).toEqual([]);
    expect((await p2p.moderationBacklog()).open).toBe(0);
    await expect(rule(trade.id, 'refund', async () => {})).rejects.toThrow();
    expect(posts).toEqual([]);
  });

  it('syncs a contract refund after recording the dispute', async () => {
    const ad = await offer();
    const trade = await takeContract(ad.id);
    await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    await sync(trade.id, deal({ state: 'paid' }));
    const disputedDeal = deal({ state: 'disputed' });

    expect(await sync(trade.id, disputedDeal)).toMatchObject({ status: 'disputed' });
    const refunded = await sync(trade.id, { ...disputedDeal, state: 'refunded' }).catch((e: unknown) => e);
    expect(refunded).toMatchObject({
      status: 'cancelled',
      resolution: 'refunded',
      settledAt: expect.any(Date),
    });
    expect((await p2p.getOffer(ad.id, SELLER)).remainingAmt).toBe(ad.totalAmt);
    expect(posts).toEqual([]);
  });

  it('the sweep voids an unfunded contract order with no ledger call and never touches a funded one', async () => {
    const { id } = await offer();
    const unfunded = await takeContract(id);
    const funded = await takeContract(id);
    await p2p.attachContractDeal({ tradeId: funded.id, actorId: SELLER, deal: deal() });
    const result = await p2p.sweepDeadlines(new Date(Date.now() + 86_400_000), 50);
    expect(result.failures.map((f) => JSON.stringify(f))).toEqual([]);
    expect(await p2p.getTrade(unfunded.id)).toMatchObject({ status: 'cancelled', resolution: 'voided' });
    expect((await p2p.getTrade(funded.id)).status).toBe('escrowed');
    expect(posts).toEqual([]);
  });

  // Catches: a deal the seller locked after the sweep voided the order refused as p2p.trade_terminal, its coins left with no refund control; the void and the attach each pass alone.
  it('#15936 a deal locked after the sweep voided its order is recorded on the cancelled order, so its coins can be refunded; the refund leaves the order as it is', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await p2p.sweepDeadlines(new Date('2100-01-01T00:00:00Z'), 50);
    expect(await p2p.getTrade(trade.id)).toMatchObject({ status: 'cancelled', resolution: 'voided' });
    expect(await refusal(p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal({ amount: '19000000' }) }))).toBe(
      'p2p.escrow_deal_mismatch',
    );
    expect(await refusal(p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal({ state: 'open' }) }))).toBe(
      'p2p.escrow_deal_mismatch',
    );
    const kept = await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() });
    expect(kept).toMatchObject({ status: 'cancelled', resolution: 'voided', contract: { dealId: '7', sellerWallet: SELLER_WALLET } });
    expect(await p2p.attachContractDeal({ tradeId: trade.id, actorId: SELLER, deal: deal() })).toMatchObject({ status: 'cancelled' });
    expect(await p2p.getTrade(trade.id)).toMatchObject({ status: 'cancelled', resolution: 'voided', contract: { dealId: '7' } });
    expect(await p2p.syncContractDeal({ tradeId: trade.id, by: { party: SELLER }, deal: deal({ state: 'refunded' }) })).toMatchObject({
      status: 'cancelled',
      resolution: 'voided',
    });
    expect(posts).toEqual([]);
  });

  it('the escrow kind and the deal’s terms cannot change after take (database trigger)', async () => {
    const { id } = await offer();
    const trade = await takeContract(id);
    await expect(sql`UPDATE p2p.p2p_trades SET escrow_kind = 'ledger' WHERE id = ${trade.id}`).rejects.toThrow(
      /escrow_kind_immutable|contract_terms/,
    );
    await expect(sql`UPDATE p2p.p2p_trades SET contract_units = 1 WHERE id = ${trade.id}`).rejects.toThrow(/escrow_kind_immutable/);
    await expect(sql`UPDATE p2p.p2p_trades SET contract_payment_window_seconds = 1 WHERE id = ${trade.id}`).rejects.toThrow(
      /escrow_kind_immutable/,
    );
    await expect(sql`UPDATE p2p.p2p_trades SET escrow_lock_attempts = 1 WHERE id = ${trade.id}`).rejects.toThrow(/contract_no_ledger/);
  });

  it('an order finer than the token’s decimals refuses', () => {
    expect(contractUnitsOf(parseAmount('20.5'), 6)).toBe('20500000');
    expect(() => contractUnitsOf(parseAmount('0.0000001'), 6)).toThrow(/decimal places/);
  });
});
