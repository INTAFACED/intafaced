import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { Principal } from '@intafaced/auth';
import { describe, expect, it, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { P2pService } from './p2p-service.js';
import { rateOf } from './user-center.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { createP2pRouter } from './router.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USDT';

describe('svc-p2p user center (P-ads-merchant-20)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let p2p!: P2pService;
  let instruments!: InstrumentService;
  let ledger!: MemoryLedger;
  let bus!: MemoryEventBus;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    instruments = new InstrumentService(sql);
    p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, {
      instruments,
      feeBps: 100,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    for (const methodId of ['sepa', 'wire']) {
      await instruments.registerMethodSchema({
        methodId,
        country: ANY_COUNTRY,
        label: 'Test rail',
        fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
      });
    }
    for (const ownerId of [MAKER, TAKER, OTHER]) {
      for (const methodId of ['sepa', 'wire']) {
        await instruments.createInstrument({
          ownerId,
          methodId,
          country: 'DE',
          fiatCurrency: 'USD',
          label: methodId,
          details: { account_reference: `ref-${ownerId}-${methodId}` },
          instrumentId: crypto.randomUUID(),
        });
      }
    }
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  async function sell(overrides: Partial<Parameters<P2pService['createOffer']>[0]> = {}) {
    return p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('500'),
      methods: ['sepa'],
      terms: 'pay within 15 minutes',
      ...overrides,
    });
  }

  const SECRET = 'p2p-user-center-edge-secret-long-ok';
  function sign(scopes: string[], userId: string) {
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-user-center');
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
    const edge = createEdgeContext({ secret: SECRET, serviceName: 'svc-p2p' });
    const principal = {
      sub: userId,
      userId,
      sid: '55555555-5555-4555-8555-555555555555',
      scopes,
      tier: 'basic',
      mfa: false,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    } as Principal;
    const raw = encodePrincipal(principal);
    return edge({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-user-center',
    });
  }

  it('zero history is honest zeros, null rates and null averages', async () => {
    const stats = await createP2pRouter(p2p, instruments)
      .createCaller(sign(['p2p:read'], OTHER))
      .merchants.stats();
    expect(stats).toEqual({
      ordersTotal: 0,
      completed: 0,
      cancelled: 0,
      disputed: 0,
      completionRate: null,
      cancelRate: null,
      avgReleaseSecs: null,
      avgPaySecs: null,
      volume: [],
    });
  });

  it('refuses offers.get p2p.blocked to a viewer in a blocked pair, either direction', async () => {
    const router = createP2pRouter(p2p, instruments);
    const offer = await sell();
    const otherOffer = await sell({ makerId: OTHER });
    const refused = { code: 'FORBIDDEN', cause: expect.objectContaining({ code: 'p2p.blocked' }) };
    await p2p.setContact({ ownerId: MAKER, peerId: OTHER, kind: 'block', present: true, idempotencyKey: 'block-other-ad' });
    await expect(router.createCaller(sign(['p2p:read'], OTHER)).offers.get({ offerId: offer.id })).rejects.toMatchObject(refused);
    await expect(router.createCaller(sign(['p2p:read'], MAKER)).offers.get({ offerId: otherOffer.id })).rejects.toMatchObject(refused);
    await expect(router.createCaller(sign(['p2p:read'], MAKER)).offers.get({ offerId: offer.id })).resolves.toMatchObject({ id: offer.id });
    await expect(router.createCaller(sign(['p2p:read'], TAKER)).offers.get({ offerId: offer.id })).resolves.toMatchObject({ id: offer.id });
    await p2p.setContact({ ownerId: MAKER, peerId: OTHER, kind: 'block', present: false, idempotencyKey: 'unblock-other-ad' });
    await expect(router.createCaller(sign(['p2p:read'], OTHER)).offers.get({ offerId: offer.id })).resolves.toMatchObject({ id: offer.id });
  });

  // Catches: a private ad opened without its maker's link, or with one that was withdrawn, has ended or is another ad's.
  it('a private ad opens only to its maker and to a live link of its own', async () => {
    const shared = new P2pService(sql, p2pLedgerOver(ledger), bus, { instruments, feeBps: 100, shareLinkMaxSeconds: 3_600 });
    const ad = await sell();
    await shared.setOfferVisibility(ad.id, MAKER, 'private');
    const open = (shareToken?: string, viewer = OTHER) =>
      createP2pRouter(shared, instruments)
        .createCaller(sign(['p2p:read'], viewer))
        .offers.get({ offerId: ad.id, ...(shareToken ? { shareToken } : {}) });
    const refused = (code: string) => ({ cause: expect.objectContaining({ code }) });
    const link = (offerId: string) => shared.createShareLink({ linkId: crypto.randomUUID(), offerId, makerId: MAKER });

    await expect(open(undefined, MAKER)).resolves.toMatchObject({ id: ad.id });
    await expect(open()).rejects.toMatchObject(refused('p2p.offer_private'));
    const live = await link(ad.id);
    await expect(open(live.token)).resolves.toMatchObject({ id: ad.id });
    await expect(open((await link((await sell()).id)).token)).rejects.toMatchObject(refused('p2p.offer_private'));

    await shared.revokeShareLink(live.id, MAKER);
    await expect(open(live.token)).rejects.toMatchObject(refused('p2p.share_link_revoked'));
    const ended = await link(ad.id);
    await sql`UPDATE p2p.offer_share_links SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = ${ended.id}`;
    await expect(open(ended.token)).rejects.toMatchObject(refused('p2p.share_link_expired'));
  });
});

describe('rateOf', () => {
  it('is null with no denominator, never a false 0%', () => {
    expect(rateOf(0, 0)).toBeNull();
    expect(rateOf(3, 0)).toBeNull();
  });
  it('a real zero stays 0 and other rates round to four decimals', () => {
    expect(rateOf(0, 4)).toBe(0);
    expect(rateOf(1, 3)).toBe(0.3333);
    expect(rateOf(4, 4)).toBe(1);
  });
});
