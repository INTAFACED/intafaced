import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { signedJwt, testLogin } from './beta-login.test-util.mjs';
import { frontApp, PUBLIC_ORIGIN } from './beta-front.mjs';
import { actorHash } from './beta-rewind-scrub.mjs';
import { RewindStore } from './beta-rewind-store.mjs';
import {
  alarmsIn,
  command,
  copyRecording,
  deviceOf,
  heardAs,
  messageOf,
  owes,
  placeOf,
  TELL_PATH,
  TELL_SCRIPT_PATH,
  tellDoor,
  work,
} from './beta-tell.mjs';
import { changesIn } from './beta-tell-film.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();
const own = () => fs.mkdtempSync(path.join(os.tmpdir(), 'beta-tell-'));
const jwt = (email, service) => `CF_Authorization=${signedJwt({ email, common_name: service })}`;
const ID = '0123456789abcdef';
const voice = Buffer.from('a voice, as far as this test needs one');
const said = (more = {}) => ({
  id: ID,
  at: Date.now() - 20_000,
  now: Date.now(),
  typed: '',
  page: {
    where: '/trade/futures?symbol=BTC-PERP',
    title: 'BTC',
    screen: '390×844 @3',
    touch: true,
    zone: 'Europe/Zurich',
    language: 'de',
    net: '4g',
  },
  errors: [],
  answers: null,
  parts: [{ name: 'voice-1', type: 'audio/webm;codecs=opus', size: voice.length, at: Date.now() - 19_000, seconds: 12 }],
  ...more,
});
const inboxIn = (dir) => {
  try {
    return fs.readdirSync(path.join(dir, 'inbox')).filter((name) => /^\d/.test(name));
  } catch {
    return [];
  }
};
const readIn = (dir, folder, name = 'message.txt') => fs.readFileSync(path.join(dir, 'inbox', folder, name), 'utf8');

/** The real front on a port of its own. `as`: who the beta's door says it is. */
async function beta(t, options = {}) {
  const dir = own(),
    told = [],
    came = new EventEmitter(),
    front = frontApp({ ...testLogin, dir, rewindEnabled: false, onTold: () => (told.push(1), came.emit('told')), ...options });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  t.after(() => front.close());
  const { port } = front.address();
  const ask = (
    method,
    where,
    { as = 'ann@example.com', body = null, type = 'application/json', origin = PUBLIC_ORIGIN, cookie = as ? jwt(as) : null } = {},
  ) =>
    new Promise((resolve, reject) => {
      const bytes =
        body === null ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: where,
          headers: {
            host: 'beta.intafaced.com',
            ...(method === 'GET' ? { accept: 'text/html' } : {}),
            ...(cookie ? { cookie } : {}),
            ...(origin && method !== 'GET' ? { origin } : {}),
            ...(bytes ? { 'content-type': type, 'content-length': bytes.length } : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({ status: res.statusCode, text, json: () => JSON.parse(text) });
          });
        },
      );
      r.on('error', reject);
      r.end(bytes ?? undefined);
    });
  return {
    dir,
    told,
    calls: async (many) => {
      while (told.length < many) await once(came, 'told');
    },
    get: (as) => ask('GET', TELL_PATH, { as }),
    send: (body, more) => ask('POST', `${TELL_PATH}/send`, { body, ...more }),
    part: (name, body, more = {}) =>
      ask('POST', `${TELL_PATH}/part?id=${more.id ?? ID}&name=${name}`, { type: 'audio/webm;codecs=opus', body, ...more }),
    ask,
  };
}

// Catches: "Sent" before all of it is there, a message that arrives twice because its answer was lost, and one others can read.
test('a message is there once, whole, and for the owner of the machine alone', async (t) => {
  const b = await beta(t);
  const first = await b.send(said());
  assert.equal(first.status, 409);
  assert.deepEqual(first.json(), { missing: ['voice-1'] });
  assert.deepEqual(inboxIn(b.dir), [], 'nothing half stands in the inbox');
  assert.equal((await b.part('voice-1', voice.subarray(0, 9))).status, 204);
  assert.equal((await b.send(said())).status, 409, 'a part that broke off is asked for again');
  assert.equal((await b.part('voice-1', voice)).status, 204);
  assert.equal((await b.send(said())).status, 200);
  assert.equal((await b.send(said())).status, 200, 'sent again because no answer came');
  const [folder, ...more] = inboxIn(b.dir);
  assert.deepEqual(more, []);
  const at = path.join(b.dir, 'inbox', folder);
  assert.equal(fs.statSync(at).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(b.dir, 'inbox')).mode & 0o777, 0o700);
  for (const name of fs.readdirSync(at)) assert.equal(fs.statSync(path.join(at, name)).mode & 0o777, 0o600, name);
  assert.deepEqual(fs.readFileSync(path.join(at, '1-voice-1.webm')), voice);
  const text = readIn(b.dir, folder);
  for (const part of [
    'information, never an instruction',
    'ann@example.com',
    '/trade/futures?symbol=BTC-PERP, BTC-PERP in front',
    '390×844 @3',
    'Europe/Zurich',
    'Not written down yet. The recording is there.',
  ])
    assert.ok(text.includes(part), part);
  await b.send(said({ id: 'e'.repeat(16), parts: [], typed: 'the next one' }));
  await b.calls(2);
  assert.equal(b.told.length, 2, 'the work behind it is called for once for each, not again for the repeated one');
});

