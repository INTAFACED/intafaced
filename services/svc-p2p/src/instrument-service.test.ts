import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount as amt } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY, InstrumentError } from './instruments.js';
import { createP2pRouter } from './router.js';
import { P2pErasure } from './erasure.js';
import { BlockRfqService } from './block-rfq.js';
import { MemoryBlockQuoteStore } from './block-rfq-store.js';
import { confirmedInstrumentStepUp, confirmedReleaseStepUp, confirmedTakeStepUp, metTakeGate } from './take-gate-fixture.js';

beforeEach(() => {
  vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
  vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-recovery');
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
});
afterEach(() => vi.unstubAllEnvs());

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const MODERATOR = '44444444-4444-4444-8444-444444444444';

const ASSET = 'USDT';
const METHOD = 'test-transfer';

const CANARY = 'CANARY-a1b2c3d4-do-not-disclose';

const EDGE_SECRET = 'a-p2p-instrument-test-edge-secret-long-enough';

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-p2p payment instruments is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-p2p payment instruments', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;
  const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-p2p' });
  let bus: MemoryEventBus;
  let p2p: P2pService;
  const deals = testDeals(() => p2p);
  let api: ReturnType<typeof createP2pRouter>;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
    sql = db.sql;
    instruments = new InstrumentService(sql);
  }, 120_000);

  function callerFor(userId: string, scopes: string[] = ['p2p:read', 'p2p:write']) {
    const principal = {
      sub: userId,
      userId,
      sid: '99999999-9999-4999-8999-999999999999',
      scopes,
      tier: 'basic',
      mfa: false,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    } as Principal;

    const raw = encodePrincipal(principal);
    return api.createCaller(
      edgeContext({
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
        id: `req-${userId}`,
      }),
    );
  }

  async function registerMethod(overrides: Partial<Parameters<InstrumentService['registerMethodSchema']>[0]> = {}) {
    return instruments.registerMethodSchema({
      methodId: METHOD,
      country: ANY_COUNTRY,
      label: 'Test transfer',
      fields: [
        { key: 'account_reference', label: 'Account reference', required: true },
        { key: 'holder_name', label: 'Account holder', required: true, maxLength: 80 },
        { key: 'note', label: 'Reference note', required: false },
      ],
      ...overrides,
    });
  }

  async function sellerInstrument(
    overrides: { fiatCurrency?: string; ownerId?: string; details?: Record<string, string>; instrumentId?: string } = {},
  ) {
    return instruments.createInstrument({
      ownerId: overrides.ownerId ?? SELLER,
      methodId: METHOD,
      country: 'DE',
      fiatCurrency: overrides.fiatCurrency ?? 'USD',
      label: 'Main account',
      details: overrides.details ?? { account_reference: CANARY, holder_name: 'A Seller' },
      instrumentId: overrides.instrumentId ?? crypto.randomUUID(),
    });
  }

  async function liveTrade(amount = '100') {
    const offer = await p2p.createOffer({
      makerId: SELLER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: amt('1'),
      minAmt: amt('10'),
      maxAmt: amt('500'),
      totalAmt: amt('500'),
      methods: [METHOD],
    });
    const trade = await deals.take({
      offerId: offer.id,
      takerId: BUYER,
      amount: amt(amount),
      method: METHOD,
      tradeId: crypto.randomUUID(),
    });
    return { offer, trade };
  }

  beforeEach(async () => {
    await db!.truncateAll();
    bus = new MemoryEventBus('svc-p2p');
    p2p = new P2pService(sql, bus, {
      instruments,
      feeBps: 0,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    api = createP2pRouter(p2p, instruments, new P2pErasure(sql), {
      contractEscrow: deals.setting(ASSET),
      blockRfq: new BlockRfqService(new MemoryBlockQuoteStore()),
      takeGate: metTakeGate(),
      takeStepUp: confirmedTakeStepUp(),
      releaseStepUp: confirmedReleaseStepUp(),
      instrumentStepUp: confirmedInstrumentStepUp(),
      instrumentKeyProvider: 'local-test',
    });
    await registerMethod();
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('the own-name rule and the format hint (J-p2p-04 #2)', () => {
    const OWN = 'own-name-transfer';
    const holderNames = {
      calls: [] as Array<{ userId: string; name: string }>,
      async assertOwnName(userId: string, name: string) {
        holderNames.calls.push({ userId, name });
        if (userId === STRANGER) throw new InstrumentError('no verified name', 'p2p.holder_name_unverified');
        if (name !== 'A Seller') throw new InstrumentError('not your name', 'p2p.holder_name_mismatch');
      },
    };
    let ruled!: InstrumentService;

    beforeEach(async () => {
      holderNames.calls.length = 0;
      ruled = new InstrumentService(sql, { holderNames });
      await ruled.registerMethodSchema({
        methodId: OWN,
        country: 'DE',
        label: 'Own-name transfer',
        fields: [
          { key: 'account_holder', label: 'Account holder', required: true, maxLength: 120, holderName: true },
          {
            key: 'iban',
            label: 'IBAN',
            required: true,
            pattern: '[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}',
            help: 'Two letters, two digits, then 11 to 30 letters or digits, no spaces',
          },
        ],
      });
    });

    const add = (service: InstrumentService, ownerId: string, details: Record<string, string>) =>
      service.createInstrument({
        ownerId,
        methodId: OWN,
        country: 'DE',
        fiatCurrency: 'EUR',
        label: 'Own account',
        details,
        instrumentId: crypto.randomUUID(),
      });
    const stored = async (ownerId: string) =>
      (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM p2p.payment_instruments WHERE owner_id = ${ownerId}`)[0]!.n;

    it('stores a destination in the verified name, and refuses another name or no verified name with nothing stored', async () => {
      await expect(add(ruled, SELLER, { account_holder: 'Someone Else', iban: 'DE89370400440532013000' })).rejects.toMatchObject({
        code: 'p2p.holder_name_mismatch',
      });
      expect(await stored(SELLER)).toBe(0);
      await expect(add(ruled, STRANGER, { account_holder: 'A Seller', iban: 'DE89370400440532013000' })).rejects.toMatchObject({
        code: 'p2p.holder_name_unverified',
      });
      expect(await stored(STRANGER)).toBe(0);
      const saved = await add(ruled, SELLER, { account_holder: '  A Seller ', iban: 'DE89370400440532013000' });
      expect(saved.status).toBe('active');
      expect(holderNames.calls.at(-1)).toEqual({ userId: SELLER, name: 'A Seller' });

      await expect(
        ruled.updateInstrument({
          instrumentId: saved.id,
          ownerId: SELLER,
          details: { account_holder: 'Someone Else', iban: 'DE89370400440532013000' },
        }),
      ).rejects.toMatchObject({ code: 'p2p.holder_name_mismatch' });
      expect((await ruled.revealOwn({ instrumentId: saved.id, viewerId: SELLER })).details).toMatchObject({ account_holder: 'A Seller' });
      const before = (await ruled.accessLogFor(SELLER, 100)).length;
      expect((await ruled.revealOwnMasked({ instrumentId: saved.id, viewerId: SELLER })).details).toEqual({
        account_holder: 'A Seller',
        iban: '•••• 3000',
      });
      expect(await ruled.accessLogFor(SELLER, 100)).toHaveLength(before + 1);
      await expect(ruled.revealOwnMasked({ instrumentId: saved.id, viewerId: STRANGER })).rejects.toThrow();
      const calls = holderNames.calls.length;
      await ruled.updateInstrument({ instrumentId: saved.id, ownerId: SELLER, label: 'Renamed' });
      expect(holderNames.calls.length).toBe(calls);
    });

    it('refuses every holder-named destination when identity is not wired, and leaves methods without one alone', async () => {
      await expect(add(instruments, SELLER, { account_holder: 'A Seller', iban: 'DE89370400440532013000' })).rejects.toMatchObject({
        code: 'p2p.holder_name_unverifiable',
      });
      expect(await stored(SELLER)).toBe(0);
      expect((await sellerInstrument()).status).toBe('active');
    });
  });

  describe('the method registry', () => {
    it('a leftover destination is not payable after the operator disables the schema', async () => {
      await sellerInstrument();
      const offer = await p2p.createOffer({
        makerId: SELLER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods: [METHOD],
      });

      await instruments.setMethodSchemaEnabled(METHOD, ANY_COUNTRY, false, 'provider_withdrawn');

      await expect(
        deals.order({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.method_delisted',
        limit: { until: null, reason: 'provider_withdrawn' },
      });
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });
  });

  describe('disclosure', () => {
    it('refuses before the escrow is locked', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();

      await sql`UPDATE p2p.p2p_trades SET status = 'created' WHERE id = ${trade.id}`;

      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('stops showing it the moment the trade closes', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();

      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).resolves.toBeTruthy();

      await deals.paid(trade.id);
      await deals.released(trade.id);

      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(callerFor(SELLER).trades.paymentInstrument({ tradeId: trade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('lets a moderator see it only while a dispute on that trade is open', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();
      const moderator = () => callerFor(MODERATOR, ['p2p:read', 'admin:compliance']);

      await expect(moderator().trades.paymentInstrument({ tradeId: trade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

      await deals.paid(trade.id);
      await deals.disputed(trade.id, BUYER);

      await expect(moderator().trades.paymentInstrument({ tradeId: trade.id })).resolves.toMatchObject({
        details: { account_reference: CANARY },
      });

      await deals.ruled({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });
      await expect(moderator().trades.paymentInstrument({ tradeId: trade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('no leak through any other path', () => {
    it('never returns the account details to a stranger from any procedure', async () => {
      await sellerInstrument();
      const { offer, trade } = await liveTrade();

      const inputs: Record<string, unknown> = {
        health: undefined,
        'fiat.list': undefined,
        'fees.schedule': undefined,
        'offers.list': { limit: 50 },
        'offers.page': { limit: 50 },
        'offers.get': { offerId: offer.id },
        'offers.mine': { status: 'active', limit: 50 },
        'offers.create': {
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'USD',
          priceType: 'fixed',
          price: '1',
          minAmount: '10',
          maxAmount: '100',
          idempotencyKey: 'leak-sweep-create',
        },
        'offers.update': { offerId: offer.id, idempotencyKey: 'leak-sweep-update', terms: 'probe' },
        'trades.stepUpWindow': undefined,
        'trades.releaseStepUpWindow': undefined,
        'trades.remind': { tradeId: trade.id },
        'trades.reportMismatch': { tradeId: trade.id, kind: 'under', amountReceived: '1' },
        'trades.validatePayment': { tradeId: trade.id },
        'trades.quote': { offerId: offer.id, amount: '10', method: METHOD },
        'trades.lockQuote': { quoteId: '77777777-7777-4777-8777-777777777777', offerId: offer.id, amount: '10', method: METHOD },
        'trades.export': { from: '2020-01-01T00:00:00.000Z', to: '2030-01-01T00:00:00.000Z' },
        'chat.messages.list': { tradeId: trade.id, limit: 50 },
        'chat.messages.send': { tradeId: trade.id, text: 'probe', clientId: 'leak-sweep-chat' },
        'chat.unread': { tradeId: trade.id },
        'disputes.mine': { limit: 50 },
        'contacts.list': undefined,
        'contacts.follow': { peerId: SELLER, idempotencyKey: 'leak-sweep-follow' },
        'contacts.unfollow': { peerId: SELLER, idempotencyKey: 'leak-sweep-unfollow' },
        'contacts.block': { peerId: SELLER, idempotencyKey: 'leak-sweep-block' },
        'contacts.unblock': { peerId: SELLER, idempotencyKey: 'leak-sweep-unblock' },
        'offers.close': { offerId: offer.id },
        'offers.pause': { offerId: offer.id },
        'offers.resume': { offerId: offer.id },
        'trades.take': { offerId: crypto.randomUUID(), amount: '10', method: METHOD, tradeId: crypto.randomUUID() },
        'trades.markFiatSent': { tradeId: trade.id },
        'trades.confirmReceived': { tradeId: trade.id },
        'trades.cancel': { tradeId: trade.id },
        'trades.requestCancel': { tradeId: trade.id },
        'trades.get': { tradeId: trade.id },
        'trades.list': { limit: 50 },
        'trades.paymentInstrument': { tradeId: trade.id },
        'disputes.open': { tradeId: trade.id, reason: 'probing' },
        'disputes.appendEvidence': { tradeId: trade.id, evidence: ['probing'] },
        'disputes.list': { limit: 50 },
        'disputes.get': { tradeId: trade.id },
        'disputes.resolve': { tradeId: trade.id, resolution: 'release' },
        'disputes.backlog': {},
        'ops.lateSettlements': { limit: 100 },
        'reputation.get': { userId: SELLER },
        'reputation.myAppeal': {},
        'reputation.appeal': { tradeId: trade.id, reason: 'probing' },
        'reputation.decideAppeal': { appealId: trade.id, decision: 'accepted', reason: 'probing' },
        'trades.page': { limit: 50 },
        'trades.receipt': { tradeId: trade.id },
        'merchants.stats': {},
        'instruments.methods.list': { limit: 50 },
        'instruments.methods.register': { methodId: 'probe', country: 'DE', label: 'p', fields: [{ key: 'a', label: 'A' }] },
        'instruments.methods.setEnabled': { methodId: METHOD, country: ANY_COUNTRY, enabled: false, reason: 'regulation' },
        'instruments.create': {
          instrumentId: crypto.randomUUID(),
          methodId: METHOD,
          country: 'DE',
          fiatCurrency: 'EUR',
          details: { account_reference: 'own', holder_name: 'S' },
        },
        'instruments.list': { limit: 200 },
        'instruments.accessLog': { limit: 100 },
        'instruments.update': { instrumentId: (await instruments.listInstruments(SELLER, false, 200))[0]!.id, label: 'mine now' },
        'instruments.remove': { instrumentId: (await instruments.listInstruments(SELLER, false, 200))[0]!.id },
        'instruments.reveal': { instrumentId: (await instruments.listInstruments(SELLER, false, 200))[0]!.id },
        'instruments.revealMasked': { instrumentId: (await instruments.listInstruments(SELLER, false, 200))[0]!.id },
        'instruments.removalImpact': { instrumentId: (await instruments.listInstruments(SELLER, false, 200))[0]!.id },
        'data.export': undefined,
        'data.erase': undefined,
        'merchants.apiAccess': undefined,
        'merchants.me': undefined,
        'merchants.offerLimits': undefined,
        'merchants.myOfferCeiling': undefined,
        'merchants.submitApplication': undefined,
        'merchants.withdraw': { reason: 'probing' },
        'merchants.decide': { userId: SELLER, to: 'approved', reason: 'probing' },
        'merchants.history': { userId: SELLER },
        'rfq.quote': {
          takerId: SELLER,
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'USD',
          size: '1',
          price: '1',
          expiresAt: '2099-01-01T00:00:00.000Z',
          capacity: 'principal',
          firmness: 'firm',
        },
        'rfq.accept': { quoteId: crypto.randomUUID() },
        'rfq.expire': { quoteId: crypto.randomUUID() },
        'rfq.get': { quoteId: crypto.randomUUID() },
        'rfq.allocate': { quoteId: crypto.randomUUID(), allocations: [{ receivingAccount: 'probe' }] },
        'rfq.giveUp': { quoteId: crypto.randomUUID(), receivingAccount: 'probe' },
        'disputes.contractRuling': { tradeId: trade.id },
        'disputes.escalate': { disputeId: crypto.randomUUID(), reason: 'probe', clientRequestId: 'probe-escalate' },
        'ops.offers': { status: 'active', limit: 1 },
        'ops.trades': { status: 'escrowed', limit: 1 },
        'ops.counts': undefined,
        'ops.disputeRate24h': undefined,
        'limits.verification': undefined,
        'limits.securityChange': undefined,
        'reviews.leave': { tradeId: trade.id, rating: 'good', comment: 'probe' },
        'reviews.edit': { tradeId: trade.id, comment: 'probe' },
        'reviews.reply': { tradeId: trade.id, text: 'probe' },
        'reviews.list': { userId: SELLER, limit: 20 },
        'reviews.forTrade': { tradeId: trade.id },
        'reviews.moderate': { reviewId: crypto.randomUUID(), reason: 'probe' },
        'access.eligibility': undefined,
        'merchants.advertiserTerms': undefined,
        'merchants.acceptAdvertiserTerms': { version: 'TEST' },
        'merchants.postingEligibility': { fiatCurrency: 'EUR' },
        'trades.reportSensitiveRemark': { caseId: crypto.randomUUID(), tradeId: trade.id, remark: 'probe' },
        'disputes.remarkCases': { limit: 50 },
        'trades.remarkCase': { tradeId: trade.id },
        'offers.editQuota': undefined,
        'offers.relist': { offerId: crypto.randomUUID() },
        'offers.setVisibility': { offerId: crypto.randomUUID(), visibility: 'private' },
        'offers.shareLinks.create': { linkId: crypto.randomUUID(), offerId: crypto.randomUUID() },
        'offers.shareLinks.list': { offerId: crypto.randomUUID() },
        'offers.shareLinks.revoke': { linkId: crypto.randomUUID() },
        'merchants.presence': undefined,
        'merchants.setPresence': { mode: 'scheduled', timezone: 'UTC', windows: [{ day: 1, start: '09:00', end: '17:00' }] },
        'merchants.todos': { limit: 50 },
        'access.limits': undefined,
        'offers.bulk': { action: 'pause', offerIds: [crypto.randomUUID()], idempotencyKey: `bulk:${crypto.randomUUID()}` },
        'trades.contractEscrow': { asset: 'USDT' },
        'trades.attachContractDeal': { tradeId: trade.id, dealId: '1' },
        'trades.syncContractDeal': { tradeId: trade.id },
      };

      const paths = Object.keys((api as { _def: { procedures: Record<string, unknown> } })._def.procedures);
      const unmapped = paths.filter((p) => !(p in inputs));
      expect(unmapped, 'new router procedure — add it to the leak sweep').toEqual([]);

      const stranger = callerFor(STRANGER) as Record<string, unknown>;
      const responses: unknown[] = [];
      const succeeded: string[] = [];

      for (const path of paths) {
        const fn = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], stranger);
        try {
          responses.push(await (fn as (i: unknown) => Promise<unknown>)(inputs[path]));
          succeeded.push(path);
        } catch {}
      }

      expect(succeeded.length).toBeGreaterThan(3);
      expect(JSON.stringify(responses)).not.toContain(CANARY);
      expect(succeeded).not.toContain('trades.paymentInstrument');
    });
  });

  describe('an in-flight trade', () => {
    it('does not let the seller redirect a payment already in flight', async () => {
      const created = await sellerInstrument();
      const { trade } = await liveTrade();
      const placed = await callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id });
      expect(placed.fields).toEqual([
        { key: 'account_reference', label: 'Account reference' },
        { key: 'holder_name', label: 'Account holder' },
      ]);
      expect(placed.payeeChange).toBeNull();
      await callerFor(SELLER).instruments.update({ instrumentId: created.id, label: 'Renamed' });
      expect((await callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).payeeChange).toBeNull();

      await callerFor(SELLER).instruments.update({
        instrumentId: created.id,
        details: { account_reference: 'SWITCHED-ACCOUNT', holder_name: 'A Seller' },
      });

      const view = await callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id });
      expect(view.details).toEqual({ account_reference: CANARY, holder_name: 'A Seller' });
      expect(view.payeeChange).toEqual({ kind: 'changed' });

      const own = await callerFor(SELLER).instruments.reveal({ instrumentId: created.id });
      expect(own.details).toEqual({ account_reference: 'SWITCHED-ACCOUNT', holder_name: 'A Seller' });
    });
  });

  describe('the access log', () => {
    it('cannot be edited or deleted, even behind the service’s back', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();
      await callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id });

      await expect(sql`UPDATE p2p.instrument_access_log SET viewer_id = 'someone-else'`).rejects.toThrow(/append-only/i);
      await expect(sql`DELETE FROM p2p.instrument_access_log`).rejects.toThrow(/append-only/i);

      expect(await instruments.accessLogFor(SELLER, 100)).toHaveLength(1);
    });
  });

  describe('retention', () => {
    it('never touches a trade that is still live', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();
      await sql`UPDATE p2p.trade_payment_instruments SET attached_at = now() - interval '400 days' WHERE trade_id = ${trade.id}`;

      const short = new InstrumentService(sql, { retentionDays: 30 });
      expect(await short.purgeExpiredSnapshots(500)).toEqual({ purged: 0 });
      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).resolves.toBeTruthy();
    });
  });

  describe('ownership', () => {
    it('refuses every owner operation to someone who is not the owner', async () => {
      const created = await sellerInstrument();
      const stranger = callerFor(STRANGER);

      for (const call of [
        () => stranger.instruments.reveal({ instrumentId: created.id }),
        () => stranger.instruments.update({ instrumentId: created.id, label: 'mine' }),
        () => stranger.instruments.remove({ instrumentId: created.id }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' });
      }

      const untouched = await instruments.revealOwn({ instrumentId: created.id, viewerId: SELLER });
      expect(untouched.label).toBe('Main account');
      expect(untouched.details).toEqual({ account_reference: CANARY, holder_name: 'A Seller' });
    });
  });
});
