import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { OrderRequest } from '@nktkas/hyperliquid/api/exchange';
import { createL1ActionHash } from '@nktkas/hyperliquid/signing';
import { abs, formatAmount, mul, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import {
  withdrawalAssetOf,
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueMarket,
  type UserVenueAccount,
  type ScheduleCancelIntent,
  type SubAccountTransferIntent,
  type SignedScheduledCancels,
  signedScheduledCancelsOf,
  type VenueFeeRates,
  type VenueIntent,
  type VenueRefusalCode,
  type VenueSignature,
  type VenueSigner,
  type VenueSubmitOutcome,
  subAccountTransferAssetOf,
} from '@intafaced/venue-contracts';
import {
  actionHash,
  HyperliquidNetworkRefusedError,
  recoverTypedDataSigner,
  typedDataDigest,
  type HlTypedData,
  type L1TypedData,
  type UserSignedTypedData,
} from './signing.js';
import {
  FILLS_GRID_MS,
  FILLS_PAGE_CAP,
  HL_TESTNET_VENUE_ID,
  HyperliquidTestnetUserVenue,
  InMemoryNonceSource,
  keylessStandIn,
  PERP_COLLATERAL_ASSET,
  mapOrderStatus,
  withCancelReason,
  type FetchLike,
  type HyperliquidNonceSource,
} from './venue.js';
import type { MsgpackValue } from './msgpack.js';
import { answerUserVenue, HL_TESTNET_WALLET_CHAIN_ID } from './http-server.js';
import { HYPERLIQUID_NOT_OFFERED } from './refuses.js';
import type { VenueWeightMinute } from './core.js';
import { BOX_WEIGHT_BUDGET } from './budget.js';

const a = parseAmount;
const NOW = Date.UTC(2026, 10, 9, 0, 0, 0);
const BUILDER = '0x00000000000000000000000000000000000b1d01';

function testKey(label: string) {
  return privateKeyToAccount(keccak256(toHex(`intafaced TEST hl wallet ${label}`)));
}
const ownerKey = testKey('owner');
const agentKey = testKey('agent');
const strangerKey = testKey('stranger');
const OWNER = ownerKey.address.toLowerCase();
const AGENT = agentKey.address.toLowerCase();
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const ownerSigner: VenueSigner = { role: 'owner', address: OWNER };
const agentSigner: VenueSigner = { role: 'agent', address: AGENT };

async function sign(key: ReturnType<typeof testKey>, prepared: PreparedVenueAction): Promise<VenueSignature> {
  const typed = prepared.typedData as HlTypedData;
  const signature =
    typed.primaryType === 'Agent' ? await key.signTypedData(typed as L1TypedData) : await key.sign({ hash: typedDataDigest(typed) });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

type Answer = { status: number; body: string } | 'timeout' | 'drop' | 'drop-body';
interface Fake {
  fetch: FetchLike;
  exchangeBodies: Record<string, unknown>[];
  infoTypes: string[];
  exchange: Answer[];
  info: Record<string, (body: Record<string, unknown>) => unknown>;
}

const META = {
  universe: [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
    { name: 'ISO', szDecimals: 0, maxLeverage: 3, onlyIsolated: true },
  ],
};
const SPOT_META = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 },
    { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1 },
  ],
  universe: [{ name: 'PURR/USDC', tokens: [1, 0], index: 0 }],
};

function fakeVenue(): Fake {
  const fake: Fake = {
    exchangeBodies: [],
    infoTypes: [],
    exchange: [],
    info: {
      meta: () => META,
      spotMeta: () => SPOT_META,
      predictedFundings: () => [],
      userFees: () => ({}),
      extraAgents: () => [{ name: 'TEST bot', address: AGENT, validUntil: NOW + 86_400_000 }],
      maxBuilderFee: () => 10,
      orderStatus: (b) => ({
        status: 'order',
        order: {
          status: 'open',
          statusTimestamp: NOW,
          order: {
            coin: 'ETH',
            side: 'B',
            limitPx: '2000',
            sz: '0.5',
            origSz: '0.5',
            oid: 77,
            cloid: b.oid,
            tif: 'Gtc',
            orderType: 'Limit',
            reduceOnly: false,
          },
        },
      }),
      activeAssetData: () => ({ leverage: { type: 'cross', value: 10 } }),
      clearinghouseState: () => ({ marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [], time: NOW }),
      userAbstraction: () => 'default',
      frontendOpenOrders: () => [],
    },
    fetch: async (url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      if (url.endsWith('/info')) {
        fake.infoTypes.push(String(body.type));
        const handler = fake.info[String(body.type)];
        if (!handler) return { ok: false, status: 400, text: async () => 'unknown info type' };
        return { ok: true, status: 200, text: async () => JSON.stringify(handler(body)) };
      }
      fake.exchangeBodies.push(body);
      const answer = fake.exchange.shift() ?? { status: 200, body: JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
      if (answer === 'drop') throw new TypeError('fetch failed: socket hang up');
      if (answer === 'timeout') {
        return new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      }
      if (answer === 'drop-body') return { ok: true, status: 200, text: async () => Promise.reject(new TypeError('terminated')) };
      return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, text: async () => answer.body };
    },
  };
  return fake;
}

function venueWith(fake: Fake, timeoutMs = 50) {
  return new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(NOW), timeoutMs, readBackGapMs: 0 });
}

const VENUE_FUNDING_CAP = 500;

async function fundingRead(fake: Fake, since: Date) {
  const venue: UserVenue = venueWith(fake);
  expect(venue.fundingPayments).toBeTypeOf('function');
  return venue.fundingPayments ? (await venue.fundingPayments(account, since)).value : [];
}

function order(extra: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol: 'ETH-PERP',
    side: 'buy',
    type: 'limit',
    amount: a('0.5'),
    price: a('2000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: 'order:test-user:desk:1',
    builderFee: null,
    ...extra,
  };
}

async function refusedWith(promise: Promise<unknown>, code: VenueRefusalCode): Promise<VenueRefusalError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    expect((error as VenueRefusalError).refusal.code).toBe(code);
    return error as VenueRefusalError;
  }
  throw new Error(`expected a ${code} refusal`);
}

const ok = (response: unknown) => ({ status: 200, body: JSON.stringify({ status: 'ok', response }) });
const orderStatus = (s: unknown) => ok({ type: 'order', data: { statuses: [s] } });
const err = (text: string) => ({ status: 200, body: JSON.stringify({ status: 'err', response: text }) });

describe('testnet only', () => {
  it('refuses a mainnet base URL, typed', () => {
    expect(() => new HyperliquidTestnetUserVenue({ appEnv: 'test', baseUrl: 'https://api.hyperliquid.xyz' })).toThrow(
      HyperliquidNetworkRefusedError,
    );
  });

  it('is a TEST venue, refused outside APP_ENV dev or test', () => {
    for (const appEnv of ['production', 'staging', '', undefined, null]) {
      try {
        new HyperliquidTestnetUserVenue({ appEnv });
        expect.unreachable();
      } catch (error) {
        expect((error as VenueRefusalError).refusal.code).toBe('test_venue_outside_test');
      }
    }
    const v = new HyperliquidTestnetUserVenue({ appEnv: 'dev' });
    expect(v.venue.proofLevel).toBe('partner-sandbox');
    expect(v.venue.id).toBe(HL_TESTNET_VENUE_ID);
    expect(v.venue.displayName).toBe('Hyperliquid');
  });
});

describe('prepare builds exactly what the wallet signs', () => {
  it('an order: phantom agent source "b", the cloid from the business key, the builder fee on the order', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order({ builderFee: { builder: BUILDER, feeBps: a('0.5') } }));
    const typed = prepared.typedData as L1TypedData;
    expect(typed.primaryType).toBe('Agent');
    expect(typed.message.source).toBe('b');
    expect(typed.domain).toEqual({
      name: 'Exchange',
      version: '1',
      chainId: 1337,
      verifyingContract: '0x0000000000000000000000000000000000000000',
    });
    const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:test-user:desk:1');
    expect(prepared.venueClientOrderId).toBe(cloid);
    expect(prepared.nonce).toBe(String(NOW));
    expect(prepared.expiresAtMs).toBe(NOW + 2 * 24 * 60 * 60 * 1000);
    const action = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '2000', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid }],
      grouping: 'na',
      builder: { b: BUILDER, f: 5 },
    };
    expect(typed.message.connectionId).toBe(actionHash(action, null, BigInt(NOW)));
    expect(prepared.digest).toBe(typedDataDigest(typed));
    expect(prepared.builderFee).toEqual({ builder: BUILDER, feeBps: a('0.5') });

    fake.exchange.push(orderStatus({ resting: { oid: 77, cloid } }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome.definite && outcome.accepted).toBe(true);
    const posted = fake.exchangeBodies[0]!;
    expect(JSON.stringify(posted.action)).toBe(JSON.stringify(action));
    expect(posted.nonce).toBe(NOW);
    expect(posted.vaultAddress).toBeNull();
    expect(Object.keys(posted.signature as object)).toEqual(['r', 's', 'v']);
  });

  // Catches: an order that can still land for two days after its owner was told it expired, because the expiry was not in the hash the venue checks or not in the body it reads.
  it('signs the instant an order must land by into the action, and sends the same instant', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const landBy = NOW + 60_000;
    const prepared = await venue.prepare(account, ownerSigner, order(), new Date(landBy));
    const cloid = prepared.venueClientOrderId!;
    const action: MsgpackValue = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '2000', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid }],
      grouping: 'na',
    };
    expect(venue.venue.signsExpiry).toBe(true);
    expect([prepared.signedExpiryMs, prepared.expiresAtMs]).toEqual([landBy, landBy]);
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce), BigInt(landBy)));

    fake.exchange.push(orderStatus({ resting: { oid: 77, cloid } }));
    const signature = await sign(ownerKey, prepared);
    await refusedWith(venue.submit({ ...prepared, signedExpiryMs: landBy + 1 }, signature), 'signature_mismatch');
    await refusedWith(venue.submit({ ...prepared, signedExpiryMs: undefined }, signature), 'signature_mismatch');
    expect(fake.exchangeBodies).toHaveLength(0);
    expect((await venue.submit(prepared, signature)).definite).toBe(true);
    expect(fake.exchangeBodies[0]!.expiresAfter).toBe(landBy);
  });

  // Catches: a wallet-signed action recorded as expiring when the venue takes no expiry on it, so a withdrawal that still lands is read as refused.
  it('declares no signed expiry on an action the wallet signs, which the venue takes none on', async () => {
    const prepared = await venueWith(fakeVenue()).prepare(
      account,
      ownerSigner,
      { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
      new Date(NOW + 60_000),
    );
    expect(prepared.signedExpiryMs).toBeUndefined();
    expect(prepared.expiresAtMs).toBe(NOW + 2 * 24 * 60 * 60 * 1000);
    await refusedWith(venueWith(fakeVenue()).prepare(account, ownerSigner, order(), new Date(NOW)), 'venue_rejected');
  });

  it('the same intent maps to the same cloid every time; nonces strictly increase', async () => {
    const venue = venueWith(fakeVenue());
    const first = await venue.prepare(account, ownerSigner, order());
    const second = await venue.prepare(account, ownerSigner, order());
    expect(second.venueClientOrderId).toBe(first.venueClientOrderId);
    expect(BigInt(second.nonce) > BigInt(first.nonce)).toBe(true);
  });

  it('a sub-account order sets the vault flag to the sub-account', async () => {
    const sub = '0x1719884eb866cb12b2287399b15f7db5e7d775ea';
    const venue = venueWith(fakeVenue());
    const prepared = await venue.prepare({ ...account, subAccount: sub }, ownerSigner, order());
    const action: MsgpackValue = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '2000', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } }, c: prepared.venueClientOrderId! }],
      grouping: 'na',
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, sub, BigInt(prepared.nonce)));
    expect((prepared.typedData as L1TypedData).message.connectionId).not.toBe(actionHash(action, null, BigInt(prepared.nonce)));
  });

  it('a market order goes as IOC at its worst price; post-only market is refused', async () => {
    const venue = venueWith(fakeVenue());
    const prepared = await venue.prepare(account, ownerSigner, order({ type: 'market', timeInForce: 'GTC', price: a('2100') }));
    const cloid = prepared.venueClientOrderId!;
    const action = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '2100', s: '0.5', r: false, t: { limit: { tif: 'Ioc' } }, c: cloid }],
      grouping: 'na',
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    await refusedWith(venue.prepare(account, ownerSigner, order({ type: 'market', timeInForce: 'ALO' })), 'not_offered');
  });

  it("#11070: a reduce-only stop goes out as the venue's trigger order (the SDK's tpsl wire), never as a plain order", async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const stop = { price: a('1800'), source: 'mark' as const, role: 'stop_loss' as const };
    const market = { type: 'market' as const, timeInForce: 'IOC' as const, side: 'sell' as const, reduceOnly: true, price: a('1620') };
    const prepared = await venue.prepare(account, ownerSigner, order({ ...market, trigger: stop }));
    const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:test-user:desk:1');
    const action = {
      type: 'order',
      orders: [
        { a: 1, b: false, p: '1620', s: '0.5', r: true, t: { trigger: { isMarket: true, triggerPx: '1800', tpsl: 'sl' } }, c: cloid },
      ],
      grouping: 'na',
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    fake.exchange.push(orderStatus('waitingForTrigger'));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome.definite && outcome.accepted).toBe(true);
    expect(JSON.stringify(fake.exchangeBodies[0]!.action)).toBe(JSON.stringify(action));

    const tp = await venue.prepare(
      account,
      ownerSigner,
      order({ side: 'sell', reduceOnly: true, price: a('2500'), trigger: { price: a('2400'), source: 'mark', role: 'take_profit' } }),
    );
    const tpAction = {
      type: 'order',
      orders: [
        { a: 1, b: false, p: '2500', s: '0.5', r: true, t: { trigger: { isMarket: false, triggerPx: '2400', tpsl: 'tp' } }, c: cloid },
      ],
      grouping: 'na',
    };
    expect((tp.typedData as L1TypedData).message.connectionId).toBe(actionHash(tpAction, null, BigInt(tp.nonce)));
  });

  it('#11070: a trigger the venue cannot carry is refused before signing, never sent without its condition', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const stop = { price: a('1800'), source: 'mark' as const, role: 'stop_loss' as const };
    const market = { type: 'market' as const, timeInForce: 'IOC' as const, side: 'sell' as const, reduceOnly: true };
    await refusedWith(venue.prepare(account, ownerSigner, order({ ...market, trigger: { ...stop, source: 'last' } })), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, order({ ...market, reduceOnly: false, trigger: stop })), 'not_offered');
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ ...market, trigger: { ...stop, price: a('1800.12') } })),
      'venue_rejected',
    );
    await refusedWith(
      venue.prepare(
        account,
        ownerSigner,
        order({ ...market, symbol: 'PURR-USDC', amount: a('10'), price: a('0.2'), trigger: { ...stop, price: a('0.1') } }),
      ),
      'not_offered',
    );
    await refusedWith(venue.preview(account, order({ ...market, trigger: stop })), 'not_offered');
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ ...market, parentClientOrderKey: 'order:0xabc:entry:1' })),
      'not_offered',
    );
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('price and size follow the venue rules, refused before signing and never rounded', async () => {
    const venue = venueWith(fakeVenue());
    await refusedWith(venue.prepare(account, ownerSigner, order({ amount: a('0.12345') })), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, order({ price: a('2000.123') })), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, order({ price: a('1234.56') })), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, order({ amount: ZERO })), 'venue_rejected');
    await expect(venue.prepare(account, ownerSigner, order({ price: a('123456') }))).resolves.toBeDefined();
    await expect(venue.prepare(account, ownerSigner, order({ price: a('1234.5') }))).resolves.toBeDefined();
    await expect(
      venue.prepare(account, ownerSigner, order({ symbol: 'PURR-USDC', amount: a('10'), price: a('0.12345') })),
    ).resolves.toBeDefined();
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ symbol: 'PURR-USDC', amount: a('10'), price: a('0.123456') })),
      'venue_rejected',
    );
    await refusedWith(venue.prepare(account, ownerSigner, order({ symbol: 'PURR-USDC', amount: a('10.5') })), 'venue_rejected');
  });

  it('refuses an unknown market, a non-business key, and a builder fee the account has not approved', async () => {
    const venue = venueWith(fakeVenue());
    await refusedWith(venue.prepare(account, ownerSigner, order({ symbol: 'DOGE-PERP' })), 'unknown_market');
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ clientOrderKey: '3f2b8c1e-0000-4000-8000-000000000000' })),
      'invalid_client_order_key',
    );
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ builderFee: { builder: BUILDER, feeBps: a('2') } })),
      'builder_fee_not_approved',
    );
    await refusedWith(venue.prepare(account, ownerSigner, order({ builderFee: { builder: BUILDER, feeBps: a('0.05') } })), 'not_offered');
  });

  it('#10657: a perp order and a spot sell each carry their own builder fee, each refused above its own protocol cap', async () => {
    const fake = fakeVenue();
    fake.info.maxBuilderFee = () => 10_000;
    const venue = venueWith(fake);
    const perp = await venue.prepare(account, ownerSigner, order({ builderFee: { builder: BUILDER, feeBps: a('10') } }));
    expect(perp.builderFee).toEqual({ builder: BUILDER, feeBps: a('10') });
    await refusedWith(
      venue.prepare(account, ownerSigner, order({ builderFee: { builder: BUILDER, feeBps: a('10.1') } })),
      'builder_fee_above_cap',
    );
    const spotSell = order({ symbol: 'PURR-USDC', side: 'sell', amount: a('10'), price: a('0.1') });
    const spot = await venue.prepare(account, ownerSigner, { ...spotSell, builderFee: { builder: BUILDER, feeBps: a('100') } });
    expect(spot.builderFee).toEqual({ builder: BUILDER, feeBps: a('100') });
    await refusedWith(
      venue.prepare(account, ownerSigner, { ...spotSell, builderFee: { builder: BUILDER, feeBps: a('100.1') } }),
      'builder_fee_above_cap',
    );
  });

  it('an agent: refused when the venue does not list it, refused owner-only actions', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    await expect(venue.prepare(account, agentSigner, order())).resolves.toBeDefined();
    fake.info.extraAgents = () => [];
    await refusedWith(venue.prepare(account, agentSigner, order()), 'signer_not_authorised');
    fake.info.extraAgents = () => [{ name: 'TEST bot', address: AGENT, validUntil: NOW - 1 }];
    await refusedWith(venue.prepare(account, agentSigner, order()), 'signer_not_authorised');
    const withdraw: VenueIntent = {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('10'),
      destination: OWNER,
      withdrawalKey: 'withdraw:test-user:1',
    };
    await refusedWith(venue.prepare(account, agentSigner, withdraw), 'agent_not_permitted');
    await refusedWith(
      venue.prepare(account, { role: 'owner', address: strangerKey.address.toLowerCase() }, order()),
      'signer_not_authorised',
    );
  });

  it('update_leverage: whole leverage within the market maximum, isolated-only markets refuse cross', async () => {
    const venue = venueWith(fakeVenue());
    const lev = (symbol: string, leverageBps: number, marginMode: 'cross' | 'isolated' = 'cross'): VenueIntent => ({
      kind: 'update_leverage',
      symbol,
      leverageBps,
      marginMode,
    });
    const prepared = await venue.prepare(account, agentSigner, lev('ETH-PERP', 100_000, 'isolated'));
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(
      actionHash({ type: 'updateLeverage', asset: 1, isCross: false, leverage: 10 }, null, BigInt(prepared.nonce)),
    );
    await refusedWith(venue.prepare(account, ownerSigner, lev('ETH-PERP', 105_000)), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, lev('ETH-PERP', 260_000)), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, lev('ISO-PERP', 20_000, 'cross')), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, lev('PURR-USDC', 20_000)), 'not_offered');
  });

  it('withdraw3: user-signed on the testnet chain, the perp account USDC from the main account only', async () => {
    const venue = venueWith(fakeVenue());
    const withdraw = {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, PERP_COLLATERAL_ASSET),
      amount: a('12.5'),
      destination: OWNER,
      withdrawalKey: 'withdraw:test-user:2',
    } as const;
    const prepared = await venue.prepare(account, ownerSigner, withdraw);
    const typed = prepared.typedData as UserSignedTypedData;
    expect(typed.primaryType).toBe('HyperliquidTransaction:Withdraw');
    expect(typed.domain.chainId).toBe(84532);
    expect(typed.message).toEqual({ hyperliquidChain: 'Testnet', destination: OWNER, amount: '12.5', time: BigInt(NOW) });
    expect(prepared.venueClientOrderId).toBeNull();
    await refusedWith(
      venue.prepare({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, ownerSigner, withdraw),
      'not_offered',
    );
    await refusedWith(venue.prepare(account, ownerSigner, { ...withdraw, asset: withdrawalAssetOf({}, 'PURR') }), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, { ...withdraw, asset: withdrawalAssetOf({}, 'USDC') }), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, { ...withdraw, amount: a('1.0000001') }), 'venue_rejected');
  });

  // Catches: Pay yourself on a unified or portfolio-margin account refused at prepare, since balances reports only USDC
  // there and withdraw took only USDC-PERP; both are plain asset strings, so types pass it.
  it('withdraw3 (#15182): a unified or portfolio-margin account withdraws the USDC its balances report; standard still refuses it', async () => {
    const fake = fakeVenue();
    fake.info.spotClearinghouseState = () => ({ balances: [{ coin: 'USDC', token: 0, total: '50.1', hold: '10', entryNtl: '0' }] });
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '0', totalMarginUsed: '0' },
      crossMaintenanceMarginUsed: '0',
      withdrawable: '0',
      assetPositions: [],
    });
    const withdraw = {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('12.5'),
      destination: OWNER,
      withdrawalKey: 'withdraw:test-user:15182',
    } as const;
    for (const reported of ['unifiedAccount', 'portfolioMargin']) {
      fake.info.userAbstraction = () => reported;
      const venue = venueWith(fake);
      const listed = (await venue.balances(account)).value.map((row) => row.asset);
      expect(listed).toContain(withdraw.asset);
      expect(listed).not.toContain(PERP_COLLATERAL_ASSET);
      expect((await venue.accountSummary(account)).value.asset).toBe(withdraw.asset);
      const signed = await venue.prepare(account, ownerSigner, withdraw).then(
        (prepared) => (prepared.typedData as UserSignedTypedData).message,
        (error: unknown) => (error instanceof VenueRefusalError ? error.refusal : error),
      );
      expect(signed).toEqual({ hyperliquidChain: 'Testnet', destination: OWNER, amount: '12.5', time: BigInt(NOW) });
      await refusedWith(venue.prepare(account, ownerSigner, { ...withdraw, asset: withdrawalAssetOf({}, 'PURR') }), 'not_offered');
    }
    for (const reported of ['default', 'dexAbstraction']) {
      fake.info.userAbstraction = () => reported;
      await refusedWith(venueWith(fake).prepare(account, ownerSigner, withdraw), 'not_offered');
    }
  });

  // External: The customer's wallet is held on the app chain (Base Sepolia, 84532: apps/customer eip1193.ts APP_CHAIN_ID), and
  // the app's signing sheet refuses a typed-data domain on any other chain before the wallet is asked; a wallet such as
  // MetaMask refuses one too. Hyperliquid takes the chain the action names in `signatureChainId` (the SDK signs under the
  // wallet's own chain when none is set), so every user-signed action is built for the wallet's chain.
  it('user-signed actions are signed under the wallet chain (84532 by default, else the one passed in), and the venue gets that chain', async () => {
    const intents = [
      { kind: 'approve_agent', agentAddress: AGENT, agentName: 'TEST bot', validUntil: null },
      { kind: 'approve_builder_fee', builder: AGENT, maxFeeBps: a('1') },
      {
        kind: 'withdraw',
        asset: withdrawalAssetOf({}, PERP_COLLATERAL_ASSET),
        amount: a('12.5'),
        destination: OWNER,
        withdrawalKey: 'withdraw:test-user:9',
      },
    ] as const;
    for (const [walletChainId, hex] of [
      [undefined, '0x14a34'],
      [31337, '0x7a69'],
    ] as const) {
      const fake = fakeVenue();
      const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(NOW), walletChainId });
      expect(venue.chainId).toBe(walletChainId ?? 84532);
      for (const intent of intents) {
        const prepared = await venue.prepare(account, ownerSigner, intent);
        const typed = prepared.typedData as UserSignedTypedData;
        expect(typed.domain.chainId).toBe(walletChainId ?? 84532);
        const signed = await sign(ownerKey, prepared);
        await venue.submit(prepared, signed);
        expect((fake.exchangeBodies.at(-1)!.action as Record<string, unknown>).signatureChainId).toBe(hex);
        expect(await recoverTypedDataSigner(typed, signed.signature)).toBe(OWNER);
      }
    }
    expect(() => new HyperliquidTestnetUserVenue({ appEnv: 'test', walletChainId: 0 })).toThrow(/wallet chain/);
  });

  // External: Hyperliquid takes an agent's expiry only in its name, `<name> valid_until <ms>`, at most 180 days ahead (exchange
  // endpoint, "Approve an API wallet"); the session key (J-wallet-22 #8) is approved with one.
  it('approveAgent with an expiry signs `<name> valid_until <ms>`, and an expiry past or beyond 180 days refuses', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const until = new Date(NOW + 8 * 3_600_000);
    const agent = await venue.prepare(account, ownerSigner, {
      kind: 'approve_agent',
      agentAddress: AGENT,
      agentName: 'trading-session',
      validUntil: until,
    });
    expect((agent.typedData as UserSignedTypedData).message.agentName).toBe(`trading-session valid_until ${until.getTime()}`);
    await venue.submit(agent, await sign(ownerKey, agent));
    expect((fake.exchangeBodies[0]!.action as Record<string, unknown>).agentName).toBe(`trading-session valid_until ${until.getTime()}`);
    const day = 86_400_000;
    await refusedWith(
      venue.prepare(account, ownerSigner, { kind: 'approve_agent', agentAddress: AGENT, agentName: 'x', validUntil: new Date(NOW - 1) }),
      'venue_rejected',
    );
    await refusedWith(
      venue.prepare(account, ownerSigner, {
        kind: 'approve_agent',
        agentAddress: AGENT,
        agentName: 'x',
        validUntil: new Date(NOW + 181 * day),
      }),
      'not_offered',
    );
    const longest = await venue.prepare(account, ownerSigner, {
      kind: 'approve_agent',
      agentAddress: AGENT,
      agentName: 'x',
      validUntil: new Date(NOW + 179 * day),
    });
    expect((longest.typedData as UserSignedTypedData).message.agentName).toMatch(/^x valid_until \d+$/);
  });

  it('approveAgent refuses a name over 16 characters, or over 15 with an expiry, before anything is signed', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const until = new Date(NOW + 8 * 3_600_000);
    for (const agentName of ['trading-session2', 'trading-session-2', 'assistant-0123456789ab'])
      await refusedWith(
        venue.prepare(account, ownerSigner, { kind: 'approve_agent', agentAddress: AGENT, agentName, validUntil: until }),
        'venue_rejected',
      );
    await refusedWith(
      venue.prepare(account, ownerSigner, { kind: 'approve_agent', agentAddress: AGENT, agentName: 'trading-session-2', validUntil: null }),
      'venue_rejected',
    );
    const fifteen = await venue.prepare(account, ownerSigner, {
      kind: 'approve_agent',
      agentAddress: AGENT,
      agentName: 'trading-session',
      validUntil: until,
    });
    expect((fifteen.typedData as UserSignedTypedData).message.agentName).toBe(`trading-session valid_until ${until.getTime()}`);
    const sixteen = await venue.prepare(account, ownerSigner, {
      kind: 'approve_agent',
      agentAddress: AGENT,
      agentName: 'trading-session2',
      validUntil: null,
    });
    expect((sixteen.typedData as UserSignedTypedData).message.agentName).toBe('trading-session2');
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it("revoke_agent approves, under the agent's own name, a keyless address new to this revoke that lapses in a day", async () => {
    const fake = fakeVenue();
    fake.info.extraAgents = () => [{ name: `trading-session valid_until ${NOW + 3_600_000}`, address: AGENT, validUntil: NOW + 3_600_000 }];
    const venue = venueWith(fake);
    const revoke = await venue.prepare(account, ownerSigner, { kind: 'revoke_agent', agentAddress: AGENT });
    const message = (revoke.typedData as UserSignedTypedData).message;
    expect((revoke.typedData as UserSignedTypedData).primaryType).toBe('HyperliquidTransaction:ApproveAgent');
    expect(message.agentAddress).toBe(keylessStandIn(AGENT, revoke.nonce));
    expect(keylessStandIn('0x00000000000000000000000000000000000000a1', '1762646400000')).toBe(
      '0x81ac6ec1caafeda86fe627ea69432025ca9610af',
    );
    expect(message.agentAddress).not.toBe(AGENT);
    expect(message.agentName).toBe(`trading-session valid_until ${Number(revoke.nonce) + 86_400_000}`);
    const outcome = await venue.submit(revoke, await sign(ownerKey, revoke));
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    expect(fake.exchangeBodies[0]!.action).toMatchObject({ type: 'approveAgent', agentAddress: keylessStandIn(AGENT, revoke.nonce) });
    fake.info.extraAgents = () => [
      { name: `trading-session valid_until ${NOW + 86_400_000}`, address: keylessStandIn(AGENT, revoke.nonce), validUntil: null },
    ];
    expect(await venue.submit(revoke, await sign(ownerKey, revoke))).toMatchObject({ definite: true, accepted: true });
    expect(fake.exchangeBodies).toHaveLength(1);
    await refusedWith(venue.submit(revoke, { ...(await sign(strangerKey, revoke)), signedBy: OWNER }), 'signature_mismatch');
    expect(fake.exchangeBodies).toHaveLength(1);
    fake.info.extraAgents = () => [{ name: `trading-session valid_until ${NOW + 3_600_000}`, address: AGENT, validUntil: NOW + 3_600_000 }];
    const again = await venue.prepare(account, ownerSigner, { kind: 'revoke_agent', agentAddress: AGENT });
    expect((again.typedData as UserSignedTypedData).message.agentAddress).not.toBe(message.agentAddress);
    fake.info.extraAgents = () => [{ name: '', address: AGENT, validUntil: null }];
    const unnamed = await venue.prepare(account, ownerSigner, { kind: 'revoke_agent', agentAddress: AGENT });
    expect((unnamed.typedData as UserSignedTypedData).message.agentName).toBe('');
    await refusedWith(
      venue.prepare({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, ownerSigner, {
        kind: 'revoke_agent',
        agentAddress: AGENT,
      }),
      'not_offered',
    );
    await refusedWith(venue.prepare(account, agentSigner, { kind: 'revoke_agent', agentAddress: AGENT }), 'agent_not_permitted');
  });

  it('approveBuilderFee and approveAgent: the testnet typed data; a nameless agent and a revoke of no agent refuse', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const fee = await venue.prepare(account, ownerSigner, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') });
    expect((fee.typedData as UserSignedTypedData).message).toEqual({
      hyperliquidChain: 'Testnet',
      maxFeeRate: '0.01%',
      builder: BUILDER,
      nonce: BigInt(NOW),
    });
    const agent = await venue.prepare(account, ownerSigner, {
      kind: 'approve_agent',
      agentAddress: AGENT,
      agentName: 'TEST bot',
      validUntil: null,
    });
    expect((agent.typedData as UserSignedTypedData).primaryType).toBe('HyperliquidTransaction:ApproveAgent');
    await venue.submit(agent, await sign(ownerKey, agent));
    expect(fake.exchangeBodies[0]!.action).toEqual({
      type: 'approveAgent',
      signatureChainId: '0x14a34',
      hyperliquidChain: 'Testnet',
      agentAddress: AGENT,
      agentName: 'TEST bot',
      nonce: Number(agent.nonce),
    });
    await refusedWith(
      venue.prepare(account, ownerSigner, { kind: 'approve_agent', agentAddress: AGENT, agentName: ' ', validUntil: null }),
      'venue_rejected',
    );
    await refusedWith(
      venue.prepare(account, ownerSigner, { kind: 'approve_agent', agentAddress: AGENT, agentName: 'x valid_until 1', validUntil: null }),
      'venue_rejected',
    );
    await refusedWith(venue.prepare(account, ownerSigner, { kind: 'revoke_agent', agentAddress: OWNER }), 'venue_rejected');
    await refusedWith(
      venue.prepare(account, ownerSigner, {
        kind: 'sub_account_transfer',
        subAccount: '0x00000000000000000000000000000000000000c3',
        direction: 'into_sub_account',
        asset: subAccountTransferAssetOf({}, 'USDC'),
        amount: 1n,
        moveKey: 'move:owner:1',
      }),
      'not_offered',
    );
  });
});