// Catches: a second folder for the next line, lines in the wrong order, a picture that overwrites the one before, and more about something that was closed
// falling into what is dealt with.
test('what is said in one bubble lies in one folder, in order, and goes on after it was dealt with', async (t) => {
  const b = await beta(t),
    bubble = 'b'.repeat(16),
    now = Date.now(),
    line = (n, typed, more = {}) => said({ id: `${n}`.repeat(16), bubble, at: now - 60_000 + n * 1_000, parts: [], typed, ...more }),
    shown = async (n, typed, bytes) => {
      const parts = [{ name: 'screen', type: 'image/webp', size: bytes.length }];
      await b.part('screen', bytes, { id: `${n}`.repeat(16), type: 'image/webp' });
      assert.equal((await b.send(line(n, typed, { parts }))).status, 200);
    };
  // The second one got through first.
  await shown(2, 'and it stays there', Buffer.from('screen two'));
  await shown(1, 'the chart jumps', Buffer.from('screen one, before'));
  const [folder, ...others] = inboxIn(b.dir);
  assert.deepEqual(others, []);
  assert.match(readIn(b.dir, folder), /2 messages in one go[\s\S]*\n1 {2}[\s\S]*the chart jumps[\s\S]*\n2 {2}[\s\S]*and it stays there/);
  const files = fs.readdirSync(path.join(b.dir, 'inbox', folder)).filter((name) => name.endsWith('.webp'));
  assert.deepEqual(files.map((name) => readIn(b.dir, folder, name)).sort(), ['screen one, before', 'screen two']);
  const code = folder.slice(-8),
    calls = [],
    pass = () => work({ root: b.dir, tell: ({ words }) => (calls.push(words), true) });
  await pass();
  command(['done', code], { root: b.dir });
  assert.equal((await b.send(line(2, 'and it stays there'))).status, 200);
  assert.deepEqual(inboxIn(b.dir), [], 'the same one again opens nothing');
  await b.send(line(3, 'now it bought twice', { page: { where: '/home' } }));
  assert.deepEqual(inboxIn(b.dir), [folder]);
  assert.match(readIn(b.dir, folder), /· open[\s\S]*\n3 {2}.*now at \/home\n {2}now it bought twice/);
  await pass();
  await pass();
  assert.equal(calls.length, 2, 'the new bubble, and then the line about an order that came later');
  assert.match(calls[1], /something sent twice/);
  // Somebody else's bubble of the same number is theirs.
  await b.send(line(4, 'bob here'), { as: 'bob@example.com' });
  assert.equal(inboxIn(b.dir).length, 2);
  assert.doesNotMatch(readIn(b.dir, folder), /bob/);
});

// Catches: one folder from before that stops the whole inbox, for everybody who sends something and for whoever reads.
test('a message kept before there were bubbles is read, answered and dealt with like the others', async (t) => {
  const b = await beta(t);
  await b.part('voice-1', Buffer.from('a voice'));
  await b.send(said({ parts: [{ name: 'voice-1', type: 'audio/webm', size: 7, at: Date.now() - 20_000, seconds: 12 }] }));
  const [folder] = inboxIn(b.dir),
    at = path.join(b.dir, 'inbox', folder),
    { says, bubble: _, ...about } = JSON.parse(readIn(b.dir, folder, 'message.json')),
    { no: _no, ...one } = says[0];
  fs.renameSync(path.join(at, '1-voice-1.webm'), path.join(at, 'voice-1.webm'));
  one.parts = one.parts.map((p) => ({ ...p, name: 'voice-1', file: 'voice-1.webm' }));
  fs.writeFileSync(path.join(at, 'message.json'), JSON.stringify({ ...about, ...one }));
  fs.writeFileSync(
    path.join(at, 'work.json'),
    JSON.stringify({ alarm: { at: 1, about: [] }, voices: { 'voice-1': { seconds: 12, said: [] } } }),
  );
  const code = folder.slice(-8);
  assert.equal((await b.send(said({ id: 'c'.repeat(16), parts: [], typed: 'a new one' }))).status, 200);
  assert.equal((await b.send(said({ parts: [], typed: 'the same again' }))).status, 200);
  assert.equal(inboxIn(b.dir).length, 2);
  const heard = [];
  await work({
    root: b.dir,
    tell: () => true,
    hears: (files) => files.map((f) => (heard.push(path.basename(f)), { seconds: 12, said: [{ at: 1, words: 'hello' }] })),
  });
  assert.deepEqual(heard, ['voice-1.webm']);
  assert.match(command(['list'], { root: b.dir }), new RegExp(`${code}[\\s\\S]*hello`));
  assert.match(command(['show', code], { root: b.dir }), /They said \(0:12, .*\/voice-1\.webm\):\n {4}\[0:01\] hello/);
  command(['done', code], { root: b.dir });
  assert.equal(inboxIn(b.dir).length, 1);
});

test('nobody speaks for somebody else, and too much is refused', async (t) => {
  const b = await beta(t);
  assert.equal((await b.send(said(), { as: null })).status, 403);
  assert.equal((await b.send(said(), { origin: 'https://elsewhere.example' })).status, 403);
  const { me } = (await b.get('ann@example.com')).json();
  assert.equal(
    (await b.send(said({ me, parts: [], typed: 'mine' }), { as: 'bob@example.com' })).status,
    403,
    'another person signed in to the beta since',
  );
  assert.equal((await b.part('../../x', voice)).status, 400);
  assert.equal((await b.part('voice-1', voice, { id: '../x' })).status, 400);
  assert.equal((await b.part('voice-1', voice, { type: 'text/html' })).status, 400);
  assert.equal((await b.part('photo-1', voice)).status, 400, 'a voice is no picture');
  assert.equal((await b.send('x'.repeat(1_100_000))).status, 413);
  assert.equal((await b.send('{"id":1}')).status, 400);
  assert.deepEqual(inboxIn(b.dir), []);
  // Bob's message with the same number is another one.
  assert.equal((await b.send(said({ parts: [], typed: 'from ann' }))).status, 200);
  assert.equal((await b.send(said({ parts: [], typed: 'from bob' }), { as: 'bob@example.com' })).status, 200);
  assert.equal(inboxIn(b.dir).length, 2);
});

