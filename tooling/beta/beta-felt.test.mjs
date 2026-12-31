import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { belongsTo, cleaned, FELT_PER_DAY, feltEvent, feltFile, feltText, fileFelt, keepAsked, stepsOf } from './beta-felt.mjs';
import { FELT_PATH, frontApp, TOLD, WATCH_SCRIPT } from './beta-front.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();
const own = () => fs.mkdtempSync(path.join(os.tmpdir(), 'beta-felt-'));
const jwt = (email) => `CF_Authorization=h.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.s`;

// Catches: a login, a card, a payment link, an address or a wallet's words written into an issue.
test('what may never be written down is taken out, and an ordinary sentence stays as it was said', () => {
  for (const said of [
    'weird: the stop jumped from 104250 to 103,900.50 when I pressed Half',
    'weird: chart jumps when I drag my stop below entry and then the price line stays there for ten seconds',
    'this is wrong, 1,250.00 USDC became 1.250',
    'i wish the pin on the chart stayed',
    'weird: the password field did not work',
    'bug: the code of the order is missing',
    'bug: the password is wrong every time and the verification code never arrived',
    'weird: my password for the app is refused on Safari',
    'weird: the pin jumped from 104250 to 103999.5',
    'weird: $10,000.00, 5,000.00 and 1.5 BTC, then stop, limit, market, all gone',
    'weird: the problem is my password field',
  ])
    assert.equal(cleaned(said), said);
  const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  for (const [said, gone] of [
    ['bug: my card 4111 1111 1111 1111 is refused', /4111/],
    ['bug: card 4111111111111111', /4111/],
    ['weird https://pay.example.com/p/k9f2 says expired', /example|k9f2/],
    ['weird pay.example.com/p/k9f2 says expired', /example|k9f2/],
    ['weird ann@example.com got it', /ann|example/],
    ['bug my password is hunter2 and fails', /hunter2/],
    ['bug my password: correcthorse fails', /correcthorse/],
    ['bug code 482913 refused', /482913/],
    ['bug 0x52908400098527886E0F7030069857D2E4169EE7 not found', /5290/i],
    ['bug key MADEUP0MADEUP1MADEUP2 fails', /MADEUP/],
    ['weird MADEUP0MADEUP1MADEUP2 stands there', /MADEUP/],
    [`weird ${seed}`, /abandon|accident/],
    [
      `weird: ${seed
        .split(' ')
        .map((w, i) => `${i + 1}. ${w}`)
        .join(' ')}`,
      /abandon|accident/,
    ],
    ...[',', ', ', ' , ', ';', '|', ' - ', '/', '-', '.', '","'].map((by) => [
      `weird: ${seed.replaceAll(' ', by)}`,
      /abandon|ability|accident/,
    ]),
    ['weird: my pin number is 4821', /4821/],
    ['weird: my pin is now 4821', /4821/],
    ['weird: 4821 is my pin', /4821/],
    ['weird: password Sunflower did not work', /Sunflower/],
    ['weird: password "Sunflower Garden" did not work', /Sunflower|Garden/],
    ['weird: my password is: Sunflower', /Sunflower/],
    ['weird: my password is correct horse battery staple', /correct|horse|battery|staple/],
    ['weird: my password for the app is Sunflower', /Sunflower/],
    ['weird: i changed my password to Sunflower', /Sunflower/],
    ['weird: Sunflower is my password', /Sunflower/],
    ['weird: recovery code abcd-efgh was refused', /abcd|efgh/],
    ['weird: recovery code abcd efgh was refused', /abcd|efgh/],
    ['weird: code ABCD-EFGH was refused', /ABCD|EFGH/],
  ])
    assert.doesNotMatch(cleaned(said), gone, said);
});
test('what is taken out leaves the rest of the sentence', () => {
  for (const [said, kept] of [
    ['weird: my pin number is 4821', 'weird: my pin number is (taken out)'],
    ['weird: password Sunflower did not work', 'weird: password (taken out) did not work'],
    ['weird: recovery code abcd-efgh was refused', 'weird: recovery code (taken out) was refused'],
    ['weird: my pin is 4821 and the stop jumped from 104250', 'weird: my pin is (taken out) and the stop jumped from 104250'],
  ])
    assert.equal(cleaned(said), kept);
});
test('a place or a screen that is something else is left out', () => {
  const e = feltEvent(JSON.stringify({ words: 'weird: x jumped', where: '/pay/abc?token=1#k', market: '<b>', screen: 'a\nb`' }), {
    viewer: 'v',
    version: 'zz',
  });
  assert.deepEqual([e.where, e.market, e.screen, e.version], ['/', null, null, null]);
  assert.equal(feltEvent('{"words":"12"}', {}), null);
  assert.equal(feltEvent('nothing', {}), null);
});

