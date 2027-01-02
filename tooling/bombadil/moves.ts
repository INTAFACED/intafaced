// What Bombadil may do on the desk. Random clicks alone rarely place an order, so the steps a trader takes are offered when they are possible, as real
// presses on the real buttons, beside everything else there is to press, the browser's own buttons, and bad weather.
import { extract, getFingerprint, registerCustomAction, actions as offers, weighted } from '@antithesishq/bombadil/browser';
import { isAction } from '@antithesishq/bombadil/actions';
import { back, clicks, forward, hovers, inputs, reload, scroll, waitOnce } from '@antithesishq/bombadil/browser/defaults/actions';

/** Pressing these ends the run for a reason that is no fault, or makes the robot blind: behind dots no figure can be compared. */
const ENDS = /hide my amounts|\b(sign|log) ?out\b|\b(close|delete|freeze|lock)\b.*\baccount\b|language|sign in with|start over/i;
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
  const form = all('form[aria-label^="Order for"]').find((e) => e.checkVisibility());
  add('confirm', all('dialog.review[open] .confirmFoot button'));
  add('tick', all('dialog.review[open] input[type=checkbox]'));
  add('review', all('form[aria-label^="Order for"] button[type=submit]'));
  add('side', all('form[aria-label^="Order for"] .side button, form[aria-label^="Order for"] .method button:not(.manualMark)'));
  add('field', all('form[aria-label^="Order for"] .field input, dialog[open] .field input, [role=dialog] .field input'));
  add('position', all('table.openPositions .rowActions button, table.openPositions td:nth-child(9) button'));
  add('order', all('table.openOrders tbody button:not([data-goes])'));
  add(
    'window',
    all('dialog[open] button').filter((e) => /^Review/.test(e.innerText)),
  );
  add(
    'market',
    all('[data-goes^="coin "]').filter((e) => /^coin (BTC|ETH|SOL)\b/.test(e.dataset.goes)),
  );
  add(
    'list',
    all('[role=tab]').filter((e) => /^(Positions|Open orders)/.test(e.innerText.trim())),
  );
  // Every other room has the same door back to the desk.
  if (!form)
    add(
      'desk',
      all('button').filter((e) => e.innerText.trim() === 'Desk'),
    );
  // The phone (ui/phone): a sheet over Home, its button to the review, and a hold that sends.
  const small = window.innerWidth < 700;
  const sheets = small ? all('.sh.on').filter((e) => e.checkVisibility()) : [];
  const sheet = sheets.at(-1);
  const inSheet = (s, words = /./) =>
    sheet ? [...sheet.querySelectorAll(s)].filter((e) => words.test(e.innerText || e.ariaLabel || '')) : [];
  add('hold', inSheet('.hold-box button.hold'));
  add('review', inSheet('button.go'));
  add('side', inSheet('button', /^(Long|Short|Market|Limit|Stop entry|[123]×|None|\d+%|Max)$/));
  add('field', inSheet('input[inputmode=decimal]'));
  add('position', inSheet('button', /^(Close|Close half|Close all|Move stop loss|Set take profit|Reverse)\b/));
  if (small)
    add(
      'market',
      all('button').filter((e) => /^(Bitcoin|Ethereum|Solana)\b/.test(e.innerText)),
    );
  add(
    'room',
    all('button').filter((e) => /^(Home|Money)$/.test(e.innerText.trim())),
  );
  const box = document.activeElement;
  return {
    found,
    typing: box?.matches?.('input[inputmode=decimal], input[inputmode=numeric]') ?? false,
    form: !!form,
    small: !!inSheet('input[aria-label="Worth"]').length,
    review: !!sheet?.querySelector('.hold-box') || all('dialog.review[open]').some((e) => e.checkVisibility()),
    mood: window.__truth?.mood ?? '',
    second: window.__truth ? ((window.__truth.at - window.__truth.began) / 1000) % 60 : 60,
    // Something on the page has been waiting for a while (rules.ts writes down since when).
    stuck: Object.values(window.__waited ?? {}).some((since) => Date.now() - since > 5000),
  };
});
const press = (is, as = 'Click') => offers(() => steps.current.found.filter((one) => one.is === is).map((one) => ({ [as]: one.at })));

/**
 * A step of our own that can't be done any more would leave the night green and empty: Bombadil only logs it. So it is written down, and the rule
 * `ourStepsWork` reads it.
 */
const ownStep = (name, does) =>
  registerCustomAction(name, async (document, window, ...args) => {
    try {
      await does(document, window, ...args);
    } catch (e) {
      window.__brokenStep = `${name}: ${e?.message ?? e}`;
    }
  });
