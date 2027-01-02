// What Bombadil may do on the desk. Random clicks alone rarely place an order, so the steps a trader takes are offered when they are possible, as real
// presses on the real buttons, beside everything else there is to press, the browser's own buttons, and bad weather.
import { extract, getFingerprint, registerCustomAction, actions as offers, weighted } from '@antithesishq/bombadil/browser';
import { isAction } from '@antithesishq/bombadil/actions';
import { back, clicks, forward, hovers, inputs, reload, scroll, waitOnce } from '@antithesishq/bombadil/browser/defaults/actions';

/** Pressing these ends the run for a reason that is no fault, or makes the robot blind: behind dots no figure can be compared. */
const ENDS =
  /hide my amounts|\b(sign|log) ?out\b|\b(close|delete|freeze|lock)\b.*\baccount\b|language|español|bahasa|sign in with|start over/i;
const called = (f) => [f.accessibleName, f.textContent].filter(Boolean).join(' ');

/** The buttons of a trade that can be pressed now, each with what it is. */
export const steps = extract((state) => {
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
  // Money (ui/glass/money-form.tsx): its form, its review, a hold that sends, and a transfer that waits for the person.
  const transfer = all('.m-form.review').find((e) => e.checkVisibility());
  add('hold', all('.m-form.review button.hold:not([aria-disabled=true])'));
  add(
    'transfer',
    all('.m-hand button.m-go:not([aria-disabled=true])').filter((e) => /^Review/.test(e.innerText)),
  );
  add('goes on', all('.m-wait .m-act:not([aria-disabled=true])'));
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
  // The phone (ui/phone). Each sheet says which page it is, and only the one on top can be pressed.
  const small = window.innerWidth < 700;
  const sheets = small ? all('.sh.on').filter((e) => e.checkVisibility()) : [];
  const on = sheets.at(-1);
  const page = on?.dataset.page ?? '';
  // A sheet that is still coming up takes no press (ui/phone/sheet.tsx), so nothing in it is offered before it stands.
  const rose = (window.__rose ??= {});
  const rises = !!on && Date.now() - (rose[on.dataset.id] ??= Date.now()) < 450;
  const sheet = rises ? undefined : on;
  const words = (e) => (e.ariaLabel || e.innerText || '').trim();
  const inSheet = (s, says = /./) => (sheet ? [...sheet.querySelectorAll(s)].filter((e) => says.test(words(e))) : []);
  /** Where somebody trades or moves money. On every other page they only got lost, and what was refused or answered is put away as well. */
  const works = /^(coin|deal|trade|exit|close|order|swap|sell|sure|suresell|leave|shift|people|send|suremoney)$/.test(page);
  if (sheet) {
    add('hold', inSheet('.hold-box button.hold:not([aria-disabled=true])'));
    // One-click trading has its hold at the foot of the order. On the account's page a hold there freezes it or ends its keys, this world's own with them.
    if (page === 'trade') add('hold', inSheet('.f-go button.hold:not([aria-disabled=true])'));
    if (works) add('review', inSheet('button.go:not([aria-disabled=true])'));
    if (page === 'move') add('goes on', inSheet('button.go:not([aria-disabled=true])', /^(Sign it|Go on)$/));
    if (/^(coin|deal)$/.test(page)) {
      // Coins are bought and sold beside the trades, and not as often.
      add('acts', inSheet('.c-acts button:not(.dots)', /^(?!Alert|Share|Replay|Margin|Buy|Sell)/));
      add('coins', inSheet('.c-acts button:not(.dots)', /^(Buy|Sell)/));
      add('more', inSheet('.c-acts .dots:not(.on)'));
      add('position', inSheet('.own-trade p button'));
    }
    if (page === 'order') add('order', inSheet('button', /^Cancel it/));
    // How far away, how much of it, at the market or at a price: the forms offer most of it as a press.
    add(
      /^(exit|close|order)$/.test(page) ? 'sets' : 'side',
      inSheet('.f-chips button, .f-tabs button, .chips button, .f-link').filter((e) => works && e.ariaDisabled !== 'true'),
    );
    add('field', inSheet('input[inputmode=decimal]'));
    // Where two people share the browser the way out lies on the account's page.
    const stays = works || (page === 'account' && window.__truth?.who !== undefined);
    add(stays && !sheet.querySelector('.sure .lead.warn') ? 'shut' : 'lost', inSheet('.sh-x'));
  } else if (small && !rises) {
    add(
      'finds',
      all('[data-goes^="coin "]').filter((e) => /^coin (BTC|ETH|SOL)\b/.test(e.dataset.goes)),
    );
    add('order', all('[data-goes^="order "]'));
    add(
      'position',
      all('.together button').filter((e) => /^(Close all|Walk away)$/.test(words(e))),
    );
    add(
      'money',
      all('.presses button, .to-address').filter((e) => /^(Withdraw|Send|To an address)$/.test(words(e))),
    );
    // A room without the dock has a way back of its own.
    if (window.location.pathname !== '/home')
      add(
        'home',
        all('button').filter((e) => /^(Home|← Back)$/.test(words(e))),
      );
  }
  /** What a person scrolls to, because it is there and out of sight. */
  const away = (
    sheet
      ? [
          ['trade', '.p-once'],
          ['coin', '.own-trade'],
        ].filter(([of]) => of === page)
      : [
          ['', '.trades'],
          ['', '.together'],
          ['', '.coming'],
        ]
  )
    .map(([, s]) => s)
    .filter((s) => {
      const one = small && !rises && [...(sheet ?? document).querySelectorAll(s)].find((e) => e.checkVisibility());
      const r = one && one.getBoundingClientRect();
      return r && (r.bottom < 60 || r.top > window.innerHeight - 160);
    });
  add(
    'room',
    all('button').filter((e) => /^(Home|Money)$/.test(e.innerText.trim())),
  );
  // Two people at one browser: the app's own way out, and its own door.
  const who = window.__truth?.who;
  if (who !== undefined) {
    const named = (words) => all('button, a').filter((e) => e.innerText.trim() === words);
    if (who !== null && Date.now() - window.__truth.since > 8000) {
      add('account', all('button[aria-label="Trading account"], button[aria-label="Your account"]'));
      add('leaves', named('Sign out'));
      add('account', named('Account and security'));
    }
    if (who === null && !all('input[name=username]').some((e) => e.checkVisibility())) add('door', named('Sign in'));
  }
  const box = document.activeElement;
  return {
    who,
    atDoor: who === null && all('input[name=username]').some((e) => e.checkVisibility()),
    found,
    typing: box?.matches?.('input[inputmode=decimal], input[inputmode=numeric]') ?? false,
    form: !!form,
    small,
    rises,
    /** The page on top on the phone. Empty: none lies over the room. */
    page,
    away,
    money: window.location.pathname === '/money' && all('.m-hand').some((e) => e.checkVisibility()),
    /** What a review of a transfer still wants: the last four of an address, or a yes to a risk. */
    wants: [transfer, sheet?.querySelector('.s-must')].some(
      (e) =>
        !!e?.querySelector('input[type=checkbox]:not(:checked)') ||
        e?.querySelector('label.four input, label.f-amount input')?.value === '',
    ),
    review: !!transfer || !!sheet?.querySelector('.hold-box') || all('dialog.review[open]').some((e) => e.checkVisibility()),
    mood: window.__truth?.mood ?? '',
    /** An order waits whose stop waits with it: the moment when it matters that it fills bit by bit, or before its cancel comes. */
    guarded: window.__truth?.guarded?.does ?? null,
    seeks: window.__truth?.seeks === true,
    /** A planted fault needs some quiet seconds (world.mjs). */
    rests: window.__truth?.rests === true,
    /** The ticket holds an order of ours that will wait with its stop (`guardedDrafts`): now it has to go out. */
    willWait:
      Date.now() < (window.__willWait?.until ?? 0) &&
      form?.querySelector('.field[data-label="Size"] input')?.value === window.__willWait.size,
    /** Coins with a trade whose stop works and stands at a fixed price, so that it can be moved. */
    stands: ['BTC', 'ETH', 'SOL'].filter((coin) =>
      (window.__truth?.orders ?? []).some(
        (o) => o.market === `${coin}-PERP` && o.role === 'stop_loss' && o.reduceOnly && !o.waits && !o.trails,
      ),
    ),
    second: window.__truth ? ((window.__truth.at - window.__truth.began) / 1000) % 60 : 60,
    // Something on the page has been waiting for a while (ears.js knows since when).
    stuck: Object.values(window.__waits?.() ?? {}).some((since) => Date.now() - since > 5000),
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
const draft = ownStep('write an order', async (document, window, side, type, dollars, away, from = 0.3) => {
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
  // A coin that is only bought and sold has no long, no short and no stop.
  if (!button('Buy / Long') && button('Buy')) return;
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
  // An unsent order keeps its ticks over a reload. Reduce only has no stop, and a stop that trails has a distance and no price.
  for (const name of ['Reduce only', 'Trailing']) {
    const tick = [...form.querySelectorAll('.toggles label')].find((e) => e.textContent.trim() === name)?.querySelector('input');
    if (here() && tick?.checked) tick.click();
    await frame();
  }
  // Several orders across a price range have no one limit price.
  button('− Ladder')?.click();
  await frame();
  // The ticket says the mark only while no whole order stands in it, so what was written before goes first.
  await write('Size', '');
  const told = () => {
    const pair = [...form.querySelectorAll('.pair')].find((e) => /^Mark/.test(e.textContent));
    return Number(pair?.lastElementChild?.textContent.replace(/[^\d.]/g, ''));
  };
  for (let i = 0; i < 10 && here() && !(told() > 0); i++) await frame();
  const mark = told();
  await write('Size', dollars);
  if (!(mark > 0)) return;
  const at = (percent) => String(Number((mark * (1 + percent / 100)).toPrecision(5)));
  const sign = side === 'long' ? 1 : -1;
  if (type === 'limit') await write('Limit price', at(-from * sign));
  const stop = form.querySelector('label[title="Stop loss"] input');
  if (!here()) return;
  if (!stop) throw new Error('no box for a stop');
  if (stop.checked !== away > 0) stop.click();
  await frame();
  if (away > 0) await write('Stop loss price', at(-away * sign));
  if (from > 1) window.__willWait = { size: form.querySelector('.field[data-label="Size"] input')?.value, until: Date.now() + 8000 };
});
/**
 * What a step of ours does in the sheet on top on the phone. Bombadil goes on before a slow step has ended, so the newer one ends the older, and somebody
 * who goes elsewhere in the middle of it leaves it unfinished.
 */
const thumbs = (document, window, pages) => {
  const mine = (window.__thumb = (window.__thumb ?? 0) + 1);
  const frame = () => new Promise((ok) => window.setTimeout(ok, 60));
  const sheet = () => {
    const top = window.__thumb === mine ? [...document.querySelectorAll('.sh.on')].filter((e) => e.checkVisibility()).at(-1) : undefined;
    return pages.includes(top?.dataset.page) ? top : undefined;
  };
  const find = (s, words = /^/) => [...(sheet()?.querySelectorAll(s) ?? [])].find((e) => words.test(e.ariaLabel || e.innerText.trim()));
  return {
    frame,
    sheet,
    find,
    until: async (is) => {
      for (let i = 0; i < 20 && sheet() && !is(); i++) await frame();
      return sheet() && is();
    },
    press: async (s, words) => {
      const one = find(s, words);
      if (one && one.ariaPressed !== 'true') one.click();
      await frame();
      return !!one;
    },
    write: async (s, value) => {
      const input = find(s);
      if (!input) return false;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      await frame();
      return true;
    },
    need: (is, what) => {
      if (!is && sheet()) throw new Error(what);
      return is;
    },
  };
};
/**
 * The same on the phone, on the calm order page or on Pro: the side, market or limit, dollars, and a stop so many percent away on the losing side. `how` is
 * `calm`, `pro`, or `one-click`: there a limit order goes at a hold on its own button, without a review. Review and every hold are real presses.
 */
const thumbDraft = ownStep('write an order on the phone', async (document, window, how, side, type, dollars, away) => {
  const { frame, sheet, find, until, press, write, need } = thumbs(document, window, ['trade']);
  if (!sheet()) return;
  // While somebody types the switch isn't there.
  document.activeElement?.blur?.();
  await frame();
  const turn = find('.f-go .p-switch');
  if (turn && (turn.ariaChecked === 'true') !== (how !== 'calm')) turn.click();
  if (!(await until(() => find('.f-go') && !!find('.p-sides') === (how !== 'calm')))) return;
  const number = (e) => Number(e?.textContent.replace(/[^\d.]/g, ''));
  const isPro = !!find('.p-sides');
  const offered = (words) =>
    [...(sheet()?.querySelectorAll('label.f-tick') ?? [])].find((e) => words.test(e.innerText))?.querySelector('input');
  if (isPro) {
    need(await press('.p-sides button', side === 'long' ? /^Long$/ : /^Short$/), 'no side on Pro');
    if (offered(/^Reduce only/)?.checked) offered(/^Reduce only/).click();
    if (offered(/^Trailing stop/)?.checked) offered(/^Trailing stop/).click();
    const unit = find('select[aria-label="Size in"]');
    if (unit && unit.value !== 'quote') {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(unit, 'quote');
      unit.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
  } else {
    await press('.f-by button', /^Worth$/);
    const unit = find('.f-unit');
    if (unit && !unit.innerText.trim().startsWith('$')) unit.click();
  }
  await frame();
  const kinds = isPro ? '.p-ways button' : '.f-when .f-tabs button';
  if (find(kinds)) need(await press(kinds, type === 'limit' ? /^Limit$/ : /^Market$/), 'no market or limit');
  need(await write(isPro ? '.p-size input' : '.f-amount input', dollars), 'no field for how much');
  const mark = number(find('.c-price b'));
  if (!(mark > 0)) return;
  const sign = (isPro ? side === 'short' : /^Short/.test(find('.c-name b')?.textContent ?? '')) ? -1 : 1;
  const at = (percent) => String(Number((mark * (1 + percent / 100)).toPrecision(5)));
  if (type === 'limit') need(await write('input[aria-label^="Limit price"]', at(-0.3 * sign)), 'no field for a limit');
  // Against their own trade it only makes that smaller, and then there is nothing to put a stop on.
  if (/gets smaller|closes your|makes that smaller/.test(sheet()?.innerText ?? '')) return;
  if (away > 0) need(await write('input[aria-label="Stop loss, a price"]', at(-away * sign)), 'no box for a stop');
  else await press('.f-chips button', /^None$/);
  const once = find('.p-once .p-switch');
  if (how === 'one-click' && once && once.ariaChecked !== 'true') {
    if (!find('.p-once .press')) once.click();
    await frame();
    await press('.p-once button', /^Turn it on$/);
  }
});
/** A transfer on the phone, on whichever of its pages lies on top: between their own places, or to an address and how much. */
const thumbTransfer = ownStep('write a transfer on the phone', async (document, window, way, amount, to) => {
  const { frame, sheet, find, until, press, write, need } = thumbs(document, window, ['shift', 'people', 'send']);
  if (sheet()?.dataset.page === 'shift') {
    const from = () => (/^From trading/.test(find('.c-name small')?.innerText ?? '') ? 'out' : 'in');
    if (from() !== way) need(await press('.f-link', /^The other way/), 'no way to turn it around');
    if (!(await until(() => from() === way))) return;
  } else if (sheet()?.dataset.page === 'people') {
    need(await write('input[placeholder^="0x"]', to), 'no field for an address');
    await frame();
    need(await press('button', /^Go on$/), 'no button to go on with an address');
    if (!(await until(() => sheet().dataset.page === 'send'))) return;
  }
  if (sheet()) need(await write('input[aria-label="Amount"]', amount), 'no field for an amount');
});
/** Scrolls to what is there and out of sight. */
const bring = ownStep('scroll there', async (document, _window, what) => {
  const all = [...document.querySelectorAll(what)].filter((e) => e.checkVisibility());
  all.at(-1)?.scrollIntoView({ block: 'center' });
});
/** Nobody's addresses (FRIENDS in world.mjs). */
const FRIENDS = ['1', '2', '3'].map((n) => `0x${n.repeat(36)}5${n}7${n}`);
/** A transfer as a person fills it in: out of trading, into it, or to an address. Review is a real press, and so is the hold. */
const transfer = ownStep('write a transfer', async (document, window, way, amount, to) => {
  // Bombadil goes on before a slow step has ended. Two of them in one form would write over each other, so the newer one ends the older.
  const mine = (window.__transfer = (window.__transfer ?? 0) + 1);
  const pane = () => (window.__transfer === mine ? [...document.querySelectorAll('.m-hand')].find((e) => e.checkVisibility()) : undefined);
  const frame = () => new Promise((ok) => window.setTimeout(ok, 80));
  const find = (s, words) => [...(pane()?.querySelectorAll(s) ?? [])].find((e) => !words || words.test(e.ariaLabel || e.innerText.trim()));
  const press = async (s, words) => {
    const one = find(s, words);
    if (one && one.ariaChecked !== 'true' && one.ariaSelected !== 'true') one.click();
    await frame();
    return !!one;
  };
  const write = async (s, value) => {
    for (let i = 0; i < 15 && !find(s); i++) await frame();
    const input = find(s);
    if (!input) return false;
    input.focus();
    // "New" brings the address along that was written before. The page hears nothing when the same is written over it, so it is emptied first.
    for (const words of input.value === value ? ['', value] : [value]) {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, words);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
    await frame();
    return true;
  };
  if (!pane() || find('.m-form.review')) return;
  // A page beside the form can have tabs of its own, and a page before it to go back to.
  const TABS = '.m-stays:not([hidden]) .m-form [role=tab]';
  for (let i = 0; i < 20 && pane() && !find(TABS); i++) {
    find('.m-back')?.click();
    await frame();
  }
  if (!find(TABS)) return;
  // Somebody who goes elsewhere in the middle of it leaves it unfinished.
  const need = (is, what) => {
    if (!is && find(TABS)) throw new Error(what);
    return is;
  };
  if (way === 'pay') {
    if (!need(await press(TABS, /^(People|Send)$/), 'no tab for people')) return;
    // Paying by name comes first, and its button to an address only when it has been read.
    const byAddress = '.m-people, .m-whom, .m-line input[placeholder^="0x"]';
    for (let i = 0; i < 25 && find(TABS) && !find(byAddress); i++) await press('button', /^To an address$/);
    // Whom they know is read while somebody writes, and then the field for an address stands elsewhere: so look again until it is taken.
    const known = () => find(`.m-people button[title="${to}" i]`);
    const taken = () => known()?.ariaPressed === 'true' || !!find('.m-whom')?.textContent?.toLowerCase().includes(to);
    for (let i = 0; i < 25 && find(TABS) && !taken(); i++) {
      const field = '.m-line input[placeholder^="0x"]';
      // The last one is for a new address, and carries the one that was written before. Where nobody was ever paid it is a button beside that address.
      const other = find('.m-people > button:last-child') ?? find('.m-whom button');
      if (known()) known().click();
      else if (find(field)) await write(field, to);
      else if (other) other.click();
      // Whether people can be paid by name may be read only now, and then that form has just taken this one's place.
      else await press('button', /^To an address$/);
      await frame();
    }
    if (!need(taken(), 'no field for an address')) return;
    await frame();
  } else {
    if (!need(await press(TABS, /^(Withdraw|Move)$/), 'no tab to move dollars')) return;
    const [from, into] = way === 'out' ? ['Trading', 'Your wallet'] : ['Your wallet', 'Trading'];
    // An account without the one place has nothing to choose there.
    await press('[role=radiogroup][aria-label=From] [role=radio]', new RegExp(`^${from}$`));
    await press('[role=radiogroup][aria-label=To] [role=radio]', new RegExp(`^${into}$`));
  }
  need(await write('.m-amount input', amount), 'no field for an amount');
});
/** What the review of a transfer asks before it can be held: the last four, read off the address above, and a yes to each risk. */
export const agree = ownStep('answer the review', async (document, window) => {
  const review = [...document.querySelectorAll('.m-form.review, .sh.on[data-page=suremoney]')].findLast((e) => e.checkVisibility());
  if (!review) return;
  for (const box of review.querySelectorAll('input[type=checkbox]:not(:checked)')) box.click();
  const four = review.querySelector('label.four input, .s-must label.f-amount input');
  const address = /0x[0-9a-f]{40}/i.exec(review.querySelector('.m-address, .s-address')?.textContent ?? '')?.[0];
  if (!four || !address) return;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(four, address.slice(-4));
  four.dispatchEvent(new window.Event('input', { bubbles: true }));
});
/** Somebody signs in at the app's own door, with their password. The world knows both of them, and a step names only which one. */
const signsIn = ownStep('signs in', async (document, window, i) => {
  const seen = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility());
  const button = (name) => seen('button').findLast((e) => e.innerText.trim() === name);
  const frame = () => new Promise((ok) => window.setTimeout(ok, 80));
  const write = (s, value) => {
    const [input] = seen(s);
    if (!input) return false;
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    return true;
  };
  if (!seen('input[name=username]').length) return;
  if (!seen('input[type=password]').length) button('Password')?.click();
  for (let n = 0; n < 15 && !seen('input[type=password]').length; n++) await frame();
  const { identifier, password, changes } = await (await window.fetch(`/__world/who?i=${i}`)).json();
  // A robot that pressed elsewhere meanwhile is no longer at the door.
  if (!write('input[name=username]', identifier)) return;
  // The app may say it back at the door ("We sent a code to …"): for as long as nobody came in, and only then, rules.ts lets it.
  const told = JSON.parse(window.sessionStorage.getItem('typed at the door') ?? 'null');
  const names = told?.changes === changes ? told.names : [];
  window.sessionStorage.setItem('typed at the door', JSON.stringify({ changes, names: [...names, identifier] }));
  if (!write('input[type=password]', password)) return;
  await frame();
  button('Sign in')?.click();
});
/** Their sign-in was ended from another device, and the page hears it when it is opened again. */
const ended = ownStep('sign-in ends', async (_document, window) => {
  await window.fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind: 'sign-in ends' }) });
  window.location.reload();
});
/** The app gets a moment: `Wait` of Bombadil itself is a single picture. */
export const settle = ownStep('wait a moment', async (_document, window) => new Promise((ok) => window.setTimeout(ok, 500)));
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

