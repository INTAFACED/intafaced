import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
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
/** A look a moment later. This walk doesn't know what will stand there, so there is no outcome to wait for: it writes down what does. */
export const looks = (page, ms) =>
  // oxlint-disable-next-line garden/no-wait-for-timeout -- an observer's pause in a walk that judges nothing and is never merged
  page.waitForTimeout(ms);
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
    (await page.locator('dialog[open],[role=dialog]:visible').allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, ' · ').slice(0, 900));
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
  me.away = async () => {
    for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i += 1) {
      await page.keyboard.press('Escape');
      await looks(page, 400);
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
          .replace(/\[\d+m/g, '')
          .slice(0, 700),
      );
      say('   windows:', await me.windows().catch(() => []));
      say('   ticket:', await me.ticket());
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
  me.type = async (line, { enter = false, wait = 1500 } = {}) => {
    await me.away();
    await page.keyboard.press('Control+K');
    const box = page.getByRole('combobox').first();
    await box.fill(line);
    await looks(page, wait);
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
  me.compare = async () => {
    const [ps, os, account, now] = [
      await nf.positionsShown(page).catch((e) => String(e).slice(0, 150)),
      await nf.ordersShown(page).catch((e) => String(e).slice(0, 150)),
      await nf.accountShown(page).catch((e) => String(e).slice(0, 150)),
      await held(owner),
    ];
    say('   desk positions:', ps, 'orders:', os, 'account:', account, '| exchange equity', now.equity, 'free', now.free);
    say('   desk rows:', await me.table('openPositions'));
  };
  me.done = async () => {
    say(`== ${file} · refused answers:`, [...refused.entries()]);
    await context.close();
  };
  return me;
}
export const id = () => randomBytes(3).toString('hex');
export { nf };
