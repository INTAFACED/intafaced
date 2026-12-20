import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isEntry } from './is-entry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Each script whose main check compared import.meta.url with `file://${process.argv[1]}` (#16310).
const SCRIPTS = [
  'packages/contracts/scripts/procedure-registry.mjs',
  'packages/sbe-codec/scripts/ensure-build.mjs',
  'packages/sbe-codec/scripts/ensure-toolchain.mjs',
  'tooling/ci/baseline-money.mjs',
  'tooling/ci/boundary-scan.mjs',
  'tooling/ci/ci-jobs-seal.mjs',
  'tooling/ci/cross-package-reads.mjs',
  'tooling/ci/journey-verdict.mjs',
  'tooling/ci/journeys-revive.mjs',
  'tooling/ci/lint-ratchet.mjs',
  'tooling/ci/look-drift.mjs',
  'tooling/ci/menu-reach.mjs',
  'tooling/ci/open-flaky.mjs',
  'tooling/ci/post-merge-trust.mjs',
  'tooling/design/volt-keep-ids.mjs',
  'tooling/infra/probe-targets.mjs',
  'tooling/lint/deep-entries.mjs',
  'tooling/scripts/local-test-merchant-fee-parts.mjs',
  'tooling/scripts/local-test-merchant-pricing.mjs',
  'tooling/scripts/rust-test-roots.mjs',
];

const onWindows = (checkout, f) => ({
  argv1: `${checkout}\\${f.replaceAll('/', '\\')}`,
  moduleUrl: `file:///${checkout.replaceAll('\\', '/').replaceAll(' ', '%20')}/${f}`,
});

test('each changed main check, run on Windows, sees its own script and no other', () => {
  for (const checkout of ['C:\\work\\intafaced', 'D:\\Users\\Jo Doe\\intafaced']) {
    for (const f of SCRIPTS) {
      const { argv1, moduleUrl } = onWindows(checkout, f);
      assert.notEqual(`file://${argv1}`, moduleUrl, `the old check never matched ${f}`);
      assert.equal(isEntry(moduleUrl, argv1, true), true, `${f} from ${checkout}`);
      assert.equal(isEntry(moduleUrl, argv1.replace(/^[A-Z]:/, (d) => d.toLowerCase()), true), true, `${f}, drive in lower case`);
      assert.equal(isEntry(moduleUrl, onWindows(checkout, 'tooling/scripts/other.mjs').argv1, true), false, f);
    }
  }
});

test('on POSIX the check sees the script through a symlink, and no script when node was given none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'is-entry-'));
  try {
    const real = join(ROOT, 'tooling', 'ci', 'lint-ratchet.mjs');
    const link = join(dir, 'lint-ratchet.mjs');
    symlinkSync(real, link);
    const moduleUrl = pathToFileURL(real).href;
    assert.notEqual(`file://${link}`, moduleUrl);
    assert.equal(isEntry(moduleUrl, link, false), true);
    assert.equal(isEntry(moduleUrl, real, false), true);
    assert.equal(isEntry(moduleUrl, join(ROOT, 'tooling', 'ci', 'look-drift.mjs'), false), false);
    assert.equal(isEntry(moduleUrl, undefined, false), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
