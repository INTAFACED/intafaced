import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { testVenueEnv } from './local-test-stack.mjs';
import { practiceWalletCheck } from './local-test-venue.mjs';

const [ordinary, walker, outside, wrongProvider, inconsistent] = ['aB', 'bC', 'cD', 'dE', 'eF'].map((s) => '0x' + s.repeat(20));
const atTestProvider = async (address) => address === walker;

test('only a practice stack with the account provider requests the extra wallet check', () => {
  const venue = (kind, provider) => testVenueEnv({ kind, hl: {}, env: { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: provider } });
  for (const kind of ['practice', 'practice-test']) {
    assert.equal(venue(kind, 'turnkey').LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, 'turnkey');
    assert.equal(venue(kind, 'test').LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, undefined);
  }
  for (const kind of ['sim', 'hl-testnet', 'hl-recorded'])
    assert.equal(venue(kind, 'turnkey').LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, undefined);
});

// Catches: a switch that stands on the beta's list and never reaches the exchange that lends, or that says so to one that can't.
test('only the practice exchange is told that it lends, and only where the switch is on', () => {
  const lends = (kind, env) => testVenueEnv({ kind, hl: {}, env }).PRACTICE_VENUE_LENDS;
  for (const kind of ['practice', 'practice-test']) {
    assert.equal(lends(kind, { PRACTICE_VENUE_LENDS: 'on' }), 'on');
    for (const off of [{}, { PRACTICE_VENUE_LENDS: '' }, { PRACTICE_VENUE_LENDS: 'off' }]) assert.equal(lends(kind, off), undefined);
  }
  for (const kind of ['sim', 'hl-testnet', 'hl-recorded']) assert.equal(lends(kind, { PRACTICE_VENUE_LENDS: 'on' }), undefined);
});

test('practice covers the confirmed account wallet and the TEST wallet, never a pasted address', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("ATTACH ':memory:' AS protocol; CREATE TABLE protocol.embedded_wallets (provider TEXT, test INTEGER, address TEXT)");
  const insert = db.prepare('INSERT INTO protocol.embedded_wallets VALUES (?, ?, ?)');
  insert.run('turnkey', 0, ordinary);
  insert.run('test', 1, wrongProvider);
  insert.run('turnkey', 1, inconsistent);
  const eligible = practiceWalletCheck((parts, address) => {
    const row = db.prepare(parts.join('?')).get(address);
    return [{ known: row.known === 1 }];
  }, atTestProvider);
  assert.equal(await eligible(ordinary.toLowerCase()), true);
  assert.equal(await eligible(walker), true);
  for (const address of [outside, wrongProvider, inconsistent, '', null]) assert.equal(await eligible(address), false);
  assert.equal(await practiceWalletCheck(null, atTestProvider)(ordinary), false);
});

test('an unavailable account lookup leaves the receipt retryable without leaking the failure or caching a miss', async () => {
  let attempts = 0;
  const eligible = practiceWalletCheck(async () => {
    attempts++;
    if (attempts === 1) throw new Error('private database detail');
    if (attempts === 2) return [{ known: 'false' }];
    return [{ known: true }];
  }, atTestProvider);
  assert.equal(await eligible(walker), true);
  assert.equal(attempts, 0);
  for (let i = 0; i < 2; i++) await assert.rejects(eligible(ordinary), { message: 'TEST account wallet lookup unavailable' });
  assert.equal(await eligible(ordinary), true);
  assert.equal(attempts, 3);
});
