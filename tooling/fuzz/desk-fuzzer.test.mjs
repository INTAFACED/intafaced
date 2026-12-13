import assert from 'node:assert/strict';
import test from 'node:test';
import { generateActionPlan, parseFuzzArgs } from './desk-fuzzer.mjs';
import { evaluatePageInvariants, renderBombadilSpec } from './desk-invariants.mjs';

// Catches: NaN/undefined prices, horizontal layout overflow, uncaught JS exceptions, or frozen/blank screens slipping past the property-based UI fuzzer.
test('evaluatePageInvariants catches NaN prices, horizontal overflow, uncaught errors, and frozen UI', () => {
  const clean = evaluatePageInvariants({
    bodyText: 'Futures desk BTC-PERP Mark $98,420.50 Available 1,250.00 USDC',
    scrollWidth: 1440,
    innerWidth: 1440,
    rafDeltaMs: 16,
    uncaughtErrors: [],
  });
  assert.deepEqual(clean, []);

  const broken = evaluatePageInvariants({
    bodyText: 'BTC-PERP Price: NaN USDC',
    scrollWidth: 420,
    innerWidth: 390,
    rafDeltaMs: 2400,
    uncaughtErrors: ['pageerror: TypeError: Cannot read properties of undefined'],
  });
  const names = broken.map((v) => v.invariant).sort();
  assert.deepEqual(names, ['noFrozenUi', 'noHorizontalOverflow', 'noNaNOrUndefinedPrices', 'noUncaughtErrors']);
});

// Catches: non-deterministic action plans breaking seed-based bug reproduction or CLI flags failing to parse --steps/--seed/--routes.
test('generateActionPlan is deterministic for a given seed and parseFuzzArgs parses CLI options', () => {
  const a = generateActionPlan({ steps: 20, seed: 4242, routes: ['/trade/futures', '/trade'] });
  const b = generateActionPlan({ steps: 20, seed: 4242, routes: ['/trade/futures', '/trade'] });
  assert.equal(a.length, 20);
  assert.deepEqual(a, b);

  const opts = parseFuzzArgs(['--steps', '80', '--seed', '99', '--routes', '/trade,/fees', '--json']);
  assert.equal(opts.steps, 80);
  assert.equal(opts.seed, 99);
  assert.deepEqual(opts.routes, ['/trade', '/fees']);
  assert.equal(opts.json, true);
});

// Catches: generated Antithesis Bombadil spec drifting from the always/extract browser API.
test('renderBombadilSpec emits valid Bombadil browser temporal invariants', () => {
  const spec = renderBombadilSpec();
  assert.match(spec, /from "@antithesishq\/bombadil\/browser"/);
  assert.match(spec, /export const no_nan_or_undefined_prices = always/);
  assert.match(spec, /export const no_horizontal_overflow = always/);
});
