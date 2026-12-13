import { describe, expect, it } from 'vitest';
import { builderFeeCsv, parseBuilderFeeRecon } from './builder-fee-recon-parse';

const line = {
  fillId: 'f1',
  venueAccount: '0xa1',
  userId: 'u1',
  assetId: 'USDC',
  venueAmount: '0.25',
  ledgerAmount: null,
  ledgerAssetId: null,
  filledAt: '2026-11-09T10:00:00.000Z',
  status: 'not_in_ledger',
  refusalCode: null,
};
const venue = {
  state: 'read',
  venueId: 'test-venue-sim',
  displayName: 'TEST venue',
  test: true,
  asOf: '2026-11-09T10:00:01.000Z',
  verdict: 'break',
  matched: false,
  compared: 1,
  totals: [{ assetId: 'USDC', venueTotal: '0.25', ledgerTotal: '0', matched: false }],
  venueTotals: {
    state: 'known',
    builder: '0xb1',
    asOf: '2026-11-09T10:00:00.000Z',
    rows: [
      {
        assetId: 'USDC',
        ledgerEarned: '0',
        venueEarned: '0.25',
        ledgerOwed: '0',
        venueUnclaimed: '0.25',
        earnedMatched: false,
        owedMatched: false,
      },
    ],
  },
  lines: [line],
  owed: [{ assetId: 'USDC', amount: '0.25', state: 'owed' }],
  volume: [
    {
      assetId: 'USDC',
      quoteAsset: 'USDC',
      fills: 1,
      volume: '600.1',
      expectedFee: '0.06',
      chargedFee: '0.25',
      gap: '0.19',
      matched: false,
    },
  ],
  volumeGaps: [
    {
      fillId: 'f1',
      symbol: 'BTC-USDC',
      assetId: 'USDC',
      volume: '600.1',
      feeBps: '1',
      expectedFee: '0.06',
      chargedFee: '0.25',
      gap: '0.19',
      reason: 'fee_differs',
    },
  ],
  ledgerRecords: [
    {
      ledgerTxId: 'tx-1',
      idempotencyKey: 'builder-fee:test-venue-sim:0xa1:f1',
      fillId: 'f1',
      venueAccount: '0xa1',
      userId: 'u1',
      assetId: 'USDC',
      amount: '0.25',
      postedAt: '2026-11-09T10:00:02.000Z',
    },
  ],
  poster: { lastCompleteAt: '2026-11-09T09:59:00.000Z', lastStopAt: null, lastStop: null },
};
const recon = { from: '2026-11-02T10:00:00.000Z', to: '2026-11-09T10:00:00.000Z', periodOpen: false, venues: [venue] };

describe('owed, routed volume and the export (J-derivatives-17 #3 #4 #5)', () => {
  it('reads them, and refuses the whole answer when one of them is wrong', () => {
    expect(parseBuilderFeeRecon(recon)?.venues[0]).toMatchObject({
      owed: [{ assetId: 'USDC', amount: '0.25', state: 'owed' }],
      volume: [{ gap: '0.19', matched: false }],
      volumeGaps: [{ reason: 'fee_differs', feeBps: '1' }],
      ledgerRecords: [{ ledgerTxId: 'tx-1' }],
    });
    expect(parseBuilderFeeRecon({ ...recon, venues: [{ ...venue, owed: [{ assetId: 'USDC', amount: 0.25, state: 'owed' }] }] })).toBeNull();
    expect(parseBuilderFeeRecon({ ...recon, venues: [{ ...venue, owed: [{ assetId: 'USDC', amount: '0.25' }] }] })).toBeNull();
    expect(parseBuilderFeeRecon({ ...recon, venues: [{ ...venue, volume: undefined }] })).toBeNull();
    expect(parseBuilderFeeRecon({ ...recon, venues: [{ ...venue, volumeGaps: [{ ...venue.volumeGaps[0], reason: 'odd' }] }] })).toBeNull();
    expect(parseBuilderFeeRecon({ ...recon, venues: [{ ...venue, ledgerRecords: [{ ledgerTxId: 'tx-1' }] }] })).toBeNull();
  });
  it('the export has one row per ledger record, with its time lines, and no cell a spreadsheet would run', () => {
    const period = { from: '2026-11-02T10:00:00.000Z', to: '2026-11-09T10:00:00.000Z' };
    const csv = builderFeeCsv('test-venue-sim', venue.ledgerRecords, '2026-11-09T10:00:05.000Z', '2026-11-09T10:00:01.000Z', period);
    expect(csv.split('\r\n')).toEqual([
      '# Generated at 2026-11-09T10:00:05.000Z',
      '# Data as of 2026-11-09T10:00:01.000Z',
      '# Builder fees the ledger records as earned on test-venue-sim, fills from 2026-11-02T10:00:00.000Z to 2026-11-09T10:00:00.000Z',
      'ledger_tx_id,idempotency_key,venue_id,fill_id,user_id,asset,amount,posted_at',
      'tx-1,builder-fee:test-venue-sim:0xa1:f1,test-venue-sim,f1,u1,USDC,0.25,2026-11-09T10:00:02.000Z',
      '',
    ]);
    const odd = builderFeeCsv('v', [{ ...venue.ledgerRecords[0]!, fillId: '=HYPERLINK("x")', userId: null }], 'g', 'a', period);
    expect(odd.split('\r\n')[4]).toBe(
      'tx-1,builder-fee:test-venue-sim:0xa1:f1,v,"\'=HYPERLINK(""x"")",,USDC,0.25,2026-11-09T10:00:02.000Z',
    );
  });
});