describe('cancelling orders by the client id the venue holds: one signed `cancelByCloid`', () => {
  const A = `0x${'a1'.repeat(16)}`;
  const B = `0x${'b2'.repeat(16)}`;
  const both: VenueIntent = {
    kind: 'cancel_orders',
    orders: [
      { symbol: 'ETH-PERP', venueClientOrderId: A },
      { symbol: 'BTC-PERP', venueClientOrderId: B.toUpperCase().replace('0X', '0x') },
    ],
  };

  it('the descriptor declares it, and the action is one cancelByCloid naming each order on its own asset, sent once', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    expect(venue.venue.cancelsPerAction).toBe(20);
    const prepared = await venue.prepare(account, agentSigner, both);
    expect(prepared.venueClientOrderId).toBeNull();
    const action = {
      type: 'cancelByCloid',
      cancels: [
        { asset: 1, cloid: A },
        { asset: 0, cloid: B },
      ],
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    fake.exchange.push(ok({ type: 'cancel', data: { statuses: ['success', 'success'] } }));
    const outcome = await venue.submit(prepared, await sign(agentKey, prepared));
    expect(outcome).toEqual({
      definite: true,
      accepted: true,
      venueRef: null,
      order: null,
      legs: [
        { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date(NOW) },
        { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date(NOW) },
      ],
      asOf: new Date(NOW),
    });
    expect(fake.exchangeBodies).toHaveLength(1);
  });

  it('each order is answered on its own: one already gone is unknown_order and the other still cancelled', async () => {
    const fake = fakeVenue();
    fake.info.orderStatus = () => ({ status: 'unknownOid' });
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, agentSigner, both);
    fake.exchange.push(
      ok({ type: 'cancel', data: { statuses: ['success', { error: 'Order was never placed, already canceled, or filled.' }] } }),
    );
    const outcome = await venue.submit(prepared, await sign(agentKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error('expected the batch accepted');
    expect(outcome.legs?.map((l) => (l.definite && !l.accepted ? l.refusal.code : l.definite && l.accepted))).toEqual([
      true,
      'unknown_order',
    ]);
  });

  it("an order the venue already cancelled is reported cancelled; a filled one is order_final, from the venue's record (#11179)", async () => {
    const goneText = 'Order was never placed, already canceled, or filled. asset=0';
    for (const [status, expected] of [
      ['canceled', 'accepted'],
      ['filled', 'order_final'],
      [null, 'unknown_order'],
    ] as const) {
      const fake = fakeVenue();
      const base = fake.info.orderStatus!;
      fake.info.orderStatus = (b) => {
        if (status === null || b.oid !== A) return { status: 'unknownOid' };
        const r = base(b) as { order: { status: string } };
        r.order.status = status;
        return r;
      };
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, agentSigner, both);
      fake.exchange.push(ok({ type: 'cancel', data: { statuses: [{ error: goneText }, 'success'] } }));
      const outcome = await venue.submit(prepared, await sign(agentKey, prepared));
      if (!outcome.definite || !outcome.accepted) throw new Error(`expected the batch taken, got ${JSON.stringify(outcome)}`);
      const [gone, cancelled] = outcome.legs!;
      expect(!gone!.definite ? null : gone!.accepted ? 'accepted' : gone!.refusal.code).toBe(expected);
      expect(cancelled!.definite && cancelled!.accepted).toBe(true);
    }
  });

  it('a whole-action error refuses it; a count of answers that does not match, or an unreadable one, is no answer', async () => {
    for (const [answer, expected] of [
      [{ status: 200, body: JSON.stringify({ status: 'err', response: 'User or API Wallet does not exist.' }) }, 'signer_not_authorised'],
      [ok({ type: 'cancel', data: { statuses: ['success'] } }), 'unknown'],
      [ok({ type: 'cancel', data: { statuses: ['success', { surprise: 1 }] } }), 'unknown'],
    ] as const) {
      const fake = fakeVenue();
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, agentSigner, both);
      fake.exchange.push(answer);
      const outcome = await venue.submit(prepared, await sign(agentKey, prepared));
      expect(outcome.definite ? (outcome.accepted ? 'accepted' : outcome.refusal.code) : 'unknown').toBe(expected);
    }
  });

  it('refused before anything is signed: no order, more than 20, one named twice, an id that is not a client id, an unknown market', async () => {
    const venue = venueWith(fakeVenue());
    const id = (i: number) => `0x${i.toString(16).padStart(32, '0')}`;
    const many = Array.from({ length: 21 }, (_, i) => ({ symbol: 'ETH-PERP', venueClientOrderId: id(i + 1) }));
    await refusedWith(venue.prepare(account, agentSigner, { kind: 'cancel_orders', orders: [] }), 'venue_rejected');
    await refusedWith(venue.prepare(account, agentSigner, { kind: 'cancel_orders', orders: many }), 'not_offered');
    await venue.prepare(account, agentSigner, { kind: 'cancel_orders', orders: many.slice(0, 20) });
    await refusedWith(
      venue.prepare(account, agentSigner, {
        kind: 'cancel_orders',
        orders: [
          { symbol: 'ETH-PERP', venueClientOrderId: A },
          { symbol: 'ETH-PERP', venueClientOrderId: A.toUpperCase().replace('0X', '0x') },
        ],
      }),
      'venue_rejected',
    );
    await refusedWith(
      venue.prepare(account, agentSigner, { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: '0x01' }] }),
      'venue_rejected',
    );
    await refusedWith(
      venue.prepare(account, agentSigner, { kind: 'cancel_orders', orders: [{ symbol: 'NOPE-PERP', venueClientOrderId: A }] }),
      'unknown_market',
    );
  });
});

describe("the dead man's switch: one signed `scheduleCancel` (J-cex-spot-07, #13105)", () => {
  const arm = (seconds: number, at = NOW + seconds * 1000): VenueIntent => ({
    kind: 'schedule_cancel',
    timeoutSec: seconds,
    time: new Date(at).toISOString(),
  });
  const off: VenueIntent = { kind: 'schedule_cancel', timeoutSec: 0, time: null };
  function movable(fake: Fake) {
    const clock = { now: NOW };
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(clock.now),
      timeoutMs: 50,
      readBackGapMs: 0,
    });
    return { venue, clock };
  }
  function signedLog() {
    const sent: { preparedAt: Date; intent: ScheduleCancelIntent; outcome: VenueSubmitOutcome | null }[] = [];
    return {
      async send(venue: UserVenue, intent: VenueIntent, preparedAt = new Date(NOW)) {
        const prepared = await venue.prepare(account, agentSigner, intent);
        const row = { preparedAt, intent: prepared.intent as ScheduleCancelIntent, outcome: null as VenueSubmitOutcome | null };
        sent.push(row);
        const outcome = await venue.submit(prepared, await sign(agentKey, prepared));
        row.outcome = outcome;
        return { prepared, outcome, row };
      },
      get signed(): SignedScheduledCancels {
        return signedScheduledCancelsOf(sent);
      },
    };
  }
  const read = async (venue: UserVenue, signed: SignedScheduledCancels) => {
    if (!venue.scheduledCancel) throw new Error('the adapter reads no scheduled cancel');
    return (await venue.scheduledCancel(account, signed)).value;
  };

  it("the descriptor declares the venue's own rules: at least 5 seconds ahead, at most 10 firings a day", () => {
    expect(venueWith(fakeVenue()).venue.scheduledCancel).toEqual({ minLeadMs: 5_000, firesPerDay: 10 });
  });

  it("the wire form is the SDK's: `{type, time}` to set it and `{type}` alone to remove it, the same bytes as its vectors", async () => {
    const vectors = JSON.parse(readFileSync(new URL('./fixtures/hl-python-sdk-signing-vectors.json', import.meta.url), 'utf8')) as {
      l1: { test: string; action: Record<string, unknown> }[];
    };
    const sdk = (name: string) => vectors.l1.find((v) => v.test === name)!.action;
    expect(Object.keys(sdk('test_schedule_cancel_action (time)'))).toEqual(['type', 'time']);
    expect(sdk('test_schedule_cancel_action (no time)')).toEqual({ type: 'scheduleCancel' });

    const fake = fakeVenue();
    const venue = venueWith(fake);
    const set = await venue.prepare(account, agentSigner, arm(30));
    const wire = { type: 'scheduleCancel', time: NOW + 30_000 };
    expect(Object.keys(wire)).toEqual(Object.keys(sdk('test_schedule_cancel_action (time)')));
    expect((set.typedData as L1TypedData).message.connectionId).toBe(actionHash(wire, null, BigInt(set.nonce)));
    expect(set.venueClientOrderId).toBeNull();
    expect(set.builderFee).toBeNull();
    const removed = await venue.prepare(account, agentSigner, off);
    expect((removed.typedData as L1TypedData).message.connectionId).toBe(
      actionHash({ type: 'scheduleCancel' }, null, BigInt(removed.nonce)),
    );
    expect(fake.exchangeBodies).toHaveLength(0);

    expect(await venue.submit(set, await sign(agentKey, set))).toEqual({
      definite: true,
      accepted: true,
      venueRef: null,
      order: null,
      asOf: new Date(NOW),
    });
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(fake.exchangeBodies[0]!.action).toEqual(wire);
    expect(fake.exchangeBodies[0]!.nonce).toBe(Number(set.nonce));
  });

  it('set, the read names its time; removed, it names none, and the removal sends no time', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const log = signedLog();
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired: null });
    await log.send(venue, arm(30));
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: new Date(NOW + 30_000), lastFired: null });
    expect((await log.send(venue, off)).outcome.definite).toBe(true);
    expect(fake.exchangeBodies.at(-1)!.action).toEqual({ type: 'scheduleCancel' });
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired: null });
  });

  it('a restart, or a second instance, given the same record reads the same schedule; with no record it is not known (#13209)', async () => {
    const fake = fakeVenue();
    const log = signedLog();
    await log.send(venueWith(fake), arm(30));
    const restarted = venueWith(fake);
    expect(await read(restarted, log.signed)).toEqual({ cancelsAt: new Date(NOW + 30_000), lastFired: null });
    const refused = await refusedWith(restarted.scheduledCancel!(account), 'venue_down');
    expect(refused.refusal.detail).toMatch(/not known/);
  });

  it('refused before anything is signed: under 5 seconds ahead, a removal with a timeout, a time that is not one, a negative timeout', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const short = await refusedWith(venue.prepare(account, agentSigner, arm(4, NOW + 4_999)), 'venue_rejected');
    expect(short.refusal.detail).toBe('a scheduled cancel must be at least 5 seconds ahead; this one is 4');
    await venue.prepare(account, agentSigner, arm(5, NOW + 5_000 + 1));
    await refusedWith(venue.prepare(account, agentSigner, { kind: 'schedule_cancel', timeoutSec: 30, time: null }), 'venue_rejected');
    await refusedWith(venue.prepare(account, agentSigner, { kind: 'schedule_cancel', timeoutSec: 30, time: 'soon' }), 'venue_rejected');
    await refusedWith(venue.prepare(account, agentSigner, { ...arm(30), timeoutSec: -1 } as VenueIntent), 'venue_rejected');
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it("an account the venue refuses it to gets the venue's own reason, and its schedule is as it was", async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const log = signedLog();
    const words = 'Cannot set scheduled cancel time until enough volume traded';
    fake.exchange.push(err(words));
    const { outcome } = await log.send(venue, arm(30));
    expect(outcome).toEqual({
      definite: true,
      accepted: false,
      refusal: { venueId: HL_TESTNET_VENUE_ID, code: 'venue_rejected', detail: words },
      asOf: new Date(NOW),
    });
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired: null });
  });

  it('an answer that is lost leaves the schedule not known: the read refuses in words, never guesses, until one is answered', async () => {
    for (const lost of ['timeout', 'drop', { status: 502, body: 'bad gateway' }, { status: 200, body: '<html>' }] as const) {
      const fake = fakeVenue();
      const venue = venueWith(fake);
      const log = signedLog();
      fake.exchange.push(lost);
      const { prepared, outcome, row } = await log.send(venue, arm(30));
      expect(outcome.definite, JSON.stringify(lost)).toBe(false);
      const refused = await refusedWith(read(venue, log.signed), 'venue_down');
      expect(refused.refusal.detail).toMatch(/not known/);
      const again = await venue.submit(prepared, await sign(agentKey, prepared));
      row.outcome = again;
      expect(again.definite).toBe(true);
      expect(await read(venue, log.signed)).toEqual({ cancelsAt: new Date(NOW + 30_000), lastFired: null });
    }
  });

  it("once the time has passed, the venue's order history says what it cancelled; read once, and nothing is claimed when it lists none", async () => {
    const entry = (oid: number, status: string, at: number) => ({
      order: {
        coin: 'ETH',
        side: 'B',
        limitPx: '2000',
        sz: '0.5',
        origSz: '0.5',
        oid,
        timestamp: NOW - 60_000,
        orderType: 'Limit',
        tif: 'Gtc',
        reduceOnly: false,
      },
      status,
      statusTimestamp: at,
    });
    const fired = NOW + 30_400;
    for (const [history, lastFired] of [
      [
        [
          entry(1, 'open', NOW - 60_000),
          entry(1, 'scheduledCancel', fired),
          entry(2, 'scheduledCancel', fired),
          entry(3, 'canceled', NOW - 1),
        ],
        { firedAt: new Date(fired), canceled: 2 },
      ],
      [[entry(3, 'canceled', NOW - 1)], null],
    ] as const) {
      const fake = fakeVenue();
      fake.info.historicalOrders = () => history;
      const { venue, clock } = movable(fake);
      const log = signedLog();
      await log.send(venue, arm(30));
      clock.now = NOW + 31_000;
      expect(await read(venue, log.signed)).toEqual({ cancelsAt: new Date(NOW + 30_000), lastFired: null });
      expect(fake.infoTypes).not.toContain('historicalOrders');
      clock.now = NOW + 40_000;
      expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired });
      expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired });
      expect(fake.infoTypes.filter((t) => t === 'historicalOrders')).toHaveLength(1);
      const restarted = movable(fake);
      restarted.clock.now = NOW + 40_000;
      expect(await read(restarted.venue, log.signed)).toEqual({ cancelsAt: null, lastFired });
    }
  });

  it('a time moved on before it came is not read as a firing; the last firing stands after a later time passes with none (#13209)', async () => {
    const entry = (oid: number, at: number) => ({
      order: {
        coin: 'ETH',
        side: 'B',
        limitPx: '2000',
        sz: '0.5',
        origSz: '0.5',
        oid,
        timestamp: NOW - 60_000,
        orderType: 'Limit',
        tif: 'Gtc',
        reduceOnly: false,
      },
      status: 'scheduledCancel',
      statusTimestamp: at,
    });
    const fake = fakeVenue();
    const { venue, clock } = movable(fake);
    const log = signedLog();
    await log.send(venue, arm(30));
    await log.send(venue, arm(70, NOW + 90_000), new Date(NOW + 20_000));
    fake.info.historicalOrders = () => [entry(1, NOW + 30_400), entry(2, NOW + 90_400), entry(3, NOW + 90_400)];
    clock.now = NOW + 100_000;
    const fired = { firedAt: new Date(NOW + 90_400), canceled: 2 };
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired: fired });
    await log.send(venue, arm(30, NOW + 200_000), new Date(NOW + 170_000));
    clock.now = NOW + 210_000;
    expect(await read(venue, log.signed)).toEqual({ cancelsAt: null, lastFired: fired });
  });
});

describe('preview reads the venue and sends nothing', () => {
  const FEES = { userCrossRate: '0.00045', userAddRate: '0.00015', userSpotCrossRate: '0.0007', userSpotAddRate: '0.0004' };
  const book = (bids: Array<[string, string]>, asks: Array<[string, string]>) => () => ({
    coin: 'X',
    time: NOW,
    levels: [bids.map(([px, sz]) => ({ px, sz, n: 1 })), asks.map(([px, sz]) => ({ px, sz, n: 1 }))],
  });

  it('a resting perp buy: maker, its margin at the account leverage, the maker fee and our builder fee; no liquidation price where no tiers are listed', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([['1990', '3']], [['2010', '3']]);
    const p = (await venueWith(fake).preview(account, order({ builderFee: { builder: BUILDER, feeBps: a('0.5') } }))).value;
    expect(p.role).toBe('maker');
    expect(p.lock).toEqual({ asset: 'USDC-PERP', amount: a('100') });
    expect(p.venueFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0.15') } });
    expect(p.builderFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0.05') } });
    expect(p.perpetual).toEqual({
      leverageBps: 100_000,
      marginMode: 'cross',
      initialMargin: { known: true, value: a('100') },
      liquidationPrice: { known: false },
    });
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('only the part of a perp order that opens or adds to a position needs margin (#13022)', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([], []);
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '10000' },
      withdrawable: '7000',
      assetPositions: [{ type: 'oneWay', position: { coin: 'BTC', szi: '0.5' } }],
      time: NOW,
    });
    const v = venueWith(fake);
    const at = (side: 'buy' | 'sell', amount: string, reduceOnly = false) =>
      v.preview(account, order({ symbol: 'BTC-PERP', side, amount: a(amount), price: a('60000'), reduceOnly })).then((r) => r.value);
    const margin = (p: Awaited<ReturnType<typeof at>>) => [p.lock, p.perpetual?.initialMargin];
    for (const amount of ['0.5', '0.25']) {
      expect(margin(await at('sell', amount))).toEqual([
        { asset: 'USDC-PERP', amount: a('0') },
        { known: true, value: a('0') },
      ]);
    }
    expect(margin(await at('sell', '0.75'))).toEqual([
      { asset: 'USDC-PERP', amount: a('1500') },
      { known: true, value: a('1500') },
    ]);
    expect(margin(await at('buy', '0.5'))).toEqual([
      { asset: 'USDC-PERP', amount: a('3000') },
      { known: true, value: a('3000') },
    ]);
    fake.info.clearinghouseState = () => ({ assetPositions: [{ type: 'oneWay', position: { coin: 'ETH', szi: '-2' } }], time: NOW });
    expect(margin(await at('sell', '0.5'))[1]).toEqual({ known: true, value: a('3000') });
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('a second order against the position: what resting orders on that side already close is not closed again (#13107)', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([], []);
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '10000' },
      withdrawable: '7000',
      assetPositions: [{ type: 'oneWay', position: { coin: 'BTC', szi: '0.5' } }],
      time: NOW,
    });
    const resting = (over: Record<string, unknown>) => ({
      coin: 'BTC',
      side: 'A',
      limitPx: '61000',
      sz: '0.3',
      origSz: '0.3',
      oid: 9,
      timestamp: NOW,
      reduceOnly: false,
      isTrigger: false,
      ...over,
    });
    fake.info.frontendOpenOrders = () => [resting({})];
    const v = venueWith(fake);
    const at = (side: 'buy' | 'sell', amount: string) =>
      v.preview(account, order({ symbol: 'BTC-PERP', side, amount: a(amount), price: a('60000') })).then((r) => r.value);
    const margin = (p: Awaited<ReturnType<typeof at>>) => p.perpetual?.initialMargin;
    expect(margin(await at('sell', '0.5'))).toEqual({ known: true, value: a('1800') });
    expect((await at('sell', '0.5')).lock).toEqual({ asset: 'USDC-PERP', amount: a('1800') });
    expect(margin(await at('sell', '0.2'))).toEqual({ known: true, value: a('0') });
    fake.info.frontendOpenOrders = () => [resting({}), resting({ oid: 10, sz: '0.3' })];
    expect(margin(await at('sell', '0.5'))).toEqual({ known: true, value: a('3000') });
    fake.info.frontendOpenOrders = () => [
      resting({ reduceOnly: true }),
      resting({ oid: 11, isTrigger: true, reduceOnly: true }),
      resting({ oid: 12, side: 'B' }),
      resting({ oid: 13, coin: 'ETH' }),
    ];
    expect(margin(await at('sell', '0.5'))).toEqual({ known: true, value: a('0') });
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('a perp buy that crosses: taker, the met part at the taker rate and its fill prices, the rest at the maker rate', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book(
      [['2005', '5']],
      [
        ['1999', '0.2'],
        ['2001', '1'],
      ],
    );
    const p = (await venueWith(fake).preview(account, order())).value;
    expect(p.role).toBe('taker');
    expect(p.venueFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0.26991') } });
    expect(p.builderFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0') } });
    expect(p.fill).toEqual({ known: false });
  });

  // Catches: the fee of the part the book shows given as the fee of the order, half of it here; both are valid amounts.
  it.each([
    ['a market order', { type: 'market', timeInForce: 'IOC' }],
    ['a limit order that never rests', { timeInForce: 'IOC' }],
  ] as const)('%s larger than the book shows is charged for whole, the rest at its worst price', async (_name, asked) => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([], [['2000', '1']]);
    const whole = order({ ...asked, amount: a('2'), price: a('2010'), builderFee: { builder: BUILDER, feeBps: a('0.5') } });
    const p = (await venueWith(fake).preview(account, whole)).value;
    const fee = (amount: string) => ({ known: true, value: { asset: 'USDC-PERP', amount: a(amount) } });
    // 4,010 in all: 1 at 2,000 and 1 at 2,010.
    expect([p.venueFee, p.builderFee]).toEqual([fee('1.8045'), fee('0.2005')]);
  });

  it('a spot buy locks its quote notional and pays the fee in the base it receives; an unpublished rate is not known', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => ({});
    fake.info.l2Book = book([], [['0.21', '1000']]);
    const spot = order({ symbol: 'PURR-USDC', amount: a('100'), price: a('0.2') });
    const p = (await venueWith(fake).preview(account, spot)).value;
    expect(p.kind).toBe('spot');
    expect(p.role).toBe('maker');
    expect(p.lock).toEqual({ asset: 'USDC', amount: a('20') });
    expect(p.venueFee).toEqual({ known: false });
    expect(p.perpetual).toBeNull();
    fake.info.userFees = () => FEES;
    const known = (await venueWith(fake).preview(account, spot)).value;
    expect(known.venueFee).toEqual({ known: true, value: { asset: 'PURR', amount: a('0.04') } });
  });

  it('a post-only (ALO) order priced through the book names the refusal submit gets and charges no fee (#13298)', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([['1999', '5']], [['2000', '5']]);
    const v = venueWith(fake);
    const p = (await v.preview(account, order({ timeInForce: 'ALO', price: a('2001') }))).value;
    expect(p.refusal).toEqual({ venueId: v.venue.id, code: 'venue_rejected', detail: 'post-only order would take liquidity' });
    expect(p.role).toBe('maker');
    expect(p.venueFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0') } });
    expect(p.builderFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0') } });
    const sell = (await v.preview(account, order({ timeInForce: 'ALO', side: 'sell', price: a('1999') }))).value;
    expect(sell.refusal?.code).toBe('venue_rejected');
    const resting = (await v.preview(account, order({ timeInForce: 'ALO', price: a('1999.5') }))).value;
    expect(resting.refusal ?? null).toBeNull();
    expect(resting.role).toBe('maker');
    expect(resting.venueFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a('0.1499625') } });
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('refuses on its face what prepare refuses, before any book is read', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => FEES;
    fake.info.l2Book = book([], []);
    const v = venueWith(fake);
    await refusedWith(v.preview(account, order({ amount: a('0.12345') })), 'venue_rejected');
    await refusedWith(v.preview(account, order({ symbol: 'PURR-USDC', amount: a('1'), price: a('0.2'), reduceOnly: true })), 'not_offered');
    await refusedWith(v.preview(account, order({ symbol: 'NOPE-PERP' })), 'unknown_market');
    expect(fake.infoTypes).not.toContain('l2Book');
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('a reduce-only spot order is refused by prepare as by preview: nothing is signed (#13301)', async () => {
    const fake = fakeVenue();
    fake.info.l2Book = book([], []);
    const v = venueWith(fake);
    const spot = order({ symbol: 'PURR-USDC', amount: a('1'), price: a('0.2'), reduceOnly: true });
    const other = order({ symbol: 'PURR-USDC', amount: a('1'), price: a('0.2'), clientOrderKey: 'spot:b' });
    const codeOf = (p: Promise<unknown>) =>
      p.then(
        () => 'signed',
        (e: unknown) => (e instanceof VenueRefusalError ? e.refusal.code : String(e)),
      );
    expect(await codeOf(v.prepare(account, ownerSigner, spot))).toBe('not_offered');
    const together: VenueIntent = { kind: 'place_orders', actionKey: 'split:test-user:PURR-USDC:1', orders: [other, spot] };
    expect(await codeOf(v.prepare(account, ownerSigner, together))).toBe('not_offered');
    expect(fake.exchangeBodies).toHaveLength(0);
  });
});

describe('submit verifies before anything is sent', () => {
  it('a signature from another key, an edited intent, or a relabelled signer sends nothing', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order());
    const forged = await sign(strangerKey, prepared);
    await refusedWith(venue.submit(prepared, { ...forged, signedBy: OWNER }), 'signature_mismatch');
    const edited = { ...prepared, intent: order({ amount: a('5') }) };
    await refusedWith(venue.submit(edited, await sign(ownerKey, prepared)), 'signature_mismatch');
    const withdraw = await venue.prepare(account, ownerSigner, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, PERP_COLLATERAL_ASSET),
      amount: a('1'),
      destination: OWNER,
      withdrawalKey: 'withdraw:test-user:3',
    });
    const relabelled = { ...withdraw, signer: agentSigner };
    await refusedWith(venue.submit(relabelled, await sign(agentKey, relabelled)), 'agent_not_permitted');
    expect(fake.exchangeBodies).toEqual([]);
  });
});

describe('outcome classification', () => {
  async function submitWith(answer: Answer, intent: VenueIntent = order()) {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, intent);
    fake.exchange.push(answer);
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies.length).toBe(1);
    return { outcome, fake, prepared };
  }

  it('lost answers are not definite: timeout, dropped connection, dropped body, 5xx, 429, unreadable body', async () => {
    expect((await submitWith('timeout')).outcome).toEqual({ definite: false, reason: 'timeout' });
    expect((await submitWith('drop')).outcome).toEqual({ definite: false, reason: 'connection_lost' });
    expect((await submitWith('drop-body')).outcome).toEqual({ definite: false, reason: 'connection_lost' });
    expect((await submitWith({ status: 502, body: 'bad gateway' })).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect((await submitWith({ status: 429, body: 'slow down' })).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect((await submitWith({ status: 200, body: '<html>' })).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(
      (await submitWith({ status: 200, body: JSON.stringify({ status: 'ok', response: { type: 'order', data: {} } }) })).outcome,
    ).toEqual({
      definite: false,
      reason: 'venue_error_after_send',
    });
  });

  it('a lost answer is read back by the cloid, and the order is there once', async () => {
    const { outcome, fake, prepared } = await submitWith('timeout');
    expect(outcome.definite).toBe(false);
    const venue = venueWith(fake);
    const read = await venue.orderByClientId(account, prepared.venueClientOrderId!);
    expect(read.value?.venueClientOrderId).toBe(prepared.venueClientOrderId);
    expect(read.value?.status).toBe('open');
  });

  it('the duplicate-nonce answer and a duplicate cloid are "already submitted", never a definite refusal', async () => {
    expect((await submitWith(err('Invalid nonce: duplicate nonce 1794182400000'))).outcome).toEqual({
      definite: false,
      reason: 'already_submitted',
    });
    expect((await submitWith(orderStatus({ error: 'Duplicate cloid' }))).outcome).toEqual({ definite: false, reason: 'already_submitted' });
  });

  it('a nonce outside the window is a definite nonce_rejected: the venue did not apply it', async () => {
    for (const text of ['Invalid nonce: nonce too low 1794000000000', 'Invalid nonce: nonce too high 1799999999999']) {
      const { outcome } = await submitWith(err(text));
      expect(outcome.definite && !outcome.accepted ? outcome.refusal : null).toMatchObject({ code: 'nonce_rejected', detail: text });
    }
  });

  it('stated venue refusals map to typed codes and keep the venue words', async () => {
    const code = async (answer: Answer) => {
      const { outcome } = await submitWith(answer);
      if (!outcome.definite || outcome.accepted) throw new Error('expected a definite refusal');
      expect(outcome.refusal.detail.length).toBeGreaterThan(0);
      return outcome.refusal.code;
    };
    expect(await code(orderStatus({ error: 'Insufficient margin to place order. asset=1' }))).toBe('insufficient_balance');
    expect(await code(orderStatus({ error: 'Insufficient spot balance asset=10000' }))).toBe('insufficient_balance');
    expect(await code(orderStatus({ error: 'Builder fee has not been approved.' }))).toBe('builder_fee_not_approved');
    expect(await code(err('User or API Wallet 0xabc does not exist.'))).toBe('signer_not_authorised');
    expect(await code(orderStatus({ error: 'Order must have minimum value of $10.' }))).toBe('venue_rejected');
  });

  it('#13409: a refusal names the market, never "asset=", and a price too far from the reference says what can be done', async () => {
    const said = async (answer: Answer, intent?: VenueIntent) => {
      const { outcome } = await submitWith(answer, intent);
      if (!outcome.definite || outcome.accepted) throw new Error('expected a definite refusal');
      expect(outcome.refusal.detail).not.toMatch(/asset=/i);
      return outcome.refusal;
    };
    const far = 'Price too far from oracle asset=1';
    for (const answer of [orderStatus({ error: far }), err(far)]) {
      expect(await said(answer, order({ type: 'market', timeInForce: 'IOC' }))).toMatchObject({
        code: 'venue_rejected',
        detail:
          "The prices in the ETH-PERP order book are too far from the venue's reference price for a market order. Place a limit order nearer the reference price, or wait for the book to come back to it.",
      });
    }
    expect((await said(orderStatus({ error: far }))).detail).toBe(
      "The order's price is too far from the venue's reference price for ETH-PERP. Place a limit order nearer the reference price, or wait for it to move.",
    );
    expect(await said(orderStatus({ error: 'Insufficient margin to place order. asset=1' }))).toMatchObject({
      code: 'insufficient_balance',
      detail: 'ETH-PERP: Insufficient margin to place order.',
    });
  });

  it('#11051: "User has pending agent removal" is agent_removal_pending, keeping the venue words', async () => {
    const { outcome } = await submitWith(err('User has pending agent removal'));
    if (!outcome.definite || outcome.accepted) throw new Error('expected a definite refusal');
    expect(outcome.refusal.code).toBe('agent_removal_pending');
    expect(outcome.refusal.detail).toBe('User has pending agent removal');
  });

  it('a 4xx after the bytes went out is never a refusal: 403, 408, 409, 422 and 429 are read back', async () => {
    for (const status of [400, 403, 408, 409, 422, 429]) {
      const { outcome } = await submitWith({ status, body: status === 422 ? 'Failed to deserialize the JSON body' : 'proxy said no' });
      expect(outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    }
  });

  it('a resting order is accepted with the venue oid and the order read back', async () => {
    const { outcome, prepared } = await submitWith(orderStatus({ resting: { oid: 77 } }));
    if (!outcome.definite || !outcome.accepted) throw new Error('expected accepted');
    expect(outcome.venueRef).toBe('77');
    expect(outcome.order?.venueClientOrderId).toBe(prepared.venueClientOrderId);
  });

  it('a repeat cancel reports the order cancelled; a cancel of a filled order is order_final; of none, unknown_order', async () => {
    const cancel: VenueIntent = { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'order:test-user:desk:1' };
    const goneText = 'Order was never placed, already canceled, or filled.';
    const withStatus = async (status: string | null) => {
      const fake = fakeVenue();
      const base = fake.info.orderStatus!;
      fake.info.orderStatus = (b) => {
        if (status === null) return { status: 'unknownOid' };
        const r = base(b) as { order: { status: string } };
        r.order.status = status;
        return r;
      };
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, ownerSigner, cancel);
      expect((prepared.typedData as L1TypedData).message.connectionId).toBe(
        actionHash({ type: 'cancelByCloid', cancels: [{ asset: 1, cloid: prepared.venueClientOrderId! }] }, null, BigInt(prepared.nonce)),
      );
      fake.exchange.push(orderStatus({ error: goneText }));
      return venue.submit(prepared, await sign(ownerKey, prepared));
    };
    const repeat = await withStatus('canceled');
    expect(repeat.definite && repeat.accepted && repeat.order?.status).toBe('canceled');
    const filled = await withStatus('filled');
    expect(!filled.definite || filled.accepted ? null : filled.refusal.code).toBe('order_final');
    const none = await withStatus(null);
    expect(!none.definite || none.accepted ? null : none.refusal.code).toBe('unknown_order');
  });

  it('a cancel the venue answered "success" is accepted, even when the read-back finds nothing yet', async () => {
    const fake = fakeVenue();
    fake.info.orderStatus = () => ({ status: 'unknownOid' });
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, {
      kind: 'cancel_order',
      symbol: 'ETH-PERP',
      clientOrderKey: 'order:test-user:desk:1',
    });
    fake.exchange.push(ok({ type: 'cancel', data: { statuses: ['success'] } }));
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toEqual({
      definite: true,
      accepted: true,
      venueRef: null,
      order: null,
      asOf: new Date(NOW),
    });
  });

  it('a cancel the venue answered "success" never reads back as still open: a read-back that lags leaves the detail to the next read (#11048)', async () => {
    for (const left of ['0.5', '0.2']) {
      const fake = fakeVenue();
      const base = fake.info.orderStatus!;
      fake.info.orderStatus = (b) => {
        const r = base(b) as { order: { order: { sz: string } } };
        r.order.order.sz = left;
        return r;
      };
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, ownerSigner, {
        kind: 'cancel_order',
        symbol: 'ETH-PERP',
        clientOrderKey: 'order:test-user:desk:1',
      });
      fake.exchange.push(ok({ type: 'cancel', data: { statuses: ['success'] } }));
      const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
      if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted cancel, got ${JSON.stringify(outcome)}`);
      expect(outcome.order).toBeNull();
      expect(outcome.venueRef).toBe('77');
    }
  });

  it('a cancel the venue answered "success" is read back again while the read lags, so its answer is the cancelled order (#11499)', async () => {
    for (const shareReads of [false, true]) {
      const fake = fakeVenue();
      const base = fake.info.orderStatus!;
      let reads = 0;
      fake.info.orderStatus = (b) => {
        reads += 1;
        const r = base(b) as { order: { status: string } };
        if (reads > 2) r.order.status = 'canceled';
        return r;
      };
      const venue = new HyperliquidTestnetUserVenue({
        appEnv: 'test',
        fetch: fake.fetch,
        clock: () => new Date(NOW),
        timeoutMs: 50,
        shareReads,
        readBackGapMs: 0,
      });
      const prepared = await venue.prepare(account, ownerSigner, {
        kind: 'cancel_order',
        symbol: 'ETH-PERP',
        clientOrderKey: 'order:test-user:desk:1',
      });
      fake.exchange.push(ok({ type: 'cancel', data: { statuses: ['success'] } }));
      const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
      if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted cancel, got ${JSON.stringify(outcome)}`);
      expect(outcome.order?.status, `shareReads ${shareReads}`).toBe('canceled');
      expect(outcome.venueRef).toBe('77');
      expect(reads, `shareReads ${shareReads}: read until the venue's record caught up, no further`).toBe(3);
    }
  });
});

