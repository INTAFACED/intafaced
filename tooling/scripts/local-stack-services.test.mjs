// The settings every service in tooling/scripts/local-stack-services/ starts with. A push that changes one of those files
// runs this test first (pre-push-changed.mjs toolingTestsOf); local-test-stack.test.mjs takes a minute and runs on CI only.
// node --test tooling/scripts/local-stack-services.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localTestServiceEnvs } from './local-test-stack.mjs';

// The stack's one custody switch (#11019): LOCAL_STACK_CUSTODY_LAYER=off on a start runs every carrier off together, as
// the launch build does (the beta); unset keeps them on; any other value refuses by name.
test('LOCAL_STACK_CUSTODY_LAYER=off starts every custody carrier off together', () => {
  const before = process.env.LOCAL_STACK_CUSTODY_LAYER;
  const carried = () =>
    Object.fromEntries(
      localTestServiceEnvs()
        .filter((s) => 'LEDGER_CUSTODY_LAYER' in s.env)
        .map((s) => [s.name, s.env.LEDGER_CUSTODY_LAYER]),
    );
  try {
    delete process.env.LOCAL_STACK_CUSTODY_LAYER;
    const on = carried();
    assert.deepEqual(
      Object.keys(on).sort(),
      ['bank', 'ledger', 'matching', 'p2p', 'pay', 'support', 'trade'],
      'the services that carry the custody switch: add one here only when it must follow the switch',
    );
    for (const [name, value] of Object.entries(on)) assert.equal(value, 'on', `${name} unset`);
    process.env.LOCAL_STACK_CUSTODY_LAYER = 'off';
    for (const [name, value] of Object.entries(carried())) assert.equal(value, 'off', `${name} with LOCAL_STACK_CUSTODY_LAYER=off`);
    process.env.LOCAL_STACK_CUSTODY_LAYER = 'OFF';
    assert.throws(localTestServiceEnvs, /LOCAL_STACK_CUSTODY_LAYER is "OFF"/);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_CUSTODY_LAYER;
    else process.env.LOCAL_STACK_CUSTODY_LAYER = before;
  }
});
