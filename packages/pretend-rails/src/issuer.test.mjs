import { DatabaseSync } from 'node:sqlite';
import { printOrder } from './maker.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { randomBytes, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a lost answer, issuer restart, duplicates and contrary advice leave one statement', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'test-issuer-'));
  const key = randomBytes(32);
  const sign = (raw) => {
    const stamp = Math.floor(Date.now() / 1000);
    return (
      't=' +
      stamp +
      ',v1=' +
      createHmac('sha256', key)
        .update(stamp + '.' + raw)
        .digest('hex')
    );
  };
  const seen = [];
  const unavailable = new Set();
  const bank = createServer(async (req, res) => {
    let bytes = '';
    for await (const chunk of req) bytes += chunk;
    const stamp = req.headers['issuer-signature'].split(',')[0].slice(2);
    assert.equal(
      req.headers['issuer-signature'],
      't=' +
        stamp +
        ',v1=' +
        createHmac('sha256', key)
          .update(stamp + '.' + bytes)
          .digest('hex'),
    );
    const event = JSON.parse(bytes);
    seen.push(event);
    if (unavailable.has(event.id)) {
      res.writeHead(503).end();
      return;
    }
    res.end(JSON.stringify(event.is === 'ask' ? { approved: true } : { received: true }));
  });
  bank.listen(0, '127.0.0.1');
  await once(bank, 'listening');
  const path = join(dir, 'test-signing');
  writeFileSync(path, key, { mode: 0o600 });
  let issuer;
  const start = async () => {
    issuer = fork(new URL('./issuer.mjs', import.meta.url), [], {
      env: {
        APP_ENV: 'test',
        RAIL_ISSUER: 'stand-in',
        RAIL_MAKER: 'stand-in',
        RAIL_ISSUER_URL: 'http://127.0.0.1:0',
        RAIL_ISSUER_SECRET_FILE: path,
        TEST_CARD_BANK_URL: 'http://127.0.0.1:' + bank.address().port,
        TEST_ISSUER_FILE: join(dir, 'events.db'),
      },
    });
    // It only ends a start that never comes. A busy machine has taken more than ten seconds for one.
    const [msg] = await once(issuer, 'message', { signal: AbortSignal.timeout(60_000) });
    for (const suffix of ['', '-wal', '-shm']) {
      const info = statSync(join(dir, 'events.db' + suffix), { throwIfNoEntry: false });
      if (!suffix || info) assert.equal(info.mode & 0o077, 0);
    }
    return 'http://127.0.0.1:' + msg.port;
  };
  t.after(() => {
    issuer?.kill();
    bank.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let url = await start();
  assert.deepEqual(await (await fetch(url + '/health')).json(), { ok: true });
  const control = async (message) => {
    issuer.send(message);
    await once(issuer, 'message');
  };
  const ask = {
    id: 'A',
    card: 'sample',
    minor: '2000',
    currency: 'USD',
    is: 'ask',
    shop: { name: 'Cafe', category: '5812', country: 'GB', online: false },
  };
  const post = async (extra = {}) => {
    const body = JSON.stringify({ ...ask, ...extra });
    return fetch(url + '/events', { method: 'POST', body, headers: { 'issuer-signature': sign(body) } });
  };
  const get = async (path) => (await fetch(url + path, { headers: { 'issuer-signature': sign(path) } })).json();
  assert.equal((await fetch(url + '/statement?day=2000-01-01')).status, 401);
  const sample = async (action) => {
    const body = JSON.stringify({ is: 'sample', action, card: '11111111-1111-4111-8111-111111111111' });
    const result = await fetch(url + '/events', { method: 'POST', body, headers: { 'issuer-signature': sign(body) } });
    return (await result.json()).state;
  };
  assert.equal(await sample('order'), 'ordered');
  await control({ fault: 'drop', id: 'A' });
  await assert.rejects(post());
  const day = new Date(seen[0].at).toISOString().slice(0, 10);
  issuer.kill();
  await once(issuer, 'exit');
  url = await start();
  assert.equal(await sample('read'), 'ordered');
  assert.equal((await (await post()).json()).approved, true);
  assert.equal((await post({ minor: '2010' })).status, 409);
  assert.deepEqual(
    seen.map((e) => e.is),
    ['ask', 'advice'],
  );
  await control({ fault: 'late', id: 'B' });
  assert.equal((await (await post({ id: 'B' })).json()).approved, false);
  assert.equal(seen.at(-1).approved, false);
  await control({ fault: 'stand-in', id: 'C' });
  assert.equal((await (await post({ id: 'C' })).json()).source, 'stand-in');
  assert.equal(seen.at(-1).is, 'advice');
  await control({ fault: 'duplicate', id: 'D' });
  const clear = { is: 'cleared', id: 'D', ask: 'A', last: true, minor: '1800' };
  await Promise.all([post(clear), post(clear)]);
  assert.equal(seen.filter((x) => x.id === 'D').length, 2);
  await control({ advance: 86400000 });
  const receipt = (id) => get('/history?id=' + id);
  unavailable.add('E');
  assert.equal((await post({ id: 'E', is: 'refund', ask: 'A', minor: '200' })).status, 503);
  assert.equal((await receipt('E')).delivered, 0);
  unavailable.delete('E');
  await control({ recover: true });
  assert.equal(JSON.parse((await receipt('E')).result).received, true);
  assert.equal((await get('/statement?day=' + day)).events.length, 4);
  assert.notEqual((await get('/history?id=E')).day, day);

  assert.equal((await get('/history?id=D')).delivered, 1);
  assert.equal((await get('/history?id=E')).delivered, 1);
  unavailable.add('advice:F');
  await control({ fault: 'late', id: 'F' });
  assert.equal((await (await post({ id: 'F' })).json()).approved, false);
  assert.equal((await get('/history?id=F')).delivered, 0);
  unavailable.add('G');
  assert.equal((await post({ ...clear, id: 'G', ask: 'C' })).status, 503);
  issuer.kill();
  await once(issuer, 'exit');
  unavailable.clear();
  url = await start();
  await control({ recover: true });
  assert.equal(JSON.parse((await receipt('F')).advice).approved, false);
  assert.equal(JSON.parse((await receipt('G')).result).received, true);
  await post({ id: 'H' });
  await post({ ...clear, id: 'I', ask: 'H', last: false, minor: '500' });
  // At seven days a pending collection still owns its reservation. An
  // unrelated purchase with only a partial clearing expires normally.
  await post({ id: 'collect' });
  unavailable.add('queued');
  assert.equal((await post({ ...clear, id: 'queued', ask: 'collect' })).status, 503);
  await control({ advance: 7 * 86400000 });
  assert.equal((await receipt('queued')).delivered, 0);
  assert.equal(
    seen.some((x) => x.id === 'expire:collect'),
    false,
  );
  unavailable.delete('queued');
  await control({ recover: true });
  await control({ recover: true });
  assert.equal((await receipt('queued')).delivered, 1);
  assert.equal(
    seen.some((x) => x.id === 'expire:collect'),
    false,
  );
  assert.equal(seen.filter((x) => x.id === 'expire:H').length, 1);
  assert.equal(seen.filter((x) => x.id === 'expire:A' || x.id === 'expire:C').length, 0);

  unavailable.add('advice:J');
  await control({ fault: 'stand-in', id: 'J' });
  assert.equal((await (await post({ id: 'J', minor: '1170' })).json()).approved, true);
  const release = { is: 'released', ask: 'J', id: 'K', minor: '503' };
  assert.equal((await post(release)).status, 503);
  assert.equal((await receipt('K')).delivered, 0);
  assert.equal(
    seen.some((x) => x.id === 'K'),
    false,
  );
  unavailable.clear();
  await control({ recover: true });
  assert.equal((await receipt('J')).delivered, 1);
  assert.equal((await receipt('K')).delivered, 1);
  assert.equal((await post(release)).status, 200);
  assert.equal(seen.filter((x) => x.id === 'K').length, 1);

  const card = '11111111-1111-4111-8111-111111111111';
  const metal = async (action, proof) => {
    const body = JSON.stringify({ is: 'metal', card, action, proof });
    return fetch(url + '/events', { method: 'POST', body, headers: { 'issuer-signature': sign(body) } });
  };
  const tap = { id: 'steel', card, medium: 'metal' };
  assert.equal((await post(tap)).status, 409);
  await control({ fault: 'fail', id: card });
  assert.equal((await metal('metalOrder')).status, 503);
  await control({ fault: 'drop', id: card });
  await assert.rejects(metal('metalOrder'));
  assert.equal((await (await metal('metalRead')).json()).state, 'making');
  await control({ advance: 11000 });
  assert.equal((await (await metal('metalOrder')).json()).state, 'delivered');
  assert.equal((await post(tap)).status, 409);
  await control({ fault: 'duplicate', id: card });
  const printer = new DatabaseSync(join(dir, 'events.db'), { readOnly: true });
  const proof = printOrder(printer, key, card);
  assert.ok(proof);
  assert.equal(printOrder(printer, key, '22222222-2222-4222-8222-222222222222'), null);
  const response = await (await metal('metalActivate', proof)).json();
  assert.equal(response.state, 'active');
  assert.equal(printOrder(printer, key, card), null);
  printer.close();
  assert.equal(JSON.stringify(response).includes(proof), false);
  assert.equal((await post(tap)).status, 200);
  assert.equal((await post(tap)).status, 200);
  assert.equal(seen.filter((x) => x.id === 'steel').length, 1);
  assert.equal(JSON.stringify(await receipt('steel')).includes(proof), false);

  const buy = async (id) => {
    const pass = { id, medium: 'pass', shop: { ...ask.shop, name: 'Station Books', category: '5942' }, minor: '1265' };
    assert.equal((await post(pass)).status, 200);
    return { is: 'cleared', id: 'paid-' + id, ask: id, last: true, minor: pass.minor };
  };
  const first = await buy('book');
  await control({ fault: 'late', id: first.id });
  assert.equal((await post(first)).status, 503);
  assert.equal((await post({ ...first, minor: '1264' })).status, 503);
  await control({ fault: 'drop', id: first.id });
  await assert.rejects(post(first));
  assert.equal((await post(first)).status, 200);
  assert.equal(seen.filter((x) => x.id === first.id && x.is === 'cleared').length, 1);
  const back = { id: 'return-book', ask: 'book', minor: '1265', is: 'refund' };
  assert.equal((await post(back)).status, 200);
  assert.equal((await post(back)).status, 200);
  assert.equal(seen.filter((x) => x.id === back.id).length, 1);
  for (const fault of ['reject', 'empty']) {
    const no = await buy('shop-' + fault);
    await control({ fault, id: no.id });
    assert.equal((await post(no)).status, 200);
    assert.equal((await post(no)).status, 200);
    assert.deepEqual(
      seen.filter((x) => x.id === no.id).map((x) => x.is),
      ['released'],
    );
  }
});