const late = sky('late');
const [arrive, leave, blocks] = ['dollars arrive', 'dollars leave', 'slow chain'].map(sky);

/** What the exchange does by itself (EVENTS in world.mjs): an order fills bit by bit or before its cancel comes, a trade ends while nobody can hear it. */
const [halfFills, tooLate, stopped, liquidated] = ['fills half', 'cancel too late', 'stopped while away', 'liquidated while away'].map(sky);

/** They cancel an order that waits with its stop, and it fills before the cancel comes. The yes in the review is a real press, as always. */
const cancelsLate = ownStep('cancel an order that fills first', async (document, window) => {
  const ref = window.__truth?.guarded?.ref;
  const row = () => [...document.querySelectorAll('table.openOrders tr[data-order-ref]')].find((tr) => tr.dataset.orderRef === ref);
  if (ref && !row()) {
    [...document.querySelectorAll('[role=tab]')].find((e) => /^Open orders/.test(e.textContent))?.click();
    await new Promise((ok) => window.setTimeout(ok, 150));
  }
  if (!ref) return;
  await window.fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind: 'cancel too late', coin: 'BTC', by: 1, ref }) });
  row()?.querySelector('button[aria-label^="Cancel "]')?.click();
});

/** They cancel what is left of an order of which a part has filled. */
const cancelsRest = ownStep('cancel the rest of an order', async (document, window) => {
  const ref = window.__truth?.guarded?.ref;
  const row = () => [...document.querySelectorAll('table.openOrders tr[data-order-ref]')].find((tr) => tr.dataset.orderRef === ref);
  if (ref && !row()) {
    [...document.querySelectorAll('[role=tab]')].find((e) => /^Open orders/.test(e.textContent))?.click();
    await new Promise((ok) => window.setTimeout(ok, 150));
  }
  if (!ref) return;
  await window.fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind: 'cancels the rest', coin: 'BTC', by: 1, ref }) });
  row()?.querySelector('button[aria-label^="Cancel "]')?.click();
});

