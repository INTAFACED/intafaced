// The steps of a life with money, each as the person takes it: on the app's own buttons where there is a screen, and by the calls that the room's
// engine makes where the screen isn't there yet.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { answered, exchange, onChain, PORTS, rows, said, terminal, tool, until, wait } from './world.mjs';

const recorded = (file) => import(pathToFileURL(path.resolve('apps/customer/tests/real-app', file)).href);
const HOLD = 1300;
const text = async (l) => ((await l.count()) ? (await l.allInnerTexts()).join(' ') : '').replace(/\s+/g, ' ').trim();
const pane = (page) => page.getByRole('region', { name: 'Move, send, add', exact: true });
const free = async (p) => Number((await tool('/standing', { owner: p.id })).body?.free ?? NaN);

/** Money, as it opens. A page of it that was left open stands there again, and Back leads out of it. */
export async function toMoney(p) {
  const { page } = p.t;
  await page.goto('/money');
  await p.t.settle();
  const back = pane(page).getByRole('button', { name: 'Back', exact: true });
  for (let i = 0; i < 4 && (await back.isVisible()); i++) {
    await back.click();
    await wait(400);
  }
}
/** Dollars between two of a person's places, on Money. */
export async function move(p, from, to, amount, { send = true } = {}) {
  const { page } = p.t;
  await toMoney(p);
  await (await recorded('next-hl-money.mjs')).chooseWay(page, from, to);
  const box = pane(page).getByRole('textbox', { name: /^Amount/ });
  const review = pane(page).getByRole('button', { name: /^Review\b/, disabled: false });
  for (const end = Date.now() + 20_000; !(await review.isVisible()); await wait(400)) {
    if (Date.now() > end) throw new Error(`no review of ${amount} from ${from} to ${to}: ${await text(pane(page))}`);
    await box.fill(String(amount));
    await box.blur();
    await wait(300);
  }
  await review.click();
  const hold = page.getByRole('button', { name: /^Hold to/ }).last();
  await hold.waitFor({ timeout: 10_000 });
  // What the page asks for once in this browser may come a moment later than the button.
  await until(
    'the button that sends can be held',
    async () => {
      for (const risk of await pane(page).getByRole('checkbox').all()) if (await risk.isVisible()) await risk.check();
      return (await hold.getAttribute('aria-disabled')) !== 'true' && (await hold.isEnabled());
    },
    { seconds: 20 },
  );
  const words = await text(pane(page));
  if (send) await hold.click({ delay: HOLD });
  return words;
}

/** A payment to somebody by name, on Money. */
export async function payFriend(p, handle, amount, note) {
  const { page } = p.t;
  await toMoney(p);
  await page.getByRole('button', { name: 'Pay somebody', exact: true }).click();
  const to = pane(page).getByRole('textbox', { name: 'To', exact: true });
  await to.fill(`@${handle}`);
  await to.press('Enter');
  await wait(1200);
  const found = pane(page).locator('.pay-found button').first();
  if (await found.isVisible().catch(() => false)) await found.click();
  await pane(page).getByPlaceholder('Say what it is for').fill(note);
  const go = pane(page).locator('button.m-go').first();
  const much = pane(page).locator('input[inputmode=decimal]').first();
  await until(
    'the payment can be reviewed',
    async () => {
      if (Number(await much.inputValue()) !== Number(amount)) await much.fill(String(amount));
      await wait(300);
      return go.isEnabled();
    },
    { seconds: 20 },
  ).catch(async (e) => {
    throw new Error(`${e.message}: ${await text(pane(page))}`);
  });
  await go.click();
  const hold = page.getByRole('button', { name: /^Hold to/ }).last();
  await hold.waitFor({ timeout: 15_000 });
  const words = await text(pane(page));
  await hold.click({ delay: HOLD });
  // When the form says that nothing left, the person has to press again. Whether that is true, the sum says.
  let after = '';
  await until('the form answers', async () => /On its way|Received|Nothing was sent/.test((after = await text(pane(page)))), {
    seconds: 15,
  }).catch(() => {});
  if (after.includes('Nothing was sent')) throw new Error(`the payment didn’t go: ${after}`);
  return words;
}

/** The Card room at one of their cards. */
async function cardRoom(p, id) {
  await p.t.page.goto(`/my/card/${id}`);
  await p.t.settle();
}
/** The room's first card pays from the wallet. One that pays from Spending is only had from before, so the bank makes it, and the room has to show it. */
export async function takeCard(p, cardId) {
  const one = await p.write('cards.issue', {
    cardId,
    assetId: 'USDC',
    cardType: 'virtual',
    perAuthorizationLimit: '100',
    designId: 'tiger',
  });
  await cardRoom(p, one.id);
  await p.t.page.getByRole('button', { name: 'Freeze', exact: true }).waitFor({ timeout: 20_000 });
  return one;
}
export async function freezeCard(p, id) {
  await cardRoom(p, id);
  const { page } = p.t;
  const thaw = page.getByRole('button', { name: 'Unfreeze', exact: true });
  const freeze = page.getByRole('button', { name: 'Freeze', exact: true });
  await thaw.or(freeze).first().waitFor({ timeout: 15_000 });
  if (await freeze.isVisible()) await freeze.click();
  await thaw.first().waitFor({ timeout: 20_000 });
}
/** What a shop's code opens: its bill in the Pay room. Whoever gets no answer holds again, as the page tells them. */
export async function payStall(p, bill) {
  const { page } = p.t;
  await page.goto(`/my/pay/bill/${bill}`);
  await p.t.settle();
  const said = () => text(page.locator('.py-bill'));
  const hold = page.getByRole('button', { name: /^Hold to (pay|retry)/ }).last();
  await until(
    'the page says that the stall is paid',
    async () => {
      if (/\bPaid\b/.test(await said())) return true;
      if ((await hold.isVisible()) && (await hold.getAttribute('aria-disabled')) !== 'true')
        await hold.click({ delay: HOLD, timeout: 5000 });
      return false;
    },
    { seconds: 45, every: 700 },
  ).catch(async (e) => {
    throw new Error(`${e.message}: ${await said()}`);
  });
}

/** The weekday of their payday is now. The bank finds out by itself, as on any Friday. */
export const paydayNow = (p) =>
  rows((sql) => sql`update bank.pay_yourself_rules set next_run_at = now() where user_id = ${p.id} returning id::text`);

export { answered, exchange, free, onChain, pane, PORTS, randomUUID, said, terminal, text };
