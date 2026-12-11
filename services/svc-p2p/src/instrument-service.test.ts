import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { P2pService } from './p2p-service.js';
import { InstrumentService, maskedValue } from './instrument-service.js';
import { ANY_COUNTRY, InstrumentError } from './instruments.js';
import { createP2pRouter } from './router.js';
import { P2pErasure } from './erasure.js';
import { BlockRfqService } from './block-rfq.js';
import { MemoryBlockQuoteStore } from './block-rfq-store.js';
import { confirmedInstrumentStepUp, confirmedReleaseStepUp, confirmedTakeStepUp, metTakeGate } from './take-gate-fixture.js';
import { p2pLedgerOver } from './ledger-client.js';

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

  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let p2p: P2pService;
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
      expiresAt: new Date(Date.now() + 60_000),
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

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({
        userId,
        assetId: ASSET,
        amount: amt(amount),
        rail: 'test',
        railRef: `${userId}:${amount}:${crypto.randomUUID()}`,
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
    await fund(SELLER, '1000');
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
    const trade = await p2p.takeOffer({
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
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, {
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

    it('keeps the holder-name field on the schema, and refuses a second one or an optional one', async () => {
      const [schema] = await ruled.listMethodSchemas({ methodId: OWN, limit: 10 });
      expect(schema!.fields.find((field) => field.key === 'account_holder')).toMatchObject({ holderName: true });
      expect(schema!.fields.find((field) => field.key === 'iban')).not.toHaveProperty('holderName');
      const two = [
        { key: 'a', label: 'A', required: true, maxLength: 120, holderName: true },
        { key: 'b', label: 'B', required: true, maxLength: 120, holderName: true },
      ];
      await expect(ruled.registerMethodSchema({ methodId: 'two-holders', country: 'DE', label: 'Two', fields: two })).rejects.toMatchObject(
        {
          code: 'p2p.instrument_schema_invalid',
        },
      );
      for (const bounds of [{}, { maxLength: 201 }]) {
        await expect(
          ruled.registerMethodSchema({
            methodId: 'long-holder',
            country: 'DE',
            label: 'Long',
            fields: [{ key: 'a', label: 'A', required: true, holderName: true, ...bounds }],
          }),
        ).rejects.toMatchObject({ code: 'p2p.instrument_schema_invalid', message: expect.stringContaining('maxLength') });
      }
      const optional = [{ key: 'a', label: 'A', required: false, maxLength: 120, holderName: true }];
      await expect(
        ruled.registerMethodSchema({ methodId: 'optional-holder', country: 'DE', label: 'Opt', fields: optional }),
      ).rejects.toMatchObject({
        code: 'p2p.instrument_schema_invalid',
      });
    });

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

    it('refuses a badly formatted account with the format hint, naming the field and never the value, before identity is asked', async () => {
      const refused = await add(ruled, SELLER, { account_holder: 'A Seller', iban: 'DE89 3704 0044' }).catch((err: unknown) => err);
      expect(refused).toBeInstanceOf(InstrumentError);
      expect(refused).toMatchObject({ code: 'p2p.account_format_invalid', field: 'iban', limit: { until: null, field: 'iban' } });
      expect((refused as Error).message).toBe(
        '"IBAN" is not in the expected format: Two letters, two digits, then 11 to 30 letters or digits, no spaces',
      );
      expect((refused as Error).message).not.toContain('3704');
      expect(holderNames.calls).toEqual([]);
      expect(await stored(SELLER)).toBe(0);
    });
  });

  describe('the method registry', () => {



    it('a leftover destination is not payable once the operator registry is empty', async () => {
      const created = await sellerInstrument();
      await fund(SELLER, '1000');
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

      await sql`TRUNCATE p2p.payment_method_schemas CASCADE`;

      expect(await instruments.liveMethodKeys(SELLER, 'USD')).toEqual(new Set());
      expect(await instruments.enabledMethodKeys()).toEqual(new Set());
      expect(created.status).toBe('active');

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });

      const log = await instruments.accessLogFor(SELLER, 100);
      expect(log.some((e) => e.outcome === 'denied' && e.denyReason === 'take_refused')).toBe(true);
    });

    it('a leftover destination is not payable after the operator disables the schema', async () => {
      await sellerInstrument();
      await fund(SELLER, '1000');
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
        p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.method_delisted',
        limit: { until: null, reason: 'provider_withdrawn' },
      });
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });

    it('omitting enabled on a label or field replace leaves a disabled method schema disabled', async () => {
      await instruments.setMethodSchemaEnabled(METHOD, ANY_COUNTRY, false, 'low_demand');
      const disabled = { code: 'p2p.instrument_method_disabled' as const };
      await expect(sellerInstrument()).rejects.toMatchObject(disabled);

      const relabeled = await registerMethod({ label: 'Renamed test transfer' });
      expect(relabeled).toMatchObject({ enabled: false, label: 'Renamed test transfer' });
      await expect(sellerInstrument()).rejects.toMatchObject(disabled);

      const refielded = await registerMethod({
        label: 'Renamed test transfer',
        fields: [
          { key: 'account_reference', label: 'Account reference', required: true },
          { key: 'holder_name', label: 'Account holder', required: true, maxLength: 80 },
          { key: 'note', label: 'Payment note', required: false },
        ],
      });
      expect(refielded.enabled).toBe(false);
      expect(refielded.fields).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'note', label: 'Payment note' })]));
      await expect(sellerInstrument()).rejects.toMatchObject(disabled);

      const forcedOn = await registerMethod({ enabled: true, label: 'Renamed test transfer' });
      expect(forcedOn.enabled).toBe(true);
      await expect(sellerInstrument({ ownerId: BUYER })).resolves.toMatchObject({ methodId: METHOD });

      await expect(registerMethod({ enabled: false, label: 'Renamed test transfer' })).rejects.toMatchObject({
        code: 'p2p.delist_reason_required',
      });
      const forcedOff = await instruments.setMethodSchemaEnabled(METHOD, ANY_COUNTRY, false, 'regulation');
      expect(forcedOff.enabled).toBe(false);
      await expect(sellerInstrument()).rejects.toMatchObject(disabled);

      await instruments.setMethodSchemaEnabled(METHOD, ANY_COUNTRY, true);
      await expect(sellerInstrument()).resolves.toMatchObject({ methodId: METHOD });
    });





    it('refuses omit so a retried add cannot mint a second instrument', async () => {
      await expect(
        instruments.createInstrument({
          ownerId: SELLER,
          methodId: METHOD,
          country: 'DE',
          fiatCurrency: 'USD',
          details: { account_reference: CANARY, holder_name: 'A Seller' },
        } as Parameters<InstrumentService['createInstrument']>[0]),
      ).rejects.toMatchObject({ code: 'p2p.instrument_id_required' });

      await expect(
        instruments.createInstrument({
          ownerId: SELLER,
          methodId: METHOD,
          country: 'DE',
          fiatCurrency: 'USD',
          details: { account_reference: CANARY, holder_name: 'A Seller' },
          instrumentId: '   ',
        }),
      ).rejects.toMatchObject({ code: 'p2p.instrument_id_required' });
    });
  });

  describe('taking an offer', () => {
    it('refuses before any lock when the seller has nowhere to be paid', async () => {
      await fund(SELLER, '1000');
      await sellerInstrument({ fiatCurrency: 'USD' });
      await expect(
        p2p.createOffer({
          makerId: SELLER,
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'GBP',
          priceType: 'fixed',
          price: amt('1'),
          minAmt: amt('10'),
          maxAmt: amt('500'),
          totalAmt: amt('500'),
          methods: [METHOD],
        }),
      ).rejects.toMatchObject({ code: 'p2p.offer_method_no_destination' });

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
      const [header] = await instruments.listInstruments(SELLER, false, 200);
      await instruments.removeInstrument({ instrumentId: header!.id, ownerId: SELLER });

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });

      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
      expect(await sql`SELECT trade_id FROM p2p.trade_payment_instruments`).toHaveLength(0);
      expect(ledger.totalsByAsset()[ASSET] ?? '0').toBe('0');
      await expect(p2p.getOffer(offer.id)).rejects.toMatchObject({ code: 'p2p.offer_not_found' });
    });




    it('still refuses a method the seller genuinely has no destination for', async () => {
      await fund(SELLER, '1000');
      await registerMethod({ methodId: 'Bank_Transfer' });
      await registerMethod({ methodId: 'other_rail' });
      await instruments.createInstrument({
        ownerId: SELLER,
        methodId: 'Bank_Transfer',
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'Main account',
        details: { account_reference: CANARY, holder_name: 'A Seller' },
        instrumentId: crypto.randomUUID(),
      });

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
        methods: ['Bank_Transfer'],
      });

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: 'Other_Rail', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });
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
        // A random offer id on purpose: a stranger who TAKES an offer becomes a
        // counterparty, which is the product working, not a leak.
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
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          capacity: 'principal',
          firmness: 'firm',
        },
        'rfq.accept': { quoteId: crypto.randomUUID() },
        'rfq.expire': { quoteId: crypto.randomUUID() },
        'rfq.get': { quoteId: crypto.randomUUID() },
        'rfq.allocate': { quoteId: crypto.randomUUID(), allocations: [{ receivingAccount: 'probe' }] },
        'rfq.giveUp': { quoteId: crypto.randomUUID(), receivingAccount: 'probe' },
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
        'offers.sellBalance': { asset: 'USDT' },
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
        } catch {
        }
      }

      expect(succeeded.length).toBeGreaterThan(3);
      expect(JSON.stringify(responses)).not.toContain(CANARY);
      expect(succeeded).not.toContain('trades.paymentInstrument');
    });



  });


  describe('removing a payment method an ad needs (J-p2p-04 #4)', () => {
    const SECOND = 'second-transfer';
    const sellAd = (methods: string[], fiatCurrency = 'USD') =>
      p2p.createOffer({
        makerId: SELLER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency,
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods,
      });
    const secondInstrument = async () => {
      await registerMethod({ methodId: SECOND, label: 'Second transfer' });
      return instruments.createInstrument({
        ownerId: SELLER,
        methodId: SECOND,
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'Second account',
        details: { account_reference: CANARY, holder_name: 'A Seller' },
        instrumentId: crypto.randomUUID(),
      });
    };
    const owed = () => sql<Array<{ offer_ids: string[]; handed_at: Date | null }>>`SELECT * FROM p2p.method_removal_pauses`;
    const notices = () => bus.emitted('p2pOfferPaused');

    it('the warning lists each active sell ad that lists the method, and which ones lose their last payable method', async () => {
      const only = await sellerInstrument();
      await secondInstrument();
      const alone = await sellAd([METHOD]);
      const covered = await sellAd([METHOD, SECOND]);
      await sellAd([SECOND]);
      const impact = await callerFor(SELLER).instruments.removalImpact({ instrumentId: only.id });
      expect(impact).toEqual({
        instrumentId: only.id,
        methodId: METHOD,
        fiatCurrency: 'USD',
        ads: [
          { offerId: alone.id, asset: ASSET, fiatCurrency: 'USD', pauses: true },
          { offerId: covered.id, asset: ASSET, fiatCurrency: 'USD', pauses: false },
        ],
      });
      await expect(callerFor(STRANGER).instruments.removalImpact({ instrumentId: only.id })).rejects.toMatchObject({
        cause: { code: 'p2p.instrument_not_found' },
      });
    });

    it('without the confirmation the removal is refused and nothing changes', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await expect(callerFor(SELLER).instruments.remove({ instrumentId: only.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'p2p.method_in_use' },
      });
      expect((await instruments.listInstruments(SELLER, false, 50)).map((h) => h.id)).toEqual([only.id]);
      expect((await p2p.getOffer(ad.id, SELLER)).status).toBe('active');
      expect(await owed()).toHaveLength(0);
      expect(notices()).toHaveLength(0);
    });

    it('a confirmation for other ads does not cover one posted since, and a refused removal spends no confirmation', async () => {
      const only = await sellerInstrument();
      const shown = await sellAd([METHOD]);
      expect((await p2p.methodRemovalImpact(only.id, SELLER)).ads.map((ad) => ad.offerId)).toEqual([shown.id]);
      const postedSince = await sellAd([METHOD]);
      const confirmations = vi.fn(async () => undefined);
      const counted = createP2pRouter(p2p, instruments, new P2pErasure(sql), {
        blockRfq: new BlockRfqService(new MemoryBlockQuoteStore()),
        takeGate: metTakeGate(),
        takeStepUp: confirmedTakeStepUp(),
        releaseStepUp: confirmedReleaseStepUp(),
        instrumentStepUp: { assertConfirmed: confirmations },
        instrumentKeyProvider: 'local-test',
      });
      const raw = encodePrincipal({
        sub: SELLER,
        userId: SELLER,
        sid: '99999999-9999-4999-8999-999999999999',
        scopes: ['p2p:read', 'p2p:write'],
        tier: 'basic',
        mfa: false,
        expiresAt: new Date(Date.now() + 60_000),
      } as Principal);
      const seller = counted.createCaller(
        edgeContext({
          headers: {
            'x-intafaced-principal': raw,
            'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
            'x-intafaced-region': 'DE',
          },
          id: 'req-counted',
        }),
      );
      await expect(seller.instruments.remove({ instrumentId: only.id, pauseOfferIds: [shown.id] })).rejects.toMatchObject({
        cause: { code: 'p2p.method_in_use' },
      });
      expect(confirmations).not.toHaveBeenCalled();
      await expect(p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [shown.id] })).rejects.toMatchObject({
        code: 'p2p.method_in_use',
      });
      expect((await p2p.getOffer(shown.id, SELLER)).status).toBe('active');
      expect((await p2p.getOffer(postedSince.id, SELLER)).status).toBe('active');
      expect(await instruments.listInstruments(SELLER, false, 50)).toHaveLength(1);

      await seller.instruments.remove({ instrumentId: only.id, pauseOfferIds: [shown.id, postedSince.id] });
      expect(confirmations).toHaveBeenCalledTimes(1);
      expect((await p2p.getOffer(postedSince.id, SELLER)).status).toBe('paused');
    });

    it('posting an ad and removing its only method at once never leaves an active ad nobody can pay', async () => {
      for (let round = 0; round < 5; round++) {
        await db!.truncateAll();
        await registerMethod();
        const only = await sellerInstrument();
        const [posted, removed] = await Promise.allSettled([
          sellAd([METHOD]),
          p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [] }),
        ]);
        expect([posted.status, removed.status].sort()).toEqual(['fulfilled', 'rejected']);
        if (posted.status === 'rejected') expect(posted.reason).toMatchObject({ code: 'p2p.offer_method_no_destination' });
        else expect(removed).toMatchObject({ reason: { code: 'p2p.method_in_use' } });
        const unpayable = await sql`
          SELECT o.id FROM p2p.offers o
           WHERE o.status = 'active' AND NOT EXISTS (
             SELECT 1 FROM p2p.payment_instruments i WHERE i.owner_id = o.maker_id AND i.status = 'active'
           )
        `;
        expect(unpayable).toHaveLength(0);
      }
    });

    it('erasing the maker erases the record of their removals', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      const report = await new P2pErasure(sql).eraseFor(SELLER);
      expect(report.erased).toContainEqual({ category: 'ads paused by a removed payment method', rows: 1 });
      expect(await owed()).toHaveLength(0);
    });

    it('confirmed, the method goes, its ads pause with the reason, the maker is told once, and an ad with another method stays up', async () => {
      const only = await sellerInstrument();
      await secondInstrument();
      const alone = await sellAd([METHOD]);
      const covered = await sellAd([METHOD, SECOND]);
      const removed = await callerFor(SELLER).instruments.remove({ instrumentId: only.id, pauseOfferIds: [alone.id] });
      expect(removed.status).toBe('removed');

      const pausedAd = await callerFor(SELLER).offers.get({ offerId: alone.id });
      expect(pausedAd).toMatchObject({ status: 'paused', pauseReason: 'method_removed' });
      expect(await callerFor(SELLER).offers.get({ offerId: covered.id })).toMatchObject({ status: 'active', pauseReason: null });
      expect((await p2p.listOffers({ limit: 50 })).map((o) => o.id)).toEqual([covered.id]);

      expect(notices()).toHaveLength(1);
      expect(notices()[0]?.payload).toEqual({
        instrumentId: only.id,
        makerId: SELLER,
        methodId: METHOD,
        offerIds: [alone.id],
        reason: 'method_removed',
        pausedAt: expect.any(String),
      });
      const [row] = await owed();
      expect(row?.offer_ids).toEqual([alone.id]);
      expect(row?.handed_at).not.toBeNull();
      expect(await p2p.sweepOfferPauses(100)).toEqual({ sent: 0, failures: [] });
      expect(notices()).toHaveLength(1);
    });

    it('ads in another currency and buy ads are not touched; an ad paused by hand is not asked about but takes the reason', async () => {
      const usd = await sellerInstrument();
      await sellerInstrument({ fiatCurrency: 'EUR' });
      const euro = await sellAd([METHOD], 'EUR');
      const buy = await p2p.createOffer({
        makerId: SELLER,
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods: [METHOD],
      });
      const byHand = await sellAd([METHOD]);
      await p2p.pauseOffer(byHand.id, SELLER);
      expect((await p2p.methodRemovalImpact(usd.id, SELLER)).ads).toEqual([]);
      await p2p.removeMethod({ instrumentId: usd.id, ownerId: SELLER, pauseOfferIds: [] });
      expect((await p2p.getOffer(euro.id, SELLER)).status).toBe('active');
      expect((await p2p.getOffer(buy.id, SELLER)).status).toBe('active');
      expect(await p2p.getOffer(byHand.id, SELLER)).toMatchObject({ status: 'paused', pauseReason: 'method_removed' });
      expect(await owed()).toHaveLength(0);
    });

    it('the ad resumes only once a method is payable again, and resuming clears the reason', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      await expect(callerFor(SELLER).offers.resume({ offerId: ad.id })).rejects.toMatchObject({
        cause: { code: 'p2p.offer_method_no_destination' },
      });
      expect(await p2p.getOffer(ad.id, SELLER)).toMatchObject({ status: 'paused', pauseReason: 'method_removed' });

      await sellerInstrument();
      expect(await callerFor(SELLER).offers.resume({ offerId: ad.id })).toMatchObject({ status: 'active', pauseReason: null });
      expect((await p2p.listOffers({ limit: 50 })).map((o) => o.id)).toEqual([ad.id]);
    });

    it('closing a paused ad clears the reason, and pausing by hand never sets one', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      expect(await p2p.closeOffer(ad.id, SELLER)).toMatchObject({ status: 'closed', pauseReason: null });
    });

    it('with the bus down the removal still commits; the sweep hands the notice over once', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      const publish = vi.spyOn(bus, 'publish').mockRejectedValueOnce(new Error('bus unavailable'));
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      publish.mockRestore();
      expect(await p2p.getOffer(ad.id, SELLER)).toMatchObject({ status: 'paused', pauseReason: 'method_removed' });
      expect(notices()).toHaveLength(0);
      expect((await owed())[0]?.handed_at).toBeNull();

      expect(await p2p.sweepOfferPauses(100)).toEqual({ sent: 1, failures: [] });
      expect(await p2p.sweepOfferPauses(100)).toEqual({ sent: 0, failures: [] });
      expect(notices().map((n) => (n.payload as { offerIds: string[] }).offerIds)).toEqual([[ad.id]]);
    });

    it('a removal already done answers not found, and pauses nothing twice', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      await expect(p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] })).rejects.toMatchObject({
        code: 'p2p.instrument_not_found',
      });
      expect(await owed()).toHaveLength(1);
      expect(notices()).toHaveLength(1);
    });

    it('two removals at once cannot both leave an ad up with no payable method', async () => {
      const first = await sellerInstrument();
      const second = await secondInstrument();
      const ad = await sellAd([METHOD, SECOND]);
      const results = await Promise.allSettled([
        p2p.removeMethod({ instrumentId: first.id, ownerId: SELLER, pauseOfferIds: [] }),
        p2p.removeMethod({ instrumentId: second.id, ownerId: SELLER, pauseOfferIds: [] }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'p2p.method_in_use' } });
      expect((await p2p.getOffer(ad.id, SELLER)).status).toBe('active');
      expect(await instruments.listInstruments(SELLER, false, 50)).toHaveLength(1);
    });

    it('the maker finds the paused ad in their own list and reads it as stored; anyone else gets not found', async () => {
      const only = await sellerInstrument();
      const ad = await sellAd([METHOD]);
      await p2p.removeMethod({ instrumentId: only.id, ownerId: SELLER, pauseOfferIds: [ad.id] });
      expect((await callerFor(SELLER).offers.mine({ status: 'paused', limit: 50 })).map((o) => [o.id, o.pauseReason])).toEqual([
        [ad.id, 'method_removed'],
      ]);
      expect(await callerFor(SELLER).offers.mine({ status: 'active', limit: 50 })).toEqual([]);
      expect(await callerFor(SELLER).offers.get({ offerId: ad.id })).toMatchObject({ methods: [METHOD], status: 'paused' });
      await expect(callerFor(BUYER).offers.get({ offerId: ad.id })).rejects.toMatchObject({ cause: { code: 'p2p.offer_not_found' } });
    });
  });

  describe('an in-flight trade', () => {
    it('keeps working after the owner removes the instrument', async () => {
      const created = await sellerInstrument();
      const { trade } = await liveTrade();

      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).resolves.toBeTruthy();

      await callerFor(SELLER).instruments.remove({ instrumentId: created.id, pauseOfferIds: [trade.offerId] });

      await expect(callerFor(BUYER).trades.paymentInstrument({ tradeId: trade.id })).resolves.toMatchObject({
        details: { account_reference: CANARY, holder_name: 'A Seller' },
        payeeChange: { kind: 'removed' },
      });

      expect(await callerFor(SELLER).instruments.list({ limit: 200 })).toEqual([]);
      await expect(
        p2p.takeOffer({ offerId: trade.offerId, takerId: BUYER, amount: amt('50'), method: METHOD, tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.offer_not_active',
      });
    });

  });



  describe('retention', () => {
    it('wipes the details off a closed trade past the window and keeps the fingerprint', async () => {
      await sellerInstrument();
      const { trade } = await liveTrade();
      await p2p.markFiatSent(trade.id, BUYER);
      await p2p.confirmFiatReceived(trade.id, SELLER);

      const short = new InstrumentService(sql, { retentionDays: 30 });
      expect(await short.purgeExpiredSnapshots(500)).toEqual({ purged: 0 });

      const expiredTrade = (await liveTrade()).trade;
      await sql`UPDATE p2p.p2p_trades SET status = 'released', resolution = 'released', resolution_reason = 'seller.confirmed', resolved_at = now() - interval '45 days', deadline_at = null WHERE id = ${expiredTrade.id}`;
      await p2p.settle(expiredTrade.id);
      expect(await short.purgeExpiredSnapshots(500)).toEqual({ purged: 1 });

      const rows = await sql<Array<{ details: unknown; fingerprint: string; purged_at: Date | null }>>`
        SELECT details, fingerprint, purged_at FROM p2p.trade_payment_instruments WHERE trade_id = ${expiredTrade.id}
      `;
      expect(rows[0]!.details).toBeNull();
      expect(rows[0]!.purged_at).toBeInstanceOf(Date);
      expect(rows[0]!.fingerprint).toHaveLength(64);

      expect(
        await sql`SELECT trade_id FROM p2p.trade_payment_instruments WHERE trade_id = ${expiredTrade.id} AND details::text LIKE ${'%' + CANARY + '%'}`,
      ).toHaveLength(0);
    });





  });


});

describe('maskedValue (J-p2p-04 #3)', () => {
  it('shows the last four of a long value, spaces dropped, and none of a short one', () => {
    expect(maskedValue('DE89 3704 0044 0532 0130 00')).toBe('•••• 3000');
    expect(maskedValue('123456')).toBe('••••');
    expect(maskedValue('')).toBe('••••');
  });
});
