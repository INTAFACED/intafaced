// The hosted beta's update round builds at a builder's CPU weight, not the beta unit's 1000 (#12926): its stack sets the
// switch build-scope.mjs reads (build-scope.test.mjs: what the switch does). It imports only the beta's stack settings,
// so it runs, and fails, on the code before the fix too.
import assert from 'node:assert/strict';
import test from 'node:test';
import { betaPaths, stackEnv } from './beta-host.mjs';

const SWITCH = 'LOCAL_STACK_BUILD_SCOPE';

test("the beta's stack sets the switch; no other stack does", () => {
  assert.equal(stackEnv(betaPaths('/home/x'), {})[SWITCH], 'low');
  assert.equal(stackEnv(betaPaths('/home/x'), { [SWITCH]: 'other' })[SWITCH], 'low');
});
