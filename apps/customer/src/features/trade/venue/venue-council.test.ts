import { describe, expect, it } from 'vitest';
import { preparedStep, type KeptSignature, type PreparedAnswer } from '../venue-api';
import { keepsDraft, type ActionResult } from './VenueKit';
import { builderApprovalLine, carriesBuilderFee } from './VenueReview';
import { venueCopy } from './venue-copy';
import * as spotGate from '../screen/desk/VenueSpotGate';

const { pickVenueSpotMarket, spotGateChoice } = spotGate;
const settledAddress = (market: { symbol: string } | undefined, symbol: string, search: string, bare?: boolean): string | null => {
  const settle = ('settledAddress' in spotGate ? spotGate.settledAddress : undefined) as
    ((m: { symbol: string } | undefined, s: string, q: string, bare?: boolean) => string | null) | undefined;
  expect(settle, 'the desk names the address it settles on').toBeTypeOf('function');
  return settle!(market, symbol, search, bare);
};

const KEPT: KeptSignature = { digest: `0x${'ab'.repeat(32)}`, signature: '0x01', signedBy: '0x00000000000000000000000000000000000000aa' };
const asOf = '2026-11-08T22:00:00.000Z';
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf } as const;
const notDefinite = { definite: false, reason: 'timeout' } as const;
type Answer = Pick<PreparedAnswer, 'signed' | 'reused' | 'lastOutcome'>;
const local = (over: Partial<Parameters<typeof preparedStep>[1]> = {}) => ({
  kept: KEPT,
  refusedBeforeSend: false,
  promptedHere: true,
  ...over,
});

describe('one press after another on a venue action', () => {
  it('reads back a signed action with no definite answer and never sends it again, even with its bytes kept here', () => {
    const answer: Answer = { signed: true, reused: true, lastOutcome: notDefinite };
    expect(preparedStep(answer, local())).toEqual({ step: 'unknown' });
    expect(preparedStep({ signed: true, reused: true, lastOutcome: null }, local())).toEqual({ step: 'unknown' });
    expect(preparedStep({ signed: true, reused: true, lastOutcome: null }, local({ kept: undefined }))).toEqual({ step: 'unknown' });
  });

  it('re-sends the same bytes only after this page’s submit was refused definitely before it was sent', () => {
    expect(preparedStep({ signed: true, reused: true, lastOutcome: null }, local({ refusedBeforeSend: true }))).toEqual({
      step: 'resend',
      signature: KEPT,
    });
    expect(preparedStep({ signed: true, reused: true, lastOutcome: notDefinite }, local({ refusedBeforeSend: true }))).toEqual({
      step: 'unknown',
    });
  });

  it('stands on the first definite answer', () => {
    expect(preparedStep({ signed: true, reused: true, lastOutcome: accepted }, local({ refusedBeforeSend: true }))).toEqual({
      step: 'outcome',
      outcome: accepted,
    });
  });

  it('waits for another tab’s prompt instead of prompting, and prompts on a fresh action or a second press here', () => {
    expect(preparedStep({ signed: false, reused: true, lastOutcome: null }, local({ promptedHere: false }))).toEqual({ step: 'wait' });
    expect(preparedStep({ signed: false, reused: true, lastOutcome: null }, local({ promptedHere: true }))).toEqual({ step: 'sign' });
    expect(preparedStep({ signed: false, reused: false, lastOutcome: null }, local({ promptedHere: false }))).toEqual({ step: 'sign' });
    expect(venueCopy.forLocale('en').t('Outcome waiting')).toMatch(/^Waiting for the other prompt/);
  });

  it('holds a draft id until a definite answer, then the next press is a new action', () => {
    const outcome: ActionResult = { kind: 'outcome', outcome: accepted, reused: false, clientOrderId: 'c1', nonce: '1' };
    const refusedOnVenue: ActionResult = {
      kind: 'outcome',
      outcome: { definite: true, accepted: false, refusal: { venueId: 'v', code: 'ioc_unfilled', detail: 'IOC' }, asOf },
      reused: false,
      clientOrderId: 'c1',
      nonce: '1',
    };
    expect(keepsDraft(outcome)).toBe(false);
    expect(keepsDraft(refusedOnVenue)).toBe(false);
    expect(keepsDraft({ kind: 'unknown', clientOrderId: 'c1', nonce: '1' })).toBe(true);
    expect(keepsDraft({ kind: 'rejected' })).toBe(true);
    expect(keepsDraft({ kind: 'waiting' })).toBe(true);
  });
});

