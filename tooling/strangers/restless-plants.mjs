// Mistakes put in on purpose, one at a time, to see that a restless session finds them. They live in the browser of the session, or in the
// exchange of this throwaway stack (windows-practice-stack.mjs asks for them with RESTLESS_PLANT). Never in the app.
const script = (fn, given) => async (ctx) => void (await ctx.addInitScript(fn, given));

/** An account that anybody can borrow, invented here. `waits`: orders that wait in it, beside its three open trades. */
export const lend = (waits) => async () => {
  const { AddressReader } = await import('../../packages/address-reader/dist/index.js');
  const { parseAmount: a, mul } = await import('../../packages/ledger-client/dist/money.js');
  const PUBLIC = `0x${'c0'.repeat(20)}`;
  const [zero, now] = [a('0'), { BTC: '60000', ETH: '3000', SOL: '150' }];
  const open = [
    ['BTC', '0.2', '58000', 1n],
    ['ETH', '3', '2900', 1n],
    ['SOL', '-40', '155', -1n],
  ].map(([coin, size, from]) => {
    const held = a(size.replace('-', ''));
    const [value, cost] = [mul(held, a(now[coin])), mul(held, a(from))];
    const short = size.startsWith('-');
    const profit = short ? cost - value : value - cost;
    return { coin, size: a(size), value: short ? -value : value, profit, margin: zero, isolated: false, leverage: 5 };
  });
  const stop = (id, coin, side, size, trigger, price) => ({
    id,
    coin,
    side,
    kind: 'stop',
    limit: false,
    price: a(price),
    trigger: a(trigger),
    size: a(size),
    wholePosition: false,
    closesOnly: true,
    placedAtMs: Date.now() - 86_400_000,
    behind: null,
  });
  const account = () => ({
    money: 'together',
    lists: [{ list: '', token: 0, worth: zero, positions: open }],
    coins: [{ token: 0, name: 'USDC', total: a('20000') + open.reduce((sum, p) => sum + p.profit, zero) }],
    orders: waits
      ? waits.map((o) => ({
          ...stop(o.id, o.coin, o.side, o.size, o.trigger ?? o.price, o.price),
          ...(o.trigger ? {} : { kind: 'limit', limit: true, trigger: null, closesOnly: false }),
        }))
      : [stop('1', 'BTC', 'sell', '0.2', '52000', '46800'), stop('2', 'ETH', 'sell', '3', '2500', '2250')],
    sliced: [],
    leverage: new Map(),
    atMs: Date.now(),
    steady: true,
  });
  Object.assign(AddressReader.prototype, {
    coins: async () => ({ prices: new Map([[0, a('1')]]), pairs: new Map(), named: new Map([['USDC', 0]]) }),
    traders: async () => [PUBLIC],
    account: async () => account(),
    volume: async () => new Map(),
    role: async () => ({ is: 'never used' }),
    others: async () => [],
    fills: async () => ({ fromMs: null, lines: [] }),
    funding: async () => [],
    moves: async () => ({ fromMs: null, lines: [] }),
    // Thirty days, each a little better than the last. What was made counts up to now, so it ends at zero.
    record: async () => {
      const worth = a('20000') + open.reduce((sum, p) => sum + p.profit, zero);
      const points = Array.from({ length: 31 }, (_, i) => {
        const made = -a('40') * BigInt(30 - i);
        return { atMs: Date.now() - (30 - i) * 86_400_000, worth: worth + made, made };
      });
      return { now: { worth, futures: a('1200') }, points, futures: points.map(({ atMs, made }) => ({ atMs, made })) };
    },
  });
};
/**
 * So many orders that wait, of every kind that is counted in its own way: some make an open trade bigger, some go against one and together just
 * close it, some go against one and beyond it, some stand on both sides of a coin without a trade, and some are exits.
 */
const waiting = (count) =>
  Array.from({ length: count }, (_, i) => {
    const step = (from, by) => String(Math.round((from + by * Math.floor(i / 10)) * 1e4) / 1e4);
    const id = String(1000 + i);
    return [
      { id, coin: 'BTC', side: 'buy', size: '0.0004', price: step(57000, -90) },
      { id, coin: 'BTC', side: 'sell', size: count > 600 ? '0.003' : '0.006', price: step(63000, 90) },
      { id, coin: 'BTC', side: 'sell', size: count > 600 ? '0.003' : '0.006', price: step(63050, 90) },
      { id, coin: 'ETH', side: 'sell', size: '0.02', price: step(3150, 5) },
      { id, coin: 'ETH', side: 'buy', size: '0.01', price: step(2850, -5) },
      { id, coin: 'SOL', side: 'buy', size: '0.3', price: step(140, -0.2) },
      { id, coin: 'SOL', side: 'sell', size: '0.2', price: step(160, 0.2) },
      { id, coin: 'XRP', side: 'buy', size: '12', price: step(1.9, -0.004) },
      { id, coin: 'XRP', side: 'sell', size: '11', price: step(2.3, 0.004) },
      { id, coin: 'BTC', side: 'sell', size: '0.001', price: step(46000, -20), trigger: step(52000, -20) },
    ][i % 10];
  });

