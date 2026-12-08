import { describe, expect, it } from 'vitest';
import { hashTypedData } from 'viem';
import {
  canonicalDecimal,
  keys,
  onStep,
  partOf,
  preparedAnswerSchema,
  submitAnswerSchema,
  sumKnown,
  venuePreviewSchema,
  venueStatusSchema,
  venueWithdrawalSchema,
  walletTypedData,
} from './venue-api';
import { closeMarketPrice, closeWorstPrice } from '../../screens/trade/futures/VenueFuturesDesk';
import { totalToCommit } from '../../screens/trade/futures/VenueTicket';
import { refuseReason } from '../protocol';

// The TEST venue simulator's payload shape (packages/venue-sim/src/signing.ts): EIP712Domain left implicit.
const SIM_TYPED = {
  domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 84532 },
  types: {
    Action: [
      { name: 'venue', type: 'string' },
      { name: 'owner', type: 'string' },
      { name: 'subAccount', type: 'string' },
      { name: 'signer', type: 'string' },
      { name: 'signerRole', type: 'string' },
      { name: 'kind', type: 'string' },
      { name: 'payload', type: 'string' },
      { name: 'nonce', type: 'string' },
    ],
  },
  primaryType: 'Action',
  message: {
    venue: 'test-venue',
    owner: '0x00000000000000000000000000000000000000aa',
    subAccount: '',
    signer: '0x00000000000000000000000000000000000000aa',
    signerRole: 'owner',
    kind: 'place_order',
    payload: '{"amount":"0.1"}',
    nonce: '1',
  },
};
const OWNER = '0x00000000000000000000000000000000000000AA';

