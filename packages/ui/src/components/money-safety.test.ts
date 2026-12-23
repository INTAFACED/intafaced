import { describe, expect, it } from 'vitest';
import { countRule } from '../../../../tooling/lint/count-rule.mjs';

const RULE = 'garden/no-number-money';

describe('no float arithmetic on money in the UI kit', () => {
  it('has no parseFloat, Number(), toFixed() or unary +value in any of its files', () => {
    const { files, checked } = countRule(RULE, ['packages/ui/src'], { strict: true });
    expect(files).toEqual({});
    for (const f of ['components/amount-input-logic.ts', 'components/numbers.tsx', 'primitives.tsx'])
      expect(checked).toContain(`packages/ui/src/${f}`);
    expect(checked.some((f) => f.startsWith('packages/ui/src/components/coins/'))).toBe(true);
  }, 60_000);
});