/** They move the stop of a trade halfway to the price, as somebody does who is ahead. Left to chance it hardly happened. The yes is a real press. */
const movesStop = ownStep('move a stop', async (document, window, coin) => {
  const { orders = [], prices = {} } = window.__truth ?? {};
  const stop = orders.find((o) => o.market === `${coin}-PERP` && o.role === 'stop_loss' && o.reduceOnly && !o.waits && !o.trails);
  const row = document.querySelector(`table.openPositions button[aria-label^="Edit ${coin} exits"]`);
  if (!stop || !prices[coin] || !row) return;
  row.click();
  await new Promise((ok) => window.setTimeout(ok, 300));
  const box = document.querySelector('dialog[open] .stopField .field input');
  if (!box) return;
  box.focus();
  const to = String(Number(((Number(stop.price) + prices[coin]) / 2).toPrecision(4)));
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(box, to);
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise((ok) => window.setTimeout(ok, 150));
  [...document.querySelectorAll('dialog[open] button.primary')].find((e) => !e.disabled && /^Review exits/.test(e.innerText))?.click();
});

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
/**
 * Where two people share the browser each has an amount that only they type (play.mjs), so that it is known whose half-written order stands there. Somebody
 * who isn't signed in has one too: whoever signs in next may have typed it.
 */
