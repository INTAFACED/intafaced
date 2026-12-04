// garden/no-hand-venue-answer on planted files: a hand-written venue balance, position or order in a venue desk's render
// test fires and names the recorded answers; a recorded row varied with a spread, a logic test, and a test outside the
// venue desks stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const RULE = 'garden/no-hand-venue-answer';

const HAND = [
  "export const balances = [{ asset: 'USDC', free: '3000', locked: '0', total: '3000' }];",
  "export const positions = [{ symbol: 'BTC-PERP', side: 'long', size: '0.5', entryPrice: '59000', markPrice: '60000' }];",
  "export const orders = [{ symbol: 'BTC-PERP', venueOrderId: '7', side: 'buy', price: '55000' }];",
  "export const quoted = { 'asset': 'USDC', 'free': '1', 'total': '1' };",
  '',
].join('\n');
const RECORDED = [
  "import { recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';",
  "const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });",
  "export const bigger = [{ ...venue.positions[0], size: '1' }];",
  "export const side = { side: 'buy', size: '0.1' };",
  '',
].join('\n');

test('a hand-written balance, position or order in a venue desk render test fires', { skip }, () => {
  for (const file of [
    'apps/customer/src/screens/trade/perps/planted.render.test.tsx',
    'apps/customer/src/screens/trade/futures/planted.render.test.tsx',
    'apps/customer/src/screens/trade/desk/planted.test.tsx',
  ])
    assert.equal(countPlanted(RULE, { [file]: HAND }).total, 4, file);
});

test('a recorded row varied with a spread, a logic test and a test outside the venue desks stay quiet', { skip }, () => {
  assert.equal(countPlanted(RULE, { 'apps/customer/src/screens/trade/perps/planted.render.test.tsx': RECORDED }).total, 0);
  assert.equal(countPlanted(RULE, { 'apps/customer/src/screens/trade/futures/planted-logic.test.ts': HAND }).total, 0);
  assert.equal(countPlanted(RULE, { 'apps/customer/src/features/money/planted.render.test.tsx': HAND }).total, 0);
  assert.equal(countPlanted(RULE, { 'apps/customer/src/screens/trade/perps/Planted.tsx': HAND }).total, 0);
});