/** Writes into the ticket as typing does, so that the app hears it. */
const fill = ownStep('fill the ticket', async (document, window, label, value) => {
  const input = document.querySelector(`form[aria-label^="Order for"] .field[data-label="${label}"] input`);
  if (!input) return;
  input.focus();
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});
/** A whole order as a trader types it: the side, market or limit, dollars, and a stop so many percent away. Review and Confirm are pressed by real presses. */
const draft = ownStep('write an order', async (document, window, side, type, dollars, away) => {
  const form = document.querySelector('form[aria-label^="Order for"]');
  if (!form) return;
  const frame = () => new Promise((ok) => window.setTimeout(ok, 60));
  const button = (name) => [...form.querySelectorAll('button')].find((e) => e.textContent.trim() === name);
  // Somebody who goes elsewhere in the middle of it leaves it unfinished.
  const here = () => form.isConnected && form.checkVisibility();
  const write = async (label, value) => {
    const box = () => form.querySelector(`.field[data-label="${label}"] input`);
    for (let i = 0; i < 20 && here() && !box(); i++) await frame();
    if (!here()) return;
    const input = box();
    if (!input) throw new Error(`no field ${label}`);
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const press = (name) => {
    if (!here()) return;
    const one = button(name);
    if (!one) throw new Error(`no button ${name}`);
    one.click();
  };
  press(side === 'long' ? 'Buy / Long' : 'Sell / Short');
  await frame();
  press(type);
  await frame();
  const unit = form.querySelector('[aria-label="Size in"]');
  if (unit && unit.textContent.trim() !== 'USDC') {
    unit.click();
    await frame();
    form.querySelector('[role=option][data-unit="quote"]')?.click();
    await frame();
  }
  await write('Size', dollars);
  const pair = [...form.querySelectorAll('.pair')].find((e) => /^Mark/.test(e.textContent));
  const mark = Number(pair?.lastElementChild?.textContent.replace(/[^\d.]/g, ''));
  if (!(mark > 0)) return;
  const at = (percent) => String(Number((mark * (1 + percent / 100)).toPrecision(5)));
  const sign = side === 'long' ? 1 : -1;
  if (type === 'limit') await write('Limit price', at(-0.3 * sign));
  const stop = form.querySelector('label[title="Stop loss"] input');
  if (!here()) return;
  if (!stop) throw new Error('no box for a stop');
  if (stop.checked !== away > 0) stop.click();
  await frame();
  if (away > 0) await write('Stop loss price', at(-away * sign));
});
/** The same on the phone: how much, and a stop so many percent away on the losing side. */
const thumbDraft = ownStep('write an order on the phone', async (document, window, dollars, away) => {
  const sheet = [...document.querySelectorAll('.sh.on')].filter((e) => e.checkVisibility()).at(-1);
  const worth = sheet?.querySelector('input[aria-label="Worth"]');
  if (!worth) return;
  const words = sheet.innerText.replace(/\s+/g, ' ');
  const price = Number(/(?:rises|falls) ([\d.,]+)/.exec(words)?.[1].replace(/,/g, ''));
  const write = (input, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  write(worth, dollars);
  await new Promise((ok) => window.setTimeout(ok, 60));
  // Against their own trade it only makes that smaller, and then there is nothing to put a stop on. The Pro page is another form, with a distance for it.
  const isPro = sheet.querySelector('[role=switch].p-switch')?.ariaChecked === 'true';
  if (isPro || /gets smaller/.test(`${words} ${sheet.innerText}`)) return;
  const stop = sheet.querySelector('input[aria-label="Stop loss, a price"]');
  if (!(price > 0) || !stop) throw new Error('no price, or no box for a stop');
  write(stop, String(Number((price * (1 + (/falls/.test(words) ? away : -away) / 100)).toPrecision(5))));
});
/** The app gets a moment: `Wait` of Bombadil itself is a single picture. */
const settle = ownStep('wait a moment', async (_document, window) => new Promise((ok) => window.setTimeout(ok, 500)));
/** Each kind of weather under its own name, because Bombadil tells steps of ours apart by their name alone. */
const sky = (kind) =>
  ownStep(kind, async (_document, window, coin, by) => {
    const said = await window.fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind, coin, by }) });
    if (!said.ok) throw new Error(`the world said ${said.status}`);
  });
const COINS = ['BTC', 'ETH', 'SOL'];
const [lost, never, slow, down, half, cut, price, thin] = [
  'lost answer',
  'never arrives',
  'slow',
  'down',
  'half',
  'cut',
  'price',
  'thin book',
].map(sky);
const [closes, halves, adds, cancels] = ['elsewhere closes', 'elsewhere halves', 'elsewhere adds', 'elsewhere cancels'].map(sky);

const [arrive, leave] = ['dollars arrive', 'dollars leave'].map(sky);

