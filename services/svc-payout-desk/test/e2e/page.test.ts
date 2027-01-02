import type { Receipt } from '@intafaced/payout-desk-contract';
import { afterAll, beforeAll, expect, it as inVitest } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { throughout } from '@intafaced/feature-test-kit';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Page } from '../support/page.js';
import { finalizeGently, newWorld, startAlone } from '../support/side-by-side.js';
import { codeOf, usdc, type Person, type World } from '../support/world.js';

/**
 * The page that people see, in front of the real server with a real Postgres and a network: what it says, and what then really happens.
 *
 * Most of the time a test waits for a block or for the page to look again. So they run side by side in one world, as firms do: each has a
 * firm, wallets, people and titles of its own. The longest go first, so that the short ones fill the time beside them.
 */
let w: World;
beforeAll(async () => {
  w = await newWorld({ blockSeconds: 0.2 });
  await startAlone(w, { env: { PAYOUT_DESK_TWO_APPROVERS_FROM: '1000' } });
});
afterAll(() => w?.stop());

const wallet = () => privateKeyToAccount(generatePrivateKey());
const csv = (people: readonly Person[]): string =>
  ['name,address,reference,amount', ...people.map((p) => `${p.name},${p.address},${p.reference},${p.amount}`)].join('\n');
/** "1,330.10" as a number that can be added. */
const amountIn = (text: string): bigint => parseAmount(/([\d,]+\.\d+)/.exec(text)![1]!.replaceAll(',', ''));
const total = (people: readonly Person[]): bigint => people.reduce((sum, p) => sum + parseAmount(p.amount), 0n);

const it = inVitest.extend<{
  /** Opens a page, which is closed when the test ends. */
  open: typeof Page.open;
  /** Somebody comes with a wallet that holds money, and opens a desk. */
  firm: (name: string) => Promise<{ page: Page; wallets: ReturnType<typeof wallet>[] }>;
}>({
  // oxlint-disable-next-line no-empty-pattern -- vitest reads from this pattern what is needed
  open: async ({}, use) => {
    const pages: Page[] = [];
    await use(async (...args) => {
      const page = await Page.open(...args);
      pages.push(page);
      return page;
    });
    for (const page of pages) await page.close();
  },
  firm: async ({ open }, use) => {
    await use(async (name) => {
      const wallets = [wallet(), wallet()];
      await w.chain.mint(wallets[0]!.address, usdc(10_000));
      const page = await open(w.server.url, { wallets });
      await page.fill('.door input', name);
      await page.press('Sign in with wallet');
      await page.sees('10,000.00 USDC', '.side');
      return { page, wallets };
    });
  },
}).concurrent;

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

