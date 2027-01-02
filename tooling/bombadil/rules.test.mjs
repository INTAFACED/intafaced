// What the phone's Home says of ten trades, held against the exchange by the rule itself. `node --test tooling/bombadil/rules.test.mjs`
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

// Bombadil's own package is only there while it plays. Of it the rules need a way to look at the page.
const AS = 'data:text/javascript,';
const STUBS = {
  '@antithesishq/bombadil': `${AS}export const always = (holds) => holds;`,
  '@antithesishq/bombadil/browser': `${AS}export const extract = (look) => (globalThis.__look = { current: null, look });`,
  '@antithesishq/bombadil/browser/defaults/properties': `${AS}export const noUncaughtExceptions = 1, noUnhandledPromiseRejections = 1;`,
  './moves.ts': `${AS}export const actions = [];`,
};
registerHooks({
  resolve: (name, from, next) => (STUBS[name] ? { url: STUBS[name], shortCircuit: true } : next(name, from)),
});
const { nothingCrashes, nothingOfAnother, positionsAreReal } = await import('./rules.ts');
const cell = globalThis.__look;
const { Window } = createRequire(path.join(import.meta.dirname, '../../apps/customer/package.json'))('happy-dom');

const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'AVAX', 'LINK', 'LTC'];
/** At the exchange: ten trades, the last two the smallest. Together those two make −$7.50. */
const TEN = COINS.map((coin, i) => ({
  market: `${coin}-PERP`,
  side: 'long',
  size: '1',
  mark: String(1000 - i * 50),
  pnl: ['-10', '2.5'][i - 8] ?? '1',
}));
const row = (p) =>
  `<button class="ln-row trade"><span class="ln"><b>${p.market.split('-')[0]}<em>5×</em></b> <small><span class="long">Long</span> $${p.mark}</small></span><span class="track"></span></button>`;
const fold = (words, names, makes) =>
  `<button class="ln-row have others"><span class="ln"><b>${words}</b> <small>${names}</small></span><span class="lb"><b><span>${makes}</span></b> <small>together</small></span></button>`;
/** Whether the rule still holds after Home has stood like this for 15 seconds of good weather. */
function holds(rows, folded) {
  const window = new Window({ url: 'https://app.test/home', width: 390, height: 844 });
  const { document } = window;
  document.body.innerHTML = `<button data-goes="worth">All</button><section class="trades">${rows.map(row).join('')}${folded}</section>`;
  // happy-dom lays nothing out, and here everything is in sight.
  window.Element.prototype.checkVisibility = () => true;
  const now = Date.now;
  const began = now();
  const was = globalThis.document;
  globalThis.document = document;
  try {
    for (let second = 0; second <= 15; second++) {
      Date.now = () => began + second * 1000;
      window.__truth = { at: Date.now(), calmFor: 60_000, who: 'a', positions: TEN, orders: [], wrong: [], prices: { ETH: 3000 } };
      cell.current = cell.look({ document, window });
    }
  } finally {
    Date.now = now;
    globalThis.document = was;
  }
  return positionsAreReal();
}
const eight = TEN.slice(0, 8);

// Catches: the false alarm of #23602, two trades that are folded taken for two that are missing.
test('trades that the phone folds into one line are not missing', () => {
  assert.ok(holds(eight, fold('2 more trades', 'LINK, LTC', '−$7.50')));
  // Only as many names as have room stand there.
  assert.ok(holds(eight, fold('2 more trades', 'LINK', '−$7.50')));
  assert.ok(holds(TEN, fold('Show fewer', '', '')));
});
test('a trade that is really missing is still found, with a folded line and without', () => {
  assert.ok(!holds(eight, ''));
  assert.ok(!holds(eight, fold('1 more trade', 'LINK', '−$10.00')));
  assert.ok(!holds(TEN.slice(0, 7), fold('2 more trades', 'LINK, LTC', '−$7.50')));
  assert.ok(!holds(TEN.slice(0, 9), ''));
});
test('the folded line names its own trades and says what they make together', () => {
  assert.ok(!holds(eight, fold('2 more trades', 'LINK, BTC', '−$7.50')));
  assert.ok(!holds(eight, fold('2 more trades', 'LINK, LTC', '+$7.50')));
  assert.ok(!holds(eight, fold('2 more trades', 'LINK, LTC', '–')));
});

