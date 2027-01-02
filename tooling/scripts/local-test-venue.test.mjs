import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { testRealMarket } from './local-test-real-market.mjs';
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

// Catches: the beta's exchange leaving the parts of an order without the stop it sets there by itself.
test('only the exchange on made-up prices is told to leave the parts of an order to our service', () => {
  const like = (kind, env) => testVenueEnv({ kind, hl: {}, env }).TEST_VENUE_LIKE_REAL;
  assert.equal(like('practice-test', { TEST_VENUE_LIKE_REAL: 'on' }), 'on');
  assert.equal(like('practice-test', {}), undefined);
  for (const kind of ['practice', 'sim', 'hl-testnet', 'hl-recorded']) assert.equal(like(kind, { TEST_VENUE_LIKE_REAL: 'on' }), undefined);
});

test('somebody who trades at one price of the made-up market is heard there, and its price stays', async (t) => {
  const market = testRealMarket();
  t.after(market.stop);
  const heard = [];
  const socket = market.reader.connect();
  socket.onmessage = ({ data }) => heard.push(JSON.parse(data));
  socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } }));
  assert.equal(market.tradeAt('BTC-PERP', { side: 'sell', price: '58000', amount: '0.01' }), true);
  for (const wrong of [
    { side: 'x', price: '1', amount: '1' },
    { side: 'buy', price: '0', amount: '1' },
  ])
    assert.equal(market.tradeAt('BTC-PERP', wrong), false);
  await new Promise((done) => setImmediate(() => setImmediate(done)));
  const [row] = heard.find((one) => one.channel === 'trades').data;
  assert.deepEqual([row.side, row.px, row.sz], ['A', '58000', '0.01']);
  const [, ctxs] = JSON.parse(await (await market.reader.fetch('', { body: '{"type":"metaAndAssetCtxs","dex":""}' })).text());
  assert.equal(ctxs[0].markPx, '60000');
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
