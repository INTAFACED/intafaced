import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueBalance,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import { defineUserVenueConformance, type ConformanceWallet } from './conformance.js';
import { type TestVenueTypedData } from './signing.js';

const a = parseAmount;

/** A TEST wallet with a fixed key derived from its name, so every run signs the same bytes. */
function testWallet(name: string, role: 'owner' | 'agent' = 'owner'): ConformanceWallet & { address: string } {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role, address },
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

const SPOT: SimMarketConfig = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1') },
  takerFeeBps: { known: true, value: a('3.5') },
};

const PERP: SimMarketConfig = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 200_000,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1.5') },
  takerFeeBps: { known: true, value: a('4.5') },
  maintenanceMarginRate: a('0.005'),
  markPrice: a('60000'),
};

function world() {
  let now = Date.UTC(2026, 10, 8, 12, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [SPOT, PERP] });
  const wallet = testWallet('trader');
  const agent = testWallet('trader-agent', 'agent');
  const otherWallet = testWallet('maker');
  const trader: UserVenueAccount = { venueId: sim.venue.id, owner: wallet.address, subAccount: null };
  const other: UserVenueAccount = { venueId: sim.venue.id, owner: otherWallet.address, subAccount: null };
  const run = async (who: ConformanceWallet, account: UserVenueAccount, intent: VenueIntent) => {
    const prepared = await sim.prepare(account, who.signer, intent);
    const outcome = await sim.submit(prepared, await who.sign(prepared));
    now += 1000;
    return { prepared, outcome };
  };
  return { sim, wallet, agent, otherWallet, trader, other, run, tick: () => (now += 1000) };
}

function order(
  symbol: string,
  side: 'buy' | 'sell',
  price: string,
  amount: string,
  key: string,
  extra: Partial<PlaceUserOrderIntent> = {},
): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount: a(amount),
    price: a(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
    ...extra,
  };
}

function balanceOf(list: readonly UserVenueBalance[], asset: string): UserVenueBalance {
  return list.find((b) => b.asset === asset) ?? { asset, free: ZERO, locked: ZERO, total: ZERO };
}

defineUserVenueConformance(
  {
    canLoseAnswers: true,
    dedupesClientIds: true,
    canSettleWithdrawals: true,
    perp: { symbol: 'BTC-PERP', quote: 'USDC', price: a('60000'), closePrice: a('61000'), size: a('0.1'), leverageBps: 100_000 },
    async setup() {
      const w = world();
      return {
        venue: w.sim,
        trader: { account: w.trader, wallet: w.wallet, agent: w.agent },
        other: { account: w.other, wallet: w.otherWallet },
        third: (() => {
          const wallet = testWallet('third');
          return { account: { venueId: w.sim.venue.id, owner: wallet.address, subAccount: null }, wallet };
        })(),
        spot: { symbol: 'BTC-USDC', base: 'BTC', quote: 'USDC', price: a('60000'), size: a('0.01') },
        async fund(account, asset, amount, ref) {
          w.sim.deposit(account, asset, amount, ref);
        },
        loseNextAnswer: () => {
          w.sim.switches.loseAnswers = 1;
        },
        settleWithdrawals: () => {
          w.sim.settleWithdrawals();
        },
        setVenueDown: (down) => {
          w.sim.switches.venueDown = down;
        },
      };
    },
  },
  { describe, it, expect: expect as never },
);

describe('TEST venue simulator: J-derivatives-01 at the venue', () => {
  const perpOrder = (side: 'buy' | 'sell', price: string, size: string, key: string, extra: Partial<PlaceUserOrderIntent> = {}) =>
    order('BTC-PERP', side, price, size, key, extra);
  const tenX = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' } as const;

  it('J-portfolio-01 #4: the venue splits its lock into orders, margin and stake, adding to locked exactly', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:split');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:split');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perpOrder('sell', '60000', '0.1', 'order:maker:split'));
    await w.run(w.wallet, w.trader, perpOrder('buy', '60000', '0.1', 'order:t:split:open'));
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.001', 'order:t:split:rest'));
    expect(w.sim.testStake(w.trader, 'USDC', a('100'), 'stake:t:split')).toBe(true);
    // The same TEST stake again is taken once; a stake past free is refused and changes nothing.
    expect(w.sim.testStake(w.trader, 'USDC', a('100'), 'stake:t:split')).toBe(false);
    expect(() => w.sim.testStake(w.trader, 'USDC', a('100000'), 'stake:t:split:big')).toThrow(/more than free/);
    const usdc = balanceOf((await w.sim.balances(w.trader)).value, 'USDC');
    const rest = (await w.sim.openOrders(w.trader)).value.find((o) => o.symbol === 'BTC-USDC')!;
    expect(usdc.lockedBy).toEqual({ inOrders: rest.locked, margin: a('600'), staked: a('100') });
    expect(usdc.locked).toBe(add(add(rest.locked, a('600')), a('100')));
    expect(usdc.total).toBe(add(usdc.free, usdc.locked));
    await w.run(w.wallet, w.trader, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:split:rest' });
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').lockedBy).toEqual({
      inOrders: ZERO,
      margin: a('600'),
      staked: a('100'),
    });
  });
});

describe("TEST venue simulator: a spot market's day (spotDays, #12980)", () => {
  // Clock at 2026-11-08T12:00:00Z: the day is from 2026-11-07T12:00:00Z.
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 8, h, m, 0));
  const print = (price: string, amount: string, tradedAt: Date) => ({
    price: a(price),
    amount: a(amount),
    takerSide: 'buy' as const,
    tradedAt,
  });

  it("each spot market's high, low and volumes from its prints of the last 24 hours; a print before the day is not counted", async () => {
    const w = world();
    w.sim.testSeedPrints('BTC-USDC', [
      print('70000', '5', new Date(Date.UTC(2026, 10, 7, 11, 59, 0))),
      print('50000', '0.01', at(9)),
      print('51000', '0.02', at(11, 30)),
    ]);
    const read = await w.sim.spotDays();
    expect(read.value).toEqual([
      { symbol: 'BTC-USDC', highPrice: a('51000'), lowPrice: a('50000'), baseVolume: a('0.03'), volume: a('1520') },
    ]);
  });

  it('a market with no print in the day: zero volume, no high or low', async () => {
    const w = world();
    expect((await w.sim.spotDays()).value).toEqual([{ symbol: 'BTC-USDC', baseVolume: ZERO, volume: ZERO }]);
  });

  it('once a print from within the day has been let go, the day is not whole: no figures, never a part of one', async () => {
    const w = world();
    const many = Array.from({ length: 5_001 }, (_, i) => print('50000', '0.01', new Date(at(0).getTime() + i * 1_000)));
    w.sim.testSeedPrints('BTC-USDC', many);
    expect((await w.sim.spotDays()).value).toEqual([{ symbol: 'BTC-USDC' }]);
  });
});
