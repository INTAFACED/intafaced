import { describe, expect, it } from 'vitest';
import { venueAccountSummarySchema } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '../../../shared/money';
import { lockedInTrades, payRefusal, sourceFigure, spendableNow, venueFigures } from './pay-yourself';

const asOf = '2026-12-06T03:15:00.000Z';

describe('Spendable now (J-bank-31)', () => {
  it('J-bank-31 #1: the partner balance held in USDT counts, as Net worth counts it (#13865)', () => {
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'USDT', amount: '1000' }] });
    expect(partner).toMatchObject({ id: 'partner', state: 'read', asOf });
    expect(parseAmount(partner.amount!)).toBe(parseAmount('1000'));

    const venue = sourceFigure('venue', { state: 'read', asOf, rows: [{ asset: 'USDC', amount: '25.5' }] });
    const wallet = sourceFigure('wallet', {
      state: 'read',
      asOf,
      rows: [
        { asset: 'USDC', amount: '4.5' },
        { asset: 'ETH', amount: '2' },
      ],
    });
    const spendable = spendableNow([partner, venue, wallet]);
    expect(parseAmount(spendable.total!)).toBe(parseAmount('1030'));
    expect(spendable.parts.map((p) => [p.id, p.asOf])).toEqual([
      ['partner', asOf],
      ['venue', asOf],
      ['wallet', asOf],
    ]);
  });

  it('J-bank-31 #1: a coin that is not a dollar is not spendable, and no total while a source is still reading', () => {
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'BTC', amount: '1' }] });
    expect(parseAmount(partner.amount!)).toBe(0n);
    expect(spendableNow([partner, sourceFigure('wallet', { state: 'reading' })]).total).toBeNull();
  });

  it('J-bank-31 #1: an unread wallet is left out of the total and named as not counted, as Est. total value does (#14895)', () => {
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'USDC', amount: '1000' }] });
    const spendable = spendableNow([partner, sourceFigure('venue', { state: 'none' }), sourceFigure('wallet', { state: 'unread' })]);
    expect(parseAmount(spendable.total!)).toBe(parseAmount('1000'));
    expect(spendable.notCounted).toEqual(['wallet']);
  });

  // Catches: Home leaving out the USDC a venue keeps in its perp account (Hyperliquid's USDC-PERP), so Locked in trades
  // reads 0 while Money and the desk show the margin, and Spendable now leaves out what the venue says can be withdrawn.
  it('J-bank-31 #1: the perp account’s USDC counts in Spendable now and Locked in trades, as Money counts it', () => {
    const rows = [
      { asset: 'USDC', free: '8250.5', locked: '0', withdrawable: '8250.5' },
      { asset: 'USDC-PERP', free: '22976.9', locked: '2466.52', withdrawable: '22976.9' },
      { asset: 'PURR', free: '1200', locked: '0', withdrawable: '1200' },
    ];
    expect(parseAmount(lockedInTrades(rows))).toBe(parseAmount('2466.52'));
    const venue = sourceFigure('venue', { state: 'read', asOf, rows: rows.map((r) => ({ asset: r.asset, amount: r.withdrawable })) });
    expect(parseAmount(venue.amount!)).toBe(parseAmount('31227.4'));
  });

  // Catches: Home showing "Spendable now $0.00" while the venue's balance could not be read; both are plain decimal strings.
  it('J-bank-31 #1: no total, never 0, when what was read holds nothing and another source could not be read', () => {
    const wallet = sourceFigure('wallet', { state: 'read', asOf, rows: [] });
    const spendable = spendableNow([sourceFigure('venue', { state: 'unread' }), wallet]);
    expect(spendable.total).toBeNull();
    expect(spendable.notCounted).toEqual(['venue']);
    expect(parseAmount(spendableNow([sourceFigure('venue', { state: 'read', asOf, rows: [] }), wallet]).total!)).toBe(0n);
  });

  it('J-bank-31 #1: no total when no source could be read', () => {
    const spendable = spendableNow([sourceFigure('partner', { state: 'unread' }), sourceFigure('wallet', { state: 'unread' })]);
    expect(spendable.total).toBeNull();
    expect(spendable.notCounted).toEqual(['partner', 'wallet']);
  });
});

describe('Pay yourself checks the balance the venue pays from (#15178)', () => {
  const USDC = venueAccountSummarySchema.shape.asset.parse('USDC');
  const USDC_PERP = venueAccountSummarySchema.shape.asset.parse('USDC-PERP');
  // External: Hyperliquid in standard mode reports spot USDC apart from the perpetual account's USDC-PERP.
  const rows = [
    { asset: 'HYPE', free: '3', locked: '0' },
    { asset: 'USDC', free: '8250.5', locked: '0' },
    { asset: 'USDC-PERP', free: '22976.9', locked: '1200' },
  ];

  // Catches: the payout check reading spot USDC again on Hyperliquid's standard mode, refusing a payout the perpetual account covers; both rows are plain USDC strings, so types pass it.
  it('checks and withdraws USDC-PERP when the venue reports it', () => {
    const paid = venueFigures(rows, USDC_PERP);
    expect(paid).toEqual({ asset: 'USDC-PERP', withdrawable: '22976.9', locked: '1200' });
    expect(payRefusal('10000', paid.withdrawable, null)).toBeNull();
    expect(payRefusal('23000', paid.withdrawable, null)).toBe('above_withdrawable');
  });

  // Catches: a payout let through on spot USDC that the venue then refuses, since it pays only from USDC-PERP.
  it('refuses what the perpetual account cannot cover even when spot USDC is larger', () => {
    const paid = venueFigures(
      [
        { asset: 'USDC', free: '5000', locked: '0' },
        { asset: 'USDC-PERP', free: '100', locked: '0' },
      ],
      USDC_PERP,
    );
    expect(payRefusal('500', paid.withdrawable, null)).toBe('above_withdrawable');
  });

  // Catches: a venue with no USDC-PERP row (the sim, other venues) left with a zero payable balance, refusing every payout.
  it('uses the USDC row when the venue reports no USDC-PERP row', () => {
    expect(venueFigures([{ asset: 'USDC', free: '40', locked: '2' }], USDC)).toEqual({ asset: 'USDC', withdrawable: '40', locked: '2' });
    expect(venueFigures([], USDC)).toEqual({ asset: 'USDC', withdrawable: '0', locked: '0' });
  });
});
