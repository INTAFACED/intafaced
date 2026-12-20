import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isEntry } from './is-entry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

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

const CHECKOUTS = [
  ['C:\\work\\intafaced', 'file:///C:/work/intafaced/'],
  ['D:\\Users\\Jo Doe\\intafaced', 'file:///D:/Users/Jo%20Doe/intafaced/'],
];
const onWindows = ([dir, url], f) => ({ argv1: `${dir}\\${f.replaceAll('/', '\\')}`, moduleUrl: new URL(f, url).href });

// Catches: a script whose main check builds `file://` + argv[1] exiting 0 on Windows without running (the lint ratchet, #16310); lint sees the hand-built URL, not a wrong comparison inside the helper.
test('each changed main check, run on Windows, sees its own script and no other', () => {
  for (const checkout of CHECKOUTS) {
    for (const f of SCRIPTS) {
      const { argv1, moduleUrl } = onWindows(checkout, f);
      assert.equal(isEntry(moduleUrl, argv1, true), true, `${f} from ${checkout[0]}`);
      assert.equal(
        isEntry(
          moduleUrl,
          argv1.replace(/^[A-Z]:/, (d) => d.toLowerCase()),
          true,
        ),
        true,
        `${f}, drive in lower case`,
      );
      assert.equal(isEntry(moduleUrl, onWindows(checkout, 'tooling/scripts/other.mjs').argv1, true), false, f);
    }
  }
});

// Catches: a script started through a symlinked path skipping its own run, or running when imported by node -e; types and lint cannot see what argv[1] holds.
test('on POSIX the check sees the script through a symlink, and no script when node was given none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'is-entry-'));
  try {
    const real = join(ROOT, 'tooling', 'ci', 'lint-ratchet.mjs');
    const link = join(dir, 'lint-ratchet.mjs');
    symlinkSync(real, link);
    const moduleUrl = pathToFileURL(real).href;
    assert.equal(isEntry(moduleUrl, link, false), true);
    assert.equal(isEntry(moduleUrl, real, false), true);
    assert.equal(isEntry(moduleUrl, join(ROOT, 'tooling', 'ci', 'look-drift.mjs'), false), false);
    assert.equal(isEntry(moduleUrl, undefined, false), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