describe('a placed order is read back until the venue record shows what its answer named (#11528)', () => {
  const lagged = (fake: Fake, answers: readonly ('unknown' | 'open' | 'filled')[]) => {
    const base = fake.info.orderStatus!;
    let reads = 0;
    fake.info.orderStatus = (b) => {
      const at = answers[Math.min(reads, answers.length - 1)]!;
      reads += 1;
      if (at === 'unknown') return { status: 'unknownOid' };
      const r = base(b) as { order: { status: string; order: { sz: string } } };
      if (at === 'filled') {
        r.order.status = 'filled';
        r.order.order.sz = '0.0';
      }
      return r;
    };
    return () => reads;
  };

  it('answered filled: read again while the record lists nothing or the order open, then the filled order', async () => {
    const fake = fakeVenue();
    const reads = lagged(fake, ['unknown', 'open', 'filled']);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ filled: { totalSz: '0.5', avgPx: '2000', oid: 77, cloid: prepared.venueClientOrderId } }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted order, got ${JSON.stringify(outcome)}`);
    expect(outcome.order?.status).toBe('filled');
    expect(outcome.venueRef).toBe('77');
    expect(reads(), 'read until the record caught up, no further').toBe(3);
  });

  it('answered resting: an open record is the answer, read once', async () => {
    const fake = fakeVenue();
    const reads = lagged(fake, ['open']);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ resting: { oid: 77, cloid: prepared.venueClientOrderId } }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted order, got ${JSON.stringify(outcome)}`);
    expect(outcome.order?.status).toBe('open');
    expect(reads()).toBe(1);
  });

  it('a record that never catches up stops after its read-backs: accepted, the detail left to the next read', async () => {
    const fake = fakeVenue();
    const reads = lagged(fake, ['unknown']);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ filled: { totalSz: '0.5', avgPx: '2000', oid: 77, cloid: prepared.venueClientOrderId } }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted order, got ${JSON.stringify(outcome)}`);
    expect(outcome.order).toBeNull();
    expect(outcome.venueRef).toBe('77');
    expect(reads()).toBe(7);
  });

  it('answered filled, the record still open after every read-back: no order is handed back, never "Open" after a fill', async () => {
    const fake = fakeVenue();
    const reads = lagged(fake, ['open']);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ filled: { totalSz: '0.5', avgPx: '2000', oid: 77, cloid: prepared.venueClientOrderId } }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected an accepted order, got ${JSON.stringify(outcome)}`);
    expect(outcome.order).toBeNull();
    expect(reads()).toBe(7);
  });
});

