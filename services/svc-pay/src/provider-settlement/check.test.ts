import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { checkProviderSettlement, contractFee, type ProviderContractVersion, type ProviderSettlementBreak } from './check.js';
import { ProviderSettlementError, type ProviderSettlementErrorCode } from './errors.js';
import {
  SETTLEMENT_FILE_COLUMNS,
  parseSettlementCsv,
  type ProviderSettlementFile,
  type ProviderSettlementLine,
  type SettlementFileMeta,
} from './file.js';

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

const TEST_CARD_RULE = { method: 'card', currency: 'USD', percentBps: 290, fixed: '0.30' };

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

const KEY = 'provider-settlement:test-provider:f-2026-03-02';

function refusal(fn: () => unknown): ProviderSettlementErrorCode {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ProviderSettlementError);
    return (err as ProviderSettlementError).code;
  }
  throw new Error('expected a refusal');
}

describe('a file that keeps the contract', () => {
  // Catches: an honest file reported with breaks (a fee rounded the wrong way on 33.33, a wallet rule read as card, a release judged as a charge), which would file claims against a provider that owes nothing; rounding and rule lookup are runtime arithmetic no type sees.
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

  // Catches: a line checked against the wrong contract version (the newest instead of the one in force on its value date, or a release judged by the current hold instead of the hold it was taken under); version choice is date logic no type or schema holds.
  it('checks each line against the version in force on its value date, and a release against the one it was held under', () => {
    const r = checkProviderSettlement(
      file([
        charge({ valueDate: '2026-06-01', fee: '2.75', reserveHeld: '5.00', net: '92.25' }),
        charge({ lineId: 'l2', paymentRef: 'p2', valueDate: '2026-05-31' }),
        release({ heldOn: '2026-03-17', valueDate: '2026-06-15' }),
        release({ lineId: 'r2', heldOn: '2026-05-15', valueDate: '2026-06-20' }),
      ]),
      [TEST_V2, TEST_V1],
    );
    expect(r.breaks).toMatchObject([
      { code: 'reserve_released_early', lineId: 'r2', contractVersion: 'TEST-v1', releasableOn: '2026-08-13' },
    ]);
    expect(r.contractVersions).toEqual(['TEST-v1', 'TEST-v2']);
  });

  // Catches: floor, ceil and half-up mixed up, or the fixed part rounded apart from the rate, so every line is a cent off; the property test runs half-up only.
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
  // Catches: a provider overcharge, over-withheld reserve, early release, double charge, short payout or unknown line passing as clean, which is money the provider keeps from us unseen; each is its own runtime branch no type or schema reaches.
  it.each<[string, ProviderSettlementFile, ProviderSettlementBreak[]]>([
    [
      'fee_mismatch: more than the schedule',
      file([charge({ fee: '3.50', net: '86.50' })]),
      [
        {
          key: `${KEY}:l1:fee_mismatch`,
          code: 'fee_mismatch',
          lineId: 'l1',
          paymentRef: 'p1',
          contractVersion: 'TEST-v1',
          expected: '3.2',
          reported: '3.5',
          difference: '0.3',
        },
      ],
    ],
    [
      'fee_unscheduled: a method the schedule has no rule for',
      file([charge({ method: 'bank', fee: '1', net: '89' })]),
      [
        {
          key: `${KEY}:l1:fee_unscheduled`,
          code: 'fee_unscheduled',
          lineId: 'l1',
          paymentRef: 'p1',
          contractVersion: 'TEST-v1',
          method: 'bank',
          currency: 'USD',
          reported: '1',
        },
      ],
    ],
    [
      'fee_unscheduled: a fee taken on a reserve release',
      file([release({ fee: '0.50', net: '9.50' })]),
      [
        {
          key: `${KEY}:r1:fee_unscheduled`,
          code: 'fee_unscheduled',
          lineId: 'r1',
          paymentRef: 'p0',
          contractVersion: 'TEST-v1',
          method: '',
          currency: 'USD',
          reported: '0.5',
        },
      ],
    ],
    [
      'reserve_mismatch: more withheld than the rolling rate',
      file([charge({ reserveHeld: '15.00', net: '81.80' })]),
      [
        {
          key: `${KEY}:l1:reserve_mismatch`,
          code: 'reserve_mismatch',
          lineId: 'l1',
          paymentRef: 'p1',
          contractVersion: 'TEST-v1',
          expected: '10',
          reported: '15',
          difference: '5',
        },
      ],
    ],
    [
      'reserve_released_early: before the hold has run',
      file([release({ valueDate: '2026-03-31' })]),
      [
        {
          key: `${KEY}:r1:reserve_released_early`,
          code: 'reserve_released_early',
          lineId: 'r1',
          paymentRef: 'p0',
          contractVersion: 'TEST-v1',
          heldOn: '2026-01-01',
          releasableOn: '2026-04-01',
          valueDate: '2026-03-31',
        },
      ],
    ],
    [
      'no_contract_in_force: a value date before the first version',
      file([charge({ valueDate: '2025-12-31' })]),
      [{ key: `${KEY}:l1:no_contract_in_force`, code: 'no_contract_in_force', lineId: 'l1', paymentRef: 'p1', valueDate: '2025-12-31' }],
    ],
    [
      'duplicate_charge: one payment charged twice',
      file([charge(), charge({ lineId: 'l2' })]),
      [{ key: `${KEY}:l2:duplicate_charge`, code: 'duplicate_charge', lineId: 'l2', paymentRef: 'p1', firstLineId: 'l1' }],
    ],
    [
      'unchecked_line: a kind the contract cannot check is reported, never dropped',
      file([charge({ kind: 'adjustment', paymentRef: '', method: '', gross: '0', fee: '0', reserveHeld: '0', net: '-4.10' })]),
      [{ key: `${KEY}:l1:unchecked_line`, code: 'unchecked_line', lineId: 'l1', paymentRef: '', kind: 'adjustment', net: '-4.1' }],
    ],
    [
      'payout_mismatch: paid out less than its lines add up to',
      file([charge()], { payoutTotal: '80' }),
      [{ key: `${KEY}:payout:payout_mismatch`, code: 'payout_mismatch', expected: '86.8', reported: '80', difference: '-6.8' }],
    ],
  ])('%s', (_, f, breaks) => {
    const r = checkProviderSettlement(f, [TEST_V1]);
    expect(r.breaks).toEqual(breaks);
    expect(r.clean).toBe(false);
  });

  // Catches: break keys that change between two runs of the same file or repeat inside one, so a claim filed under a key is filed twice or lost; the keys are strings no type constrains.
  it('reports every break of a line, in line order, under keys that are unique and the same each time', () => {
    const lines = [charge({ fee: '9', reserveHeld: '20', net: '1' }), charge({ lineId: 'l2', paymentRef: 'p1' })];
    const first = checkProviderSettlement(file(lines, { payoutTotal: '0' }), [TEST_V1]);
    expect(first.breaks.map((b) => b.code)).toEqual([
      'net_mismatch',
      'fee_mismatch',
      'reserve_mismatch',
      'duplicate_charge',
      'payout_mismatch',
    ]);
    expect(first.totals).toMatchObject({ feeOverContract: '5.8', reserveOverContract: '10' });
    expect(checkProviderSettlement(file(lines, { payoutTotal: '0' }), [TEST_V1])).toEqual(first);
    expect(new Set(first.breaks.map((b) => b.key)).size).toBe(first.breaks.length);
  });
});

