// The everyday steps of a walk, one line each, on the buttons a person presses. How to press them stands in the app's own recorded walks
// (apps/customer/tests/real-app), read from the version that is walked: whoever changes a button changes it there, or the checks fail.
// A step ends when the exchange has it. Where its button is gone it fails and says which one.
import path from 'node:path';
import {
  askedFor,
  bookLine,
  fail,
  go,
  here,
  PUBLIC,
  settlePage,
  squash,
  units,
  venueBook,
  venueMoney,
  vis,
  wait,
  why,
  wrong,
} from './kit.mjs';

const recorded = (file) => import(path.join(process.cwd(), 'apps/customer/tests/real-app', file));
/** `here.patience`: a busy machine that other people use too says how long a button may take to come. */
const there = (one, what) =>
  one
    .waitFor({ timeout: here.patience ?? 10_000 })
    .catch((e) => fail(`${what} ${/strict mode/.test(e) ? 'stands there more than once, so none was pressed' : 'is not there to press'}`));
/** Opens an address, before anything is pressed. Where the app was changing pages itself at that moment the browser drops the first try (#21777, #23234). */
export const opened = (page, room) =>
  page.goto(PUBLIC + room).catch((e) => (/ERR_ABORTED/.test(e) ? page.goto(PUBLIC + room) : Promise.reject(e)));
const HOLD_MS = 1200;
const LONG_HOLD_MS = 6000;