describe('reads: the venue record, decimal strings to scaled bigints', () => {
  it('balances: spot free is total less hold; the perp account apart, as the venue reports it', async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '1000.5' },
      withdrawable: '800.25',
      assetPositions: [],
      time: NOW,
    });
    fake.info.spotClearinghouseState = () => ({ balances: [{ coin: 'USDC', token: 0, total: '50.1', hold: '10', entryNtl: '0' }] });
    const b = await venueWith(fake).balances(account);
    expect(b.value).toEqual([
      { asset: 'USDC', free: a('40.1'), locked: a('10'), total: a('50.1') },
      { asset: PERP_COLLATERAL_ASSET, free: a('800.25'), locked: a('200.25'), total: a('1000.5') },
    ]);
    expect(b.asOf.getTime()).toBe(NOW);
    const markets = (await venueWith(fake).markets(null)).value;
    expect(markets.some((m) => m.kind === 'perpetual') && markets.some((m) => m.kind === 'spot')).toBe(true);
    for (const m of markets) {
      if (m.kind === 'spot') expect(m.marginBalance).toBeNull();
      else expect(b.value.filter((row) => row.asset === m.marginBalance).map((row) => row.free)).toEqual([a('800.25')]);
    }
  });

  // Catches: a unified or portfolio-margin account's perp read listed again as USDC-PERP beside its spot USDC, so Assets
  // counts the same dollars twice; the types and schemas take both rows as valid and no other case sets a mode.
  it('balances (#14919): a unified account holds one USDC balance, never its perp read beside it; standard keeps both', async () => {
    const recorded = JSON.parse(readFileSync(new URL('./fixtures/liquidation-positions.json', import.meta.url), 'utf8')) as {
      accounts: { userAbstraction: string; clearinghouseState: unknown; spotClearinghouseState: unknown }[];
    };
    const unified = recorded.accounts.find((held) => held.userAbstraction === 'unifiedAccount')!;
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => unified.clearinghouseState as never;
    fake.info.spotClearinghouseState = () => unified.spotClearinghouseState as never;
    for (const reported of ['unifiedAccount', 'portfolioMargin']) {
      fake.info.userAbstraction = () => reported;
      expect((await venueWith(fake).balances(account)).value).toEqual([
        {
          asset: 'USDC',
          free: a('8158475.2284826'),
          locked: a('39852.779196'),
          total: a('8198328.0076786'),
          marginFor: { amount: a('39852.779196'), positions: expect.any(Array) },
        },
      ]);
    }
    fake.info.userAbstraction = () => 'default';
    expect((await venueWith(fake).balances(account)).value.map((row) => [row.asset, row.total])).toEqual([
      ['USDC', a('8198328.0076786')],
      [PERP_COLLATERAL_ASSET, a('39846.626755')],
    ]);
  });

  // Catches: a tenth of the account taken for the whole of it where one balance backs everything; both figures are valid amounts.
  it('accountSummary: what the whole account is worth stands apart where the futures side holds only a part of it', async () => {
    const recorded = JSON.parse(readFileSync(new URL('./fixtures/liquidation-positions.json', import.meta.url), 'utf8')) as {
      accounts: { userAbstraction: string; clearinghouseState: unknown; spotClearinghouseState: unknown }[];
    };
    const wholeOf = async (held: (typeof recorded.accounts)[number], reported = held.userAbstraction) => {
      const fake = fakeVenue();
      fake.info.clearinghouseState = () => held.clearinghouseState as never;
      fake.info.spotClearinghouseState = () => held.spotClearinghouseState as never;
      fake.info.userAbstraction = () => reported;
      const { equity, whole } = (await venueWith(fake).accountSummary(account)).value;
      return { equity, whole };
    };
    const unified = recorded.accounts[4]!;
    expect(await wholeOf(unified)).toEqual({ equity: a('128.665817'), whole: { known: true, value: a('1083.860182') } });
    expect((await wholeOf(unified, 'portfolioMargin')).whole).toEqual({ known: false });
    expect(await wholeOf(recorded.accounts[3]!)).toEqual({ equity: a('6187.520981'), whole: undefined });
  });

  // Catches: a lock with no word of the position that holds it (#16668).
  it('balances: the lock names the positions behind it and a tenth of their value when that is more', async () => {
    const position = (coin: string, szi: string, marginUsed: string, positionValue: string) => ({
      type: 'oneWay',
      position: { coin, szi, marginUsed, positionValue, unrealizedPnl: '0', entryPx: '1', leverage: { type: 'cross', value: 40 } },
    });
    const state = (accountValue: string, withdrawable: string, ...assetPositions: unknown[]) =>
      ({ marginSummary: { accountValue }, withdrawable, assetPositions, time: NOW }) as never;
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => state('25', '20', position('BTC', '-0.0005', '1.25', '50'));
    fake.info.spotClearinghouseState = () => ({ balances: [{ coin: 'USDC', token: 0, total: '60', hold: '9', entryNtl: '0' }] });
    const btc = { symbol: 'BTC-PERP', side: 'short', margin: a('1.25') };
    fake.info.userAbstraction = () => 'default';
    expect((await venueWith(fake).balances(account)).value).toEqual([
      { asset: 'USDC', free: a('51'), locked: a('9'), total: a('60') },
      { asset: PERP_COLLATERAL_ASSET, free: a('20'), locked: a('5'), total: a('25'), marginFor: { amount: a('5'), positions: [btc] } },
    ]);
    fake.info.userAbstraction = () => 'unifiedAccount';
    expect((await venueWith(fake).balances(account)).value).toEqual([
      { asset: 'USDC', free: a('51'), locked: a('9'), total: a('60'), marginFor: { amount: a('5'), positions: [btc] } },
    ]);
  });

  it("balances: an empty perp account is listed at zero, the venue's answer, so its margin never reads as unread (#13861)", async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({ marginSummary: { accountValue: '0.0' }, withdrawable: '0.0', assetPositions: [], time: NOW });
    fake.info.spotClearinghouseState = () => ({ balances: [] });
    const b = await venueWith(fake).balances(account);
    expect(b.value).toEqual([{ asset: PERP_COLLATERAL_ASSET, free: a('0'), locked: a('0'), total: a('0') }]);
  });

  it('accountSummary: the perp account value, the margin its positions hold and the cross maintenance, as the venue reports them', async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '1000.5', totalMarginUsed: '800.4' },
      crossMarginSummary: { accountValue: '900.5' },
      crossMaintenanceMarginUsed: '100.05',
      withdrawable: '200.1',
      assetPositions: [],
      time: NOW,
    });
    fake.info.userAbstraction = () => 'default';
    const s = await venueWith(fake).accountSummary(account);
    expect(s.value).toEqual({
      asset: PERP_COLLATERAL_ASSET,
      equity: a('1000.5'),
      free: a('200.1'),
      withdrawable: a('200.1'),
      usedMargin: a('800.4'),
      maintenanceMargin: a('100.05'),
      marginRatio: { known: true, value: a('0.1') },
      crossAvailable: { known: true, value: a('800.45') },
    });
    expect(s.asOf.getTime()).toBe(NOW);
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '0', totalMarginUsed: '0' },
      crossMaintenanceMarginUsed: '0',
      withdrawable: '0',
      assetPositions: [],
    });
    expect((await venueWith(fake).accountSummary(account)).value.marginRatio).toEqual({ known: false });
  });

  it("accountHistory (#11991): a recorded testnet portfolio answer reads as the perp account's value and P&L, oldest first", async () => {
    const recorded = JSON.parse(readFileSync(new URL('./fixtures/portfolio-account.json', import.meta.url), 'utf8')) as {
      calls: {
        request: { type: string };
        answer: [string, { accountValueHistory: [number, string][]; pnlHistory: [number, string][] }][];
      }[];
    };
    const answer = recorded.calls[0]!.answer;
    const fake = fakeVenue();
    fake.info.portfolio = (body) => {
      expect(body.user).toBe(OWNER);
      return answer;
    };
    const venue = venueWith(fake);
    const all = (await venue.accountHistory(account, 'all')).value;
    const perpAll = answer.find(([k]) => k === 'perpAllTime')![1];
    expect(all.range).toBe('all');
    expect(all.asset).toBe(PERP_COLLATERAL_ASSET);
    if (!all.accountValue.known || !all.pnl.known) throw new Error('the recorded answer publishes both series');
    expect(all.accountValue.value).toHaveLength(perpAll.accountValueHistory.length);
    expect(all.pnl.value).toHaveLength(perpAll.pnlHistory.length);
    expect(all.accountValue.value[0]).toEqual({ at: new Date(1761771600027), value: a('0') });
    expect(all.accountValue.value.at(-1)).toEqual({ at: new Date(1796094042145), value: a('1769.417') });
    expect(all.pnl.value.at(-1)).toEqual({ at: new Date(1796094042145), value: a('-13240.583') });
    for (const s of [all.accountValue.value, all.pnl.value])
      for (let i = 1; i < s.length; i++) expect(s[i]!.at.getTime()).toBeGreaterThanOrEqual(s[i - 1]!.at.getTime());
    for (const [range, key] of [
      ['day', 'perpDay'],
      ['week', 'perpWeek'],
      ['month', 'perpMonth'],
    ] as const) {
      const h = (await venue.accountHistory(account, range)).value;
      const raw = answer.find(([k]) => k === key)![1];
      expect(h.accountValue).toMatchObject({ known: true, value: expect.any(Array) });
      expect(h.accountValue.known && h.accountValue.value.length).toBe(raw.accountValueHistory.length);
      expect(h.pnl.known && h.pnl.value.length).toBe(raw.pnlHistory.length);
    }
    fake.info.portfolio = () => answer.filter(([k]) => k !== 'perpDay');
    expect((await venueWith(fake).accountHistory(account, 'day')).value).toMatchObject({
      accountValue: { known: false },
      pnl: { known: false },
    });
    fake.info.portfolio = () => [['perpDay', { accountValueHistory: [[NOW, 12.5]], pnlHistory: [] }]];
    await expect(venueWith(fake).accountHistory(account, 'day')).rejects.toThrow();
  });

  it('a JSON number where money belongs is refused, never read as a float', async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({ marginSummary: { accountValue: 1000.5 }, withdrawable: '1', assetPositions: [] });
    fake.info.spotClearinghouseState = () => ({ balances: [] });
    await expect(venueWith(fake).balances(account)).rejects.toThrow(/not a string/);
  });

  it('an unknown cloid is a confirmed miss; the venue status words map, an unknown word is loud', async () => {
    const fake = fakeVenue();
    fake.info.orderStatus = () => ({ status: 'unknownOid' });
    expect((await venueWith(fake).orderByClientId(account, '0x' + '0'.repeat(32))).value).toBeNull();
    expect(mapOrderStatus('marginCanceled')).toBe('canceled');
    expect(mapOrderStatus('perpMarginRejected')).toBe('rejected');
    expect(mapOrderStatus('triggered')).toBe('open');
    expect(() => mapOrderStatus('somethingNew')).toThrow();
  });

  // Catches: an end the venue explains shown as "Not recorded" (#16771), or a filled sibling passed on as `linked`, which silences the
  // warning that an open position lost its stop; a status is a plain word to the types.
  it.each<[string, 'canceled' | 'rejected', string | null]>([
    ['canceled', 'canceled', null],
    ['rejected', 'rejected', null],
    ['vaultWithdrawalCanceled', 'canceled', null],
    ['marginCanceled', 'canceled', 'margin'],
    ['openInterestCapCanceled', 'canceled', 'open_interest_cap'],
    ['selfTradeCanceled', 'canceled', 'self_trade'],
    ['reduceOnlyCanceled', 'canceled', 'reduce_only'],
    ['siblingFilledCanceled', 'canceled', 'sibling_filled'],
    ['delistedCanceled', 'canceled', 'delisted'],
    ['liquidatedCanceled', 'canceled', 'liquidated'],
    ['scheduledCancel', 'canceled', 'scheduled_cancel'],
    ['tickRejected', 'rejected', 'price_step'],
    ['minTradeNtlRejected', 'rejected', 'below_minimum'],
    ['perpMarginRejected', 'rejected', 'margin'],
    ['reduceOnlyRejected', 'rejected', 'reduce_only'],
    ['badAloPxRejected', 'rejected', 'post_only'],
    ['iocCancelRejected', 'rejected', 'no_liquidity'],
    ['badTriggerPxRejected', 'rejected', 'trigger_price'],
    ['marketOrderNoLiquidityRejected', 'rejected', 'no_liquidity'],
    ['positionIncreaseAtOpenInterestCapRejected', 'rejected', 'open_interest_cap'],
    ['positionFlipAtOpenInterestCapRejected', 'rejected', 'open_interest_cap'],
    ['tooAggressiveAtOpenInterestCapRejected', 'rejected', 'open_interest_cap'],
    ['openInterestIncreaseRejected', 'rejected', 'open_interest_cap'],
    ['insufficientSpotBalanceRejected', 'rejected', 'spot_balance'],
    ['oracleRejected', 'rejected', 'far_from_oracle'],
    ['perpMaxPositionRejected', 'rejected', 'position_limit'],
  ])('passes on why the venue ended an order as %s (J-derivatives-04 #7)', (venueStatus, status, reason) => {
    expect(mapOrderStatus(venueStatus)).toBe(status);
    expect(withCancelReason({ cancelReason: null }, venueStatus).cancelReason).toBe(reason);
  });

  it('order history: every state the venue reports, newest placed first, with when it was placed (J-cex-spot-06 #1)', async () => {
    const fake = fakeVenue();
    const order = (oid: number, sz: string, origSz: string, timestamp: number) => ({
      coin: 'ETH',
      side: 'B',
      limitPx: '2000',
      sz,
      origSz,
      oid,
      cloid: `0x${String(oid).padStart(32, '0')}`,
      tif: 'Gtc',
      orderType: 'Limit',
      reduceOnly: false,
      timestamp,
    });
    fake.info.historicalOrders = () => [
      { order: order(1, '0', '0.5', NOW - 3000), status: 'filled', statusTimestamp: NOW - 2000 },
      { order: order(3, '0.3', '0.5', NOW - 1000), status: 'open', statusTimestamp: NOW - 1000 },
      { order: order(2, '0.5', '0.5', NOW - 2000), status: 'canceled', statusTimestamp: NOW - 1500 },
    ];
    const history = (await venueWith(fake).orderHistory(account)).value;
    expect(fake.infoTypes).toContain('historicalOrders');
    expect(history.map((r) => [r.order.venueOrderId, r.order.status, r.order.filled, r.placedAt.getTime()])).toEqual([
      ['3', 'partially_filled', parseAmount('0.2'), NOW - 1000],
      ['2', 'canceled', ZERO, NOW - 2000],
      ['1', 'filled', parseAmount('0.5'), NOW - 3000],
    ]);
    expect(history[1]!.order.locked).toBe(ZERO);
    expect(history.every((r) => r.order.origin === 'user')).toBe(true);
  });

  it('order history maps trigger and liquidation orders to their origin (J-derivatives-04 #2)', async () => {
    const fake = fakeVenue();
    const base = {
      coin: 'ETH',
      side: 'A',
      limitPx: '2900',
      sz: '0',
      origSz: '0.1',
      tif: 'Ioc',
      reduceOnly: true,
      timestamp: NOW,
    };
    fake.info.historicalOrders = () => [
      {
        order: { ...base, oid: 11, cloid: `0x${'1'.repeat(32)}`, orderType: 'Stop Market', isTrigger: true },
        status: 'filled',
        statusTimestamp: NOW,
      },
      {
        order: { ...base, oid: 12, cloid: `0x${'2'.repeat(32)}`, orderType: 'Take Profit Market', isTrigger: true },
        status: 'filled',
        statusTimestamp: NOW,
      },
      {
        order: { ...base, oid: 13, cloid: `0x${'3'.repeat(32)}`, orderType: 'Liquidation', isLiquidation: true },
        status: 'filled',
        statusTimestamp: NOW,
      },
    ];
    const history = (await venueWith(fake).orderHistory(account)).value;
    expect(history.map((r) => [r.order.venueOrderId, r.order.origin])).toEqual([
      ['11', 'stop'],
      ['12', 'take_profit'],
      ['13', 'liquidation'],
    ]);
  });

  it('#13555: a stop that fired keeps its trigger price and the time it was placed, as its earlier entries state them', async () => {
    const fake = fakeVenue();
    const common = { coin: 'ETH', side: 'A', oid: 21, origSz: '0.5', reduceOnly: true, orderType: 'Stop Market' };
    const waiting = {
      ...common,
      limitPx: '1510',
      sz: '0.5',
      timestamp: NOW - 5000,
      triggerCondition: 'Price below 1517.6',
      isTrigger: true,
      triggerPx: '1517.6',
      tif: null,
    };
    const fired = {
      ...common,
      limitPx: '1365.8',
      sz: '0.0',
      timestamp: NOW,
      triggerCondition: 'Triggered',
      isTrigger: false,
      triggerPx: '0.0',
      tif: 'Gtc',
    };
    fake.info.historicalOrders = () => [
      { order: fired, status: 'filled', statusTimestamp: NOW },
      { order: waiting, status: 'triggered', statusTimestamp: NOW },
      { order: waiting, status: 'open', statusTimestamp: NOW - 5000 },
    ];
    const history = (await venueWith(fake).orderHistory(account)).value;
    expect(history).toHaveLength(1);
    expect(history[0]!.order).toMatchObject({
      status: 'filled',
      origin: 'stop',
      trigger: { price: a('1517.6'), role: 'stop_loss', state: 'triggered', triggeredAt: new Date(NOW) },
    });
    expect(history[0]!.placedAt).toEqual(new Date(NOW - 5000));
    const triggered = { ...waiting, timestamp: NOW - 1000 };
    fake.info.historicalOrders = () => [
      { order: waiting, status: 'open', statusTimestamp: NOW - 5000 },
      { order: triggered, status: 'triggered', statusTimestamp: NOW },
      { order: fired, status: 'filled', statusTimestamp: NOW },
    ];
    const oldestFirst = (await venueWith(fake).orderHistory(account)).value;
    expect(oldestFirst[0]!.placedAt).toEqual(new Date(NOW - 5000));
    fake.info.historicalOrders = () => [
      { order: { ...fired, timestamp: NOW - 1000 }, status: 'filled', statusTimestamp: NOW },
      { order: waiting, status: 'open', statusTimestamp: NOW - 5000 },
    ];
    const unsaid = (await venueWith(fake).orderHistory(account)).value;
    expect(unsaid[0]!.order.trigger?.triggeredAt, 'without its "triggered" entry, the time the fired order was made').toEqual(
      new Date(NOW - 1000),
    );
  });

  it('#13299: a stop the venue reports "triggered" reads back as triggered, not waiting, by its id and in its history', async () => {
    const fake = fakeVenue();
    const cloid = `0x${'c'.repeat(32)}`;
    const resting = {
      coin: 'ETH',
      side: 'A',
      limitPx: '1620',
      sz: '0.5',
      origSz: '0.5',
      oid: 21,
      cloid,
      tif: null,
      orderType: 'Stop Market',
      reduceOnly: true,
      isTrigger: true,
      triggerPx: '1800',
      triggerCondition: 'Price below 1800',
      timestamp: NOW - 1000,
    };
    fake.info.orderStatus = () => ({ status: 'order', order: { status: 'triggered', statusTimestamp: NOW, order: resting } });
    const o = (await venueWith(fake).orderByClientId(account, cloid)).value!;
    expect(o.status).toBe('open');
    expect(o.trigger?.state).toBe('triggered');
    fake.info.historicalOrders = () => [
      { order: resting, status: 'triggered', statusTimestamp: NOW },
      { order: resting, status: 'open', statusTimestamp: NOW - 1000 },
    ];
    const history = (await venueWith(fake).orderHistory(account)).value;
    expect(history[0]!.order.trigger?.state).toBe('triggered');
    fake.info.orderStatus = () => ({ status: 'order', order: { status: 'open', statusTimestamp: NOW, order: resting } });
    expect((await venueWith(fake).orderByClientId(account, cloid)).value!.trigger?.state).toBe('waiting');
  });

  it("#11070: a resting stop reads back with its trigger, as the venue's own open-order record states it", async () => {
    const fake = fakeVenue();
    const common = { coin: 'ETH', side: 'A', sz: '0.5', origSz: '0.5', tif: null, reduceOnly: true, isTrigger: true };
    fake.info.frontendOpenOrders = () => [
      {
        ...common,
        limitPx: '1620',
        oid: 21,
        cloid: `0x${'a'.repeat(32)}`,
        orderType: 'Stop Market',
        triggerPx: '1800',
        triggerCondition: 'Price below 1800',
      },
      {
        ...common,
        limitPx: '2500',
        oid: 22,
        cloid: `0x${'b'.repeat(32)}`,
        orderType: 'Take Profit Limit',
        triggerPx: '2400',
        triggerCondition: 'Price above 2400',
      },
      { coin: 'ETH', side: 'B', limitPx: '1900', sz: '0.1', origSz: '0.1', oid: 23, tif: 'Gtc', orderType: 'Limit', reduceOnly: false },
    ];
    const open = (await venueWith(fake).openOrders(account)).value;
    expect(open.map((o) => [o.venueOrderId, o.type, o.reduceOnly, o.trigger ?? null])).toEqual([
      ['21', 'market', true, { price: a('1800'), source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null }],
      ['22', 'limit', true, { price: a('2400'), source: 'mark', role: 'take_profit', state: 'waiting', triggeredAt: null, failure: null }],
      ['23', 'limit', false, null],
    ]);
    const markets = (await venueWith(fakeVenue()).markets(null)).value;
    expect(markets.find((m) => m.symbol === 'ETH-PERP')!.triggerSources).toEqual(['mark']);
    expect(markets.find((m) => m.symbol === 'PURR-USDC')!.triggerSources).toEqual([]);
  });

  it('open orders: a spot buy holds its notional; a perp order its margin at the account leverage', async () => {
    const fake = fakeVenue();
    fake.info.frontendOpenOrders = () => [
      { coin: 'PURR/USDC', side: 'B', limitPx: '0.2', sz: '100', origSz: '100', oid: 1, tif: 'Gtc', orderType: 'Limit', reduceOnly: false },
      {
        coin: 'ETH',
        side: 'A',
        limitPx: '2000',
        sz: '0.5',
        origSz: '1',
        oid: 2,
        cloid: '0xABC',
        tif: 'Alo',
        orderType: 'Limit',
        reduceOnly: false,
      },
      { coin: 'ETH', side: 'B', limitPx: '1900', sz: '0.1', origSz: '0.1', oid: 3, tif: 'Gtc', orderType: 'Limit', reduceOnly: true },
    ];
    const open = (await venueWith(fake).openOrders(account)).value;
    expect(open.map((o) => [o.symbol, o.status, o.locked, o.lockedAsset, o.timeInForce])).toEqual([
      ['PURR-USDC', 'open', a('20'), 'USDC', 'GTC'],
      ['ETH-PERP', 'partially_filled', a('100'), PERP_COLLATERAL_ASSET, 'ALO'],
      ['ETH-PERP', 'open', ZERO, PERP_COLLATERAL_ASSET, 'GTC'],
    ]);
    expect(open[1]!.venueClientOrderId).toBe('0xabc');
    expect(open[0]!.venueClientOrderId).toBeNull();
  });

  it('fills: the builder fee is its own line, realised result only on a closing perp fill', async () => {
    const fake = fakeVenue();
    fake.info.userFillsByTime = () => [
      {
        coin: 'ETH',
        px: '2000',
        sz: '0.5',
        side: 'B',
        time: NOW,
        dir: 'Open Long',
        startPosition: '-0.0',
        closedPnl: '0.0',
        oid: 2,
        crossed: true,
        fee: '0.4',
        builderFee: '0.05',
        tid: 9001,
        feeToken: 'USDC',
        cloid: '0xAA',
      },
      {
        coin: 'ETH',
        px: '2100',
        sz: '0.5',
        side: 'A',
        time: NOW + 1,
        dir: 'Close Long',
        startPosition: '0.5',
        closedPnl: '50.0',
        oid: 3,
        crossed: false,
        fee: '0.1',
        tid: 9002,
        feeToken: 'USDC',
      },
    ];
    const fills = (await venueWith(fake).fills(account, new Date(NOW))).value;
    expect(fills.map((f) => [f.fillId, f.role, f.venueFee, f.builderFee, f.realisedPnl, f.venueClientOrderId])).toEqual([
      [`${NOW}:ETH:9001`, 'taker', a('0.35'), a('0.05'), null, '0xaa'],
      [`${NOW + 1}:ETH:9002`, 'maker', a('0.1'), ZERO, a('50'), null],
    ]);
    expect(fills.map((f) => f.positionBefore)).toEqual([ZERO, a('0.5')]);
  });

  it("liquidations: the account's own liquidation fills, one liquidation per venue order with each fill a part; a counterparty's fill is left out (#14473)", async () => {
    const fake = fakeVenue();
    const fill = (over: Record<string, unknown>) => ({
      coin: 'ETH',
      px: '1800',
      sz: '0.2',
      side: 'A',
      time: NOW,
      dir: 'Close Long',
      startPosition: '0.5',
      closedPnl: '-40.0',
      oid: 77,
      crossed: true,
      fee: '0.18',
      tid: 501,
      feeToken: 'USDC',
      liquidation: { liquidatedUser: OWNER, markPx: '1801', method: 'market' },
      ...over,
    });
    fake.info.userFillsByTime = () => [
      fill({ time: NOW + 5, px: '1795', sz: '0.3', startPosition: '0.3', fee: '0.27', tid: 502 }),
      fill({}),
      fill({ oid: 78, tid: 503, time: NOW + 9, liquidation: undefined }),
      fill({
        oid: 79,
        tid: 504,
        side: 'B',
        dir: 'Open Long',
        startPosition: '0.0',
        liquidation: { liquidatedUser: '0x00000000000000000000000000000000000000b2', markPx: '1801', method: 'market' },
      }),
      fill({
        coin: 'BTC',
        oid: 80,
        tid: 505,
        time: NOW + 20,
        side: 'B',
        dir: 'Close Short',
        startPosition: '-0.01',
        px: '70000',
        sz: '0.01',
        fee: '0',
        liquidation: { markPx: '70010', method: 'backstop' },
      }),
    ];
    const liquidations = (await venueWith(fake).liquidations(account, new Date(NOW))).value;
    expect(liquidations.map((l) => [l.liquidationId, l.symbol, l.side, l.state, l.startedAt.getTime()])).toEqual([
      ['77', 'ETH-PERP', 'long', 'done', NOW],
      ['80', 'BTC-PERP', 'short', 'done', NOW + 20],
    ]);
    expect(liquidations[0]!.parts).toEqual([
      { partId: `${NOW}:ETH:501`, size: a('0.2'), price: a('1800'), fee: a('0.18'), feeAsset: 'USDC', liquidatedAt: new Date(NOW) },
      { partId: `${NOW + 5}:ETH:502`, size: a('0.3'), price: a('1795'), fee: a('0.27'), feeAsset: 'USDC', liquidatedAt: new Date(NOW + 5) },
    ]);
    expect(liquidations[1]!.parts.map((p) => [p.partId, p.fee])).toEqual([[`${NOW + 20}:BTC:505`, ZERO]]);
  });

  it('liquidations is offered: the simulator in the beta venue mode answers it too (#14473)', () => {
    expect(HYPERLIQUID_NOT_OFFERED.reads).not.toContain('liquidations');
  });

  it("liquidation status: the venue's latest liquidation on the market, its price and fee rules in its own words (#14493)", async () => {
    const fake = fakeVenue();
    const fill = (tid: number, time: number, coin: string, oid: number) => ({
      coin,
      px: '1800',
      sz: '0.2',
      side: 'A',
      time,
      dir: 'Close Long',
      startPosition: '0.2',
      closedPnl: '-40',
      oid,
      crossed: true,
      fee: '0.18',
      tid,
      feeToken: 'USDC',
      liquidation: { liquidatedUser: OWNER, markPx: '1801', method: 'market' },
    });
    let fills: Record<string, unknown>[] = [];
    fake.info.userFillsByTime = () => fills;
    const venue: UserVenue = venueWith(fake);
    const status = async (symbol: string) => {
      if (!venue.liquidationStatus) throw new Error('the adapter must read liquidation status');
      return (await venue.liquidationStatus(account, symbol)).value;
    };
    expect(await status('ETH-PERP')).toEqual({
      symbol: 'ETH-PERP',
      state: 'none',
      liquidationId: null,
      priceRule: expect.stringContaining('"Liquidations use the mark price'),
      feeRule: expect.stringContaining('"Unlike CEXs there is no clearance fee on liquidations."'),
    });
    fills = [fill(1, NOW + 1, 'ETH', 60), fill(2, NOW + 2, 'ETH', 61), fill(3, NOW + 3, 'BTC', 62)];
    expect(await status('ETH-PERP')).toMatchObject({ state: 'done', liquidationId: '61' });
    expect(await status('BTC-PERP')).toMatchObject({ state: 'done', liquidationId: '62' });
    await expect(status('PURR-USDC')).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  });

  it('insurance fund and ADL rules: Hyperliquid publishes no fund, and its ADL rules carry a version of their own words (#14493)', async () => {
    const venue: UserVenue = venueWith(fakeVenue());
    if (!venue.insuranceFund || !venue.adlRules) throw new Error('the adapter must read the fund and the ADL rules');
    expect((await venue.insuranceFund()).value).toEqual({ known: false });
    const rules = (await venue.adlRules()).value;
    expect(rules?.text).toContain('"Auto-deleveraging strictly ensures that the platform stays solvent."');
    expect(rules?.version).toMatch(/^hyperliquid-adl-[0-9a-f]{12}$/);
    expect((await venue.adlRules()).value?.version).toBe(rules?.version);
  });

  it('funding payments: each userFunding period as the venue booked it, its side from the signed size, no mark (#12905)', async () => {
    const fake = fakeVenue();
    const asked: Record<string, unknown>[] = [];
    const zeroHash = `0x${'0'.repeat(64)}`;
    fake.info.userFunding = (b) => {
      asked.push(b);
      return [
        { time: NOW - 1, hash: zeroHash, delta: { type: 'funding', coin: 'BTC', usdc: '-9', szi: '1', fundingRate: '0.0001' } },
        {
          time: NOW + 3_600_000,
          hash: zeroHash,
          delta: { type: 'funding', coin: 'ETH', usdc: '0.25', szi: '-0.5', fundingRate: '0.0000125', nSamples: null },
        },
        { time: NOW, hash: zeroHash, delta: { type: 'funding', coin: 'BTC', usdc: '-1.5', szi: '0.01', fundingRate: '0.00005' } },
        { time: NOW, hash: zeroHash, delta: { type: 'funding', coin: 'ETH', usdc: '0.1', szi: '-0.5', fundingRate: '-0.00001' } },
      ];
    };
    const payments = await fundingRead(fake, new Date(NOW));
    expect(asked).toEqual([{ type: 'userFunding', user: OWNER, startTime: NOW }]);
    expect(payments).toEqual([
      {
        paymentId: `${NOW}:BTC`,
        symbol: 'BTC-PERP',
        side: 'long',
        size: a('0.01'),
        markPrice: null,
        rate: a('0.00005'),
        amount: a('-1.5'),
        asset: PERP_COLLATERAL_ASSET,
        periodAt: new Date(NOW),
      },
      {
        paymentId: `${NOW}:ETH`,
        symbol: 'ETH-PERP',
        side: 'short',
        size: a('0.5'),
        markPrice: null,
        rate: a('-0.00001'),
        amount: a('0.1'),
        asset: PERP_COLLATERAL_ASSET,
        periodAt: new Date(NOW),
      },
      {
        paymentId: `${NOW + 3_600_000}:ETH`,
        symbol: 'ETH-PERP',
        side: 'short',
        size: a('0.5'),
        markPrice: null,
        rate: a('0.0000125'),
        amount: a('0.25'),
        asset: PERP_COLLATERAL_ASSET,
        periodAt: new Date(NOW + 3_600_000),
      },
    ]);
  });

  it('funding payments page past the venue cap from the last period read, each payment once', async () => {
    const fake = fakeVenue();
    const entry = (i: number) => ({
      time: NOW + i * 3_600_000,
      hash: '0x0',
      delta: { type: 'funding', coin: 'ETH', usdc: '-0.01', szi: '1', fundingRate: '0.00001' },
    });
    const all = Array.from({ length: VENUE_FUNDING_CAP + 20 }, (_, i) => entry(i));
    const starts: number[] = [];
    fake.info.userFunding = (b) => {
      starts.push(Number(b.startTime));
      return all.filter((e) => e.time >= Number(b.startTime)).slice(0, VENUE_FUNDING_CAP);
    };
    const payments = await fundingRead(fake, new Date(NOW));
    expect(payments.length).toBe(VENUE_FUNDING_CAP + 20);
    expect(new Set(payments.map((p) => p.paymentId)).size).toBe(VENUE_FUNDING_CAP + 20);
    expect(starts).toEqual([NOW, NOW + (VENUE_FUNDING_CAP - 1) * 3_600_000]);
  });

  it('positions: the venue mark price, margin posted (an isolated marginUsed less its result) and liquidation price, none where the venue gives none, or "not known"', async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '0' },
      withdrawable: '0',
      time: NOW,
      assetPositions: [
        {
          position: {
            coin: 'ETH',
            szi: '-0.5',
            entryPx: '2000',
            positionValue: '1005',
            unrealizedPnl: '-5',
            marginUsed: '100',
            liquidationPx: null,
            leverage: { type: 'isolated', value: 10 },
          },
        },
      ],
    });
    const [p] = (await venueWith(fake).positions(account)).value;
    expect(p).toEqual({
      symbol: 'ETH-PERP',
      side: 'short',
      size: a('0.5'),
      entryPrice: a('2000'),
      markPrice: a('2010'),
      unrealisedPnl: a('-5'),
      marginMode: 'isolated',
      margin: a('105'),
      leverageBps: 100_000,
      liquidationPrice: { known: false, none: true },
    });
    const answer = fake.info.clearinghouseState!({}) as { assetPositions: { position: Record<string, unknown> }[] };
    delete answer.assetPositions[0]!.position.liquidationPx;
    fake.info.clearinghouseState = () => answer;
    expect((await venueWith(fake).positions(account)).value[0]!.liquidationPrice).toEqual({ known: false });
  });

  // The bridge's own test token on the network it pays on: the token its deposits take.
  const BRIDGE_PAYS = {
    chainId: 421614,
    network: 'Arbitrum Sepolia',
    token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
    tokenDecimals: 6,
  };

  // Catches: a paid withdrawal read as not found, or another one taken for it; the venue's answer is untyped JSON, so only its recorded shape shows the nonce is the signed one times 1000.
  it('a withdrawal the bridge paid, by the exact nonce it was signed with and its payout transaction; a miss is null', async () => {
    const fake = fakeVenue();
    const payout = `0x${'0b'.repeat(32)}`;
    fake.info.userNonFundingLedgerUpdates = () => [
      { time: NOW + 5, hash: '0x01', delta: { type: 'deposit', usdc: '100' } },
      { time: NOW + 8, hash: `0x${'0a'.repeat(32)}`, delta: { type: 'withdraw', usdc: '12.5', nonce: NOW * 1000 + 1, fee: '1' } },
      { time: NOW + 9, hash: payout, delta: { type: 'withdraw', usdc: '12.5', nonce: NOW * 1000, fee: '1' } },
    ];
    const venue = venueWith(fake);
    const w = (await venue.withdrawal(account, String(NOW))).value;
    expect(w).toEqual({
      nonce: String(NOW),
      asset: PERP_COLLATERAL_ASSET,
      amount: a('13.5'),
      destination: null,
      status: 'done',
      fee: { known: false },
      networkFee: { known: true, value: a('1') },
      txHash: payout,
      requestedAt: new Date(NOW),
      arrivesOn: BRIDGE_PAYS,
      arrivalSeconds: 300,
    });
    expect((await venue.withdrawal(account, String(NOW + 1))).value).toBeNull();
  });

  it('J-cex-spot-10 #2: withdrawal terms carry the $1 the venue docs say is taken from what arrives and the 5 minutes, the fee on top not known, never 0; another asset is refused', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    for (const asset of ['USDC', PERP_COLLATERAL_ASSET]) {
      expect((await venue.withdrawalTerms(asset)).value).toEqual({
        asset,
        fee: { known: false },
        networkFee: { known: true, value: a('1') },
        arrivalSeconds: 300,
        arrivesOn: BRIDGE_PAYS,
      });
    }
    await expect(venue.withdrawalTerms('BTC')).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  });

  it('builder approval in tenths of a bp, agents with their expiry, leverage from the venue', async () => {
    const venue = venueWith(fakeVenue());
    expect((await venue.builderFeeApproval(account, BUILDER)).value).toBe(a('1'));
    expect((await venue.agents(account)).value).toEqual([{ address: AGENT, name: 'TEST bot', validUntil: new Date(NOW + 86_400_000) }]);
    expect((await venue.leverage(account, 'ETH-PERP')).value).toEqual({ symbol: 'ETH-PERP', leverageBps: 100_000, marginMode: 'cross' });
  });

  it('a read that cannot reach the venue is venue_down', async () => {
    const fake = fakeVenue();
    fake.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await refusedWith(venueWith(fake).markets(null), 'venue_down');
  });

  it('markets: lot and tick from szDecimals, fees "not known" without an account', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => ({ userCrossRate: '0.00035', userAddRate: '0.0001' });
    const venue = venueWith(fake);
    const anon = (await venue.markets(null)).value;
    const eth = anon.find((m) => m.symbol === 'ETH-PERP')!;
    expect([eth.lotSize, eth.tickSize, eth.maxLeverageBps, eth.takerFeeBps]).toEqual([a('0.0001'), a('0.01'), 250_000, { known: false }]);
    expect(anon.find((m) => m.symbol === 'ISO-PERP')!.marginModes).toEqual(['isolated']);
    const mine = (await venue.markets(account)).value.find((m) => m.symbol === 'ETH-PERP')!;
    expect([mine.takerFeeBps, mine.makerFeeBps]).toEqual([
      { known: true, value: a('3.5') },
      { known: true, value: a('1') },
    ]);
    expect((await venue.markets(account)).value.find((m) => m.symbol === 'PURR-USDC')!.takerFeeBps).toEqual({ known: false });
    expect(eth.builderFeeCapBps).toEqual({ known: true, value: a('10') });
    expect(anon.find((m) => m.symbol === 'PURR-USDC')!.builderFeeCapBps).toEqual({ known: true, value: a('100') });
    for (const m of anon) {
      expect([m.minOrderNotional, m.priceBandBps, m.maxOpenOrders]).toEqual([a('10'), null, 1000]);
    }
    expect(anon.map((m) => [m.status, m.maxOrderQty, m.maxOrderNotional])).toEqual(anon.map(() => ['trading', null, null]));
  });

  it('a perp the venue flags delisted is not listed at all, so no market it lists is ever drawn trading after delisting', async () => {
    const fake = fakeVenue();
    fake.info.meta = () => ({ universe: [...META.universe, { name: 'OLD', szDecimals: 2, maxLeverage: 3, isDelisted: true }] });
    const listed = (await venueWith(fake).markets(null)).value.map((m) => [m.symbol, m.status]);
    expect(listed).not.toContainEqual(['OLD-PERP', 'trading']);
    expect(listed.map(([s]) => s)).not.toContain('OLD-PERP');
    expect(listed).toContainEqual(['BTC-PERP', 'trading']);
  });

  it('markets: a perp carries the venue contract size, mark and funding; a coin it publishes no funding for, and spot, stay not known', async () => {
    const fake = fakeVenue();
    fake.info.metaAndAssetCtxs = () => [
      META,
      [{ markPx: '62620', funding: '0.0000125' }, { markPx: '2010', funding: '0.00001' }, { markPx: '1' }],
    ];
    const next = NOW + 1_800_000;
    fake.info.predictedFundings = () => [
      [
        'BTC',
        [
          ['BinPerp', { fundingRate: '-0.0002', nextFundingTime: NOW + 7_200_000, fundingIntervalHours: 8 }],
          ['HlPerp', { fundingRate: '0.0000125', nextFundingTime: next, fundingIntervalHours: 1 }],
        ],
      ],
      ['ETH', [['BinPerp', { fundingRate: '0.0001', nextFundingTime: next, fundingIntervalHours: 8 }]]],
    ];
    const list = (await venueWith(fake).markets(null)).value;
    const btc = list.find((m) => m.symbol === 'BTC-PERP')!;
    expect([btc.contractSize, btc.mark]).toEqual([
      { known: true, value: a('1') },
      { known: true, value: a('62620') },
    ]);
    expect(btc.funding).toEqual({ known: true, value: { rate: a('0.0000125'), intervalSeconds: 3600, nextFundingAt: new Date(next) } });
    const eth = list.find((m) => m.symbol === 'ETH-PERP')!;
    expect([eth.mark, eth.funding]).toEqual([{ known: true, value: a('2010') }, { known: false }]);
    const purr = list.find((m) => m.symbol === 'PURR-USDC')!;
    expect([purr.contractSize, purr.mark, purr.funding]).toEqual([{ known: false }, { known: false }, { known: false }]);
  });

  it.each([
    { now: '2026-12-04T15:32:00Z', published: '2026-12-04T15:00:00Z', hours: 1, next: '2026-12-04T16:00:00Z' },
    { now: '2026-12-04T16:00:00Z', published: '2026-12-04T16:00:00Z', hours: 1, next: '2026-12-04T17:00:00Z' },
    { now: '2026-12-04T18:10:00Z', published: '2026-12-04T15:00:00Z', hours: 1, next: '2026-12-04T19:00:00Z' },
    { now: '2026-12-04T17:00:00Z', published: '2026-12-04T16:00:00Z', hours: 8, next: '2026-12-05T00:00:00Z' },
    { now: '2026-12-04T15:32:00Z', published: '2026-12-04T16:00:00Z', hours: 1, next: '2026-12-04T16:00:00Z' },
  ])(
    'markets: at $now a next funding time published as $published, every $hours h, reads $next',
    async ({ now, published, hours, next }) => {
      const fake = fakeVenue();
      fake.info.predictedFundings = () => [
        ['BTC', [['HlPerp', { fundingRate: '0.0000125', nextFundingTime: Date.parse(published), fundingIntervalHours: hours }]]],
      ];
      const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(now) });
      const btc = (await venue.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')!;
      expect(btc.funding).toEqual({
        known: true,
        value: { rate: a('0.0000125'), intervalSeconds: hours * 3600, nextFundingAt: new Date(next) },
      });
    },
  );

  // Catches: the kept list of markets going on after a price moved or a funding time passed; nothing else reads the list twice.
  it('markets: a list nothing has moved in is the same one with a new time, and a moved mark or a passed funding time shows at once', async () => {
    const fake = fakeVenue();
    const clock = { now: Date.parse('2026-12-04T15:59:58Z') };
    let mark = '62620';
    fake.info.metaAndAssetCtxs = () => [META, [{ markPx: mark }, { markPx: '2010' }, { markPx: '1' }]];
    fake.info.predictedFundings = () => [
      ['BTC', [['HlPerp', { fundingRate: '0.0000125', nextFundingTime: Date.parse('2026-12-04T16:00:00Z'), fundingIntervalHours: 1 }]]],
    ];
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(clock.now) });
    const btcOf = (list: readonly UserVenueMarket[]) => list.find((m) => m.symbol === 'BTC-PERP')!;
    const first = await venue.markets(null);
    clock.now += 1_000;
    const second = await venue.markets(null);
    expect(second.value).toBe(first.value);
    expect(second.asOf).toEqual(new Date(clock.now));
    mark = '62621';
    expect(btcOf((await venue.markets(null)).value).mark).toEqual({ known: true, value: a('62621') });
    clock.now += 1_000;
    expect(btcOf((await venue.markets(null)).value).funding).toMatchObject({
      value: { nextFundingAt: new Date('2026-12-04T17:00:00Z') },
    });
  });

  describe("priceHistory: a perpetual's mark and index as the venue published them while this adapter read them", () => {
    function moving(fake: Fake) {
      const clock = { now: NOW };
      const prices = { mark: '62620', oracle: '62600' as string | undefined };
      fake.info.metaAndAssetCtxs = () => [
        META,
        [{ markPx: prices.mark, ...(prices.oracle === undefined ? {} : { oraclePx: prices.oracle }) }, { markPx: '2010' }, { markPx: '1' }],
      ];
      const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(clock.now), timeoutMs: 50 });
      return { venue, clock, prices };
    }
    const series = (read: Awaited<ReturnType<HyperliquidTestnetUserVenue['priceHistory']>>) =>
      read.value.known ? read.value.value.map((x) => [x.sampledAt.getTime() - NOW, formatAmount(x.price)]) : read.value.reason;

    it('the mark BTC-PERP shows now is served, and each minute after keeps the newest mark read in it, oldest first', async () => {
      const { venue, clock, prices } = moving(fakeVenue());
      expect(series(await venue.priceHistory('BTC-PERP', 'mark', new Date(0)))).toEqual([[0, '62620']]);
      clock.now = NOW + 20_000;
      prices.mark = '62650';
      await venue.markets(null);
      clock.now = NOW + 70_000;
      prices.mark = '62700';
      await venue.perpetualPrices();
      clock.now = NOW + 130_000;
      prices.mark = '62710';
      expect(series(await venue.priceHistory('BTC-PERP', 'mark', new Date(0)))).toEqual([
        [20_000, '62650'],
        [70_000, '62700'],
        [130_000, '62710'],
      ]);
      expect(series(await venue.priceHistory('BTC-PERP', 'mark', new Date(NOW + 60_000)))).toEqual([
        [70_000, '62700'],
        [130_000, '62710'],
      ]);
      expect(series(await venue.priceHistory('BTC-PERP', 'index', new Date(0)))).toEqual([
        [20_000, '62600'],
        [70_000, '62600'],
        [130_000, '62600'],
      ]);
    });

    it('an index the venue does not publish is not known, with its reason; spot is not offered; an unlisted symbol is unknown', async () => {
      const { venue, prices } = moving(fakeVenue());
      prices.oracle = undefined;
      expect(series(await venue.priceHistory('BTC-PERP', 'index', new Date(0)))).toBe(
        `${venue.venue.displayName} publishes no index for BTC-PERP`,
      );
      await expect(venue.priceHistory('PURR-USDC', 'mark', new Date(0))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
      await expect(venue.priceHistory('NOPE-PERP', 'mark', new Date(0))).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    });

    it('served over the venue protocol, /price-history answers 200 with the mark, not 422 not_offered', async () => {
      const { venue } = moving(fakeVenue());
      const [status, body] = await answerUserVenue(
        venue,
        { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
        {
          method: 'POST',
          path: '/price-history',
          rawBody: JSON.stringify(encodeVenueWire({ symbol: 'BTC-PERP', kind: 'mark', since: new Date(0) })),
        },
      );
      expect(status).toBe(200);
      expect(body).toMatchObject({ value: { known: true, value: [{ price: '62620' }] } });
    });
  });

  it('markets: a main-DEX perp carries the venue open interest in base units with no cap named; one it omits, and spot, stay not known', async () => {
    const fake = fakeVenue();
    fake.info.metaAndAssetCtxs = () => [META, [{ markPx: '62620', openInterest: '28412.53' }, { markPx: '2010' }, { markPx: '1' }]];
    const list = (await venueWith(fake).markets(null)).value;
    expect(list.find((m) => m.symbol === 'BTC-PERP')!.openInterest).toEqual({ known: true, value: { size: a('28412.53'), capSize: null } });
    expect(list.find((m) => m.symbol === 'ETH-PERP')!.openInterest).toEqual({ known: false });
    expect(list.find((m) => m.symbol === 'PURR-USDC')!.openInterest).toEqual({ known: false });
  });

  it('markets: every market names the venue cap of 5 significant figures beside its finest tick', async () => {
    const list = (await venueWith(fakeVenue()).markets(null)).value;
    expect(list.map((m) => m.priceSignificantFigures)).toEqual(list.map(() => 5));
    expect(list.find((m) => m.symbol === 'BTC-PERP')!.tickSize).toEqual(a('0.1'));
  });

  // Catches: a funding answer that failed told as the venue publishing none (#16798); both are "not known", so types pass.
  it('markets: a failed mark or funding read leaves those figures not known and the listing up', async () => {
    const fake = fakeVenue();
    delete fake.info.metaAndAssetCtxs;
    delete fake.info.predictedFundings;
    const warnings: string[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(NOW),
      warn: (m) => warnings.push(m),
    });
    const list = (await venue.markets(null)).value;
    const btc = list.find((m) => m.symbol === 'BTC-PERP')!;
    expect([btc.status, btc.mark, btc.funding]).toEqual(['trading', { known: false }, { known: false, unread: true }]);
    expect(fake.infoTypes).toEqual(expect.arrayContaining(['metaAndAssetCtxs', 'predictedFundings']));
    expect(warnings.some((w) => w.startsWith('venue listing: marks left not known'))).toBe(true);
    expect(warnings.some((w) => w.startsWith('venue listing: funding left not known'))).toBe(true);
  });

  it("markets: a mark or funding rate that is not a decimal leaves that coin's figure not known and the listing up", async () => {
    const fake = fakeVenue();
    fake.info.metaAndAssetCtxs = () => [META, [{ markPx: 'NaN' }, { markPx: '2010' }, { markPx: '1' }]];
    const next = NOW + 1_800_000;
    fake.info.predictedFundings = () => [
      ['BTC', [['HlPerp', { fundingRate: '0.0000125', nextFundingTime: next, fundingIntervalHours: 1 }]]],
      ['ETH', [['HlPerp', { fundingRate: '1e-5', nextFundingTime: next, fundingIntervalHours: 1 }]]],
    ];
    const warnings: string[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(NOW),
      warn: (m) => warnings.push(m),
    });
    const list = (await venue.markets(null)).value;
    const btc = list.find((m) => m.symbol === 'BTC-PERP')!;
    const eth = list.find((m) => m.symbol === 'ETH-PERP')!;
    expect([btc.status, btc.mark]).toEqual(['trading', { known: false }]);
    expect(btc.funding).toEqual({ known: true, value: { rate: a('0.0000125'), intervalSeconds: 3600, nextFundingAt: new Date(next) } });
    expect([eth.mark, eth.funding]).toEqual([
      { known: true, value: a('2010') },
      { known: false, unread: true },
    ]);
    expect(warnings.some((w) => w.includes('mark for BTC left not known'))).toBe(true);
    expect(warnings.some((w) => w.includes('funding for ETH left not known'))).toBe(true);
  });
});

