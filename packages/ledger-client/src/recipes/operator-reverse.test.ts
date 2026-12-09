import { describe, expect, it } from 'vitest';
import { houseFees, moduleAccount, railBoundary } from '../accounts.js';
import { parseAmount as amt } from '../money.js';
import { InvalidEntryError, type EntryInput } from '../types.js';
import { operatorReverse, type OperatorReverseInput } from './operator-reverse.js';

// The same cases as `crates/svc-ledger/src/reversal.rs`'s tests: the Rust ledger builds the post, this is its twin.
const ORIGINAL = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';

/** A TEST original over two assets, our own accounts only: a rail boundary to a fee pot in USDT, and to a module pot in BTC. */
const LEGS: readonly EntryInput[] = [
  { account: railBoundary('local-test', 'USDT'), direction: 'credit', amount: amt('10.5') },
  { account: houseFees('trade', 'USDT'), direction: 'debit', amount: amt('10.5') },
  { account: railBoundary('local-test', 'BTC'), direction: 'credit', amount: amt('0.000000000000000001') },
  { account: moduleAccount('bank', 'loan-reserve', 'BTC'), direction: 'debit', amount: amt('0.000000000000000001') },
];

const input = (over: Partial<OperatorReverseInput> = {}): OperatorReverseInput => ({
  originalTxId: ORIGINAL,
  entries: LEGS,
  ordinal: '1',
  why: ' LOCAL TEST posted to the wrong account ',
  caseRef: ' case-7 ',
  ...over,
});

describe('operatorReverse', () => {
  it('refuses an ordinal that is not a whole number from one', () => {
    for (const ordinal of ['0', '-1', '1.5', '01', '', ' 1', '1e3', '12345678901234567890']) {
      expect(() => operatorReverse(input({ ordinal })), ordinal).toThrow(InvalidEntryError);
    }
    // A number where the wire says string, as an untyped caller could send it.
    const numeric: OperatorReverseInput = { ...input(), ...(JSON.parse('{"ordinal":1}') as object) };
    expect(() => operatorReverse(numeric)).toThrow(InvalidEntryError);
    expect(operatorReverse(input({ ordinal: '1234567890123456789' })).idempotencyKey).toMatch(/:1234567890123456789$/);
  });
});
