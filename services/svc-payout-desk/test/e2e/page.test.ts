import { afterAll, afterEach, beforeAll, expect, inject, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Page } from '../support/page.js';
import { usdc, World, type Person } from '../support/world.js';

/** The page that people see, in front of the real server with a real Postgres and a network: what it says, and what then really happens. */
let w: World;
const pages: Page[] = [];
const open = async (...args: Parameters<typeof Page.open>): Promise<Page> => {
  const page = await Page.open(...args);
  pages.push(page);
  return page;
};
beforeAll(async () => {
  w = await World.create(inject('postgres'), { blockSeconds: 1 });
  await w.start({ env: { PAYOUT_DESK_TWO_APPROVERS_FROM: '1000' } });
});
afterEach(async () => {
  for (const page of pages.splice(0)) await page.close();
});
afterAll(() => w?.stop());

const wallet = () => privateKeyToAccount(generatePrivateKey());
const csv = (people: readonly Person[]): string =>
  ['name,address,reference,amount', ...people.map((p) => `${p.name},${p.address},${p.reference},${p.amount}`)].join('\n');
/** "1,330.10" as a number that can be added. */
const amountIn = (text: string): bigint => parseAmount(/([\d,]+\.\d+)/.exec(text)![1]!.replaceAll(',', ''));
const total = (people: readonly Person[]): bigint => people.reduce((sum, p) => sum + parseAmount(p.amount), 0n);

/** Somebody comes with a wallet that holds money, and opens a desk. */
async function firm(name: string): Promise<{ page: Page; wallets: ReturnType<typeof wallet>[] }> {
  const wallets = [wallet(), wallet()];
  await w.chain.mint(wallets[0]!.address, usdc(10_000));
  const page = await open(w.server.url, { wallets });
  await page.fill('.door input', name);
  await page.press('Sign in with wallet');
  await page.sees('10,000.00 USDC', '.side');
  return { page, wallets };
}
async function check(page: Page, title: string, list: string): Promise<void> {
  await page.press('New payout');
  await page.fill('[aria-label=Title]', title);
  await page.fill('textarea', list);
  await page.press('Check the list');
  await page.sees(title, '.hero');
}
const approve = async (page: Page): Promise<void> => {
  await page.press('Ask for approval');
  await page.press('Open the approval page');
  await page.sees('Do you approve this list?');
};
/** Every row of the desk's list with its amount, and what it calls "Paid so far". */
const sums = (page: Page) => ({
  rows: page
    .all('.all .list button')
    .filter((row) => /paid/i.test(row.querySelector('small').textContent))
    .reduce((sum, row) => sum + amountIn(row.querySelector('.n b').textContent), 0n),
  soFar: page.all('.so-far').length === 0 ? 0n : amountIn(page.text('.so-far .fig')),
});

it('a list with mistakes, put right on the page, approved by two, paid to the last digit and proven', async () => {
  const { page, wallets } = await firm('Lantern');
  const people = w.people(3).map((p, i) => ({ ...p, amount: ['400.000001', '350.75', '420.5'][i]! }));
  const wrong = people.map((p, i) => ({ ...p, address: i === 1 ? ('0x12' as const) : p.address, amount: i === 2 ? '1.250' : p.amount }));
  await check(page, 'December', csv(wrong));
  await page.sees('This is not an address', '.now');
  expect(page.text('.hero')).toContain('No total yet');
  await page.fill('.the-list .row input', people[1]!.address);
  await page.fill('.the-list .row input', people[2]!.amount, 1);
  await page.press('Check again');

  // From 1,000 on a second person has to approve. The list is right, so its sum stands there already.
  await page.sees('It takes a second person', '.now');
  expect(amountIn(page.text('.hero .fig'))).toBe(total(people));
  await page.press('Take my own “second test wallet”');
  await page.press('Save, with your wallet');
  await approve(page);
  expect(page.signed).toEqual([]);
  await page.press('as the firm’s owner');
  await page.sees('1 of 2', '.now');
  expect(await w.balance(wallets[0]!.address)).toBe(usdc(10_000));
  await page.press('as the second approver');
  await page.sees(/^Paid/, '.now');
  expect(page.signed.map((s) => s.by)).toEqual(wallets.map((x) => x.address));

  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
  await page.press('Back to the desk');
  await page.sees('The network confirms: each person got the amount in this list (3 transfers read just now).', '.now');
  expect(amountIn(page.text('.hero .fig'))).toBe(total(people));
  await page.until('the sum of the rows', () => sums(page).soFar === total(people));
  expect(sums(page).rows).toBe(total(people));
});

