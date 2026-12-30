/** What the exchanges themselves write, read by the wallet's service. Whatever either of them changes in it shows here. */
import { describe, expect, it } from 'vitest';
import { getAddress, hashTypedData, zeroAddress, type TypedDataDefinition } from 'viem';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  withdrawalAssetOf,
  type PlaceUserOrderIntent,
  type SubAccountTransferIntent,
  type VenueIntent,
  type VenueSignerRole,
  type WithdrawIntent,
} from '@intafaced/venue-contracts';
import { USER_SIGNED_TYPES, userSignedTypedData, type UserSignedPrimaryType } from '@intafaced/venue-hyperliquid';
import { practiceTypedData } from '@intafaced/venue-practice';
import { isExitTyped } from './exits.js';

const WALLET = getAddress(`0x${'aa'.repeat(19)}a1`);
const OTHER = getAddress(`0x${'bb'.repeat(19)}b2`);
const BESIDE = getAddress(`0x${'cc'.repeat(19)}c3`);
const a = parseAmount;

/** As the page gets it and hands it on: as JSON. */
const asJson = (typed: unknown): TypedDataDefinition =>
  JSON.parse(JSON.stringify(typed, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value)));
const getsOut = (typed: unknown): boolean => {
  const read = asJson(typed);
  return isExitTyped(read, { digest: hashTypedData(read), wallet: WALLET, keeperOn: () => null });
};
const practice = (
  intent: VenueIntent,
  {
    owner = WALLET,
    signer = owner,
    role = 'owner',
    beside = null,
    until,
  }: { owner?: string; signer?: string; role?: VenueSignerRole; beside?: string | null; until?: number } = {},
) =>
  practiceTypedData('intafaced-practice', 84_532, {
    account: { venueId: 'intafaced-practice', owner, subAccount: beside },
    signer: { role, address: signer },
    intent,
    nonce: '1798640000000',
    ...(until === undefined ? {} : { signedExpiryMs: until }),
  });
const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  amount: a('0.01'),
  price: a('90000'),
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: 'strategy-close:1:1',
  builderFee: null,
  ...over,
});
const COIN = { USDC: 'USDC' };
const home: SubAccountTransferIntent = {
  kind: 'sub_account_transfer',
  subAccount: BESIDE,
  direction: 'out_of_sub_account',
  asset: subAccountTransferAssetOf({ subAccountTransferAssets: COIN }, 'USDC'),
  amount: a('250.5'),
  moveKey: 'home:1',
};
const withdraw: WithdrawIntent = {
  kind: 'withdraw',
  asset: withdrawalAssetOf({ withdrawalAssets: COIN }, 'USDC'),
  amount: a('250.5'),
  destination: WALLET,
  withdrawalKey: 'out:1',
};

