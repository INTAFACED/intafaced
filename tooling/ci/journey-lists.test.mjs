import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANARY, JOURNEY_CI, STACK_CANARY, STACK_HELPERS, checkoutJourneyTexts, stackImporters } from './journey-touch.mjs';
import { JOURNEY_DIR, journeyFiles, sourceTitles } from '../scripts/journey-shards.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('a canary journey split over files runs whole: each of its files is on CANARY', () => {
  const real = checkoutJourneyTexts(ROOT);
  const ids = new Set(CANARY.map((f) => f.replace(/\.pw\.mjs$/, '')));
  const split = [...real.keys()].filter((f) => [...ids].some((id) => f.startsWith(`${id}-`) && f.endsWith('.pw.mjs')));
  assert.ok(split.includes('J-home-ia-01-venue.pw.mjs'), 'the venue file is a sibling at this checkout');
  const with_ = stackImporters([STACK_CANARY], real);
  for (const f of split)
    assert.ok(with_.includes(f), `${f}: a canary journey's other file runs with it: add it to CANARY in tooling/ci/journey-touch.mjs`);
});

test('STACK_HELPERS holds every helper that code outside the journey files names, so the rest reach only journeys', () => {
  const helpers = readdirSync(join(ROOT, JOURNEY_DIR)).filter((f) => f.endsWith('.mjs') && !f.endsWith('.pw.mjs'));
  assert.ok(helpers.includes('venue-reads.mjs') && helpers.includes('journey.mjs'), 'sanity');
  const naming = execFileSync(
    'git',
    ['grep', '-lIzF', ...helpers.flatMap((h) => ['-e', h]), '--', '.', `:!${JOURNEY_DIR}`, ':!docs', ':!*.md'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
    .split('\0')
    .filter(Boolean)
    .filter((f) => !/\.(test|spec)\./.test(f))
    .filter((f) => !['tooling/ci/journey-reach-map.json', 'tooling/ci/journey-touch.mjs'].includes(f))
    .filter((f) => !f.startsWith('apps/customer/scripts/futures-selectors.'))
    .filter((f) => !f.startsWith('tooling/lint/'))
    .filter((f) => !f.startsWith('tooling/ci/') || JOURNEY_CI.includes(f))
    .filter((f) => statSync(join(ROOT, f)).size < 4e6)
    .map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]);
  const named = (h, texts = naming) =>
    texts.filter(([, t]) => new RegExp(`(^|[^A-Za-z0-9_-])${h.replace(/[.]/g, '\\.')}`).test(t)).map(([f]) => f);
  for (const h of helpers) {
    const by = named(h);
    if (by.length)
      assert.ok(
        STACK_HELPERS.includes(h),
        `${h} is named by ${by.slice(0, 3).join(', ')}: add it to STACK_HELPERS in tooling/ci/journey-touch.mjs`,
      );
  }
  const planted = [['tooling/scripts/x.mjs', "import '../../apps/customer/tests/real-app/venue-reads.mjs';"]];
  assert.deepEqual(named('venue-reads.mjs', planted), ['tooling/scripts/x.mjs']);
  for (const h of ['venue-reads.mjs', 'look-fixtures.mjs']) assert.equal(STACK_HELPERS.includes(h), false, h);
});

test("the repo's journey titles read from their files match the titles main's reports use, each declared once", () => {
  const files = journeyFiles(join(ROOT, JOURNEY_DIR));
  const read = files.map((f) => sourceTitles(readFileSync(join(ROOT, JOURNEY_DIR, f), 'utf8')));
  const readable = read.filter(Boolean);
  assert.ok(readable.length > files.length * 0.9, `${readable.length} of ${files.length} journey files have readable titles`);
  const all = readable.flat();
  const twice = [...new Set(all.filter((t, i) => all.indexOf(t) !== i))];
  assert.deepEqual(twice, [], 'these titles are declared twice across the journey files: give each test its own title');
  assert.ok(
    all.includes(
      "J-wallet-05 #8 watches the status: requested, held, broadcast, confirming and settled in plain words, settled only at the owner's depth, and a failure reads as a sentence",
    ),
  );
});
