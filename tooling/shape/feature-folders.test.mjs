import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAITING, moved, movesOf, rewriteRelative, rewriteRepoPaths } from './feature-folders.mjs';

const S = 'apps/customer/src';
const files = [
  `${S}/screens/money/index.tsx`,
  `${S}/screens/money/copy.ts`,
  `${S}/screens/trade/desk/a.ts`,
  `${S}/shared/money.ts`,
  `${S}/features/pay/index.ts`,
];
const moves = movesOf(files);
const known = (p) => files.includes(p) || files.some((f) => f.startsWith(`${p}/`)) || ['.ts', '.tsx'].some((e) => files.includes(p + e));

test('a screen folder moves into its feature, and a waiting one stays', () => {
  assert.deepEqual(moves, [[`${S}/screens/money`, `${S}/features/money/screen`]]);
  assert.ok(Object.hasOwn(WAITING, 'trade'));
  assert.equal(moved(moves, `${S}/screens/money/copy.ts`), `${S}/features/money/screen/copy.ts`);
  assert.equal(moved(moves, `${S}/screens/trade/desk/a.ts`), `${S}/screens/trade/desk/a.ts`);
});

test('relative paths are read from where a file stood and written from where it stands', () => {
  const inMoved = `import { a } from '../../shared/money';\nimport { b } from './copy';\nimport { c } from '../trade/desk/a';\n`;
  assert.equal(
    rewriteRelative(inMoved, `${S}/screens/money/index.tsx`, moves, known),
    `import { a } from '../../../shared/money';\nimport { b } from './copy';\nimport { c } from '../../../screens/trade/desk/a';\n`,
  );
  // A file that stays, naming a moved one; a string that names nothing is left alone.
  assert.equal(
    rewriteRelative(`import x from '../../screens/money';`, `${S}/features/pay/index.ts`, moves, known),
    `import x from '../money/screen';`,
  );
  assert.equal(rewriteRelative(`const s = './nothing-here';`, `${S}/features/pay/index.ts`, moves, known), `const s = './nothing-here';`);
});

test('repository paths to a moved folder are rewritten, and a longer name is not', () => {
  assert.equal(
    rewriteRepoPaths(`run apps/customer/src/features/money/screen/money.pw.mjs; src/features/money/screen; src/screens/moneyx`, moves),
    `run apps/customer/src/features/money/screen/money.pw.mjs; src/features/money/screen; src/screens/moneyx`,
  );
});
