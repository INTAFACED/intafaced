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
const files = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();
const migrations = files.map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';
const FIELDS = [{ key: 'account_reference', label: 'Account reference', required: true }];
const DEADLINES = {
  escrowSeconds: 120,
  paymentSeconds: 900,
  releaseSeconds: 1800,
  disputeSeconds: 604_800,
  escalationRecheckSeconds: 3_600,
};


describe('svc-p2p merchant console (P-ads-merchant-08)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger!: MemoryLedger;
  let instruments!: InstrumentService;
  let p2p!: P2pService;

  const service = () =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), { instruments, feeBps: 0, deadlines: DEADLINES });

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    instruments = new InstrumentService(sql);
    p2p = service();
    await instruments.registerMethodSchema({ methodId: 'sepa', country: ANY_COUNTRY, label: 'Test rail', fields: FIELDS });
    await instruments.createInstrument({
      ownerId: MAKER,
      methodId: 'sepa',
      country: 'DE',
      fiatCurrency: 'EUR',
      label: 'sepa',
      details: { account_reference: 'ref-maker' },
      instrumentId: crypto.randomUUID(),
    });
    await ledger.post(
      recipes.deposit({ userId: MAKER, assetId: ASSET, amount: parseAmount('500'), rail: 'test', railRef: `${MAKER}:fund` }),
    );
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const sellOffer = () =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('50'),
      totalAmt: parseAmount('100'),
      methods: ['sepa'],
      terms: 'TEST terms',
      idempotencyKey: `create:${crypto.randomUUID()}`,
    });
  const take = (offerId: string) =>
    p2p.takeOffer({
      tradeId: crypto.randomUUID(),
      offerId,
      takerId: TAKER,
      amount: parseAmount('20'),
      method: 'sepa',
      tier: 'basic',
    });
  const board = async () => (await p2p.listOfferBoard({ limit: 50, viewerId: TAKER })).offers.map((offer: { id: string }) => offer.id);

  const iso = (d: Date) => d.toISOString();
  const awayFromMidnight = (d: Date) => {
    const hour = d.getUTCHours();
    return hour >= 6 && hour < 18 ? { zone: 'UTC', offsetHours: 0 } : { zone: 'Etc/GMT-12', offsetHours: 12 };
  };
  const local = (d: Date, offsetHours: number) => new Date(d.getTime() + offsetHours * 3_600_000);
  const day = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;
  const midnightAfter = (d: Date, offsetHours: number) => {
    const l = local(d, offsetHours);
    return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + 1) - offsetHours * 3_600_000);
  };


  it('on a schedule, the ads are on the board inside a window and off outside it, with when that changes next', async () => {
    const offer = await sellOffer();
    const now = new Date();
    const { zone: tz, offsetHours } = awayFromMidnight(now);
    const today = day(local(now, offsetHours));
    const tomorrow = (today % 7) + 1;
    const open = await p2p.setPresence(MAKER, {
      mode: 'scheduled',
      timezone: tz,
      windows: [{ day: today, start: '00:00', end: '24:00' }],
    });
    expect(open).toMatchObject({ mode: 'scheduled', timezone: tz, onBoard: true });
    expect(iso(open.nextChangeAt!)).toBe(iso(midnightAfter(now, offsetHours)));
    expect(await board()).toContain(offer.id);
    const closed = await p2p.setPresence(MAKER, {
      mode: 'scheduled',
      timezone: tz,
      windows: [{ day: tomorrow, start: '00:00', end: '24:00' }],
    });
    expect(closed.onBoard).toBe(false);
    expect(iso(closed.nextChangeAt!)).toBe(iso(midnightAfter(now, offsetHours)));
    expect(await board()).not.toContain(offer.id);
    const both = await p2p.setPresence(MAKER, {
      mode: 'scheduled',
      timezone: tz,
      windows: [
        { day: today, start: '00:00', end: '24:00' },
        { day: tomorrow, start: '00:00', end: '24:00' },
      ],
    });
    expect(both.onBoard).toBe(true);
    expect(iso(both.nextChangeAt!)).toBe(iso(midnightAfter(midnightAfter(now, offsetHours), offsetHours)));
    const far = (offset: number) => (now.getUTCHours() + offset + 24) % 24 >= 2 && (now.getUTCHours() + offset + 24) % 24 < 22;
    const { zone, offset } = far(14) ? { zone: 'Pacific/Kiritimati', offset: 14 } : { zone: 'Etc/GMT+6', offset: -6 };
    const zoneToday = day(local(now, offset));
    expect(
      (await p2p.setPresence(MAKER, { mode: 'scheduled', timezone: zone, windows: [{ day: zoneToday, start: '00:00', end: '24:00' }] }))
        .onBoard,
    ).toBe(true);
  });




});
