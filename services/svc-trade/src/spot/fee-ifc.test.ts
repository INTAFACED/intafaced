import { describe, expect, it } from 'vitest';
import { parseFeeScheduleJson } from './fee-schedule.js';

const TERMS = { tokenAsset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } };

describe('the owner terms in the fee schedule', () => {
  const rows = (ifcFee: unknown) =>
    JSON.stringify({
      published: true,
      version: 'v',
      defaultPairGroup: 'g',
      rows: [{ pairGroup: 'g', tierId: 'regular', zeroFee: false, makerBps: '5', takerBps: '10', minFee: null }],
      ifcFee,
    });

  it('reads the token and its conversions, and absent terms as none', () => {
    const parsed = parseFeeScheduleJson(rows(TERMS));
    expect(parsed.published === true && parsed.ifcFee).toEqual(TERMS);
    const blank = parseFeeScheduleJson(rows(undefined));
    expect(blank.published === true && blank.ifcFee).toBeNull();
  });

  it.each([
    ['a JSON number', { tokenAsset: 'IFC', perUnit: { BTC: 50000 } }],
    ['zero', { tokenAsset: 'IFC', perUnit: { BTC: '0' } }],
    ['a negative figure', { tokenAsset: 'IFC', perUnit: { BTC: '-1' } }],
    ['no conversions', { tokenAsset: 'IFC', perUnit: {} }],
    ['the token converting to itself', { tokenAsset: 'IFC', perUnit: { IFC: '1' } }],
    ['an extra field', { tokenAsset: 'IFC', perUnit: { BTC: '1' }, discountBps: 2000 }],
    ['a lower-case asset id', { tokenAsset: 'ifc', perUnit: { BTC: '1' } }],
  ])('refuses %s as a blank schedule, never a guessed price', (_name, ifcFee) => {
    expect(() => parseFeeScheduleJson(rows(ifcFee))).toThrow(expect.objectContaining({ code: 'trade.fee_schedule_blank' }));
  });
});