it('a list with mistakes, put right on the page, approved by two, paid to the last digit and proven', async ({ firm }) => {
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
  await page.press('Take my second practice wallet and go on');
  await page.press('Open the approval page');
  await page.sees('Do you approve this list?');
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

it('one payment came back: the row, "Paid so far" and the network say the same, and only that person is paid again', async ({ firm }) => {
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

  await finalizeGently(w);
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

it('the same people for the next month: new references by themselves, every link at once, and another tab in between', async ({
  firm,
  open,
}) => {
  const { page, wallets } = await firm('Monthly');
  const people = w.people(3);
  await check(page, 'December 2098', csv(people));
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  await page.press('Back to the desk');
  await page.sees('The network confirms', '.now');
  await page.press('Copy all 3 links');
  const lines = (await page.until('the links', () => page.copied)).split('\n');
  expect(lines).toHaveLength(3);
  for (const [i, line] of lines.entries())
    expect(await w.ok<Receipt>('GET', `/v1/receipts/${codeOf(line)}`)).toMatchObject({ name: people[i]!.name, amount: people[i]!.amount });

  await finalizeGently(w);
  // A draft of another tab for the same month pays nobody and takes no month away.
  const key = JSON.parse(page.window.sessionStorage.getItem('payout-desk:session') ?? 'null');
  const body = { title: 'January 2099', list: { lines: people.map(({ address, amount }) => ({ address, amount })) } };
  await w.ok('POST', '/v1/payouts', { key, idempotencyKey: 'a-draft', body });
  await page.sees('January 2099', '.all');
  await page.press('Pay these people again');
  const list: string = await page.until('the list', () => page.all('textarea')[0]?.value);
  expect(page.all('[aria-label=Title]')[0].value).toBe('January 2099');
  for (const p of people) {
    const a = p.address.toLowerCase();
    expect(list).toContain(`"January 2099, ${a.slice(0, 8)}…${a.slice(-6)}",${p.amount}`);
    expect(list).not.toContain(p.reference);
  }
  // Meanwhile another tab makes a list of its own, and so the one that was next here is taken. This one goes on by itself.
  const tab = await open(w.server.url, { wallets });
  await tab.press('Sign in with wallet');
  await check(tab, 'From the other tab', csv(w.people(1)));
  await page.press('Check the list');
  await page.sees('Paid before', '.now');
  expect(await w.sql`SELECT 1 FROM payouts WHERE title IN ('From the other tab', 'January 2099')`).toHaveLength(3);
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount), usdc(p.amount)]);
});

it('a paid list pasted again: who was paid what and when, and only a step of its own pays them once more', async ({ firm }) => {
  const { page, wallets } = await firm('Orchard');
  const people = w.people(3);
  const list = ['name,address,amount', ...people.map((p) => `${p.name},${p.address},${p.amount}`)].join('\n');
  await check(page, 'April', list);
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  await page.press('Back to the desk');
  await page.sees('The network confirms', '.now');

  await check(page, 'Pasted again', list);
  await page.sees('Paid before', '.now');
  for (const p of people) expect(page.text('.now .got')).toMatch(new RegExp(`${p.name}${p.amount}paid \\d+ \\w+, \\d\\d:\\d\\d, April`));
  // There is nothing to tick in passing, and the button by itself asks for nothing.
  expect(page.all('.now input[type=checkbox]')).toEqual([]);
  await page.press('Ask for approval');
  await page.sees('Say first what the new payment is for', '.now');
  await page.fill('.now .again input', 'April');
  await page.press('Ask for approval');
  await page.sees('"April" was already for "April". Nobody is paid twice for the same thing', '.now .err');
  expect(await w.sql`SELECT 1 FROM payouts WHERE title = 'Pasted again' AND state = 'draft'`).toHaveLength(1);

  await page.fill('.now .again input', 'May');
  await approve(page);
  expect(page.text('.now')).toContain('pays them again for May');
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount), usdc(p.amount)]);
  expect(await w.balance(wallets[0]!.address)).toBe(usdc(10_000) - 2n * usdc(formatAmount(total(people))));
});

it('the same title with every amount a cent higher: what each got is said, and one changed amount doesn’t pass by itself', async ({
  firm,
}) => {
  const { page } = await firm('Cents');
  const people = w.people(3);
  await check(page, 'July 2098', csv(people));
  await approve(page);
  await page.press('Approve');
  await page.sees(/^Paid/, '.now');
  await page.press('Back to the desk');
  await page.sees('The network confirms', '.now');

  const more = people.map((p) => ({
    ...p,
    reference: `${p.reference}-b`,
    amount: formatAmount(parseAmount(p.amount) + parseAmount('0.01')),
  }));
  await check(page, 'July 2098', csv([...more, { ...more[0]!, reference: 'second-line', amount: '1' }]));
  await page.sees('Paid before', '.now');
  await page.sees('3 of 3', '.now');
  await page.sees('All of them are in an earlier payout already', '.now');
  for (const p of people) {
    expect(page.text('.now .got')).toMatch(new RegExp(`${p.name}${p.amount}paid \\d+ \\w+, \\d\\d:\\d\\d, July 2098`));
    expect(page.text('.the-list')).toContain(`"July 2098" (${p.name}, ${p.amount} USDC, paid)`);
  }
  page.all('.now input[type=checkbox]')[0].click();
  await page.press('Ask for approval');
  await page.sees('Say first what the new payment is for', '.now .err');

  // Under another title it is a payment like any other. What they got stands beside the line and asks for nothing.
  const stranger = w.people(1);
  await check(page, 'Taxi', csv([{ ...people[0]!, reference: 'taxi', amount: '3' }, ...stranger]));
  await page.sees('The list is right', '.now');
  expect(page.text('.the-list')).toContain(`got ${people[0]!.amount} today, July 2098`);
  expect(page.all('.the-list .lately')).toHaveLength(1);
  await page.press('Ask for approval');
  await page.sees('Asked. Whoever has to approve can do it now.', '.toast');
  await page.press('Open the approval page');
  // Whoever approves reads it before the button, and nothing stands over the question.
  await page.sees('Do you approve this list?');
  expect(page.all('.toast')).toEqual([]);
  const now = page.text('.now');
  const said = `${people[0]!.name} got ${people[0]!.amount} USDC today already, in July 2098.`;
  expect(now).toContain(said);
  expect(now.indexOf(said)).toBeLessThan(now.indexOf('Approve 4'));
  expect(page.text('.the-list')).toContain(`got ${people[0]!.amount} today, July 2098`);
});