it('one payment came back: the row, "Paid so far" and the network say the same, and only that person is paid again', async () => {
  const { page, wallets } = await firm('Meridian');
  const people = w.people(4);
  const unlucky = people[1]!;
  await check(page, 'January', csv(people));
  await page.sees('The list is right', '.now');
  await approve(page);
  // Refused by USDC only after the check: the one way this can happen.
  await w.chain.block(unlucky.address);
  await page.press('Approve');
  await page.sees('Came back: ', '.now');
  await page.press('Back to the desk');
  await page.sees('3 of 4 paid, 1 came back', '.all .list');
  const arrived = total(people) - parseAmount(unlucky.amount);
  await page.until('the sum of the rows', () => sums(page).soFar === arrived);
  expect(sums(page).rows).toBe(arrived);
  expect(usdc(10_000) - (await w.balance(wallets[0]!.address))).toBe(usdc(formatAmount(arrived)));
  expect(page.text('.hero')).toContain('1 came back');

  await w.finalize();
  await page.press('Pay ');
  await page.sees('instead of the one that came back', '.hero');
  const other = w.people(1)[0]!.address;
  await page.fill('.the-list .row input', other);
  await page.press('Check again');
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  expect((await w.received()).get(other)).toEqual([usdc(unlucky.amount)]);
  await page.press('Back to the desk');
  await page.until('both rows', () => sums(page).soFar === total(people));
  expect(sums(page).rows).toBe(total(people));
});

it('the list was changed while somebody read it: that page signs nothing', async () => {
  const { page, wallets } = await firm('Harbor');
  const first = w.people(2);
  await check(page, 'February', csv(first));
  await approve(page);
  const held = await open(w.server.url, { path: page.path, wallets });
  await held.sees('Do you approve this list?');
  const button = await held.until('the button', () => held.all('.now button').find((b) => b.textContent.startsWith('Approve')));
  const second = [{ ...first[0]!, amount: '999' }];
  await page.press('Back to the desk');
  const [payout] = await w.sql<{ id: string }[]>`SELECT id FROM payouts WHERE title = 'February'`;
  const key = JSON.parse(page.window.sessionStorage.getItem('payout-desk:session') ?? 'null');
  const changed = await w.ok('POST', `/v1/payouts/${payout!.id}/list`, { key, body: { version: 1, list: { lines: second } } });
  await w.ok('POST', `/v1/payouts/${payout!.id}/request`, { key, body: { version: changed.version, acceptWarnings: changed.warnings } });
  // The new list comes while the finger is on its way: what is pressed is still the button of the old one.
  await held.sees('is now 999.00 USDC');
  button.click();
  await held.sees('Nothing was signed');
  expect(held.signed).toEqual([]);
  expect(await w.balance(wallets[0]!.address)).toBe(usdc(10_000));
});

it('nobody sees another firm’s payouts, and whoever was paid sees only their own payment', async () => {
  const { page } = await firm('Northwind');
  const people = w.people(3);
  await check(page, 'March for Northwind', csv(people));
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  await page.press('Back to the desk');
  await page.sees('The network confirms', '.now');
  const desk = page.path;
  await page.until('a link', () => page.all('.l-link button')[1]).then((b) => b.click());
  await page.until('the receipt', () => page.path.startsWith('/r/'));

  const receipt = await open(w.server.url, { path: page.path });
  await receipt.sees('Paid. The money is in your wallet.');
  expect(receipt.text()).toContain(people[1]!.name);
  for (const { name, address } of [people[0]!, people[2]!]) {
    expect(receipt.text()).not.toContain(name);
    expect(receipt.window.document.body.innerHTML.toLowerCase()).not.toContain(address.toLowerCase());
  }
  expect(receipt.text()).not.toContain('Back to the desk');

  const { page: other } = await firm('Another');
  await other.press('Payouts');
  other.window.location.hash = desk.slice(desk.indexOf('#'));
  await other.press('Payouts');
  expect(other.text()).not.toContain('March for Northwind');
  await other.press('Sign out');
  await other.sees('Open or manage your desk');
  expect(other.window.sessionStorage.length).toBe(0);
});
