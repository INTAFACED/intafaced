import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createTestDatabase } from '@intafaced/db';
import { InstrumentService } from './instrument-service.js';

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const OFFER = '00000000-0000-4000-8000-0000000000f0';
const TRADE = '00000000-0000-4000-8000-0000000000a6';
const INSTRUMENT = '00000000-0000-4000-8000-0000000000b1';
const drizzle = new URL('../drizzle/', import.meta.url);
const files = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const read = (name: string) => readFileSync(new URL(name, drizzle), 'utf8');
const migrations = files.map(read);

it('an older order that never recorded its original terms shows nobody the payment details', async () => {
  const legacy = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
  const { sql } = legacy;
  try {
    await sql`ALTER TABLE p2p.p2p_trades DISABLE TRIGGER USER`;
    await sql`INSERT INTO p2p.offers (id, maker_id, side, asset, fiat_currency, price_type, price, min_amt, max_amt, total_amt, remaining_amt, methods)
      VALUES (${OFFER}, ${SELLER}, 'sell', 'USDT', 'USD', 'fixed', '1', '10', '500', '500', '400', '["sepa"]')`;
    await sql`INSERT INTO p2p.p2p_trades (id, offer_id, taker_id, maker_id, seller_id, buyer_id, asset, fiat_currency, amount, price, fiat_amount, method, fee_bps, status, deadline_at, escrowed_at)
      VALUES (${TRADE}, ${OFFER}, ${BUYER}, ${SELLER}, ${SELLER}, ${BUYER}, 'USDT', 'USD', '100', '1', '100', 'sepa', 100, 'escrowed', now() + interval '1 hour', '2026-06-01T00:00:00.000Z')`;
    await sql`INSERT INTO p2p.payment_instruments (id, owner_id, method_id, country, fiat_currency, label, details, fingerprint, status)
      VALUES (${INSTRUMENT}, ${SELLER}, 'sepa', 'DE', 'USD', 'Fixture', '{"account_reference":"original"}', ${'a'.repeat(64)}, 'active')`;
    await sql`INSERT INTO p2p.trade_payment_instruments (trade_id, instrument_id, owner_id, method_id, country, fiat_currency, label, details, fingerprint)
      VALUES (${TRADE}, ${INSTRUMENT}, ${SELLER}, 'sepa', 'DE', 'USD', 'Fixture', '{"account_reference":"original"}', ${'a'.repeat(64)})`;
    await sql`ALTER TABLE p2p.p2p_trades ENABLE TRIGGER USER`;
    await expect(sql`UPDATE p2p.p2p_trades SET original_terms_claimed_at = now() WHERE id = ${TRADE}`).rejects.toThrow();
    await expect(new InstrumentService(sql).revealForTrade({ tradeId: TRADE, viewerId: BUYER })).rejects.toMatchObject({
      code: 'p2p.escrow_terms_unproven',
    });
    expect((await sql`SELECT details FROM p2p.trade_payment_instruments`)[0]?.details).toEqual({ account_reference: 'original' });
    expect(await sql`SELECT id FROM p2p.instrument_access_log WHERE outcome = 'revealed'`).toHaveLength(0);
  } finally {
    await legacy.drop();
  }
}, 60_000);