/** Where a page that stands still spends its time: each function with everything it calls, and how its code begins. */
async function whatTakesSoLong({ page, ctx, wait, to }) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  await cdp.send('Profiler.start');
  await page.goto(to, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
  await wait(9000);
  const { profile } = await cdp.send('Profiler.stop');
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const above = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
  const all = new Map();
  profile.samples.forEach((id, i) => {
    const ms = (profile.timeDeltas[i] ?? 0) / 1000;
    const seen = new Set();
    for (let at = id; at !== undefined; at = above.get(at)) {
      const f = nodes.get(at).callFrame;
      const key = `${f.functionName}|${f.url}|${f.lineNumber}|${f.columnNumber}`;
      if (seen.has(key)) continue;
      const one = all.get(key) ?? { name: f.functionName, url: f.url, line: f.lineNumber, column: f.columnNumber, own: 0, whole: 0 };
      one.whole += ms;
      if (!seen.size) one.own += ms;
      seen.add(key);
      all.set(key, one);
    }
  });
  const top = [...all.values()]
    .filter((x) => x.url)
    .toSorted((a, b) => b.whole - a.whole)
    .slice(0, 70);
  const texts = new Map();
  for (const url of new Set(top.map((x) => x.url)))
    texts.set(
      url,
      await page
        .evaluate((u) => fetch(u).then((r) => r.text()), url)
        .then(
          (x) => x.split('\n'),
          () => [],
        ),
    );
  return top.map((x) => ({
    ...x,
    url: x.url.split('/').at(-1),
    own: Math.round(x.own),
    whole: Math.round(x.whole),
    code: (texts.get(x.url)?.[x.line] ?? '').slice(x.column, x.column + 420),
  }));
}
/** All of them against one trade: what each keeps depends on all the others. */
const against = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: String(1000 + i),
    coin: 'BTC',
    side: 'sell',
    size: '0.0005',
    price: String(63000 + 10 * i),
  }));
