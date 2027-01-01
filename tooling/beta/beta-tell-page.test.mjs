import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const { Window } = createRequire(new URL('../../apps/customer/package.json', import.meta.url))('happy-dom');
const PAGE = fs.readFileSync(new URL('./beta-tell-page.js', import.meta.url), 'utf8');

/** The button's own page script in a page of its own, with a clock, a microphone and a line that the test holds. */
async function page(t, letters = [], { jotted, deaf = false } = {}) {
  const window = new Window({
    url: 'https://beta.example.test/desk',
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  t.after(() => window.happyDOM.close());
  const door = { me: 'ann', open: true },
    posts = [],
    sent = [],
    recorders = [],
    waiting = new Map();
  let now = 1_000,
    timers = 0;
  const later =
    (again) =>
    (f, ms = 0, ...given) => (waiting.set(++timers, { f: () => f(...given), at: now + ms, every: again ? ms : 0 }), timers);
  class MediaRecorder {
    static isTypeSupported = (type) => /^(?:audio|video)\/webm/.test(type);
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    constructor(stream, { mimeType } = {}) {
      if (mimeType) this.mimeType = mimeType;
      this.stream = stream;
      recorders.push(this);
    }
    start() {
      this.state = 'recording';
    }
    piece() {
      this.ondataavailable({ data: new window.Blob(['bits of a voice']) });
    }
    requestData() {
      this.piece();
    }
    stop() {
      this.state = 'inactive';
      this.piece();
      this.onstop();
    }
  }
  const tracks = [],
    microphone = async () => {
      const track = { readyState: 'live', stop: () => (track.readyState = 'ended') };
      tracks.push(track);
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
    refused = async () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })),
    screen = async () => {
      const track = { readyState: 'live', stop: () => (track.readyState = 'ended') };
      tracks.push(track);
      return { getVideoTracks: () => [track] };
    };
  Object.assign(window, {
    MediaRecorder,
    MediaStream: class {
      constructor(given) {
        this.given = given;
      }
    },
    setTimeout: later(false),
    setInterval: later(true),
    clearTimeout: (id) => waiting.delete(id),
    clearInterval: (id) => waiting.delete(id),
    fetch: async (url, init) => {
      if (!door.open) throw new TypeError('no line');
      if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => ({ me: door.me, letters }) };
      posts.push(url);
      if (url.endsWith('/send') && JSON.parse(init.body).me !== door.me) return { ok: false, status: 403 };
      if (url.endsWith('/send')) sent.push(JSON.parse(init.body));
      return { ok: true, status: 200 };
    },
  });
  // The clock on the wall goes on while a computer sleeps, the other one stands still.
  let slept = 0;
  const RealDate = window.Date;
  window.Date = class extends RealDate {
    static now = () => 1_798_000_000_000 + now + slept;
  };
  Object.defineProperty(window, 'performance', { value: { now: () => now } });
  Object.defineProperty(window.navigator, 'mediaDevices', {
    value: { getUserMedia: deaf ? refused : microphone, getDisplayMedia: screen },
  });
  const pen = new Proxy({}, { get: () => () => {}, set: () => true });
  window.HTMLCanvasElement.prototype.getContext = () => pen;
  window.document.documentElement.dataset.feedback = '';
  window.document.body.innerHTML = '<button data-tell="">Feedback</button><input id="amount"><button id="buy">Buy</button>';
  window.document.elementFromPoint = () => null;
  if (jotted) window.localStorage.setItem(`beta-tell-typed-${jotted.id}`, JSON.stringify(jotted));
  // The desk's own keys and presses.
  const heard = [];
  for (const type of ['keydown', 'pointerdown', 'click'])
    window.document.addEventListener(type, (e) => heard.push(`${type} ${e.key ?? ''}`.trim()));
  window.eval(PAGE);
  // Promises of the page that are under way get to their end.
  const settled = async () => {
    for (let n = 0; n < 60; n++) await Promise.resolve();
  };
  await settled();
  const shade = window.document.getElementById('beta-tell').shadowRoot,
    $ = (q) => shade.querySelector(q);
  const fire = async (to, type, more = {}) => {
    const e = new window[type.startsWith('key') ? 'KeyboardEvent' : 'MouseEvent'](type, {
      bubbles: true,
      composed: true,
      cancelable: true,
      ...more,
    });
    // This stand-in for a browser takes every Alt for AltGraph.
    e.getModifierState = () => false;
    for (const [name, value] of Object.entries(more)) if (e[name] !== value) Object.defineProperty(e, name, { value });
    to.dispatchEvent(e);
    await settled();
  };
  return {
    $,
    door,
    posts,
    sent,
    window,
    sleep: (seconds) => (slept += seconds * 1000),
    heard,
    fire,
    open: () => fire(window.document.querySelector('[data-tell]'), 'click'),
    key: (key, more) => fire($('textarea') ?? window.document.body, 'keydown', { key, ...more }),
    async type(words) {
      $('textarea').value = words;
      await fire($('textarea'), 'input');
    },
    rows: () => [...shade.querySelectorAll('.said > div')].map((one) => [...one.children].map((el) => el.textContent)),
    track: () => tracks.at(-1),
    recorder: () => recorders.at(-1),
    async press(q) {
      $(q).dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
      await settled();
    },
    /** Time goes by, with a piece of the voice every two seconds as the recorder gives them. */
    async goBy(seconds) {
      for (let n = 0; n < seconds; n++) {
        now += 1_000;
        if (n % 2 && recorders.at(-1)?.state === 'recording') recorders.at(-1).piece();
        for (const [id, one] of [...waiting].filter(([, due]) => due.at <= now)) {
          if (one.every) one.at = now + one.every;
          else waiting.delete(id);
          one.f();
        }
        await settled();
      }
    },
  };
}

