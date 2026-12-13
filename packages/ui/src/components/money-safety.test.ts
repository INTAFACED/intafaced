import { describe, expect, it } from 'vitest';
import { countPlanted, countRule } from '../../../../tooling/lint/count-rule.mjs';

const RULE = 'garden/no-number-money';
const OFF = ['oxlint', 'disable'].join('-');
const FLOATS = [
  'export const a = (s: string) => parseFloat(s);',
  'export const b = (s: string) => Number(s);',
  'export const c = (n: number) => n.toFixed(2);',
  'export const d = (s: string) => +s;',
  '',
].join('\n');

describe('no float arithmetic on money in the UI kit', () => {
  it('has no parseFloat, Number(), toFixed() or unary +value in any of its files', () => {
    const { files, checked } = countRule(RULE, ['packages/ui/src'], { strict: true });
    expect(files).toEqual({});
    for (const f of ['components/amount-input-logic.ts', 'components/numbers.tsx', 'primitives.tsx'])
      expect(checked).toContain(`packages/ui/src/${f}`);
    expect(checked.some((f) => f.startsWith('packages/ui/src/components/coins/'))).toBe(true);
  }, 60_000);

  it('counts a silenced float as a finding', () => {
    const file = 'packages/ui/src/components/numbers.tsx';
    const silenced = [
      `// ${OFF}-next-line ${RULE} -- planted: a silenced copy still counts`,
      'export const a = (s: string) => parseFloat(s);',
      `/* ${OFF} */`,
      'export const b = (s: string) => Number(s);',
      '',
    ].join('\n');
    expect(countPlanted(RULE, { [file]: silenced }, { strict: true }).files).toEqual({ [file]: 2 });
  }, 60_000);

  it('judges every file in subfolders too, and leaves out only drawing code and design values', () => {
    const judged = [
      'components/amount-input-logic.ts',
      'components/numbers.tsx',
      'primitives.tsx',
      'components/coins/coin.tsx',
      'lit/templates/balance.tsx',
    ];
    const left = ['lit/fx/sphere.ts', 'theme/tokens.ts', 'components/sparkline.tsx'];
    const { files } = countPlanted(RULE, Object.fromEntries([...judged, ...left].map((f) => [`packages/ui/src/${f}`, FLOATS])));
    expect(files).toEqual(Object.fromEntries(judged.map((f) => [`packages/ui/src/${f}`, 4])));
  }, 60_000);
});
