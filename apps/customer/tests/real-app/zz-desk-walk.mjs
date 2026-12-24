import { privateKeyToAccount } from 'viem/accounts';
import { expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { restartWithSetting, signOutBrowser } from './stack.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { testVenue, venueForThisFile, venueRecord } from './venue.mjs';
import * as nf from './next-front.mjs';

// A walk of the new desk on the play-money exchange at TEST prices. It judges nothing: every step says what the page showed and what
// the exchange itself holds, takes a picture and goes on.
export function setUp(test) {
  venueForThisFile(test, 'practice-test');
  test.beforeAll(() => {
    test.setTimeout(240_000);
    restartWithSetting('identity', 'LOCAL_STACK_NEXT_FRONT', 'everyone');
  });
  test.afterAll(() => {
    test.setTimeout(240_000);
    restartWithSetting('identity', 'LOCAL_STACK_NEXT_FRONT', null);
  });
}
/** What a person sees of the desk, without the seconds that count down in it. */
const seen = (page) =>
  page
    .locator('dialog[open], [role=dialog]:visible, section.ledger:visible, form[aria-label^="Order for"], .after')
    .allInnerTexts()
    .then((all) => all.join('|').replace(/\d+ ?s\b/g, ''))
    .catch(() => 'between two pages');
/** The page holds still: the same words for `quiet` ms. One that never does is looked at as it is. */
export async function still(page, { quiet = 1_200, within = 15_000 } = {}) {
  let last = null;
  let since = Date.now();
  const calm = async () => {
    const now = await seen(page);
    if (now !== last || /Loading|Checking|Reading|Searching/.test(now)) [last, since] = [now, Date.now()];
    return Date.now() - since >= quiet;
  };
  await expect
    .poll(calm, { timeout: within, intervals: [200] })
    .toBe(true)
    .catch(() => say('   (the page kept changing)'));
}
export const say = (...all) => console.log('W|', ...all.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))));
export const mark = async (symbol, price) => {
  const { status, body } = await testVenue('/test/set-mark', { symbol, price: String(price) });
  if (status !== 200) say('SET-MARK', symbol, price, status, body);
};
const at = async (owner, path, more) => (await venueRecord(owner, path, more)).value;
/** What the exchange itself holds for this wallet, in one line for each thing. */
export async function held(owner) {
  const [positions, orders, sum] = await Promise.all([at(owner, '/positions'), at(owner, '/open-orders'), at(owner, '/account-summary')]);
  return {
    positions: positions.map(
      (o) =>
        `${o.side} ${o.size} ${o.symbol} at ${o.entryPrice} ${o.leverageBps / 10000}x ${o.marginMode} liq ${o.liquidationPrice.known ? o.liquidationPrice.value : o.liquidationPrice.none ? 'none' : 'unknown'}`,
    ),
    orders: orders.map(
      (o) =>
        `${o.side} ${o.remaining} ${o.symbol} ${o.type} ${o.price} ${o.timeInForce}${o.trigger ? ` ${o.trigger.role} ${o.trigger.price} ${o.trigger.state}` : ''}${o.reduceOnly ? ' closes only' : ''}${o.waitsForEntry ? ' waits for entry' : ''}`,
    ),
    equity: sum.equity,
    free: sum.free,
    margin: sum.usedMargin,
  };
}
export const record = at;

