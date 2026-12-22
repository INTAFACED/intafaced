import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const DAILY = readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');

const givesMainnetKey = (workflow) =>
  workflow.split('\n').some((line) => !/^\s*#/.test(line) && /\bsecrets\.HL_TESTNET_TRADER_KEY\b/.test(line));

test('hl-venue-daily never receives the key secret that can spend real mainnet funds', () => {
  assert.equal(givesMainnetKey(DAILY), false, 'use a dedicated testnet-only secret in the browser suite');
});

test('planted: sharing the mainnet-capable secret with hl-venue-daily fails', () => {
  const planted = DAILY.replaceAll('secrets.HL_TESTNET_DAILY_KEY', 'secrets.HL_TESTNET_TRADER_KEY');
  assert.notEqual(planted, DAILY);
  assert.equal(givesMainnetKey(planted), true);
});