export function everyday(t, user) {
  const { page, size } = t;
  const phone = size === 'phone';
  const press = (one) => (phone ? one.tap() : one.click());
  const button = (within, name) => within.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
  const topSheet = () => page.getByRole('dialog').last();
  const book = async () => bookLine(await venueBook(user()));

  /** The desk's one review, and its one button that sends. */
  async function confirmed(front, act, send, what) {
    const { sends, words } = await front.review(act);
    if (!sends) fail(`${what} was refused before it was sent: ${words}`);
    if (!send) return words;
    await front.send(act);
    const { result, words: said } = await front.answer(act);
    if (result !== 'accepted') fail(`${what}: ${result}. ${said}`);
    await front.windowsAway(page);
    return `${said.replace(/\s+/g, ' ').trim()}. Now ${await book()}`;
  }
  /** Fills the desk's order form as a person does, and stops at its review or after its receipt. */
  async function atDesk(side, coin, worth, { limit, stop, target, leverage, send = true }) {
    const front = await recorded('next-front.mjs');
    const market = `${coin}-PERP`;
    const form = page.getByRole('form', { name: `Order for ${market}`, exact: true });
    if (!(await vis(form))) {
      // On another market of the desk this loads the desk for the one that was asked for, as a link to it does.
      await opened(page, `/trade/futures?symbol=${market}`);
      await there(form, `the desk's order form for ${market}`);
      await settlePage(page);
    }
    await front.windowsAway(page);
    const box = (name) => form.getByRole('textbox', { name });
    await press(button(form, side === 'long' ? 'Buy / Long' : 'Sell / Short'));
    await press(button(form, limit === undefined ? 'market' : 'limit'));
    if (leverage) await front.ticketLeverage(page, leverage);
    // Without a size the one stays that the desk suggests.
    if (worth) {
      await front.sizeIn(form, 'quote');
      await box('Size').fill(String(worth));
    }
    if (limit !== undefined) await box('Limit price').fill(String(limit));
    if (stop !== undefined) {
      await form.getByRole('checkbox', { name: /^Stop loss$/ }).setChecked(Boolean(stop));
      if (stop) await box(/^Stop loss price$/).fill(String(stop));
    }
    if (target) {
      await press(button(form, '+ Take profit'));
      await box('Take profit price').fill(String(target));
    }
    // In a browser that has not traded yet the form asks for that once, and for our fee, where Review will stand.
    const ask = form.getByRole('button', { name: /^(Allow trading|Agree to the fee)/ }).first();
    const busy = form.getByText(/^(Waiting for|Allowing|Agreeing to) /).first();
    const end = performance.now() + (here.patience ?? 10_000);
    for (let clear = 0; clear < 2 && performance.now() < end; await wait(300)) {
      if (await vis(ask)) await press(ask).catch(() => {});
      clear = (await vis(ask)) || (await vis(busy)) ? 0 : clear + 1;
    }
    return confirmed(front, front.theTrade(page), send, `${side} ${worth ?? 'the suggested size'} of ${coin}`);
  }

  /** On the phone, after what it still asks for once in this browser. */
  const reviewed = async (sheet, one, what) =>
    (await recorded('next-phone.mjs'))
      .openReview(sheet, one, new Set())
      .catch(async () => fail(`"Review" for ${what} can't be pressed: ${await squash(sheet)}`));
  /** Opens a coin's own page and presses one of the buttons at its foot. The sheet that opens lies on top. */
  async function atCoin(coin, name) {
    const one = button(page, name);
    // A receipt or another sheet may still lie on top of it.
    if (new URL(page.url()).pathname !== `/coin/${coin}` || (await page.getByRole('dialog').count()) > 1 || !(await vis(one))) {
      await opened(page, `/coin/${coin}`);
      await settlePage(page);
    }
    const more = button(page, 'More');
    await there(one.or(more).first(), `"${name}" on the page of ${coin}`);
    // With a trade open its own buttons stand there, and the others behind "More".
    if (!(await vis(one)) && (await vis(more))) await press(more);
    await there(one, `"${name}" on the page of ${coin}`);
    await press(one);
  }
  /** Holds the button that sends, after what the page still asks for once in this browser, until `done` says that the exchange has it. */
  async function held(name, what, done, send = true, ms = HOLD_MS) {
    const hold = page.getByRole('button', { name }).last();
    if (phone) await there(hold.or(topSheet().getByRole('button', { name: /^(Allow|Agree)/ })).first(), `"Hold to …" for ${what}`);
    // Where money leaves beside an open trade the page asks for a tick first, and until then the button can't be held.
    for (const risk of await topSheet().getByRole('checkbox').all()) await risk.check();
    if (phone)
      await (
        await recorded('next-phone.mjs')
      )
        .allow(topSheet(), hold, new Set())
        .catch(async () => fail(`"Hold to …" for ${what} can't be held: ${await squash(topSheet())}`));
    await there(hold, `"Hold to …" for ${what}`);
    if (!send) return squash(phone ? topSheet() : hold.locator('xpath=ancestor::section[1]'));
    const has = await done();
    await hold.click({ delay: ms });
    const most = Math.max(45_000, here.patience ?? 0);
    for (const end = performance.now() + most; performance.now() < end; await wait(250)) {
      const now = await has().catch(() => null);
      if (now) return now;
    }
    return fail(`${what} was held, and ${Math.round(most / 1000)} seconds later nothing had changed at the exchange`);
  }
  const otherBook = async () => {
    const before = await book();
    return async () => {
      const now = await book();
      return now === before ? null : `Now ${now}`;
    };
  };
  async function onPhone(side, coin, worth, { limit, stop, target, leverage, send }) {
    await atCoin(coin, side === 'long' ? 'Long' : 'Short');
    // Somebody's first long is called "Buy Ethereum".
    const sheet = page.getByRole('dialog', { name: /^(Long|Short|Buy) / }).last();
    const box = (name) => sheet.getByRole('textbox', { name });
    // A new person's sheet begins with what they buy, and the rest stands behind Details. Against an open trade there is no such choice, and the app closes instead.
    await there(button(sheet, 'Worth').or(box('Worth')).first(), `"Worth" in the ${side} sheet of ${coin}`);
    if (!(await vis(button(sheet, 'Worth'))))
      fail(
        `a ${side} of ${coin} would only close the open trade the other way, for that there is t.close('${coin}'): ${await squash(sheet)}`,
      );
    await press(button(sheet, 'Worth'));
    await box('Worth').fill(String(worth));
    // The arrow drawn before it is part of its name.
    const details = sheet.getByRole('button', { name: /Details$/, expanded: false });
    if (await vis(details)) await press(details);
    // "None" first: for an order that waits the sheet asks for the permission for stops, and "None" stands there no more.
    if (stop === false || stop === null) await press(button(sheet, 'None'));
    await press(button(sheet, limit === undefined ? 'Market' : 'Limit'));
    if (limit !== undefined) await box(/^Limit price, a price$/).fill(String(limit));
    if (leverage) await press(button(sheet, `${leverage}×`));
    if (stop) await box(/^Stop loss, a price$/).fill(String(stop));
    if (target) await box('Take profit, a price').fill(String(target));
    await reviewed(sheet, button(sheet, 'Review'), `${side} ${worth} of ${coin}`);
    return held(/^Hold to (long|short|buy)/i, `${side} ${worth} of ${coin}`, otherBook, send);
  }
  const order =
    (side) =>
    (coin, worth, how = {}) =>
      (phone ? onPhone : atDesk)(side, coin, worth, how);

  /** Money between trading and their own wallet: chooses the way, types, reviews and holds. */
  async function moved(out, amount, { send = true } = {}) {
    const what = `${amount} ${out ? 'out of trading' : 'back into trading'}`;
    await go(page, '/money');
    let pane = page.getByRole('region', { name: 'Move, send, add', exact: true });
    if (phone) {
      const first = out ? 'Withdraw' : 'Add';
      await there(button(page, first), `"${first}" in Money`);
      await press(button(page, first));
      if (!out) await press(button(page, /^From your wallet to trading/));
      pane = topSheet();
    } else {
      await there(pane, 'the box that moves money');
      await (await recorded('next-hl-money.mjs')).chooseWay(page, ...(out ? ['Trading', 'Your wallet'] : ['Your wallet', 'Trading']));
    }
    const box = pane.getByRole('textbox', { name: /^Amount/ });
    await there(box, `"Amount" for ${what}`);
    // Money they keep apart, or took out themselves, the app asks about first, and then "Still move" stands where Review does.
    const still = pane.getByRole('button', { name: 'Still move', exact: true });
    const review = pane.getByRole('button', { name: /^Review\b/, disabled: false }).or(still);
    // What was just taken out is in the wallet after ten seconds or so, and only then can it go back.
    for (const end = performance.now() + (out ? 5_000 : 60_000); !(await vis(review)); await wait(700)) {
      if (performance.now() > end) fail(`no review of ${what}: ${await squash(pane)}`);
      if (amount === 'all') await press(pane.getByRole('button', { name: /^All(, amount)?$/ }));
      else await box.fill(String(amount));
      await box.blur();
      await wait(300);
    }
    const asked = await vis(still);
    if (phone) await reviewed(pane, review, what);
    else await press(review);
    // Next to an open trade the free dollars move with every price, so most of the amount has to have gone or come.
    const most = ((units(amount) ?? 10n ** 18n) * 9n) / 10n;
    const there2 = async () => {
      const before = await venueMoney(user());
      return async () => {
        const now = await venueMoney(user());
        return (out ? before - now : now - before) >= most ? `Trading has $${Number(now / 10n ** 14n) / 1e4} free` : null;
      };
    };
    // After that question the app wants a longer hold, after a loss five seconds.
    const done = await held(/^Hold to (withdraw|move)/, what, there2, send, asked ? LONG_HOLD_MS : HOLD_MS);
    return asked ? `${done}. The app asked first whether to move it` : done;
  }

  return {
    long: order('long'),
    short: order('short'),
    /** Closes a trade: on the desk by its review, with `{ hold: true }` and on the phone by holding on the coin's own page. `{ half: true }` closes half. */
    async close(coin, { half = false, hold = phone, send = true } = {}) {
      if (hold) {
        await atCoin(coin, half ? 'Close half' : 'Close');
        return held(/^Hold to (close|sell|buy)/i, `closing ${coin}`, otherBook, send);
      }
      const front = await recorded('next-front.mjs');
      if (new URL(page.url()).pathname !== '/trade/futures') await go(page, '/trade/futures');
      return confirmed(front, (half ? front.closeHalf : front.closeAll)(page, `${coin}-PERP`), send, `closing ${coin}`);
    },
    out: (amount, how) => moved(true, amount, how),
    back: (amount = 'all', how) => moved(false, amount, how),
    /**
     * Holds back one answer the app waits for ('positions', 'orders/open', 'balances', any end of an address under /api/), or with `{ fail: 503 }`
     * lets it fail, each time it is asked, until `letGo()`. That one fails when nobody had asked, because then the look proved nothing,
     * and when the holding itself went wrong. The step then fails too, also without `letGo()`.
     */
    async holdBack(answer, { fail: status = 0 } = {}) {
      let open;
      const gate = new Promise((ok) => (open = ok));
      const asked = new Set();
      const refused = { status, body: { code: 'unavailable', message: 'TEST: the walk lets this fail' } };
      let times = 0;
      const is = (address) => {
        const at = address.split('?')[0];
        asked.add(at.replace(/^\/api\/(v1\/)?/, ''));
        return at.endsWith(`/${answer}`);
      };
      const handler = async (route) => {
        const url = new URL(route.request().url());
        const bundle = url.pathname.endsWith('/together');
        const parts = bundle ? url.searchParams.getAll('ask') : [url.pathname];
        const hits = parts.flatMap((one, i) => (is(one) ? [i] : []));
        if (!hits.length) return route.fallback();
        times++;
        if (!bundle) {
          if (status) return route.fulfill({ status, json: refused.body });
          await gate;
          return route.fallback();
        }
        // What our service does with a part that is late: the others come, and the page asks for this one by itself.
        const whole = await askedFor(route.request());
        // A bundle that was refused as a whole holds no parts: the page gets that answer as it came.
        if (whole.status !== 200) return route.fulfill(whole);
        const json = JSON.parse(whole.body);
        for (const i of hits) json.answers[i] = status ? refused : null;
        return route.fulfill({ ...whole, body: JSON.stringify(json) });
      };
      let broke = null;
      const guarded = (route) =>
        handler(route).catch(async (e) => {
          // The page may have given up on a question that was held for long.
          if (page.isClosed() || route.request().failure()) return;
          if (!broke) wrong.push((broke = new Error(`holding back ${answer}: ${why(e)}`)));
          await route.abort().catch(() => {});
        });
      await page.route('**/api/**', guarded);
      return {
        times: () => times,
        async letGo() {
          open();
          await page.unroute('**/api/**', guarded);
          if (broke) throw broke;
          if (!times) fail(`nobody asked for "${answer}" meanwhile, so nothing was held back. Asked were: ${[...asked].sort().join(', ')}`);
          return `${answer} was held back ${times} times`;
        },
      };
    },
    /** The same room as a picture on the computer and on the phone. */
    async both(room, name = room.replace(/\W+/g, '-').replace(/^-|-$/g, '')) {
      const files = [];
      for (const one of ['laptop', 'phone']) {
        const other = await here.open(one);
        await other.go(room);
        files.push(await other.snap(name));
      }
      return files.join(' ');
    },
    /** Types into the search, says what it answers, and leaves it open for a picture. */
    async ask(words) {
      const box = page.getByRole('combobox').filter({ visible: true }).last();
      if (phone) await there(box, 'the search');
      else await page.keyboard.press('Control+k');
      await box.fill('');
      await box.pressSequentially(words);
      const found = page.locator('.found, .inkbody').filter({ visible: true }).last();
      // An answer that still reads the account changes once more.
      for (let last = '', same = 0, end = performance.now() + 15_000; performance.now() < end; await wait(250)) {
        const now = await squash(found);
        same = now && now === last && !/^(Opening|Searching|Reading)/.test(now) ? same + 1 : 0;
        if (same === 3) return now;
        last = now;
      }
      return (await squash(found)) || fail(`the search says nothing to "${words}"`);
    },
    /** How much money stays apart from trading, as a person sets it in Money. */
    async safe(amount) {
      await go(page, '/money');
      const pane = page.getByRole('region', { name: 'Safe money', exact: true });
      const box = pane.getByRole('textbox');
      const change = button(pane, 'Change');
      await there(box.or(change).first(), '"Safe money" in Money');
      if (!(await vis(box))) await press(change);
      await box.fill(String(amount));
      await press(button(pane, 'Keep separate'));
      await there(change, '"Change", which says that the safe money is set,');
      return squash(pane);
    },
    /** What the exchange holds for them, in one line. */
    book,
  };
}