/** A walker: a person, a wallet and a page, and everything they do. */
export async function walker(browser, { file, market = 'ETH-PERP' }) {
  const context = await browser.newContext({ viewport: { width: 1710, height: 980 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  const refused = new Map();
  page.on('response', async (r) => {
    if (r.status() < 400) return;
    const where = `${r.status()} ${new URL(r.url()).pathname}`;
    if (!refused.has(where)) refused.set(where, (await r.text().catch(() => '')).slice(0, 160));
  });
  const who = await signUp(page, 'deskwalk', { landing: '/verification' });
  await signOutBrowser(context);
  // What somebody whose session ended meets in a browser that knows the new front, once it is open for everyone.
  await page.goto('/login?redirect=%2Fverification');
  const enter = page.getByRole('button', { name: 'Sign in', exact: true }).first();
  await enter.waitFor({ timeout: 30_000 });
  say(
    `== ${file} · signed out, at the sign-in page:`,
    await nf.frontShown(page),
    '| a field for the password:',
    await page.locator('input[name=password]').count(),
  );
  if ((await nf.frontShown(page)) === 'next') {
    await enter.click();
    say('   its Sign in card:', (await page.getByRole('dialog').first().innerText()).replace(/\s*\n\s*/g, ' · '));
    await page
      .screenshot({ path: `${process.env.WALK_OUT ?? '/tmp/intafaced-real-app/results/walk'}/${file}-00-signed-out.png` })
      .catch(() => {});
  }
  // The walk goes on as a new browser does: without the memory of the new front, today's sign-in page answers.
  await page.evaluate(() => localStorage.removeItem('intafaced.front.v1'));
  const privateKey = testWalletKey();
  const owner = privateKeyToAccount(privateKey).address.toLowerCase();
  let shot = 0;
  const me = { page, context, who, privateKey, owner, file, market, refused, errors };
  me.pic = (name) => {
    shot += 1;
    return page
      .screenshot({
        path: `${process.env.WALK_OUT ?? '/tmp/intafaced-real-app/results/walk'}/${file}-${String(shot).padStart(2, '0')}-${name}.png`,
      })
      .catch(() => {});
  };
  me.windows = async () =>
    (await page.locator('dialog[open],[role=dialog]:visible').allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, ' · ').slice(0, 2400));
  me.ticket = async () =>
    (
      await page
        .getByRole('form', { name: /^Order for / })
        .innerText()
        .catch(() => 'no ticket')
    )
      .replace(/\s*\n\s*/g, ' · ')
      .slice(0, 900);
  me.table = async (which) =>
    (await page.locator(`section.ledger:visible table.${which} > tbody > tr`).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  /** Allows trading as next-front.mjs does, and says every question the desk asked and what our service answered. */
  me.allow = async () => {
    const began = Date.now();
    const lines = [];
    const hear = async (r) => {
      const path = new URL(r.url()).pathname;
      if (!/venue\/(session|submit|prepare|protection|builder)/.test(path)) return;
      const body = await r.json().catch(() => null);
      const outcome = body?.outcome ?? body?.lastOutcome;
      const said = path.endsWith('/session')
        ? `${body?.current?.state} ${body?.current?.agentAddress?.slice(0, 8)}`
        : outcome
          ? `accepted ${outcome.accepted} ${outcome.refusal?.detail ?? ''}`
          : (body?.value ?? body?.intafacedCode ?? '');
      lines.push(`${Date.now() - began} ${r.request().method()} ${path.split('/venue/')[1]} ${r.status()} ${said}`);
    };
    page.on('response', hear);
    let looking = true;
    const step = page.locator('form[aria-label^="Order for"] .orderAction button');
    const watch = (async () => {
      let last = null;
      while (looking) {
        const now = (await step.allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
        if (now !== last) lines.push(`${Date.now() - began} BUTTON ${now}`);
        last = now;
        await new Promise((go) => setTimeout(go, 40));
      }
    })();
    try {
      return await nf.openToTrade(page, who, privateKey);
    } finally {
      looking = false;
      await watch;
      page.off('response', hear);
      say('   asked and answered:', lines);
    }
  };
  /** The rows of the orders that hold this price, as the desk writes it. */
  me.orderAt = (shown) =>
    page
      .locator('table.openOrders tbody tr')
      .filter({ has: page.getByRole('button', { name: shown, exact: true }) })
      .first();
  /** Its tab, where the orders share a pane with the positions. */
  me.orders = async () => {
    const tab = page.getByRole('tab', { name: /^Open orders/ });
    if (await tab.count()) await tab.click();
  };
  me.risk = async () => {
    await me.away();
    await page.getByRole('button', { name: 'What can hurt me?', exact: true }).locator('visible=true').first().click();
    await still(page, { quiet: 4_000, within: 40_000 });
    say('   says:', await me.windows());
  };
  me.away = async () => {
    for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i += 1) {
      await page.keyboard.press('Escape');
      await still(page, { quiet: 300, within: 3_000 });
    }
  };
  /** One step: its fault is written down with what the page showed, and the walk goes on. */
  me.step = async (name, work) => {
    const began = Date.now();
    say(`== ${file} · ${name}`);
    try {
      await work();
    } catch (error) {
      say(
        `!! ${name}:`,
        String(error?.message ?? error)
          .split(String.fromCharCode(27))
          .join('')
          .replace(/\[\d+m/g, '')
          .replace(/\s+/g, ' ')
          .slice(0, 700),
      );
      say('   windows:', await me.windows().catch(() => []));
      say('   ticket:', await me.ticket());
      // Without trading allowed there is nothing to walk.
      if (/allow.* trading/.test(name)) {
        await me.pic('not-allowed');
        throw error;
      }
    }
    await me.pic(name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40));
    say('   exchange:', await held(owner).catch((e) => String(e).slice(0, 200)));
    say(`   ${Date.now() - began} ms`);
    if (errors.length) say('   page errors:', errors.splice(0));
  };
  /** Reviews and sends what a button asks for, as next-front.mjs does, and says all of it. */
  me.through = async (one) => {
    const { sends, words } = await nf.review(one);
    say('   review:', sends ? 'can go' : 'REFUSED', '|', words.replace(/\s*\n\s*/g, ' · ').slice(0, 900));
    if (!sends) return null;
    say('   window:', await me.windows());
    await nf.send(one);
    const got = await nf.answer(one);
    say('   answer:', got.result, '|', got.words.replace(/\s*\n\s*/g, ' · ').slice(0, 500));
    return got;
  };
  /** The review that is already open: says it, sends it, says the answer. */
  me.confirm = async ({ double = false } = {}) => {
    const review = page.locator('dialog.review');
    const yes = review.getByRole('button', { name: /^Confirm / });
    const no = review.locator('.statement[role="alert"]');
    await yes.or(no).first().waitFor({ timeout: 30_000 });
    say('   window:', await me.windows());
    if (!(await yes.isVisible())) return null;
    await (double ? yes.dblclick() : yes.click());
    const got = await nf.answer({ page });
    say('   answer:', got.result, '|', got.words.replace(/\s*\n\s*/g, ' · ').slice(0, 500));
    return got;
  };
  /** Types a line in ⌘K and says what it offers. */
  me.type = async (line, { enter = false, wait = 1_500 } = {}) => {
    await me.away();
    await page.keyboard.press('Control+K');
    const box = page.getByRole('combobox').first();
    await box.fill(line);
    await still(page, { quiet: wait });
    const rows = (await page.getByRole('option').allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, ' · ')).slice(0, 6);
    const foot = (
      await page
        .locator('.commandFoot')
        .innerText()
        .catch(() => '')
    ).replace(/\s*\n\s*/g, ' · ');
    const effect = (await page.locator('.effect').allInnerTexts()).join(' ').replace(/\s*\n\s*/g, ' · ');
    say(`   typed "${line}":`, rows, '| effect:', effect, '| foot:', foot);
    if (enter) await page.keyboard.press('Enter');
    return rows;
  };
  /** The desk beside the exchange, once they say the same or after half a minute. */
  me.compare = async () => {
    const began = Date.now();
    const plain = (x) => (x === null || x === undefined ? null : String(Number(x)));
    let desk = null;
    const agree = async () => {
      const [ps, os, account] = [await nf.positionsShown(page), await nf.ordersShown(page), await nf.accountShown(page)];
      const [positions, orders, sum] = await Promise.all([
        at(owner, '/positions'),
        at(owner, '/open-orders'),
        at(owner, '/account-summary'),
      ]);
      desk = { positions: ps, orders: os, account };
      const mine = Array.isArray(ps) ? ps.map((one) => `${one.side} ${plain(one.size)} ${plain(one.entry)}`).sort() : ps;
      const theirs = positions.length ? positions.map((one) => `${one.side} ${plain(one.size)} ${plain(one.entryPrice)}`).sort() : 'none';
      const count = Array.isArray(os) ? os.length : os === 'none' ? 0 : os;
      return [
        JSON.stringify(mine) === JSON.stringify(theirs) ? null : 'positions',
        count === orders.length ? null : 'orders',
        plain(account.equity) === plain(sum.equity) ? null : 'equity',
        plain(account.free) === plain(sum.free) ? null : 'free',
      ].filter(Boolean);
    };
    let off = ['not read'];
    await expect
      .poll(async () => (off = await agree().catch((e) => [String(e).slice(0, 160)])).length, { timeout: 30_000 })
      .toBe(0)
      .catch(() => {});
    say(
      off.length ? `   DESK AND EXCHANGE DIFFER in ${off.join(', ')}` : `   desk = exchange after ${Date.now() - began} ms`,
      '| desk:',
      desk,
    );
    say('   desk rows:', await me.table('openPositions'));
  };
  me.done = async () => {
    say(`== ${file} · refused answers:`, [...refused.entries()]);
    await context.close();
  };
  return me;
}
export { nf };
