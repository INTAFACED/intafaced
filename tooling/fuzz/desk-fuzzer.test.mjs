import assert from 'node:assert/strict';
import test from 'node:test';
import { generateActionPlan, parseFuzzArgs } from './desk-fuzzer.mjs';
import { evaluatePageInvariants, renderBombadilSpec, violationDedupKey } from './desk-invariants.mjs';
import { planFuzzIssues } from './report-fuzz-issues.mjs';

// Catches: NaN/undefined prices, horizontal layout overflow, uncaught JS exceptions, broken visible images, or frozen/blank screens slipping past the property-based UI fuzzer.
test('evaluatePageInvariants catches NaN prices, horizontal overflow, uncaught errors, broken images, and frozen UI', () => {
  const clean = evaluatePageInvariants({
    bodyText: 'Futures desk BTC-PERP Mark $98,420.50 Available 1,250.00 USDC',
    scrollWidth: 1440,
    innerWidth: 1440,
    rafDeltaMs: 16,
    uncaughtErrors: [],
    brokenImages: [],
  });
  assert.deepEqual(clean, []);

  const broken = evaluatePageInvariants({
    bodyText: 'BTC-PERP Price: NaN USDC',
    scrollWidth: 420,
    innerWidth: 390,
    rafDeltaMs: 2400,
    uncaughtErrors: ['pageerror: TypeError: Cannot read properties of undefined'],
    brokenImages: ['/assets/broken.png'],
  });
  const names = broken.map((v) => v.invariant).sort();
  assert.deepEqual(names, ['noBrokenImages', 'noFrozenUi', 'noHorizontalOverflow', 'noNaNOrUndefinedPrices', 'noUncaughtErrors']);
});

// Catches: non-deterministic action plans breaking seed-based bug reproduction or CLI flags failing to parse --steps/--duration-sec/--seed/--routes.
test('generateActionPlan is deterministic for a given seed and parseFuzzArgs parses CLI options', () => {
  const a = generateActionPlan({ steps: 20, seed: 4242, routes: ['/trade/futures', '/trade'] });
  const b = generateActionPlan({ steps: 20, seed: 4242, routes: ['/trade/futures', '/trade'] });
  assert.equal(a.length, 20);
  assert.deepEqual(a, b);

  const opts = parseFuzzArgs(['--steps', '80', '--duration-sec', '300', '--seed', '99', '--routes', '/trade,/fees', '--json']);
  assert.equal(opts.steps, 80);
  assert.equal(opts.durationSec, 300);
  assert.equal(opts.seed, 99);
  assert.deepEqual(opts.routes, ['/trade', '/fees']);
  assert.equal(opts.json, true);
});

// Catches: nightly fuzz-to-issue reporter filing duplicate GitHub bug issues for the same route/viewport/invariant violation.
test('planFuzzIssues deduplicates repeated violations and skips violations already tracked by open bug issues', () => {
  const v1 = {
    seed: 20261213,
    step: 14,
    url: 'http://127.0.0.1:14701/trade/futures',
    viewport: '390x844',
    action: 'type "NaN" into Price',
    invariants: [{ invariant: 'noHorizontalOverflow', detail: 'scrollWidth=420px > innerWidth=390px' }],
    minimalTrace: [{ step: 14, viewport: '390x844', url: '/trade/futures', action: 'type "NaN"' }],
  };
  const v2 = { ...v1, step: 29 };
  const key = violationDedupKey(v1);
  assert.equal(key, 'noHorizontalOverflow:/trade/futures:390x844');

  const firstPass = planFuzzIssues({ violations: [v1, v2] }, []);
  assert.equal(firstPass.length, 1);
  assert.equal(firstPass[0].key, key);
  assert.match(firstPass[0].body, /pnpm fuzz:desk --seed 20261213/);

  const secondPass = planFuzzIssues({ violations: [v1, v2] }, [firstPass[0].body]);
  assert.equal(secondPass.length, 0);
});

// Catches: generated Antithesis Bombadil spec drifting from the always/extract browser API.
test('renderBombadilSpec emits valid Bombadil browser temporal invariants', () => {
  const spec = renderBombadilSpec();
  assert.match(spec, /from "@antithesishq\/bombadil\/browser"/);
  assert.match(spec, /export const no_nan_or_undefined_prices = always/);
  assert.match(spec, /export const no_horizontal_overflow = always/);
});
