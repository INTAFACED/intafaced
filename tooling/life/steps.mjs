// The steps of a life with money, each as the person takes it: on the app's own buttons where there is a screen, and by the calls that the room's
// engine makes where the screen isn't there yet.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { answered, exchange, onChain, PORTS, said, terminal, tool, until, wait } from './world.mjs';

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
  await pane(page).locator('input[inputmode=decimal]').first().fill(String(amount));
  const to = pane(page).getByRole('textbox', { name: 'To', exact: true });
  await to.fill(`@${handle}`);
  await to.press('Enter');
  await wait(1200);
  const found = pane(page).locator('.pay-found button').first();
  if (await found.isVisible().catch(() => false)) await found.click();
  await pane(page).getByPlaceholder('Say what it is for').fill(note);
  const go = pane(page).locator('button.m-go').first();
  await until('the payment can be reviewed', () => go.isEnabled(), { seconds: 20 });
  await go.click();
  const hold = page.getByRole('button', { name: /^Hold to/ }).last();
  await hold.waitFor({ timeout: 15_000 });
  const words = await text(pane(page));
  await hold.click({ delay: HOLD });
  return words;
}

/** The rows of a service's own tables, for a clock that nobody wants to wait for. */
export async function rows(url, ask) {
  const driver = createRequire(path.resolve('services/svc-money/package.json'))('postgres');
  const sql = (driver.default ?? driver)(url, { max: 1 });
  try {
    return await ask(sql);
  } finally {
    await sql.end();
  }
}
/** The weekday of their payday is now. The bank finds out by itself, as on any Friday. */
export const paydayNow = (p) =>
  rows(globalThis.lifeRuns.bank.env.DATABASE_URL, (sql) => sql`update bank.pay_yourself_rules set next_run_at = now() where user_id = ${p.id} returning id::text`);

export { answered, exchange, free, onChain, pane, PORTS, randomUUID, said, terminal, text };