// Catches: the list of all payouts said "1 to fix" and no amount when only the second person was missing, also for a draft that isn't open.
it('a draft put right: its row follows at once, and goes on doing so when another payout is open', async ({ firm, open }) => {
  const { page, wallets } = await firm('Follows');
  const people = w.people(3).map((p) => ({ ...p, amount: '400' }));
  const row = (title: string): string =>
    page
      .all('.all .list button')
      .find((b) => b.textContent.includes(title))
      ?.textContent.replaceAll(/\s+/g, ' ') ?? '';
  await check(page, 'Follow me', csv(people.map((p, i) => ({ ...p, address: i === 1 ? ('0x12' as const) : p.address }))));
  await page.sees('To fix first', '.now');
  // The address, and from 1,000 on a second person.
  expect(row('Follow me')).toContain('Draft, 2 to fix–');
  await page.fill('.the-list .row input', people[1]!.address);
  await page.press('Check again');
  await page.sees('It takes a second person', '.now');
  expect(row('Follow me')).toContain('Draft1,200.00');

  await check(page, 'Still wrong', csv(w.people(2).map((p, i) => ({ ...p, address: i ? p.address : ('0x12' as const) }))));
  await page.sees('To fix first', '.now');
  expect(row('Follow me')).toContain('Draft1,200.00');
  expect(row('Still wrong')).toContain('Draft, 1 to fix–');

  // A browser that never had that draft open says the same.
  const anew = await open(w.server.url, { wallets });
  await anew.press('Sign in with wallet');
  await anew.sees('Still wrong', '.hero');
  expect(anew.text('.all .list')).toContain('Follow meDraft1,200.00');
});

// Catches: one person with two lines was counted as two people, and as two who were never paid before.
it('one person twice in a list is one person with two payments, before and after it is paid', async ({ firm }) => {
  const { page } = await firm('Twice Listed');
  const people = w.people(3);
  await check(page, 'Two for one', csv([...people, { ...people[0]!, reference: 'the-second-line', amount: '7' }]));
  await page.sees('Two for one', '.all');
  expect(page.text('.hero .read')).toContain('to 3 people in 4 payments');
  expect(page.text('.hero .side-fig')).toContain('Never paid before3');
  expect(page.text('.all .list')).toContain('4 payments');
  expect(page.text()).not.toContain('4 people');
  if (page.all('.now input[type=checkbox]').length) page.all('.now input[type=checkbox]')[0].click();
  await approve(page);
  expect(page.text('.hero .read')).toContain('to 3 people in 4 payments');
  // USDC refuses an address and so both of its payments.
  await w.chain.block(people[0]!.address);
  await page.press('Approve');
  await page.sees('Came back: ', '.now');
  expect(page.text()).toMatch(/to 2 people/);
  await page.press('Back to the desk');
  await page.sees('The network confirms: 2 people got the amount in this list, and USDC refused the other one.', '.now');
  expect(page.text('.hero .read')).toContain('to 2 of 3 people, in one transaction');
  expect(page.text('.hero .read')).toContain('2 payments came back');
  expect(page.text('.now').split(people[0]!.name)).toHaveLength(2);
});

