// What Bombadil may do on the desk. Random clicks alone rarely place an order, so the steps a trader takes are offered when they are possible, as real
// presses on the real buttons, beside everything else there is to press, the browser's own buttons, and bad weather.
import { extract, getFingerprint, registerCustomAction, actions as offers, weighted } from '@antithesishq/bombadil/browser';
import { isAction } from '@antithesishq/bombadil/actions';
import { back, clicks, forward, hovers, inputs, reload, scroll, waitOnce } from '@antithesishq/bombadil/browser/defaults/actions';

/** Pressing these ends the run for a reason that is no fault. */
const ENDS = /\b(sign|log) ?out\b|\b(close|delete|freeze|lock)\b.*\baccount\b|language|sign in with|start over/i;
const called = (f) => [f.accessibleName, f.textContent].filter(Boolean).join(' ');

/** The buttons of a trade that can be pressed now, each with what it is. */
const steps = extract((state) => {
  const { document, window } = state;
  const clear = (e) => {
    const r = e.getBoundingClientRect();
    const point = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    if (!r.width || point.x < 0 || point.y < 0 || point.x > window.innerWidth || point.y > window.innerHeight) return null;
    const top = document.elementFromPoint(point.x, point.y);
    return top && (e === top || e.contains(top)) ? point : null;
  };
  const found = [];
  const add = (is, all) => {
    for (const e of all) {
      const point = !e.disabled && e.checkVisibility() && clear(e);
      if (point) found.push({ is, at: { fingerprint: getFingerprint(e), point } });
    }
  };
  const all = (s) => [...document.querySelectorAll(s)];
  add('confirm', all('dialog.review[open] .confirmFoot button'));
  add('tick', all('dialog.review[open] input[type=checkbox]'));
  add('review', all('form[aria-label^="Order for"] button[type=submit]'));
  add('side', all('form[aria-label^="Order for"] .side button, form[aria-label^="Order for"] .method button:not(.manualMark)'));
  add('field', all('form[aria-label^="Order for"] .field input, dialog[open] .field input, [role=dialog] .field input'));
  add('position', all('table.openPositions .rowActions button, table.openPositions td:nth-child(9) button'));
  add('order', all('table.openOrders tbody button:not([data-goes])'));
  add('window', all('dialog[open] button').filter((e) => /^Review/.test(e.innerText)));
  add('market', all('[data-goes^="coin "]'));
  const box = document.activeElement;
  return { found, typing: box?.matches?.('input[inputmode=decimal], input[inputmode=numeric]') ?? false, form: !!document.querySelector('form[aria-label^="Order for"]') };
});
const press = (is, as = 'Click') => offers(() => steps.current.found.filter((one) => one.is === is).map((one) => ({ [as]: one.at })));

/** Writes into the ticket as typing does, so that the app hears it. */
const fill = registerCustomAction('fill the ticket', async (document, window, label, value) => {
  const input = document.querySelector(`form[aria-label^="Order for"] .field[data-label="${label}"] input`);
  if (!input) return;
  input.focus();
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});
const sky = registerCustomAction('weather', async (_document, window, kind, coin, by) => {
  await window.fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind, coin, by }) });
});

const SIZES = ['100', '250', '1000', '5000', '9999', '0.5%', '2k', '0', '-5', '0.00001', '1e5', '=1000/3', '12,5', '100000'];
const PRICES = ['57000', '59000', '60500', '63000', '2900', '3050', '3300', '140', '149', '151', '170', '0', '1'];
const filling = offers(() =>
  steps.current.form
    ? [...SIZES.slice(0, 6).map((v) => fill('Size', v)), ...PRICES.slice(0, 11).flatMap((v) => [fill('Limit price', v), fill('Stop loss price', v)])]
    : [],
);
const typing = offers(() => (steps.current.typing ? [...SIZES, ...PRICES].map((text) => ({ TypeText: { text } })) : []));
const keys = offers(() => [13, 27, 83, 77, 66, 72, 67, 82, 191].map((code) => ({ PressKey: { code } })));
const moves = offers(() => ['BTC', 'ETH', 'SOL'].flatMap((coin) => [0.9, 0.97, 0.995, 1.005, 1.03, 1.1].map((by) => sky('price', coin, by))));
const storms = offers(() => ['lost answer', 'never arrives', 'slow', 'down', 'half', 'cut'].map((kind) => sky(kind, 'BTC', 1)));

const safe = clicks.filter((one) => !(isAction(one, 'Click') && ENDS.test(called(one.Click.fingerprint))));

export const actions = weighted([
  [60, press('confirm')],
  [14, press('confirm', 'DoubleClick')],
  [30, press('tick')],
  [30, press('review')],
  [30, press('window')],
  [26, filling],
  [14, press('side')],
  [10, press('field')],
  [18, typing],
  [26, press('position')],
  [6, press('position', 'DoubleClick')],
  [14, press('order')],
  [5, press('market')],
  [50, safe],
  [5, inputs],
  [8, keys],
  [6, scroll],
  [3, hovers],
  [4, back],
  [2, forward],
  [4, reload],
  [12, moves],
  [7, storms],
  [6, waitOnce],
]);