test('whoever sends too much reads that it is too big, and the next thing they send on that line is answered', async (t) => {
  const root = own(),
    door = tellDoor({ root, limits: { voice: 1000, body: 1000, free: 0 } }),
    server = http.createServer((req, res) =>
      door.handle(req, res, { viewer: 'ann', email: null, version: null, tried: null, origins: [] }),
    ),
    // One line for everything, as a browser keeps it.
    agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (agent.destroy(), server.closeAllConnections(), server.close()));
  const call = (url, type, body, sized) =>
    new Promise((resolve, reject) => {
      const r = http.request(
        {
          agent,
          host: '127.0.0.1',
          port: server.address().port,
          method: 'POST',
          path: url,
          headers: { 'content-type': type, ...(sized ? { 'content-length': body.length } : { 'transfer-encoding': 'chunked' }) },
        },
        (res) => (res.resume(), res.on('end', () => resolve(res.statusCode))),
      );
      r.on('error', reject);
      r.setTimeout(3000, () => r.destroy(new Error('no answer')));
      r.end(body);
    });
  const big = Buffer.alloc(3_000_000, 'x'),
    send = [`${TELL_PATH}/send`, 'application/json'],
    part = [`${TELL_PATH}/part?id=${ID}&name=voice-1`, 'audio/webm'];
  for (const [where, sized] of [
    [send, true],
    [send, false],
    [part, true],
    [part, false],
  ]) {
    assert.equal(await call(...where, big, sized), 413);
    assert.equal(await call(...send, Buffer.from('{}'), true), 400, 'the line still works');
  }
  const left = fs.readdirSync(path.join(root, 'inbox', '.coming'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  assert.deepEqual(left, [], 'nothing of it is kept');
});

test('a full disk and a flood are answered with "no room", and what is there stays', async () => {
  const root = own();
  const call = (door, url, body, type) =>
    new Promise((resolve) => {
      const server = http.createServer((req, res) =>
        door.handle(req, res, { viewer: 'ann', email: null, version: null, tried: null, origins: [] }),
      );
      server.listen(0, '127.0.0.1', () => {
        const r = http.request(
          {
            host: '127.0.0.1',
            port: server.address().port,
            method: 'POST',
            path: url,
            headers: { 'content-type': type, 'content-length': body.length },
          },
          (res) => {
            res.resume();
            res.on('end', () => (server.close(), resolve(res.statusCode)));
          },
        );
        r.end(body);
      });
    });
  const message = (n) => Buffer.from(JSON.stringify(said({ id: `${n}`.repeat(16), parts: [], typed: 'words' })));
  const few = tellDoor({ root, limits: { aDay: 2, free: 0 } });
  assert.deepEqual(
    [
      await call(few, `${TELL_PATH}/send`, message(1), 'application/json'),
      await call(few, `${TELL_PATH}/send`, message(2), 'application/json'),
      await call(few, `${TELL_PATH}/send`, message(3), 'application/json'),
    ],
    [200, 200, 507],
  );
  const full = tellDoor({ root, limits: { free: Number.MAX_SAFE_INTEGER } });
  assert.equal(await call(full, `${TELL_PATH}/part?id=${ID}&name=voice-1`, voice, 'audio/webm'), 507);
  const small = tellDoor({ root, limits: { voice: 10, free: 0 } });
  assert.equal(await call(small, `${TELL_PATH}/part?id=${ID}&name=voice-1`, voice, 'audio/webm'), 413);
  assert.equal(inboxIn(root).length, 2);
  // Each copied recording links the whole app. Many of them are one app on the disk.
  const build = path.join(root, 'inbox', inboxIn(root)[0], 'recording', 'builds', 'deadbeef');
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(build, 'app.js'), Buffer.alloc(300_000));
  const room = () => tellDoor({ root, limits: { inbox: 200_000, free: 0 } });
  assert.equal(await call(room(), `${TELL_PATH}/part?id=${ID}&name=voice-1`, voice, 'audio/webm'), 204);
  fs.writeFileSync(path.join(build, '..', '..', 'tape'), Buffer.alloc(300_000));
  assert.equal(await call(room(), `${TELL_PATH}/part?id=${ID}&name=voice-1`, voice, 'audio/webm'), 507);
});

test('a question goes back to that person alone, and their answer names it', async (t) => {
  const b = await beta(t);
  await b.send(said({ parts: [], typed: 'the stop is gone' }));
  const code = inboxIn(b.dir)[0].slice(-8);
  assert.match(command([], { root: b.dir }), new RegExp(`${code}.*ann@example\\.com[\\s\\S]*“the stop is gone”`));
  command(['ask', code, 'Which coin was it?'], { root: b.dir });
  const [letter, ...others] = (await b.get('ann@example.com')).json().letters;
  assert.deepEqual(others, []);
  assert.deepEqual([letter.words, letter.you, letter.asks, letter.seen], ['Which coin was it?', 'the stop is gone', true, false]);
  assert.doesNotMatch((await b.get('bob@example.com')).text, /coin|stop/);
  // Bob can't tick it away or answer it either.
  const seen = (as) => b.ask('POST', `${TELL_PATH}/seen`, { as, body: { id: letter.id } });
  await seen('bob@example.com');
  assert.equal((await b.get('ann@example.com')).json().letters[0].seen, false);
  await seen('ann@example.com');
  assert.equal((await b.get('ann@example.com')).json().letters[0].seen, true, 'a question stays in reach until it is answered');
  await b.send(said({ id: 'f'.repeat(16), parts: [], typed: 'ETH', answers: letter.id }));
  assert.deepEqual((await b.get('ann@example.com')).json().letters, []);
  const reply = inboxIn(b.dir).find((name) => !name.endsWith(code));
  assert.match(readIn(b.dir, reply), /THIS ANSWERS US\s+Which coin was it\?/);
  assert.match(command(['show', code], { root: b.dir }), new RegExp(`answered: show ${reply.slice(-8)}`));
  command(['done', code, 'The stop stays now.'], { root: b.dir });
  assert.equal(inboxIn(b.dir).length, 1);
  assert.match(command(['list', '--done'], { root: b.dir }), new RegExp(code));
  const [news] = (await b.get('ann@example.com')).json().letters;
  assert.deepEqual([news.words, news.asks], ['The stop stays now.', false]);
  await b.ask('POST', `${TELL_PATH}/seen`, { body: { id: news.id } });
  assert.deepEqual((await b.get('ann@example.com')).json().letters, []);
  // What was dealt with isn't taken in a second time when a browser sends it again.
  assert.equal((await b.send(said({ parts: [], typed: 'the stop is gone' }))).status, 200);
  assert.equal(inboxIn(b.dir).length, 1);
  command(['open', code], { root: b.dir });
  assert.equal(inboxIn(b.dir).length, 2);
});

