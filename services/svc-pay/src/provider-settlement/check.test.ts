import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import {
  checkProviderSettlement,
  contractFee,
  type ProviderContractVersion,
  type ProviderSettlementBreak,
  type ProviderSettlementBreakCode,
} from './check.js';
import { ProviderSettlementError, type ProviderSettlementErrorCode } from './errors.js';
import type { ProviderSettlementFile, ProviderSettlementLine } from './file.js';

const fromWire = <T>(json: string): T => JSON.parse(json);

const TEST_V1: ProviderContractVersion = {
  providerId: 'test-provider',
  version: 'TEST-v1',
  effectiveFrom: '2026-01-01',
  feeSchedule: [
    { method: 'card', currency: 'USD', percentBps: 290, fixed: '0.30' },
    { method: 'wallet', currency: 'USD', percentBps: 150, fixed: '0' },
  ],
  reserve: { rollingReserveBps: 1000, holdDays: 90 },
  rounding: { decimals: 2, mode: 'half-up' },
};

const TEST_V2: ProviderContractVersion = {
  ...TEST_V1,
  version: 'TEST-v2',
  effectiveFrom: '2026-06-01',
  feeSchedule: [{ method: 'card', currency: 'USD', percentBps: 250, fixed: '0.25' }],
  reserve: { rollingReserveBps: 500, holdDays: 30 },
};

const charge = (over: Partial<ProviderSettlementLine> = {}): ProviderSettlementLine => ({
  lineId: 'l1',
  kind: 'charge',
  paymentRef: 'p1',
  method: 'card',
  currency: 'USD',
  gross: '100.00',
  fee: '3.20',
  reserveHeld: '10.00',
  net: '86.80',
  valueDate: '2026-03-02',
  heldOn: null,
  ...over,
});

const release = (over: Partial<ProviderSettlementLine> = {}): ProviderSettlementLine => ({
  lineId: 'r1',
  kind: 'reserve_release',
  paymentRef: 'p0',
  method: '',
  currency: 'USD',
  gross: '10.00',
  fee: '0',
  reserveHeld: '0',
  net: '10.00',
  valueDate: '2026-04-01',
  heldOn: '2026-01-01',
  ...over,
});

const file = (lines: ProviderSettlementLine[], over: Partial<ProviderSettlementFile> = {}): ProviderSettlementFile => ({
  providerId: 'test-provider',
  fileId: 'f-2026-03-02',
  currency: 'USD',
  payoutTotal: formatAmount(lines.reduce((s, l) => s + parseAmount(l.net), 0n)),
  lines,
  ...over,
});

function refusal(fn: () => unknown): ProviderSettlementErrorCode {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ProviderSettlementError);
    return (err as ProviderSettlementError).code;
  }
  throw new Error('expected a refusal');
}

const codes = (breaks: readonly ProviderSettlementBreak[]): ProviderSettlementBreakCode[] => breaks.map((b) => b.code);

describe('a file that keeps the contract', () => {
  it('is clean, with every line checked and the totals in decimal strings', () => {
    const r = checkProviderSettlement(
      file([
        charge(),
        charge({ lineId: 'l2', paymentRef: 'p2', gross: '33.33', fee: '1.27', reserveHeld: '3.33', net: '28.73' }),
        charge({ lineId: 'l3', paymentRef: 'p3', method: 'wallet', gross: '200', fee: '3', reserveHeld: '20', net: '177' }),
        release(),
      ]),
      [TEST_V1],
    );
    expect(r.breaks).toEqual([]);
    expect(r.clean).toBe(true);
    expect(r.linesChecked).toBe(4);
    expect(r.contractVersions).toEqual(['TEST-v1']);
    expect(r.totals).toEqual({ linesNet: '302.53', payout: '302.53', feeOverContract: '0', reserveOverContract: '0' });
  });

  it('checks each line against the version in force on its value date, and a release against the one it was held under', () => {
    const r = checkProviderSettlement(
      file([
        charge({ valueDate: '2026-06-01', fee: '2.75', reserveHeld: '5.00', net: '92.25' }),
        charge({ lineId: 'l2', paymentRef: 'p2', valueDate: '2026-05-31' }),
        release({ heldOn: '2026-03-17', valueDate: '2026-06-15' }),
      ]),
      [TEST_V2, TEST_V1],
    );
    expect(codes(r.breaks)).toEqual([]);
    expect(r.contractVersions).toEqual(['TEST-v1', 'TEST-v2']);
  });

  it('rounds the way the contract says', () => {
    const fee = (mode: 'floor' | 'ceil' | 'half-up') =>
      contractFee(parseAmount('33.33'), { percentBps: 290, fixed: parseAmount('0.30') }, { decimals: 2, mode });
    expect([fee('floor'), fee('half-up'), fee('ceil')]).toEqual([parseAmount('1.26'), parseAmount('1.27'), parseAmount('1.27')]);
    expect(contractFee(parseAmount('10'), { percentBps: 5, fixed: 0n }, { decimals: 2, mode: 'half-up' })).toBe(parseAmount('0.01'));
    expect(contractFee(parseAmount('10'), { percentBps: 4, fixed: 0n }, { decimals: 2, mode: 'half-up' })).toBe(0n);
    expect(contractFee(parseAmount('10'), { percentBps: 4, fixed: 0n }, { decimals: 2, mode: 'ceil' })).toBe(parseAmount('0.01'));
  });
});