describe('review fixes: nonces, listing, symbols, paging, marks, destinations', () => {
  // Catches: the five-minute refresh of the listing holding every read of the desk until it ends, so a slow one reads as a venue that is down; types pass.
  it('while the listing refreshes, reads answer from the last one, for a minute; then they wait for the new one', async () => {
    const fake = fakeVenue();
    let now = NOW;
    const warnings: string[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(now),
      warn: (message) => warnings.push(message),
      fetch: fake.fetch,
    });
    const listed = async () => (await venue.markets(null)).value.map((m) => m.symbol);
    const lists = (...names: string[]) => {
      fake.info.meta = () => ({ universe: [...META.universe, ...names.map((name) => ({ name, szDecimals: 0, maxLeverage: 5 }))] });
    };
    const first = await listed();
    expect(first).toContain('ETH-PERP');

    lists('DOGE');
    now += 5 * 60_000 + 1_000;
    expect(await listed()).toEqual(first);
    await expect.poll(listed).toContain('DOGE-PERP');

    lists('DOGE', 'PEPE');
    now += 6 * 60_000;
    expect(await listed()).toContain('PEPE-PERP');

    delete fake.info.meta;
    now += 5 * 60_000 + 1_000;
    expect(await listed()).toContain('PEPE-PERP');
    await expect.poll(() => warnings).toContainEqual(expect.stringMatching(/^venue listing: kept as last read: /));
  });

  it('two instances sharing one nonce source never collide in the same millisecond', async () => {
    const shared = new InMemoryNonceSource();
    const fake = fakeVenue();
    const one = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(NOW), nonceSource: shared });
    const two = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(NOW), nonceSource: shared });
    const nonces: string[] = [];
    for (let i = 0; i < 5; i++) {
      nonces.push((await one.prepare(account, ownerSigner, order())).nonce);
      nonces.push((await two.prepare(account, ownerSigner, order())).nonce);
    }
    expect(new Set(nonces).size).toBe(nonces.length);
    const fixed: HyperliquidNonceSource = { next: async () => '1794182400123' };
    const three = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(NOW), nonceSource: fixed });
    expect((await three.prepare(account, ownerSigner, order())).nonce).toBe('1794182400123');
  });

  it('the listing refreshes on a miss (bounded), on its TTL, and concurrent first reads share one fetch', async () => {
    const fake = fakeVenue();
    let now = NOW;
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fake.fetch, clock: () => new Date(now) });
    const metaReads = () => fake.infoTypes.filter((t) => t === 'meta').length;
    await Promise.all([venue.markets(null), venue.markets(null), venue.markets(null)]);
    expect(metaReads()).toBe(1);
    fake.info.meta = () => ({ universe: [...META.universe, { name: 'DOGE', szDecimals: 0, maxLeverage: 5 }] });
    const doge = await venue.prepare(account, ownerSigner, order({ symbol: 'DOGE-PERP', amount: a('100'), price: a('0.2') }));
    expect((doge.typedData as L1TypedData).message.connectionId).toBe(
      actionHash(
        {
          type: 'order',
          orders: [{ a: 3, b: true, p: '0.2', s: '100', r: false, t: { limit: { tif: 'Gtc' } }, c: doge.venueClientOrderId! }],
          grouping: 'na',
        },
        null,
        BigInt(doge.nonce),
      ),
    );
    expect(metaReads()).toBe(2);
    await refusedWith(venue.prepare(account, ownerSigner, order({ symbol: 'NOPE-PERP' })), 'unknown_market');
    expect(metaReads()).toBe(2);
    now += 11_000;
    await refusedWith(venue.prepare(account, ownerSigner, order({ symbol: 'NOPE-PERP' })), 'unknown_market');
    expect(metaReads()).toBe(3);
    await venue.markets(null);
    expect(metaReads()).toBe(3);
    now += 5 * 60_000;
    await venue.markets(null);
    expect(metaReads()).toBe(4);
  });

  it('a position in a newly listed market reads, with its own symbol, instead of failing the account', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    await venue.markets(null);
    const universe = [...META.universe, { name: 'DOGE', szDecimals: 0, maxLeverage: 5 }];
    fake.info.meta = () => ({ universe });
    fake.info.clearinghouseState = () => ({
      marginSummary: { accountValue: '0' },
      withdrawable: '0',
      assetPositions: [
        {
          position: {
            coin: 'DOGE',
            szi: '100',
            entryPx: '0.2',
            positionValue: '21',
            unrealizedPnl: '1',
            marginUsed: '4',
            liquidationPx: '0.1',
            leverage: { type: 'cross', value: 5 },
          },
        },
      ],
    });
    const [p] = (await venue.positions(account)).value;
    expect([p!.symbol, p!.markPrice]).toEqual(['DOGE-PERP', a('0.21')]);
  });

  it.each([
    ['long', '0.0003', '52343.1', '15.684', '-0.01893', '52280'],
    ['short', '-0.01', '1567', '15.657', '0.013', '1565.7'],
    ['long', '2624817.1000000001', '0.01004', '25198.24416', '-1154.919524', '0.0096'],
  ])(
    'a %s position of %s shows the mark its result was worked out at, whatever the market read says',
    async (side, szi, entryPx, positionValue, unrealizedPnl, mark) => {
      const fake = fakeVenue();
      fake.info.clearinghouseState = () => ({
        marginSummary: { accountValue: '0' },
        withdrawable: '0',
        assetPositions: [
          {
            position: {
              coin: 'ETH',
              szi,
              entryPx,
              positionValue,
              unrealizedPnl,
              marginUsed: '200',
              liquidationPx: null,
              leverage: { type: 'cross', value: 10 },
            },
          },
        ],
      });
      fake.info.metaAndAssetCtxs = () => [META, [{ markPx: '60000' }, { markPx: '99999' }, { markPx: '1' }]];
      const [p] = (await venueWith(fake).positions(account)).value;
      expect([p!.side, p!.markPrice]).toEqual([side, a(mark)]);
      const atMark = mul(sub(p!.markPrice, p!.entryPrice), a(szi));
      expect(abs(sub(atMark, p!.unrealisedPnl))).toBeLessThanOrEqual(a('0.000001'));
    },
  );

  it('two spot pairs with one display name get distinct symbols; cancel and fills resolve to the right asset', async () => {
    const fake = fakeVenue();
    fake.info.spotMeta = () => ({
      tokens: [
        { name: 'USDC', szDecimals: 8, index: 0 },
        { name: 'PURR', szDecimals: 0, index: 1 },
        { name: 'TWIN', szDecimals: 0, index: 2 },
        { name: 'TWIN', szDecimals: 1, index: 3 },
      ],
      universe: [
        { name: 'PURR/USDC', tokens: [1, 0], index: 0, isCanonical: true },
        { name: '@1', tokens: [2, 0], index: 1, isCanonical: false },
        { name: '@2', tokens: [3, 0], index: 2, isCanonical: true },
      ],
    });
    const venue = venueWith(fake);
    const symbols = (await venue.markets(null)).value.map((m) => m.symbol).filter((s) => s.startsWith('TWIN'));
    expect(symbols.sort()).toEqual(['TWIN-USDC', 'TWIN-USDC@1']);
    const cancelOf = async (symbol: string) => {
      const prepared = await venue.prepare(account, ownerSigner, {
        kind: 'cancel_order',
        symbol,
        clientOrderKey: 'order:test-user:twin:1',
      });
      return (prepared.typedData as L1TypedData).message.connectionId;
    };
    const expected = (asset: number, cloid: string, nonce: string) =>
      actionHash({ type: 'cancelByCloid', cancels: [{ asset, cloid }] }, null, BigInt(nonce));
    const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:test-user:twin:1');
    const p1 = await venue.prepare(account, ownerSigner, {
      kind: 'cancel_order',
      symbol: 'TWIN-USDC',
      clientOrderKey: 'order:test-user:twin:1',
    });
    expect((p1.typedData as L1TypedData).message.connectionId).toBe(expected(10_002, cloid, p1.nonce));
    const p2 = await venue.prepare(account, ownerSigner, {
      kind: 'cancel_order',
      symbol: 'TWIN-USDC@1',
      clientOrderKey: 'order:test-user:twin:1',
    });
    expect((p2.typedData as L1TypedData).message.connectionId).toBe(expected(10_001, cloid, p2.nonce));
    expect(await cancelOf('TWIN-USDC')).not.toBe(await cancelOf('TWIN-USDC@1'));
    const fill = (coin: string, tid: number) => ({
      coin,
      px: '1',
      sz: '1',
      side: 'B',
      time: NOW,
      dir: 'Buy',
      closedPnl: '0',
      oid: 1,
      crossed: true,
      fee: '0',
      tid,
      feeToken: 'USDC',
    });
    fake.info.userFillsByTime = () => [fill('@1', 1), fill('@2', 2)];
    const fills = (await venue.fills(account, new Date(NOW))).value;
    expect(fills.map((f) => [f.fillId, f.symbol])).toEqual([
      [`${NOW}:@1:1`, 'TWIN-USDC@1'],
      [`${NOW}:@2:2`, 'TWIN-USDC'],
    ]);
  });

  it('fills page past the venue cap without dropping or repeating fills that share a millisecond', async () => {
    const fake = fakeVenue();
    const fill = (tid: number, time: number) => ({
      coin: 'ETH',
      px: '2000',
      sz: '0.01',
      side: 'B',
      time,
      dir: 'Open Long',
      closedPnl: '0',
      oid: 1,
      crossed: true,
      fee: '0.01',
      tid,
      feeToken: 'USDC',
    });
    const all = Array.from({ length: 2050 }, (_, i) => fill(i + 1, i < 1990 ? NOW + i : NOW + 1990));
    const starts: number[] = [];
    fake.info.userFillsByTime = (b) => {
      starts.push(Number(b.startTime));
      return all.filter((f) => f.time >= Number(b.startTime)).slice(0, FILLS_PAGE_CAP);
    };
    const fills = (await venueWith(fake).fills(account, new Date(NOW))).value;
    expect(fills.length).toBe(2050);
    expect(new Set(fills.map((f) => f.fillId)).size).toBe(2050);
    expect(fills.at(-1)!.fillId).toBe(`${NOW + 1990}:ETH:2050`);
    expect(starts).toEqual([NOW, NOW + 1990]);
  });

  it('two trades on different coins with the same trade id on one account are two fills, each with its own id (D6, test 3)', async () => {
    const fake = fakeVenue();
    const fill = (coin: string, builderFee: string) => ({
      coin,
      px: '2000',
      sz: '0.5',
      side: 'B',
      time: NOW,
      dir: 'Open Long',
      closedPnl: '0',
      oid: 7,
      crossed: true,
      fee: '0.4',
      builderFee,
      tid: 4242,
      feeToken: 'USDC',
    });
    fake.info.userFillsByTime = () => [fill('ETH', '0.05'), fill('BTC', '0.07')];
    const fills = (await venueWith(fake).fills(account, new Date(NOW))).value;
    expect(fills.map((f) => [f.fillId, f.symbol, f.builderFee])).toEqual([
      [`${NOW}:BTC:4242`, 'BTC-PERP', a('0.07')],
      [`${NOW}:ETH:4242`, 'ETH-PERP', a('0.05')],
    ]);
  });

  it('a fill id keeps a coin that holds a colon whole, and the same fill read on two pages is one fill', async () => {
    const fake = fakeVenue();
    const f = {
      coin: 'xyz:GOLD',
      px: '1',
      sz: '1',
      side: 'B',
      time: NOW,
      dir: 'Buy',
      closedPnl: '0',
      oid: 1,
      crossed: true,
      fee: '0',
      tid: 5,
      feeToken: 'USDC',
    };
    fake.info.userFillsByTime = () => [f, { ...f }];
    const fills = (await venueWith(fake).fills(account, new Date(NOW))).value;
    expect(fills.map((x) => x.fillId)).toEqual([`${NOW}:xyz:GOLD:5`]);
  });

  it('a withdrawal reports the destination this instance signed and sent, and USDC-PERP as its asset', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, PERP_COLLATERAL_ASSET),
      amount: a('12.5'),
      destination: OWNER,
      withdrawalKey: 'withdraw:test-user:9',
    });
    await venue.submit(prepared, await sign(ownerKey, prepared));
    fake.info.userNonFundingLedgerUpdates = () => [
      {
        time: NOW + 9,
        hash: `0x${'0b'.repeat(32)}`,
        delta: { type: 'withdraw', usdc: '12.5', nonce: Number(prepared.nonce) * 1000, fee: '1' },
      },
    ];
    const w = (await venue.withdrawal(account, prepared.nonce)).value!;
    expect([w.asset, w.destination]).toEqual([PERP_COLLATERAL_ASSET, OWNER]);
    expect([w.amount, w.networkFee]).toEqual([a('13.5'), { known: true, value: a('1') }]);
  });
});

describe('book reads for the hand-run tools', () => {
  it('l2Book reads the market by its venue coin and returns scaled bigints, best first', async () => {
    const fake = fakeVenue();
    let asked: unknown;
    fake.info.l2Book = (b) => {
      asked = b.coin;
      return {
        coin: 'PURR/USDC',
        time: NOW,
        levels: [
          [
            { px: '0.2001', sz: '100', n: 1 },
            { px: '0.2', sz: '5', n: 2 },
          ],
          [{ px: '0.2005', sz: '7', n: 1 }],
        ],
      };
    };
    const book = await venueWith(fake).l2Book('PURR-USDC');
    expect(asked).toBe('PURR/USDC');
    expect(book.value).toEqual({
      symbol: 'PURR-USDC',
      bids: [
        { price: a('0.2001'), size: a('100') },
        { price: a('0.2'), size: a('5') },
      ],
      asks: [{ price: a('0.2005'), size: a('7') }],
    });
    expect(book.asOf.getTime()).toBe(NOW);
  });

  it('l2Book of an unknown symbol is refused unknown_market', async () => {
    await expect(venueWith(fakeVenue()).l2Book('NOPE-USDC')).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
  });

  it('book (UserVenue) is the top depth levels of l2Book as price and amount, best first, with its venue time', async () => {
    const fake = fakeVenue();
    fake.info.l2Book = () => ({
      coin: 'PURR/USDC',
      time: NOW,
      levels: [
        [
          { px: '0.2001', sz: '100', n: 1 },
          { px: '0.2', sz: '5', n: 2 },
        ],
        [
          { px: '0.2005', sz: '7', n: 1 },
          { px: '0.201', sz: '9', n: 1 },
        ],
      ],
    });
    const book = await venueWith(fake).book('PURR-USDC', 1);
    expect(book.value).toEqual({
      symbol: 'PURR-USDC',
      bids: [{ price: a('0.2001'), amount: a('100') }],
      asks: [{ price: a('0.2005'), amount: a('7') }],
      sequence: NOW,
    });
    expect(book.asOf.getTime()).toBe(NOW);
    expect(book.venueId).toBe(HL_TESTNET_VENUE_ID);
    expect((await venueWith(fake).book('PURR-USDC', 5)).value.asks).toHaveLength(2);
  });

  it('book of an unknown symbol is refused unknown_market, and a depth below 1 is refused before any read', async () => {
    await expect(venueWith(fakeVenue()).book('NOPE-USDC', 5)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    const fake = fakeVenue();
    await expect(venueWith(fake).book('PURR-USDC', 0)).rejects.toThrow(RangeError);
    expect(fake.infoTypes).not.toContain('l2Book');
  });

  it('mids maps coins to our symbols and leaves out coins we do not list', async () => {
    const fake = fakeVenue();
    fake.info.allMids = () => ({ ETH: '2000.5', 'PURR/USDC': '0.2003', '@999': '1' });
    const mids = (await venueWith(fake).mids()).value;
    expect([...mids.entries()].sort()).toEqual([
      ['ETH-PERP', a('2000.5')],
      ['PURR-USDC', a('0.2003')],
    ]);
  });
});

describe('feeStatus reads userFees and sends nothing (J-cex-spot-10 #2 #6)', () => {
  const USER_FEES = {
    dailyUserVlm: [
      { date: '2026-11-16', userCross: '1000.5', userAdd: '200', exchange: '1' },
      { date: '2026-11-17', userCross: '0', userAdd: '50', exchange: '1' },
    ],
    feeSchedule: {
      cross: '0.00045',
      add: '0.00015',
      spotCross: '0.0007',
      spotAdd: '0.0004',
      tiers: { vip: [{ ntlCutoff: '5000000.0', cross: '0.0004', add: '0.00012', spotCross: '0.0006', spotAdd: '0.0003' }], mm: [] },
    },
    userCrossRate: '0.00045',
    userAddRate: '0.00015',
    userSpotCrossRate: '0.0007',
    userSpotAddRate: '-0.00001',
  };
  const bps = (v: string) => ({ known: true, value: a(v) });

  it("the tiers from the base and feeSchedule.tiers.vip, the account's summed daily volume and its own rates", async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => USER_FEES;
    const s = (await venueWith(fake).feeStatus(account)).value;
    expect(s.schedule.tiers).toEqual([
      {
        name: 'Tier 0',
        fromVolume: a('0'),
        spot: { makerFeeBps: bps('4'), takerFeeBps: bps('7') },
        perpetual: { makerFeeBps: bps('1.5'), takerFeeBps: bps('4.5') },
      },
      {
        name: 'Tier 1',
        fromVolume: a('5000000'),
        spot: { makerFeeBps: bps('3'), takerFeeBps: bps('6') },
        perpetual: { makerFeeBps: bps('1.2'), takerFeeBps: bps('4') },
      },
    ]);
    expect(s.account).toEqual({
      tierName: null,
      volume: bps('1250.5'),
      spot: { makerFeeBps: bps('-0.1'), takerFeeBps: bps('7') },
      perpetual: { makerFeeBps: bps('1.5'), takerFeeBps: bps('4.5') },
      tierUpdatedAt: null,
    });
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('with no account, the schedule alone; a venue that sends no schedule publishes no tiers', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => ({});
    const s = (await venueWith(fake).feeStatus(null)).value;
    expect(s).toEqual({ ratesByTier: true, schedule: { tiers: null, volumeAsset: 'USDC', volumeDays: 14 }, account: null });
  });

  it('says it charges by tier: its markets read with no account carry no rate of their own', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => USER_FEES;
    expect((await venueWith(fake).feeStatus(null)).value.ratesByTier).toBe(true);
    const eth = (await venueWith(fake).markets(null)).value.find((m) => m.symbol === 'ETH-PERP')!;
    expect(eth.takerFeeBps).toEqual({ known: false });
  });
});

describe("public market data: best prices, prints and candles, no account (the desks' book, tape and chart)", () => {
  const book = (bids: [string, string][], asks: [string, string][]) => () => ({
    coin: 'BTC',
    time: NOW,
    levels: [bids.map(([px, sz]) => ({ px, sz, n: 1 })), asks.map(([px, sz]) => ({ px, sz, n: 1 }))],
  });

  it('best prices are the top of the public book; an empty side is null', async () => {
    const fake = fakeVenue();
    fake.info.l2Book = book(
      [
        ['58737', '0.1'],
        ['58730', '1'],
      ],
      [],
    );
    const read = await venueWith(fake).bestPrices('BTC-PERP');
    expect(read.value).toEqual({ symbol: 'BTC-PERP', bid: a('58737'), ask: null });
    expect(read.reportedAt?.getTime()).toBe(NOW);
  });

  it('perpetual prices: each listed perpetual from metaAndAssetCtxs by its own universe; an unpublished figure left out', async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    fake.info.metaAndAssetCtxs = (b) => {
      asked = b;
      return [
        { universe: [{ name: 'ETH' }, { name: 'BTC' }, { name: 'NEW' }] },
        [
          { markPx: '2010.5', oraclePx: '2009.1', prevDayPx: '2000', dayBaseVlm: '12.5', dayNtlVlm: '25000.75' },
          { markPx: '62620', oraclePx: '61628' },
          { markPx: '1' },
        ],
      ];
    };
    const read = await venueWith(fake).perpetualPrices();
    expect(asked).toEqual({ type: 'metaAndAssetCtxs' });
    expect(read.value).toEqual([
      { symbol: 'BTC-PERP', markPrice: a('62620'), indexPrice: a('61628') },
      {
        symbol: 'ETH-PERP',
        markPrice: a('2010.5'),
        indexPrice: a('2009.1'),
        openPrice: a('2000'),
        baseVolume: a('12.5'),
        volume: a('25000.75'),
      },
    ]);
  });

  it("spot days: each listed pair's price 24 hours ago and 24h volumes from spotMetaAndAssetCtxs by the pair each context names; no high or low (#12980)", async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    fake.info.spotMetaAndAssetCtxs = (b) => {
      asked = b;
      return [
        SPOT_META,
        [
          { coin: '@7', markPx: '1', dayNtlVlm: '9', dayBaseVlm: '9' },
          { coin: 'PURR/USDC', markPx: '0.2', prevDayPx: '0.19', dayNtlVlm: '5086.25', dayBaseVlm: '25431.0' },
        ],
      ];
    };
    const read = await venueWith(fake).spotDays();
    expect(asked).toEqual({ type: 'spotMetaAndAssetCtxs' });
    expect(read.value).toEqual([{ symbol: 'PURR-USDC', openPrice: a('0.19'), baseVolume: a('25431'), volume: a('5086.25') }]);

    fake.info.spotMetaAndAssetCtxs = () => [SPOT_META, [{ coin: 'PURR/USDC', markPx: '0.2' }]];
    expect((await venueWith(fake).spotDays()).value).toEqual([{ symbol: 'PURR-USDC' }]);
  });

  it('prints: newest first, at most limit, the taker side named, the id kept exact (a hash past a safe number)', async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    fake.info.recentTrades = (b) => {
      asked = b;
      return [
        { coin: 'BTC', side: 'A', px: '58731.0', sz: '0.00002', time: NOW - 2000, hash: '0xaa', tid: 614600037758557 },
        { coin: 'BTC', side: 'B', px: '58740.5', sz: '0.5', time: NOW - 1000, hash: '0xbb', tid: 2 ** 60 },
        { coin: 'BTC', side: 'B', px: '58700', sz: '1', time: NOW - 3000, hash: '0xcc', tid: 7 },
      ];
    };
    const read = await venueWith(fake).trades('BTC-PERP', 2);
    expect(asked).toEqual({ type: 'recentTrades', coin: 'BTC' });
    expect(read.value).toEqual([
      { tradeId: '0xbb', symbol: 'BTC-PERP', price: a('58740.5'), amount: a('0.5'), takerSide: 'buy', tradedAt: new Date(NOW - 1000) },
      {
        tradeId: '614600037758557',
        symbol: 'BTC-PERP',
        price: a('58731'),
        amount: a('0.00002'),
        takerSide: 'sell',
        tradedAt: new Date(NOW - 2000),
      },
    ]);
    expect(read.reportedAt?.getTime()).toBe(NOW - 1000);
  });

  it('a price sent as a JSON number is refused, never read as a float', async () => {
    const fake = fakeVenue();
    fake.info.recentTrades = () => [{ coin: 'BTC', side: 'B', px: 58740.5, sz: '0.5', time: NOW, hash: '0xbb', tid: 1 }];
    await expect(venueWith(fake).trades('BTC-PERP', 5)).rejects.toThrow(/not a string/);
  });

  it('candles: the window asked is limit intervals back from now, oldest first, the newest limit kept', async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    const c = (t: number, o: string, cl: string) => ({
      t,
      T: t + 3_599_999,
      s: 'BTC',
      i: '1h',
      o,
      c: cl,
      h: '59953',
      l: '58856',
      v: '1.13873',
      n: 3,
    });
    fake.info.candleSnapshot = (b) => {
      asked = b;
      return [
        c(NOW - 3_600_000, '58959', '58731'),
        c(NOW - 3 * 3_600_000, '59216', '59312'),
        c(NOW - 2 * 3_600_000, '59365', '59146'),
        { ...c(NOW, '58731', '58731'), v: '0.0', n: 0 },
      ];
    };
    const read = await venueWith(fake).candles('BTC-PERP', '1h', 2);
    expect(asked).toEqual({
      type: 'candleSnapshot',
      req: { coin: 'BTC', interval: '1h', startTime: NOW - 3_600_000, endTime: NOW + 3_600_000 - 1 },
    });
    expect(read.value.map((x) => [x.openAt.getTime(), x.openPrice, x.closePrice])).toEqual([
      [NOW - 2 * 3_600_000, a('59365'), a('59146')],
      [NOW - 3_600_000, a('58959'), a('58731')],
    ]);
    expect(read.value[0]).toMatchObject({ highPrice: a('59953'), lowPrice: a('58856'), baseVolume: a('1.13873') });
  });

  it('candles that open before a time: a page ends there, steps past a stretch with no print, and is empty at the end', async () => {
    const fake = fakeVenue();
    const step = 3_600_000;
    const asked: Array<{ startTime: number; endTime: number }> = [];
    const c = (t: number, n: number) => ({ t, o: '1', c: '1', h: '1', l: '1', v: String(n), n });
    const before = NOW - 10 * step;
    fake.info.candleSnapshot = (b) => {
      const req = b.req as { startTime: number; endTime: number };
      asked.push(req);
      return [c(before - 1_000 * step, 2), c(before - 5 * step, 0), c(before, 4)].filter((x) => x.t >= req.startTime && x.t <= req.endTime);
    };
    const venue = venueWith(fake);
    const page = await venue.candles('BTC-PERP', '1h', { limit: 720, openBefore: new Date(before) });
    expect(page.value.map((x) => x.openAt.getTime())).toEqual([before - 1_000 * step]);
    expect(asked).toMatchObject([
      { startTime: before - 720 * step, endTime: before - 1 },
      { startTime: before - 1_440 * step, endTime: before - 720 * step - 1 },
    ]);
    const end = await venue.candles('BTC-PERP', '1h', { limit: 720, openBefore: page.value[0]!.openAt });
    expect(end.value).toEqual([]);
    expect(asked).toHaveLength(3);
    fake.info.candleSnapshot = (b) => {
      asked.push(b.req as { startTime: number; endTime: number });
      return [c((b.req as { startTime: number }).startTime, 0)];
    };
    expect((await venue.candles('BTC-PERP', '1h', { limit: 720, openBefore: new Date(before) })).value).toEqual([]);
    expect(asked).toHaveLength(3 + 8);
  });

  it('candles from a time start there; an interval the venue does not publish and an unlisted market are refused', async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    fake.info.candleSnapshot = (b) => ((asked = b), []);
    await venueWith(fake).candles('ETH-PERP', '15m', { limit: 10, since: new Date(NOW - 60_000) });
    expect(asked).toEqual({
      type: 'candleSnapshot',
      req: { coin: 'ETH', interval: '15m', startTime: NOW - 60_000, endTime: NOW + 900_000 - 1 },
    });
    await refusedWith(venueWith(fake).candles('BTC-PERP', '6h', 10), 'not_offered');
    await refusedWith(venueWith(fake).candles('DOGE-PERP', '1h', 10), 'unknown_market');
    await refusedWith(venueWith(fake).trades('DOGE-PERP', 10), 'unknown_market');
  });

  // Catches: a journal's 720 one-minute bars from a trip days back asking the venue for every bar since then, each read
  // spending ~67 of the box's minute while the answer keeps the same newest 720; types and the result's own test miss it.
  it('candles from a time older than the limit ask only the newest limit bars', async () => {
    const fake = fakeVenue();
    let asked: Record<string, unknown> = {};
    fake.info.candleSnapshot = (b) => ((asked = b), []);
    await venueWith(fake).candles('ETH-PERP', '1m', { limit: 720, since: new Date(NOW - 2 * 86_400_000) });
    const end = NOW + 60_000;
    expect(asked).toEqual({
      type: 'candleSnapshot',
      req: { coin: 'ETH', interval: '1m', startTime: end - 720 * 60_000, endTime: end - 1 },
    });
  });

  // Catches: a candle read admitted at its base weight though its window answers thousands of bars, so the budget lets
  // through more than the venue's minute and every desk read after it times out; the budget's tests use flat weights.
  it('the box admits a candle read at the weight its window can answer', async () => {
    const fake = fakeVenue();
    let sent = 0;
    fake.info.candleSnapshot = () => ((sent += 1), []);
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(NOW),
      timeoutMs: 50,
      readBackGapMs: 0,
      budget: BOX_WEIGHT_BUDGET,
      lane: () => 'background',
    });
    const reads = [];
    for (let i = 0; i < 10; i += 1)
      reads.push(
        await venue.candles('ETH-PERP', '1m', 3_000).then(
          () => 'sent',
          () => 'refused',
        ),
      );
    expect(sent).toBeGreaterThan(0);
    expect(sent * 70).toBeLessThanOrEqual(BOX_WEIGHT_BUDGET.background);
    expect(reads.filter((r) => r === 'refused')).toHaveLength(10 - sent);
  });

  it('a failed read is venue_down: nothing changed', async () => {
    const fake = fakeVenue();
    await refusedWith(venueWith(fake).trades('BTC-PERP', 10), 'venue_down');
  });
});

// Catches: the whole spot rate shown on a pair of two dollar coins, five times what the exchange takes (#16784); it is a plausible fee, so
// nothing else sees it. The ratios to the account's rate are those of public fills of 23 December 2026.
describe('the fee of a spot pair follows the coins it trades', () => {
  const COINS = ['USDC', 'USDE', 'USDT0', 'USDH', 'HYPE', 'XAUT0'];
  const PAIRS = ['HYPE-USDC', 'USDE-USDC', 'USDT0-USDC', 'USDH-USDC', 'HYPE-USDE', 'HYPE-USDT0', 'XAUT0-USDT0', 'HYPE-USDH'];
  const at = (fees: Record<string, string>) => {
    const fake = fakeVenue();
    fake.info.userFees = () => fees;
    fake.info.l2Book = () => ({ coin: 'X', time: NOW, levels: [[{ px: '1', sz: '500', n: 1 }], []] });
    fake.info.spotMeta = () => ({
      tokens: COINS.map((name, index) => ({ name, szDecimals: 2, weiDecimals: 8, index })),
      universe: PAIRS.map((pair, i) => ({ name: `@${i + 1}`, tokens: pair.split('-').map((c) => COINS.indexOf(c)), index: i + 1 })),
    });
    return venueWith(fake);
  };
  const said = ({ makerFeeBps, takerFeeBps }: VenueFeeRates) =>
    [takerFeeBps, makerFeeBps].map((r) => (r.known ? formatAmount(r.value) : 'unknown'));
  const listed = async (fees: Record<string, string>) =>
    Object.fromEntries((await at(fees).markets(account)).value.filter((m) => m.kind === 'spot').map((m) => [m.symbol, said(m)]));

  it('a fifth between two quote coins, the rate itself on any other pair, not known where the quote coin may be aligned', async () => {
    expect(await listed({ userSpotCrossRate: '0.0007', userSpotAddRate: '0.0004', activeReferralDiscount: '0.0' })).toEqual({
      'HYPE-USDC': ['7', '4'],
      'USDE-USDC': ['1.4', '0.8'],
      'USDT0-USDC': ['1.4', '0.8'],
      'USDH-USDC': ['1.4', '0.8'],
      'HYPE-USDE': ['7', '4'],
      'HYPE-USDT0': ['7', '4'],
      'XAUT0-USDT0': ['7', '4'],
      'HYPE-USDH': ['unknown', 'unknown'],
    });
  });

  it('a referral discount comes off the fifth, and a rebate shrinks to a fifth without it', async () => {
    const rates = await listed({ userSpotCrossRate: '0.0007', userSpotAddRate: '-0.00001', activeReferralDiscount: '0.04' });
    expect([rates['USDT0-USDC'], rates['HYPE-USDT0']]).toEqual([
      ['1.344', '-0.02'],
      ['6.72', '-0.1'],
    ]);
  });

  it('an order’s review charges the same rate; on a pair whose terms aren’t known its fee is not known', async () => {
    const venue = at({ userSpotCrossRate: '0.0007', userSpotAddRate: '0.0004', activeReferralDiscount: '0.0' });
    const review = async (symbol: string) =>
      (await venue.preview(account, order({ symbol, side: 'sell', amount: a('100'), price: a('1') }))).value;
    const dollars = await review('USDE-USDC');
    expect([said(dollars.rates!), dollars.venueFee]).toEqual([
      ['1.4', '0.8'],
      { known: true, value: { asset: 'USDC', amount: a('0.014') } },
    ]);
    expect((await review('HYPE-USDH')).venueFee).toEqual({ known: false });
  });
});