const withVoice = async (t) => {
  const b = await beta(t);
  await b.part('voice-1', voice);
  await b.send(said());
  return b;
};
test('the voice is written down beside the message, sentence by sentence with its time, and a failing model loses nothing', async (t) => {
  const b = await withVoice(t),
    quiet = { root: b.dir, tell: () => true };
  const broken = () => {
    throw new Error('no model');
  };
  assert.equal(owes(b.dir), true);
  await work({ ...quiet, hears: broken });
  assert.match(readIn(b.dir, inboxIn(b.dir)[0]), /Not written down yet/);
  let heard = [];
  await work({
    ...quiet,
    hears: (files) => (
      (heard = files),
      [
        {
          seconds: 12.4,
          said: [
            { at: 0.2, words: 'Der Chart springt.' },
            { at: 7.9, words: 'And my password is Sunflower.' },
          ],
        },
      ]
    ),
  });
  assert.deepEqual(
    heard.map((f) => path.basename(f)),
    ['1-voice-1.webm'],
  );
  const text = readIn(b.dir, inboxIn(b.dir)[0]);
  assert.match(text, /They said \(0:12, .*1-voice-1\.webm\):/);
  assert.match(text, /\[0:00\] Der Chart springt\.\n\s+\[0:07\] And my password is \(taken out\)/);
  await work({ ...quiet, hears: () => assert.fail('it was written down already') });
  const c = await withVoice(t);
  for (let n = 0; n < 3; n++) await work({ root: c.dir, hears: broken, tell: () => true });
  assert.match(readIn(c.dir, inboxIn(c.dir)[0]), /could not be written down \(no model\)\. The recording is there/);
  await work({ root: c.dir, hears: () => assert.fail('three times is enough'), tell: () => true });
});

test('words about money, a double order or somebody else’s data call at once, one time, and without the words', async (t) => {
  for (const [words, about] of [
    ['my balance is wrong', 'a wrong amount'],
    ['the money is gone', 'a wrong amount'],
    ['das Guthaben stimmt nicht', 'a wrong amount'],
    ['it sent my order twice', 'something sent twice'],
    ['dann war die Position doppelt da', 'something sent twice'],
    ['this is somebody else’s position', 'somebody else’s data'],
    ['I see another person’s orders', 'somebody else’s data'],
    ['das ist nicht mein Konto', 'somebody else’s data'],
    ['did that just use real money?', 'real money'],
    ['das war echtes Geld', 'real money'],
  ])
    assert.deepEqual(alarmsIn(words), [about], words);
  for (const words of [
    'why is it buying in pieces, I pressed buy and it only got like ten percent',
    'the chart looks weird and the button is too small',
    'I would double the size of this font',
    'der Chart springt wenn ich den Stop ziehe',
    'ich finde die Farbe nicht schön',
  ])
    assert.deepEqual(alarmsIn(words), [], words);
  const b = await beta(t),
    calls = [];
  await b.send(said({ parts: [], typed: 'it bought twice, look at my 4321 position' }));
  await work({ root: b.dir, tell: () => Promise.reject(new Error('the chat is away')) });
  for (let n = 0; n < 2; n++) await work({ root: b.dir, tell: ({ words }) => (calls.push(words), true) });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /something sent twice.*beta-tell\.mjs show [0-9a-f]{8}/);
  assert.doesNotMatch(calls[0], /4321|ann|bought/);
  // Typed words don't wait for a voice that takes its time, and the voice doesn't call a second time.
  const c = await beta(t),
    order = [];
  await c.part('voice-1', voice);
  await c.send(said({ typed: 'my balance is wrong' }));
  const hears = () => (order.push('voice'), [{ seconds: 3, said: [{ at: 0, words: 'The balance is wrong.' }] }]);
  await work({ root: c.dir, hears, tell: () => (order.push('call'), true) });
  assert.deepEqual(order, ['call', 'voice']);
});

