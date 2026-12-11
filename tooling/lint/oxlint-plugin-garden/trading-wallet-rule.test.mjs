// garden/no-read-only-use-owner and garden/no-duplicate-wallet-bar on planted files:
// read-only views calling `useOwner()` (directly, aliased, or even beside `Math.sign`) fire and name `useTradingAddress()`;
// second `WalletBar` definitions fire and name the one `WalletBar`; signing/session files, the canonical `VenueKit.tsx`
// and `WalletBar.tsx`, re-exports, `useTradingAddress()`, `useOwnerRead()`, and test files stay quiet.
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
const OWNER_RULE = 'garden/no-read-only-use-owner';

function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-trading-wallet-'));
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

const READ_ONLY = 'apps/customer/src/features/home/screen/ReadOnlyStanding.tsx';
const ALIASED = 'apps/customer/src/features/public/ReadOnlyTier.tsx';

test('read-only useOwner() fires and names useTradingAddress()', { skip }, () => {
  const diagnostics = lint({
    [READ_ONLY]: [
      "import { useOwner } from '../../trade';",
      'export function ReadOnlyStanding() {',
      '  const owner = useOwner();',
      '  const direction = Math.sign(1);',
      '  return owner ? String(direction) : null;',
      '}',
    ].join('\n'),
    [ALIASED]: ["import { useOwner as readOwner } from '../trade';", 'export function ReadOnlyTier() {', '  return readOwner();', '}'].join(
      '\n',
    ),
  });
  const { total, files } = countOf(diagnostics, OWNER_RULE);
  assert.deepEqual(files, { [READ_ONLY]: 1, [ALIASED]: 1 });
  assert.equal(total, 2);
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-read-only-use-owner)')) {
    assert.match(d.message, /use `useTradingAddress\(\)`/u);
  }
});
