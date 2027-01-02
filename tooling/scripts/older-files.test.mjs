import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { serveCustomer } from './local-test-site.mjs';
import { keepOlderFiles, olderFiles, printOf } from './older-files.mjs';
import { removedAtExit } from './temp-dir.test-util.mjs';

const HOUR = 3_600_000;
const START = 1_800_000_000_000;
const box = () => removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'older-files-')));
/** A long file that no packing makes small, with one line of its own. */
const script = (own) => {
  let seed = 7;
  const lines = Array.from({ length: 3000 }, () => ((seed = (seed * 48271) % 2147483647), `f(${seed.toString(36)});`));
  return lines.toSpliced(1500, 0, `g('${own}');`).join('\n');
};

/** A page that is updated as `swapBuild` does it. */
function page(root) {
  const at = (...p) => path.join(root, ...p);
  const update = (files, options) => {
    fs.mkdirSync(at('next', 'assets'), { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(at('next', 'assets', name), text);
    fs.writeFileSync(at('next', 'index.html'), 'page');
    const said = keepOlderFiles(at('older'), at('dist'), at('next'), options);
    fs.rmSync(at('dist'), { recursive: true, force: true });
    fs.renameSync(at('next'), at('dist'));
    return said;
  };
  return { at, update };
}

const ask = (port, name, headers = {}) =>
  new Promise((resolve, reject) =>
    http
      .get({ host: '127.0.0.1', port, path: `/assets/${name}`, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', reject),
  );
async function served(t, { at }) {
  // The server answers only to its own address, so it has to know its port before it listens.
  const port = await new Promise((resolve) => {
    const probe = http.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const server = serveCustomer(port, {
    label: 'Customer',
    origin: 'http://127.0.0.1',
    dist: () => ({ dir: at('dist'), error: null }),
    older: at('older'),
    headers: () => ({}),
  });
  t.after(() => new Promise((done) => server.close(done)));
  if (!server.listening) await new Promise((up) => server.once('listening', up));
  return port;
}

// Catches: a page that was left open over several updates and finds no room any more, although its files are only a few hours old.
test('a page that is still open finds its files after many updates', async (t) => {
  const beta = page(box());
  const port = await served(t, beta);
  beta.update({ 'room-aaaaaaaa.js': 'one', 'coin-cccccccc.js': 'the same in each' }, { now: START });
  for (let i = 1; i <= 30; i++)
    beta.update(
      { [`room-${String(i).padStart(8, '0')}.js`]: `${i}`, 'coin-cccccccc.js': 'the same in each' },
      { now: START + i * 4 * HOUR },
    );
  assert.equal(String((await ask(port, 'room-aaaaaaaa.js')).body), 'one');
  assert.equal(String((await ask(port, 'room-00000029.js')).body), '29');
  assert.equal(String((await ask(port, 'room-00000030.js')).body), '30');
  assert.equal(olderFiles(beta.at('older')).file('coin-cccccccc.js'), null, 'what is still served is no older file');
  assert.equal((await ask(port, 'room-never000.js')).status, 404);
  for (const way of ['..%2f..%2fdist%2findex.html', 'prints.json']) assert.equal((await ask(port, way)).status, 404, way);
});

test('older versions go after a week or beyond the room they are given, the oldest first', () => {
  const beta = page(box());
  const room = (i) => ({ [`room-0000000${i}.js`]: 'x'.repeat(1000) });
  for (let i = 0; i < 5; i++) beta.update(room(i), { now: START + i * HOUR });
  const older = olderFiles(beta.at('older'));
  const kept = () => [0, 1, 2, 3, 4, 5, 6].filter((i) => older.file(`room-0000000${i}.js`));
  assert.deepEqual(kept(), [0, 1, 2, 3]);
  assert.deepEqual(beta.update(room(5), { now: START + 5 * HOUR, bytes: 2500 }), { ended: 1, versions: 2 });
  assert.deepEqual(kept(), [3, 4]);
  beta.update(room(6), { now: START + 6 * HOUR + 7 * 24 * HOUR });
  assert.deepEqual(kept(), [5]);
});

// Catches: a busy day's updates filling the room in hours, so that a page open since the morning can't open its rooms (project-state#6205).
test('a big file is kept as what changed, and comes back exactly after many updates, also with its follower gone', async (t) => {
  const beta = page(box());
  const port = await served(t, beta);
  const name = (i) => `room-${String(i).padStart(8, '0')}.js`;
  const bytes = 2 * script('0').length;
  for (let i = 0; i <= 30; i++) beta.update({ [name(i)]: script(`${i}`) }, { now: START + i * HOUR, bytes });
  for (const i of [0, 17, 29, 30]) assert.equal(String((await ask(port, name(i))).body), script(`${i}`), `version ${i}`);
  const older = olderFiles(beta.at('older'));
  fs.writeFileSync(older.file(name(20)), 'spoiled');
  assert.equal((await ask(port, name(3))).status, 404, 'never a file that is not the one asked for');
  assert.equal(String((await ask(port, name(25))).body), script('25'));
});

test('an older file takes no second place on the disk', () => {
  const beta = page(box());
  beta.update({ 'room-aaaaaaaa.js': 'one' });
  const was = fs.statSync(beta.at('dist/assets/room-aaaaaaaa.js')).ino;
  beta.update({ 'room-bbbbbbbb.js': 'two' });
  assert.equal(fs.statSync(olderFiles(beta.at('older')).file('room-aaaaaaaa.js')).ino, was);
});

test('whoever comes back after an update gets only what changed, and the same file out of it', async (t) => {
  const beta = page(box());
  const port = await served(t, beta);
  const [one, two] = [script('one'), script('two')];
  beta.update({ 'start-aaaaaaaa.js': one });
  const first = await ask(port, 'start-aaaaaaaa.js', { 'accept-encoding': 'gzip, br, dcz' });
  assert.equal(first.headers['use-as-dictionary'], 'match="/assets/start-*.js"');
  beta.update({ 'start-bbbbbbbb.js': two });
  const has = { 'accept-encoding': 'gzip, br, zstd, dcb, dcz', 'available-dictionary': `:${printOf(one)}:` };
  for (const time of ['made now', 'kept']) {
    const got = await ask(port, 'start-bbbbbbbb.js', has);
    assert.equal(got.headers['content-encoding'], 'dcz', time);
    assert.ok(got.body.length < 200, `${got.body.length} bytes instead of ${first.body.length}`);
    assert.equal(got.body.subarray(0, 8).toString('hex'), '5e2a4d1820000000');
    assert.equal(got.body.subarray(8, 40).toString('base64'), printOf(one));
    assert.equal(String(zlib.zstdDecompressSync(got.body.subarray(40), { dictionary: Buffer.from(one) })), two);
    assert.match(got.headers['cache-control'], /^private/, 'no cache on the way hands it to somebody without the older file');
    assert.equal(got.headers.vary, 'Accept-Encoding, Available-Dictionary');
    assert.equal(got.headers['use-as-dictionary'], 'match="/assets/start-*.js"', 'the next update starts from this one');
  }
});

// Catches: a broken page. A browser can't read a difference that it didn't ask for, or one from another file than the one it has.
test('a browser that knows nothing of it, or has a wrong or missing older file, gets the whole file as before', async (t) => {
  const beta = page(box());
  const port = await served(t, beta);
  const [one, two] = [script('one'), script('two')];
  beta.update({ 'start-aaaaaaaa.js': one, 'desk-aaaaaaaa.js': script('desk') });
  beta.update({ 'start-bbbbbbbb.js': two });
  const print = `:${printOf(one)}:`;
  const all = { 'accept-encoding': 'gzip, br, zstd, dcb, dcz' };
  const whole = async (headers, why) => {
    const got = await ask(port, 'start-bbbbbbbb.js', headers);
    assert.equal(got.headers['content-encoding'], 'br', why);
    assert.equal(got.headers['cache-control'], 'public, max-age=31536000, immutable', why);
    assert.equal(String(zlib.brotliDecompressSync(got.body)), two, why);
  };
  await whole({ 'accept-encoding': 'gzip, br' }, 'Firefox and Safari');
  await whole({ 'accept-encoding': 'gzip, br', 'available-dictionary': print }, 'something on the way took dcz out');
  await whole(all, 'the first visit');
  await whole({ ...all, 'available-dictionary': `:${printOf('a file nobody here had')}:` }, 'a version older than those that are kept');
  await whole({ ...all, 'available-dictionary': 'nonsense' }, 'nonsense');
  fs.writeFileSync(olderFiles(beta.at('older')).file('start-aaaaaaaa.js'), 'spoiled');
  await whole({ ...all, 'available-dictionary': print }, 'an older file that broke on the disk');
  fs.rmSync(beta.at('older'), { recursive: true });
  await whole({ ...all, 'available-dictionary': print }, 'no older files at all');
  const plain = await ask(port, 'start-bbbbbbbb.js', { 'available-dictionary': print });
  assert.deepEqual([plain.headers['content-encoding'], String(plain.body)], [undefined, two], 'a reader without any packing');
});