describe('the check refuses by name instead of guessing', () => {
  // Catches: a blank owner term read as zero (a file checked against no fee schedule says the provider owes back every fee), a contract that would crash the arithmetic with an untyped error, or another provider's contract; floor 8 says a blank refuses, and the contract arrives as runtime data.
  it.each<[string, readonly ProviderContractVersion[] | null, ProviderSettlementErrorCode]>([
    ['no contract', null, 'pay.provider_contract_unset'],
    ['no fee schedule', [{ ...TEST_V1, feeSchedule: [] }], 'pay.provider_fee_schedule_unset'],
    ['no reserve terms', [{ ...TEST_V1, reserve: null }], 'pay.provider_reserve_terms_unset'],
    ['no rounding rule', [{ ...TEST_V1, rounding: null }], 'pay.provider_rounding_unset'],
    ['a later version left blank, even one no line uses', [TEST_V1, { ...TEST_V2, feeSchedule: null }], 'pay.provider_fee_schedule_unset'],
    ['a fractional fee rate', [{ ...TEST_V1, feeSchedule: [{ ...TEST_CARD_RULE, percentBps: 2.5 }] }], 'pay.provider_contract_invalid'],
    [
      'a fixed fee as a number',
      [{ ...TEST_V1, feeSchedule: [{ ...TEST_CARD_RULE, fixed: fromWire<string>('0.3') }] }],
      'pay.provider_contract_invalid',
    ],
    ['two rules for one method', [{ ...TEST_V1, feeSchedule: [TEST_CARD_RULE, TEST_CARD_RULE] }], 'pay.provider_contract_invalid'],
    ['a negative hold', [{ ...TEST_V1, reserve: { rollingReserveBps: 1000, holdDays: -1 } }], 'pay.provider_contract_invalid'],
    ['rounding past 18 places', [{ ...TEST_V1, rounding: { decimals: 19, mode: 'half-up' } }], 'pay.provider_contract_invalid'],
    [
      'an unknown rounding mode',
      [{ ...TEST_V1, rounding: { decimals: 2, mode: fromWire<'floor'>('"banker"') } }],
      'pay.provider_contract_invalid',
    ],
    ['a start date that is no calendar day', [{ ...TEST_V1, effectiveFrom: '2026-02-30' }], 'pay.provider_contract_invalid'],
    [
      'two versions that start the same day',
      [TEST_V1, { ...TEST_V2, effectiveFrom: TEST_V1.effectiveFrom }],
      'pay.provider_contract_invalid',
    ],
    ['a contract for another provider', [{ ...TEST_V1, providerId: 'other' }], 'pay.provider_contract_mismatch'],
  ])('contract: %s', (_, contract, code) => {
    expect(refusal(() => checkProviderSettlement(file([charge()]), contract))).toBe(code);
  });

  // Catches: a malformed or mixed file checked anyway, so a number read as money, amounts summed across currencies or two lines sharing one break key give a report that looks right and is not; the file arrives as uploaded text no schema has seen.
  it.each<[string, ProviderSettlementFile, ProviderSettlementErrorCode]>([
    ['a payout total as a number', file([charge()], { payoutTotal: fromWire<string>('86.8') }), 'pay.settlement_file_invalid'],
    ['a malformed gross', file([charge({ gross: '1e2' })]), 'pay.settlement_file_invalid'],
    ['a fee with more places than the ledger carries', file([charge({ fee: '0.0000000000000000001' })]), 'pay.settlement_file_invalid'],
    ['a colon in a line id', file([charge({ lineId: 'l:1' })]), 'pay.settlement_file_invalid'],
    ['a line id twice', file([charge(), charge({ paymentRef: 'p2' })]), 'pay.settlement_file_invalid'],
    ['a line in another currency', file([charge({ currency: 'EUR' })]), 'pay.settlement_file_invalid'],
    ['a bad value date', file([charge({ valueDate: '02/03/2026' })]), 'pay.settlement_file_invalid'],
    ['a negative charge', file([charge({ gross: '-1', fee: '0', reserveHeld: '0', net: '-1' })]), 'pay.settlement_file_invalid'],
    ['a release that does not say when it was held', file([release({ heldOn: null })]), 'pay.settlement_file_invalid'],
    ['no lines', file([], { payoutTotal: '0' }), 'pay.settlement_file_empty'],
  ])('file: %s', (_, bad, code) => {
    expect(refusal(() => checkProviderSettlement(bad, [TEST_V1]))).toBe(code);
  });
});