describe('the spot page in venue mode', () => {
  it('shows a reading state, never today’s desk, while reading; today’s desk only for a pair the venue does not list; a venue that is down gets its notice', () => {
    expect(spotGateChoice(true, { status: 'loading' })).toBe('loading');
    expect(spotGateChoice(true, { status: 'ready', listed: false })).toBe('today');
    expect(spotGateChoice(true, { status: 'ready', listed: true })).toBe('venue');
    expect(spotGateChoice(true, { status: 'failed' })).toBe('down');
    expect(spotGateChoice(true, { status: 'failed', code: 'trade.venue.venue_down' })).toBe('down');
    expect(spotGateChoice(true, { status: 'failed', code: 'denied.kyc_required' })).toBe('verify');
    expect(spotGateChoice(false, { status: 'failed', code: 'denied.kyc_required' })).toBe('down');
    expect(spotGateChoice(false, { status: 'loading' })).toBe('down');
  });

  it('resolves generic menu clicks (Trade › Spot or Pro Trade on BTC-USDT) to the venue’s BTC spot market or first listed spot market, while direct /trade/spot/BTC-USDT URLs stay exact', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'BTC-PERP', baseAsset: 'BTC' },
      { kind: 'spot', symbol: 'ETH-USDC', baseAsset: 'ETH' },
      { kind: 'spot', symbol: 'BTC-USDC', baseAsset: 'BTC' },
    ] as const;
    expect(pickVenueSpotMarket(markets, 'BTC-USDC', false)?.symbol).toBe('BTC-USDC');
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', false)).toBeUndefined();
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR' }], 'BTC-USDT', true)?.symbol).toBe('PURR-USDC');
    expect(pickVenueSpotMarket(markets, 'DOGE-USDT', true)).toBeUndefined();
  });

  it('a spot address in capitals opens the venue market it names in the venue’s own case, and the address stays put (#13503)', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'kPEPE-PERP', baseAsset: 'kPEPE' },
      { kind: 'spot', symbol: 'HYPE-USDC', baseAsset: 'HYPE' },
      { kind: 'spot', symbol: 'kHYPE-USDC', baseAsset: 'kHYPE' },
    ] as const;
    const opened = pickVenueSpotMarket(markets, 'KHYPE-USDC', false);
    expect(opened?.symbol).toBe('kHYPE-USDC');
    expect(settledAddress(opened, 'KHYPE-USDC', '')).toBeNull();
    expect(pickVenueSpotMarket(markets, 'KPEPE-PERP', false)).toBeUndefined();
    expect(
      pickVenueSpotMarket([...markets, { kind: 'spot', symbol: 'Khype-USDC', baseAsset: 'Khype' }], 'KHYPE-USDC', false),
    ).toBeUndefined();
  });

  it('a menu click never opens a delisted, stopped, close-only or halted spot market while the venue lists an open one, and the address names the pair it opens (#11750)', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'BTC-PERP', baseAsset: 'BTC', status: 'trading' },
      { kind: 'spot', symbol: 'BTC-USDC', baseAsset: 'BTC', status: 'trading', listing: { routing: 'stop', delisted: true } },
      { kind: 'spot', symbol: 'HYPE-USDC', baseAsset: 'HYPE', status: 'halted' },
      { kind: 'spot', symbol: 'ETH-USDC', baseAsset: 'ETH', status: 'trading', listing: { routing: 'close_only' } },
      { kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR', status: 'trading', listing: { routing: 'show' } },
    ] as const;
    const opened = pickVenueSpotMarket(markets, 'BTC-USDT', true);
    expect(opened?.symbol).toBe('PURR-USDC');
    expect(settledAddress(opened, 'BTC-USDT', '?side=sell')).toBe('/trade/spot/PURR-USDC?side=sell');
    const btcOpen = [...markets, { kind: 'spot', symbol: 'BTC-USDT0', baseAsset: 'BTC', status: 'limit_only' }] as const;
    expect(pickVenueSpotMarket(btcOpen, 'BTC-USDT', true)?.symbol).toBe('BTC-USDT0');
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR', status: null }], 'BTC-USDT', true)?.symbol).toBe(
      'PURR-USDC',
    );
    const direct = pickVenueSpotMarket(markets, 'BTC-USDC', false);
    expect(direct?.symbol).toBe('BTC-USDC');
    expect(settledAddress(direct, 'BTC-USDC', '')).toBeNull();
    expect(settledAddress({ symbol: 'BTC-USDT' }, 'BTC-USDT', '', true)).toBe('/trade/spot/BTC-USDT');
    expect(settledAddress(undefined, 'BTC-USDT', '', true)).toBeNull();
    expect(pickVenueSpotMarket(markets.slice(0, 2), 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
  });
});

describe('honest venue words', () => {
  const { t } = venueCopy.forLocale('en');
  it('a read-back that finds nothing so far says so and claims nothing was placed only from a definite answer', () => {
    expect(t('Read back missing')).toContain('not found so far');
    expect(t('Read back missing')).not.toContain('nothing was placed');
  });

  it('names a blank builder fee as the blank owner value, not only "not known"', () => {
    expect(builderApprovalLine(false, null)).toBe('Builder fee owner blank');
    expect(builderApprovalLine(false, null, false)).toBe('Builder approval not needed');
    expect(builderApprovalLine(true, false, false)).toBe('Builder approval not needed');
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0' } } })).toBe(false);
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0.000' } } })).toBe(false);
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0.00001' } } })).toBe(true);
    expect(carriesBuilderFee({ builderFee: { known: false } })).toBe(true);
    expect(t('Builder fee owner blank')).toMatch(/owner value that is blank/);
    expect(builderApprovalLine(true, null)).toBe('Not known');
    expect(builderApprovalLine(true, true)).toBe('Builder approved');
  });
});