const amounts = () =>
  mood('two people') ? [steps.current.who === null ? '1223.19' : ['1391.37', '1577.73'][steps.current.who]] : ['250', '1000', '4000'];
const drafts = offers(() =>
  writes()
    ? ['long', 'short'].flatMap((side) =>
        ['market', 'limit'].flatMap((type) => amounts().flatMap((usd) => [0, 2, 6].map((away) => draft(side, type, usd, away)))),
      )
    : [],
);
/** Most orders go with a stop, as a person's do. */
const thumbDrafts = offers(() =>
  steps.current.page !== 'trade'
    ? []
    : ['long', 'short'].flatMap((side) =>
        amounts().flatMap((usd) =>
          [0, 2, 2, 6].flatMap((away) => [
            ...['calm', 'pro'].flatMap((how) => ['market', 'limit'].map((type) => thumbDraft(how, side, type, usd, away))),
            thumbDraft('one-click', side, 'limit', usd, away),
          ]),
        ),
      ),
);
const brings = offers(() => steps.current.away.map((what) => bring(what)));
/** A thumb that stays until the button is full. Now and then it leaves too early, and then nothing may be sent. */
const holds = (ms) =>
  offers(() =>
    steps.current.found
      .filter((one) => one.is === 'hold')
      .map(({ at: { point } }) => ({ MouseDrag: { from: point, to: point, steps: 10, delayMillis: ms / 10 } })),
  );
