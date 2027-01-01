import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const { Window } = createRequire(new URL('../../apps/customer/package.json', import.meta.url))('happy-dom');
const PAGE = fs.readFileSync(new URL('./beta-tell-page.js', import.meta.url), 'utf8');

/** The button's own page script in a page of its own, with a clock, a microphone and a line that the test holds. */
async function page(t) {
  const window = new Window({
    url: 'https://beta.example.test/desk',
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  t.after(() => window.happyDOM.close());
  const sent = [],
    recorders = [],
    waiting = new Map();
  let now = 1_000,
    timers = 0;
  const later =
    (again) =>
    (f, ms = 0, ...given) => (waiting.set(++timers, { f: () => f(...given), at: now + ms, every: again ? ms : 0 }), timers);
  class MediaRecorder {
    static isTypeSupported = (type) => type.startsWith('audio/webm');
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    constructor() {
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
    };
  Object.assign(window, {
    MediaRecorder,
    setTimeout: later(false),
    setInterval: later(true),
    clearTimeout: (id) => waiting.delete(id),
    clearInterval: (id) => waiting.delete(id),
    fetch: async (url, init) => {
      if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => ({ me: 'ann', letters: [] }) };
      if (url.endsWith('/send')) sent.push(JSON.parse(init.body));
      return { ok: true, status: 200 };
    },
  });
  Object.defineProperty(window, 'performance', { value: { now: () => now } });
  Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: microphone } });
  const pen = new Proxy({}, { get: () => () => {}, set: () => true });
  window.HTMLCanvasElement.prototype.getContext = () => pen;
  window.document.body.innerHTML = '<button>Buy</button>';
  window.document.elementsFromPoint = () => [];
  window.eval(PAGE);
  // Promises of the page that are under way get to their end.
  const settled = async () => {
    for (let n = 0; n < 60; n++) await Promise.resolve();
  };
  await settled();
  const shade = window.document.getElementById('beta-tell').shadowRoot,
    $ = (q) => shade.querySelector(q);
  return {
    $,
    sent,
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

// Catches: a clock that counts what is being said twice, and a microphone that ends at half of the ten minutes it promises.
test('the clock tells how long somebody has been talking, and the microphone stays for ten minutes', async (t) => {
  const p = await page(t);
  await p.press('.tab');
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
  assert.equal(p.$('.line').textContent, 'Sent.');
});

test('a microphone that is taken away says so, and what was said is still sent', async (t) => {
  const p = await page(t);
  await p.press('.tab');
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

test('somebody thinks aloud while trading: the sheet is away, the button says that it listens, and one press brings it back', async (t) => {
  const p = await page(t),
    tab = () => p.$('.tab');
  await p.press('.tab');
  await p.press('[data-do=trade]');
  assert.equal(p.$('.sheet').hidden, true);
  assert.equal(p.recorder().state, 'recording');
  await p.goBy(75);
  assert.ok(tab().classList.contains('on'));
  assert.match(tab().getAttribute('aria-label'), /Listening, 1:15/);
  await p.press('.tab');
  assert.equal(p.$('.sheet').hidden, false);
  assert.equal(p.$('.time').textContent, '1:15');
  assert.ok(!tab().classList.contains('on'));
  // Away again until the ten minutes are over: it stops, says so, and nothing is sent by itself.
  await p.press('[data-do=trade]');
  await p.goBy(530);
  assert.equal(p.recorder().state, 'inactive');
  assert.ok(!tab().classList.contains('on'));
  assert.equal(p.$('.dot').hidden, false);
  assert.match(p.$('.line').textContent, /ten minutes.*Send what you said/);
  assert.equal(p.sent.length, 0);
  await p.press('.line button');
  await p.press('.send');
  await p.goBy(12);
  assert.equal(p.sent.length, 1);
  assert.equal(p.$('.line').textContent, 'Sent.');
});
