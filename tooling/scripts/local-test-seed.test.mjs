import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FUNDS_LABEL, LOAN_RESERVE_AMOUNT, TEST_EARN, TEST_HOUSE_INVENTORY, toWire } from './local-test-seed.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const SCALE = 10n ** 18n;

function parseAmount(input) {
  if (typeof input === 'bigint') return input;
  if (typeof input !== 'string' || !/^\d+(\.\d+)?$/.test(input)) throw new Error(`bad amount ${input}`);
  const [whole, frac = ''] = input.split('.');
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(18, '0').slice(0, 18));
}

function formatAmount(value) {
  const abs = value < 0n ? -value : value;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  const text = frac ? `${whole}.${frac}` : `${whole}`;
  return value < 0n ? `-${text}` : text;
}

function marketMaker(assetId) {
  return { ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' };
}

test('money tables are decimal strings and the seed does not touch service trees', () => {
  for (const row of TEST_HOUSE_INVENTORY) assert.equal(typeof row.amount, 'string');
  for (const row of TEST_EARN) assert.equal(typeof row.reserve, 'string');
  assert.equal(typeof LOAN_RESERVE_AMOUNT, 'string');
  const wire = toWire(
    {
      idempotencyKey: 'k',
      module: 'trade',
      reason: 'mm.seed.funded',
      meta: { seedId: 's' },
      entries: [{ account: marketMaker('BTC'), direction: 'debit', amount: parseAmount('100') }],
    },
    formatAmount,
  );
  assert.equal(wire.meta.label, FUNDS_LABEL);
  assert.equal(wire.entries[0].amount, '100');

  const needles = ['local-test-seed', 'TEST_HOUSE_INVENTORY', 'local_test_bank', 'LOCAL-TEST-seed-house', 'TEST_EARN'];
  const skip = new Set(['node_modules', 'dist', '.git', 'coverage', '.turbo', 'vendor']);
  const notShipped = (name) => /\.(test|spec|pw)\.[cm]?[jt]sx?$/.test(name) || name.endsWith('.md');
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile() && st.size < 2_000_000 && !notShipped(name)) {
        let text;
        try {
          text = readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        for (const needle of needles) {
          if (text.includes(needle)) hits.push(`${path.relative(repo, full)}: ${needle}`);
        }
      }
    }
  };
  for (const tree of ['services', 'apps', 'packages']) walk(path.join(repo, tree));
  assert.deepEqual(hits, []);
});
