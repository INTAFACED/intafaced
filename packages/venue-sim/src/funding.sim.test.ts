import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { type PreparedVenueAction, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';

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

  it('closes a period: one payment per position, longs paying shorts on a positive rate, on the margin, kept in its history', async () => {
    const w = await world();
    const before = { person: await w.margin(w.main), maker: await w.margin(w.makerAccount) };
    const closed = w.sim.settleFunding('XFND-PERP');
    expect(closed).toMatchObject({ payments: 2 });
    expect(closed.periodAt.toISOString()).toBe('2026-11-18T07:00:00.000Z');
    const [paid] = (await w.sim.fundingPayments(w.main, w.since)).value;
    expect(paid).toMatchObject({ symbol: 'XFND-PERP', side: 'long', asset: 'USDC' });
    expect(formatAmount(paid!.amount)).toBe('-0.0125');
    expect(formatAmount(paid!.size)).toBe('10');
    expect(paid!.markPrice === null ? null : formatAmount(paid!.markPrice)).toBe('100');
    const [received] = (await w.sim.fundingPayments(w.makerAccount, w.since)).value;
    expect(formatAmount(received!.amount)).toBe('0.0125');
    expect(await w.margin(w.main)).toBe(add(before.person, paid!.amount));
    expect(await w.margin(w.makerAccount)).toBe(add(before.maker, received!.amount));
    const m = await w.market();
    expect(m.funding.known && m.funding.value.nextFundingAt.toISOString()).toBe('2026-11-18T08:00:00.000Z');
    const history = (await w.sim.fundingHistory('XFND-PERP', w.since)).value;
    expect(
      history.map((r) => [r.fundingAt.toISOString(), formatAmount(r.rate), r.premium === null ? null : formatAmount(r.premium!)]),
    ).toEqual([['2026-11-18T07:00:00.000Z', '0.0000125', '0']]);
  });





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
    const closed = Array.from({ length: 6 }, () => w.sim.settleFunding('XFND-PERP').payments);
    expect(closed).toEqual([2, 2, 2, 2, 2, 0]);
    const paid = (await w.sim.fundingPayments(w.main, w.since)).value.map((f) => formatAmount(f.amount));
    const received = (await w.sim.fundingPayments(w.makerAccount, w.since)).value.map((f) => formatAmount(f.amount));
    expect(paid).toEqual(['-44', '-44', '-44', '-44', '-24']);
    expect(received).toEqual(['44', '44', '44', '44', '24']);
    const all = [...paid, ...received].map((x) => a(x)).reduce((sum, x) => add(sum, x), a('0'));
    expect(all).toBe(a('0'));
  });

});
