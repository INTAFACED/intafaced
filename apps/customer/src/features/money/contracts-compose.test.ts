import { describe, expect, it } from 'vitest';
import { countPlanted, countRule } from '../../../../../tooling/lint/count-rule.mjs';
import { bankReads, bankWrites } from './contracts';

const RULE = 'garden/compose-only';
const OFF = ['oxlint', 'disable'].join('-');
const FILE = 'apps/customer/src/features/money/contracts.ts';

describe('contracts.ts only composes the bank areas', () => {
  it('declares nothing of its own and lists no procedure inline, by the rule run strict', () => {
    const { files, checked } = countRule(RULE, [FILE], { strict: true });
    expect(checked).toEqual([FILE]);
    expect(files).toEqual({});
  }, 60_000);

  it('the rule fails a shape, an inline procedure or a silenced declaration added to contracts.ts', () => {
    const planted = [
      "import { accountsReads } from './contracts-accounts';",
      'export type BankRead = string;',
      'export const bankReads = { ...accountsReads, inline: 1 } as const;',
      'export const bankWrites = { ...accountsReads } as const;',
      'export interface NewShape { id: string }',
      `// ${OFF}-next-line ${RULE} -- planted: a silenced copy still counts`,
      'export const silenced = 1;',
      '',
    ].join('\n');
    expect(countPlanted(RULE, { [FILE]: planted }, { strict: true }).files).toEqual({ [FILE]: 3 });
  }, 60_000);

  it('keys no bank call by its name: every call is a record, so both composed objects are empty', () => {
    expect(Object.keys(bankReads)).toEqual([]);
    expect(Object.keys(bankWrites)).toEqual([]);
  });
});