describe('HIP-3 perp DEXs: the stock, index and gold perpetuals', () => {
  const XYZ_DEPLOYER = '0x7770132f86dd4002d018edd7d348f4a0e4340777';
  const PERP_DEXS = [
    null,
    { name: 'test', fullName: 'test dex', deployer: '0x5e89b26d8d66da9888c835c9bfcc2aa51813e152', assetToStreamingOiCap: [] },
    { name: 'xyz', fullName: 'XYZ', deployer: XYZ_DEPLOYER, assetToStreamingOiCap: [['xyz:TSLA', '50000000.0']] },
  ];
  const XYZ_META = {
    universe: [
      { name: 'xyz:TSLA', szDecimals: 3, maxLeverage: 10, growthMode: 'enabled' },
      { name: 'xyz:HOOD', szDecimals: 3, maxLeverage: 10, onlyIsolated: true, marginMode: 'noCross' },
      { name: 'xyz:URANIUM', szDecimals: 3, maxLeverage: 10, onlyIsolated: true, isDelisted: true },
      { name: 'xyz:SKHX', szDecimals: 3, maxLeverage: 10, onlyIsolated: true },
    ],
    collateralToken: 0,
  };
  const XYZ_CTXS = [
    { markPx: '378.82', openInterest: '51.352', funding: '0.0' },
    { markPx: '71.0', openInterest: '0.626', funding: '0.0' },
    { markPx: '85.0', openInterest: '0.0', funding: '0.0' },
    { markPx: '866.135', openInterest: '0.0', funding: '0.0' },
  ];

  function hip3Venue(now: number = NOW) {
    const fake = fakeVenue();
    fake.info.perpDexs = () => PERP_DEXS;
    fake.info.metaAndAssetCtxs = (b) =>
      b.dex === 'xyz' ? [XYZ_META, XYZ_CTXS] : [META, [{ markPx: '60000' }, { markPx: '2010' }, { markPx: '1' }]];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(now),
      timeoutMs: 50,
      perpDexs: ['xyz'],
    });
    return { fake, venue };
  }

  // Catches: one crypto rate shown on every perpetual, five times too much on Tesla and half on gold (#16590); each figure is a
  // plausible fee, so nothing else sees it. The rates are what the exchange took on public fills of 23 December 2026.
  describe('the fee of a market its deployer runs follows the market’s own terms', () => {
    const listed = [
      { name: 'xyz:TSLA', szDecimals: 3, maxLeverage: 10, growthMode: 'enabled', deployerFeeScale: '1.0' },
      { name: 'xyz:GOLD', szDecimals: 4, maxLeverage: 25, deployerFeeScale: '1.0' },
      { name: 'xyz:LOW', szDecimals: 3, maxLeverage: 10, deployerFeeScale: '0.25' },
      { name: 'xyz:NOSCALE', szDecimals: 3, maxLeverage: 10, growthMode: 'enabled' },
      { name: 'xyz:NEWMODE', szDecimals: 3, maxLeverage: 10, growthMode: 'paused', deployerFeeScale: '1.0' },
      { name: 'xyz:ODD', szDecimals: 3, maxLeverage: 10, deployerFeeScale: '11' },
    ];
    const rates = { userCrossRate: '0.00045', userAddRate: '0.00015', activeReferralDiscount: '0.0' };
    const at = (fees: Record<string, string>, collateralToken = 0) => {
      const { fake, venue } = hip3Venue();
      fake.info.userFees = () => fees;
      fake.info.l2Book = () => ({ coin: 'X', time: NOW, levels: [[], [{ px: '100', sz: '5', n: 1 }]] });
      fake.info.metaAndAssetCtxs = (b) =>
        b.dex === 'xyz'
          ? [{ universe: listed, collateralToken }, listed.map(() => ({ markPx: '100', openInterest: '1', funding: '0.0' }))]
          : [META, [{ markPx: '60000' }, { markPx: '2010' }, { markPx: '1' }]];
      return venue;
    };
    const said = ({ makerFeeBps, takerFeeBps }: VenueFeeRates) =>
      [takerFeeBps, makerFeeBps].map((r) => (r.known ? formatAmount(r.value) : 'unknown'));
    const listedRates = async (venue: HyperliquidTestnetUserVenue, coins: string[]) => {
      const markets = (await venue.markets(account)).value;
      return Object.fromEntries(coins.map((coin) => [coin, said(markets.find((m) => m.symbol === `${coin}-PERP`)!)]));
    };

    it('Tesla a fifth of the account’s rate, gold twice it, BTC the rate itself; terms that can’t be read are not known', async () => {
      expect(await listedRates(at(rates), ['BTC', ...listed.map((m) => m.name)])).toEqual({
        BTC: ['4.5', '1.5'],
        'xyz:TSLA': ['0.9', '0.3'],
        'xyz:GOLD': ['9', '3'],
        'xyz:LOW': ['5.625', '1.875'],
        'xyz:NOSCALE': ['unknown', 'unknown'],
        'xyz:NEWMODE': ['unknown', 'unknown'],
        'xyz:ODD': ['unknown', 'unknown'],
      });
      expect(await listedRates(at(rates, 1), ['BTC', 'xyz:TSLA'])).toEqual({ BTC: ['4.5', '1.5'], 'xyz:TSLA': ['unknown', 'unknown'] });
    });

    it('a referral discount comes off a fee and never off a rebate, and only growth mode shrinks a rebate', async () => {
      const referred = { userCrossRate: '0.0003825', userAddRate: '-0.00002', activeReferralDiscount: '0.04' };
      expect(await listedRates(at(referred), ['BTC', 'xyz:TSLA', 'xyz:GOLD'])).toEqual({
        BTC: ['3.672', '-0.2'],
        'xyz:TSLA': ['0.7344', '-0.02'],
        'xyz:GOLD': ['7.344', '-0.2'],
      });
      expect(await listedRates(at({ ...rates, activeReferralDiscount: 'none' }), ['BTC'])).toEqual({ BTC: ['unknown', 'unknown'] });
    });

    it('an order’s review names the same rate and charges it; without the terms its fee is not known', async () => {
      const review = async (coin: string) =>
        (await at(rates).preview(account, order({ symbol: `${coin}-PERP`, amount: a('1'), price: a('100') }))).value;
      for (const [coin, taker, maker, fee] of [
        ['xyz:TSLA', '0.9', '0.3', '0.009'],
        ['xyz:GOLD', '9', '3', '0.09'],
      ] as const) {
        const p = await review(coin);
        expect([coin, ...said(p.rates!)]).toEqual([coin, taker, maker]);
        expect(p.venueFee).toEqual({ known: true, value: { asset: 'USDC-PERP', amount: a(fee) } });
      }
      const blank = await review('xyz:NOSCALE');
      expect([blank.venueFee, blank.perpetual!.liquidationPrice]).toEqual([{ known: false }, { known: false }]);
    });

    it('with no account, the market still says what it does to an account’s rate', async () => {
      const markets = (await at(rates).markets(null)).value;
      const terms = (coin: string) => markets.find((m) => m.symbol === `${coin}-PERP`)!.feeTerms;
      expect(terms('xyz:TSLA')).toEqual({ known: true, value: { feeTimes: a('0.2'), rebateTimes: a('0.1') } });
      expect(terms('xyz:NOSCALE')).toEqual({ known: false });
    });
  });

  // Catches: the desk saying a stock, index or commodity market is open while its home market is shut for a night, a weekend, Christmas or an
  // unpublished holiday, or naming the wrong reopening after a clock change (#16492); the times are data, so no type or schema sees a wrong one.
  it.each([
    ['a trading day', '2026-12-22T15:00Z', { NVDA: 'open', SP500: 'open', CL: 'open', GOLD: 'open', SKHX: '2026-12-23T00:01Z' }],
    ['the daily breaks', '2026-12-23T01:02Z', { NVDA: '2026-12-23T01:05Z', DKNG: '2026-12-23T09:00Z', SP500: 'open' }],
    ['a normal weekend', '2026-12-19T12:00Z', { NVDA: '2026-12-21T01:05Z', SP500: '2026-12-20T23:00Z', CL: '2026-12-20T23:00Z' }],
    ['before the early close', '2026-12-24T17:59Z', { NVDA: 'open', SP500: 'open', CL: 'open', EUR: 'unknown' }],
    ['after the stock close', '2026-12-24T18:00Z', { NVDA: '2026-12-28T01:05Z', DKNG: '2026-12-28T09:00Z', SP500: 'open', CL: 'open' }],
    ['between futures closes', '2026-12-24T18:30Z', { SP500: '2026-12-27T23:00Z', CL: 'open', GOLD: 'unknown' }],
    ['Christmas Day', '2026-12-25T15:00Z', { NVDA: '2026-12-28T01:05Z', SP500: '2026-12-27T23:00Z', GOLD: '2026-12-27T23:00Z' }],
    ['the reopening', '2026-12-28T01:05Z', { NVDA: 'open', SP500: 'open', CL: 'open', SKHX: 'open' }],
    [
      'the weekend clocks go forward',
      '2027-03-13T12:00Z',
      { NVDA: '2027-03-15T00:05Z', SP500: '2027-03-14T22:00Z', CL: '2027-03-14T22:00Z' },
    ],
    ['the weekend clocks go back', '2027-11-06T12:00Z', { NVDA: '2027-11-08T01:05Z', SP500: '2027-11-07T23:00Z' }],
    ['a holiday with unpublished futures hours', '2027-01-18T15:00Z', { NVDA: '2027-01-19T01:05Z', SP500: 'unknown', SKHX: 'unknown' }],
    ['after the calendars end', '2028-01-04T15:00Z', { NVDA: 'unknown', CL: 'unknown' }],
  ])('markets: home-market hours on %s (%s)', async (_name, at, expected) => {
    const coins = [...Object.keys(expected), 'CORN'];
    const { fake, venue } = hip3Venue(Date.parse(at));
    fake.info.metaAndAssetCtxs = (b) =>
      b.dex === 'xyz'
        ? [
            { universe: coins.map((coin) => ({ name: `xyz:${coin}`, szDecimals: 3, maxLeverage: 10 })), collateralToken: 0 },
            coins.map(() => ({ markPx: '100', openInterest: '1', funding: '0.0' })),
          ]
        : [META, [{ markPx: '60000' }, { markPx: '2010' }, { markPx: '1' }]];
    const listed = (await venue.markets(null)).value;
    const said = coins.map((coin) => {
      const { session } = listed.find((m) => m.symbol === `xyz:${coin}-PERP`)!;
      if (!session.known) return [coin, 'unknown'];
      return [
        coin,
        session.value.state === 'open' ? 'open' : (session.value.reopensAt?.toISOString().replace(':00.000Z', 'Z') ?? 'no time'),
      ];
    });
    expect(Object.fromEntries(said)).toEqual({ ...expected, CORN: 'unknown' });
  });

  // Catches: a unified account's USDC locked on another perp DEX left unexplained, that margin claimed by a perp account that doesn't
  // hold it, or one DEX that is down hiding every balance (#16668).
  it('balances: a unified USDC balance names the positions of the other perp DEXs, a standard perp account only its own', async () => {
    const { fake, venue } = hip3Venue();
    const state = (coin: string, marginUsed: string) => ({
      marginSummary: { accountValue: '25' },
      withdrawable: '20',
      assetPositions: [{ position: { coin, szi: '1', marginUsed, positionValue: '10' } }],
      time: NOW,
    });
    let down = false;
    fake.info.clearinghouseState = (b) => {
      if (b.dex === 'xyz' && down) throw new Error('xyz down');
      return b.dex === 'xyz' ? state('xyz:TSLA', '4') : state('BTC', '5');
    };
    fake.info.spotMeta = () => ({ ...SPOT_META, tokens: SPOT_META.tokens.map((t) => ({ ...t, tokenId: `0x${t.index}` })) });
    fake.info.spotClearinghouseState = () => ({ balances: [{ coin: 'USDC', token: 0, total: '60', hold: '9', entryNtl: '0' }] });
    const named = async (mode: string) => {
      fake.info.userAbstraction = () => mode;
      return (await venue.balances(account)).value.map((row) => [
        row.asset,
        row.marginFor && [formatAmount(row.marginFor.amount), ...row.marginFor.positions.map((p) => p.symbol)],
      ]);
    };
    expect(await named('default')).toEqual([
      ['USDC', undefined],
      [PERP_COLLATERAL_ASSET, ['5', 'BTC-PERP']],
    ]);
    expect(await named('unifiedAccount')).toEqual([['USDC', ['9', 'BTC-PERP', 'xyz:TSLA-PERP']]]);
    down = true;
    const later = hip3Venue();
    Object.assign(later.fake.info, fake.info);
    expect((await later.venue.balances(account)).value.map((row) => row.marginFor && formatAmount(row.marginFor.amount))).toEqual(['5']);
  });

  // Catches: one HIP-3 dex's failed read throwing away every perpetual's price, so BTC-PERP shows no price; each read alone passes its own test.
  it("perpetual prices: a named DEX whose read fails is left out, and the main DEX's prices still come (intafaced#15401)", async () => {
    const { fake, venue } = hip3Venue();
    await venue.markets(null);
    const listed = fake.info.metaAndAssetCtxs!;
    fake.info.metaAndAssetCtxs = (b) => {
      if (b.dex === 'xyz') throw new Error('xyz down');
      return listed(b);
    };
    const read = await venue.perpetualPrices();
    expect(read.value.map((p) => [p.symbol, formatAmount(p.markPrice)])).toEqual([
      ['BTC-PERP', '60000'],
      ['ETH-PERP', '2010'],
      ['ISO-PERP', '1'],
    ]);
    fake.info.metaAndAssetCtxs = () => {
      throw new Error('all down');
    };
    await expect(venue.perpetualPrices()).rejects.toBeDefined();
  });

  it('lists each live market of a named DEX under its dex prefix, and no delisted or untraded one', async () => {
    const { venue } = hip3Venue();
    const listed = (await venue.markets(null)).value;
    const symbols = listed.map((m) => m.symbol);
    expect(symbols).toEqual(expect.arrayContaining(['BTC-PERP', 'ETH-PERP', 'xyz:TSLA-PERP', 'xyz:HOOD-PERP']));
    expect(symbols).not.toContain('xyz:URANIUM-PERP');
    expect(symbols).not.toContain('xyz:SKHX-PERP');
    const tsla = listed.find((m) => m.symbol === 'xyz:TSLA-PERP')!;
    expect([tsla.kind, tsla.baseAsset, tsla.quoteAsset, tsla.lotSize, tsla.maxLeverageBps]).toEqual([
      'perpetual',
      'xyz:TSLA',
      'USDC',
      a('0.001'),
      100_000,
    ]);
    expect(tsla.listedBy).toEqual({ known: true, value: { kind: 'hip3', name: 'XYZ' } });
    expect(listed.find((m) => m.symbol === 'xyz:HOOD-PERP')!.marginModes).toEqual(['isolated']);
    expect(tsla.marginModes).toEqual(['cross', 'isolated']);
  });

  // Catches: predictedFundings lists only the main DEX, so reading funding there alone leaves every stock and gold perp at "—" (intafaced#16416).
  it("markets: a named DEX's perp carries the funding and open interest its own context publishes; a zero rate is zero, not unknown", async () => {
    const { fake, venue } = hip3Venue();
    const contexts = [{ ...XYZ_CTXS[0] }, { ...XYZ_CTXS[1], funding: '-0.00000625' }, ...XYZ_CTXS.slice(2)];
    fake.info.metaAndAssetCtxs = (b) =>
      b.dex === 'xyz' ? [XYZ_META, contexts] : [META, [{ markPx: '60000', funding: '0.0000125' }, { markPx: '2010' }, { markPx: '1' }]];
    const nextFundingAt = new Date((Math.floor(NOW / 3_600_000) + 1) * 3_600_000);
    const listed = (await venue.markets(null)).value;
    const of = (symbol: string) => listed.find((m) => m.symbol === symbol)!;
    expect(of('xyz:TSLA-PERP').funding).toEqual({ known: true, value: { rate: a('0'), intervalSeconds: 3600, nextFundingAt } });
    expect(of('xyz:HOOD-PERP').funding).toEqual({ known: true, value: { rate: a('-0.00000625'), intervalSeconds: 3600, nextFundingAt } });
    expect(of('BTC-PERP').funding).toEqual({ known: false });
    expect(of('xyz:TSLA-PERP').openInterest).toEqual({
      known: true,
      value: { size: a('51.352'), capSize: null, capNotional: { known: true, value: a('50000000') } },
    });
    expect(of('xyz:HOOD-PERP').openInterest).toEqual({
      known: true,
      value: { size: a('0.626'), capSize: null, capNotional: { known: false } },
    });
  });

  // Catches: one unreadable cap or rate on a named DEX throwing out of the listing, so every stock and gold perp leaves the app; the
  // wire is untyped JSON, and the main DEX's bad-figure test never reaches a named DEX's context or its cap (intafaced#16416).
  it("markets: a named DEX's funding, open interest or cap that is missing or not a decimal is not known, and its market stays listed", async () => {
    const { fake, venue } = hip3Venue();
    fake.info.perpDexs = () => [...PERP_DEXS.slice(0, 2), { ...PERP_DEXS[2], assetToStreamingOiCap: [['xyz:TSLA', 'NaN']] }];
    fake.info.metaAndAssetCtxs = (b) =>
      b.dex === 'xyz'
        ? [XYZ_META, [{ ...XYZ_CTXS[0], funding: '1e-5' }, { markPx: '71.0', openInterest: '0.626' }, ...XYZ_CTXS.slice(2)]]
        : [META, [{ markPx: '60000' }, { markPx: '2010' }, { markPx: '1' }]];
    const listed = (await venue.markets(null)).value;
    const of = (symbol: string) => listed.find((m) => m.symbol === symbol)!;
    expect([of('xyz:TSLA-PERP').funding, of('xyz:HOOD-PERP').funding]).toEqual([{ known: false, unread: true }, { known: false }]);
    expect(of('xyz:TSLA-PERP').openInterest).toMatchObject({ value: { size: a('51.352'), capNotional: { known: false } } });
  });

  it('an order on a HIP-3 market signs its DEX asset id: 100000 + DEX index × 10000 + its index in the DEX', async () => {
    const { venue } = hip3Venue();
    const prepared = await venue.prepare(account, ownerSigner, order({ symbol: 'xyz:HOOD-PERP', amount: a('0.5'), price: a('70') }));
    const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:test-user:desk:1');
    const action = {
      type: 'order',
      orders: [{ a: 120_001, b: true, p: '70', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid }],
      grouping: 'na',
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(NOW)));
  });

  it('positions and open orders are read on every named DEX, each with its own mark', async () => {
    const { fake, venue } = hip3Venue();
    const position = (coin: string, szi: string, positionValue: string) => ({
      position: {
        coin,
        szi,
        entryPx: '370',
        positionValue,
        unrealizedPnl: '0.5',
        marginUsed: '37',
        liquidationPx: null,
        leverage: { type: 'isolated', value: 5 },
      },
    });
    fake.info.clearinghouseState = (b) => ({
      marginSummary: { accountValue: '0' },
      withdrawable: '0',
      time: NOW,
      assetPositions: b.dex === 'xyz' ? [position('xyz:TSLA', '0.1', '37.882')] : [position('ETH', '-0.5', '1005')],
    });
    fake.info.frontendOpenOrders = (b) =>
      b.dex === 'xyz'
        ? [
            {
              coin: 'xyz:TSLA',
              side: 'B',
              limitPx: '300',
              sz: '0.1',
              origSz: '0.1',
              oid: 9,
              tif: 'Gtc',
              orderType: 'Limit',
              reduceOnly: false,
            },
          ]
        : [];
    const positions = (await venue.positions(account)).value;
    expect(positions.map((p) => [p.symbol, p.side, p.markPrice])).toEqual([
      ['ETH-PERP', 'short', a('2010')],
      ['xyz:TSLA-PERP', 'long', a('378.82')],
    ]);
    const open = (await venue.openOrders(account)).value;
    expect(open.map((o) => [o.symbol, o.price])).toEqual([['xyz:TSLA-PERP', a('300')]]);
  });

  const USDC_TOKEN = 'USDC:0x6d1e7cde53ba9467b783cb7c530ce054';
  function hip3MarginVenue() {
    const { fake, venue } = hip3Venue();
    fake.info.spotMeta = () => ({
      ...SPOT_META,
      tokens: SPOT_META.tokens.map((t) => (t.index === 0 ? { ...t, tokenId: USDC_TOKEN.split(':')[1] } : t)),
    });
    fake.info.clearinghouseState = (b) =>
      b.dex === 'xyz'
        ? { marginSummary: { accountValue: '120.5' }, withdrawable: '100.25', assetPositions: [], time: NOW }
        : { marginSummary: { accountValue: '900' }, withdrawable: '900', assetPositions: [], time: NOW };
    return { fake, venue };
  }
  const moveIn = {
    kind: 'market_margin_transfer',
    symbol: 'xyz:TSLA-PERP',
    direction: 'into_market',
    asset: 'USDC',
    amount: a('300'),
    moveKey: 'market-margin:test-user:xyz:TSLA-PERP:1',
  } as const;

  it("J-derivatives-27 #7: a HIP-3 market names its DEX's own margin account, its collateral and margin mode; a main-DEX market none", async () => {
    const { venue } = hip3MarginVenue();
    const listed = (await venue.markets(null)).value;
    const of = (symbol: string) => listed.find((m) => m.symbol === symbol)!.marginAccount;
    expect(of('xyz:TSLA-PERP')).toEqual({ known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } });
    expect(of('xyz:HOOD-PERP')).toEqual({ known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'isolated' } });
    expect(of('ETH-PERP')).toEqual({ known: false });
    expect(of('PURR-USDC')).toEqual({ known: false });
  });

  it("J-derivatives-27 #7: the market's margin is its DEX's clearinghouseState on the main account, apart from the main one", async () => {
    const { fake, venue } = hip3MarginVenue();
    const read = await venue.marketMargin(account, 'xyz:TSLA-PERP');
    expect(read.value).toEqual({
      symbol: 'xyz:TSLA-PERP',
      name: 'XYZ margin',
      collateralAsset: 'USDC',
      marginMode: 'cross',
      free: a('100.25'),
      locked: a('20.25'),
      total: a('120.5'),
    });
    expect(fake.infoTypes).toContain('clearinghouseState');
    await refusedWith(venue.marketMargin(account, 'ETH-PERP'), 'not_offered');
    await refusedWith(
      venue.marketMargin({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, 'xyz:TSLA-PERP'),
      'not_offered',
    );
  });

  it('a DEX whose collateral token spotMeta does not name with its id has no margin account read, and no move is built', async () => {
    const { venue } = hip3Venue();
    const tsla = (await venue.markets(null)).value.find((m) => m.symbol === 'xyz:TSLA-PERP')!;
    expect(tsla.marginAccount).toEqual({ known: false });
    await refusedWith(venue.marketMargin(account, 'xyz:TSLA-PERP'), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, moveIn), 'not_offered');
  });

  it("J-derivatives-27 #7: moving collateral in is the owner's own signed sendAsset from the main DEX to the market's, to itself", async () => {
    const { fake, venue } = hip3MarginVenue();
    const prepared = await venue.prepare(account, ownerSigner, moveIn);
    const typed = prepared.typedData as UserSignedTypedData;
    expect(typed.primaryType).toBe('HyperliquidTransaction:SendAsset');
    expect(typed.domain.chainId).toBe(84532);
    expect(typed.message).toEqual({
      hyperliquidChain: 'Testnet',
      destination: OWNER,
      sourceDex: '',
      destinationDex: 'xyz',
      token: USDC_TOKEN,
      amount: '300',
      fromSubAccount: '',
      nonce: BigInt(NOW),
    });
    expect(prepared.builderFee).toBeNull();
    expect(fake.exchangeBodies).toEqual([]);
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    expect(fake.exchangeBodies[0]!.action).toEqual({
      type: 'sendAsset',
      signatureChainId: '0x14a34',
      hyperliquidChain: 'Testnet',
      destination: OWNER,
      sourceDex: '',
      destinationDex: 'xyz',
      token: USDC_TOKEN,
      amount: '300',
      fromSubAccount: '',
      nonce: NOW,
    });
    const out = await venue.prepare(account, ownerSigner, { ...moveIn, direction: 'out_of_market', moveKey: 'market-margin:test-user:2' });
    expect((out.typedData as UserSignedTypedData).message).toMatchObject({ sourceDex: 'xyz', destinationDex: '' });
  });

  it('refuses a move into a main-DEX market, in another asset, too fine, from a sub-account, or by a session key', async () => {
    const { venue } = hip3MarginVenue();
    await refusedWith(venue.prepare(account, ownerSigner, { ...moveIn, symbol: 'ETH-PERP' }), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, { ...moveIn, asset: 'PURR' }), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, { ...moveIn, amount: a('1.000000001') }), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, { ...moveIn, amount: ZERO }), 'venue_rejected');
    await refusedWith(
      venue.prepare({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, ownerSigner, moveIn),
      'not_offered',
    );
    await expect(venue.prepare(account, agentSigner, moveIn)).rejects.toThrow();
  });

  function hip3VenueWarning(perpDexs: readonly string[]) {
    const { fake } = hip3Venue();
    const warnings: string[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(NOW),
      timeoutMs: 50,
      perpDexs,
      warn: (message) => warnings.push(message),
    });
    return { fake, venue, warnings };
  }

  it('a named DEX that perpDexs does not list is left out with a warning naming it; the main and other DEX markets stay listed', async () => {
    const { venue, warnings } = hip3VenueWarning(['gone', 'xyz']);
    const symbols = (await venue.markets(null)).value.map((m) => m.symbol);
    expect(symbols).toEqual(expect.arrayContaining(['BTC-PERP', 'ETH-PERP', 'xyz:TSLA-PERP', 'xyz:HOOD-PERP']));
    expect(symbols.some((s) => s.startsWith('gone:'))).toBe(false);
    expect(warnings).toEqual(['venue listing: the perp DEX gone is left out: it is not listed by perpDexs']);
  });

  it('a named DEX whose metaAndAssetCtxs read fails is left out with a warning naming it; the main markets stay listed', async () => {
    const { fake, venue, warnings } = hip3VenueWarning(['xyz']);
    const main = fake.info.metaAndAssetCtxs!;
    fake.info.metaAndAssetCtxs = (b) => (b.dex === 'xyz' ? 'not an answer' : main(b));
    const symbols = (await venue.markets(null)).value.map((m) => m.symbol);
    expect(symbols).toEqual(expect.arrayContaining(['BTC-PERP', 'ETH-PERP']));
    expect(symbols.some((s) => s.startsWith('xyz:'))).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^venue listing: the perp DEX xyz is left out: /);
  });

  it('a failing perpDexs read leaves every named DEX out with a warning; the main markets stay listed', async () => {
    const { fake, venue, warnings } = hip3VenueWarning(['xyz']);
    delete fake.info.perpDexs;
    const symbols = (await venue.markets(null)).value.map((m) => m.symbol);
    expect(symbols).toEqual(expect.arrayContaining(['BTC-PERP', 'ETH-PERP']));
    expect(symbols.some((s) => s.includes(':'))).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^venue listing: the perp DEXs xyz are left out: /);
  });

  // Catches: a rate-limited DEX read dropping markets the venue still lists, so a person's open position there loses its market for five minutes; types pass.
  it('a DEX read that fails after one that answered keeps the markets last read', async () => {
    const { fake } = hip3Venue();
    const warnings: string[] = [];
    let now = NOW;
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(now),
      timeoutMs: 50,
      perpDexs: ['xyz'],
      warn: (message) => warnings.push(message),
    });
    const listed = async () => (await venue.markets(null)).value.map((m) => m.symbol).filter((s) => s.startsWith('xyz:'));
    const before = await listed();
    expect(before).toContain('xyz:TSLA-PERP');
    delete fake.info.perpDexs;
    now += 6 * 60_000;
    expect(await listed()).toEqual(before);
    expect(warnings[0]).toMatch(/^venue listing: the perp DEXs xyz are kept as last read: /);
  });

  it('with no DEX named, nothing beyond the main listing is read', async () => {
    const fake = fakeVenue();
    const symbols = (await venueWith(fake).markets(null)).value.map((m) => m.symbol);
    expect(symbols.some((s) => s.includes(':'))).toBe(false);
    expect(fake.infoTypes).not.toContain('perpDexs');
  });
});

describe('moving a resting order: one signed `modify`, never cancel then place (#11020)', () => {
  const RESTING = order({ clientOrderKey: 'order:test-user:desk:resting' });
  const restingId = venueClientOrderId(HL_TESTNET_VENUE_ID, RESTING.clientOrderKey);
  const replacement = order({ clientOrderKey: 'order:test-user:desk:replacement', price: a('1990') });
  const replacementId = venueClientOrderId(HL_TESTNET_VENUE_ID, replacement.clientOrderKey);
  const move: VenueIntent = { kind: 'replace_order', symbol: 'ETH-PERP', venueClientOrderId: restingId, order: replacement };
  const modifyOf = (oid: string, c: string, p: string, s: string) => ({
    type: 'modify',
    oid,
    order: { a: 1, b: true, p, s, r: false, t: { limit: { tif: 'Gtc' } }, c },
  });

  it('replace_order is one modify of the resting order, the replacement under its own client id, signed once and sent once', async () => {
    const fake = fakeVenue();
    fake.info.orderStatus = (b) => ({
      status: 'order',
      order: {
        status: 'open',
        statusTimestamp: NOW,
        order: {
          coin: 'ETH',
          side: 'B',
          limitPx: '1990',
          sz: '0.5',
          origSz: '0.5',
          oid: 78,
          cloid: b.oid,
          tif: 'Gtc',
          orderType: 'Limit',
          reduceOnly: false,
        },
      },
    });
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, move);
    expect(prepared.venueClientOrderId).toBe(replacementId);
    const action = modifyOf(restingId, replacementId, '1990', '0.5');
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(fake.exchangeBodies[0]!.action).toEqual(action);
    if (!outcome.definite || !outcome.accepted) throw new Error('expected the modify accepted');
    const [cancelled, placed] = outcome.legs ?? [];
    expect(cancelled).toMatchObject({ definite: true, accepted: true });
    expect(placed).toMatchObject({ definite: true, accepted: true, venueRef: '78' });
    expect(placed?.definite && placed.accepted ? placed.order : null).toMatchObject({
      venueClientOrderId: replacementId,
      price: a('1990'),
      status: 'open',
    });
  });

  it('a modify refused, or racing a fill, says so, keeps the venue words, and is never sent again', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, move);
    fake.exchange.push(err('Cannot modify canceled or filled order'));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(outcome).toEqual({
      definite: true,
      accepted: false,
      refusal: { venueId: HL_TESTNET_VENUE_ID, code: 'order_final', detail: 'Cannot modify canceled or filled order' },
      asOf: new Date(NOW),
    });
    const other = await venue.prepare(account, ownerSigner, move);
    fake.exchange.push(err('Order must have minimum value of $10.'));
    const refused = await venue.submit(other, await sign(ownerKey, other));
    expect(refused.definite && !refused.accepted ? refused.refusal : null).toMatchObject({
      code: 'venue_rejected',
      detail: 'Order must have minimum value of $10.',
    });
  });

  it('a lost modify answer is not definite: it is read back by the replacement client id and never resent', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, move);
    fake.exchange.push('timeout');
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toEqual({ definite: false, reason: 'timeout' });
    expect(fake.exchangeBodies).toHaveLength(1);
    const read = await venue.orderByClientId(account, prepared.venueClientOrderId!);
    expect(read.value?.venueClientOrderId).toBe(replacementId);
    expect(fake.exchangeBodies).toHaveLength(1);
  });

  it('a replacement the one modify cannot carry is refused before anything is signed', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const replace = (o: Partial<PlaceUserOrderIntent>, symbol = 'ETH-PERP'): VenueIntent => ({
      kind: 'replace_order',
      symbol,
      venueClientOrderId: restingId,
      order: { ...replacement, ...o },
    });
    await refusedWith(venue.prepare(account, ownerSigner, replace({ clientOrderKey: RESTING.clientOrderKey })), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, replace({}, 'BTC-PERP')), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, replace({ type: 'market', timeInForce: 'IOC' })), 'not_offered');
    await refusedWith(
      venue.prepare(account, ownerSigner, replace({ trigger: { price: a('1900'), source: 'mark', role: 'stop_loss' } })),
      'not_offered',
    );
    await refusedWith(venue.prepare(account, ownerSigner, replace({ builderFee: { builder: BUILDER, feeBps: a('0.5') } })), 'not_offered');
    await refusedWith(venue.prepare(account, ownerSigner, replace({ amount: a('0.123456') })), 'venue_rejected');
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it('amend_order is one modify that keeps the client id, the side and the time in force the venue holds', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const amend: VenueIntent = {
      kind: 'amend_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: restingId,
      amount: a('0.3'),
      price: a('1995'),
    };
    const prepared = await venue.prepare(account, ownerSigner, amend);
    expect(prepared.venueClientOrderId).toBe(restingId);
    const action = modifyOf(restingId, restingId, '1995', '0.3');
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(fake.exchangeBodies[0]!.action).toEqual(action);
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    fake.info.orderStatus = () => ({ status: 'unknownOid' });
    await refusedWith(venueWith(fake).prepare(account, ownerSigner, amend), 'unknown_order');
    expect(fake.exchangeBodies).toHaveLength(1);
  });

  it('#12954: a resting stop is never amended into a plain limit: refused before anything is signed', async () => {
    const fake = fakeVenue();
    fake.info.orderStatus = (b) => ({
      status: 'order',
      order: {
        status: 'open',
        statusTimestamp: NOW,
        order: {
          coin: 'ETH',
          side: 'A',
          limitPx: '1620',
          sz: '0.5',
          origSz: '0.5',
          oid: 21,
          cloid: b.oid,
          tif: null,
          orderType: 'Stop Market',
          isTrigger: true,
          triggerPx: '1800',
          triggerCondition: 'Price below 1800',
          reduceOnly: true,
        },
      },
    });
    const venue = venueWith(fake);
    const amend: VenueIntent = {
      kind: 'amend_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: restingId,
      amount: a('0.3'),
      price: a('1620'),
    };
    const refused = await venue.prepare(account, ownerSigner, amend).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(VenueRefusalError);
    expect((refused as VenueRefusalError).refusal).toMatchObject({
      code: 'not_offered',
      detail: expect.stringContaining('a stop loss changes only by moving its trigger'),
    });
    expect(fake.exchangeBodies).toHaveLength(0);
  });
});