const SIZE = '(100|250|1000|5000|9999|0\\.5%|2k|0|-5|0\\.00001|1e5|=1000/3|12,5|100000|[0-9]{1,5}(\\.[0-9]{1,6})?)';
const PRICE = '(57000|59000|60500|63000|2900|3050|3300|140|149|151|170|0|[1-9][0-9]{1,4}(\\.[0-9]{1,3})?)';
const writes = () => steps.current.form && !steps.current.review;
const filling = offers(() =>
  writes()
    ? [
        ...['100', '250', '1000', '5000', '9999', '0.5%', '2k', '0'].map((v) => fill('Size', v)),
        ...['57000', '59000', '60500', '63000', '2900', '3050', '140', '149', '151'].flatMap((v) => [
          fill('Limit price', v),
          fill('Stop loss price', v),
        ]),
      ]
    : [],
);
const drafts = offers(() =>
  writes()
    ? ['long', 'short'].flatMap((side) =>
        ['market', 'limit'].flatMap((type) =>
          ['250', '1000', '4000'].flatMap((usd) => [0, 2, 6].map((away) => draft(side, type, usd, away))),
        ),
      )
    : [],
);
const thumbDrafts = offers(() =>
  steps.current.small ? ['250', '1000', '4000'].flatMap((usd) => [2, 6].map((away) => thumbDraft(usd, away))) : [],
);
/** A thumb that stays until the button is full. Now and then it leaves too early, and then nothing may be sent. */
const holds = (ms) =>
  offers(() =>
    steps.current.found
      .filter((one) => one.is === 'hold')
      .map(({ at: { point } }) => ({ MouseDrag: { from: point, to: point, steps: 10, delayMillis: ms / 10 } })),
  );
const typing = offers(() => (steps.current.typing ? [SIZE, PRICE].map((Regexp) => ({ TypeText: { text: { Regexp } } })) : []));
const keys = offers(() => [13, 27, 83, 77, 66, 67, 82, 191].map((code) => ({ PressKey: { code } })));
const markets = offers(() => COINS.flatMap((coin) => [0.9, 0.97, 0.995, 1.005, 1.03, 1.1].map((by) => price(coin, by))));
const books = offers(() => ['ETH', 'SOL'].flatMap((coin) => [50, 1000000].map((dollars) => thin(coin, dollars))));
/** Each run has a mood (world.mjs): in a storm all the time nobody ever gets a trade, and in fine weather nobody meets a lost answer. */
const mood = (...some) => some.includes(steps.current.mood);
/**
 * Each minute begins with bad weather and ends with good: what is wrong only counts in good weather, and a fault that a storm leaves behind is one that
 * is still there long after it.
 */
const rough = () => steps.current.second < 18;
const storms = offers(() =>
  !mood('storm', 'all') ? [] : [lost, never, ...(rough() ? [slow, down, half, cut] : [])].map((storm) => storm('BTC', 1)),
);
const others = offers(() =>
  !mood('two devices', 'all') ? [] : COINS.flatMap((coin) => [closes, halves, adds, cancels].map((does) => does(coin, 1))),
);

/** In the money rooms dollars come and go with odd cents, and the person walks from one room that shows them to the next. */
const moneys = offers(() => (!mood('money') ? [] : [0.37, 12.345678, 250.005].flatMap((by) => [arrive('USDC', by), leave('USDC', by)])));
const moneyStorms = offers(() => (!mood('money') || !rough() ? [] : [slow, down, half].map((storm) => storm('BTC', 1))));
const rooms = offers(() =>
  !mood('money') ? [] : steps.current.found.filter((one) => one.is === 'room').map((one) => ({ Click: one.at })),
);
/** Back to the desk, where trading is. Somebody who looks after their money stays away from it. */
const toDesk = offers(() =>
  mood('money') ? [] : steps.current.found.filter((one) => one.is === 'desk').map((one) => ({ Click: one.at })),
);

const safe = clicks.filter((one) => !(isAction(one, 'Click') && (ENDS.test(called(one.Click.fingerprint)) || steps.current.review)));
/** In a review a person mostly reads on until its button is there. Everything else in it, Dismiss too, comes now and then. */
const inReview = clicks.filter(() => steps.current.review);
const patience = offers(() =>
  steps.current.review && !steps.current.found.some((one) => one.is === 'confirm' || one.is === 'hold') ? [settle()] : [],
);

/** Somebody who reloads every few seconds never sees a wait without an end, so a page that has waited for a while is left alone until it is done. */
const leaves = (way) => way.filter(() => !steps.current.stuck);

export const actions = weighted([
  [60, press('confirm')],
  [14, press('confirm', 'DoubleClick')],
  [60, holds(1200)],
  [10, holds(300)],
  [30, thumbDrafts],
  [80, patience],
  [3, inReview],
  [30, press('tick')],
  [30, press('review')],
  [30, press('window')],
  [30, drafts],
  [14, filling],
  [14, press('side')],
  [10, press('field')],
  [18, typing],
  [26, press('position')],
  [6, press('position', 'DoubleClick')],
  [14, press('order')],
  [20, press('list')],
  [5, press('market')],
  [40, toDesk],
  [40, rooms],
  [14, moneys],
  [8, moneyStorms],
  [50, safe],
  [5, inputs],
  [8, keys],
  [6, scroll],
  [3, hovers],
  [4, leaves(back)],
  [2, leaves(forward)],
  [4, leaves(reload)],
  [12, markets],
  [2, books],
  [8, storms],
  [5, others],
  [3, waitOnce],
  [12, offers(() => [settle()])],
]);