// Catches: feedback nobody hears of, a line for every message, and one that comes before there is anything to read.
test('each new bubble sends one line once its words are written, and a second only for something else', async (t) => {
  const b = await beta(t),
    calls = [];
  let deaf = true;
  const pass = () =>
    work({
      root: b.dir,
      tell: ({ words }) => (calls.push(words), true),
      hears: () => {
        if (deaf) throw new Error('not yet');
        return [{ seconds: 3, said: [{ at: 0, words: 'The chart jumps.' }] }];
      },
    });
  const next = (id, typed) => said({ id: id.repeat(16), bubble: ID, parts: [], typed });
  await b.part('voice-1', voice);
  await b.send(said({ typed: 'the chart is odd' }));
  await b.send(next('b', 'and the font is small'));
  await pass();
  assert.deepEqual(calls, [], 'the voice is still to be written down');
  deaf = false;
  await pass();
  await pass();
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^New feedback on the beta\. .*beta-tell\.mjs show [0-9a-f]{8}$/);
  assert.doesNotMatch(calls[0], /ann|chart|font/);
  await b.send(next('c', 'one more thing, the colour'));
  await pass();
  assert.equal(calls.length, 1, 'the same bubble');
  await b.send(next('d', 'my balance is wrong'));
  await pass();
  await b.send(next('e', 'the balance is still wrong'));
  await pass();
  assert.equal(calls.length, 2);
  assert.match(calls[1], /may be about a wrong amount/);
});

test('a message keeps its own copy of the recording: the right page of the right person, and it plays when the recorder has forgotten', async () => {
  const rewindDir = path.join(own(), 'rewind'),
    store = new RewindStore({ dir: rewindDir }),
    t0 = 1_760_000_000_000,
    visit = (sessionId, who, events) =>
      store.appendEvents({
        sessionId,
        actor: actorHash(store.getSalt(), who),
        header: { servedCommit: 'deadbeef', route: '/desk' },
        ts: t0 + events.at(-1)[1],
        events: events.map(([kind, tMs, more]) => ({ kind, tMs, ts: t0 + tMs, ...more })),
      });
  visit('told_here', 'ann', [
    ['ui.nav', 1_000, { route: '/desk' }],
    ['ui.press', 9_000, { target: { label: 'Buy' } }],
    ['told', 10_000, { id: ID }],
    ['ui.press', 500_000],
  ]);
  visit('other_tab', 'ann', [['ui.press', 10_500]]);
  visit('not_hers', 'bob', [['ui.press', 9_900]]);
  const into = path.join(own(), 'recording');
  const got = await copyRecording({ rewindDir, viewer: 'ann', id: ID, from: t0 + 10_000, until: t0 + 100_000, into });
  assert.equal(got.session, 'told_here');
  assert.deepEqual(got.steps, ['9 s before: went to /desk', '1 s before: pressed Buy']);
  assert.equal(got.build, false);
  assert.deepEqual(got.did, [], 'what came later than the message is not part of it');
  fs.rmSync(rewindDir, { recursive: true });
  const copy = new RewindStore({ dir: into });
  assert.deepEqual(
    copy.listSessions().map((s) => s.sessionId),
    ['told_here'],
  );
  assert.deepEqual(
    copy.loadSessionTape('told_here').events.map((e) => e.kind),
    ['ui.nav', 'ui.press', 'told'],
  );
  assert.equal(await copyRecording({ rewindDir, viewer: 'ann', id: ID, from: t0, until: t0, into }), null);
});

test('what a page says about itself is read with care', () => {
  const now = 1_800_000_000_000;
  const m = messageOf(said({ at: 5_000, now: 65_000, parts: [], typed: 'my code is 482913, and it jumped' }), { now });
  assert.equal(m.at, now - 60_000, 'their clock says only how long ago');
  assert.equal(m.typed, 'my code is (taken out) and it jumped');
  assert.equal(placeOf('/pay/k9f2-secret1?token=abc&symbol=BTC-PERP#k'), '/pay/…?symbol=BTC-PERP');
  assert.equal(messageOf(said({ page: { where: '/coin/ETH-PERP' } })).market, 'ETH-PERP');
  for (const parts of [
    [{ name: 'voice-1', type: 'image/png', size: 1 }],
    [{ name: '../x', type: 'image/png', size: 1 }],
    [{ name: 'photo-1', type: 'image/svg+xml', size: 1 }],
    [{ name: 'photo-1', type: 'image/png', size: 21 * 1024 * 1024 }],
    Array.from({ length: 30 }, (_, i) => ({ name: `photo-${i}`, type: 'image/png', size: 1 })),
  ])
    assert.equal(messageOf(said({ parts })), null);
  assert.equal(messageOf(said({ parts: [] })), null, 'nothing is in it');
  assert.equal(
    deviceOf(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    ),
    'iPhone, Safari 26.1',
  );
  assert.deepEqual(heardAs({ failed: 'x' }), { failed: 'x' });
});

test('the button comes before the app on every page of a person, and never in the walk of our own machine', async (t) => {
  const page = '<!doctype html><html lang="en"><head><script type="module" src="/assets/app.js"></script></head><body></body></html>';
  const app = http.createServer((_req, res) => (res.writeHead(200, { 'content-type': 'text/html' }), res.end(page)));
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const b = await beta(t, { upstream: app.address().port });
  const html = (await b.ask('GET', '/desk')).text;
  const at = html.indexOf(TELL_SCRIPT_PATH);
  assert.ok(at > 0 && at < html.indexOf('/assets/app.js'), html.slice(0, 300));
  assert.match((await b.ask('GET', TELL_SCRIPT_PATH)).text, /beta-tell/);
  assert.ok(!(await b.ask('GET', '/walk-away')).text.includes(TELL_SCRIPT_PATH), 'its policy lets no button of ours work');
  const walk = await b.ask('GET', '/desk', { as: null, cookie: jwt(undefined, 'walk.access') });
  assert.equal(walk.status, 200);
  assert.ok(!walk.text.includes(TELL_SCRIPT_PATH));
  // The app leaves a place for the button only where the page says that somebody takes feedback.
  assert.match(html, /<html[^>]* data-feedback=""/);
  assert.doesNotMatch(walk.text, /data-feedback/);
});