const at = (time, words, more = {}) => ({
  id: `${time}`,
  time,
  viewer: 'ann',
  words,
  where: '/trade/futures',
  market: 'BTC-PERP',
  ...more,
});
test('sentences about the same thing within minutes are one issue; others and later ones are not', () => {
  const filed = [{ id: '1', issue: 7, time: 0, viewer: 'ann', where: '/trade/futures', market: 'BTC-PERP', about: ['jumpe', 'stop'] }];
  assert.equal(belongsTo(at(60_000, 'weird: now the size is empty'), filed), 7, 'the same person goes on in the same place');
  assert.equal(
    belongsTo(at(600_000, 'my stop jumped too', { viewer: 'bob', where: '/home' }), filed),
    7,
    'somebody else says it from another room',
  );
  assert.equal(belongsTo(at(600_000, 'bug: it jumped again', { viewer: 'bob' }), filed), 7);
  assert.equal(belongsTo(at(600_000, 'weird: the chart is black', { viewer: 'bob' }), filed), null);
  assert.equal(belongsTo(at(3_600_000, 'it jumped again'), filed), null);
});

const deps = (over = {}) => {
  const log = [];
  let n = 100;
  return {
    log,
    describe: async (e) => feltText(e),
    find: async () => null,
    isOpen: async () => true,
    open: async ({ title }) => (log.push(['open', title]), ++n),
    comment: async (to) => log.push(['comment', to]),
    wake: async (to) => log.push(['wake', to]),
    ...over,
  };
};
const put = (root, ...events) => fs.appendFileSync(feltFile(root), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
test('each sentence is filed once and calls a chat; one that failed is filed by the next pass, and never twice', async () => {
  const root = own(),
    quiet = () => {};
  put(root, at(1_000, 'weird: the stop jumped'), at(2_000, 'weird: it jumped again', { viewer: 'bob' }));
  const down = deps({ open: async () => Promise.reject(new Error('no answer')) });
  await assert.rejects(fileFelt({ root, deps: down, log: quiet }));
  const up = deps();
  assert.deepEqual(await fileFelt({ root, deps: up, log: quiet }), [101, 101]);
  assert.deepEqual(
    up.log.map((x) => x[0]),
    ['open', 'wake', 'comment', 'wake'],
  );
  assert.match(up.log[0][1], /^Linux box: beta: “weird: the stop jumped”$/);
  assert.deepEqual(await fileFelt({ root, deps: up, log: quiet }), []);
  // GitHub took it, and then this machine stopped before it was written down.
  put(root, at(9_000_000, 'bug: chart is black'));
  await assert.rejects(fileFelt({ root, deps: down, log: quiet }));
  const found = deps({ find: async () => 55 });
  assert.deepEqual(await fileFelt({ root, deps: found, log: quiet }), [55]);
  assert.deepEqual(found.log, [['wake', 55]]);
  assert.equal(fs.existsSync(path.join(root, 'felt.lock')), false);
});
test('said again after its issue was closed, it gets a new one', async () => {
  const root = own(),
    quiet = () => {};
  put(root, at(1_000, 'weird: the stop jumped'));
  await fileFelt({ root, deps: deps(), log: quiet });
  put(root, at(60_000, 'weird: it jumped again'));
  const later = deps({ isOpen: async () => false });
  await fileFelt({ root, deps: later, log: quiet });
  assert.deepEqual(
    later.log.map((x) => x[0]),
    ['open', 'wake'],
  );
});
test('a flood ends under one issue', async () => {
  const root = own(),
    up = deps();
  put(
    root,
    ...Array.from({ length: FELT_PER_DAY + 5 }, (_, i) =>
      at(1_000 + i * 1_000_000, `bug ${String.fromCharCode(97 + (i % 26)).repeat(5)}${i} thing`, { viewer: `v${i}` }),
    ),
  );
  await fileFelt({ root, deps: up, log: () => {} });
  assert.ok(up.log.filter((x) => x[0] === 'open').length <= FELT_PER_DAY);
});
test('the last steps stand in it, without what was typed', () => {
  const until = 1_000_000,
    steps = stepsOf(
      [
        { kind: 'ui.press', ts: until - 200_000, target: { cssPath: 'old' } },
        { kind: 'ui.nav', ts: until - 30_000, route: '/trade/futures' },
        {
          kind: 'ui.press',
          ts: until - 9_000,
          target: { cssPath: 'div.a:nth-of-type(1) > div.ticket:nth-of-type(2) > button.half:nth-of-type(1)' },
        },
        {
          kind: 'ui.press',
          ts: until - 8_000,
          target: { cssPath: 'div.a:nth-of-type(1) > div.ticket:nth-of-type(2) > button.half:nth-of-type(1)' },
        },
        { kind: 'ui.input', ts: until - 5_000, redacted: true, length: 9, target: { cssPath: 'input.x' } },
        { kind: 'http.headers', ts: until - 3_000, status: 503 },
      ],
      until,
    );
  assert.deepEqual(steps, [
    '30 s before: went to /trade/futures',
    '8 s before: pressed div.ticket > button.half ×2',
    '5 s before: typed in input.x',
    '3 s before: the server answered 503',
  ]);
});

test('whoever is recorded is told so, once, and nobody else', () => {
  const kept = new Map(),
    visit = (felt) => {
      const stands = [],
        made = () => ({
          style: {},
          on: {},
          append(...x) {
            this.text = [...(this.text ?? []), ...x];
          },
          setAttribute() {},
          remove() {
            stands.length = 0;
          },
          addEventListener(type, fn) {
            this.on[type] = fn;
          },
        });
      vm.runInNewContext(WATCH_SCRIPT, {
        innerWidth: 1440,
        document: {
          documentElement: { dataset: felt ? { felt } : {} },
          body: { append: (x) => stands.push(x) },
          createElement: made,
          querySelectorAll: () => [],
        },
        localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
        sessionStorage: { getItem: () => null, setItem() {} },
        fetch: async () => ({ json: async () => ({}) }),
        setInterval: () => 1,
        setTimeout: () => 1,
        clearInterval() {},
        location: { reload() {}, origin: 'https://beta.intafaced.com', pathname: '/desk' },
        navigator: { sendBeacon() {} },
        addEventListener() {},
      });
      return stands;
    };
  assert.equal(visit(null).length, 0);
  assert.equal(visit('on').length, 0, 'taken, but nobody is recorded');
  const stands = visit('seen');
  assert.equal(stands[0].text[0], TOLD);
  assert.equal(visit('seen').length, 1, 'not read yet: it left before that');
  stands[0].text[1].on.click();
  assert.equal(stands.length, 0);
  assert.equal(visit('seen').length, 0);
  // The app takes a browser that keeps anything under our name for one that has been here (apps/customer/src/app/comes-new.ts).
  assert.ok([...kept.keys()].every((k) => !k.startsWith('intafaced')));
});

const post = (port, body, email = 'ann@example.com') =>
  new Promise((resolve, reject) => {
    const headers = { host: 'beta.intafaced.com', 'content-length': Buffer.byteLength(body), ...(email ? { cookie: jwt(email) } : {}) },
      r = http.request({ host: '127.0.0.1', port, method: 'POST', path: FELT_PATH, headers }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
    r.on('error', reject);
    r.end(body);
  });
test('the page hands it to the front, which keeps it for its person alone, once, and files it', async () => {
  const dir = own();
  let filed = () => {};
  const files = new Promise((resolve) => (filed = resolve));
  const front = frontApp({ dir, onFelt: () => filed(true), rewindEnabled: false });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const { port } = front.address();
  try {
    const listeners = {},
      sent = [],
      page = {
        fetch: async (url, init) => (init?.method === 'POST' && sent.push([url, init.body]), { status: 204, json: async () => ({}) }),
        setInterval: () => 1,
        clearInterval() {},
        location: { reload() {}, origin: 'https://beta.intafaced.com', pathname: '/desk' },
        navigator: { sendBeacon() {} },
        addEventListener: (type, fn) => (listeners[type] = fn),
      };
    vm.runInNewContext(WATCH_SCRIPT, page);
    const arrived = await new Promise((answer) =>
      listeners['intafaced:felt']({
        detail: { words: 'weird: the stop jumped', where: '/trade/futures', market: 'BTC-PERP', screen: 'desk 1440×900 @2', answer },
      }),
    );
    assert.equal(arrived, true);
    assert.equal(sent[0][0], FELT_PATH);
    assert.equal(await post(port, sent[0][1]), 204);
    assert.equal(await post(port, sent[0][1]), 204, 'a press repeated because no answer came');
    assert.equal(await post(port, sent[0][1], null), 403);
    assert.equal(await post(port, '{"words":"1"}'), 400);
    const file = feltFile(dir),
      lines = fs
        .readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.match(lines[0].viewer, /^ann-example-com-[0-9a-f]{10}$/);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    for (let i = 0; i < 12; i++) await post(port, JSON.stringify({ words: `bug number ${i} here`, where: '/' }));
    assert.ok(fs.readFileSync(file, 'utf8').trim().split('\n').length <= 10);
    assert.equal(await files, true);
  } finally {
    front.close();
  }
});
test('the list of what Search could not answer is one issue, written again only when it changed', async () => {
  const root = own(),
    calls = [],
    sh = (_cmd, args) => (calls.push(args[1]), 'https://github.com/x/y/issues/12\n');
  assert.equal(await keepAsked({ root, text: '', sh }), null);
  assert.equal(await keepAsked({ root, text: '1 × news', sh }), 12);
  assert.equal(await keepAsked({ root, text: '1 × news', sh }), null);
  assert.equal(await keepAsked({ root, text: '2 × news', sh }), 12);
  assert.deepEqual(calls, ['create', 'edit']);
});