describe('what gets a person out of an exchange is read in what they sign', () => {
  const OUT: Record<string, unknown> = {
    'money home from an account beside': practice(home),
    'the same, with an end': practice(home, { until: 1_798_640_060_000 }),
    'a key’s say taken away': practice({ kind: 'revoke_agent', agentAddress: OTHER }),
    'money to this very wallet': practice(withdraw),
    'and written in small letters': practice({ ...withdraw, destination: WALLET.toLowerCase() }),
    'an order called off': practice({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'k' }),
    'several called off': practice({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: '0x1' }] }),
    'an order that only closes': practice(order()),
    'one on the account beside': practice(order(), { beside: BESIDE }),
    'a stop that only closes': practice(order({ trigger: { price: a('91000'), source: 'mark', role: 'stop_loss' } })),
  };
  for (const [what, typed] of Object.entries(OUT)) it(what, () => expect(getsOut(typed)).toBe(true));

  const NOT: Record<string, unknown> = {
    'money into an account beside': practice({ ...home, direction: 'into_sub_account' }),
    'money to somebody': practice({ ...withdraw, destination: OTHER }),
    'money on a way with a fee of its own': practice({
      ...withdraw,
      route: { chainId: 84_532, networkFee: a('9'), openingFee: a('0') },
    }),
    'an order': practice(order({ reduceOnly: false })),
    'several orders at once, also when each only closes': practice({
      kind: 'place_orders',
      orders: [order(), order({ clientOrderKey: 'k2' })],
      actionKey: 'k',
    }),
    'a key’s say': practice({ kind: 'approve_agent', agentAddress: OTHER, agentName: 'runs', validUntil: null }),
    'a fee for somebody': practice({ kind: 'approve_builder_fee', builder: OTHER, maxFeeBps: 5 } as never),
    'more leverage': practice({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'cross' }),
    'somebody else’s money home': practice(home, { owner: OTHER }),
    'somebody else’s money home, signed by this wallet': practice(home, { owner: OTHER, signer: WALLET }),
    'money home by a key that isn’t the owner’s': practice(home, { signer: OTHER }),
    'money home as a key': practice(home, { role: 'agent' }),
  };
  for (const [what, typed] of Object.entries(NOT)) it(`and nothing else does: ${what}`, () => expect(getsOut(typed)).toBe(false));

  const good = practice(home);
  const said = (message: object, over: object = {}) => ({ ...good, message: { ...good.message, ...message }, ...over });
  const payload = JSON.parse(good.message.payload) as Record<string, unknown>;
  const CHANGED: Record<string, unknown> = {
    'under another name than the exchange’s': { ...good, domain: { ...good.domain, name: 'INTAFACED Practise' } },
    'in another version': { ...good, domain: { ...good.domain, version: '2' } },
    'for a contract': { ...good, domain: { ...good.domain, verifyingContract: OTHER } },
    'called what it isn’t': said({ kind: 'withdraw' }),
    'that says one thing outside and another inside': said({ payload: JSON.stringify({ ...payload, kind: 'usd_send' }) }),
    'with the same word twice in it': said({ payload: good.message.payload.replace('{', '{"direction":"into_sub_account",') }),
    'with a word more in it': said({ payload: JSON.stringify({ ...payload, zero: '1' }) }),
    'written in another order': said({ payload: JSON.stringify(Object.fromEntries(Object.entries(payload).reverse())) }),
    'that nobody can read': said({ payload: '{' }),
    'with a field more': {
      ...said({ pay: '5' }),
      types: { Action: [...good.types.Action, { name: 'pay', type: 'string' }] },
    },
  };
  for (const [what, typed] of Object.entries(CHANGED)) it(`nor one of these ${what}`, () => expect(getsOut(typed)).toBe(false));

  const hyperliquid = (type: UserSignedPrimaryType, message: Record<string, unknown>) =>
    userSignedTypedData(type, USER_SIGNED_TYPES[type], { hyperliquidChain: 'Testnet', signatureChainId: '0x66eee', ...message } as never);
  it('on Hyperliquid’s test network: money to this wallet and a named key’s end, and nothing else', () => {
    const [pay, key] = ['HyperliquidTransaction:Withdraw', 'HyperliquidTransaction:ApproveAgent'] as const;
    const out = { destination: WALLET.toLowerCase(), amount: '100', time: 1_798_640_000_000 };
    const ends = { agentAddress: zeroAddress, agentName: 'runs', nonce: 1_798_640_000_000 };
    expect(getsOut(hyperliquid(pay, out))).toBe(true);
    expect(getsOut(hyperliquid(key, ends))).toBe(true);
    expect(getsOut(hyperliquid(pay, { ...out, destination: OTHER }))).toBe(false);
    const typed = hyperliquid(pay, out);
    expect(getsOut({ ...typed, message: { ...typed.message, hyperliquidChain: 'Mainnet' } })).toBe(false);
    expect(getsOut({ ...typed, domain: { ...typed.domain, chainId: 42_161 } })).toBe(false);
    expect(getsOut(hyperliquid(key, { ...ends, agentAddress: OTHER }))).toBe(false);
    expect(getsOut(hyperliquid(key, { ...ends, agentName: '' }))).toBe(false);
    expect(getsOut(hyperliquid('HyperliquidTransaction:UsdSend', out))).toBe(false);
  });
});