/** Nobody is in, and the sheet for the code stands there for four seconds. `typed`: what was written at the door, and after how many changes of who is in. */
function strangersAtTheDoor(words, { typed = null, who = null } = {}) {
  const window = new Window({ url: 'https://app.test/register', width: 390, height: 844 });
  window.document.body.innerHTML = `<div class="sh on"><h2>Enter verification code</h2><p>${words}</p></div>`;
  window.Element.prototype.checkVisibility = () => true;
  if (typed) window.sessionStorage.setItem('typed at the door', JSON.stringify(typed));
  const name = (one) => ({ what: 'name', find: `${one}@local-test\\.invalid` });
  const [now, was] = [Date.now, globalThis.document];
  const began = now();
  globalThis.document = window.document;
  try {
    for (let second = 0; second <= 4; second++) {
      Date.now = () => began + second * 1000;
      const [own, strangers] = who === null ? [[], [name('first'), name('second')]] : [[name('second')], [name('first')]];
      window.__truth = {
        at: Date.now(),
        since: began - 9000,
        calmFor: 60_000,
        who,
        changes: 1,
        own,
        strangers,
        positions: [],
        orders: [],
        wrong: [],
      };
      cell.current = cell.look({ document: window.document, window });
    }
  } finally {
    Date.now = now;
    globalThis.document = was;
  }
  return !nothingOfAnother();
}
const sentTo = (name) => `We sent a code to <b>${name}@local-test.invalid</b>.`;
const typed = (name, changes = 1) => ({ typed: { changes, names: [`${name}@local-test.invalid`] } });

// Catches: the false alarm of project-state#6190, 2 January: whoever types their address at the door reads it back in the next sheet.
test('the address somebody has just typed at the door is no stranger there', () => {
  assert.ok(!strangersAtTheDoor(sentTo('second'), typed('second')));
});
test('the address of the one who left still is, and so is a typed one in any other words or once somebody is in', () => {
  assert.ok(strangersAtTheDoor(sentTo('first')));
  assert.ok(strangersAtTheDoor(sentTo('first'), typed('second')));
  assert.ok(strangersAtTheDoor(sentTo('first'), typed('first', 0)), 'typed before they left');
  assert.ok(strangersAtTheDoor('Welcome back, first@local-test.invalid', typed('first')));
  assert.ok(strangersAtTheDoor(sentTo('first'), { ...typed('first'), who: 1 }));
});

// Catches: #23766, a part of the app that stopped and a rule that waited for other words. They are read from the app, so that new words there are missed here.
test('a page or a box that stopped is a crash, in the words the app has for it', () => {
  const says = (words) => {
    const window = new Window({ url: 'https://app.test/home', width: 1440, height: 900 });
    window.document.body.innerHTML = `<p>${words}</p>`;
    window.Element.prototype.checkVisibility = () => true;
    window.__truth = { at: Date.now(), calmFor: 60_000, who: 'a', positions: [], orders: [], wrong: [], prices: {} };
    const was = globalThis.document;
    globalThis.document = window.document;
    try {
      cell.current = cell.look({ document: window.document, window });
    } finally {
      globalThis.document = was;
    }
    return !nothingCrashes();
  };
  const app = (file) => readFileSync(path.join(import.meta.dirname, '../../apps/customer/src', file), 'utf8');
  const words = [
    /up \? '([^']+)' : 'Our server/.exec(app('app/stopped.ts')),
    /\? '(Something [^']+)'/.exec(app('app/stopped.ts')),
    /role="alert"[^]*?<p>([^<]+)<\/p>/.exec(app('next/ui/columns/guard.tsx')),
    /<p>([^<]+ stopped[^<]*)<\/p>/.exec(app('next/ui/desk/boxes/Boxes.tsx')),
  ].map((found) => found?.[1]);
  for (const one of words) assert.ok(one && says(one), `${one}`);
  assert.ok(!says('Stop loss 2,900. The price stopped rising.'));
});