// Catches: words lost when the bubble closes, an old line in a new bubble, a second message for one Enter, a letter typed here that is a key of the desk.
test('Enter sends and the bubble stays; what was not sent stands in the next one, which is otherwise empty', async (t) => {
  const p = await page(t);
  await p.open();
  await p.type('The chart jumps');
  await p.key('Enter', { shiftKey: true });
  assert.equal(p.rows().length, 0);
  await p.key('b');
  await p.key('Enter');
  await p.key('Enter', { repeat: true });
  await p.goBy(12);
  await p.type('And it stays there');
  await p.key('Enter');
  await p.goBy(12);
  assert.deepEqual(p.rows(), [
    ['The chart jumps', 'Sent'],
    ['And it stays there', 'Sent'],
  ]);
  assert.deepEqual(
    p.sent.map(({ typed }) => typed),
    ['The chart jumps', 'And it stays there'],
  );
  assert.equal(p.sent[0].bubble, p.sent[1].bubble);
  assert.notEqual(p.sent[0].id, p.sent[1].id);
  await p.type('half a thought');
  await p.key('Escape');
  assert.equal(p.$('.sheet').hidden, true);
  assert.deepEqual(p.heard, [], 'the desk hears nothing of it');

  // The key opens it from a field as well, and the letter it would write stays out.
  await p.fire(p.window.document.getElementById('amount'), 'keydown', { key: '†', code: 'KeyT', altKey: true });
  assert.equal(p.$('textarea').value, 'half a thought');
  assert.deepEqual(p.rows(), []);
  await p.key('Enter');
  await p.goBy(12);
  assert.equal(p.sent.length, 3);
  assert.notEqual(p.sent[2].bubble, p.sent[0].bubble);
  // A press in the app closes it and is still a press in the app.
  await p.fire(p.window.document.getElementById('buy'), 'pointerdown');
  assert.equal(p.$('.sheet').hidden, true);
  assert.deepEqual(p.heard, ['pointerdown']);
  await p.open();
  assert.equal(p.$('textarea').value, '');
  assert.equal(p.sent.length, 3);
});

