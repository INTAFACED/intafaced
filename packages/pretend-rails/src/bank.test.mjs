import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('bank keeps its own reference, name match, clock, statement and return after a lost answer and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bank-test-'));
  const file = join(dir, 'sign');
  const key = randomBytes(32);
  writeFileSync(file, key, { mode: 0o600 });
  let child, url;
  t.after(() => {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  async function start() {
    child = fork(new URL('./bank.mjs', import.meta.url), [], {
      env: {
        APP_ENV: 'test',
        RAIL_BANK: 'stand-in',
        RAIL_BANK_URL: 'http://127.0.0.1:0',
        RAIL_BANK_SECRET_FILE: file,
        TEST_BANK_FILE: join(dir, 'book.sqlite'),
      },
    });
    const [ready] = await once(child, 'message');
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const info = statSync(join(dir, 'book.sqlite' + suffix), { throwIfNoEntry: false });
      if (!suffix || info) assert.equal(info.mode & 0o077, 0);
    }
    url = 'http://127.0.0.1:' + ready.port + '/bank';
  }
  const control = async (q) => {
    child.send(q);
    await once(child, 'message');
  };
  const sign = (s) => createHmac('sha256', key).update(s).digest('hex');
  const ask = async (q) => {
    const body = JSON.stringify(q),
      stamp = Math.floor(Date.now() / 1000);
    const auth = stamp + '.' + sign(stamp + '.' + body);
    const res = await fetch(url, { method: 'POST', headers: { 'bank-signature': auth }, body });
    if (res.status === 400) return null;
    assert.equal(res.status, 200);
    const { body: raw, signature } = await res.json();
    assert.equal(signature, sign('reply.' + auth + '.' + raw));
    return JSON.parse(raw);
  };
  await start();
  assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401);
  const { accounts } = await ask({ op: 'directory' });
  const terms = [];
  for (const profile of accounts) {
    const valid = { op: 'verify', ...profile };
    assert.deepEqual(await ask({ ...valid, name: 'Somebody else' }), { match: 'different' });
    assert.deepEqual(await ask({ ...valid, account: '123' }), { match: 'unknown' });
    const result = await ask(valid);
    assert.equal(result.match, 'exact');
    const quoted = await ask({ op: 'quote', token: result.token, minor: '1001' });
    assert.equal(quoted.currency, profile.currency);
    terms.push({ ...quoted, op: 'submit', ref: 'rent-' + result.token });
  }
  const cancelled = { ...terms[0], ref: 'cancel-before-submit' };
  assert.equal((await ask({ op: 'cancel', ref: cancelled.ref })).state, 'cancelled');
  terms[1].reference = 'GB-105';
  assert.equal((await ask(terms[1])).reference, 'GB-105');
  assert.equal((await ask({ ...terms[1], reference: 'GB-106' })).state, 'conflict');
  assert.equal(terms[1].debit, '1252');
  assert.equal(await ask({ ...terms[1], debit: '10' }), null);
  const returned = terms.find((q) => q.token === 'returned');
  await control({ drop: returned.ref });
  await assert.rejects(ask(returned));
  child.kill();
  await once(child, 'exit');
  await start();
  assert.equal((await ask(cancelled)).state, 'cancelled');
  assert.equal((await ask({ op: 'cancel', ref: returned.ref })).state, 'accepted');
  assert.equal((await ask({ op: 'lookup', ref: returned.ref })).state, 'accepted');
  assert.equal((await ask({ ...terms[0], ref: returned.ref })).state, 'conflict');
  for (const term of terms) assert.equal((await ask(term)).state, 'accepted');
  await control({ advance: 11000 });
  assert.equal((await ask(terms[0])).state, 'on_way');
  await control({ advance: 20000 });
  assert.equal((await ask(terms[1])).state, 'arrived');
  await control({ advance: 3 * 86400000 });
  const statement = await ask({ op: 'statement' });
  assert.equal(statement.transfers.length, terms.length);
  assert.deepEqual(
    (await ask(returned)).events.map((e) => e.state),
    ['accepted', 'on_way', 'arrived', 'returned'],
  );
  assert.deepEqual(
    (await ask(terms.at(-1))).events.map((e) => e.state),
    ['accepted', 'stopped'],
  );
  assert.deepEqual(await ask({ op: 'statement' }), statement);
});
