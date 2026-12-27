// What a restless session leaves behind, checked against the practice exchange: the page says what the exchange holds, the money adds up
// from the records alone, and there is no order that nobody confirmed. Amounts are whole numbers of 1e-18, as the exchange keeps them.
import fs from 'node:fs';
import path from 'node:path';

const ONE = 10n ** 18n;
export const units = (text) => {
  const [, sign, whole, part = ''] = /^([-−]?)(\d+)(?:\.(\d+))?$/.exec(String(text).replace(/[,$\s]/g, '')) ?? [];
  if (whole === undefined) return null;
  const v = BigInt(whole) * ONE + BigInt(part.padEnd(18, '0').slice(0, 18) || '0');
  return sign ? -v : v;
};
export const text = (v) => {
  const a = v < 0n ? -v : v;
  const part = String(a % ONE)
    .padStart(18, '0')
    .replace(/0+$/, '');
  return `${v < 0n ? '-' : ''}${a / ONE}${part ? `.${part}` : ''}`;
};

/** For `ask`: the sum that stands behind these words on the page, "hidden" while its owner hides it, or null. */
export const total = (words) => [
  (name) => {
    const said = document.body.innerText;
    if (/\$?•{3,}/.test(said)) return 'hidden';
    // Until somebody has traded, Home calls the same sum "Your money", and of an account that began as a copy "Value of your copy".
    const names = name === 'Everything you have' ? [name, 'Value of your copy', 'Your money'] : [name];
    const from = Math.max(
      -1,
      ...names
        .filter((one) => said.includes(one))
        .slice(0, 1)
        .map((one) => said.indexOf(one)),
    );
    const found = from < 0 ? null : /\$[\d,]+(?:\s*\.\s*\d+)?/.exec(said.slice(from, from + 120));
    return found ? found[0].replace(/[\s$]/g, '') : null;
  },
  words,
];

