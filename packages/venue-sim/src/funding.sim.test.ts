import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { type PreparedVenueAction, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';

/**
 * J-derivatives-08 at the venue: the TEST venue builds XFND-PERP's funding rate from its mark and index, publishes its
 * inputs, and closes a period on its TEST control, booking one payment per open position on its margin: longs pay on a
 * positive rate and receive on a negative one. A period with no published rate books nothing. Every figure is TEST.
 */

const a = parseAmount;
const XFND = TEST_VENUE_MARKETS.find((m) => m.symbol === 'XFND-PERP')!;
const BTC = TEST_VENUE_MARKETS.find((m) => m.symbol === 'BTC-PERP')!;

function testWallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role: 'owner', address } as const,
    async sign(prepared: PreparedVenueAction) {
      const typed = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

async function world() {
  let now = Date.UTC(2026, 10, 18, 6, 10, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [XFND, BTC] });
  const person = testWallet('jd08-person');
  const maker = testWallet('jd08-maker');
  const main: UserVenueAccount = { venueId: sim.venue.id, owner: person.address, subAccount: null };
  const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.address, subAccount: null };
  sim.deposit(main, 'USDC', a('1000'), 'chain:jd08:person');
  sim.deposit(makerAccount, 'USDC', a('100000'), 'chain:jd08:maker');
  const run = async (who: ReturnType<typeof testWallet>, account: UserVenueAccount, intent: VenueIntent) => {
    const prepared = await sim.prepare(account, who.signer, intent);
    const outcome = await sim.submit(prepared, await who.sign(prepared));
    now += 1000;
    return outcome;
  };
  const order = (side: 'buy' | 'sell', amount: string, price: string, key: string): VenueIntent => ({
    kind: 'place_order',
    symbol: 'XFND-PERP',
    side,
    type: 'limit',
    amount: a(amount),
    price: a(price),
    timeInForce: key.startsWith('maker') ? 'GTC' : 'IOC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  });
  const leverage: VenueIntent = { kind: 'update_leverage', symbol: 'XFND-PERP', leverageBps: 50_000, marginMode: 'isolated' };
  await run(maker, makerAccount, leverage);
  await run(person, main, leverage);
  await run(maker, makerAccount, order('sell', '10', '100', 'maker:jd08:ask'));
  await run(person, main, order('buy', '10', '100', 'order:jd08:open'));
  const market = async () => (await sim.markets(null)).value.find((m) => m.symbol === 'XFND-PERP')!;
  const margin = async (who: UserVenueAccount) => (await sim.positions(who)).value.find((p) => p.symbol === 'XFND-PERP')!.margin;
  const since = new Date(now - 3_600_000);
  return { sim, main, makerAccount, market, margin, since, tick: () => (now += 1000) };
}

describe('TEST venue funding (J-derivatives-08)', () => {
  it('pays funding only from what the position holds: repeated settlements never leave its margin below zero (#9962)', async () => {
    const w = await world();
    w.sim.setMark('XFND-PERP', a('110'));
    for (let i = 0; i < 5; i += 1) w.sim.settleFunding('XFND-PERP');
    const usdc = (await w.sim.balances(w.main)).value.find((b) => b.asset === 'USDC')!;
    expect(usdc.locked).toBe(a('0'));
    expect(await w.margin(w.main)).toBe(a('0'));
    const paid = (await w.sim.fundingPayments(w.main, w.since)).value.reduce((sum, f) => add(sum, f.amount), a('0'));
    expect(paid).toBe(a('-200'));
  });

  it('a period whose payer is capped at its margin shares only what was paid, and books no row for nothing paid (#11726)', async () => {
    const w = await world();
    w.sim.setMark('XFND-PERP', a('110'));
    // 10 × 110 × 0.04 = 44 a period against the long's 200 of margin: four full periods, a fifth capped at 24, then none.
    const closed = Array.from({ length: 6 }, () => w.sim.settleFunding('XFND-PERP').payments);
    expect(closed).toEqual([2, 2, 2, 2, 2, 0]);
    const paid = (await w.sim.fundingPayments(w.main, w.since)).value.map((f) => formatAmount(f.amount));
    const received = (await w.sim.fundingPayments(w.makerAccount, w.since)).value.map((f) => formatAmount(f.amount));
    expect(paid).toEqual(['-44', '-44', '-44', '-44', '-24']);
    expect(received).toEqual(['44', '44', '44', '44', '24']);
    // The venue's booked funding on the market nets to zero in every period, the capped one included.
    const all = [...paid, ...received].map((x) => a(x)).reduce((sum, x) => add(sum, x), a('0'));
    expect(all).toBe(a('0'));
  });
});