// Catches: an answer that was begun, called kept, and never shown again once its question had been seen or was gone.
test('an answer that was not sent comes back with its question, and without it once the question is gone', async (t) => {
  const letters = [{ id: '0123abcd-1', at: 1, words: 'Which chart?', asks: true, seen: false }],
    p = await page(t, letters);
  const again = async (way) => {
    await way();
    assert.match(p.$('.line').textContent, /kept for next time/);
    await p.open();
    return [p.$('.ours').textContent, p.$('textarea').value];
  };
  await p.open();
  await p.type('The big one');
  assert.deepEqual(await again(() => p.key('Escape')), ['Which chart?', 'The big one']);
  assert.deepEqual(await again(() => p.fire(p.window.document.getElementById('buy'), 'pointerdown')), ['Which chart?', 'The big one']);
  // Another question has a bubble of its own, and what was written waits for the next one.
  letters[0].seen = true;
  letters.push({ id: '0123abcd-2', at: 2, words: 'Is it back?', asks: true, seen: false });
  await p.goBy(61);
  assert.deepEqual(await again(() => p.key('Escape')), ['Is it back?', '']);
  await p.key('Escape');
  await p.open();
  assert.deepEqual([p.$('.ours').textContent, p.$('textarea').value], ['Which chart?', 'The big one']);
  letters.length = 0;
  await p.goBy(61);
  assert.deepEqual(await again(() => p.key('Escape')), ['', 'The big one']);
  await p.key('Enter');
  await p.goBy(12);
  assert.deepEqual(
    p.sent.map(({ typed, answers }) => [typed, answers]),
    [['The big one', null]],
  );
});

// Catches: somebody else's words, pictures or voice in the bubble of the one who signed in after them in the same browser.
test('what somebody did not send is shown and sent only for exactly them, and waits for them', async (t) => {
  const p = await page(t),
    reopened = async () => {
      if (!p.$('.sheet').hidden) await p.key('Escape');
      await p.open();
      return p.$('textarea').value;
    };
  await p.open();
  await p.type('my balance is');
  assert.equal(await reopened(), 'my balance is');
  // Somebody else signs in, in another tab, while it stands there. Then the door is asked again.
  p.door.me = 'bob';
  await p.goBy(61);
  assert.equal(p.$('.sheet').hidden, true);
  assert.equal(p.$('textarea'), null);
  assert.equal(await reopened(), '');
  await p.type('this is bob');
  await p.key('Enter');
  await p.goBy(12);
  assert.deepEqual(
    p.sent.map(({ me, typed }) => [me, typed]),
    [['bob', 'this is bob']],
  );
  // At once, before the door was asked again: what bob types now isn't ann's, and hers comes back to her.
  await p.key('Escape');
  p.door.me = 'ann';
  await p.open();
  assert.equal(p.$('textarea').value, 'my balance is');
  await p.key('Escape');
  p.door.me = 'bob';
  const opening = p.open();
  p.$('textarea').value = 'bob again';
  await p.fire(p.$('textarea'), 'input');
  await opening;
  assert.equal(p.$('textarea').value, 'bob again');
  await p.key('Enter');
  await p.goBy(12);
  assert.deepEqual([p.sent.at(-1).me, p.sent.at(-1).typed, p.sent.length], ['bob', 'bob again', 2]);
  // Without an answer nothing that is stored is shown, and it is there again with the next one.
  await p.type('bob, later');
  await p.key('Escape');
  p.door.open = false;
  assert.equal(await reopened(), '');
  p.door.open = true;
  assert.equal(await reopened(), 'bob, later');
});

test('a stored message of somebody else stays stored, also when it was ready to go', async (t) => {
  const p = await page(t, [], {
    jotted: { id: 'a'.repeat(16), bubble: 'b'.repeat(16), me: 'zoe', state: 'draft', at: 5, typed: 'zoe wrote this', parts: [] },
  });
  await p.open();
  assert.equal(p.$('textarea').value, '');
  await p.key('Escape');
  p.door.me = 'zoe';
  await p.open();
  assert.equal(p.$('textarea').value, 'zoe wrote this');
  // Hers goes out only while she is the one who is signed in.
  p.door.me = 'ann';
  await p.key('Enter');
  await p.goBy(70);
  assert.deepEqual(p.sent, []);
  p.door.me = 'zoe';
  await p.goBy(130);
  assert.deepEqual(
    p.sent.map(({ me, typed }) => [me, typed]),
    [['zoe', 'zoe wrote this']],
  );
});

