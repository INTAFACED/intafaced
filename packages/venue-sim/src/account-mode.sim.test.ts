import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { type PreparedVenueAction, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';

/**
 * J-derivatives-29 at the venue: the account's mode is the venue's setting on the person's own account. Standard mode
 * keeps spot and perps apart, so a spot buy pays from spot and USDC moves between them by one signed transfer; unified
 * holds one balance for each asset and caps the day's actions. Every figure is TEST.
 */

const a = parseAmount;
const BTC_USDC = { ...TEST_VENUE_MARKETS.find((m) => m.symbol === 'BTC-USDC')! };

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
  let now = Date.UTC(2026, 10, 20, 6, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [BTC_USDC] });
  const maker = testWallet('jd29-maker');
  const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.address, subAccount: null };
  sim.deposit(makerAccount, 'BTC', a('10'), 'chain:jd29:maker');
  const person = testWallet('jd29-person');
  const account: UserVenueAccount = { venueId: sim.venue.id, owner: person.address, subAccount: null };
  sim.testAccountMode(account, { mode: 'standard' });
  sim.deposit(account, 'USDC', a('500'), 'chain:jd29:person');
  const run = async (who: ReturnType<typeof testWallet>, acct: UserVenueAccount, intent: VenueIntent) => {
    const prepared = await sim.prepare(acct, who.signer, intent);
    const signature = await who.sign(prepared);
    const outcome = await sim.submit(prepared, signature);
    now += 1000;
    return { outcome, prepared, signature };
  };
  const order = (side: 'buy' | 'sell', amount: string, price: string, key: string, tif: 'GTC' | 'IOC'): VenueIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side,
    type: 'limit',
    amount: a(amount),
    price: a(price),
    timeInForce: tif,
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  });
  const move = (direction: 'perps_to_spot' | 'spot_to_perps', amount: string, key: string): VenueIntent => ({
    kind: 'spot_perps_transfer',
    direction,
    asset: 'USDC',
    amount: a(amount),
    moveKey: key,
  });
  const mode = async () => (await sim.accountMode(account)).value;
  const fig = (rows: readonly { asset: string; total: bigint }[] | null, asset: string) =>
    formatAmount(rows?.find((r) => r.asset === asset)?.total ?? 0n);
  const advance = (ms: number) => {
    now += ms;
  };
  return { sim, run, order, move, mode, fig, advance, maker, makerAccount, person, account };
}

describe('TEST venue account mode (J-derivatives-29)', () => {
  it("offers portfolio margin by the venue's own rule and figures, switched by one signed action; refused, naming what holds the account back (J-derivatives-25 #13 #14)", async () => {
    const w = await world();
    const pm = () => w.mode().then((m) => m.portfolioMargin!);
    const toPm = (key: string): VenueIntent => ({ kind: 'set_account_mode', mode: 'portfolio_margin', changeKey: key });
    // 500 USDC is not more than the rule's 10000 USDC: not eligible, and a signed switch is refused before it lands.
    expect(await pm()).toMatchObject({
      minAccountValue: a('10000'),
      asset: 'USDC',
      accountValue: a('500'),
      blocking: ['account value 500 USDC is not more than 10000 USDC'],
      eligible: false,
    });
    expect((await pm()).rule).toMatch(/more than 10000 USDC, and no open positions, open orders or active TWAP orders/);
    await expect(w.sim.prepare(w.account, w.person.signer, toPm('account-mode:jd25:low'))).rejects.toThrow(
      /not eligible for portfolio margin: account value 500 USDC is not more than 10000 USDC/,
    );
    // An open order holds it back too, named as the venue counts it.
    w.sim.deposit(w.account, 'USDC', a('10000'), 'chain:jd25:more');
    await w.run(w.person, w.account, w.move('perps_to_spot', '10', 'class-move:jd25:spot'));
    const rest = await w.run(w.person, w.account, w.order('buy', '0.001', '1000', 'order:jd25:rest', 'GTC'));
    expect(rest.outcome).toMatchObject({ accepted: true });
    expect(await pm()).toMatchObject({ accountValue: a('10500'), blocking: ['1 open order'], eligible: false });
  });
});

describe('the daily action count (J-derivatives-29 #9 #10, #9964)', () => {
  it('a new day on the venue clock clears yesterday’s count and its cap', async () => {
    let now = Date.UTC(2026, 10, 20, 12);
    const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: TEST_VENUE_MARKETS });
    const owner = '0x0000000000000000000000000000000000000001';
    const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    sim.testAccountMode(account, { actionsToday: 50_000 });
    expect((await sim.accountMode(account)).value.actions?.usedToday).toBe(50_000);

    // Later the same day the count stands.
    now = Date.UTC(2026, 10, 20, 23, 59, 59);
    expect((await sim.accountMode(account)).value.actions?.usedToday).toBe(50_000);

    now = Date.UTC(2026, 10, 21, 0, 0, 0);
    expect((await sim.accountMode(account)).value.actions?.usedToday).toBe(0);
  });

  it('an account capped yesterday places an order today, and that order is today’s first action', async () => {
    const w = await world();
    w.sim.testAccountMode(w.account, { mode: 'unified', actionsToday: 50_000 });
    const capped = await w.run(w.person, w.account, w.order('buy', '0.001', '19000', 'order:9964:capped', 'GTC'));
    expect(capped.outcome).toMatchObject({ accepted: false, refusal: { code: 'venue_rejected' } });

    w.advance(24 * 60 * 60 * 1000);
    const next = await w.run(w.person, w.account, w.order('buy', '0.001', '19000', 'order:9964:next-day', 'GTC'));
    expect(next.outcome).toMatchObject({ accepted: true });
    expect((await w.mode()).actions?.usedToday).toBe(1);
    expect((await w.sim.openOrders(w.account)).value).toHaveLength(1);
  });
});
