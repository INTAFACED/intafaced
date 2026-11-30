// garden/no-bank-list on planted files: the menus' Bank rows as they stood before the one table (eight rooms written out)
// fire once per address and name the fix; four rooms, links through `bankPath`, the table itself, a test and a file
// outside the customer app stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden/no-bank-list';

/** oxlint's JSON diagnostics over planted files, linted with the root config. */
function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-bank-list-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PAST = 'apps/customer/src/app/menus.ts';
const row = (room) => `  { id: '${room}', href: '/bank/${room}', icon: 'wallet' },`;

test('a file writing out five or more Bank rooms fires at each address, and names the fix', skip, () => {
  const rooms = ['transfers', 'spaces', 'cards', 'earn', 'loans', 'ramps', 'analytics', 'business'];
  const diagnostics = lint({
    // The past mistake, as apps/customer/src/app/menus.ts listed the Bank's rooms before the one table.
    [PAST]: ['export const items = [', ...rooms.map(row), '];'].join('\n'),
    'apps/customer/src/features/money/overview.tsx': [
      'export const links = [',
      "  '/bank/spaces', '/bank/transfers', '/bank/earn',",
      '  `/bank/loans?x=${1}`, "/bank/cards/new",',
      '];',
    ].join('\n'),
  });
  assert.deepEqual(countOf(diagnostics, RULE).files, { [PAST]: 8, 'apps/customer/src/features/money/overview.tsx': 5 });
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-bank-list)'))
    assert.match(d.message, /Bank rooms this file lists by hand: .*app\/rooms\/money\.ts.*bankPath/u);
});

test('four rooms, bankPath links, the table, tests and other apps stay quiet', skip, () => {
  const five = ['export const items = [', ...['transfers', 'spaces', 'cards', 'earn', 'loans'].map(row), '];'].join('\n');
  const diagnostics = lint({
    'apps/customer/src/app/menus.ts': ['export const items = [', ...['transfers', 'spaces', 'cards', 'earn'].map(row), '];'].join('\n'),
    'apps/customer/src/app/links.ts': "export const items = ['transfers', 'spaces', 'cards', 'earn', 'loans'].map((k) => bankPath(k));",
    'apps/customer/src/app/rooms/money.ts': five,
    'apps/customer/src/app/menus.test.ts': five,
    'apps/admin/src/menus.ts': five,
  });
  assert.deepEqual(countOf(diagnostics, RULE), { total: 0, files: {} });
});