// Catches: at 400 lines a fault, a changed line or somebody who wasn't paid stands hundreds of rows below what people see, and the sum is gone
// because of one line.
it('400 people: the faults on top with the sum beside them, what changed on top for the second person, and a file with who got what', async ({
  firm,
  open,
}) => {
  const { page, wallets } = await firm('Four Hundred');
  const people = w.people(400).map((p) => ({ ...p, amount: '12.5' }));
  const rows = people.map((p) => [p.name, p.address as string, p.reference, p.amount]);
  rows[250]![3] = '1,234.56';
  rows[300]![3] = '1.234,56';
  rows[349]![1] = '0x12';
  rows[399]![3] = '';
  const lines = ['name;address;reference;amount', ...rows.map((r) => r.join(';'))];
  lines.splice(121, 0, '');
  await check(page, 'Everybody', lines.join('\r\n'));
  await page.sees('To fix first', '.now');
  const rowsNow = page.all('.the-list .row').map((r) => Number(r.dataset.line));
  expect(rowsNow.slice(0, 5)).toEqual([253, 303, 352, 402, 2]);
  // 397 times 12.50 can be read, and the page says what is missing in it.
  expect(amountIn(page.text('.hero .fig'))).toBe(parseAmount('4962.5'));
  expect(page.text('.hero .read')).toContain('No total yet: 3 amounts');
  // With both signs in it an amount has one meaning only, and that is one press away.
  for (const line of [253, 303])
    page
      .all(`.the-list .row[data-line="${line}"] .why button`)
      .find((b) => b.textContent === '1234.56')
      .click();
  await page.fill('[aria-label="address, line 352"]', people[349]!.address);
  await page.fill('[aria-label="amount, line 402"]', '7.25');
  const all = parseAmount('12.5') * 397n + parseAmount('1234.56') * 2n + parseAmount('7.25');
  expect(amountIn(page.text('.recheck .then'))).toBe(all);
  await page.press('Check again');
  await page.sees('It takes a second person', '.now');
  expect(amountIn(page.text('.hero .fig'))).toBe(all);
  await page.press('Take my second practice wallet and go on');
  await page.press('Open the approval page');
  await page.press('as the firm’s owner');
  await page.sees('1 of 2', '.now');

  // The second person has looked at it. Then one amount far down in it is another one.
  const second = await open(w.server.url, { path: page.path, wallets });
  await second.sees('Do you approve this list?');
  const key = JSON.parse(page.window.sessionStorage.getItem('payout-desk:session') ?? 'null');
  const [payout] = await w.sql<{ id: string }[]>`SELECT id FROM payouts WHERE title = 'Everybody'`;
  const now = people.map(({ name, address, reference }, i) => ({ name, address, reference, amount: i === 380 ? '13' : '12.5' }));
  const changed = await w.ok('POST', `/v1/payouts/${payout!.id}/list`, { key, body: { version: 2, list: { lines: now } } });
  await w.ok('POST', `/v1/payouts/${payout!.id}/request`, { key, body: { version: changed.version, acceptWarnings: changed.warnings } });
  await second.sees('The firm has changed this list since you opened it');
  expect(second.all('.the-list .row')[0].textContent).toContain('Person 251');
  expect(second.signed).toEqual([]);
  await second.press('I have looked at the new list');
  await second.press('as the firm’s owner');
  await second.sees('1 of 2', '.now');
  const unlucky = people[200]!;
  await w.chain.block(unlucky.address);
  await second.press('as the second approver');
  await second.sees('Came back: ', '.now');

  const received = await w.received();
  for (const l of now) expect(received.get(l.address), l.name).toEqual(l.address === unlucky.address ? undefined : [usdc(l.amount)]);
  await page.press('Back to the desk');
  await page.sees('399 of 400 paid, 1 came back', '.now');
  expect(page.all('.the-list .row')[0].textContent).toContain(unlucky.name);
  const file = await (
    await fetch(`${w.server.url}/v1/payouts/${payout!.id}/statement.csv`, { headers: { authorization: `Bearer ${key}` } })
  ).text();
  const got = file
    .trim()
    .split('\r\n')
    .slice(1)
    .map((r) => r.split(','));
  expect(got).toHaveLength(400);
  expect(got.filter((r) => r[6] !== 'paid').map((r) => [r[1], r[5]])).toEqual([[unlucky.name, '0']]);
});