/** With all those orders: does the page stay quick, and does the review say what the exchange itself keeps aside, before and after an order? */
const withOrders = (count, waits = waiting(count)) => ({
  ends: true,
  venue: lend(waits),
  page: script(() => {
    const still = (globalThis.__still = []);
    try {
      new PerformanceObserver((all) => {
        for (const one of all.getEntries()) still.push([Math.round(one.startTime), Math.round(one.duration)]);
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  }),
  async tour({ page, ready, ctx, market, step, wait, see, makeAccount, press, ask, find, fault, owner, dir, shot, rec }) {
    const { writeFileSync } = await import('node:fs');
    const { atExchange, units } = await import('./restless-books.mjs');
    const phone = page.viewportSize().width < 600;
    const cents = (v) => Number(v / 10n ** 16n) / 100;
    const said = { count, rooms: [], reviews: [] };
    const keep = () => writeFileSync(`${dir}/orders.json`, JSON.stringify(said, null, 1));
    await makeAccount();
    await wait(4000);
    const at = (where) => atExchange(ready, where, owner());
    // The way most people take: their own public address, read and copied into the new account.
    if (!(await at('/open-orders')).length) {
      step('pastes an address');
      const address = page.getByLabel('Public Hyperliquid address').first();
      await address.waitFor({ timeout: 20_000 }).catch(() => {});
      await address.fill(`0x${'c0'.repeat(20)}`).catch(() => {});
      await shot('0-the-address');
      const from = Date.now();
      await page
        .getByRole('button', { name: 'Read account' })
        .first()
        .click()
        .catch(() => {});
      for (let i = 0; i < 60 && !(await at('/open-orders')).length; i++) {
        await page
          .getByRole('button', { name: 'Copy it here' })
          .first()
          .click({ timeout: 300 })
          .catch(() => {});
        await wait(500);
      }
      said.copiedAfter = Date.now() - from;
    }
    await wait(4000);
    await see();
    await shot('1-the-new-account');
    said.waiting = (await at('/open-orders')).length;
    said.open = (await at('/positions')).map((p) => `${p.side} ${p.size} ${p.symbol}`);
    keep();
    if (said.waiting < count * 0.9)
      await fault('the copy has fewer orders than the account it comes from', {
        words: `${said.waiting} of ${count}`,
        same: 'fewer orders',
      });
    const base = new URL(page.url()).origin;
    const rooms = ['/home', '/money', '/money/activity', '/trade', '/coin/BTC', '/trade/BTC-PERP', '/trade/futures'];
    for (const room of rooms) {
      step('address', { to: room });
      await page.goto(base + room, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
      let shown = null;
      for (const until = Date.now() + 12_000; Date.now() < until; await wait(250)) {
        shown ??= await page
          .evaluate(() => (/\$[\d,]{2,}|\d[\d,]*\.\d\d/.test(document.body.innerText) ? Math.round(performance.now()) : null))
          .catch(() => null);
      }
      const still = (await page.evaluate(() => globalThis.__still).catch(() => null)) ?? [];
      const after = still.filter(([from]) => shown !== null && from >= shown && from < shown + 10_000);
      const one = {
        room,
        shown,
        longest: Math.max(0, ...still.map(([, ms]) => ms)),
        after: after.reduce((sum, [, ms]) => sum + ms, 0),
        tasks: still.slice(0, 40),
      };
      said.rooms.push(one);
      keep();
      await see();
      await shot(`room-${said.rooms.length}`);
      if (one.longest > 1500 || one.after > 3000 || shown === null)
        await fault('the page stands still with many orders', {
          where: room,
          words: `a figure after ${shown} ms, the longest stop ${one.longest} ms, ${one.after} ms of the ten seconds after it`,
          same: room,
        });
    }
    if (said.rooms.some((r) => r.longest > 1500) && rec.engine === 'chrome')
      await whatTakesSoLong({ page, ctx, wait, to: `${base}/money` })
        .then((all) => writeFileSync(`${dir}/what-takes-so-long.json`, JSON.stringify(all, null, 1)))
        .catch((e) => (rec.notes.profile = String(e).slice(0, 200)));
    /** What the exchange itself says: what is behind open trades, what orders hold, what is free, what it is worth. */
    const exchange = async () => {
      const [b, sum] = await Promise.all([at('/balances'), at('/account-summary')]);
      const dollars = b.find((x) => x.lockedBy) ?? b[0];
      return {
        aside: cents(units(sum.usedMargin) + units(dollars.lockedBy?.inOrders ?? '0')),
        orders: cents(units(dollars.lockedBy?.inOrders ?? '0')),
        free: cents(units(sum.free)),
        worth: cents(units(sum.equity)),
      };
    };
    const read = () =>
      ask(() => {
        const top =
          [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], .sh.on, .stage')].at(-1) ?? document.body;
        const text = (/set aside/i.test(top.innerText) ? top : document.body).innerText.replace(/\s+/g, ' ');
        const from = text.search(/set aside/i);
        const money = from < 0 ? [] : (text.slice(from, from + 90).match(/[−-]?\$ ?[\d,]+(?:\.\d+)?/g) ?? []);
        const free = /free to use ?([−-]?\$ ?[\d,.]+)/i.exec(text)?.[1] ?? null;
        return { money: money.slice(0, 2), free, near: from < 0 ? text.slice(0, 300) : text.slice(Math.max(0, from - 160), from + 90) };
      });
    const plain = (t) => (t ? Number(t.replace(/[^\d.−-]/g, '').replace('−', '-')) : null);
    const cases = [
      ['BTC', 'Long', '200', true],
      ['BTC', 'Short', '200', false],
      ['ETH', 'Short', '300', true],
      ['SOL', 'Long', '150', false],
      ['XRP', 'Long', '120', true],
      ['XRP', 'Short', '120', false],
    ];
    // To the cent only while no price moves: between two of them the page may stand one behind.
    const calm = market ? (during) => market.stillFor(during) : (during) => during();
    const review = async (i, [coin, side, amount, send]) => {
      step('opens a review', { coin, side, amount });
      const room = phone || i % 2 ? `/coin/${coin}` : `/trade/${coin}-PERP`;
      await page.goto(base + room, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
      await wait(3500);
      const seen = [];
      const chosen = (await find(new RegExp(`^${side}\\b`, 'i'))) ?? (await find(new RegExp(`/ ${side}\\b`, 'i')));
      // The phone's page of a coin with an open trade offers what can be done with that trade.
      const half = chosen ? null : await find(/^close half/i);
      if (chosen ?? half) await press(chosen ?? half, 'once');
      await wait(500);
      // On the phone "Worth" is a button beside the field, and the field takes its name.
      const kind = page.getByRole('button', { name: 'Worth', exact: true }).last();
      if (await kind.isVisible().catch(() => false)) await kind.click().catch(() => {});
      await wait(300);
      const field = page.getByRole('textbox', { name: /^(worth|amount|for how much|size)/i }).last();
      const has = await field.isVisible().catch(() => false);
      if (has) await field.fill(amount).catch(() => {});
      await wait(700);
      seen.push(await exchange());
      let got = null;
      if (half) got = await read();
      for (let k = 0; k < 8 && !got?.money?.length; k++) {
        const next = (await find(/^review/i)) ?? (await find(/^(allow|agree)/i)) ?? (await find(/^(go on|continue)/i));
        if (next) await press(next);
        for (let w = 0; w < 6 && !got?.money?.length; w++) {
          await wait(400);
          seen.push(await exchange());
          got = await read();
        }
      }
      await shot(`review-${i}`);
      const [now, after] = (got?.money ?? []).map(plain);
      const span = [Math.min(...seen.map((x) => x.aside)), Math.max(...seen.map((x) => x.aside))];
      const one = { coin, side, amount, room, field: has, says: got, now, after, exchange: seen.at(-1), span };
      said.reviews.push(one);
      keep();
      if (now === undefined || Number.isNaN(now))
        await fault('the review says nothing of what is set aside', { where: room, words: got?.near ?? '', same: room });
      else if (now < span[0] - 0.011 || now > span[1] + 0.011)
        await fault('set aside is not what the exchange keeps', {
          where: room,
          words: `the review says ${now}, the exchange ${span.join(' to ')}`,
          same: `${coin} ${side}`,
        });
      let hold = null;
      for (let k = 0; send && k < 6 && !(hold = await find(/^hold to /i)); k++) {
        const yes = await find(/^(allow|agree|open your wallet|choose your wallet)/i);
        if (yes) await press(yes);
        await wait(1500);
      }
      if (hold) {
        await press(hold, 'hold');
        await wait(5000);
        await shot(`sent-${i}`);
        one.kept = await exchange();
        keep();
        if (Number.isFinite(after) && Math.abs(one.kept.aside - after) > 1)
          await fault('after the order something else is set aside than the review said', {
            where: room,
            words: `the review said ${after}, the exchange keeps ${one.kept.aside}`,
            same: `${coin} ${side}`,
          });
      }
      await page.keyboard.press('Escape');
      await wait(500);
    };
    for (const [i, one] of cases.entries()) await calm(() => review(i, one));
    rec.notes.orders = said.waiting;
  },
});

export const PLANTS = {
  'four hundred waiting orders': withOrders(400),
  'a thousand waiting orders': withOrders(990),
  'a thousand orders against one trade': withOrders(990, against(990)),
  'a dead button': {
    finds: 'a press without an answer',
    page: script(() => {
      for (const kind of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend'])
        window.addEventListener(
          kind,
          (e) => {
            const b = e.target?.closest?.('button, a');
            if (b && /^(money|markets|buy)$/i.test(b.textContent.trim())) {
              e.stopImmediatePropagation();
              e.preventDefault();
            }
          },
          { capture: true, passive: false },
        );
    }),
  },
  'a covered button': {
    finds: 'a control is covered',
    page: script(() => {
      setInterval(() => {
        if (!document.body || document.getElementById('planted')) return;
        const at = document.querySelector('nav button, nav a, header button, header a')?.getBoundingClientRect();
        if (!at?.width) return;
        const over = document.createElement('div');
        over.id = 'planted';
        over.style.cssText = `position:fixed;z-index:2147483000;background:#222;left:${at.left - 6}px;top:${at.top - 6}px;width:${at.width + 12}px;height:${at.height + 12}px`;
        document.body.append(over);
      }, 300);
    }),
  },
  'not a number': {
    finds: 'odd words',
    page: script(() => {
      setInterval(() => {
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode())
          if (/^\$[\d,]{3,}/.test(t.nodeValue) && t.parentElement?.checkVisibility() && t.parentElement.getClientRects().length) {
            t.nodeValue = '$NaN';
            return;
          }
      }, 60);
    }),
  },
  'a figure cut short': {
    finds: 'a figure is cut short',
    page: script(() => {
      setInterval(() => {
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode())
          if (/^\$[\d,]{3,}/.test(t.nodeValue) && t.parentElement?.checkVisibility() && t.parentElement.getClientRects().length) {
            t.parentElement.style.cssText =
              'display:inline-block;max-width:2.2em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
            return;
          }
      }, 60);
    }),
  },
  'one text over another': {
    finds: 'text on text',
    page: script(() => {
      setInterval(() => {
        if (document.querySelector('.planted')) return;
        const lies = [...document.querySelectorAll('data[value], h1, h2, h3, b')].find((e) => {
          const r = e.getBoundingClientRect();
          return (
            r.width > 30 &&
            r.left >= 0 &&
            r.right < innerWidth &&
            r.top > 60 &&
            r.bottom < innerHeight * 0.6 &&
            e.textContent.trim().length > 3
          );
        });
        const home = lies?.closest('section, main');
        if (!home) return;
        const r = lies.getBoundingClientRect();
        const one = document.createElement('span');
        one.className = 'planted';
        one.textContent = '0.050640';
        one.style.cssText = `position:fixed;z-index:auto;color:#fff;font:500 14px sans-serif;pointer-events:none;left:${r.left + 4}px;top:${r.top + 2}px`;
        lies.after(one);
      }, 300);
    }),
  },
  'a wait without an end': {
    finds: 'a wait without an end',
    page: script(() => {
      setInterval(() => {
        const at = document.querySelector('section, main');
        if (!at || document.getElementById('planted')) return;
        const one = document.createElement('p');
        one.id = 'planted';
        one.textContent = 'Reading your trades…';
        one.style.cssText = 'position:relative;z-index:9';
        at.prepend(one);
      }, 300);
    }),
  },
  'a page that stops': {
    finds: 'an error in the page',
    page: script(() => {
      const real = Array.prototype.map;
      Array.prototype.map = function (...a) {
        if (/^\/(money|trade)\b/.test(location.pathname) && this.length > 3 && document.body?.innerText.length > 200)
          throw new Error('planted');
        return real.apply(this, a);
      };
    }),
  },
  'a blank page after back': {
    finds: 'a blank page',
    page: script(() => window.addEventListener('popstate', () => setTimeout(() => document.body.replaceChildren(), 50))),
  },
  'a page that freezes': {
    finds: 'the page stands still',
    page: script(() => {
      let presses = 0;
      window.addEventListener('click', () => {
        if (++presses === 6) for (const until = Date.now() + 40_000; Date.now() < until;);
      });
    }),
  },
  'the page shows another worth': {
    finds: 'the page and the exchange differ',
    page: script(() => {
      setInterval(() => {
        const one = document.querySelector('section.wallet strong data[value]');
        if (one && !one.value.endsWith('77')) one.value = `${(Number(one.value) + 1).toFixed(2)}77`;
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode()) if (/^\$\d{1,3}(,\d{3})+$/.test(t.nodeValue)) t.nodeValue = '$7,777';
      }, 50);
    }),
  },
  'an order goes twice': {
    finds: 'one press sent the same order twice',
    venue({ PracticeVenue }) {
      const real = PracticeVenue.prototype.placeOrderDirect;
      PracticeVenue.prototype.placeOrderDirect = function (tx, intent, short) {
        const got = real.call(this, tx, intent, short);
        if (!intent.trigger && !intent.reduceOnly)
          try {
            tx.attempt(() => real.call(this, tx, { ...intent, clientOrderKey: `${intent.clientOrderKey}:again` }, short));
          } catch {}
        return got;
      };
    },
  },
  'a cent is lost': {
    finds: 'the money does not add up',
    venue({ PracticeVenue }) {
      const cent = 10n ** 16n;
      const [balances, summary] = [PracticeVenue.prototype.balances, PracticeVenue.prototype.accountSummary];
      PracticeVenue.prototype.balances = async function (...a) {
        const got = await balances.apply(this, a);
        return { ...got, value: got.value.map((b, i) => (i === 0 && b.total > cent ? { ...b, total: b.total - cent } : b)) };
      };
      PracticeVenue.prototype.accountSummary = async function (...a) {
        const got = await summary.apply(this, a);
        return { ...got, value: { ...got.value, equity: got.value.equity - cent } };
      };
    },
  },
  // Not a mistake: somebody whose trades can be borrowed, made up like everybody here. The made-up market has no people of its own.
  'an account to lend': {
    ends: true,
    venue: lend(),
    /** Signed out: borrow, the desk, "close everything", and an account from there. What does the new account hold? */
    async tour({ page, step, wait, see, makeAccount, dir, shot }) {
      const borrow = page.getByRole('button', { name: /Borrow a public account/ }).first();
      await borrow.waitFor({ timeout: 120_000 });
      await shot('1-home');
      step('borrows a public account');
      await borrow.click();
      await wait(8000);
      await see();
      await shot('2-borrowed');
      step('press', { name: 'Desk' });
      await page.getByRole('button', { name: 'Open the desk', exact: true }).first().click();
      await wait(6000);
      await see();
      await shot('3-desk');
      step('search', { text: 'close everything' });
      await page.keyboard.press('Control+k');
      await wait(700);
      await page.keyboard.type('close everything', { delay: 25 });
      await wait(2500);
      await shot('4-close-everything');
      step('key', { key: 'Enter' });
      await page.keyboard.press('Enter');
      await wait(3000);
      await shot('5-the-door');
      await makeAccount(true);
      await wait(5000);
      await shot('6-the-new-account');
      await wait(15_000);
      await see();
      await shot('7-twenty-seconds-later');
      const { writeFileSync } = await import('node:fs');
      const said = [];
      for (const room of ['/home', '/trade/futures']) {
        await page.goto(new URL(room, page.url()).href);
        await wait(7000);
        said.push(`${room}: ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 1800)}`);
        await shot(`8-${room.replace(/\//g, '-')}`);
      }
      writeFileSync(`${dir}/rooms.txt`, said.join('\n\n'));
    },
  },
  'a list that comes and goes': {
    finds: 'the page never comes to rest',
    page: script(() => {
      const turn = new MessageChannel();
      let list = null;
      turn.port1.onmessage = () => {
        const box = document.querySelector('main, nav');
        if (list) list.remove();
        else box?.append((list = document.createElement('div')));
        if (list && !list.isConnected) list = null;
        setTimeout(() => turn.port2.postMessage(0), box ? 0 : 200);
      };
      turn.port2.postMessage(0);
    }),
  },
  /** A computer whose clock runs 45 seconds ahead, as many do. What takes ten seconds is then due before it began. */
  'a clock that runs ahead': {
    page: script(() => {
      const AHEAD = 45_000;
      const Real = Date;
      const now = () => Real.now() + AHEAD;
      globalThis.Date = new Proxy(Real, {
        construct: (of, args) => (args.length ? Reflect.construct(of, args) : new of(now())),
        apply: () => new Real(now()).toString(),
        get: (of, key) => (key === 'now' ? now : Reflect.get(of, key)),
      });
    }),
    tour: (given) => PLANTS['the bar on Money'].tour(given),
  },
  /** The narrow strip under the phone's bar: what the page hears of a finger there, at rest and right after a page was closed. */
  'the strip under the bar': {
    async tour({ page, wait, deed, makeAccount, dir }) {
      const { writeFileSync } = await import('node:fs');
      await page.addInitScript(() => {
        const heard = (window.__heard = []);
        const name = (e) => {
          const b = e?.closest?.('button, input, a, section') ?? e;
          return b?.tagName ? `${b.tagName.toLowerCase()}.${b.className} ${(b.innerText ?? '').replace(/\s+/g, ' ').slice(0, 24)}` : 'page';
        };
        for (const kind of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointercancel', 'contextmenu', 'selectstart', 'click'])
          addEventListener(kind, (e) => heard.push(`${Math.round(performance.now())} ${kind} ${name(e.target)}`), true);
      });
      await makeAccount();
      await deed('trade');
      const base = new URL(page.url()).origin;
      const said = [];
      const tap = async (what, x, y) => {
        const there = await page.evaluate(
          ([a, b]) => {
            window.__heard.length = 0;
            const e = document.elementFromPoint(a, b)?.closest('button, section');
            return `${e?.className} ${(e?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 24)}`;
          },
          [x, y],
        );
        const from = new URL(page.url()).pathname;
        await page.touchscreen.tap(x, y);
        await wait(1500);
        const now = await page.evaluate(() => ({ heard: window.__heard.splice(0), chosen: getSelection().type }));
        said.push({ what, at: [x, y], there, from, to: new URL(page.url()).pathname, ...now });
      };
      const home = async () => {
        await page.goto(`${base}/home`, { waitUntil: 'domcontentloaded' });
        await wait(3500);
      };
      for (const x of [69, 150, 195, 240, 330]) {
        await home();
        await tap('at rest', x, 839);
      }
      for (const [x, y] of [
        [69, 839],
        [69, 839],
        [195, 839],
        [90, 420],
        [90, 420],
      ]) {
        await page.goto(`${base}/coin/XRP`, { waitUntil: 'domcontentloaded' });
        await wait(3500);
        await page.mouse.dblclick(195, 420);
        await wait(400);
        await page.getByRole('button', { name: 'Close this page' }).last().tap();
        await wait(600);
        await tap('after closing a page', x, y);
      }
      writeFileSync(`${dir}/strip.json`, JSON.stringify(said, null, 1));
    },
  },
  /** Home with a large trade that has no stop: from the first second on it names one loss, and never first another. */
  'a trade without a stop': {
    ends: true,
    async tour({ page, step, wait, see, makeAccount, press, find, finish, fault, dir, shot }) {
      const { writeFileSync } = await import('node:fs');
      await makeAccount();
      const base = new URL(page.url()).origin;
      step('opens a large trade without a stop');
      await page.goto(`${base}/coin/SOL`, { waitUntil: 'domcontentloaded' });
      await wait(3000);
      const long = await find(/^long\b/i);
      if (long) await press(long, 'once');
      await wait(600);
      const kind = page.getByRole('button', { name: 'Worth', exact: true }).last();
      if (await kind.isVisible().catch(() => false)) await kind.click().catch(() => {});
      await page
        .getByRole('textbox', { name: /^(worth|amount|size)/i })
        .last()
        .fill('185000')
        .catch(() => {});
      const lever = page.getByRole('slider', { name: 'Leverage' }).first();
      if (await lever.isVisible().catch(() => false)) {
        await lever.focus();
        for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight');
      }
      for (const name of [/^20(×.*)?$/, /^None$/]) {
        const one = page.getByRole('button', { name }).or(page.getByRole('radio', { name })).first();
        if (await one.isVisible().catch(() => false)) await one.click().catch(() => {});
        await wait(300);
      }
      const done = await finish(/\bfilled\b|(long|short) is open/i);
      await shot('1-the-trade');
      const said = { done, looks: [] };
      for (let round = 0; round < 6; round++) {
        step('address', { to: '/home' });
        await page.goto(`${base}/home`, { waitUntil: 'domcontentloaded' });
        const seen = [];
        for (const from = Date.now(); Date.now() - from < 14_000; await wait(60)) {
          const now = await page
            .evaluate(
              () =>
                /[^.]*(?:costing|cost you|you lose|would lose|would close)[^.]*(?:\.\d+)?[^.]*\./i.exec(
                  document.body.innerText.replace(/\s+/g, ' '),
                )?.[0] ?? '',
            )
            .catch(() => '');
          if (now !== (seen.at(-1)?.words ?? '')) seen.push({ ms: Date.now() - from, words: now.slice(-160) });
        }
        said.looks.push(seen);
        const sums = [...new Set(seen.flatMap((x) => x.words.match(/\$[\d,]+/g) ?? []))].map((x) => Number(x.replace(/[$,]/g, '')));
        if (sums.length > 1 && Math.max(...sums) > Math.min(...sums) * 1.03)
          await fault('one trade, two losses', {
            where: '/home',
            words: seen.map((x) => `${x.ms} ms: ${x.words}`).join(' | '),
            same: 'two losses',
          });
        await see();
        await shot(`2-home-${round}`);
        writeFileSync(`${dir}/no-stop.json`, JSON.stringify(said, null, 1));
      }
    },
  },
  /** A visitor trades, looks again in a second tab, makes an account, signs out: whose money stands there each time? */
  'a visitor signs in and out': {
    ends: false,
    async tour({ page, ready, ctx, rec, step, wait, see, ask, handles, find, press, deed, makeAccount, owner, sends, fault, dir, shot }) {
      const { checkPlay, ownComes, playBook, readPlay } = await import('./restless-play.mjs');
      const look = { page, ready, rec, fault, wait, ask, sends, dir };
      await wait(3000);
      await shot('1-the-first-look');
      await deed('trade');
      await see();
      await shot('2-after-a-trade');
      await deed('an order that waits');
      await see();
      await shot('3-an-order-waits');
      await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded' });
      await wait(3500);
      await shot('4-home');
      const before = await checkPlay({ ...look, quiet: true });
      const count = (account) => playBook(account)?.orders.length ?? 0;
      rec.notes.before = count(before);
      if (!count(before)) await fault('a visitor could not trade', { words: 'no order after two tries', same: 'no order' });
      // The second tab trades too, and then the first one again: every order once, and both tabs say the same.
      const second = await ctx.newPage();
      await second.goto(`${ready.customerUrl}/coin/ETH`, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await wait(4000);
      const there = async (re) => {
        const h = await second.evaluate(handles).catch(() => null);
        const one = h?.list.find((x) => re.test(x.name) && !x.off && !x.out && (!h.top || x.inTop));
        if (!one) return false;
        if (/^(confirm|hold to|buy|sell)/i.test(one.name)) sends.push({ at: Date.now(), name: `${one.name} (second tab)`, review: '' });
        await second.mouse.move(one.x, one.y);
        if (/^hold to/i.test(one.name)) {
          await second.mouse.down();
          await wait(1900);
          await second.mouse.up();
        } else await second.mouse.click(one.x, one.y);
        await wait(1200);
        return true;
      };
      step('trades in a second tab');
      await there(/^long\b/i);
      if (await there(/^(worth|amount|for how much|size)/i)) await second.keyboard.type('70');
      await wait(600);
      for (let i = 0; i < 6; i++)
        for (const re of [/^hold to /i, /^confirm/i, /^(allow|agree)/i, /^(review|go on|continue)\b/i]) if (await there(re)) break;
      await wait(2500);
      await second.screenshot({ path: `${dir}/4b-the-second-tab.jpg`, type: 'jpeg', quality: 80 }).catch(() => {});
      const two = count((await readPlay(page)).account);
      if (two === count(before)) rec.notes.secondTab = 'its trade was not finished';
      await page.bringToFront();
      await deed('trade');
      const three = count((await readPlay(page)).account);
      rec.notes.orders = [count(before), two, three];
      await checkPlay({ ...look, quiet: true });
      step('looks at both tabs');
      await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded' });
      await second.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await wait(5000);
      const says = (one) =>
        one
          .evaluate(
            () => /Open orders\s*\d+|Positions\s*\d+/g[Symbol.match](document.body.innerText.replace(/\s+/g, ' '))?.join(', ') ?? null,
          )
          .catch(() => null);
      const both = [await says(page), await says(second)];
      rec.notes.tabs = both;
      if (both[0] !== both[1]) await fault('two tabs show two accounts', { words: both.join(' | '), same: 'two tabs' });
      await second.close().catch(() => {});
      await page.bringToFront();
      const left = (await readPlay(page)).account;
      await makeAccount();
      await shot('5-signed-in');
      await ownComes({ ...look, owner: owner(), before: left });
      await see();
      await shot('6-their-own-account');
      step('signs out');
      await page.goto(`${ready.customerUrl}/uc/account`, { waitUntil: 'domcontentloaded' });
      await wait(3500);
      for (let i = 0; i < 3; i++) {
        const out = await find(/^sign out$/i);
        if (out) await press(out);
        await wait(2500);
      }
      await page.goto(`${ready.customerUrl}/home`, { waitUntil: 'domcontentloaded' });
      await wait(6000);
      await shot('7-signed-out');
      const after = (await readPlay(page)).account;
      rec.notes.after = count(after);
      if (count(after) !== count(left))
        await fault('the play account is not as they left it', {
          words: `${count(left)} orders before, ${count(after)} after`,
          same: 'left',
        });
      const words = (await ask(() => document.body.innerText.replace(/\s+/g, ' '))) ?? '';
      if (!/Account value/.test(words))
        await fault('after the sign-out the play account does not come back', { words: words.slice(0, 200), same: 'back' });
      await see();
      await checkPlay(look);
    },
  },
  /** Every page in every window somebody can have, in steps: which sizes cut something off. The number decides who looks. */
  'every window': {
    async tour({ page, ask, wait, step, deed, makeAccount, dir, seed }) {
      const { writeFileSync } = await import('node:fs');
      const { look, frame, unframe } = await import('./restless-eyes.mjs');
      const who = ['a visitor', 'an account without a trade', 'an account with trades'][seed % 3];
      const WIDE = [768, 820, 900, 960, 1024, 1100, 1180, 1280, 1366, 1440, 1512, 1536, 1600, 1680, 1728, 1800, 1920];
      const HIGH = [570, 593, 613, 641, 660, 680, 697, 715, 730, 750, 768, 789, 820, 860, 913, 950, 980];
      if (who !== 'a visitor') await makeAccount();
      if (who === 'an account with trades') for (const what of ['trade', 'a coin to own', 'an order that waits', 'trade']) await deed(what);
      const rooms = ['/home', '/trade', '/coin/BTC', '/trade/futures'];
      if (who !== 'a visitor') rooms.push('/money', '/money/activity', '/uc/account');
      const met = new Map();
      const base = new URL(page.url()).origin;
      for (const room of rooms) {
        step('address', { to: room });
        await page.goto(base + room, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await wait(4000);
        const sizes = WIDE.flatMap((w) => HIGH.map((h) => [w, h]));
        // Not one after the other: what a page keeps of the window before is a fault too. The same order every time.
        for (let i = sizes.length - 1, s = 7; i > 0; i--) {
          s = (s * 48271) % 2147483647;
          const j = s % (i + 1);
          [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
        }
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          await wait(230);
          let one = await ask(look);
          if (!one?.found.length) continue;
          await wait(900);
          one = await ask(look);
          for (const f of one?.found ?? []) {
            const key = `${room} | ${f.kind} | ${f.where} | ${f.same}`;
            const had = met.get(key) ?? { room, kind: f.kind, where: f.where, words: f.words, more: f.more ?? '', sizes: [] };
            if (!met.has(key) && met.size < 40) {
              had.picture = `w${String(met.size).padStart(2, '0')}-${width}x${height}.jpg`;
              if (f.rect) await ask(frame, [f.rect]);
              await page.screenshot({ path: `${dir}/${had.picture}`, type: 'jpeg', quality: 80 }).catch(() => {});
              await ask(unframe);
            }
            had.sizes.push(`${width}x${height}`);
            met.set(key, had);
          }
        }
        writeFileSync(`${dir}/windows.json`, JSON.stringify({ who, looked: sizes.length, met: [...met.values()] }, null, 1));
      }
    },
  },
  /** Session 7114 stood still for good after two presses on "Your wallet", three seconds after money had left. Every window, once and twice. */
  'the bar on Money': {
    async tour({ page, step, wait, see, trade, makeAccount, dir, press, ask, handles }) {
      const { writeFileSync } = await import('node:fs');
      const eyes = await page.context().newCDPSession(page);
      await eyes.send('Debugger.enable');
      const said = [];
      const alive = async (what) => {
        const answers = await Promise.race([page.evaluate(() => true).catch(() => false), wait(7000).then(() => false)]);
        if (answers) return true;
        const stacks = [];
        for (let i = 0; i < 6; i++) {
          const paused = new Promise((ok) => eyes.once('Debugger.paused', (p) => ok(p.callFrames ?? [])));
          await Promise.race([eyes.send('Debugger.pause').catch(() => {}), wait(1500)]);
          const frames = await Promise.race([paused, wait(4000).then(() => [])]);
          stacks.push(
            frames
              .slice(0, 25)
              .map((x) => `${x.functionName || '?'} ${x.url.split('/').pop()}:${x.location.lineNumber + 1}:${x.location.columnNumber}`)
              .join('\n   '),
          );
          await Promise.race([eyes.send('Debugger.resume').catch(() => {}), wait(500)]);
          await wait(200);
        }
        writeFileSync(`${dir}/frozen.txt`, `${what}\n\n${stacks.join('\n\n')}\n\n${said.join('\n')}`);
        return false;
      };
      await makeAccount();
      const went = trade().catch(() => {});
      await Promise.race([went, wait(100_000)]);
      if (!(await alive('right after the money left'))) return;
      for (let round = 0; round < 3; round++) {
        for (const [width, height] of [
          [1366, 641],
          [1366, 768],
          [1536, 730],
          [1280, 593],
          [1180, 720],
          [1710, 981],
          [960, 913],
          [1440, 789],
        ])
          for (const times of [2, 1]) {
            await page.setViewportSize({ width, height });
            await wait(500);
            const key = page.locator('.m-keys button', { hasText: 'Your wallet' }).first();
            const box = await key.boundingBox({ timeout: 3000 }).catch(() => null);
            if (!box) {
              said.push(`${round} ${width}x${height}: no "Your wallet"`);
              continue;
            }
            step('press', { name: `Your wallet, ${times}, at ${width}x${height}` });
            // On a page that stands still a press never comes back.
            await Promise.race([
              page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: times }).catch(() => {}),
              wait(4000),
            ]);
            await wait(700);
            if (!(await alive(`${round} ${width}x${height} pressed ${times} time(s)`))) return;
            const rows = await page.evaluate(() => {
              const b = document.querySelector('.m-hand .columns .body');
              return b ? `${b.clientHeight} of ${b.scrollHeight}, ${b.querySelectorAll('.row').length} rows` : 'no list';
            });
            said.push(`${round} ${width}x${height} ${times}: ${rows}`);
            await page
              .locator('.m-back')
              .first()
              .click({ timeout: 2000 })
              .catch(() => {});
            await wait(300);
          }
        writeFileSync(`${dir}/bar.txt`, said.join('\n'));
        await page.setViewportSize({ width: 1366, height: 641 });
        if (round === 0)
          await page
            .getByRole('button', { name: 'Hide my amounts' })
            .first()
            .click({ timeout: 3000 })
            .catch(() => {});
        await trade();
      }
      writeFileSync(`${dir}/bar.txt`, said.join('\n'));
      await see();
    },
  },
  probe: {
    ends: true,
    async tour({ page, ready, trade, makeAccount, wait, dir }) {
      const { writeFileSync } = await import('node:fs');
      await trade();
      const dump = () =>
        [...document.querySelectorAll('data[value]')]
          .filter((e) => e.getClientRects().length)
          .map((e) => {
            let q = '';
            for (let one = e, i = 0; one && i < 5; one = one.parentElement, i++)
              q = `${one.tagName.toLowerCase()}${typeof one.className === 'string' && one.className ? `.${one.className.trim().split(/\s+/).join('.')}` : ''}>${q}`;
            return `${e.value} "${e.textContent}" ${q} «${e.parentElement.innerText.replace(/\s+/g, ' ').slice(0, 60)}»`;
          });
      for (const room of ['/trade/futures', '/home', '/money', '/money/pnl', '/money/activity']) {
        await page.goto(ready.customerUrl + room);
        await wait(5000);
        const words = await page.evaluate(() => document.body.innerText);
        writeFileSync(
          `${dir}/room${room.replace(/\//g, '-')}.txt`,
          `${(await page.evaluate(dump)).join('\n')}\n--- ${words.replace(/\s+/g, ' ').slice(0, 1500)}\n`,
        );
        await page.screenshot({ path: `${dir}/room${room.replace(/\//g, '-')}.jpg`, type: 'jpeg', quality: 70 });
      }
    },
  },
};
