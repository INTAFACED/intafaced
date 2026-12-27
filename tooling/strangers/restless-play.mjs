// Somebody who trades before they sign in. Their account lives in their browser alone (the app's `live/play`), as one text: so it is checked there, to
// the last digit, and nothing about it may ever leave the page. After a sign-in their own account has to come, with nothing of the play in it.
import fs from 'node:fs';
import path from 'node:path';
import { atExchange, strayOrders, text, units, worthBy } from './restless-books.mjs';

const KEY = 'intafaced.next.here';
export const readPlay = (page) =>
  page
    .evaluate((key) => ({ address: localStorage.getItem(`${key}.own`), account: localStorage.getItem(`${key}.account`) }), KEY)
    .catch(() => ({ address: null, account: null }));

const list = (rows) => (Array.isArray(rows) ? rows : (rows?.$m ?? []).map(([, row]) => row));
const n = (v) => (v?.$n === undefined ? 0n : BigInt(v.$n));
/** The account's own records, in the form the check of the exchange's file reads. */
export function playBook(account) {
  if (!account) return null;
  const book = JSON.parse(account).books[0];
  if (!book) return null;
  const state = JSON.parse(book.state);
  return {
    booked: n(book.booked),
    entries: (book.entries.$m ?? []).map(([ref, one]) => ({ kind: String(ref).split(':')[0], ref, amount: one.amount.$n })),
    orders: list(book.orders).map((o) => ({ at: Date.parse(o.placedAt.$d), order: o.order })),
    fills: list(book.fills),
    fundings: list(book.fundings),
    arrivals: list(book.arrivals),
    withdrawals: list(book.withdrawals),
    positions: (state.positions.$m ?? []).map(([symbol, p]) => ({ symbol, size: n(p.size), cost: n(p.cost) })),
  };
}

/** `quiet`: only the records, and the person stays where they are. */
export async function checkPlay({ page, ready, rec, fault, wait, ask, sends, dir = null, quiet = false }) {
  const { address, account } = await readPlay(page);
  const book = playBook(account);
  rec.notes.play = { opened: Boolean(address), orders: book?.orders.length ?? 0, fills: book?.fills.length ?? 0 };
  if (!book) return null;
  if (dir) fs.writeFileSync(path.join(dir, 'play.json'), account);
  for (const one of strayOrders(book.orders, sends)) await fault(`${one.what} (play)`, { words: one.words, same: one.what });
  // The price doesn't matter for this sum: whatever it is, both sides count the open size with it.
  const marks = new Map(book.positions.map((p) => [p.symbol, 10n ** 18n]));
  const by = worthBy(book, marks);
  const says = book.positions.reduce((sum, p) => sum + p.size - p.cost, book.booked);
  if (by.problem) await fault('the play money does not add up', { words: by.problem, same: 'positions' });
  else if (by.total !== says)
    await fault('the play money does not add up', {
      words: `${text(says)} by the account, ${text(by.total)} by its records`,
      same: 'dollars',
    });
  else rec.notes.play.books = 'to the last digit';
  if (quiet || book.positions.some((p) => p.size !== 0n)) return account;
  // Nothing is open, so the figure on the page is what the records say, to the cent.
  await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
  let said = null;
  for (const until = Date.now() + 25_000; Date.now() < until; await wait(500)) {
    said = await ask(
      () => /Account value\s*\$\s*([\d,]+(?:\s*\.\s*\d+)?)/.exec(document.body.innerText)?.[1]?.replace(/[\s,]/g, '') ?? null,
    );
    const [a, b] = [said === null ? null : units(said), book.booked];
    if (a !== null && (a > b ? a - b : b - a) <= 10n ** 16n) {
      rec.notes.play.page = 'agrees';
      return account;
    }
  }
  const hides = await ask(() => /•{3,}/.test(document.body.innerText));
  if (!hides)
    await fault('the page and the play account differ', {
      where: '/home',
      words: `${said} on the page, ${text(book.booked)} in the account`,
      same: 'worth',
    });
  return account;
}

/** Right after the sign-in: an account of their own that is new, and the play stands where they left it. */
export async function ownComes({ page, ready, rec, fault, wait, ask, owner, before }) {
  if (!owner) return;
  const at = (where) => atExchange(ready, where, owner);
  const open = (await at('/positions')).filter((p) => units(p.size) !== 0n);
  const [orders, balances] = [await at('/open-orders'), await at('/balances')];
  const worth = balances[0]?.total ?? null;
  rec.notes.own = { trades: open.length, orders: orders.length, worth };
  if (open.length || orders.length || units(worth ?? '0') !== 10_000n * 10n ** 18n)
    await fault('play trades came along into their own account', {
      words: `${open.length} trade(s), ${orders.length} order(s), ${worth}`,
      same: 'mixed',
    });
  let said = '';
  for (const until = Date.now() + 20_000; Date.now() < until; await wait(700)) {
    said = (await ask(() => document.body.innerText.replace(/\s+/g, ' '))) ?? '';
    if (/\$\s?10,000\s?\.\s?00/.test(said) && !/Account value/.test(said)) break;
  }
  if (!/\$\s?10,000\s?\.\s?00/.test(said) && !/•{3,}/.test(said))
    await fault('after the sign-in the page does not show their own account', { words: said.slice(0, 200), same: 'own account' });
  await wait(3000);
  const { account } = await readPlay(page);
  // While they typed their address a waiting order may have filled: the orders they gave are what has to stand.
  const gave = (one) => (playBook(one)?.orders ?? []).length;
  rec.notes.own.play = before === account ? 'unchanged' : 'moved on';
  if (before && gave(account) !== gave(before))
    await fault('the play account changed after the sign-in', {
      words: `${gave(before)} order(s) before, ${gave(account)} after`,
      same: 'changed',
    });
}