it('a list that costs more than the wallet holds says so before anybody is asked', async ({ firm }) => {
  const { page } = await firm('Short');
  await check(page, 'Too much', csv(w.people(2).map((p) => ({ ...p, amount: '6000' }))));
  await page.sees('The wallet holds 10,000.00 USDC. 2,000.00 USDC are missing', '.now');
});

it('something new in the list since it was opened: the answer stays to be read, and a withdrawn payout goes on', async ({ firm }) => {
  const { page } = await firm('Two Tabs');
  const people = w.people(2);
  await check(page, 'Hats', csv(people));
  await page.sees('The list is right', '.now');
  // Another tab asks for approval of a payout with the same people. This list was right when it was opened.
  const key = JSON.parse(page.window.sessionStorage.getItem('payout-desk:session') ?? 'null');
  const lines = people.map(({ name, address }) => ({ name, address, amount: '5' }));
  const other = await w.ok('POST', '/v1/payouts', {
    key,
    idempotencyKey: 'other-tab',
    body: { title: 'Shoes', list: { lines } },
  });
  await w.ok('POST', `/v1/payouts/${other.id}/request`, { key, body: { version: 1, acceptWarnings: 0 } });
  await page.press('Ask for approval');
  await page.sees('something has changed since you opened this list', '.now .err');
  await page.sees('This address is also in "Shoes"', '.now');
  // Something else happens at the desk, and the room is drawn again with it.
  await w.ok('POST', '/v1/payouts', { key, idempotencyKey: 'third', body: { title: 'Scarves', list: { lines } } });
  await page.sees('Scarves', '.all');
  expect(page.text('.now .err')).toContain('something has changed since you opened this list');
  expect(await w.sql`SELECT 1 FROM payouts WHERE title = 'Hats' AND state = 'draft'`).toHaveLength(1);

  await w.ok('POST', `/v1/payouts/${other.id}/withdraw`, { key });
  page.window.location.hash = `#/${other.id}`;
  await page.press('Take it up again');
  await page.sees('The list is right', '.now');
  expect(await w.sql`SELECT 1 FROM payouts WHERE title = 'Shoes' AND state = 'draft' AND version = 2`).toHaveLength(1);
});

it('amounts with a comma from a spreadsheet: one press reads all of them, with the total said before it', async ({ firm }) => {
  const { page } = await firm('Komma');
  const written = ['1.250,75', '1.000', '0,000001'];
  const people = w.people(3).map((p, i) => `${p.name};${p.address};${written[i]}`);
  await check(page, 'June', ['Nama;Alamat;Jumlah (USDC)', ...people].join('\n'));
  await page.sees('2,250.750001 USDC in all', '.now .commas');
  expect(page.text('.hero')).toContain('No total yet');
  await page.press('Read all 3 like this: 1.250,75 is 1,250.75');
  await page.sees('It takes a second person', '.now');
  expect(amountIn(page.text('.hero .fig'))).toBe(parseAmount('2250.750001'));
  const [read] = await w.sql<{ amounts: string[] }[]>`
    SELECT array_agg(trim_scale(l.amount)::text ORDER BY l.idx) AS amounts FROM payout_lines l
    JOIN payouts p ON p.id = l.payout_id AND p.version = l.version WHERE p.title = 'June'`;
  expect(read!.amounts).toEqual(['1250.75', '1000', '0.000001']);
});

it('whoever has a desk in this browser is welcomed back by its name after the browser was closed', async ({ firm, open }) => {
  const { page, wallets } = await firm('Quiet Works');
  const later = await open(w.server.url, { wallets, sameBrowserAs: page });
  await later.sees('Quiet Works', '.door');
  expect(later.all('.door input')).toEqual([]);
  await later.press('Sign in to Quiet Works');
  await later.sees('10,000.00 USDC', '.side');
  // Whoever signs out leaves nothing of the firm behind for the next person.
  await later.press('Sign out');
  await later.sees('Open or manage your desk', '.door');
  expect(JSON.stringify(Object.entries(later.window.localStorage))).not.toContain('Quiet Works');

  // Another browser with the same wallet knows nothing of it. A new name typed there is not dropped without a word.
  const elsewhere = await open(w.server.url, { wallets });
  await elsewhere.fill('.door input', 'Another name');
  await elsewhere.press('Sign in with wallet');
  await elsewhere.sees('This wallet has a desk already: Quiet Works.', '.toast');
  // It stays long enough to be read.
  const stood = await throughout(500, () => elsewhere.text('.toast').includes('This wallet has a desk already: Quiet Works.'));
  expect(stood).not.toContain(false);
});