describe('parseSettlementCsv', () => {
  const META: SettlementFileMeta = { providerId: 'test-provider', fileId: 'f1', currency: 'USD', payoutTotal: '96.80' };
  const HEADER = SETTLEMENT_FILE_COLUMNS.join(',');

  // Catches: a quoted reference with a comma, or a byte order mark, shifting every later column so the fee is read from the gross column and the check runs on the wrong money; the split is hand-written and no schema sees the raw text.
  it('reads the canonical CSV into lines that keep amounts as decimal strings', () => {
    const text = [
      `${String.fromCharCode(0xfeff)}${HEADER.toUpperCase()}`,
      'l1,charge,p1,card,USD,100.00,3.20,10.00,86.80,2026-03-02,',
      '',
      'r1,reserve_release,"p,0",,USD,10.00,0,0,10.00,2026-04-01,2026-01-01',
      `x1,adjustment,"say ""hi""",,USD,0,0,0,0,2026-04-01,${String.fromCharCode(13)}`,
    ].join(String.fromCharCode(10));
    expect(parseSettlementCsv(META, text)).toEqual({
      ...META,
      lines: [
        charge(),
        release({ paymentRef: 'p,0' }),
        expect.objectContaining({ lineId: 'x1', kind: 'adjustment', paymentRef: 'say "hi"', heldOn: null }),
      ],
    });
  });

  // Catches: a file whose columns do not line up read anyway, one field off, so amounts land in the wrong columns; the parser is the only thing between the upload and the check.
  it.each<[string, string, ProviderSettlementErrorCode]>([
    ['a header in another order', `kind,line_id,${SETTLEMENT_FILE_COLUMNS.slice(2).join(',')}`, 'pay.settlement_file_invalid'],
    [
      'a row with too few fields',
      `${HEADER}${String.fromCharCode(10)}l1,charge,p1,card,USD,1,0,0,1,2026-03-02`,
      'pay.settlement_file_invalid',
    ],
    ['an unclosed quote', `${HEADER}${String.fromCharCode(10)}l1,charge,"p1,card,USD,1,0,0,1,2026-03-02,`, 'pay.settlement_file_invalid'],
    ['a header and no lines', HEADER, 'pay.settlement_file_empty'],
  ])('refuses %s', (_, text, code) => {
    expect(refusal(() => parseSettlementCsv(META, text))).toBe(code);
  });
});