describe('shared reads across testers: one IP, 1,200 weight a minute (#11028)', () => {
  const STRANGER = strangerKey.address.toLowerCase();
  const strangers: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: STRANGER, subAccount: null };
  function sharedVenue(fake: Fake, clock: () => number, onWeightMinute?: (spent: VenueWeightMinute) => void) {
    return new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fake.fetch,
      clock: () => new Date(clock()),
      timeoutMs: 50,
      shareReads: true,
      ...(onWeightMinute ? { onWeightMinute } : {}),
    });
  }
  const count = (fake: Fake, type: string) => fake.infoTypes.filter((t) => t === type).length;

  it("an order forgets only its own wallet's reads: another tester's fills and the market's prints stay shared", async () => {
    const fake = fakeVenue();
    fake.info.userFillsByTime = () => [];
    fake.info.recentTrades = () => [];
    const venue = sharedVenue(fake, () => NOW);
    const since = new Date(NOW - 60_000);
    const readAll = async () => {
      await venue.fills(account, since);
      await venue.fills(strangers, since);
      await venue.trades('ETH-PERP', 10);
    };
    await readAll();
    expect([count(fake, 'userFillsByTime'), count(fake, 'recentTrades')]).toEqual([2, 1]);
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ resting: { oid: 77, cloid: prepared.venueClientOrderId } }));
    await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies).toHaveLength(1);
    const fillsBefore = count(fake, 'userFillsByTime');
    await readAll();
    expect(count(fake, 'userFillsByTime')).toBe(fillsBefore + 1);
    expect(count(fake, 'recentTrades')).toBe(1);
  });

  // Catches: each order reading the account twice, once while the venue still answers it and again after, so two closes in one
  // minute spend the box's weight and the desk can't show their fills.
  it('a desk that polls while the venue answers an order reads its fills and open orders again once, after the answer', async () => {
    const fake = fakeVenue();
    fake.info.userFillsByTime = () => [];
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let sent = () => {};
    const sending = new Promise<void>((resolve) => (sent = resolve));
    const send = fake.fetch;
    fake.fetch = async (url, init) => {
      if (url.endsWith('/exchange')) {
        sent();
        await answered;
      }
      return send(url, init);
    };
    const venue = sharedVenue(fake, () => NOW);
    const poll = async () => {
      await venue.fills(account, new Date(NOW - 60_000));
      await venue.openOrders(account);
    };
    await poll();
    const prepared = await venue.prepare(account, ownerSigner, order());
    fake.exchange.push(orderStatus({ resting: { oid: 77, cloid: prepared.venueClientOrderId } }));
    const submitted = venue.submit(prepared, await sign(ownerKey, prepared));
    await sending;
    await poll();
    answer();
    await submitted;
    await poll();
    await poll();
    expect([count(fake, 'userFillsByTime'), count(fake, 'frontendOpenOrders')]).toEqual([2, 2]);
  });

  it('fills: desks asking from moments a few seconds apart share one read of the hour, and each gets only its own fills since (#11041)', async () => {
    const fake = fakeVenue();
    const fill = (tid: number, time: number) => ({
      coin: 'ETH',
      px: '2000',
      sz: '0.01',
      side: 'B',
      time,
      dir: 'Open Long',
      closedPnl: '0',
      oid: 1,
      crossed: true,
      fee: '0.01',
      tid,
      feeToken: 'USDC',
    });
    const hour = Math.floor((NOW - 30 * 60_000) / FILLS_GRID_MS) * FILLS_GRID_MS;
    const all = [fill(1, hour + 1_000), fill(2, hour + 5_000), fill(3, hour + 9_000)];
    const starts: number[] = [];
    fake.info.userFillsByTime = (b) => (starts.push(Number(b.startTime)), all.filter((f) => f.time >= Number(b.startTime)));
    const venue = sharedVenue(fake, () => NOW);
    const first = (await venue.fills(account, new Date(hour + 1_000))).value;
    const second = (await venue.fills(account, new Date(hour + 4_000))).value;
    expect(starts).toEqual([hour]);
    expect(first.map((f) => f.fillId)).toEqual([`${hour + 1_000}:ETH:1`, `${hour + 5_000}:ETH:2`, `${hour + 9_000}:ETH:3`]);
    expect(second.map((f) => f.fillId)).toEqual([`${hour + 5_000}:ETH:2`, `${hour + 9_000}:ETH:3`]);
  });

  it('fills: a full page answered entirely before the asked start keeps paging to the fills after it (#11041)', async () => {
    const fake = fakeVenue();
    const fill = (tid: number, time: number) => ({
      coin: 'ETH',
      px: '2000',
      sz: '0.01',
      side: 'B',
      time,
      dir: 'Open Long',
      closedPnl: '0',
      oid: 1,
      crossed: true,
      fee: '0.01',
      tid,
      feeToken: 'USDC',
    });
    const hour = Math.floor(NOW / FILLS_GRID_MS) * FILLS_GRID_MS;
    const since = hour + 30 * 60_000;
    const all = [...Array.from({ length: FILLS_PAGE_CAP }, (_, i) => fill(i + 1, hour + i)), fill(9_999, since + 1)];
    fake.info.userFillsByTime = (b) => all.filter((f) => f.time >= Number(b.startTime)).slice(0, FILLS_PAGE_CAP);
    const fills = (await venueWith(fake).fills(account, new Date(since))).value;
    expect(fills.map((f) => f.fillId)).toEqual([`${since + 1}:ETH:9999`]);
  });

  it('candles: every desk asking within one candle asks the same window, so they share one read', async () => {
    const fake = fakeVenue();
    const asked: unknown[] = [];
    fake.info.candleSnapshot = (b) => (asked.push(b.req), []);
    let now = NOW + 1_234;
    const venue = sharedVenue(fake, () => now);
    await venue.candles('BTC-PERP', '1m', 100);
    now += 10_001;
    await venue.candles('BTC-PERP', '1m', 100);
    expect(asked).toEqual([{ coin: 'BTC', interval: '1m', startTime: NOW + 60_000 - 100 * 60_000, endTime: NOW + 60_000 - 1 }]);
    now = NOW + 60_000;
    await venue.candles('BTC-PERP', '1m', 100);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toEqual({ coin: 'BTC', interval: '1m', startTime: NOW + 2 * 60_000 - 100 * 60_000, endTime: NOW + 2 * 60_000 - 1 });
  });

  it('counts the weight spent at the venue by request type, and tells it once a minute', async () => {
    const fake = fakeVenue();
    fake.info.userFillsByTime = () => Array.from({ length: 45 }, () => ({}));
    fake.info.l2Book = (b) => ({ coin: b.coin, time: NOW, levels: [[], []] });
    const told: VenueWeightMinute[] = [];
    let now = NOW;
    const venue = sharedVenue(
      fake,
      () => now,
      (spent) => told.push(spent),
    );
    await venue.fills(account, new Date(NOW - 60_000)).catch(() => null);
    await venue.book('ETH-PERP', 5).catch(() => null);
    await venue.book('ETH-PERP', 5).catch(() => null);
    expect(told).toEqual([]);
    now += 60_000;
    await venue.book('BTC-PERP', 5).catch(() => null);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      minute: new Date(NOW).toISOString(),
      byType: { userFillsByTime: { requests: 1, weight: 22, accounts: 1 }, l2Book: { requests: 1, weight: 2 } },
    });
    expect(told[0]!.byType.l2Book).not.toHaveProperty('accounts');
    const byType = Object.values(told[0]!.byType);
    expect(told[0]!.weight).toBe(byType.reduce((n, r) => n + r.weight, 0));
    expect(told[0]!.byType.meta).toEqual({ requests: 1, weight: 20 });
  });

  it('names how many different accounts each account read was for, so a reader of every account shows apart', async () => {
    const fake = fakeVenue();
    fake.info.clearinghouseState = () => ({ marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [] });
    fake.info.spotClearinghouseState = () => ({ balances: [] });
    const told: VenueWeightMinute[] = [];
    let now = NOW;
    const venue = sharedVenue(
      fake,
      () => now,
      (spent) => told.push(spent),
    );
    const other = { ...account, owner: '0x00000000000000000000000000000000000000b2' };
    for (const a of [account, other, account]) {
      await venue.balances(a).catch(() => null);
      now += 3_000;
    }
    now += 60_000;
    await venue.book('BTC-PERP', 5).catch(() => null);
    expect(told[0]!.byType.clearinghouseState).toEqual({ requests: 3, weight: 6, accounts: 2 });
    expect(told[0]!.byType.spotClearinghouseState).toEqual({ requests: 3, weight: 6, accounts: 2 });
  });
});

describe("our builder address's account mode (J-ops-console-28)", () => {
  const BUILDER = '0x00000000000000000000000000000000000000Bd';
  const withBuilder = (abstraction: unknown) => {
    const fake = fakeVenue();
    const asked: unknown[] = [];
    fake.info.userAbstraction = (b) => {
      asked.push(b.user);
      return abstraction;
    };
    return { fake, asked };
  };

  it("reads the builder's own mode as the venue reports it, beside the standard mode the venue requires for builder fees", async () => {
    for (const abstraction of ['default', 'disabled']) {
      const { fake, asked } = withBuilder(abstraction);
      const read = await venueWith(fake).builderAccountMode(BUILDER);
      expect(read.value).toEqual({
        builder: BUILDER.toLowerCase(),
        mode: { known: true, value: 'standard' },
        required: { known: true, value: 'standard' },
      });
      expect(asked).toEqual([BUILDER.toLowerCase()]);
    }
    const { fake } = withBuilder('unifiedAccount');
    expect((await venueWith(fake).builderAccountMode(BUILDER)).value.mode).toEqual({ known: true, value: 'unified' });
  });

  it('a mode word it does not know is not known, never standard; a venue that cannot answer refuses (the console reads unknown)', async () => {
    const { fake } = withBuilder('somethingNew');
    expect((await venueWith(fake).builderAccountMode(BUILDER)).value.mode).toEqual({ known: false });
    const down = fakeVenue();
    delete down.info.userAbstraction;
    await expect(venueWith(down).builderAccountMode(BUILDER)).rejects.toBeInstanceOf(VenueRefusalError);
    await expect(venueWith(fakeVenue()).builderAccountMode('not-an-address')).rejects.toMatchObject({
      refusal: { code: 'venue_rejected' },
    });
  });

  it('reads the venue again each time: the builder moves its mode by its own switch, which this adapter never signs', async () => {
    const { fake, asked } = withBuilder('default');
    const venue = venueWith(fake);
    expect((await venue.builderAccountMode(BUILDER)).value.mode).toEqual({ known: true, value: 'standard' });
    fake.info.userAbstraction = (b) => {
      asked.push(b.user);
      return 'unifiedAccount';
    };
    expect((await venue.builderAccountMode(BUILDER)).value.mode).toEqual({ known: true, value: 'unified' });
    expect(asked).toHaveLength(2);
  });
});

describe('the account mode and a move between spot and perps (J-derivatives-29)', () => {
  const withAccount = (abstraction: unknown) => {
    const fake = fakeVenue();
    fake.info.userAbstraction = () => abstraction;
    fake.info.clearinghouseState = () => ({ marginSummary: { accountValue: '25' }, withdrawable: '25', assetPositions: [], time: NOW });
    fake.info.spotClearinghouseState = () => ({ balances: [{ coin: 'USDC', token: 0, total: '1.5', hold: '0.5', entryNtl: '0' }] });
    return fake;
  };
  const move = {
    kind: 'spot_perps_transfer',
    direction: 'perps_to_spot',
    asset: 'USDC',
    amount: a('9.4365'),
    moveKey: 'class-move:test-user:1',
  } as const;

  it("reads the venue's default and disabled modes as standard, with spot and perps USDC apart", async () => {
    for (const abstraction of ['default', 'disabled']) {
      const read = await venueWith(withAccount(abstraction)).accountMode(account);
      expect(read.value).toEqual({
        mode: 'standard',
        spot: [{ asset: 'USDC', free: a('1'), locked: a('0.5'), total: a('1.5') }],
        perps: [{ asset: 'USDC', free: a('25'), locked: ZERO, total: a('25') }],
        actions: null,
      });
    }
  });

  it('reads unified and portfolio margin as one balance (no spot or perps apart); a word it does not know is not known', async () => {
    expect((await venueWith(withAccount('unifiedAccount')).accountMode(account)).value).toEqual({
      mode: 'unified',
      spot: null,
      perps: null,
      actions: null,
    });
    expect((await venueWith(withAccount('portfolioMargin')).accountMode(account)).value.mode).toBe('portfolio_margin');
    expect((await venueWith(withAccount('somethingNew')).accountMode(account)).value.mode).toBeNull();
  });

  it('perps to spot: the owner signs usdClassTransfer on the testnet chain, toPerp false, and the venue takes it', async () => {
    const fake = withAccount('default');
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, move);
    const typed = prepared.typedData as UserSignedTypedData;
    expect(typed.primaryType).toBe('HyperliquidTransaction:UsdClassTransfer');
    expect(typed.domain.chainId).toBe(84532);
    expect(typed.message).toEqual({ hyperliquidChain: 'Testnet', amount: '9.4365', toPerp: false, nonce: BigInt(NOW) });
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    expect(fake.exchangeBodies[0]!.action).toEqual({
      type: 'usdClassTransfer',
      signatureChainId: '0x14a34',
      hyperliquidChain: 'Testnet',
      amount: '9.4365',
      toPerp: false,
      nonce: NOW,
    });
    const back = await venue.prepare(account, ownerSigner, { ...move, direction: 'spot_to_perps', moveKey: 'class-move:test-user:2' });
    expect((back.typedData as UserSignedTypedData).message.toPerp).toBe(true);
  });

  it('refuses a move that is not USDC, too fine, on a sub-account, by a session key, or in a mode without spot and perps apart', async () => {
    const venue = venueWith(withAccount('default'));
    await refusedWith(venue.prepare(account, ownerSigner, { ...move, asset: 'PURR' }), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, { ...move, amount: a('1.0000001') }), 'venue_rejected');
    await refusedWith(
      venue.prepare({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, ownerSigner, move),
      'not_offered',
    );
    await expect(venue.prepare(account, agentSigner, move)).rejects.toThrow();
    const unified = await refusedWith(venueWith(withAccount('unifiedAccount')).prepare(account, ownerSigner, move), 'venue_rejected');
    expect(unified.refusal.detail).toMatch(/unified mode/);
    await refusedWith(venueWith(withAccount('somethingNew')).prepare(account, ownerSigner, move), 'venue_rejected');
  });

  const toUnified = { kind: 'set_account_mode', mode: 'unified', changeKey: 'account-mode:test-user:unified:1' } as const;
  const reporting = (...modes: string[]) => {
    const fake = withAccount(null);
    const left = [...modes];
    fake.info.userAbstraction = () => (left.length > 1 ? left.shift() : left[0]);
    return fake;
  };

  it("the switch: the owner signs userSetAbstraction for the account's own address, and it is done once the venue reads it", async () => {
    const fake = reporting('unifiedAccount');
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, toUnified);
    const typed = prepared.typedData as UserSignedTypedData;
    expect(typed.primaryType).toBe('HyperliquidTransaction:UserSetAbstraction');
    expect(typed.types[typed.primaryType]).toEqual([
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'user', type: 'address' },
      { name: 'abstraction', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ]);
    expect(typed.domain.chainId).toBe(84532);
    expect(typed.message).toEqual({ hyperliquidChain: 'Testnet', user: OWNER, abstraction: 'unifiedAccount', nonce: BigInt(NOW) });
    expect(prepared.builderFee).toBeNull();
    expect(fake.exchangeBodies).toEqual([]);
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({ definite: true, accepted: true, venueRef: null, order: null });
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(fake.exchangeBodies[0]).toEqual({
      action: {
        type: 'userSetAbstraction',
        signatureChainId: '0x14a34',
        hyperliquidChain: 'Testnet',
        user: OWNER,
        abstraction: 'unifiedAccount',
        nonce: NOW,
      },
      nonce: NOW,
      signature: expect.objectContaining({ v: expect.any(Number) }),
      vaultAddress: null,
      expiresAfter: null,
    });
    expect(fake.infoTypes.filter((t) => t === 'userAbstraction')).toHaveLength(1);
  });

  it('each of our modes is the venue word it sets: standard is disabled, portfolio margin is portfolioMargin', async () => {
    const venue = venueWith(withAccount('default'));
    const words: Record<string, string> = {};
    for (const mode of ['standard', 'unified', 'portfolio_margin'] as const) {
      const prepared = await venue.prepare(account, ownerSigner, { ...toUnified, mode, changeKey: `account-mode:test-user:${mode}:1` });
      words[mode] = String((prepared.typedData as UserSignedTypedData).message.abstraction);
    }
    expect(words).toEqual({ standard: 'disabled', unified: 'unifiedAccount', portfolio_margin: 'portfolioMargin' });
  });

  it("a record that lags the venue's answer is read again, fresh, until it names the new mode", async () => {
    const fake = reporting('default', 'default', 'unifiedAccount');
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, toUnified);
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toMatchObject({ definite: true, accepted: true });
    expect(fake.infoTypes.filter((t) => t === 'userAbstraction')).toHaveLength(3);
  });

  it("a mode the venue refuses for this account is refused in the venue's own words, and nothing says it changed", async () => {
    const fake = reporting('default');
    fake.exchange.push(err('Cannot switch to portfolio margin: account value is below the minimum.'));
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, {
      ...toUnified,
      mode: 'portfolio_margin',
      changeKey: 'account-mode:test-user:portfolio_margin:1',
    });
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({
      definite: true,
      accepted: false,
      refusal: {
        venueId: HL_TESTNET_VENUE_ID,
        code: 'venue_rejected',
        detail: 'Cannot switch to portfolio margin: account value is below the minimum.',
      },
    });
    expect(fake.infoTypes).not.toContain('userAbstraction');
  });

  it('an unknown answer is never "changed": a timeout, an unreadable answer, a read that never shows the mode, or a failed read', async () => {
    const run = async (fake: Fake) => {
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, ownerSigner, toUnified);
      return venue.submit(prepared, await sign(ownerKey, prepared));
    };
    const timedOut = reporting('unifiedAccount');
    timedOut.exchange.push('timeout');
    expect(await run(timedOut)).toEqual({ definite: false, reason: 'timeout' });

    const garbled = reporting('unifiedAccount');
    garbled.exchange.push({ status: 200, body: 'not json' });
    expect(await run(garbled)).toEqual({ definite: false, reason: 'venue_error_after_send' });

    const stale = reporting('default');
    expect(await run(stale)).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(stale.infoTypes.filter((t) => t === 'userAbstraction')).toHaveLength(4);

    const unreadable = reporting('default');
    delete unreadable.info.userAbstraction;
    expect(await run(unreadable)).toEqual({ definite: false, reason: 'venue_error_after_send' });
  });

  it('refuses a switch on a sub-account or by a session key, before anything is signed or sent', async () => {
    const fake = withAccount('default');
    const venue = venueWith(fake);
    await refusedWith(
      venue.prepare({ ...account, subAccount: '0x1719884eb866cb12b2287399b15f7db5e7d775ea' }, ownerSigner, toUnified),
      'not_offered',
    );
    await refusedWith(venue.prepare(account, agentSigner, toUnified), 'agent_not_permitted');
    expect(fake.exchangeBodies).toEqual([]);
  });

  it('a switch edited after prepare is refused at submit: the rebuilt action no longer matches what was signed', async () => {
    const fake = reporting('unifiedAccount');
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, toUnified);
    const signature = await sign(ownerKey, prepared);
    await refusedWith(venue.submit({ ...prepared, intent: { ...toUnified, mode: 'portfolio_margin' } }, signature), 'signature_mismatch');
    expect(fake.exchangeBodies).toEqual([]);
  });
});

