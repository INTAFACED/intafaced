import { expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { figureOf } from './figures.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';

// The hands and eyes of a walk on the new front, whatever it looks like. A screen carries four marks nobody sees, named after
// the plug (apps/customer/src/next/plug.ts), so that its words, its places and its number of clicks stay the designer's:
//
//   data-is="position BTC-PERP"   the box of one thing, with its id: ticket, review, answer, position, order, fill, trade
//                                 (ticket and trade by market), market, account, wallet, positions.
//   data-is="entry"               inside a box: one figure or word by its name in the plug, with nothing else in it.
//   data-put="size"               a field. A choice says which: data-put="side=long", data-put="stop=none". The part of a
//                                 position to close is data-put="share=0.5", or a field data-put="share" in percent.
//   data-do="review"              what a press does: review, send, back, close, connect, sign.
//   data-opens="ticket"           what leads to a box or a field that isn't on the screen yet.
//
// A mark carries no value. These hands read the text a person sees, and refuse one that is hidden, covered or shown twice
// with two answers. A mark that is missing fails the step by its name. What a step proves is never here (first-position.mjs).

const STEPS_TO_A_BOX = 4;

/** Why a person couldn't see this element, or null. */
const unseen = (el) => {
  const box = el.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) return 'has no size';
  if (getComputedStyle(el).visibility !== 'visible') return 'is hidden';
  for (let at = el; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 0.3) return 'is see-through';
  const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!top || !(el.contains(top) || top.contains(el))) return 'is covered or off the screen';
  return null;
};

