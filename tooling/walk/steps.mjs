// The everyday steps of a walk, one line each, on the buttons a person presses. How to press them stands in the app's own recorded walks
// (apps/customer/tests/real-app), read from the version that is walked: whoever changes a button changes it there, or the checks fail.
// A step ends when the exchange has it. Where its button is gone it fails and says which one.
import path from 'node:path';
import { bookLine, fail, go, here, PUBLIC, settlePage, squash, venueBook, venueMoney, vis, wait, why } from './kit.mjs';

const recorded = (file) => import(path.join(process.cwd(), 'apps/customer/tests/real-app', file));
const there = (one, what) => one.waitFor({ timeout: 10_000 }).catch(() => fail(`${what} is not there to press`));
const HOLD_MS = 1200;

/** Until the exchange says something else than before. */
async function changed(read, before, what) {
  for (const end = performance.now() + 45_000; performance.now() < end; await wait(250)) {
    const now = await read().catch(() => before);
    if (now !== before) return now;
  }
  return fail(`${what}, and 45 seconds later nothing had changed at the exchange`);
}

export function everyday(t, user) {
  const { page, size } = t;
  const phone = size === 'phone';
  const press = (one) => (phone ? one.tap() : one.click());
  const button = (within, name) => within.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
  const book = async () => bookLine(await venueBook(user()));
  const dollars = async () => String(await venueMoney(user()));

  /** Fills the desk's order form as a person does, and stops at its review or after its receipt. */
  async function atDesk(side, coin, worth, { limit, stop, target, leverage, send = true }) {
    const front = await recorded('next-front.mjs');
    const market = `${coin}-PERP`;
    const form = page.getByRole('form', { name: `Order for ${market}`, exact: true });
    if (!(await vis(form))) {
      // On another market of the desk this loads the desk for the one that was asked for, as a link to it does.
      await page.goto(`${PUBLIC}/trade/futures?symbol=${market}`);
      await there(form, `the desk's order form for ${market}`);
      await settlePage(page);
    }
    await front.windowsAway(page);
    const box = (name) => form.getByRole('textbox', { name });
    await press(button(form, side === 'long' ? 'Buy / Long' : 'Sell / Short'));
    await press(button(form, limit === undefined ? 'market' : 'limit'));
    if (leverage) await front.ticketLeverage(page, leverage);
    await front.sizeIn(form, 'quote');
    if (worth !== null) await box('Size').fill(String(worth));
    if (limit !== undefined) await box('Limit price').fill(String(limit));
    if (stop !== undefined) {
      await form.getByRole('checkbox', { name: /^Auto-(sell|close)$/ }).setChecked(Boolean(stop));
      if (stop) await box(/^Auto-(sell|close) price$/).fill(String(stop));
    }
    if (target) {
      await press(button(form, '+ Target'));
      await box('Target price').fill(String(target));
    }
    return confirmed(front, front.theTrade(page), send, `${side} ${worth ?? 'the suggested size'} of ${coin}`);
  }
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

  /** Opens a coin's own page and presses one of the buttons at its foot. The sheet that opens lies on top. */
  async function atCoin(coin, name) {
    if (new URL(page.url()).pathname !== `/coin/${coin}` || (await page.getByRole('dialog').count()) > 1) {
      await page.goto(`${PUBLIC}/coin/${coin}`);
      await settlePage(page);
    }
    const one = button(page, name);
    await there(one, `"${name}" on the page of ${coin}`);
    await press(one);
  }
  /** Holds the button that sends, after what the page still asks for once in this browser. */
  async function held(name, what, { send = true } = {}) {
    const { allow } = await recorded('next-phone.mjs');
    const one = page.getByRole('button', { name }).last();
    if (phone) await allow(page.getByRole('dialog').last(), one, new Set());
    await there(one, `"Hold to …" for ${what}`);
    const words = await squash(page.getByRole('dialog').last());
    if (!send) return words;
    const before = await book();
    await one.click({ delay: HOLD_MS });
    return `Now ${await changed(book, before, `${what} was held`)}`;
  }
  async function onPhone(side, coin, worth, { limit, stop, target, leverage, send }) {
    const { openReview } = await recorded('next-phone.mjs');
    await atCoin(coin, side === 'long' ? 'Long' : 'Short');
    const sheet = page.getByRole('dialog', { name: /^(Long|Short) / }).last();
    const box = (name) => sheet.getByRole('textbox', { name });
    await there(box('Worth'), `"Worth" in the ${side} sheet of ${coin}`);
    await box('Worth').fill(String(worth));
    await press(button(sheet, limit === undefined ? 'Now' : 'At a price'));
    if (limit !== undefined) await box(/^At or (below|above), a price$/).fill(String(limit));
    if (leverage) await press(button(sheet, `${leverage}×`));
    if (stop === false || stop === null) await press(button(sheet, 'None'));
    else if (stop) await box(/^Auto-(sell|close), a price$/).fill(String(stop));
    if (target) await box('Target, a price').fill(String(target));
    await openReview(sheet, button(sheet, 'Review'), new Set());
    return held(/^Hold to /, `${side} ${worth} of ${coin}`, { send });
  }
  const order =
    (side) =>
    (coin, worth, how = {}) =>
      (phone ? onPhone : atDesk)(side, coin, worth, how);

  /** Money between trading and their own wallet: chooses the way, types, reviews and holds. */
  async function moved(from, to, amount, { send = true } = {}) {
    const { chooseWay } = await recorded('next-hl-money.mjs');
    await go(page, '/money');
    const pane = page.getByRole('region', { name: 'Move, send, add', exact: true });
    await there(pane, 'the box that moves money');
    await chooseWay(page, from, to);
    if (amount === 'all') await press(button(pane, 'All'));
    else await pane.getByRole('textbox', { name: /^Amount/ }).fill(String(amount));
    const review = pane.getByRole('button', { name: /^Review\b/, disabled: false });
    await review
      .waitFor({ timeout: 10_000 })
      .catch(async () => fail(`no review of ${amount} from ${from} to ${to}: ${await squash(pane)}`));
    await press(review);
    const hold = page.getByRole('button', { name: /^Hold to (withdraw|move)/ });
    await there(hold, `"Hold to …" for ${amount} from ${from} to ${to}`);
    if (!send) return squash(pane);
    const before = await dollars();
    await hold.click({ delay: HOLD_MS });
    const now = await changed(dollars, before, `${amount} from ${from} to ${to} was held`);
    return `trading holds $${Number(BigInt(now) / 10n ** 14n) / 1e4}`;
  }

  return {
    long: order('long'),
    short: order('short'),
    /** Closes a trade: on the desk by its review, `{ hold: true }` and on the phone on the coin's own page by holding. `{ half: true }` closes half. */
    async close(coin, { half = false, hold = phone, send = true } = {}) {
      if (hold) {
        await atCoin(coin, half ? 'Close half' : 'Close');
        return held(/^Hold to close/, `closing ${coin}`, { send });
      }
      const front = await recorded('next-front.mjs');
      if (new URL(page.url()).pathname !== '/trade/futures') await go(page, '/trade/futures');
      return confirmed(front, (half ? front.closeHalf : front.closeAll)(page, `${coin}-PERP`), send, `closing ${coin}`);
    },
    out: (amount, how) => moved('Trading', 'Your wallet', amount, how),
    back: (amount = 'all', how) => moved('Your wallet', 'Trading', amount, how),
    /**
     * Holds back one answer the app waits for ('positions', 'orders/open', 'balances', any end of an address under /api/), or with `{ fail: 503 }`
     * lets it fail, each time it is asked, until `letGo()`. That one fails when nobody had asked, because then the look proved nothing.
     */
    async holdBack(answer, { fail: status = 0 } = {}) {
      let open;
      const gate = new Promise((ok) => (open = ok));
      const asked = new Set();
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
          if (status) return route.fulfill({ status, json: { code: 'unavailable', message: 'TEST: the walk lets this fail' } });
          await gate;
          return route.fallback();
        }
        // What our service does with a part that is late: the others come, and the page asks for this one by itself.
        const response = await route.fetch();
        const json = await response.json();
        for (const i of hits)
          json.answers[i] = status ? { status, body: { code: 'unavailable', message: 'TEST: the walk lets this fail' } } : null;
        return route.fulfill({ response, json });
      };
      const gone = (route) => handler(route).catch((e) => console.log(`holding back ${answer}: ${why(e)}`));
      await page.route('**/api/**', gone);
      return {
        times: () => times,
        async letGo() {
          open();
          await page.unroute('**/api/**', gone);
          if (!times) fail(`nobody asked for "${answer}" meanwhile, so nothing was held back. Asked were: ${[...asked].sort().join(', ')}`);
          return `held back ${times} times`;
        },
      };
    },
    /** The same room as a picture on the computer and on the phone. */
    async both(room, name = room.replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'home') {
      const files = [];
      for (const one of ['laptop', 'phone']) {
        const other = await here.open(one);
        await other.go(room);
        files.push(await other.snap(name));
      }
      return files.join(' ');
    },
    /** What the exchange holds for them, in one line. */
    book,
  };
}
