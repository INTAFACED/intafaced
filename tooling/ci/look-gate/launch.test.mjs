import test from 'node:test';
import assert from 'node:assert/strict';
import * as gate from './look-gate.mjs';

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
