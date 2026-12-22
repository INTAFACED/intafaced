import { describe, expect, it } from 'vitest';
import { venueAccountSummarySchema } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '../../../shared/money';
import { askable, lockedInTrades, payRefusal, sourceFigure, spendableFrom, spendableNow, trackedTimes, venueFigures } from './pay-yourself';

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

  // Catches: Spendable now counting the wallet's 100 TESTUSD as 100 USD while Money names it "No price published" and
  // Home's own wallet reads "Not valued"; both are plain decimal strings, so types pass it.
  it('J-home-ia-01 #1: a wallet coin with no published price is not counted in Spendable now', () => {
    const wallet = sourceFigure('wallet', {
      state: 'read',
      asOf,
      rows: [
        { asset: 'TESTUSD', amount: '100' },
        { asset: 'USDC', amount: '4.5' },
      ],
    });
    expect(parseAmount(wallet.amount!)).toBe(parseAmount('4.5'));
    const venue = sourceFigure('venue', { state: 'read', asOf, rows: [{ asset: 'USDC', amount: '500.11' }] });
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'USDT', amount: '1001.11111111011111111' }] });
    expect(parseAmount(spendableNow([partner, venue, wallet]).total!)).toBe(parseAmount('1505.72111111011111111'));
  });

  // Catches: Spendable now leaving out dollars on one of the wallet's two networks, or not saying that one could not be read
  // (#16528); every figure is a plain decimal string, so types pass it.
  it('J-bank-31 #1: the wallet’s dollars on both networks count, and a network that did not answer is named', () => {
    const on = (chainId: number, name: string, amount: string | null) => ({
      chainId,
      name,
      unlisted: false,
      asked: true,
      data:
        amount === null
          ? { ok: false as const }
          : {
              ok: true as const,
              chainId,
              address: '0xaa',
              block: '1',
              asOf,
              unread: [],
              rows: [{ symbol: 'USDC', token: '0xc1', amount }],
            },
    });
    const reads = { partner: { state: 'none' as const }, venue: { data: { asOf, rows: [] }, failure: null } };
    const both = spendableFrom({ ...reads, networks: [on(1, 'TEST one', '5'), on(2, 'TEST two', '7')] });
    expect([both.total, both.unreadNetworks]).toEqual(['12', []]);
    const one = spendableFrom({ ...reads, networks: [on(1, 'TEST one', '5'), on(2, 'TEST two', null)] });
    expect([one.total, one.unreadNetworks]).toEqual(['5', ['TEST two']]);
    const none = spendableFrom({ ...reads, networks: [on(1, 'TEST one', '0'), on(2, 'TEST two', null)] });
    expect(none.total, 'nothing read, one network not known').toBeNull();
    expect(none.parts.find((p) => p.id === 'wallet')?.state, 'never 0 USD for the wallet').toBe('unread');
    expect(none.unreadNetworks).toEqual(['TEST two']);
  });

  // Catches: Home showing "Spendable now $0.00" while the venue's balance could not be read; both are plain decimal strings.
  it('J-bank-31 #1: no total when no source could be read', () => {
    const spendable = spendableNow([sourceFigure('partner', { state: 'unread' }), sourceFigure('wallet', { state: 'unread' })]);
    expect(spendable.total).toBeNull();
    expect(spendable.notCounted).toEqual(['partner', 'wallet']);
    const empty = sourceFigure('wallet', { state: 'read', asOf, rows: [] });
    expect(spendableNow([sourceFigure('venue', { state: 'unread' }), empty]).total, 'an unread venue beside an empty wallet').toBeNull();
    expect(parseAmount(spendableNow([empty]).total!)).toBe(0n);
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

describe('Pay yourself asks at most what the venue lets leave, its fee on top', () => {
  const USDC = venueAccountSummarySchema.shape.asset.parse('USDC');
  const balances = [{ asset: 'USDC', free: '2130.87165', locked: '0' }];

  // Catches: Max filling in the whole balance and leaving no room for the 1.00 USDC venue fee, so Pay yourself refuses it at once.
  it('J-bank-31 #3: Max picks an amount Pay yourself then accepts', () => {
    const fee = '1';
    const reported = venueFigures(balances, USDC, '2129.87165');
    expect(reported).toEqual({ asset: 'USDC', withdrawable: '2129.87165', locked: '0', feeTaken: true });
    const max = askable(reported, fee);
    expect(payRefusal(max, reported.withdrawable, fee, reported.feeTaken)).toBeNull();
    expect(payRefusal('2130', reported.withdrawable, fee, reported.feeTaken)).toBe('above_withdrawable');

    const unreported = venueFigures(balances, USDC);
    const most = askable(unreported, fee);
    expect(parseAmount(most)).toBe(parseAmount('2129.87165'));
    expect(payRefusal(most, unreported.withdrawable, fee, unreported.feeTaken)).toBeNull();
    expect(askable(unreported, null), 'no fee published: the free balance').toBe('2130.87165');
  });
});

describe('Where your money is tracks each withdrawal’s own times', () => {
  const first = { asOf: '2026-12-13T03:49:30.124Z', status: 'done', requestedAt: '2026-12-13T03:49:23.409Z' };

  // Catches: a second payout, sent without reloading Home, keeping the first withdrawal's Pending and Done times.
  it('J-bank-31 #4: a new withdrawal starts from its own request time, not the last one’s', () => {
    const one = trackedTimes(null, '1001', first);
    expect(one).toEqual({ nonce: '1001', pending: first.requestedAt, done: first.asOf });
    const two = trackedTimes(one, '1002', { asOf: '2026-12-13T03:49:51.000Z', status: 'pending', requestedAt: '2026-12-13T03:49:49.493Z' });
    expect(two).toEqual({ nonce: '1002', pending: '2026-12-13T03:49:49.493Z' });
    const done = trackedTimes(two, '1002', { asOf: '2026-12-13T03:49:58.000Z', status: 'done', requestedAt: '2026-12-13T03:49:49.493Z' });
    expect(done).toEqual({ nonce: '1002', pending: '2026-12-13T03:49:49.493Z', done: '2026-12-13T03:49:58.000Z' });
    expect(trackedTimes(done, '1002', { asOf: '2026-12-13T03:50:10.000Z', status: 'done' }).done, 'the first time seen done stays').toBe(
      '2026-12-13T03:49:58.000Z',
    );
  });
});