// Catches: a clock that counts what is being said twice, and a microphone that ends at half of the ten minutes it promises.
test('the clock tells how long somebody has been talking, and the microphone stays for ten minutes', async (t) => {
  const p = await page(t);
  await p.open();
  await p.press('.mic');
  assert.equal(p.recorder().state, 'recording');
  await p.goBy(31);
  assert.equal(p.$('.time').textContent, '0:31');
  await p.press('.mic');
  assert.equal(p.$('.time').textContent, '0:31');
  // They go on: the second piece counts on from the first.
  await p.press('.mic');
  await p.goBy(9);
  assert.equal(p.$('.time').textContent, '0:40');
  await p.goBy(555);
  assert.equal(p.recorder().state, 'recording');
  await p.goBy(6);
  assert.equal(p.recorder().state, 'inactive');
  assert.match(p.$('.note').textContent, /ten minutes/);
  await p.press('.send');
  await p.goBy(12);
  assert.equal(p.sent.length, 1);
  assert.deepEqual(
    p.sent[0].parts.map(({ name, seconds }) => [name, Math.round(seconds)]),
    [
      ['voice-1', 31],
      ['voice-2', 569],
    ],
  );
  assert.deepEqual(p.rows(), [['Voice 10:00', 'Sent']]);
});

test('a microphone that is taken away says so, and what was said is still sent', async (t) => {
  const p = await page(t);
  await p.open();
  await p.press('.mic');
  await p.goBy(8);
  p.track().onended();
  await p.goBy(1);
  assert.match(p.$('.note').textContent, /cut off\. What you said is still here/);
  await p.press('.send');
  await p.goBy(12);
  assert.deepEqual(
    p.sent[0].parts.map((one) => one.name),
    ['voice-1'],
  );
});

// Catches: a recording that ends at a press in the app, one that says nothing of its missing sound, and one that is lost when it is stopped.
test('the screen is recorded while they trade, says when there is no sound, and stands in the bubble once it is stopped', async (t) => {
  for (const deaf of [false, true]) {
    const p = await page(t, [], { deaf });
    await p.open();
    await p.type('look');
    await p.press('[data-do=film]');
    assert.equal(p.$('.sheet').hidden, true);
    assert.equal(p.$('.film').hidden, false);
    assert.equal(p.recorder().stream.given.length, deaf ? 1 : 2);
    await p.goBy(42);
    await p.fire(p.window.document.getElementById('buy'), 'pointerdown');
    await p.fire(p.window.document.getElementById('buy'), 'click');
    assert.equal(p.recorder().state, 'recording');
    assert.equal(p.$('.film .long').textContent, '0:42');
    assert.equal(p.$('.film em').textContent, deaf ? 'No sound' : '');
    await p.press('[data-do=cut]');
    await p.goBy(4);
    assert.match(p.posts.at(-1), /\/left\?id=/, 'our machine learns that they ended it themselves');
    assert.ok(!p.posts.slice(0, -1).some((one) => one.includes('/left')));
    assert.equal(p.recorder().state, 'inactive');
    assert.equal(p.track().readyState, 'ended');
    assert.deepEqual([p.$('.film').hidden, p.$('.sheet').hidden, p.$('textarea').value], [true, false, 'look']);
    assert.equal(p.$('.clip span').textContent, '0:42');
    await p.key('Enter');
    await p.goBy(12);
    const [video] = p.sent[0].parts.filter(({ name }) => name === 'video-1');
    assert.ok(video.pieces > 5 && video.seconds === 42, JSON.stringify(video));
    assert.deepEqual(p.rows(), [['look\nRecording 0:42', 'Sent']]);
  }
});

test('a recording is its own person’s: it ends when somebody else signs in, and goes out once they are back', async (t) => {
  const p = await page(t);
  await p.open();
  await p.press('[data-do=film]');
  await p.goBy(40);
  p.door.me = 'bob';
  await p.goBy(30);
  assert.equal(p.recorder().state, 'inactive');
  assert.deepEqual([p.$('.film').hidden, p.$('.sheet').hidden], [true, true]);
  await p.open();
  assert.equal(p.$('.clip'), null);
  await p.goBy(30);
  assert.deepEqual(p.sent, []);
  p.door.me = 'ann';
  await p.goBy(90);
  assert.deepEqual(
    p.sent.map(({ me, parts }) => [me, parts.some(({ name }) => name === 'video-1')]),
    [['ann', true]],
  );
});