describe('several orders in one signature (#13102): one signed `order` action, each order answered on its own', () => {
  const FEE = { builder: BUILDER, feeBps: a('0.5') };
  const ethBuy = order({ clientOrderKey: 'split:test-user:ETH-PERP:1:1', builderFee: FEE });
  const ethBuy2 = order({ clientOrderKey: 'split:test-user:ETH-PERP:1:2', amount: a('0.25'), price: a('1990'), builderFee: FEE });
  const btcSell = order({
    clientOrderKey: 'split:test-user:ETH-PERP:1:3',
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    amount: a('0.01'),
    price: a('60000'),
    reduceOnly: true,
    builderFee: FEE,
  });
  const together = (...orders: PlaceUserOrderIntent[]): VenueIntent => ({
    kind: 'place_orders',
    actionKey: 'split:test-user:ETH-PERP:1',
    orders,
  });
  const cloid = (o: PlaceUserOrderIntent) => venueClientOrderId(HL_TESTNET_VENUE_ID, o.clientOrderKey);

  it("the descriptor declares it, and the wallet signs the venue's documented shape: the orders in order, grouping na, our builder fee once", async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    expect(venue.venue.ordersPerAction).toBe(10);
    const prepared = await venue.prepare(account, ownerSigner, together(ethBuy, ethBuy2, btcSell));
    expect(prepared.venueClientOrderId).toBeNull();
    expect(prepared.builderFee).toEqual({ builder: BUILDER, feeBps: a('0.5') });
    const action = {
      type: 'order',
      orders: [
        { a: 1, b: true, p: '2000', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid(ethBuy) },
        { a: 1, b: true, p: '1990', s: '0.25', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid(ethBuy2) },
        { a: 0, b: false, p: '60000', s: '0.01', r: true, t: { limit: { tif: 'Ioc' } }, c: cloid(btcSell) },
      ],
      grouping: 'na',
      builder: { b: BUILDER, f: 5 },
    };
    const typed = prepared.typedData as L1TypedData;
    expect(typed.primaryType).toBe('Agent');
    expect(typed.message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
    const parsed = await OrderRequest['~standard'].validate({
      action,
      nonce: Number(prepared.nonce),
      signature: { r: `0x${'11'.repeat(32)}`, s: `0x${'22'.repeat(32)}`, v: 27 },
    });
    if (parsed.issues) throw new Error(`the SDK schema refused the action: ${JSON.stringify(parsed.issues)}`);
    expect(createL1ActionHash({ action: parsed.value.action, nonce: parsed.value.nonce }).toLowerCase()).toBe(
      typed.message.connectionId.toLowerCase(),
    );

    fake.exchange.push(
      ok({
        type: 'order',
        data: { statuses: [{ resting: { oid: 77 } }, { resting: { oid: 78 } }, { filled: { totalSz: '0.01', avgPx: '60010', oid: 79 } }] },
      }),
    );
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(JSON.stringify(fake.exchangeBodies[0]!.action)).toBe(JSON.stringify(action));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected the action taken, got ${JSON.stringify(outcome)}`);
    expect(outcome.legs?.map((l) => (l.definite && l.accepted ? l.venueRef : null))).toEqual(['77', '78', '79']);
  });

  it('an agent key signs it too, and orders signed together without a fee carry no builder field', async () => {
    const venue = venueWith(fakeVenue());
    const spot = (key: string, side: 'buy' | 'sell') =>
      order({ symbol: 'PURR-USDC', side, amount: a('10'), price: a('0.5'), clientOrderKey: `split:test-user:PURR:${key}` });
    const prepared = await venue.prepare(account, agentSigner, together(spot('1', 'buy'), spot('2', 'sell')));
    expect(prepared.builderFee).toBeNull();
    const action = {
      type: 'order',
      orders: [
        { a: 10000, b: true, p: '0.5', s: '10', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid(spot('1', 'buy')) },
        { a: 10000, b: false, p: '0.5', s: '10', r: false, t: { limit: { tif: 'Gtc' } }, c: cloid(spot('2', 'sell')) },
      ],
      grouping: 'na',
    };
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(action, null, BigInt(prepared.nonce)));
  });

  it('one order refused and the others placed: each leg is its own answer, in the order sent, read back by its own id', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, together(ethBuy, ethBuy2, btcSell));
    fake.exchange.push(
      ok({
        type: 'order',
        data: {
          statuses: [
            { resting: { oid: 77 } },
            { error: 'Order must have minimum value of $10.' },
            { error: 'Insufficient margin to place order. asset=0' },
          ],
        },
      }),
    );
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`expected the action taken, got ${JSON.stringify(outcome)}`);
    const [placed, small, unfunded] = outcome.legs!;
    expect(placed).toMatchObject({ definite: true, accepted: true, venueRef: '77', order: { venueClientOrderId: cloid(ethBuy) } });
    expect(small).toMatchObject({
      definite: true,
      accepted: false,
      refusal: { code: 'venue_rejected', detail: 'Order must have minimum value of $10.' },
    });
    expect(unfunded).toMatchObject({
      definite: true,
      accepted: false,
      refusal: { code: 'insufficient_balance', detail: `${btcSell.symbol}: Insufficient margin to place order.` },
    });
  });

  it('a whole-action error refuses them all; an answer that is lost, unreadable, short, or names a used client id is no answer', async () => {
    const statuses = (...s: unknown[]) => ok({ type: 'order', data: { statuses: s } });
    const cases: [Answer, string][] = [
      [err('Builder fee has not been approved.'), 'builder_fee_not_approved'],
      [statuses({ resting: { oid: 77 } }), 'unknown'],
      [statuses({ resting: { oid: 77 } }, { surprise: 1 }), 'unknown'],
      [statuses({ resting: { oid: 77 } }, { error: 'Duplicate cloid: order already exists' }), 'unknown'],
      [{ status: 502, body: 'bad gateway' }, 'unknown'],
      ['timeout', 'unknown'],
    ];
    for (const [answer, expected] of cases) {
      const fake = fakeVenue();
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, ownerSigner, together(ethBuy, ethBuy2));
      fake.exchange.push(answer);
      const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
      expect(outcome.definite ? (outcome.accepted ? 'accepted' : outcome.refusal.code) : 'unknown', JSON.stringify(answer)).toBe(expected);
    }
  });

  it('refused before anything is signed: one order, more than 10, a key twice, a trigger, an attached order, two different fees', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const nth = (i: number) => order({ clientOrderKey: `split:test-user:ETH-PERP:1:${i}` });
    await refusedWith(venue.prepare(account, ownerSigner, together(nth(1))), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, together(...Array.from({ length: 11 }, (_, i) => nth(i + 1)))), 'not_offered');
    await venue.prepare(account, ownerSigner, together(...Array.from({ length: 10 }, (_, i) => nth(i + 1))));
    await refusedWith(venue.prepare(account, ownerSigner, together(nth(1), nth(1))), 'venue_rejected');
    const stop = order({
      clientOrderKey: 'split:test-user:ETH-PERP:1:9',
      side: 'sell',
      reduceOnly: true,
      trigger: { role: 'stop_loss', source: 'mark', price: a('1900') },
    });
    await refusedWith(venue.prepare(account, ownerSigner, together(nth(1), stop)), 'not_offered');
    const attached = order({ clientOrderKey: 'split:test-user:ETH-PERP:1:8', parentClientOrderKey: nth(1).clientOrderKey });
    await refusedWith(venue.prepare(account, ownerSigner, together(nth(1), attached)), 'not_offered');
    const mixed = await refusedWith(venue.prepare(account, ownerSigner, together(ethBuy, nth(2))), 'not_offered');
    expect(mixed.refusal.detail).toMatch(/one builder fee/);
    await refusedWith(
      venue.prepare(account, ownerSigner, together(ethBuy, { ...ethBuy2, builderFee: { builder: BUILDER, feeBps: a('0.4') } })),
      'not_offered',
    );
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  it("each order's builder fee is checked as an order alone: above the account's approval, nothing is signed", async () => {
    const fake = fakeVenue();
    fake.info.maxBuilderFee = () => 2;
    const venue = venueWith(fake);
    await refusedWith(venue.prepare(account, ownerSigner, together(ethBuy, ethBuy2)), 'builder_fee_not_approved');
    expect(fake.exchangeBodies).toHaveLength(0);
  });
});

describe('an entry signed together with its take profit and stop loss: the venue holds the exits from the fill', () => {
  const FEE = { builder: BUILDER, feeBps: a('0.5') };
  const KEY = 'order:test-user:BTC-PERP:draft-1';
  const entry = (extra: Partial<PlaceUserOrderIntent> = {}) =>
    order({
      symbol: 'BTC-PERP',
      type: 'market',
      timeInForce: 'IOC',
      amount: a('0.02'),
      price: a('65000'),
      clientOrderKey: `${KEY}:entry`,
      builderFee: FEE,
      ...extra,
    });
  const exit = (role: 'stop_loss' | 'take_profit', trigger: string, worst: string, extra: Partial<PlaceUserOrderIntent> = {}) =>
    entry({
      side: 'sell',
      price: a(worst),
      reduceOnly: true,
      clientOrderKey: `${KEY}:${role}`,
      parentClientOrderKey: `${KEY}:entry`,
      trigger: { role, source: 'mark', price: a(trigger) },
      ...extra,
    });
  const stop = exit('stop_loss', '63000', '56700');
  const target = exit('take_profit', '70000', '63000');
  const group = (...orders: PlaceUserOrderIntent[]): VenueIntent => ({ kind: 'place_orders', actionKey: KEY, orders });
  const cloid = (o: PlaceUserOrderIntent) => venueClientOrderId(HL_TESTNET_VENUE_ID, o.clientOrderKey);
  const statuses = (...s: unknown[]) => ok({ type: 'order', data: { statuses: s } });
  const filled = { filled: { totalSz: '0.02', avgPx: '64010', oid: 90 } };
  const asked = (venueStatus: string) => (b: Record<string, unknown>) => {
    const isEntry = b.oid === cloid(entry());
    const role = b.oid === cloid(stop) ? 'Stop Market' : 'Take Profit Market';
    return {
      status: 'order',
      order: {
        status: isEntry ? venueStatus : 'open',
        statusTimestamp: NOW,
        order: {
          coin: 'BTC',
          side: isEntry ? 'B' : 'A',
          limitPx: '65000',
          sz: isEntry && venueStatus === 'filled' ? '0' : '0.02',
          origSz: '0.02',
          oid: isEntry ? 90 : 91,
          cloid: b.oid,
          tif: isEntry ? 'Gtc' : null,
          orderType: isEntry ? 'Limit' : role,
          reduceOnly: !isEntry,
          ...(isEntry ? {} : { isTrigger: true, triggerPx: b.oid === cloid(stop) ? '63000' : '70000', triggerCondition: 'N/A' }),
        },
      },
    };
  };
  const sent = async (answer: Answer, orders = [entry(), stop, target], venueStatus = 'filled') => {
    const fake = fakeVenue();
    fake.info.orderStatus = asked(venueStatus);
    fake.exchange.push(answer);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, agentSigner, group(...orders));
    return { fake, venue, prepared, outcome: await venue.submit(prepared, await sign(agentKey, prepared)) };
  };
  const words = (outcome: VenueSubmitOutcome) =>
    !outcome.definite
      ? 'unknown'
      : outcome.accepted
        ? (outcome.legs ?? []).map((l) => (!l.definite ? 'unknown' : l.accepted ? 'taken' : l.refusal.code))
        : outcome.refusal.code;

  // Catches: exits signed in another order, size or grouping than Hyperliquid's own SDK signs, so the venue takes the entry and
  // drops or never ties the stop; types see only strings, and the SDK's recorded vectors were for single orders.
  it("signs byte for byte what the venue's own SDK signs for the same entry, stop and take profit, with and without our fee", async () => {
    const { l1 } = JSON.parse(readFileSync(new URL('./fixtures/hl-python-sdk-signing-vectors.json', import.meta.url), 'utf8')) as {
      l1: { test: string; action: MsgpackValue }[];
    };
    const [bare, withFee] = l1.filter((v) => v.test.includes('grouping normalTpsl')).map((v) => v.action);
    expect(bare && withFee).toBeTruthy();
    for (const [sdk, fee] of [
      [bare, null],
      [withFee, FEE],
    ] as const) {
      const fake = fakeVenue();
      fake.info.orderStatus = asked('filled');
      const venue = venueWith(fake);
      const orders = [entry(), stop, target].map((o) => ({ ...o, builderFee: fee }));
      const prepared = await venue.prepare(account, agentSigner, group(...orders));
      expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(sdk!, null, BigInt(prepared.nonce)));
      fake.exchange.push(statuses(filled, 'waitingForTrigger', 'waitingForTrigger'));
      await venue.submit(prepared, await sign(agentKey, prepared));
      expect(fake.exchangeBodies).toHaveLength(1);
      expect(JSON.stringify(fake.exchangeBodies[0]!.action)).toBe(JSON.stringify(sdk));
    }
  });

  // Catches: the entry's client id missing from the prepared action, so an answer that never comes can't be read back and the
  // screen offers the order again; the field is nullable, so types allow the loss.
  it("names the entry's client id, so an unanswered action is read back by it", async () => {
    const { prepared, outcome } = await sent('timeout');
    expect(prepared.venueClientOrderId).toBe(cloid(entry()));
    expect(words(outcome)).toBe('unknown');
  });

  // Catches: an exit the venue refused reported as taken, or an entry thrown away because its exit was refused: the trader believes
  // a stop stands, or opens the position twice; every shape here is a well-typed outcome.
  it('each answer leg by leg: taken, an exit refused beside a taken entry, a refused entry, one error for all, and no clear answer', async () => {
    const cases: [Answer, ReturnType<typeof words>][] = [
      [statuses(filled, 'waitingForTrigger', 'waitingForTrigger'), ['taken', 'taken', 'taken']],
      [statuses(filled, { resting: { oid: 91 } }, { resting: { oid: 92 } }), ['taken', 'taken', 'taken']],
      [statuses(filled, { error: 'Invalid TP/SL price.' }, 'waitingForTrigger'), ['taken', 'venue_rejected', 'taken']],
      [statuses({ error: 'Insufficient margin to place order. asset=0' }), 'insufficient_balance'],
      [statuses({ error: 'Insufficient margin to place order. asset=0' }, 'waitingForFill', 'waitingForFill'), 'insufficient_balance'],
      [statuses({ error: 'Order could not immediately match against any resting orders. asset=0' }), 'venue_rejected'],
      [err('Must deposit before performing actions.'), 'venue_rejected'],
      [statuses(filled, 'waitingForTrigger'), 'unknown'],
      [statuses(filled, 'waitingForTrigger', { surprise: 1 }), 'unknown'],
      [statuses(filled, { error: 'Duplicate cloid: order already exists' }, 'waitingForTrigger'), 'unknown'],
      [{ status: 502, body: 'bad gateway' }, 'unknown'],
      ['timeout', 'unknown'],
    ];
    for (const [answer, expected] of cases) expect(words((await sent(answer)).outcome), JSON.stringify(answer)).toEqual(expected);
  });

  // Catches: an exit behind a resting entry read as a live stop, so the desk says "protected" for a position nothing closes; the
  // venue reports both as open, and only the entry's own answer tells them apart.
  it('an exit behind an entry that rests waits for it; behind an entry that filled it stands now', async () => {
    const legOf = (outcome: VenueSubmitOutcome, i: number) => {
      const leg = outcome.definite && outcome.accepted ? outcome.legs?.[i] : undefined;
      return leg?.definite && leg.accepted ? leg.order : null;
    };
    const limit = entry({ type: 'limit', timeInForce: 'GTC', price: a('60000') });
    const rests = await sent(statuses({ resting: { oid: 90 } }, 'waitingForFill'), [limit, stop], 'open');
    expect(legOf(rests.outcome, 1)).toMatchObject({ status: 'open', waitsForEntry: true, parentClientOrderId: cloid(limit) });
    const now = await sent(statuses(filled, 'waitingForTrigger'), [entry(), stop]);
    expect(legOf(now.outcome, 1)?.trigger?.state).toBe('waiting');
    expect(legOf(now.outcome, 1)?.waitsForEntry).toBeUndefined();
  });

  // Catches: the open-orders read calling an untriggered child a live stop on every screen opened after the order; the venue lists
  // the child twice and only the entry's `children` says it waits.
  it("the open orders read marks an exit listed under a resting entry's children, and only that one", async () => {
    const fake = fakeVenue();
    const line = (oid: number, extra: Record<string, unknown>) => ({
      coin: 'BTC',
      side: 'A',
      limitPx: '56700',
      sz: '0.02',
      origSz: '0.02',
      oid,
      timestamp: NOW,
      triggerCondition: 'Price below 63000',
      isTrigger: true,
      triggerPx: '63000',
      isPositionTpsl: false,
      reduceOnly: true,
      orderType: 'Stop Market',
      tif: null,
      cloid: `0x${String(oid).padStart(32, '0')}`,
      children: [],
      ...extra,
    });
    const child = line(91, {});
    const parent = line(90, {
      side: 'B',
      limitPx: '60000',
      triggerCondition: 'N/A',
      isTrigger: false,
      triggerPx: '0.0',
      reduceOnly: false,
      orderType: 'Limit',
      tif: 'Gtc',
      cloid: cloid(entry()).toUpperCase().replace('0X', '0x'),
      children: [child],
    });
    fake.info.frontendOpenOrders = () => [parent, child, line(92, {})];
    const { value } = await venueWith(fake).openOrders(account);
    expect(value.map((o) => [o.venueOrderId, o.waitsForEntry ?? false, o.parentClientOrderId ?? null])).toEqual([
      ['90', false, null],
      ['91', true, cloid(entry())],
      ['92', false, null],
    ]);
  });

  // Catches: a group that could open or close something the review never showed: an exit for another market, side, size or entry,
  // two stops, exits on a closing order, or an exit that isn't reduce-only; each is a well-typed order.
  it('refuses, before anything is signed, a group whose exits are not exactly the exits of its entry', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const wrong: PlaceUserOrderIntent[][] = [
      [entry({ reduceOnly: true }), stop],
      [stop, entry()],
      [entry(), { ...stop, parentClientOrderKey: null }],
      [entry(), { ...stop, parentClientOrderKey: 'order:test-user:BTC-PERP:draft-2:entry' }],
      [entry(), { ...stop, symbol: 'ETH-PERP', price: a('1500'), trigger: { role: 'stop_loss', source: 'mark', price: a('1700') } }],
      [entry(), { ...stop, side: 'buy' }],
      [entry(), { ...stop, amount: a('0.01') }],
      [entry(), { ...stop, reduceOnly: false }],
      [entry(), stop, exit('stop_loss', '62000', '55800', { clientOrderKey: `${KEY}:stop_loss_2` })],
      [entry(), stop, entry({ clientOrderKey: `${KEY}:entry_2` })],
    ];
    for (const orders of wrong) await refusedWith(venue.prepare(account, agentSigner, group(...orders)), 'not_offered');
    expect(fake.exchangeBodies).toHaveLength(0);
  });
});

describe('an entry that waits for its price: the venue holds the trigger and opens the position when the mark reaches it', () => {
  const FEE = { builder: BUILDER, feeBps: a('0.5') };
  const breakout = (extra: Partial<PlaceUserOrderIntent> = {}) =>
    order({
      symbol: 'BTC-PERP',
      type: 'market',
      timeInForce: 'IOC',
      amount: a('0.02'),
      price: a('67980'),
      trigger: { role: 'stop_loss', source: 'mark', price: a('66000') },
      clientOrderKey: 'order:test-user:BTC-PERP:breakout',
      ...extra,
    });
  const touch = breakout({
    side: 'sell',
    type: 'limit',
    timeInForce: 'GTC',
    price: a('70000'),
    trigger: { role: 'take_profit', source: 'mark', price: a('70000') },
    clientOrderKey: 'order:test-user:BTC-PERP:touch',
  });
  const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, breakout().clientOrderKey);
  const record = (extra: Record<string, unknown> = {}) => ({
    coin: 'BTC',
    side: 'B',
    limitPx: '67980',
    sz: '0.02',
    origSz: '0.02',
    oid: 90,
    cloid,
    tif: null,
    timestamp: NOW,
    orderType: 'Stop Market',
    reduceOnly: false,
    isTrigger: true,
    triggerPx: '66000',
    triggerCondition: 'Price above 66000',
    children: [],
    ...extra,
  });
  const waiting = () => ({ status: 'order', order: { status: 'open', statusTimestamp: NOW, order: record() } });
  const sent = async (answer: Answer) => {
    const fake = fakeVenue();
    fake.info.orderStatus = waiting;
    fake.exchange.push(answer);
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, agentSigner, breakout({ builderFee: FEE }));
    return { fake, venue, prepared, outcome: await venue.submit(prepared, await sign(agentKey, prepared)) };
  };

  // Catches: a breakout signed as a touch (sl and tp swapped) or as reduce-only, so it fires at once or never opens anything; both
  // are well-typed orders the venue takes.
  it("signs byte for byte what the venue's own SDK signs, for the trading session, with and without our fee", async () => {
    const { l1 } = JSON.parse(readFileSync(new URL('./fixtures/hl-python-sdk-signing-vectors.json', import.meta.url), 'utf8')) as {
      l1: { test: string; action: MsgpackValue }[];
    };
    const sdk = l1.filter((v) => v.test.includes('an entry waiting for its price')).map((v) => v.action);
    const intents = [breakout(), breakout({ builderFee: FEE }), touch];
    expect(sdk).toHaveLength(intents.length);
    for (const [i, intent] of intents.entries()) {
      const fake = fakeVenue();
      const venue = venueWith(fake);
      const prepared = await venue.prepare(account, agentSigner, intent);
      expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(sdk[i]!, null, BigInt(prepared.nonce)));
      fake.exchange.push(orderStatus('waitingForTrigger'));
      await venue.submit(prepared, await sign(agentKey, prepared));
      expect(fake.exchangeBodies.map((b) => JSON.stringify(b.action))).toEqual([JSON.stringify(sdk[i])]);
    }
  });

  // Catches: an answer that never came, or a repeated one, read as a refusal, so the trader places the breakout a second time and
  // both fire; each is a well-typed outcome.
  it('says taken, refused or unknown for each answer, and an unknown one is read back by its id as the entry still waiting', async () => {
    const cases: [Answer, string][] = [
      [orderStatus('waitingForTrigger'), 'taken'],
      [orderStatus({ resting: { oid: 90 } }), 'taken'],
      [orderStatus({ error: 'Invalid TP/SL price. asset=0' }), 'venue_rejected'],
      [orderStatus({ error: 'Insufficient margin to place order. asset=0' }), 'insufficient_balance'],
      [orderStatus({ error: 'Duplicate cloid: order already exists' }), 'unknown'],
      [{ status: 502, body: 'bad gateway' }, 'unknown'],
      ['timeout', 'unknown'],
    ];
    for (const [answer, expected] of cases) {
      const { outcome } = await sent(answer);
      const word = !outcome.definite ? 'unknown' : outcome.accepted ? 'taken' : outcome.refusal.code;
      expect(word, JSON.stringify(answer)).toBe(expected);
    }
    const lost = await sent('timeout');
    const { value } = await lost.venue.orderByClientId(account, lost.prepared.venueClientOrderId!);
    expect(value).toMatchObject({ status: 'open', reduceOnly: false, origin: 'user', locked: a('0'), trigger: { state: 'waiting' } });
    expect(lost.fake.exchangeBodies).toHaveLength(1);
  });

  // Catches: the review showing today's book for a fill that comes later, or the margin as locked now; both are plausible amounts.
  it('previews the whole order at its worst price, leaves what is held before it fires unknown, and reads no book', async () => {
    const fake = fakeVenue();
    fake.info.userFees = () => ({
      userCrossRate: '0.00045',
      userAddRate: '0.00015',
      userSpotCrossRate: '0.0007',
      userSpotAddRate: '0.0004',
    });
    const { value } = await venueWith(fake).preview(account, breakout({ builderFee: FEE }));
    expect(value).toMatchObject({
      role: 'taker',
      lock: { asset: 'USDC-PERP', amount: a('135.96') },
      venueFee: { known: true, value: { amount: a('0.61182') } },
      builderFee: { known: true, value: { amount: a('0.06798') } },
      atTrigger: { holds: { known: false } },
      refusal: null,
    });
    expect(fake.infoTypes).not.toContain('l2Book');
    expect(fake.exchangeBodies).toHaveLength(0);
  });

  // Catches: an entry the venue ended for missing margin or an empty book shown only as "canceled", so a trader believes the
  // breakout was never reached; the status word is the only difference between them.
  it('says why a fired entry ended: missing margin with what filled, or no order within its worst price', async () => {
    const ended = async (status: string, extra: Record<string, unknown> = {}) => {
      const fake = fakeVenue();
      fake.info.historicalOrders = () => [
        {
          order: record({ isTrigger: false, triggerPx: '0.0', triggerCondition: 'Triggered', ...extra }),
          status,
          statusTimestamp: NOW + 2,
        },
        { order: record(), status: 'triggered', statusTimestamp: NOW + 1 },
        { order: record(), status: 'open', statusTimestamp: NOW },
      ];
      return (await venueWith(fake).orderHistory(account)).value[0]!.order;
    };
    expect(await ended('marginCanceled', { sz: '0.015' })).toMatchObject({
      status: 'canceled',
      cancelReason: 'margin',
      filled: a('0.005'),
      trigger: { price: a('66000'), state: 'triggered' },
    });
    expect(await ended('perpMarginRejected')).toMatchObject({
      status: 'rejected',
      cancelReason: 'margin',
      trigger: { state: 'failed', failure: 'the account did not have enough free margin when the trigger was reached' },
    });
    expect((await ended('marketOrderNoLiquidityRejected')).trigger).toMatchObject({
      state: 'failed',
      failure: 'the book held no order within the worst price when the trigger was reached',
    });
  });

  // Catches: an entry sent with a worst price its own trigger already passed, or on spot, where the venue takes no trigger; the
  // fields are all valid on their own.
  it('refuses, before anything is signed, an entry the venue could only fill wrongly or not at all', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const wrong = [
      breakout({ price: a('65900') }),
      breakout({ timeInForce: 'GTC' }),
      { ...touch, timeInForce: 'IOC' as const },
      breakout({ parentClientOrderKey: 'order:test-user:BTC-PERP:entry' }),
      breakout({ symbol: 'PURR-USDC', amount: a('10'), price: a('0.3'), trigger: { role: 'stop_loss', source: 'mark', price: a('0.2') } }),
    ];
    for (const intent of wrong) await refusedWith(venue.prepare(account, agentSigner, intent), 'not_offered');
    expect(fake.exchangeBodies).toHaveLength(0);
  });
});

describe('our builder fees as the venue records them: its totals and its claims (J-derivatives-17, J-ops-console-27 #8)', () => {
  const BUILDER_ALONE = {
    referredBy: null,
    cumVlm: '0.0',
    unclaimedRewards: '11.28104499',
    claimedRewards: '0.0',
    builderRewards: '11.28104499',
    referrerState: { stage: 'needToTrade', data: { required: '10000.0' } },
    rewardHistory: [],
    tokenToState: [[0, { cumVlm: '0.0', unclaimedRewards: '11.28104499', claimedRewards: '0.0', builderRewards: '11.28104499' }]],
  };
  const CLAIMED = {
    tokenToState: [
      [1, { cumVlm: '0.0', unclaimedRewards: '12.5', claimedRewards: '0.0', builderRewards: '12.5' }],
      [0, { cumVlm: '0.0', unclaimedRewards: '1.75', claimedRewards: '1.25', builderRewards: '3.0' }],
    ],
  };
  const WITH_REFERRALS = {
    tokenToState: [
      [
        0,
        {
          cumVlm: '19956.22',
          unclaimedRewards: '573366.48898675',
          claimedRewards: '32541943.9144666605',
          builderRewards: '30451922.4815499',
        },
      ],
    ],
  };
  const LEDGER = [
    { time: NOW - 5_000, hash: '0x' + 'aa'.repeat(32), delta: { type: 'deposit', usdc: '100.0' } },
    { time: NOW - 2_000, hash: '0x' + 'BB'.repeat(32), delta: { type: 'rewardsClaim', amount: '1.0', token: 'USDC' } },
    { time: NOW - 1_000, hash: '0x' + 'BB'.repeat(32), delta: { type: 'rewardsClaim', amount: '0.25', token: 'USDC' } },
  ];

  it("the venue's earned total per fee asset is builderRewards, and what is left is unclaimedRewards", async () => {
    const fake = fakeVenue();
    fake.info.referral = (body) => (body.user === BUILDER ? CLAIMED : {});
    const totals = (await venueWith(fake).builderTotals(BUILDER.toUpperCase().replace('0X', '0x'))).value;
    expect(totals).toEqual({
      known: true,
      value: {
        builder: BUILDER,
        assets: [
          { asset: 'PURR', earned: a('12.5'), unclaimed: a('12.5') },
          { asset: 'USDC', earned: a('3'), unclaimed: a('1.75') },
        ],
      },
    });
  });

  it('the live answer of an address with builder rewards alone reads exactly', async () => {
    const fake = fakeVenue();
    fake.info.referral = () => BUILDER_ALONE;
    expect((await venueWith(fake).builderTotals(BUILDER)).value).toEqual({
      known: true,
      value: { builder: BUILDER, assets: [{ asset: 'USDC', earned: a('11.28104499'), unclaimed: a('11.28104499') }] },
    });
  });

  it('an address with no rewards yet reads known and empty, never not known', async () => {
    const fake = fakeVenue();
    fake.info.referral = () => ({ ...BUILDER_ALONE, tokenToState: [] });
    expect((await venueWith(fake).builderTotals(BUILDER)).value).toEqual({ known: true, value: { builder: BUILDER, assets: [] } });
  });

  it("referral rewards mixed in: the builder's own unclaimed figure is not known, and no claim is collected as ours", async () => {
    const fake = fakeVenue();
    fake.info.referral = () => WITH_REFERRALS;
    fake.info.userNonFundingLedgerUpdates = () => LEDGER;
    const venue = venueWith(fake);
    expect((await venue.builderTotals(BUILDER)).value).toEqual({ known: false });
    await refusedWith(venue.builderClaims(BUILDER), 'not_offered');
  });

  it("each rewardsClaim is one claim, oldest first, its id the entry's hash and its place among the same hash", async () => {
    const fake = fakeVenue();
    fake.info.referral = () => CLAIMED;
    fake.info.userNonFundingLedgerUpdates = (body) => {
      expect(body).toMatchObject({ user: BUILDER, startTime: 0 });
      return LEDGER;
    };
    const hash = '0x' + 'bb'.repeat(32);
    expect((await venueWith(fake).builderClaims(BUILDER)).value).toEqual([
      { claimId: hash, builder: BUILDER, asset: 'USDC', amount: a('1'), claimedAt: new Date(NOW - 2_000) },
      { claimId: `${hash}/1`, builder: BUILDER, asset: 'USDC', amount: a('0.25'), claimedAt: new Date(NOW - 1_000) },
    ]);
  });

  it('a reward in a token spotMeta does not list fails loudly, never as zero', async () => {
    const fake = fakeVenue();
    fake.info.referral = () => ({ tokenToState: [[999, { unclaimedRewards: '1', claimedRewards: '0', builderRewards: '1' }]] });
    await expect(venueWith(fake).builderTotals(BUILDER)).rejects.toThrow(/referral token 999 is not in spotMeta/);
  });
});

describe("sub-accounts: the venue's own createSubAccount, subAccountTransfer and subAccounts list (#14496, J-derivatives-05 #6 #7)", () => {
  const SUB = '0x1d9470d4b963f552e6f671a81619d395877bf409';
  const open = { kind: 'create_sub_account', name: 'TEST desk', subAccountKey: 'own:sub-account:test-user:desk' } as const;
  const into = {
    kind: 'sub_account_transfer',
    subAccount: SUB,
    direction: 'into_sub_account',
    asset: subAccountTransferAssetOf({}, PERP_COLLATERAL_ASSET),
    amount: a('250'),
    moveKey: 'own:move:test-user:1',
  } as const;
  const libraryHash = (action: Record<string, unknown>, nonce = NOW) => createL1ActionHash({ action, nonce }).toLowerCase();

  it('opening one: the owner signs createSubAccount on the main account, and the venue names its address in the answer', async () => {
    const fake = fakeVenue();
    fake.exchange.push(ok({ type: 'createSubAccount', data: SUB.toUpperCase().replace('0X', '0x') }));
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, open);
    const typed = prepared.typedData as L1TypedData;
    expect(typed.primaryType).toBe('Agent');
    expect(typed.message.connectionId.toLowerCase()).toBe(libraryHash({ type: 'createSubAccount', name: 'TEST desk' }));
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({ definite: true, accepted: true, venueRef: SUB });
    expect(fake.exchangeBodies).toHaveLength(1);
    expect(fake.exchangeBodies[0]).toMatchObject({
      action: { type: 'createSubAccount', name: 'TEST desk' },
      nonce: NOW,
      vaultAddress: null,
    });
  });

  it('refuses a name the venue would refuse, a session key, and a sub-account opening another, before anything is signed', async () => {
    const venue = venueWith(fakeVenue());
    const long = await refusedWith(venue.prepare(account, ownerSigner, { ...open, name: 'TEST seventeen ch' }), 'venue_rejected');
    expect(long.refusal.detail).toBe('a sub-account name is at most 16 characters on this venue: "TEST seventeen ch" has 17');
    await refusedWith(venue.prepare(account, ownerSigner, { ...open, name: '  ' }), 'venue_rejected');
    await refusedWith(venue.prepare(account, agentSigner, open), 'agent_not_permitted');
    await refusedWith(venue.prepare({ ...account, subAccount: SUB }, ownerSigner, open), 'not_offered');
  });

  it("a move: the owner signs subAccountTransfer, the perpetual account's USDC in whole millionths, each way", async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, into);
    const action = { type: 'subAccountTransfer', subAccountUser: SUB, isDeposit: true, usd: 250_000_000 };
    expect((prepared.typedData as L1TypedData).message.connectionId.toLowerCase()).toBe(libraryHash(action));
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toMatchObject({ definite: true, accepted: true });
    expect(fake.exchangeBodies[0]).toMatchObject({ action, nonce: NOW, vaultAddress: null });

    const back = await venue.prepare(account, ownerSigner, {
      ...into,
      direction: 'out_of_sub_account',
      amount: a('0.000001'),
      moveKey: 'own:move:test-user:2',
    });
    expect((back.typedData as L1TypedData).message.connectionId.toLowerCase()).toBe(
      libraryHash({ type: 'subAccountTransfer', subAccountUser: SUB, isDeposit: false, usd: 1 }, Number(back.nonce)),
    );
  });

  it('the venue refuses a move past free balance in its words, and nothing is called moved', async () => {
    const fake = fakeVenue();
    fake.exchange.push(err('Insufficient balance for transfer'));
    const venue = venueWith(fake);
    const prepared = await venue.prepare(account, ownerSigner, into);
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toMatchObject({ definite: true, accepted: false });
  });

  it('refuses spot USDC, a move finer than a millionth, a malformed sub-account and a session key before anything is signed', async () => {
    const venue = venueWith(fakeVenue());
    const spot = await refusedWith(
      venue.prepare(account, ownerSigner, { ...into, asset: subAccountTransferAssetOf({}, 'USDC') }),
      'not_offered',
    );
    expect(spot.refusal.detail).toBe("only the perpetual account's USDC moves between the main account and a sub-account here");
    expect(subAccountTransferAssetOf(venue.venue, 'USDC')).toBe(into.asset);
    await refusedWith(venue.prepare(account, ownerSigner, { ...into, amount: a('1.0000001') }), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, { ...into, subAccount: 'desk' }), 'venue_rejected');
    await refusedWith(venue.prepare(account, agentSigner, into), 'agent_not_permitted');
  });

  it("lists the owner's sub-accounts by the address the venue gave each; none is an empty list, never an error", async () => {
    const fake = fakeVenue();
    const asked: unknown[] = [];
    fake.info.subAccounts = (body) => {
      asked.push(body);
      return [
        { name: 'TEST desk', subAccountUser: SUB.toUpperCase().replace('0X', '0x'), master: OWNER, clearinghouseState: {}, spotState: {} },
      ];
    };
    const venue = venueWith(fake);
    expect((await venue.subAccounts(account)).value).toEqual([{ subAccount: SUB, name: 'TEST desk' }]);
    expect(asked).toEqual([{ type: 'subAccounts', user: OWNER }]);
    fake.info.subAccounts = () => null;
    expect((await venueWith(fake).subAccounts(account)).value).toEqual([]);
    await refusedWith(venue.subAccounts({ ...account, subAccount: SUB }), 'venue_rejected');
  });

  it('what the venue asks before it opens one: the volume it needs, and what it counts for this owner, over the venue protocol too', async () => {
    const fake = fakeVenue();
    const asked: unknown[] = [];
    fake.info.userRateLimit = (body) => {
      asked.push(body);
      return { cumVlm: '40.5', nRequestsUsed: 3, nRequestsCap: 10_040 };
    };
    const venue = venueWith(fake);
    expect((await venue.subAccountOpening(account)).value).toEqual({ volumeRule: { neededVolume: a('100000'), tradedVolume: a('40.5') } });
    expect(asked).toEqual([{ type: 'userRateLimit', user: OWNER }]);
    await refusedWith(venue.subAccountOpening({ ...account, subAccount: SUB }), 'venue_rejected');
    const [status, body] = await answerUserVenue(
      venue,
      { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
      { method: 'POST', path: '/sub-account-opening', rawBody: JSON.stringify(encodeVenueWire({ account })) },
    );
    expect(status).toBe(200);
    expect(decodeVenueWire(body)).toMatchObject({ value: { volumeRule: { neededVolume: a('100000'), tradedVolume: a('40.5') } } });
    fake.info.userRateLimit = () => ({});
    await expect(venueWith(fake).subAccountOpening(account)).rejects.toThrow(/traded volume/);
  });

  const moved = (hash: string, time: number, usdc: string, user: string, destination: string) => ({
    time,
    hash,
    delta: { type: 'subAccountTransfer', usdc, user, destination },
  });
  const sendMove = async (venue: ReturnType<typeof venueWith>, intent: SubAccountTransferIntent) => {
    const prepared = await venue.prepare(account, ownerSigner, intent);
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toMatchObject({ definite: true, accepted: true });
    return prepared.nonce;
  };

  it("J-agents-21 #3: a move this instance sent reads back by its nonce from the venue's ledger entry, each way; one it never sent reads null", async () => {
    const fake = fakeVenue();
    const asked: unknown[] = [];
    const venue = venueWith(fake);
    const nonce = await sendMove(venue, into);
    fake.info.userNonFundingLedgerUpdates = (body) => {
      asked.push(body);
      return [
        { time: NOW + 1, hash: '0x01', delta: { type: 'deposit', usdc: '250' } },
        moved('0x02', NOW + 2, '250.0', SUB, OWNER),
        moved('0x03', NOW + 3, '25', OWNER, SUB),
        moved('0x04', NOW + 4, '250.0', OWNER.toUpperCase().replace('0X', '0x'), SUB),
      ];
    };
    expect((await venue.transfer(account, nonce)).value).toEqual({
      nonce,
      subAccount: SUB,
      direction: 'into_sub_account',
      asset: PERP_COLLATERAL_ASSET,
      amount: a('250'),
      status: 'done',
      settledAt: new Date(NOW + 4),
    });
    expect(asked).toEqual([{ type: 'userNonFundingLedgerUpdates', user: OWNER, startTime: Number(nonce) - 60_000 }]);

    const back = await sendMove(venue, { ...into, direction: 'out_of_sub_account', amount: a('250'), moveKey: 'own:move:test-user:2' });
    expect((await venue.transfer(account, back)).value).toMatchObject({ direction: 'out_of_sub_account', settledAt: new Date(NOW + 2) });

    expect((await venue.transfer(account, String(Number(back) + 1))).value).toBeNull();
    await refusedWith(venue.transfer({ ...account, subAccount: SUB }, nonce), 'venue_rejected');
    await refusedWith(venue.transfer(account, 'abc'), 'venue_rejected');
  });

  it('a move sent but not on the ledger reads null; two equal moves each read their own entry, never the same one', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    fake.info.userNonFundingLedgerUpdates = () => [];
    const first = await sendMove(venue, into);
    expect((await venue.transfer(account, first)).value).toBeNull();
    const second = await sendMove(venue, { ...into, moveKey: 'own:move:test-user:2' });
    fake.info.userNonFundingLedgerUpdates = () => [moved('0x0b', NOW + 8, '250', OWNER, SUB), moved('0x0a', NOW + 7, '250', OWNER, SUB)];
    expect((await venue.transfer(account, second)).value?.settledAt).toEqual(new Date(NOW + 7));
    expect((await venue.transfer(account, first)).value?.settledAt).toEqual(new Date(NOW + 8));
    expect((await venue.transfer(account, second)).value?.settledAt).toEqual(new Date(NOW + 7));
    const solo = venueWith(fake);
    const one = await sendMove(solo, into);
    const two = await sendMove(solo, { ...into, moveKey: 'own:move:test-user:3' });
    fake.info.userNonFundingLedgerUpdates = () => [moved('0x0c', NOW + 9, '250', OWNER, SUB)];
    expect((await solo.transfer(account, one)).value).not.toBeNull();
    expect((await solo.transfer(account, two)).value).toBeNull();
  });

  it('answers a move over the venue protocol, where the strict TEST venue refused it not_offered before (J-agents-21 #3)', async () => {
    const fake = fakeVenue();
    const venue = venueWith(fake);
    const nonce = await sendMove(venue, into);
    fake.info.userNonFundingLedgerUpdates = () => [moved('0x04', NOW + 4, '250', OWNER, SUB)];
    const [status, body] = await answerUserVenue(
      venue,
      { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
      { method: 'POST', path: '/transfer', rawBody: JSON.stringify(encodeVenueWire({ account, nonce })) },
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ value: { nonce, subAccount: SUB, direction: 'into_sub_account', status: 'done' } });
    expect(HYPERLIQUID_NOT_OFFERED.reads).not.toContain('transfer');
  });

  it('answers the list over the venue protocol, where it refused it not_offered before', async () => {
    const fake = fakeVenue();
    fake.info.subAccounts = () => [{ name: 'TEST desk', subAccountUser: SUB, master: OWNER, clearinghouseState: {}, spotState: {} }];
    const [status, body] = await answerUserVenue(
      venueWith(fake),
      { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
      { method: 'POST', path: '/sub-accounts', rawBody: JSON.stringify(encodeVenueWire({ account })) },
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ value: [{ subAccount: SUB, name: 'TEST desk' }] });
  });
});

describe('how the venue takes each asset it lists as a deposit (J-wallet-24 #5 #6)', () => {
  const LISTED = {
    tokens: [
      {
        name: 'USDC',
        szDecimals: 8,
        weiDecimals: 8,
        index: 0,
        evmContract: { address: '0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206', evm_extra_wei_decimals: -2 },
      },
      {
        name: 'PURR',
        szDecimals: 0,
        weiDecimals: 5,
        index: 1,
        evmContract: { address: '0xa9056c15938f9aff34cd497c722ce33db0c2fd57', evm_extra_wei_decimals: 13 },
      },
      { name: 'TEST', szDecimals: 1, weiDecimals: 8, index: 2, evmContract: null },
      { name: 'HYPE', szDecimals: 2, weiDecimals: 8, index: 1105, evmContract: null },
      { name: 'UNLISTED', szDecimals: 2, weiDecimals: 8, index: 7, evmContract: null },
    ],
    universe: [
      { name: 'PURR/USDC', tokens: [1, 0], index: 0 },
      { name: '@1', tokens: [2, 0], index: 1 },
      { name: '@1035', tokens: [1105, 0], index: 1035 },
    ],
  };

  it('one row per asset of a spot market: a linked token and HYPE by the HyperEVM, any other not offered; no words made up', async () => {
    const fake = fakeVenue();
    fake.info.spotMeta = () => LISTED;
    expect((await venueWith(fake).depositRoutes()).value).toEqual([
      { asset: 'HYPE', network: 'HyperEVM', how: null },
      { asset: 'PURR', network: 'HyperEVM', how: null },
      { asset: 'TEST', network: null, how: null },
      { asset: 'USDC', network: 'HyperEVM', how: null },
    ]);
  });

  it('a spot market naming a token spotMeta does not list fails loudly, never as not offered', async () => {
    const fake = fakeVenue();
    fake.info.spotMeta = () => ({ ...LISTED, universe: [{ name: '@9', tokens: [999, 0], index: 9 }] });
    await expect(venueWith(fake).depositRoutes()).rejects.toThrow(/spot market token 999 is not in spotMeta/);
  });
});
