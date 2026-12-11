import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';

const a = parseAmount;

function key(name: string) {
  return privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
}

async function signWith(k: ReturnType<typeof key>, prepared: PreparedVenueAction): Promise<VenueSignature> {
  const typed = prepared.typedData as TestVenueTypedData;
  const signature = await k.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  return { digest: prepared.digest, signature, signedBy: k.address.toLowerCase() };
}

const RULED: SimMarketConfig = {
  symbol: 'RUL-USDC',
  kind: 'spot',
  baseAsset: 'RUL',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('0.1'),
  lotSize: a('0.01'),
  makerFeeBps: { known: true, value: a('1') },
  takerFeeBps: { known: true, value: a('3.5') },
  minOrderNotional: a('10'),
  priceBandBps: a('1000'),
  maxOpenOrders: 2,
};
const BARE: SimMarketConfig = {
  ...RULED,
  symbol: 'BAR-USDC',
  baseAsset: 'BAR',
  minOrderNotional: undefined,
  priceBandBps: undefined,
  maxOpenOrders: undefined,
};

const order = (symbol: string, side: 'buy' | 'sell', amount: string, price: string, clientOrderKey: string): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol,
  side,
  type: 'limit',
  amount: a(amount),
  price: a(price),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey,
  builderFee: null,
});

async function world() {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 12)), markets: [RULED, BARE] });
  const trader = key('rules-trader');
  const maker = key('rules-maker');
  const acct = (k: ReturnType<typeof key>): UserVenueAccount => ({
    venueId: sim.venue.id,
    owner: k.address.toLowerCase(),
    subAccount: null,
  });
  sim.deposit(acct(trader), 'USDC', a('10000'), 'deposit:test-chain:0xrules-trader:0');
  sim.deposit(acct(maker), 'USDC', a('10000'), 'deposit:test-chain:0xrules-maker:0');
  sim.deposit(acct(maker), 'RUL', a('100'), 'deposit:test-chain:0xrules-maker:1');
  const place = async (k: ReturnType<typeof key>, intent: PlaceUserOrderIntent) => {
    const signer = { role: 'owner' as const, address: k.address.toLowerCase() };
    const prepared = await sim.prepare(acct(k), signer, intent);
    return sim.submit(prepared, await signWith(k, prepared));
  };
  expect(await place(maker, order('RUL-USDC', 'buy', '1', '99', 'order:maker:rul:bid'))).toMatchObject({ definite: true, accepted: true });
  expect(await place(maker, order('RUL-USDC', 'sell', '1', '101', 'order:maker:rul:ask'))).toMatchObject({
    definite: true,
    accepted: true,
  });
  return { sim, trader, account: acct(trader), place };
}

async function refusal(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (err) {
    if (err instanceof VenueRefusalError) return err.refusal;
    throw err;
  }
  throw new Error('expected a venue refusal');
}

describe('TEST venue simulator: a spot market publishes and enforces its own rules (J-cex-spot-04)', () => {



  it("values a market order at the book's middle, not its worst-price bound: a market sell bounded at one tick still clears the smallest order (J-cex-spot-17 #8, #8205)", async () => {
    const { sim, account } = await world();
    sim.deposit(account, 'RUL', a('1'), 'deposit:test-chain:0xrules-trader:1');
    const market = (side: 'buy' | 'sell', amount: string, price: string, k: string): PlaceUserOrderIntent => ({
      ...order('RUL-USDC', side, amount, price, k),
      type: 'market',
      timeInForce: 'IOC',
    });
    expect((await sim.preview(account, market('sell', '0.2', '0.1', 'order:t:rul:mkt-sell'))).value).toBeTruthy();
    const small = await refusal(() => sim.preview(account, market('buy', '0.05', '1000', 'order:t:rul:mkt-small')));
    expect(small.code).toBe('order_below_venue_min');
  });
});
