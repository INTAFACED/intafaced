// The re-trust step's guard (intafaced#6419): never on a stack people reach on a public name, once per state folder.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as retrust from './local-test-retrust.mjs';

const { retrustOldTestAccountsSql } = retrust;
/** The guard, read off the module so that on the code before it this file loads and fails by its own assert. */
function retrustDecision(input) {
  assert.equal(typeof retrust.retrustDecision, 'function', 'the re-trust step has a guard for the beta and for restarts');
  return retrust.retrustDecision(input);
}

test('the hosted beta never re-trusts the public TEST browser key, whether or not the folder ran it', () => {
  assert.equal(retrustDecision({ publicOrigin: 'https://beta.example.com', durable: false, done: false }), 'public');
  assert.equal(retrustDecision({ publicOrigin: null, durable: true, done: false }), 'public');
  assert.equal(retrustDecision({ publicOrigin: 'https://beta.example.com', durable: true, done: true }), 'public');
});

test('a local folder runs the step once: later starts and restarts trust nobody', () => {
  assert.equal(retrustDecision({ publicOrigin: null, durable: false, done: false }), 'run');
  assert.equal(retrustDecision({ publicOrigin: null, durable: false, done: true }), 'done');
});

test('the statement refuses a key or schema it could not quote safely', () => {
  assert.throws(() => retrustOldTestAccountsSql("x'; DROP TABLE users; --"), /not a device key/);
  assert.throws(() => retrustOldTestAccountsSql('LOCAL-TEST-journey-browser-device-key', 'identity"; --'), /not a schema name/);
  assert.match(
    retrustOldTestAccountsSql('LOCAL-TEST-journey-browser-device-key'),
    /WHERE NOT EXISTS \(SELECT 1 FROM "identity"\.trusted_devices d WHERE d\.user_id = u\.id\)/,
  );
});
