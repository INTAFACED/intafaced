// No room's picture is stored in the repository (#12937): a pull request's look is judged from its own builds, before
// and after (look-pr.yml), so a stored picture decides nothing and only makes design pull requests queue to retake it.
// The PNGs under apps/ and packages/ are the brand marks alone (their `brand/` folders; an app's own artwork is not a
// PNG). The stored room pictures go in a few pull requests, each under the compare API's 300 files, and STORED_CEILING
// falls with each to 0.
// Run: node --test tooling/ci/stored-pictures.test.mjs (also by the tooling-tests gate).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The most PNGs outside a `brand/` folder that may still be stored; only ever lowered. */
const STORED_CEILING = 234;

/** Built and installed folders hold no stored picture; `brand/` holds the marks. */
const SKIP = new Set(['node_modules', 'dist', '.next', 'out', 'coverage', 'test-results', 'playwright-report', 'brand']);

/** The PNGs on disk under apps/ and packages/, as the checkout holds them (the files, not the index). */
const pictures = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || SKIP.has(e.name)) return [];
    const p = join(dir, e.name);
    if (e.isDirectory()) return pictures(p);
    return /\.png$/i.test(e.name) ? [p] : [];
  });

test(`at most ${STORED_CEILING} PNGs are stored outside the brand marks`, () => {
  const stored = [...pictures('apps'), ...pictures('packages')].sort();
  assert.ok(
    stored.length <= STORED_CEILING,
    `${stored.length} PNGs are stored outside a brand/ folder, over ${STORED_CEILING} (#12937), for example ${stored.slice(0, 3).join(', ')}`,
  );
});