const typing = offers(() => (steps.current.typing ? [SIZE, PRICE].map((Regexp) => ({ TypeText: { text: { Regexp } } })) : []));
const keys = offers(() => (steps.current.small ? [] : [13, 27, 83, 77, 66, 67, 82, 191]).map((code) => ({ PressKey: { code } })));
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
const events = offers(() =>
  mood('money', 'two people')
    ? []
    : [
        ...[halfFills, tooLate].map((does) => does('BTC', 1)),
        // Not so late in a game that nobody sees any more what the page says afterwards.
        ...(steps.current.second < 35 ? [stopped('BTC', 1), liquidated('BTC', 1)] : []),
      ],
);
const parts = offers(() =>
  !steps.current.guarded || steps.current.review || mood('money', 'two people')
    ? []
    : [{ late: cancelsLate, rest: cancelsRest }[steps.current.guarded]?.() ?? halfFills('BTC', 1)],
);
const stops = offers(() =>
  steps.current.small || steps.current.review || mood('money', 'two people') ? [] : steps.current.stands.map((coin) => movesStop(coin)),
);
/** An order that waits with its stop, so far away that no small jump fills it whole at once. */
const guardedDrafts = offers(() =>
  writes() && !mood('two people')
    ? ['long', 'short'].flatMap((side) => ['1000', '4000'].flatMap((usd) => [4, 8].map((away) => draft(side, 'limit', usd, away, 1.5))))
    : [],
);
/** Left to chance hardly one waits in a game, and then nothing says whether our own service covers what fills. */
const seeks = (way, sent) =>
  way.filter(() => steps.current.seeks && !steps.current.guarded && !steps.current.review && steps.current.willWait === sent);
