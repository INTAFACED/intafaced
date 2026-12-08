import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moved, movesOf, rewriteRelative, rewriteRepoPaths } from './feature-folders.mjs';

const S = 'apps/customer/src';
const files = [
  `${S}/screens/money/index.tsx`,
  `${S}/screens/money/copy.ts`,
  `${S}/screens/trade/desk/a.ts`,
  `${S}/shared/money.ts`,
  `${S}/features/pay/index.ts`,
];
const moves = movesOf(files, { trade: 'a wait the case names' });
const known = (p) => files.includes(p) || files.some((f) => f.startsWith(`${p}/`)) || ['.ts', '.tsx'].some((e) => files.includes(p + e));

test('a screen folder moves into its feature, and a waiting one stays', () => {
  assert.deepEqual(moves, [[`${S}/screens/money`, `${S}/features/money/screen`]]);
  assert.equal(movesOf(files, {}).length, 2);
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
  // A template's folder before its first `${`.
  assert.equal(
    rewriteRelative('read(`../../shared/${name}`);', `${S}/screens/money/index.tsx`, moves, known),
    'read(`../../../shared/${name}`);',
  );
});

test('repository paths to a moved folder are rewritten, and a longer name is not', () => {
  assert.equal(
    rewriteRepoPaths(`run apps/customer/src/screens/money/money.pw.mjs; src/screens/money; src/screens/moneyx; myscreens/money`, moves),
    `run apps/customer/src/features/money/screen/money.pw.mjs; src/features/money/screen; src/screens/moneyx; myscreens/money`,
  );
});

test('a folder named from src/, in a glob or in a regular expression is rewritten too', () => {
  assert.equal(
    rewriteRepoPaths(
      `// (screens/money/copy.ts)\nconst G = ['../../screens/money/*.{ts,tsx}'];\nconst R = /^apps\\/customer\\/src\\/screens\\/money\\/[^/]+$/u;\nconst L = /^screens\\/money\\//u;`,
      moves,
    ),
    `// (features/money/screen/copy.ts)\nconst G = ['../../features/money/screen/*.{ts,tsx}'];\nconst R = /^apps\\/customer\\/src\\/features\\/money\\/screen\\/[^/]+$/u;\nconst L = /^features\\/money\\/screen\\//u;`,
  );
});