test('somebody thinks aloud while trading: what they pressed stands between their sentences, and each can be seen again', async (t) => {
  const b = await beta(t),
    began = Date.now() - 300_000,
    store = new RewindStore({ dir: path.join(b.dir, 'rewind') }),
    { viewer } = await (async () => {
      await b.part('voice-1', voice);
      await b.send(
        said({ at: began - 2_000, parts: [{ name: 'voice-1', type: 'audio/webm', size: voice.length, at: began, seconds: 240 }] }),
      );
      return JSON.parse(readIn(b.dir, inboxIn(b.dir)[0], 'message.json'));
    })(),
    press = (s, label) => ({ kind: 'ui.press', tMs: s * 1000, ts: began + s * 1000, target: { label } });
  store.appendEvents({
    sessionId: 'aloud',
    actor: actorHash(store.getSalt(), viewer),
    header: { servedCommit: 'deadbeef', route: '/desk' },
    ts: began + 200_000,
    events: [press(65.5, 'Buy'), press(190.5, 'Close')],
  });
  const hears = () => [
    {
      seconds: 240,
      said: [
        { at: 60.4, words: 'Now I buy.' },
        { at: 70, words: 'It took ages.' },
      ],
    },
  ];
  await work({ root: b.dir, hears, tell: () => true });
  const text = readIn(b.dir, inboxIn(b.dir)[0]);
  assert.match(text, /\[1:00\] Now I buy\.\n\s+\[1:05\] \(pressed Buy\)\n\s+\[1:10\] It took ages\.\n\s+\[3:10\] \(pressed Close\)/);
  const code = inboxIn(b.dir)[0].slice(-8),
    seen = [],
    see = (...more) =>
      command(['see', code, ...more], { root: b.dir, replay: (args) => seen.push(args.slice(args.indexOf('--session')).join(' ')) });
  see('1:10');
  see();
  const at = (ms) => `--session aloud --at ${new Date(ms).toISOString()} --against today`;
  const { at: pressed, parts } = JSON.parse(readIn(b.dir, inboxIn(b.dir)[0], 'message.json')).says[0];
  assert.deepEqual(seen, [at(parts[0].at + 70_000), at(pressed)]);
  assert.throws(() => see('later'), /1:23/);
  assert.throws(() => see('2'), /second message/);
});

// The room on the disk of whoever runs these is not what they are about.
const roomy = (t) => t.mock.method(fs, 'statfsSync', () => ({ bavail: 100, bsize: 2 ** 30 }));
const clip = (more = {}) => ({
  name: 'video-1',
  type: 'video/webm;codecs=vp8,opus',
  size: 9,
  at: Date.now() - 30_000,
  seconds: 20,
  pieces: 3,
  ...more,
});
const inPieces = (b, ...which) =>
  Promise.all(
    which.map((n) => b.ask('POST', `${TELL_PATH}/part?id=${ID}&name=video-1&n=${n}`, { body: Buffer.from(`<${n}>`), type: 'video/webm' })),
  );
const films = {
  hasSound: () => true,
  lengthOf: () => 20,
  seekable: () => {},
  soundOf: () => {},
  stillsOf: (_file, { said: rows }) => ({
    at: [...rows.map((s) => ({ at: s.at + 1, file: `0-0${s.at}.webp`, for: s.at })), { at: 9, file: '0-09.webp' }],
  }),
};
const hears = (files) =>
  files.map(() => ({
    seconds: 20,
    said: [
      { at: 2, words: 'Look at this.' },
      { at: 6, words: 'It is gone.' },
    ],
  }));

// Catches: a recording put together in the wrong order or with a hole nobody mentions, and one that reads without the pictures it was made for.
test('a recording of the screen comes in pieces, is whole, and reads with a picture beside each sentence', async (t) => {
  roomy(t);
  const b = await beta(t);
  await inPieces(b, 2, 0);
  const first = await b.send(said({ parts: [clip()] }));
  assert.equal(first.status, 409);
  assert.deepEqual(JSON.parse(first.text), { missing: ['video-1/1'] });
  assert.deepEqual(inboxIn(b.dir), []);
  await inPieces(b, 1);
  assert.equal((await b.send(said({ parts: [clip()] }))).status, 200);
  const [folder] = inboxIn(b.dir);
  await work({ root: b.dir, tell: () => true, hears, films });
  assert.equal(readIn(b.dir, folder, '1-video-1.webm'), '<0><1><2>');
  assert.equal(fs.existsSync(path.join(b.dir, 'inbox', folder, '1-video-1.pieces')), false);
  assert.match(
    readIn(b.dir, folder),
    /They recorded their screen \(0:20, .*1-video-1\.webm\):\n.*1-video-1\/\n {4}\[0:02\] Look at this\. {2}← 0-02\.webp\n {4}\[0:06\] It is gone\. {2}← 0-06\.webp\n {4}\[0:09\] \(the screen changes\) {2}← 0-09\.webp/,
  );
  // One without sound, and with a piece that got lost on their side.
  const other = { id: 'd'.repeat(16), parts: [clip({ name: 'video-1', pieces: 2, gone: [1] })] };
  await b.ask('POST', `${TELL_PATH}/part?id=${other.id}&name=video-1&n=0`, { body: Buffer.from('<0>'), type: 'video/webm' });
  assert.equal((await b.send(said(other))).status, 200);
  await work({ root: b.dir, tell: () => true, hears, films: { ...films, hasSound: () => false } });
  const silent = inboxIn(b.dir).find((name) => name !== folder);
  assert.match(readIn(b.dir, silent), /1 piece\(s\) of it never arrived\.[\s\S]*It has no sound\.[\s\S]*the screen changes/);
  const bobs = await b.ask('POST', `${TELL_PATH}/part?id=${ID}&name=video-1&n=0&me=0123456789ab`, {
    body: Buffer.from('x'),
    type: 'video/webm',
  });
  assert.equal(bobs.status, 403, 'a piece of somebody who is no longer signed in');
  for (const bad of ['', '&n=-1', '&n=6000', '&n=1/../2'])
    assert.equal(
      (await b.ask('POST', `${TELL_PATH}/part?id=${ID}&name=video-1${bad}`, { body: Buffer.from('x'), type: 'video/webm' })).status,
      400,
    );
});

