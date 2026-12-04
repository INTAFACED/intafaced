// The perp desk's tests stay one small file per behaviour (intafaced#13020), held by oxlint's max-lines through
// .oxlintrc.json `overrides`: a behaviour's file past 350 lines fires, the old shared render file past its 923 fires, a
// recreated perps-fit.pw.mjs is held to 350, and the shared set-up to 600; at its limit, none fires.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const PERPS = 'apps/customer/src/screens/trade/perps';
const ONE = "import { test } from 'vitest';\ntest('one', () => {});\n";
const lines = (n) => `${ONE}${'\n'.repeat(n - 2)}`;

const LIMITS = [
  [`${PERPS}/desk-render/layouts.render.test.tsx`, 350],
  [`${PERPS}/desk-fit/new-layout-opens-tab-whole-strip.pw.mjs`, 350],
  [`${PERPS}/perps-fit.pw.mjs`, 350],
  [`${PERPS}/perps-desk.render.test.tsx`, 923],
  [`${PERPS}/testing/desk-render.test-util.tsx`, 600],
  [`${PERPS}/testing/desk-fit.test-util.mjs`, 600],
];

for (const [file, max] of LIMITS) {
  test(`${file.slice(PERPS.length + 1)} fires max-lines past ${max} lines, and not at ${max}`, skip, () => {
    assert.equal(countPlanted('eslint/max-lines', { [file]: lines(max + 1) }).total, 1);
    assert.equal(countPlanted('eslint/max-lines', { [file]: lines(max) }).total, 0);
  });
}

test('another test in the perp folder is not judged', skip, () => {
  assert.equal(countPlanted('eslint/max-lines', { [`${PERPS}/desk-markets.render.test.tsx`]: lines(900) }).total, 0);
});
