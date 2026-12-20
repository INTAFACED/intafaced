import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const UI = 'packages/ui/src/';
const FLOATS =
  'export const a = (s: string) => parseFloat(s);\nexport const b = (s: string) => Number(s);\nexport const c = (n: number) => n.toFixed(2);\nexport const d = (s: string) => +s;\n';

test('no-number-money: every float conversion in the UI kit fires, in subfolders too', skip, () => {
  const { files } = countPlanted('garden/no-number-money', {
    [`${UI}components/amount-input-logic.ts`]: FLOATS,
    [`${UI}components/coins/coin.tsx`]: FLOATS,
    [`${UI}lit/templates/balance.tsx`]: FLOATS,
    [`${UI}primitives.tsx`]: FLOATS,
  });
  for (const file of ['components/amount-input-logic.ts', 'components/coins/coin.tsx', 'lit/templates/balance.tsx', 'primitives.tsx'])
    assert.equal(files[`${UI}${file}`], 4, `${file}: ${JSON.stringify(files)}`);
});

// Catches: a float conversion in the customer app's money folders; desk/money-paths.test.ts holds the same until its 90-day window ends (#16313).
test(
  "no-number-money: every float conversion in data/ and the desk's own folder fires; a chart, a __ folder, a subfolder or a test does not",
  skip,
  () => {
    const APP = 'apps/customer/src/';
    const DESK = `${APP}features/trade/screen/desk/`;
    const { files } = countPlanted('garden/no-number-money', {
      [`${APP}data/activity-x.ts`]: FLOATS,
      [`${APP}data/venue/rows-x.ts`]: FLOATS,
      [`${DESK}book-x.ts`]: FLOATS,
      [`${DESK}panel-x.tsx`]: FLOATS,
      [`${APP}data/price-chart-x.ts`]: FLOATS,
      [`${APP}data/__mocks__/rows-x.ts`]: FLOATS,
      [`${DESK}parts/sub-x.ts`]: FLOATS,
      [`${DESK}book-x.test.ts`]: FLOATS,
    });
    for (const file of [
      'data/activity-x.ts',
      'data/venue/rows-x.ts',
      'features/trade/screen/desk/book-x.ts',
      'features/trade/screen/desk/panel-x.tsx',
    ])
      assert.equal(files[`${APP}${file}`], 4, `${file}: ${JSON.stringify(files)}`);
    for (const file of [
      'data/price-chart-x.ts',
      'data/__mocks__/rows-x.ts',
      'features/trade/screen/desk/parts/sub-x.ts',
      'features/trade/screen/desk/book-x.test.ts',
    ])
      assert.equal(files[`${APP}${file}`] ?? 0, 0, `${file}: ${JSON.stringify(files)}`);
  },
);

test('no-number-money: the i18n formatter has no Number(), parseFloat() or parseInt(), but its toFixed on a ratio stays', skip, () => {
  const { files } = countPlanted('garden/no-number-money', {
    'packages/i18n/src/format.ts':
      'export const a = (s: string) => Number(s);\nexport const b = (s: string) => parseFloat(s);\nexport const c = (s: string) => parseInt(s, 10);\nexport const d = (s: string) => new Number(s);\n',
    'packages/i18n/src/clean/format.ts': 'export const a = (s: string) => Number(s);\n',
  });
  assert.deepEqual(files, { 'packages/i18n/src/format.ts': 4 });
  const quiet = countPlanted('garden/no-number-money', {
    'packages/i18n/src/format.ts':
      'export const r = (ratio: number) => ratio.toFixed(10);\nexport const ok = (n: number) => Number.isNaN(n);\n',
  });
  assert.equal(quiet.total, 0, JSON.stringify(quiet.files));
});

test('no-random-request-key: a random client order id fires; a business key does not', skip, () => {
  const D = 'apps/customer/src/features/trade/screen/desk/';
  const { files } = countPlanted('garden/no-random-request-key', {
    [`${D}Place.tsx`]: 'export const draft = (m) => ({ symbol: m, clientOrderId: crypto.randomUUID() });\n',
    [`${D}Edit.tsx`]:
      "import { randomUUID } from 'node:crypto';\nexport function send(api) {\n  const clientOrderId = `edit:${randomUUID()}`;\n  return api.mutate({ clientOrderId });\n}\n",
    [`${D}Clean.tsx`]:
      "import { replaceKey } from './replace-key';\nexport const draft = (o, p, a) => ({ clientOrderId: replaceKey(o.id, p, a), other: 'desk-preview' });\n",
  });
  assert.deepEqual(files, { [`${D}Edit.tsx`]: 2, [`${D}Place.tsx`]: 1 });
});

test('no-random-request-key { anyRandomUUID }: in the desk place and replace any randomUUID fires; elsewhere only a key', skip, () => {
  const D = 'apps/customer/src/features/trade/screen/desk/';
  const callback = 'export const send = (f) => f(() => crypto.randomUUID());\nexport const o = { cloid: crypto.randomUUID() };\n';
  const { files } = countPlanted('garden/no-random-request-key', {
    [`${D}OrderForm.tsx`]: callback,
    [`${D}EditOrder.tsx`]: callback,
    [`${D}Other.tsx`]: callback,
    [`${D}OrderForm.test.tsx`]: callback,
  });
  assert.deepEqual(files, { [`${D}EditOrder.tsx`]: 2, [`${D}OrderForm.tsx`]: 2 });
});