const others = offers(() =>
  !mood('two devices', 'all') ? [] : COINS.flatMap((coin) => [closes, halves, adds, cancels].map((does) => does(coin, 1))),
);

/** In the money rooms dollars come and go with odd cents, and the person walks from one room that shows them to the next. */
const moneys = offers(() =>
  !mood('money')
    ? []
    : [...[0.37, 12.345678, 250.005].map((by) => arrive('USDC', by)), ...[0.37, 12.345678].map((by) => leave('USDC', by))],
);
const moneyStorms = offers(() =>
  !mood('money') ? [] : [lost, lost, never, blocks, ...(rough() ? [slow, down, half, cut] : [])].map((storm) => storm('BTC', 1)),
);
/** What goes between two places is never so little that a cent of rounding could hide it. Less than the exchange takes, and more than there is, too. */
const AMOUNTS = ['25', '60.37', '120.005', '250', '19.123456'];
const transfers = offers(() =>
  !mood('money') || !steps.current.money || steps.current.review
    ? []
    : [
        ...AMOUNTS.flatMap((much) => [transfer('out', much, ''), transfer('in', much, '')]),
        ...FRIENDS.flatMap((to) => ['4.27', '12', '0.371'].map((much) => transfer('pay', much, to))),
        transfer('out', '1', ''),
        transfer('in', '99999', ''),
      ],
);
const thumbTransfers = offers(() => {
  const { page } = steps.current;
  const pays = () => FRIENDS.flatMap((to) => ['4.27', '12', '0.371'].map((much) => thumbTransfer('pay', much, to)));
  return !mood('money') || reads()
    ? []
    : page === 'shift'
      ? AMOUNTS.flatMap((much) => [thumbTransfer('out', much, ''), thumbTransfer('in', much, '')])
      : page === 'people' || page === 'send'
        ? pays()
        : [];
});
/** Who looks after their money stays with it, and who trades doesn't open its pages. */
const forMoney = (way) => way.filter(() => mood('money'));
const forTrades = (way) => way.filter(() => !mood('money'));
const people = offers(() => {
  const { who, atDoor } = steps.current;
  if (atDoor) return [signsIn(1), signsIn(1), signsIn(1), signsIn(0)];
  return who === null ? steps.current.found.filter((one) => one.is === 'door').map((one) => ({ Click: one.at })) : [];
});
const endings = offers(() => (mood('two people') && steps.current.who !== null ? [ended()] : []));
const lates = offers(() =>
  mood('two people') ? [late('BTC', 1), ...(rough() ? [slow, half, cut].map((storm) => storm('BTC', 1)) : [])] : [],
);
const answers = offers(() => (steps.current.wants ? [agree()] : []));
/** Of two people each also stays for half a minute and trades: whoever only comes and goes never sends an order, and then nobody knows in whose name it left. */
const trades = () => mood('two people') && steps.current.who !== null && steps.current.second >= 30;
const unlessTrading = (way) => way.filter(() => !trades());
/** Somebody in the middle of a transfer mostly ends it, or a minute passes without a dollar on its way. */
const rooms = offers(() =>
  !mood('money', 'two people') || trades() || (steps.current.found.some((one) => one.is === 'transfer') && steps.current.second % 4 > 1)
    ? []
    : steps.current.found.filter((one) => one.is === 'room').map((one) => ({ Click: one.at })),
);
/** Back to the desk, where trading is. Somebody who looks after their money stays away from it. */
const toDesk = offers(() =>
  mood('money') ? [] : steps.current.found.filter((one) => one.is === 'desk').map((one) => ({ Click: one.at })),
);