describe('each break is typed, with a business key', () => {
  it('fee_mismatch: the provider took more than the schedule', () => {
    const r = checkProviderSettlement(file([charge({ fee: '3.50', net: '86.50' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l1:fee_mismatch',
        code: 'fee_mismatch',
        lineId: 'l1',
        paymentRef: 'p1',
        contractVersion: 'TEST-v1',
        expected: '3.2',
        reported: '3.5',
        difference: '0.3',
      },
    ]);
    expect(r.clean).toBe(false);
    expect(r.totals.feeOverContract).toBe('0.3');
  });

  it('fee_mismatch: a fee below the schedule is a break too, with a negative difference', () => {
    const r = checkProviderSettlement(file([charge({ fee: '3.00', net: '87.00' })]), [TEST_V1]);
    expect(r.breaks).toMatchObject([{ code: 'fee_mismatch', difference: '-0.2' }]);
    expect(r.totals.feeOverContract).toBe('-0.2');
  });

  it('fee_unscheduled: a charge on a method the schedule has no rule for', () => {
    const r = checkProviderSettlement(file([charge({ method: 'bank', reserveHeld: '10', fee: '1', net: '89' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l1:fee_unscheduled',
        code: 'fee_unscheduled',
        lineId: 'l1',
        paymentRef: 'p1',
        contractVersion: 'TEST-v1',
        method: 'bank',
        currency: 'USD',
        reported: '1',
      },
    ]);
  });

  it('fee_unscheduled: a fee taken on a reserve release', () => {
    const r = checkProviderSettlement(file([release({ fee: '0.50', net: '9.50' })]), [TEST_V1]);
    expect(r.breaks).toMatchObject([{ code: 'fee_unscheduled', reported: '0.5' }]);
  });

  it('reserve_mismatch: more withheld than the rolling reserve rate', () => {
    const r = checkProviderSettlement(file([charge({ reserveHeld: '15.00', net: '81.80' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l1:reserve_mismatch',
        code: 'reserve_mismatch',
        lineId: 'l1',
        paymentRef: 'p1',
        contractVersion: 'TEST-v1',
        expected: '10',
        reported: '15',
        difference: '5',
      },
    ]);
    expect(r.totals.reserveOverContract).toBe('5');
  });

  it('reserve_mismatch: a release that withholds again', () => {
    const r = checkProviderSettlement(file([release({ reserveHeld: '1', net: '9' })]), [TEST_V1]);
    expect(r.breaks).toMatchObject([{ code: 'reserve_mismatch', expected: '0', reported: '1' }]);
  });

  it('reserve_released_early: a release before the hold has run', () => {
    const r = checkProviderSettlement(file([release({ valueDate: '2026-03-31' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:r1:reserve_released_early',
        code: 'reserve_released_early',
        lineId: 'r1',
        paymentRef: 'p0',
        contractVersion: 'TEST-v1',
        heldOn: '2026-01-01',
        releasableOn: '2026-04-01',
        valueDate: '2026-03-31',
      },
    ]);
  });

  it('net_mismatch: a line whose own figures do not add up', () => {
    const r = checkProviderSettlement(file([charge({ net: '86.00' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l1:net_mismatch',
        code: 'net_mismatch',
        lineId: 'l1',
        paymentRef: 'p1',
        expected: '86.8',
        reported: '86',
        difference: '-0.8',
      },
    ]);
  });

  it('no_contract_in_force: a value date before the first version', () => {
    const r = checkProviderSettlement(file([charge({ valueDate: '2025-12-31' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l1:no_contract_in_force',
        code: 'no_contract_in_force',
        lineId: 'l1',
        paymentRef: 'p1',
        valueDate: '2025-12-31',
      },
    ]);
    expect(r.contractVersions).toEqual([]);
  });

  it('duplicate_charge: one payment charged twice', () => {
    const r = checkProviderSettlement(file([charge(), charge({ lineId: 'l2' })]), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:l2:duplicate_charge',
        code: 'duplicate_charge',
        lineId: 'l2',
        paymentRef: 'p1',
        firstLineId: 'l1',
      },
    ]);
  });

  it('unchecked_line: a kind the contract has nothing to check against is reported, never dropped', () => {
    const r = checkProviderSettlement(
      file([
        charge(),
        charge({ lineId: 'x1', kind: 'adjustment', paymentRef: '', method: '', gross: '0', fee: '0', reserveHeld: '0', net: '-4.10' }),
      ]),
      [TEST_V1],
    );
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:x1:unchecked_line',
        code: 'unchecked_line',
        lineId: 'x1',
        paymentRef: '',
        kind: 'adjustment',
        net: '-4.1',
      },
    ]);
    expect(r.linesChecked).toBe(1);
    expect(r.totals.linesNet).toBe('82.7');
  });

  it('payout_mismatch: the provider paid out less than its lines add up to', () => {
    const r = checkProviderSettlement(file([charge()], { payoutTotal: '80' }), [TEST_V1]);
    expect(r.breaks).toEqual([
      {
        key: 'provider-settlement:test-provider:f-2026-03-02:payout:payout_mismatch',
        code: 'payout_mismatch',
        expected: '86.8',
        reported: '80',
        difference: '-6.8',
      },
    ]);
  });

  it('reports every break of a line, in line order, the same way each time', () => {
    const lines = [charge({ fee: '9', reserveHeld: '20', net: '1' }), charge({ lineId: 'l2', paymentRef: 'p1' })];
    const first = checkProviderSettlement(file(lines, { payoutTotal: '0' }), [TEST_V1]);
    expect(codes(first.breaks)).toEqual(['net_mismatch', 'fee_mismatch', 'reserve_mismatch', 'duplicate_charge', 'payout_mismatch']);
    expect(checkProviderSettlement(file(lines, { payoutTotal: '0' }), [TEST_V1])).toEqual(first);
    expect(new Set(first.breaks.map((b) => b.key)).size).toBe(first.breaks.length);
  });
});

describe('a blank owner value refuses the whole check by name', () => {
  const lines = [charge()];
  it.each<[string, readonly ProviderContractVersion[] | null | undefined, ProviderSettlementErrorCode]>([
    ['no contract at all', null, 'pay.provider_contract_unset'],
    ['no contract given', undefined, 'pay.provider_contract_unset'],
    ['an empty contract', [], 'pay.provider_contract_unset'],
    ['no fee schedule', [{ ...TEST_V1, feeSchedule: null }], 'pay.provider_fee_schedule_unset'],
    ['an empty fee schedule', [{ ...TEST_V1, feeSchedule: [] }], 'pay.provider_fee_schedule_unset'],
    ['no reserve terms', [{ ...TEST_V1, reserve: null }], 'pay.provider_reserve_terms_unset'],
    ['no rounding rule', [{ ...TEST_V1, rounding: null }], 'pay.provider_rounding_unset'],
    [
      'a later version with no fee schedule, even one no line uses',
      [TEST_V1, { ...TEST_V2, feeSchedule: null }],
      'pay.provider_fee_schedule_unset',
    ],
  ])('%s', (_, contract, code) => {
    expect(refusal(() => checkProviderSettlement(file(lines), contract))).toBe(code);
  });
});

describe('a contract that cannot be read refuses', () => {
  const rule = TEST_V1.feeSchedule![0]!;
  it.each<[string, ProviderContractVersion]>([
    ['a fractional fee rate', { ...TEST_V1, feeSchedule: [{ ...rule, percentBps: 2.5 }] }],
    ['a fee rate above 100%', { ...TEST_V1, feeSchedule: [{ ...rule, percentBps: 10_001 }] }],
    ['a negative fee rate', { ...TEST_V1, feeSchedule: [{ ...rule, percentBps: -1 }] }],
    ['a fixed fee as a number', { ...TEST_V1, feeSchedule: [{ ...rule, fixed: fromWire<string>('0.3') }] }],
    ['a fixed fee below zero', { ...TEST_V1, feeSchedule: [{ ...rule, fixed: '-0.30' }] }],
    ['a malformed fixed fee', { ...TEST_V1, feeSchedule: [{ ...rule, fixed: '0.3.0' }] }],
    ['a rule with no method', { ...TEST_V1, feeSchedule: [{ ...rule, method: ' ' }] }],
    ['two rules for one method', { ...TEST_V1, feeSchedule: [rule, { ...rule, percentBps: 100 }] }],
    ['a fractional reserve rate', { ...TEST_V1, reserve: { rollingReserveBps: 0.5, holdDays: 90 } }],
    ['a negative hold', { ...TEST_V1, reserve: { rollingReserveBps: 1000, holdDays: -1 } }],
    ['a fractional hold', { ...TEST_V1, reserve: { rollingReserveBps: 1000, holdDays: 1.5 } }],
    ['rounding past 18 places', { ...TEST_V1, rounding: { decimals: 19, mode: 'half-up' } }],
    ['an unknown rounding mode', { ...TEST_V1, rounding: { decimals: 2, mode: 'banker' as 'floor' } }],
    ['a bad start date', { ...TEST_V1, effectiveFrom: '2026-02-30' }],
    ['a version with no name', { ...TEST_V1, version: '' }],
  ])('%s', (_, version) => {
    expect(refusal(() => checkProviderSettlement(file([charge()]), [version]))).toBe('pay.provider_contract_invalid');
  });

  it('two versions that start the same day', () => {
    expect(refusal(() => checkProviderSettlement(file([charge()]), [TEST_V1, { ...TEST_V2, effectiveFrom: TEST_V1.effectiveFrom }]))).toBe(
      'pay.provider_contract_invalid',
    );
  });

  it('a contract for another provider', () => {
    expect(refusal(() => checkProviderSettlement(file([charge()]), [{ ...TEST_V1, providerId: 'other' }]))).toBe(
      'pay.provider_contract_mismatch',
    );
  });
});

describe('a file that cannot be read refuses', () => {
  it.each<[string, ProviderSettlementFile]>([
    ['a blank provider id', file([charge()], { providerId: ' ' })],
    ['a colon in the file id', file([charge()], { fileId: 'a:b' })],
    ['a blank currency', file([charge()], { currency: '' })],
    ['a payout total as a number', file([charge()], { payoutTotal: fromWire<string>('86.8') })],
    ['a malformed payout total', file([charge()], { payoutTotal: '86,80' })],
    ['a blank line id', file([charge({ lineId: '' })])],
    ['a colon in a line id', file([charge({ lineId: 'l:1' })])],
    ['a line id twice', file([charge(), charge({ paymentRef: 'p2' })])],
    ['a blank kind', file([charge({ kind: ' ' })])],
    ['a line in another currency', file([charge({ currency: 'EUR' })])],
    ['a malformed gross', file([charge({ gross: '1e2' })])],
    ['a fee with too many places', file([charge({ fee: '0.0000000000000000001' })])],
    ['a gross as a number', file([charge({ gross: fromWire<string>('100') })])],
    ['a bad value date', file([charge({ valueDate: '02/03/2026' })])],
    ['a charge with no payment reference', file([charge({ paymentRef: '' })])],
    ['a charge of zero', file([charge({ gross: '0', fee: '0', reserveHeld: '0', net: '0' })])],
    ['a negative charge', file([charge({ gross: '-1', fee: '0', reserveHeld: '0', net: '-1' })])],
    ['a charge with no method', file([charge({ method: '' })])],
    ['a release that does not say when it was held', file([release({ heldOn: null })])],
    ['a release with a bad held date', file([release({ heldOn: '2026-13-01' })])],
  ])('%s', (_, bad) => {
    expect(refusal(() => checkProviderSettlement(bad, [TEST_V1]))).toBe('pay.settlement_file_invalid');
  });

  it('a file with no lines', () => {
    expect(refusal(() => checkProviderSettlement(file([], { payoutTotal: '0' }), [TEST_V1]))).toBe('pay.settlement_file_empty');
  });
});
