import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { sitAll } from '../exam/questions.mjs';
import { sampleCodes } from '../shops.mjs';
import { connection } from './core.mjs';
import { format as snap, PATHS } from './formats/snap.mjs';
import { onlyHere, read, Unknown, unitsOf } from './line.mjs';
import { KINDS, open, WAYS } from './sit.mjs';

async function sits(t, ...how) {
  const folder = mkdtempSync(join(tmpdir(), 'partner-connection-'));
  const partner = await open(folder, ...how);
  t.after(async () => {
    await partner.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return sitAll(partner);
}
const wrong = (said) => said.flatMap((one, n) => (one.isRight === false ? [n + 1] : []));

describe('a partner connection sits the exam', { concurrency: 4 }, () => {
  for (const kind of KINDS)
    test(`${kind} passes, with every question that is its job`, async (t) => {
      const said = await sits(t, kind);
      assert.ok(
        said.every((one) => one.isRight === true || one.isJob === false),
        JSON.stringify(said),
      );
      assert.equal(said.filter((one) => one.isRight).length, { token: 13, plain: 13, 'from-guest': 15, snap: 14 }[kind]);
    });

  // Each has to fail, and where its fault lies.
  const fails = {
    lost: [['token', 'plain', 'snap'], 1, /it says “stopped” about a payment whose answer got lost/],
    resends: [['token', 'plain', 'snap'], 1, /have left it for a payment of .*: not once/],
    tomorrow: [['snap'], 2, /Rp 128,406 have left it for a payment of Rp 64,203/],
    nothing: [['from-guest'], 14, /the dollars are on their way back, and it says “stopped”/],
    silent: [['from-guest'], 15, /the shop wasn’t paid, and it says “arrived”/],
    swapped: [['from-guest'], 1, /isn’t signed by the partner for this payment/],
    keeps: [['from-guest'], 16, /the dollars are on their way back, and it says “accepted”/],
    fee: [['token'], 1, /its price for Rp 97,501 was 5\.28 USDT, and it took 5\.58/],
  };
  assert.deepEqual(Object.keys(fails).sort(), Object.keys(WAYS).sort());
  for (const [way, [kinds, question, why]] of Object.entries(fails))
    for (const kind of kinds)
      test(`${kind} fails when it ${WAYS[way].about}`, async (t) => {
        const said = await sits(t, kind, way);
        assert.ok(wrong(said).includes(question), JSON.stringify(said));
        assert.match(said[question - 1].why, why);
      });
});

test('it talks to nobody but a stand-in on this computer', () => {
  assert.equal(onlyHere('http://127.0.0.1:4100/'), 'http://127.0.0.1:4100');
  for (const origin of [
    'https://api.example.com/',
    'http://127.0.0.1/',
    'https://127.0.0.1:4100/',
    'http://127.0.0.1@example.com/',
    'http://127.0.0.1.example.com:80/',
    'http://localhost:4100/',
  ])
    assert.throws(() => onlyHere(origin), /switched off/, origin);
});

test('an amount keeps every digit, and one that doesn’t fit is no amount', () => {
  assert.equal(read('{"a":12345678901234567.890123}').a, '12345678901234567.890123');
  assert.equal(unitsOf('5.270325', 6), 5_270_325n);
  assert.equal(unitsOf('5.2703250', 6), 5_270_325n);
  for (const text of ['5.2703251', '1e3', '', '.5', '1,000', ' 1']) assert.throws(() => unitsOf(text, 6), Unknown, text);
});

test('it stops between writing a payment down and hearing of it, and then only asks', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'partner-crash-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent = [];
  let knows = false;
  const format = {
    unit: 'IDR',
    places: 0,
    facts: { doubtMs: 20_000 },
    price: async (minor) => ({ units: BigInt(minor), perDollar: '18500' }),
    shop: async () => ({ name: 'Warung Dua', minor: null }),
    balance: async () => 50_000_000n,
    added: async () => [],
    pay: (order) => (sent.push(order.ref), new Promise(() => {})),
    ask: async () => (knows ? { state: 'paid', units: 20_000n, theirs: 'P1' } : { state: 'missing' }),
  };
  const start = () => {
    const db = new DatabaseSync(join(folder, 'journal.sqlite'));
    return { db, ...connection({ db, format, clock: Date.now, samples: sampleCodes }) };
  };
  const first = start();
  const code = sampleCodes().find((one) => one.minor === null).code;
  const { token } = await first.request({ op: 'shop', code });
  const { debit } = await first.request({ op: 'quote', token, minor: '20000' });
  const payment = { op: 'submit', ref: 'a-1', code, token, minor: '20000', currency: 'IDR', debit, fee: '0' };
  assert.equal((await first.request(payment)).state, 'accepted');
  first.db.close();

  const again = start();
  t.after(() => again.db.close());
  for (const q of [payment, { op: 'lookup', ref: 'a-1' }, { op: 'cancel', ref: 'a-1' }])
    assert.equal((await again.request(q)).state, 'accepted', 'without lateMs, "it doesn’t have it" is no answer');
  knows = true;
  assert.equal((await again.request({ op: 'lookup', ref: 'a-1' })).state, 'arrived');
  assert.deepEqual(sent, ['a-1']);
});

// Catches: a refund that the partner took and hasn't finished, written down as refused. The shop would give the same rupiah back again.
test('a refund is done or refused only when the partner says so, and until then it is looked for', async (t) => {
  let says = 200;
  const listed = [];
  const server = createServer((q, reply) => {
    q.resume();
    const { pathname } = new URL(q.url, 'http://127.0.0.1');
    const body = {
      [PATHS.token]: { accessToken: 'TEST', expiresIn: '900' },
      [PATHS.history]: { detailData: listed },
    }[pathname];
    reply.writeHead(body ? 200 : says, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => server.close());
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const { till } = snap({
    origin: `http://127.0.0.1:${server.address().port}/`,
    clock: Date.now,
    rate: async () => 18_500n,
    keys: { client: 'TEST', secret: 'TEST', privateKey, channel: '1', account: '1' },
    terms: { doubtMs: 20_000 },
  });
  const one = { ref: 'r-1', minor: '20000', day: '2027-01-02', n: 1, at: Date.now(), of: { theirs: '["a","b"]', merchant: 'm' } };
  assert.equal(await till.refund(one), 'done');
  for (says of [202, 409, 500]) await assert.rejects(till.refund(one), Unknown, `${says}`);
  for (says of [400, 403, 404]) assert.equal(await till.refund(one), 'refused', `${says}`);
  assert.equal(await till.refunded(one), 'missing');
  listed.push({ type: 'REFUND', partnerReferenceNo: 'r-1' });
  assert.equal(await till.refunded(one), 'done');
});
