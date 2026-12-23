// A customer's support request and the desk that works it, for the support journeys' files: the customer's own calls
// through Edge, the lead's desk page in the console, the guest's request from the signed-out help pages, and
// svc-support's own database for the facts no route gives (a table's columns, an append-only refusal).
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { ADMIN } from './admin.mjs';
import { deskPeople, leadAnswers } from './help-centre.mjs';
import { awayBid } from './desk.mjs';
import { api, ORIGIN, ROOT, STACK_PORTS, stackFile } from './stack.mjs';

/** A fresh signed-out page on the customer app, at the desktop size the desk's pictures use. */
export async function visitor(browser) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  return context.newPage();
}

/** The URL of svc-support's query `procedure` with `input`, as a signed-in person or the desk calls it. */
export const supportQuery = (procedure, input) => `/api/support/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`;

/**
 * A new, unclaimed "my withdrawal is missing" request from `who`, so it stays in the desk's shared queue. `label` names
 * the journey and its run in the subject; `key` makes the request's own client request id with `tag` and the retry.
 */
export async function openRequest(who, { label, key }, tag) {
  const res = await (
    await api(who)
  ).post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject: `TEST ${label} ${tag} withdrawal missing`,
    body: 'TEST My withdrawal left my account two days ago and never arrived.',
    clientRequestId: `${key}:${tag}:${test.info().retry}`,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** A new "my withdrawal is missing" request from `who`, claimed by the lead: the claim is checked, never assumed. */
export async function claimedRequest(who, run, tag) {
  const made = await openRequest(who, run, tag);
  await leadAnswers('mutation', 'claim', { ticketId: made.id }).catch(() => null);
  expect((await leadAnswers('query', 'get', { ticketId: made.id })).assigneeId).toBe((await deskPeople()).lead);
  return made;
}

/** The request open in the lead's desk workspace, at its own address. */
export async function openOnDesk(page, ticketId) {
  await page.goto(`${ADMIN}/support/${ticketId}`);
  const detail = page.getByTestId('ticket-detail');
  await expect(detail.getByRole('heading', { level: 3, name: new RegExp(`^Ticket ${ticketId.slice(0, 8)}`) })).toBeVisible();
  await expect(detail.getByTestId('ticket-actions')).toBeVisible({ timeout: 30_000 });
  return detail;
}

/** The signed-in customer opens one of their own requests as they do: Help, Your requests, then the request by subject. */
export async function openOwnRequest(page, subject) {
  await page.goto('/support');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Your requests', exact: true }).click();
  await main.getByRole('button', { name: `Open request: ${subject}`, exact: true }).click();
  await expect(page).toHaveURL(/\/support\/tickets\/[0-9a-f-]{36}$/);
}

/** A service's own database, as its own role (the role the service writes with), on the journey stack. */
export async function serviceDb(role) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const postgres = createRequire(path.join(ROOT, 'services', 'svc-support', 'package.json'))('postgres');
  const port = ctx.marker.ports.postgres ?? STACK_PORTS.postgres;
  return postgres(`postgres://${role}:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${port}/intafaced_local_test`, {
    max: 1,
    onnotice: () => {},
  });
}

export const supportDb = () => serviceDb('svc_support');

/** The guest verification mails svc-notify wrote to the stack's LOCAL TEST outbox for this address, oldest first. */
function guestVerifyMail(email) {
  const file = stackFile('status-mail-outbox.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('LOCAL-TEST '))
    .map((line) => JSON.parse(line.slice('LOCAL-TEST '.length)))
    .filter((mail) => mail.purpose === 'guest-verify' && mail.to === email);
}

/**
 * A request from someone with no account, made as a guest makes one: from the signed-out help pages (the money mule
 * policy's Contact support) to the request form, then the emailed link. The ticket's owner is the guest request's own
 * id, which no account has. Its ticket id. `label` names the journey and its run in the subject.
 */
export async function guestRequest(browser, label, handle) {
  const email = `${handle}-${test.info().retry}@example.test`;
  const context = await browser.newContext({ baseURL: ORIGIN });
  const page = await context.newPage();
  try {
    await page.goto('/help/mule-policy');
    await page.getByRole('main').getByRole('link', { name: 'Contact support', exact: true }).click();
    await expect(page).toHaveURL(/\/support\/new$/);
    const form = page.getByTestId('support-guest-new');
    await form.getByLabel('Your email address', { exact: true }).fill(email);
    await form.getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: 'Something else' });
    await form.getByLabel('Subject', { exact: true }).fill(`TEST ${label} guest withdrawal missing`);
    await form.getByLabel(/^What happened/).fill(`TEST ${label}: my withdrawal never arrived.`);
    await form.getByRole('button', { name: 'Send request', exact: true }).click();
    await expect(page.getByTestId('support-guest-check-email')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => guestVerifyMail(email).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    const text = guestVerifyMail(email).at(-1).text;
    const link = /(http\S+\/support\/guest\/verify#token=\S+)/.exec(text)?.[1];
    expect(link, text).toBeTruthy();
    await page.goto(link);
    await page.getByTestId('support-guest-verify').getByRole('button', { name: 'Open my request', exact: true }).click();
    await expect(page).toHaveURL(/\/support\/guest\/request$/);
    const ticket = page.getByTestId('support-guest-ticket');
    await expect(ticket).toBeVisible({ timeout: 15_000 });
    const id = await ticket.getAttribute('data-ticket-id');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    return id;
  } finally {
    await context.close();
  }
}

/**
 * One TEST limit buy at 90% of the best bid on our own BTC/USDT book, so it rests: an order of `who`'s own, under a
 * client order id that starts with `prefix`. 0.0002 BTC there is above the 5 USDT minimum order value and within the 20
 * USDT a custodial customer is funded with. Its id.
 */
export async function restingOrder(who, prefix) {
  const res = await (
    await api(who)
  ).post('/api/v1/orders', {
    symbol: 'BTC/USDT',
    type: 'limit',
    side: 'buy',
    price: await awayBid(90),
    amount: '0.0002',
    clientOrderId: `${prefix}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(300);
  expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
  return res.body.id;
}
