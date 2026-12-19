import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OXLINT = join(HERE, '..', '..', '..', 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';

function linesHit(name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-venue-number-'));
  try {
    const rules = { 'garden/no-own-venue-number': 'error' };
    writeFileSync(
      join(dir, '.oxlintrc.json'),
      JSON.stringify({ plugins: [], categories: { correctness: 'off' }, jsPlugins: [join(HERE, 'index.js')], rules }),
    );
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text.join('\n'));
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', name], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out)
      .diagnostics.map((d) => d.labels[0].span.line)
      .sort((a, b) => a - b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const HELD = [
  'const CLOSE_SLIPPAGE_PERCENT = 5n;',
  'const VENUE_AGENT_MAX_DEFAULT_MS = 180 * DAY_MS;',
  "const SESSION_KEY_NAMES = ['trading-session', 'trade-session2'];",
  "export const worst = (p: Position, closeSlippageBps = 500) => priceOf(p, closeSlippageBps, parseAmount('1'));",
  'export const bps = (status: VenueUp) => status.closeSlippageBps ?? 500;',
  "export const rules = { minOrderNotional: parseAmount('10') };",
];

// Catches: a venue's or the owner's limit typed into the desk or the venue door; a right number and a stale one are both numbers.
test('a limit written in the code that uses it fires in each form; one read from its owner, a sentence and a test do not', skip, () => {
  assert.deepEqual(linesHit('apps/customer/src/features/trade/screen/futures/Planted.ts', HELD), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(linesHit('services/svc-trade/src/venue/planted.ts', HELD), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(linesHit('services/svc-trade/src/venue/planted.test.ts', HELD), []);
  assert.deepEqual(
    linesHit('apps/customer/src/features/trade/screen/futures/Planted.ts', [
      'export const bps = (status: VenueUp) => status.closeSlippageBps ?? null;',
      'export const together = (status: VenueUp) => status.ordersPerAction ?? 1;',
      "export const words = { slippage: 'Slippage', maxLeverage: 'Most leverage' };",
      'export const raw = BigInt(closeSlippageBps ?? 0);',
      'const PERCENTS = [25, 50, 75, 100];',
    ]),
    [],
  );
});