const filmed = (p) => p.sent.at(-1).parts.filter(({ name }) => name.startsWith('video-'));

// Catches: a long recording that ends at minute ten, keeps hours of film in the browser, or loses what was said while there was no line.
test('a recording goes on for two hours, over a lost line, and knows which room they were in', async (t) => {
  const p = await page(t),
    pieces = () => p.posts.filter((url) => url.includes('/part?') && url.includes('video-1')).map((url) => Number(/&n=(\d+)/.exec(url)[1]));
  await p.open();
  await p.press('[data-do=film]');
  await p.goBy(100);
  const before = pieces().length;
  assert.ok(before > 40);
  p.door.open = false;
  await p.goBy(100);
  p.window.happyDOM.setURL('https://beta.example.test/markets?tab=hot');
  await p.goBy(20);
  assert.equal(pieces().length, before);
  p.door.open = true;
  await p.goBy(20);
  const all = pieces();
  assert.deepEqual(all, [...all.keys()], 'every piece once, in order');
  await p.goBy(7_100 - 240);
  assert.equal(p.recorder().state, 'recording');
  assert.equal(p.$('.film .long').textContent, '118:20');
  await p.goBy(110);
  assert.equal(p.recorder().state, 'inactive');
  assert.match(p.$('.note').textContent, /two hours/);
  await p.key('Enter');
  await p.goBy(12);
  const [video] = filmed(p);
  assert.ok(Math.abs(video.seconds - 7_200) < 3);
  assert.deepEqual(video.rooms, [
    { at: 0, where: '/desk' },
    { at: 201, where: '/markets?tab=hot' },
  ]);
});

// Catches: "this one here" with nobody able to say what the mouse was on, and what they typed or a code they see being kept with it.
test('a recording knows what the mouse was on and what they pressed, and nothing of what they typed', async (t) => {
  const p = await page(t),
    { document: doc } = p.window;
  doc.body.insertAdjacentHTML(
    'beforeend',
    '<form aria-label="Order"><button id="cta"><span><svg><path id="in"></path></svg>Review · long</span></button><input id="size" placeholder="Size" value="1234"></form><div id="key"><code>abandon ability</code></div><p id="last">Last words</p>',
  );
  const over = async (id, seconds) => {
    doc.elementFromPoint = () => doc.getElementById(id);
    p.window.dispatchEvent(new p.window.MouseEvent('pointermove', { clientX: 5, clientY: 5 }));
    await p.goBy(seconds);
  };
  await p.open();
  await p.press('[data-do=film]');
  await over('in', 10);
  doc.getElementById('in').dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, composed: true }));
  await over('size', 10);
  await over('key', 10);
  await over('last', 10);
  await p.press('[data-do=cut]');
  await p.goBy(4);
  await over('cta', 4);
  await p.key('Enter');
  await p.goBy(12);
  const [{ points }] = filmed(p);
  assert.deepEqual(
    points.map(({ words, press }) => (press ? `pressed ${words}` : words)),
    ['Review · long · Order', 'pressed Review · long · Order', 'Size · Order', '', 'Last words'],
  );
  assert.ok(points[2].at >= 10 && points[2].at < 12);
  assert.doesNotMatch(JSON.stringify(points), /1234|abandon/);
});

// Catches: every minute after a nap of the laptop being a wrong one.
test('a computer that slept ends the recording, and the next one goes into the same bubble', async (t) => {
  const p = await page(t);
  await p.open();
  await p.press('[data-do=film]');
  await p.goBy(60);
  p.sleep(1_800);
  await p.goBy(4);
  assert.match(p.$('.note').textContent, /slept/);
  assert.equal(p.$('.clip span').textContent, '1:01');
  await p.press('[data-do=film]');
  await p.goBy(30);
  await p.press('[data-do=cut]');
  await p.goBy(4);
  await p.key('Enter');
  await p.goBy(12);
  assert.deepEqual(
    filmed(p).map(({ name, seconds }) => [name, Math.round(seconds / 10)]),
    [
      ['video-1', 6],
      ['video-2', 3],
    ],
  );
});