export async function atExchange(ready, where, owner, more = {}) {
  const res = await fetch(`${ready.venueUrl}${where}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: { venueId: 'intafaced-practice', owner, subAccount: null }, ...more }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`the exchange answered ${res.status} to ${where}`);
  return (await res.json()).value;
}

/** The exchange keeps its file to itself, so a copy is read. A copy taken in the middle of a write doesn't open: then once more. */
export async function records(state, out, seed, owner) {
  const { DatabaseSync } = await import('node:sqlite');
  const from = path.join(state, 'practice-accounts.sqlite');
  const to = path.join(out, `books-${seed}.sqlite`);
  for (let i = 0; ; i++) {
    let db = null;
    try {
      for (const end of ['-shm', '-wal', '']) fs.rmSync(to + end, { force: true });
      fs.copyFileSync(from, to);
      if (fs.existsSync(`${from}-wal`)) fs.copyFileSync(`${from}-wal`, `${to}-wal`);
      db = new DatabaseSync(to);
      const no = db.prepare('SELECT no FROM accounts WHERE lower(owner) = ?').get(owner.toLowerCase())?.no;
      if (no === undefined) return null;
      const all = (sql) => db.prepare(sql).all(no);
      return {
        version: db.prepare('SELECT version FROM accounts WHERE no = ?').get(no).version,
        copied: all('SELECT account FROM copies WHERE account = ?').length > 0,
        entries: all('SELECT kind, amount FROM entries WHERE account = ?'),
        orders: all('SELECT placed_at AS at, body FROM orders WHERE account = ? ORDER BY seq').map((r) => ({
          at: Number(r.at),
          ...JSON.parse(r.body),
        })),
        fills: all('SELECT body FROM fills WHERE account = ?').map((r) => JSON.parse(r.body)),
        fundings: all('SELECT body FROM fundings WHERE account = ?').map((r) => JSON.parse(r.body)),
        arrivals: all('SELECT body FROM arrivals WHERE account = ?').map((r) => JSON.parse(r.body)),
        withdrawals: all('SELECT body FROM withdrawals WHERE account = ?').map((r) => JSON.parse(r.body)),
      };
    } catch (e) {
      if (i === 5) throw e;
      await new Promise((go) => setTimeout(go, 400));
    } finally {
      try {
        db?.close();
      } catch {}
      for (const end of ['-shm', '-wal', '']) fs.rmSync(to + end, { force: true });
    }
  }
}

const n = (v) => (v === null || v === undefined ? 0n : BigInt(v.$n));

/** What the account is worth by its records alone: the sum packages/venue-practice/src/adds-up.property.test.ts makes. */
export function worthBy(r, marks) {
  let total = 0n;
  const open = new Map();
  for (const fill of r.fills) {
    const worth = (n(fill.price) * n(fill.amount)) / ONE;
    if (fill.symbol.endsWith('-USDC')) total += fill.side === 'buy' ? -worth : worth - n(fill.venueFee) - n(fill.builderFee);
    else {
      const by = fill.side === 'buy' ? n(fill.amount) : -n(fill.amount);
      open.set(fill.symbol, (open.get(fill.symbol) ?? 0n) + by);
      total -= (by * n(fill.price)) / ONE + n(fill.venueFee) + n(fill.builderFee);
    }
  }
  for (const [symbol, size] of open) {
    if (size === 0n) continue;
    if (!marks.has(symbol)) return { problem: `${text(size)} ${symbol} open by the records, nothing at the exchange` };
    total += (size * marks.get(symbol)) / ONE;
  }
  for (const a of r.arrivals) total += n(a.amount);
  for (const w of r.withdrawals) if (w.status !== 'failed') total -= n(w.amount);
  for (const f of r.fundings) total += n(f.amount);
  for (const e of r.entries) if (['start', 'covered', 'forfeit'].includes(e.kind)) total += BigInt(e.amount);
  return { total };
}

/** Every order that opens something needs a press that sent it, and one press never sends the same order twice. */
export function strayOrders(orders, sends) {
  const found = [];
  const seen = new Map();
  for (const { at, order } of orders) {
    if (order.trigger || order.reduceOnly) continue;
    const said = `${order.side} ${text(n(order.amount))} ${order.symbol}`;
    const press = sends.filter((s) => s.at <= at + 1500 && at - s.at < 60_000).at(-1);
    if (!press) {
      found.push({ what: 'an order nobody confirmed', words: said });
      continue;
    }
    const key = `${press.at}|${said}|${text(n(order.price))}`;
    if (seen.has(key)) found.push({ what: 'one press sent the same order twice', words: `${said} after "${press.name}"` });
    seen.set(key, true);
  }
  return found;
}

export async function accountOf({ page, ready, state, out, owner, fault, wait, ask, sends, rec, phone, look, ctx, secondWindow }) {
  const at = (where) => atExchange(ready, where, owner);
  // The money, from the records alone.
  let book = null;
  for (let i = 0; i < 6; i++) {
    const [positions, balances] = [await at('/positions'), await at('/balances')];
    book = await records(state, out, rec.seed, owner);
    const again = await at('/balances');
    if (!book || balances[0]?.total !== again[0]?.total) {
      await wait(700);
      continue;
    }
    rec.notes.orders = book.orders.length;
    rec.notes.fills = book.fills.length;
    rec.notes.copied = book.copied;
    // What came along in a copy was placed before they were here.
    const own = book.orders.filter((o) => !book.copied || o.at > Date.now() - 30 * 60_000);
    for (const one of strayOrders(own, sends)) await fault(one.what, { words: one.words, same: one.what });
    if (book.copied) break;
    const marks = new Map(positions.map((p) => [p.symbol, units(p.markPrice)]));
    const by = worthBy(book, marks);
    const says = positions.reduce((sum, p) => sum + units(p.unrealisedPnl), units(balances[0].total));
    if (by.problem) await fault('the money does not add up', { words: by.problem, same: 'positions' });
    else if (by.total !== says)
      await fault('the money does not add up', {
        words: `${text(says)} at the exchange, ${text(by.total)} by the records`,
        same: 'dollars',
      });
    else rec.notes.books = 'to the last digit';
    break;
  }
  // Whoever signed out sees no money of theirs, and that is right.
  if (rec.steps.some((x) => /^sign out/i.test(x.name ?? ''))) {
    await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    await wait(4000);
    if (await ask(() => [...document.querySelectorAll('header button, header a')].some((x) => /^sign in$/i.test(x.innerText.trim())))) {
      rec.notes.signedOut = true;
      return;
    }
  }
  // The page, against the exchange. Prices move, so both are read until they agree.
  const shown = async (room, read, truth, what) => {
    rec.notes.doing = `${what} on ${room}`;
    await page.goto(`${ready.customerUrl}${room}`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    let off = '';
    for (const until = Date.now() + 30_000; Date.now() < until; await wait(500)) {
      const [here, there] = await Promise.all([ask(...[read].flat()), truth()]);
      off = there(here ?? null);
      if (!off) break;
    }
    if (off) await fault('the page and the exchange differ', { where: room, words: off, same: what });
    else rec.notes[`agrees on ${room}`] = true;
    await look();
  };
  const equity = async () => {
    const s = await at('/account-summary');
    return (here) => {
      if (here === 'hidden') return ''; // they hid their amounts
      if (here === 'no box') return ''; // the desk stands as one big chart, which names no worth
      if (here === null) return 'the page names no worth';
      const [a, b] = [units(here), units(s.equity)];
      // What is written on a page is rounded to the cent.
      return a !== null && (a > b ? a - b : b - a) <= ONE / 100n ? '' : `${here} on the page, ${s.equity} at the exchange`;
    };
  };
  // One total for the same person, whichever room says it. Money that went out to their own wallet is counted there too, so only an account
  // whose money never left is compared.
  const stayed =
    book && !book.withdrawals.length && !book.entries.some((e) => ['withdrawal', 'returned', 'deposit', 'coin'].includes(e.kind));
  // What a second window does has to stand in the first one too, without a reload.
  const openNow = (await at('/positions')).filter((p) => units(p.size) !== 0n);
  if (secondWindow && !phone && stayed && openNow.length) {
    await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    const other = await ctx.newPage();
    try {
      await other.goto(`${ready.customerUrl}/trade/futures`, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      sends.push({ at: Date.now(), name: 'Close all in the second window', review: '' });
      await other.getByRole('button', { name: 'Close all', exact: true }).click({ timeout: 15_000 });
      await other.getByRole('button', { name: /^Confirm/ }).click({ timeout: 15_000 });
      for (let i = 0; i < 40 && (await at('/positions')).some((p) => units(p.size) !== 0n); i++) await wait(500);
      if ((await at('/positions')).some((p) => units(p.size) !== 0n))
        await fault('Close all left something open', { words: 'after 20 seconds', same: 'close all' });
      else {
        let off = '';
        for (const until = Date.now() + 30_000; Date.now() < until; await wait(500)) {
          off =
            (await equity())((await ask(...total('Everything you have'))) ?? null) ||
            ((await ask(() => /Open trades/.test(document.body.innerText))) ? 'the first window still lists open trades' : '');
          if (!off) break;
        }
        if (off) await fault('the first window did not hear of the second', { words: off, same: 'second window', where: '/home' });
        else rec.notes.secondWindow = 'heard';
      }
    } catch (e) {
      rec.notes.secondWindow = String(e.message).split('\n')[0].slice(0, 160);
    } finally {
      await other.close().catch(() => {});
    }
  }
  if (stayed) await shown('/home', total('Everything you have'), equity, 'worth on Home');
  if (stayed && !phone) await shown('/money', total('All your money'), equity, 'worth on Money');
  // Coins of their own and money in their wallet count too, and the exchange's worth has neither. There the rooms have to agree with each other.
  const coins = book?.entries.some((e) => e.kind === 'coin');
  if (book && !stayed) {
    let home = null;
    let since = Date.now();
    const settles = async () => (here) => {
      if (here === null) return 'the page names no worth';
      if (here !== home) since = Date.now();
      home = here;
      return Date.now() - since > 4000 ? '' : `${here}, still changing`;
    };
    await shown('/home', total('Everything you have'), settles, 'worth on Home');
    const asHome = async () => (here) => {
      if (here === 'hidden' || home === 'hidden') return '';
      const [a, b] = [units(here ?? ''), units(home ?? '')];
      return a !== null && b !== null && (a > b ? a - b : b - a) <= ONE / 50n ? '' : `${here} on Money, ${home} on Home`;
    };
    if (!phone) await shown('/money', total('All your money'), asHome, 'Home and Money');
  }
  if (!phone && (await ask(() => !document.documentElement.hasAttribute('data-phone')))) {
    await shown(
      '/trade/futures',
      () => {
        const box = document.querySelector('section.wallet');
        if (box && /•{3,}/.test(box.textContent)) return 'hidden';
        if (box) return box.querySelector('strong data[value]')?.value ?? null;
        // In half a window the account and the order lie behind their own buttons.
        return document.querySelector('.orderForm') || (innerWidth < 1180 && document.querySelector('canvas')) ? 'no box' : null;
      },
      coins ? async () => (here) => (here === null ? 'the page names no worth' : '') : equity,
      'worth on the desk',
    );
    const rows = async () => {
      const open = (await at('/positions'))
        .filter((p) => units(p.size) !== 0n)
        .map((p) => p.symbol)
        .sort();
      return (here) =>
        here === -1 || here === open.length ? '' : `${here} position(s) on the desk, ${open.length} at the exchange (${open.join(', ')})`;
    };
    await shown(
      '/trade/futures',
      () => {
        const tab = [...document.querySelectorAll('button, [role="tab"]')]
          .map((b) => /^Positions\s*(\d*)$/.exec(b.textContent.trim()))
          .find(Boolean);
        return tab ? Number(tab[1] || 0) : -1;
      },
      rows,
      'positions on the desk',
    );
  }
  // A stop outlives its position only by a mistake.
  const [positions, waiting] = [await at('/positions'), await at('/open-orders')];
  for (const o of waiting)
    if (o.trigger && o.reduceOnly && !o.waitsForEntry && !positions.some((p) => p.symbol === o.symbol && units(p.size) !== 0n))
      await fault('a stop without its position', { words: `${o.side} ${o.remaining} ${o.symbol}`, same: 'stop' });
}