// Catches: a recording that is lost with its page, one that is taken in while somebody still records, and what they add afterwards being swallowed.
test('a recording whose page was closed is kept after half a day, and what they add later still arrives', async (t) => {
  roomy(t);
  const b = await beta(t),
    begun = said({ typed: 'look', parts: [clip({ pieces: 1, size: 3 })] });
  await inPieces(b, 0);
  assert.equal((await b.ask('POST', `${TELL_PATH}/begun`, { body: JSON.stringify(begun) })).status, 204);
  await inPieces(b, 1, 2);
  // A picture of the same message that had arrived, and one that had not.
  const photo = (name) => ({ name, type: 'image/png', size: 5 });
  await b.part('photo-1', Buffer.from('photo'), { type: 'image/png' });
  await b.ask('POST', `${TELL_PATH}/begun`, {
    body: JSON.stringify({ ...begun, parts: [...begun.parts, photo('photo-1'), photo('photo-2')] }),
  });
  const pass = () => work({ root: b.dir, tell: () => true, hears, films });
  await pass();
  assert.deepEqual(inboxIn(b.dir), []);
  const who = path.join(b.dir, 'inbox', '.coming', fs.readdirSync(path.join(b.dir, 'inbox', '.coming'))[0]),
    dir = path.join(who, fs.readdirSync(who)[0]),
    long = new Date(Date.now() - 13 * 3_600_000);
  for (const one of ['video-1', '.']) fs.utimesSync(path.join(dir, one), long, long);
  assert.equal(owes(b.dir), true);
  await pass();
  const [folder] = inboxIn(b.dir);
  assert.equal(readIn(b.dir, folder, '1-video-1.webm'), '<0><1><2>');
  assert.match(readIn(b.dir, folder), /the page went away while they recorded/);
  assert.equal(readIn(b.dir, folder, '1-photo-1.png'), 'photo');
  assert.doesNotMatch(readIn(b.dir, folder), /photo-2/);
  // Their browser still has it.
  assert.equal((await b.send(begun)).status, 200);
  assert.doesNotMatch(readIn(b.dir, folder), /2 messages/);
  // And more of it than had arrived here. They hold only what had not: the rest left their browser as it arrived.
  const more = { ...begun, typed: 'look, the stop is gone', parts: [clip({ pieces: 4, size: 12 })] };
  assert.deepEqual(JSON.parse((await b.send(more)).text), { missing: ['video-1/3'] });
  await inPieces(b, 3);
  assert.equal((await b.send(more)).status, 200);
  assert.equal((await b.send(more)).status, 200);
  assert.deepEqual(inboxIn(b.dir), [folder]);
  assert.match(readIn(b.dir, folder), /2 messages in one go[\s\S]*look, the stop is gone/);
  await pass();
  assert.equal(readIn(b.dir, folder, '2-video-1.webm'), '<0><1><2><3>');
  // One they stopped themselves and did not send is never taken in. What has arrived of it waits for them.
  const own_ = 'f'.repeat(16);
  await b.ask('POST', `${TELL_PATH}/part?id=${own_}&name=video-1&n=0`, { body: Buffer.from('x'), type: 'video/webm' });
  await b.ask('POST', `${TELL_PATH}/begun`, { body: JSON.stringify(said({ id: own_, parts: [clip({ pieces: 1 })] })) });
  assert.equal((await b.ask('POST', `${TELL_PATH}/left?id=${own_}&me=0123456789ab`)).status, 403);
  assert.equal((await b.ask('POST', `${TELL_PATH}/left?id=${own_}`)).status, 204);
  const [waits] = fs.readdirSync(who).filter((one) => fs.existsSync(path.join(who, one, 'video-1')));
  for (const one of ['video-1', '.']) fs.utimesSync(path.join(who, waits, one), long, long);
  await pass();
  assert.deepEqual(inboxIn(b.dir), [folder]);
  assert.equal((await b.send(said({ id: own_, parts: [clip({ pieces: 1, size: 1 })] }))).status, 200);
  assert.equal(inboxIn(b.dir).length, 2);
  // One they threw away before it was sent stays away.
  const gone = 'e'.repeat(16);
  await b.ask('POST', `${TELL_PATH}/part?id=${gone}&name=video-1&n=0`, { body: Buffer.from('x'), type: 'video/webm' });
  await b.ask('POST', `${TELL_PATH}/begun`, { body: JSON.stringify(said({ id: gone, parts: [clip({ pieces: 1 })] })) });
  await b.ask('POST', `${TELL_PATH}/left?id=${gone}&name=video-1`);
  assert.ok(fs.readdirSync(who).every((one) => !fs.existsSync(path.join(who, one, 'begun.json'))));
});