/** On the phone every press opens another page, so somebody who presses anything at all is soon lost: there they do it every other second. */
const strays = () => steps.current.rises || (steps.current.small && steps.current.second % 2 > 1);
const safe = clicks.filter(
  (one) => !(isAction(one, 'Click') && (ENDS.test(called(one.Click.fingerprint)) || steps.current.review || strays())),
);
/** In a review a person mostly reads on until its button is there. Everything else in it, Dismiss too, comes now and then. */
const inReview = clicks.filter(() => steps.current.review);
/** Now and then somebody first reads how much there is, which the page to withdraw says only until they type. */
const reads = () => steps.current.page === 'shift' && steps.current.second % 20 < 6;
/** On the phone a page that still loads has nothing of its own to press. Whoever reloads it again and again never gets to trade. */
const loads = () => steps.current.small && !steps.current.found.length;
const readsReview = () => steps.current.review && !steps.current.found.some((one) => one.is === 'confirm' || one.is === 'hold');
const patience = offers(() => (steps.current.rises || loads() || reads() || readsReview() ? [settle()] : []));

const rest = offers(() => (steps.current.rests ? [settle()] : []));

/** Somebody who reloads every few seconds never sees a wait without an end, so a page that has waited for a while is left alone until it is done. */
const leaves = (way) => way.filter(() => !steps.current.stuck);

export const actions = weighted([
  [60, press('confirm')],
  [14, press('confirm', 'DoubleClick')],
  [60, holds(1200)],
  [10, holds(300)],
  [50, thumbDrafts],
  [50, forTrades(press('finds'))],
  [60, forTrades(press('acts'))],
  [10, forTrades(press('more'))],
  [8, forTrades(press('coins'))],
  [30, press('sets')],
  [60, press('lost')],
  [3, press('shut')],
  [70, forTrades(press('home'))],
  [70, forMoney(press('money'))],
  [60, thumbTransfers],
  [10, brings],
  [80, patience],
  [4000, rest],
  [3, inReview],
  [30, press('tick')],
  [70, people],
  [60, unlessTrading(press('leaves'))],
  [10, unlessTrading(press('account'))],
  [2, endings],
  [8, lates],
  [80, answers],
  [120, press('transfer')],
  [40, press('goes on')],
  [60, transfers],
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
  [8, events],
  // At once, while it waits: a price that jumps soon fills it whole, and then our own service had nothing to do.
  [500, parts],
  [14, stops],
  [400, seeks(guardedDrafts, false)],
  [400, seeks(press('review'), true)],
  [3, waitOnce],
  [12, offers(() => [settle()])],
]);
