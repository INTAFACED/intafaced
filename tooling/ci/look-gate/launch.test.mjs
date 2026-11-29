// The look gate's browser draws a 2D canvas the same way on every run (#11479). With the canvas on the GPU path, the
// chart's dotted last-price line where it crosses the candles' tops came out up to 4 levels apart between two runs of
// one build (/charts on main, 8 pixels; 13 of 14 phone shots in a local loop); drawn in software, 0 of 28, and the same
// picture as before, so no baseline moves.
// Run: node --test tooling/ci/look-gate/launch.test.mjs (also by the tooling-tests gate).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as gate from './look-gate.mjs';

/** A stand-in for Playwright's chromium that keeps what it was asked to launch with. */
function recorder() {
  const asked = [];
  return { asked, chromium: { launch: async (options) => (asked.push(options), { options }) } };
}

test('the gate launches its browser with the 2D canvas drawn in software', async () => {
  assert.equal(typeof gate.launchBrowser, 'function', 'the gate starts its browser through launchBrowser');
  const r = recorder();
  await gate.launchBrowser(r.chromium, {});
  assert.equal(r.asked.length, 1);
  assert.ok(r.asked[0].args.includes('--disable-accelerated-2d-canvas'));
  assert.equal(r.asked[0].executablePath, undefined);
});

test('a machine Chromium is still honoured, and draws in software too', async () => {
  assert.equal(typeof gate.launchBrowser, 'function', 'the gate starts its browser through launchBrowser');
  const r = recorder();
  await gate.launchBrowser(r.chromium, { LOOK_GATE_CHROMIUM: '/usr/bin/chromium' });
  assert.equal(r.asked[0].executablePath, '/usr/bin/chromium');
  assert.ok(r.asked[0].args.includes('--disable-accelerated-2d-canvas'));
});
