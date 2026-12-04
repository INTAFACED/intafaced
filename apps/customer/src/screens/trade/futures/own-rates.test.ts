// J-derivatives-34 #1, J-derivatives-32 #1 (#13096): on the venue's TEST network the desk's listing names no rate (a
// tier venue's markets read names no account), so Size from my risk refused "the venue's fee ... is not published" and
// the stop and target lines read "not known", while the review showed both fees. The listing and the account's own
// rates here are the venue's recorded answers, played through the real adapter, never written by hand.
import { beforeAll, describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { closeFeeBpsOf } from './exit-figures';
import { withOwnRates } from './own-rates';
import { riskFees, sizeFromRisk } from './risk-strip';
import { str } from '../../../data/decimal';

let recorded: RecordedVenueAccount;
let btc: VenueMarket;
beforeAll(async () => {
  recorded = await recordedVenueAccount('J-derivatives-03-hl-venue');
  btc = recorded.markets.find((m) => m.symbol === 'BTC-PERP')!;
});

// A TEST builder fee: the owner's figure reaches the desk on `/venue/status`, never from here.
const BUILDER_BPS = '1';

const sized = (market: VenueMarket) =>
  sizeFromRisk({
    risk: '1',
    entry: '51660',
    stop: '50913',
    mark: '51660',
    lot: market.lotSize,
    side: 'buy',
    fees: riskFees(market, BUILDER_BPS),
    minNotional: null,
  });

describe('the perp desk takes the account’s own fee rates where the listing names none (#13096)', () => {
  it('the listing alone names no rate, so the size refuses: the fault the beta showed', () => {
    expect([btc.makerFeeBps, btc.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    expect(sized(btc)).toEqual({ ok: false, reason: 'fee_unpublished' });
    expect(closeFeeBpsOf(btc, { builder: { feeBps: BUILDER_BPS } as never })).toBeNull();
  });

  it('with the account’s own rates (the venue’s userFees for its address), the size, the opening fee and the close are known', () => {
    expect(recorded.perpetualRates).toEqual({ makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } });
    const rated = withOwnRates(
      recorded.markets.filter((m) => m.kind === 'perpetual'),
      recorded.perpetualRates,
    ).find((m) => m.symbol === 'BTC-PERP')!;
    expect([rated.makerFeeBps, rated.takerFeeBps]).toEqual([recorded.perpetualRates.makerFeeBps, recorded.perpetualRates.takerFeeBps]);
    // In at the higher of maker and taker, out at taker: never less than the review then charges.
    expect(riskFees(rated, BUILDER_BPS)).toEqual({ venueInBps: '4.5', venueOutBps: '4.5', builderBps: BUILDER_BPS });
    const size = sized(rated);
    expect(size.ok).toBe(true);
    if (!size.ok) return;
    expect(Number(size.lossAtStop)).toBeLessThanOrEqual(1);
    expect(str(closeFeeBpsOf(rated, { builder: { feeBps: BUILDER_BPS } as never })!)).toBe('5.5');
  });

  it('a rate the listing already gives stays, and a rate the account’s answer leaves unknown stays unknown', () => {
    const listed = { ...btc, makerFeeBps: { known: true, value: '2' } as const, takerFeeBps: { known: true, value: '5' } as const };
    expect(withOwnRates([listed], recorded.perpetualRates)[0]).toBe(listed);
    const blank = withOwnRates([btc], { makerFeeBps: { known: false }, takerFeeBps: { known: false } })[0]!;
    expect([blank.makerFeeBps, blank.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    expect(withOwnRates([btc], null)[0]).toBe(btc);
  });
});