export function nextHands(page) {
  const is = (name, id) => (id === undefined ? `[data-is="${name}"], [data-is^="${name} "]` : `[data-is="${name} ${id}"]`);
  const shown = (selector, inside = page) => inside.locator(selector).filter({ visible: true });

  /** Follows what the screen says leads to `name`, until `target` is on it. */
  async function reach(target, name, id, what = name) {
    for (let step = 0; step < STEPS_TO_A_BOX; step += 1) {
      if (await target.first().isVisible()) return target.first();
      const ways = shown(`[data-opens~="${name}"]`);
      const own = id === undefined ? ways : shown(`[data-opens~="${name}"][data-opens~="${id}"]`);
      const way = (await own.count()) > 0 ? own.first() : ways.first();
      if ((await way.count()) === 0) break;
      await way.click();
      await target
        .first()
        .waitFor({ timeout: 2_000 })
        .catch(() => {});
    }
    await expect(
      target.first(),
      `the new front shows "${what}"${id === undefined ? '' : ` of ${id}`} (data-is or data-put, or what data-opens it)`,
    ).toBeVisible();
    return target.first();
  }
  const box = (name, id) => reach(shown(is(name, id)), name, id);

  /** The text a person sees at each place that shows `field` of this box. All of them must say the same. */
  async function text(name, id, field) {
    const all = shown(is(name, id)).locator(`[data-is="${field}"]`).filter({ visible: true });
    await box(name, id);
    await reach(all, name, id, `${field}" of "${name}`);
    const said = [];
    for (const one of await all.all()) {
      await one.scrollIntoViewIfNeeded();
      const why = await one.evaluate(unseen);
      expect(why, `"${field}" of ${name} ${id ?? ''} ${why}, so nobody can read it`).toBeNull();
      said.push((await one.innerText()).trim());
    }
    const answers = new Set(said.map((s) => figureOf(s).value ?? s));
    expect([...answers], `"${field}" of ${name} ${id ?? ''} has one answer on the whole screen`).toHaveLength(1);
    expect(said[0], `"${field}" of ${name} ${id ?? ''} says something`).not.toBe('');
    return said[0];
  }
  const figure = async (name, id, field) => figureOf(await text(name, id, field));
  const figures = async (name, id, fields) => {
    const out = {};
    for (const field of fields) out[field] = await figure(name, id, field);
    return out;
  };

  async function button(action, inside = page) {
    const one = shown(`[data-do~="${action}"]`, inside).first();
    await expect(one, `the new front has a control for "${action}" (data-do)`).toBeVisible();
    await expect(one, `the control for "${action}" has a name for a screen reader`).toHaveAccessibleName(/\S/);
    await expect(one).toBeEnabled();
    return one;
  }

  const CHOSEN = ['aria-pressed', 'aria-checked', 'aria-selected'];
  /** Puts `value` in the ticket's field, or presses the choice that means it. */
  async function put(ticket, field, value, { optional = false } = {}) {
    const choice = shown(`[data-put~="${field}=${value}"]`, ticket);
    const input = shown(`[data-put~="${field}"]`, ticket);
    if (optional && (await choice.count()) + (await input.count()) === 0) return;
    const at = await reach(choice.or(input), field);
    if ((await choice.count()) > 0) {
      const chosen = await choice
        .first()
        .evaluate((el, names) => el.checked === true || names.some((n) => el.getAttribute(n) === 'true'), CHOSEN);
      if (!chosen) await choice.first().click();
    } else if (await at.evaluate((el) => el.tagName === 'SELECT')) await at.selectOption(value);
    else await at.fill(value);
  }

  /** The ticket of this market in front, by its row or by the ticket's own choice of market. */
  async function ticketOf(symbol) {
    const ticket = shown(is('ticket', symbol));
    const choice = shown('[data-put~="market"]');
    if (!(await ticket.first().isVisible()) && (await choice.count()) > 0) await choice.first().selectOption(symbol);
    return reach(ticket, 'ticket', symbol);
  }

  /** The review, or the words of the refusal that came instead. */
  async function reviewed() {
    const review = shown(is('review'));
    const refused = shown(is('refused'));
    await expect(review.or(refused).first(), 'the new front shows a review or says why not').toBeVisible({ timeout: 30_000 });
    return (await review.count()) > 0;
  }

  async function askOpen({ symbol, side, size, leverage, stop }) {
    const ticket = await ticketOf(symbol);
    await put(ticket, 'kind', 'market', { optional: true });
    await put(ticket, 'in', 'base', { optional: true });
    await put(ticket, 'leverage', leverage);
    await put(ticket, 'size', size);
    await put(ticket, 'stop', stop);
    await put(ticket, 'side', side);
    // a Buy key may be the choice of the side and the way to the review in one: then it is never pressed twice
    const both = shown(`[data-put~="side=${side}"][data-do~="review"]`, ticket);
    if ((await both.count()) === 0) await (await button('review', ticket)).click();
    return reviewed();
  }

  return {
    async open({ who, key }) {
      const { chainId } = await venueInfo();
      const wallet = await installTestWallet(page, { chainId, privateKey: key });
      await signIn(page, who);
      // The server's sign-in answer named this account's front, and the browser remembers it (src/app/front.ts). The next
      // load asks the server again: after a no the old front comes back and both signs below are gone.
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('intafaced.front.v1')), {
          message: 'the server gives this account the new front',
        })
        .toBe('next');
      await page.goto('/trade/futures');
      await expect(page.locator('#root > *').first()).toBeVisible({ timeout: 30_000 });
      const address = shown(is('wallet')).locator('[data-is="address"]');
      const connect = shown('[data-do~="connect"]');
      for (let press = 0; press < 2 && !(await address.first().isVisible()); press += 1) {
        await expect(connect.or(address).first(), 'the new front offers to connect a wallet (data-do="connect")').toBeVisible();
        const ours = connect.filter({ hasText: 'TEST Wallet' });
        await ((await ours.count()) > 0 ? ours : connect).first().click();
        await address
          .first()
          .waitFor({ timeout: 5_000 })
          .catch(() => {});
      }
      const said = (await text('wallet', undefined, 'address')).toLowerCase();
      const [start, end = ''] = said.split(/…|\.{3}/);
      expect(
        start.length >= 6 && wallet.address.startsWith(start) && wallet.address.endsWith(end),
        `the wallet shown, ${said}, is this one`,
      ).toBe(true);
      // never the old front by mistake: it would pass for the wrong reason
      await expect(page.locator('html[data-front-asking]'), 'this page is the new front').toHaveCount(1);
      await expect(page.locator('html[data-look]')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('intafaced.front.v1'))).toBe('next');
      return wallet;
    },

    async reviewOpen(trade) {
      if (!(await askOpen(trade))) throw new Error(`the new front refused the trade: ${await shown(is('refused')).first().innerText()}`);
      return {
        side: (await text('review', undefined, 'side')).toLowerCase(),
        ...(await figures('review', undefined, ['size', 'worst', 'margin', 'fee', 'liquidation', 'leverage'])),
      };
    },

    /** Asks for the same trade where it must be refused; what a person then reads. */
    async refusedOpen(trade) {
      expect(await askOpen(trade), 'no review opens').toBe(false);
      const words = shown(is('refused')).first();
      expect(await words.evaluate(unseen)).toBeNull();
      return (await words.innerText()).trim();
    },

    async back() {
      await (await button('back', await box('review'))).click();
      await expect(shown(is('review'))).toHaveCount(0);
    },

    /** Any part the front offers: the size on the review says which, and that one is judged. */
    async reviewClose(symbol, part) {
      await box('position', symbol);
      if (part) {
        const some = shown('[data-put="share"], [data-put^="share="]:not([data-put="share=1"])');
        const at = await reach(some, 'share', symbol);
        if ((await at.getAttribute('data-put')) === 'share') await at.fill('40');
        else await at.click();
      } else {
        const whole = shown('[data-put="share=1"]');
        const typed = shown('[data-put="share"]');
        if ((await whole.count()) > 0) await whole.first().click();
        else if ((await typed.count()) > 0) await typed.first().fill('100');
      }
      if (!(await shown(is('review')).first().isVisible())) await (await button('close')).click();
      expect(await reviewed(), 'a close is never refused: it only makes a position smaller').toBe(true);
      return {
        side: (await text('review', undefined, 'side')).toLowerCase(),
        ...(await figures('review', undefined, ['size', 'worst', 'fee'])),
      };
    },

    async send({ twice = false } = {}) {
      const send = await button('send', await box('review'));
      expect(await send.evaluate(unseen)).toBeNull();
      if (!twice) await send.click();
      else
        await send.evaluate((b) => {
          b.click();
          b.click();
        });
    },

    /** The front's answer to what was sent: how much was filled. A sheet before a wallet prompt is answered on the way. */
    async answer() {
      const answer = shown(is('answer'));
      const sign = shown('[data-do~="sign"]');
      await expect(async () => {
        if (await sign.first().isVisible()) await sign.first().click();
        await expect(answer.first()).toBeVisible({ timeout: 1_000 });
      }, 'the new front answers (data-is="answer")').toPass({ timeout: 45_000 });
      return { filled: await figure('answer', undefined, 'filled') };
    },

    async position(symbol) {
      const fields = ['size', 'entry', 'mark', 'profit', 'margin', 'leverage', 'liquidation'];
      return { ...(await figures('position', symbol, fields)), marginMode: (await text('position', symbol, 'marginMode')).toLowerCase() };
    },

    async holdsNothing(symbol) {
      const list = await box('positions');
      await expect(shown(is('position', symbol))).toHaveCount(0);
      await expect(list, 'the list says that it is empty').toHaveText(/\S/);
    },

    marginUsed: () => figure('account', undefined, 'marginUsed'),
    market: (symbol) => figures('market', symbol, ['mark']),
    history: async () => {},
    fillProfit: (fillId) => figure('fill', fillId, 'profit'),
    /** `Trade.result` in the plug counts the fees in. */
    closedTrade: async (symbol) => ({ afterFees: await figure('trade', symbol, 'result') }),
  };
}
