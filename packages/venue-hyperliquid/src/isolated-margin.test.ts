import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueRefusalCode,
  type VenueSignature,
  type VenueSigner,
  type UpdateIsolatedMarginIntent,
} from '@intafaced/venue-contracts';
import { assertSigningAgrees, SigningCrossCheckError } from './cross-check.js';
import { isBuiltIntent, NOT_OFFERED } from './not-offered.js';
import { actionHash, l1TypedData, typedDataDigest, type L1TypedData } from './signing.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, PERP_COLLATERAL_ASSET, type FetchLike } from './venue.js';

/**
 * Adding margin to, or taking it out of, an isolated position on the venue (J-derivatives-06 #2 #3; intafaced #13103):
 * Hyperliquid's `updateIsolatedMargin` (exchange endpoint, "Update isolated margin": `asset`, `isBuy`, `ntli` "with 6
 * decimals, e.g. 1000000 for 1 usd"; the Python SDK sends `isBuy: True` and the signed `float_to_usd_int(amount)`), and
 * the read of how much may be taken out (margining page: `max(initial_margin_required, 0.1 * total_position_value)`).
 */

const a = parseAmount;
const NOW = Date.UTC(2026, 11, 4, 0, 0, 0);

/** TEST keys derived from a label, so every run signs the same bytes. Never a real key. */
const testKey = (label: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST hl wallet ${label}`)));
const ownerKey = testKey('owner');
const agentKey = testKey('agent');
const OWNER = ownerKey.address.toLowerCase();
const AGENT = agentKey.address.toLowerCase();
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const ownerSigner: VenueSigner = { role: 'owner', address: OWNER };
const agentSigner: VenueSigner = { role: 'agent', address: AGENT };

async function sign(key: ReturnType<typeof testKey>, prepared: PreparedVenueAction): Promise<VenueSignature> {
  const signature = await key.signTypedData(prepared.typedData as L1TypedData);
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

interface Position {
  coin: string;
  szi: string;
  positionValue: string;
  marginUsed: string;
  leverage: { type: 'isolated' | 'cross'; value: number; rawUsd?: string };
  liquidationPx: string | null;
}

/** An isolated ETH long: 0.5 at a 2000 mark, 150 of margin at 10x. */
const ETH_LONG: Position = {
  coin: 'ETH',
  szi: '0.5',
  positionValue: '1000',
  marginUsed: '150',
  leverage: { type: 'isolated', value: 10, rawUsd: '-850' },
  liquidationPx: '1730.5',
};

type Answer = { status: number; body: string } | 'timeout';

function fakeVenue(positions: Position[] = [ETH_LONG]) {
  const fake = {
    positions,
    withdrawable: '500',
    exchangeBodies: [] as string[],
    exchange: [] as Answer[],
    /** What the venue holds after it applies a change: the screen's read-back sees it. */
    onApplied: null as null | (() => void),
  };
  const info: Record<string, () => unknown> = {
    meta: () => ({
      universe: [
        { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
        { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
      ],
    }),
    spotMeta: () => ({
      tokens: [
        { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 },
        { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1 },
      ],
      universe: [{ name: 'PURR/USDC', tokens: [1, 0], index: 0 }],
    }),
    extraAgents: () => [{ name: 'auto-top-up', address: AGENT, validUntil: NOW + 86_400_000 }],
    clearinghouseState: () => ({
      marginSummary: { accountValue: '650' },
      withdrawable: fake.withdrawable,
      assetPositions: fake.positions.map((position) => ({ type: 'oneWay', position })),
      time: NOW,
    }),
  };
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (url.endsWith('/info')) {
      const handler = info[String(body.type)];
      if (!handler) return { ok: false, status: 400, text: async () => 'unknown info type' };
      return { ok: true, status: 200, text: async () => JSON.stringify(handler()) };
    }
    fake.exchangeBodies.push(init.body);
    const answer = fake.exchange.shift() ?? { status: 200, body: JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
    if (answer === 'timeout')
      return new Promise((_, reject) =>
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))),
      );
    if (answer.status === 200 && answer.body.includes('"default"')) fake.onApplied?.();
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, text: async () => answer.body };
  };
  const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(NOW), timeoutMs: 50, readBackGapMs: 0 });
  return { fake, venue };
}

const change = (direction: 'add' | 'remove', amount: string, symbol = 'ETH-PERP'): UpdateIsolatedMarginIntent => ({
  kind: 'update_isolated_margin',
  symbol,
  direction,
  amount: a(amount),
  changeKey: `margin:${OWNER}:${symbol.toLowerCase()}:draft-1`,
});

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

describe('the adapter builds update_isolated_margin (#13103)', () => {
  it('is a kind the adapter builds, no longer one it refuses not_offered', () => {
    expect(Object.hasOwn(NOT_OFFERED, 'update_isolated_margin')).toBe(false);
    expect(isBuiltIntent(change('add', '1'))).toBe(true);
  });
});

describe('isolatedMargin: the position and how much may be taken out, read from clearinghouseState', () => {
  it('the limit is the larger of the initial margin at the mark and 10% of the value; what is above it may be taken out', async () => {
    const { venue } = fakeVenue();
    const read = await venue.isolatedMargin(account, 'ETH-PERP');
    expect(read.value).toEqual({
      symbol: 'ETH-PERP',
      side: 'long',
      size: a('0.5'),
      margin: a('150'),
      // 1000 / 10x = 100 against 10% of 1000 = 100.
      minimumMargin: a('100'),
      removable: a('50'),
      free: a('500'),
      asset: PERP_COLLATERAL_ASSET,
      liquidationPrice: { known: true, value: a('1730.5') },
      rule: expect.stringContaining('10% of its value'),
    });
    expect(read.reportedAt).toEqual(new Date(NOW));
  });

  it('at high leverage the 10% floor binds; at low leverage the initial margin does, and nothing may be taken out below it', async () => {
    const high = fakeVenue([{ ...ETH_LONG, leverage: { type: 'isolated', value: 20 } }]);
    // 1000 / 20x = 50, but 10% of 1000 = 100.
    expect((await high.venue.isolatedMargin(account, 'ETH-PERP')).value).toMatchObject({ minimumMargin: a('100'), removable: a('50') });
    const low = fakeVenue([{ ...ETH_LONG, leverage: { type: 'isolated', value: 5 } }]);
    // 1000 / 5x = 200, above the 150 the position holds: nothing may be taken out, never a negative.
    expect((await low.venue.isolatedMargin(account, 'ETH-PERP')).value).toMatchObject({ minimumMargin: a('200'), removable: a('0') });
  });

  it('a short reads as a short, and the limit is rounded up and the removable down to the millionth the venue carries', async () => {
    const { venue } = fakeVenue([{ ...ETH_LONG, szi: '-0.5', positionValue: '1000.0000001', marginUsed: '150.0000009' }]);
    const v = (await venue.isolatedMargin(account, 'ETH-PERP')).value;
    expect(v.side).toBe('short');
    expect(v.minimumMargin).toBe(a('100.000001'));
    expect(v.removable).toBe(a('49.999999'));
  });

  it('refuses in words with no isolated position open, on a cross position, and on spot', async () => {
    await refusedWith(fakeVenue([]).venue.isolatedMargin(account, 'ETH-PERP'), 'venue_rejected');
    await refusedWith(fakeVenue([{ ...ETH_LONG, szi: '0.0' }]).venue.isolatedMargin(account, 'ETH-PERP'), 'venue_rejected');
    const cross = await refusedWith(
      fakeVenue([{ ...ETH_LONG, leverage: { type: 'cross', value: 10 } }]).venue.isolatedMargin(account, 'ETH-PERP'),
      'venue_rejected',
    );
    expect(cross.refusal.detail).toMatch(/cross margin/);
    await refusedWith(fakeVenue().venue.isolatedMargin(account, 'PURR-USDC'), 'not_offered');
  });
});

describe('the signed updateIsolatedMargin matches the venue documented shape', () => {
  for (const [direction, ntli] of [
    ['add', 2_500_000],
    ['remove', -2_500_000],
  ] as const) {
    it(`${direction} 2.5: ntli ${ntli}, in millionths of a dollar, ${direction === 'add' ? 'positive' : 'negative'}`, async () => {
      const { fake, venue } = fakeVenue();
      const prepared = await venue.prepare(account, ownerSigner, change(direction, '2.5'));
      const expected = { type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli };
      expect((prepared.typedData as L1TypedData).primaryType).toBe('Agent');
      expect((prepared.typedData as L1TypedData).message.connectionId).toBe(actionHash(expected, null, BigInt(prepared.nonce)));
      expect(prepared.builderFee).toBeNull();
      expect(fake.exchangeBodies).toEqual([]);

      const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
      expect(outcome).toEqual({ definite: true, accepted: true, venueRef: null, order: null, asOf: new Date(NOW) });
      expect(fake.exchangeBodies).toHaveLength(1);
      const sent = JSON.parse(fake.exchangeBodies[0]!) as { action: unknown; nonce: number; vaultAddress: unknown };
      // Keys in the documented order: the venue hashes the msgpack of the action as sent.
      expect(JSON.stringify(sent.action)).toBe(JSON.stringify(expected));
      expect(sent.nonce).toBe(Number(prepared.nonce));
      expect(sent.vaultAddress).toBeNull();
    });
  }

  it('a sub-account change is signed for the sub-account as the vault', async () => {
    const sub = '0x1719884eb866cb12b2287399b15f7db5e7d775ea';
    const { venue } = fakeVenue();
    const prepared = await venue.prepare({ ...account, subAccount: sub }, ownerSigner, change('add', '1'));
    expect((prepared.typedData as L1TypedData).message.connectionId).toBe(
      actionHash({ type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli: 1_000_000 }, sub, BigInt(prepared.nonce)),
    );
  });

  it('the auto top-up agent may sign an addition', async () => {
    const { fake, venue } = fakeVenue();
    const prepared = await venue.prepare(account, agentSigner, change('add', '5'));
    expect((await venue.submit(prepared, await sign(agentKey, prepared))).definite).toBe(true);
    expect(fake.exchangeBodies).toHaveLength(1);
  });

  it('the library rebuilds the action from its own schema: another key order, an extra or missing key, or an ntli that is not a number, is refused', async () => {
    const nonce = '1796342400000';
    const check = (action: Record<string, unknown>) =>
      assertSigningAgrees({
        action,
        vaultAddress: null,
        nonce,
        typedData: l1TypedData(actionHash(action as never, null, BigInt(nonce))),
      });
    await expect(check({ type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli: -1_000_000 })).resolves.toBeUndefined();
    // Our own hash of a misordered action agrees with itself; the library's rebuild in the documented order does not.
    await expect(check({ type: 'updateIsolatedMargin', isBuy: true, asset: 1, ntli: -1_000_000 })).rejects.toBeInstanceOf(
      SigningCrossCheckError,
    );
    await expect(check({ type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli: 1_000_000, builder: 'x' })).rejects.toBeInstanceOf(
      SigningCrossCheckError,
    );
    await expect(check({ type: 'updateIsolatedMargin', asset: 1, ntli: 1_000_000 })).rejects.toBeInstanceOf(SigningCrossCheckError);
    // An amount sent as a string hashes as a string: the venue reads an integer, so the library's rebuild refuses it.
    await expect(check({ type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli: '1000000' })).rejects.toBeInstanceOf(
      SigningCrossCheckError,
    );
  });
});

describe('a change refused before anything is signed', () => {
  it('taking out more than the venue allows is refused in words, nothing prepared or sent; exactly the limit is signed', async () => {
    const { fake, venue } = fakeVenue();
    const over = await refusedWith(venue.prepare(account, ownerSigner, change('remove', '50.000001')), 'venue_rejected');
    expect(over.refusal.detail).toBe(
      'taking out 50.000001 would leave 99.999999 margin, below the 100 the venue keeps on this position; at most 50 can be taken out',
    );
    await refusedWith(venue.prepare(account, ownerSigner, change('remove', '150')), 'venue_rejected');
    expect(fake.exchangeBodies).toEqual([]);
    const exact = await venue.prepare(account, ownerSigner, change('remove', '50'));
    expect((exact.typedData as L1TypedData).message.connectionId).toBe(
      actionHash({ type: 'updateIsolatedMargin', asset: 1, isBuy: true, ntli: -50_000_000 }, null, BigInt(exact.nonce)),
    );
  });

  it('a removal that was within the limit at prepare and is past it at submit is refused there, and nothing is sent', async () => {
    const { fake, venue } = fakeVenue();
    const prepared = await venue.prepare(account, ownerSigner, change('remove', '40'));
    fake.positions = [{ ...ETH_LONG, marginUsed: '120' }];
    await refusedWith(venue.submit(prepared, await sign(ownerKey, prepared)), 'venue_rejected');
    expect(fake.exchangeBodies).toEqual([]);
  });

  it('an amount finer than a millionth, zero, or on a market with no isolated position, is refused', async () => {
    const { fake, venue } = fakeVenue();
    await refusedWith(venue.prepare(account, ownerSigner, change('add', '1.0000001')), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, change('add', '0')), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, change('add', '1', 'BTC-PERP')), 'venue_rejected');
    await refusedWith(venue.prepare(account, ownerSigner, change('add', '1', 'PURR-USDC')), 'not_offered');
    expect(fake.exchangeBodies).toEqual([]);
  });
});

describe("the venue's answer", () => {
  it("a stated refusal keeps the venue's words, typed", async () => {
    const { fake, venue } = fakeVenue();
    const prepared = await venue.prepare(account, ownerSigner, change('add', '600'));
    fake.exchange.push({ status: 200, body: JSON.stringify({ status: 'err', response: 'Insufficient margin to add' }) });
    const outcome = await venue.submit(prepared, await sign(ownerKey, prepared));
    expect(outcome).toEqual({
      definite: true,
      accepted: false,
      refusal: { venueId: HL_TESTNET_VENUE_ID, code: 'insufficient_balance', detail: 'Insufficient margin to add' },
      asOf: new Date(NOW),
    });
  });

  it('an answer lost after the bytes went out is not definite, never a refusal or an acceptance', async () => {
    for (const [answer, reason] of [
      ['timeout', 'timeout'],
      [{ status: 502, body: 'bad gateway' }, 'venue_error_after_send'],
      [{ status: 200, body: '<html>' }, 'venue_error_after_send'],
    ] as const) {
      const { fake, venue } = fakeVenue();
      const prepared = await venue.prepare(account, ownerSigner, change('add', '1'));
      fake.exchange.push(answer);
      expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toEqual({ definite: false, reason });
    }
    const { fake, venue } = fakeVenue();
    const prepared = await venue.prepare(account, ownerSigner, change('add', '1'));
    fake.exchange.push({ status: 200, body: JSON.stringify({ status: 'err', response: 'Invalid nonce: duplicate nonce 1' }) });
    expect(await venue.submit(prepared, await sign(ownerKey, prepared))).toEqual({ definite: false, reason: 'already_submitted' });
  });

  it('the position read after an applied change is the venue figure after it, not one kept from before', async () => {
    const { fake, venue } = fakeVenue();
    expect((await venue.isolatedMargin(account, 'ETH-PERP')).value.margin).toBe(a('150'));
    const prepared = await venue.prepare(account, ownerSigner, change('add', '25'));
    fake.onApplied = () => {
      fake.positions = [{ ...ETH_LONG, marginUsed: '175' }];
      fake.withdrawable = '475';
    };
    expect((await venue.submit(prepared, await sign(ownerKey, prepared))).definite).toBe(true);
    expect((await venue.isolatedMargin(account, 'ETH-PERP')).value).toMatchObject({ margin: a('175'), removable: a('75'), free: a('475') });
  });
});