// Catches: a button that says it ended a key or a webhook and didn't, or that ended another one than the one in its row.
it('a key that is shut opens nothing from then on, the other one goes on, and a webhook that is removed is gone', async ({ firm }) => {
  const { page } = await firm('Keyring');
  await page.press('Settings');
  const made = async (words: string): Promise<string> => {
    const before = page.text('.once code');
    await page.press(words);
    return page.until('the key', () => page.text('.once code') !== before && page.text('.once code'));
  };
  const keys = [await made('New key'), await made('New key that may only add lists')];
  const rowOf = (words: string) => page.all('.mine .kv').find((row) => row.textContent.includes(words));
  const endingOf = (key: string) => `…${key.slice(-4)}`;
  const answers = async () => Promise.all(keys.map(async (key) => (await w.call('GET', '/v1/payouts', { key })).status));
  expect(await answers()).toEqual([200, 200]);
  const button = (words: string, which: string) => page.until(`"${which}" at ${words}`, () => rowOf(words)?.querySelector('button'));
  (await button(endingOf(keys[0]!), 'Shut')).click();
  await page.until('its row to go', () => !rowOf(endingOf(keys[0]!)));
  expect(await answers()).toEqual([401, 200]);
  expect(rowOf(endingOf(keys[1]!))).toBeTruthy();

  const url = `http://${w.firmServer.host}/keyring`;
  await page.fill('[aria-label="Address of your server"]', url);
  await page.press('Send messages to my server');
  const session = JSON.parse(page.window.sessionStorage.getItem('payout-desk:session') ?? 'null');
  const hooks = async () =>
    (await w.ok<{ webhooks: { url: string }[] }>('GET', '/v1/webhooks', { key: session })).webhooks.map((x) => x.url);
  const remove = await button(url, 'Remove');
  expect(await hooks()).toEqual([url]);
  remove.click();
  await page.until('its row to go', () => !rowOf(url));
  expect(await hooks()).toEqual([]);
});

it('the list was changed while somebody read it: that page signs nothing', async ({ firm, open }) => {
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
  // Beside the question, where it stays: words that pass are gone before somebody, or a busy machine, has read them.
  await held.sees('Nothing was signed', '.now');
  expect(held.signed).toEqual([]);
  expect(await w.balance(wallets[0]!.address)).toBe(usdc(10_000));
});

it('nobody sees another firm’s payouts, and whoever was paid sees only their own payment', async ({ firm, open }) => {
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
  // What the server gives this page, to the last field, and where the page leads: this payment, and no way to the others.
  const raw = await w.ok<Receipt>('GET', `/v1/receipts/${codeOf(page.path)}`);
  const [tx] = await w.sql<
    { tx_hash: string }[]
  >`SELECT l.tx_hash FROM landings l JOIN payouts p ON p.id = l.payout_id WHERE p.title = 'March for Northwind'`;
  for (const said of [JSON.stringify(raw), receipt.window.document.body.innerHTML].map((t) => t.toLowerCase())) {
    expect(said).not.toContain(tx!.tx_hash.toLowerCase());
    for (const { name, address, amount } of [people[0]!, people[2]!])
      for (const secret of [name, address, amount]) expect(said).not.toContain(secret.toLowerCase());
    expect(said).not.toContain(formatAmount(total(people)));
  }
  expect(raw.proofUrl).toMatch(new RegExp(`/token/0x[0-9a-f]{40}\\?a=${people[1]!.address}$`, 'i'));

  const { page: other } = await firm('Another');
  await other.press('Payouts');
  other.window.location.hash = desk.slice(desk.indexOf('#'));
  await other.press('Payouts');
  expect(other.text()).not.toContain('March for Northwind');
  await other.press('Sign out');
  await other.sees('Open or manage your desk');
  expect(other.window.sessionStorage.length).toBe(0);
});