describe('venue client', () => {
  it('declares EIP712Domain so the wallet signs the digest the venue checks, and the sheet accepts it', () => {
    const asWallet = walletTypedData(SIM_TYPED);
    expect(asWallet.types.EIP712Domain).toEqual([
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
    ]);
    const venueDigest = hashTypedData(SIM_TYPED as Parameters<typeof hashTypedData>[0]);
    const walletDigest = hashTypedData(asWallet as Parameters<typeof hashTypedData>[0]);
    expect(walletDigest).toBe(venueDigest);
    expect(refuseReason({ kind: 'typedData', typedData: asWallet })).toBeNull();
  });

  it('makes business keys from the owner, market and the reviewed draft, never a random id, and the same draft gives the same key', () => {
    const a = keys.order(OWNER, 'BTC-USDC', 'abc1');
    expect(a).toBe('order:0x00000000000000000000000000000000000000aa:btc-usdc:abc1');
    expect(keys.order(OWNER, 'BTC-USDC', 'abc1')).toBe(a);
    expect(keys.cancel(a)).toBe(`cancel:${a}`);
    // A withdrawal's step-up request id (`venue.withdraw:<key>`) must stay within identity's 128 characters.
    expect(`venue.withdraw:${keys.withdraw(OWNER, 'mhxyz1230')}`.length).toBeLessThanOrEqual(128);
    expect(a).toMatch(/^[a-z][a-z0-9-]*:.+$/);
  });

  it('sends the canonical decimal identity and the door hash, and checks tick and lot exactly', () => {
    expect(canonicalDecimal('10.000')).toBe('10');
    expect(canonicalDecimal(' 0.10 ')).toBe('0.1');
    expect(onStep('0.1', '0.0001')).toBe(true);
    expect(onStep('0.00015', '0.0001')).toBe(false);
    expect(onStep('0', '1')).toBe(false);
    expect(partOf('0.1', 40, '0.0001')).toBe('0.04');
    expect(partOf('0.0003', 40, '0.0001')).toBe('0.0001');
  });

  it('a withdrawal carries its network fee, known or "not known", and one without it is refused', () => {
    const base = { nonce: 'n1', asset: 'USDC', amount: '10', destination: '0xabc', status: 'pending', fee: { known: true, value: '1' } };
    expect(venueWithdrawalSchema.parse({ ...base, networkFee: { known: true, value: '0.25' } }).networkFee).toEqual({
      known: true,
      value: '0.25',
    });
    expect(venueWithdrawalSchema.parse({ ...base, networkFee: { known: false } }).networkFee).toEqual({ known: false });
    expect(venueWithdrawalSchema.safeParse(base).success).toBe(false);
  });

  it('sums only figures the venue published; one not known makes the sum not known', () => {
    expect(
      sumKnown([
        { known: true, value: '1.5' },
        { known: true, value: '2' },
      ]),
    ).toBe('3.5');
    expect(sumKnown([{ known: true, value: '1.5' }, { known: false }])).toBeNull();
  });

  it('totals a perpetual review from the venue figures, never below what the venue locks, or not known', () => {
    const preview = venuePreviewSchema.parse({
      symbol: 'BTC-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '603.3' },
      role: 'taker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '2.7' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.3' } },
      perpetual: {
        leverageBps: 100000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '601' },
        liquidationPrice: { known: false },
      },
    });
    expect(totalToCommit(preview)).toBe('604');
    expect(totalToCommit({ ...preview, venueFee: { known: false } })).toBeNull();
    // Resting limit long (0.2 XEXB @ 95, 10x isolated): maker fees total 1.9038 with margin, while the venue locks
    // 1.9095 (including the taker-fee buffer). Total to commit must not understate the venue's lock.
    const resting = venuePreviewSchema.parse({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9095' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(totalToCommit(resting)).toBe('1.9095');
    expect(totalToCommit({ ...resting, builderFee: { known: false } })).toBeNull();
  });

  it('puts a close’s worst price the owner’s close tolerance from the mark, against the position, rounded toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    // 10% (1000 bps), the owner's close tolerance as `/venue/status` answers it: never a figure of the desk's own.
    expect(closeWorstPrice(position, '1', 1000)).toBe('54000');
    expect(closeWorstPrice({ ...position, side: 'short' }, '1', 1000)).toBe('66000');
    // 60000.7 × 0.9 = 54000.63 → 54001 (a long's sell up); × 1.1 = 66000.77 → 66000 (a short's buy down).
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '1', 1000)).toBe('54001');
    expect(closeWorstPrice({ ...position, side: 'short', markPrice: '60000.7' }, '1', 1000)).toBe('66000');
    // Close all sends with tick '0' when it can't find the position's market: the close still goes, on 5 figures.
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '0', 1000)).toBe('54001');
  });

  it('a close’s worst price is one the venue takes: 5 significant figures, toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.001',
      entryPrice: '62400',
      markPrice: '62424',
      unrealisedPnl: '0',
      marginMode: 'cross' as const,
      margin: '6',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    // 62424 × 0.95 = 59302.8 → 59303 (a long's sell floor up); 62424 × 1.05 = 65545.2 → 65545 (a short's buy cap down).
    expect(closeWorstPrice(position, '0.1', 500)).toBe('59303');
    expect(closeWorstPrice({ ...position, side: 'short' }, '0.1', 500)).toBe('65545');
  });

  it('bounds a market close by the owner’s close tolerance from the venue’s best price, else from the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    const best = { symbol: 'BTC-PERP', bid: '60000', ask: '60010' };
    const read = { value: best };
    // A long closes with a sell against the best bid: at least 60000 less 10%, up toward the market.
    expect(closeMarketPrice(position, '1', read, 1000)).toBe('54000');
    // A short closes with a buy against the best ask: at most 60010 plus 10%, down toward the market.
    expect(closeMarketPrice({ ...position, side: 'short' }, '1', read, 1000)).toBe('66011');
    // No best price on that side, or no read: 10% from the mark.
    expect(closeMarketPrice(position, '1', { value: { ...best, bid: null } }, 1000)).toBe('54000');
    expect(closeMarketPrice(position, '1', null, 1000)).toBe('54000');
    // The tolerance blank: the mark itself goes, and svc-trade refuses it by name (trade.close_slippage_unset).
    expect(closeMarketPrice(position, '1', read, null)).toBe('60000');
  });

  it('reads the door’s answers: status off, a prepared action, and an answer that is not definite', () => {
    expect(venueStatusSchema.parse({ enabled: false })).toEqual({ enabled: false });
    expect(
      venueStatusSchema.parse({
        enabled: true,
        available: true,
        venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
        test: true,
        label: 'TEST',
        chainId: 84532,
        builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' },
      }),
    ).toMatchObject({ available: true, chainId: 84532 });
    const prepared = preparedAnswerSchema.parse({
      actionKey: 'order:x:btc-usdc:1',
      prepared: {
        venueId: 'test-venue',
        signer: { role: 'owner', address: OWNER.toLowerCase() },
        nonce: '1',
        venueClientOrderId: '0x00000000000000000000000000000001',
        typedData: SIM_TYPED,
        digest: `0x${'ab'.repeat(32)}`,
        extra: 'kept out',
      },
      reused: true,
      signed: true,
      lastOutcome: { definite: false, reason: 'timeout' },
    });
    expect(prepared.lastOutcome).toEqual({ definite: false, reason: 'timeout' });
    expect(
      submitAnswerSchema.parse({ actionKey: 'k:1', outcome: { definite: false, reason: 'already_submitted' }, readBack: { nonce: '1' } })
        .readBack,
    ).toEqual({
      nonce: '1',
    });
    // Money is a decimal string on the wire: a JSON number is refused.
    expect(() =>
      venuePreviewSchema.parse({
        symbol: 'x',
        kind: 'spot',
        lock: { asset: 'USDC', amount: 1 },
        role: 'maker',
        venueFee: { known: false },
        builderFee: { known: false },
        perpetual: null,
      }),
    ).toThrow();
  });
});