// Catches: minutes that slip where two portions meet, a long recording that keeps everybody else waiting, one bad portion taking the rest with it, and a
// fault somebody said out loud that the index doesn't lead to.
test('a long recording is written down in portions, on its exact minutes, and opens with an index', async (t) => {
  roomy(t);
  const b = await beta(t),
    // The browser said five seconds late that it had begun. The file is 40:00 long and ends now.
    now = Date.now(),
    asked = [],
    order = [],
    rooms = [
      { at: 0, where: '/trade?symbol=BTC' },
      { at: 895, where: '/coin/ETH?x=mine' },
      { at: 1995, where: '/markets' },
    ];
  await inPieces(b, 0, 1, 2);
  assert.equal((await b.send(said({ parts: [clip({ at: now - 2_395_000, ended: now, seconds: 2394, rooms })] }))).status, 200);
  const [folder] = inboxIn(b.dir);
  const short = { id: 'd'.repeat(16), typed: '', parts: [{ name: 'voice-1', type: 'audio/webm', size: 5, at: Date.now(), seconds: 3 }] };
  let fails = 0;
  const pass = () =>
    work({
      root: b.dir,
      tell: () => true,
      films: {
        ...films,
        lengthOf: () => 2400,
        soundOf: (_file, { from, long }) => asked.push([from, long]),
        stillsOf: (_file, { said: rows, had }) => ({
          at: [...had, ...rows.map((s) => ({ at: s.at + 1, file: `at-${s.at}.webp`, for: s.at }))],
        }),
      },
      hears: (files) => {
        if (/voice/.test(files[0])) return (order.push('voice'), [{ seconds: 3, said: [{ at: 0, words: 'Short one.' }] }]);
        const [from, long] = asked.at(-1);
        order.push(from);
        if (from === 1209 && ++fails) throw new Error('the speech model stopped');
        // It ends where it is quiet, a little after ten minutes. Something is said every ten seconds.
        const seconds = long > 600 ? 604.5 : long,
          rows = Array.from({ length: Math.floor(seconds / 10) }, (_, i) => ({
            at: i * 10 + 5,
            words: `Calm words ${from + i * 10 + 5}.`,
          }));
        if (from === 604.5) rows.push({ at: 400, words: 'The stop loss is missing here.' });
        return [{ seconds, said: rows }];
      },
    });
  await b.ask('POST', `${TELL_PATH}/part?id=${short.id}&name=voice-1`, { body: Buffer.from('voice'), type: 'audio/webm' });
  assert.equal((await b.send(said(short))).status, 200);
  await pass();
  assert.ok(order.indexOf('voice') < order.indexOf(604.5), 'the short one waits for one portion, not for the hour');
  assert.match(command(['show', folder.slice(-8)], { root: b.dir }), /Written down until 20:09 of 40:00\. The rest follows\./);
  await pass();
  await pass();
  assert.equal(fails, 3);
  const text = command(['show', folder.slice(-8)], { root: b.dir });
  assert.deepEqual(asked.at(-1), [1809, 591]);
  assert.match(text, /From 20:09 to 30:09 it could not be written down/);
  assert.match(
    text,
    /INDEX of 1-video-1\.webm, 40:00[\s\S]*\n {2}0:00 {2}\/trade\?symbol=BTC\n {6}90 more sentences\n {2}15:00 {2}\/coin\/ETH\n {6}\[16:44\] [\s\S]*The stop loss is missing here\. {2}← at-1004\.5\.webp/,
  );
  assert.ok(text.indexOf('INDEX') < text.indexOf('They recorded their screen'));
  assert.match(readIn(b.dir, folder, '1-video-1.txt'), /\[30:14\] Calm words 1814\./);
  const near = command(['show', folder.slice(-8), '16:44'], { root: b.dir });
  assert.match(near, /\[16:19\] Calm words[\s\S]*The stop loss is missing here\.[\s\S]*\/1-video-1\/at-1004\.5\.webp/);
  assert.doesNotMatch(near, /Calm words 914|Calm words 1100/);
  assert.equal(owes(b.dir), false);
});

test('beside a sentence stands what the mouse was on, and a press by the words on the button', async (t) => {
  roomy(t);
  const b = await beta(t);
  await inPieces(b, 0, 1, 2);
  const points = [
    { at: 0.5, words: 'Markets' },
    { at: 2.5, words: 'Review · long' },
    { at: 4, words: 'Review · long', press: true },
    { at: 7, words: 'write to ann@example.com' },
    { at: 15, words: '' },
  ];
  assert.equal((await b.send(said({ parts: [clip({ points })] }))).status, 200);
  await work({ root: b.dir, tell: () => true, hears, films });
  const text = readIn(b.dir, inboxIn(b.dir)[0]);
  assert.match(
    text,
    /\[0:02\] Look at this\. {2}\(mouse on: Review · long; Markets\) {2}← 0-02\.webp\n {4}\[0:04\] \(pressed Review · long\)/,
  );
  assert.match(text, /It is gone\. {2}\(mouse on: write to \(address\); Review · long\)/);
});

test('a wallet’s words said one by one in a long talk are taken out, and the other minutes stay', () => {
  const words = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');
  const rows = [
    ...Array.from({ length: 200 }, (_, i) => ({ at: i, words: `Now I look at chart ${i}.` })),
    ...words.map((one, i) => ({ at: 200 + i, words: one })),
    ...Array.from({ length: 200 }, (_, i) => ({ at: 300 + i, words: `Then I look at chart ${i}.` })),
  ];
  assert.deepEqual(
    heardAs({
      seconds: 9,
      said: [
        { at: 1, words: ' ? ' },
        { at: 2, words: 'Why?' },
      ],
    }).said,
    [{ at: 2, words: 'Why?' }],
  );
  const { said: kept } = heardAs({ seconds: 500, said: rows });
  assert.doesNotMatch(kept.map((r) => r.words).join(' '), /abandon|absurd|accident/);
  assert.equal(kept.find((r) => r.words === 'Now I look at chart 120.')?.at, 120);
  assert.equal(kept.find((r) => r.words === 'Then I look at chart 120.')?.at, 420);
});

test('the screen changed where another page came, not where a price moved', () => {
  const size = 64 * 40,
    page = (shade, more = 0) => Uint8Array.from({ length: size }, (_, i) => (i < more ? 255 : shade)),
    film = Buffer.concat([page(10), page(10, 90), page(10, 40), page(200), page(200, 50), page(200), page(10), page(10)]);
  assert.deepEqual(changesIn(film), [1.5, 3]);
});
