// What the phone's Home says of ten trades, held against the exchange by the rule itself. `node --test tooling/bombadil/rules.test.mjs`
import assert from 'node:assert/strict';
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
const { positionsAreReal } = await import('./rules.ts');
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
