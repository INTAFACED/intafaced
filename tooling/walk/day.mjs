// One trader's day (docs/agents/day.md) as a person walks it, on the laptop and the phone with one account. A row checks what the person got: the
// order at the exchange, the amount to the cent, the same on the other device. Never a wording or a place on the screen.
// Main's walks run it on every version. By hand: a file with `return kit.day('trade', { home, user, print })` for `walk.mjs run <file> --own-prices`.
import path from 'node:path';
import * as kit from './kit.mjs';

const { fail, here, settlePage, units, wait, why } = kit;
const ONE = 10n ** 18n;
const STOP = 'stop_loss';
const TARGET = 'take_profit';
const recorded = (file) => import(path.join(process.cwd(), 'apps/customer/tests/real-app', file));

/** What the exchange has on record for them. */
async function record(owner, route, more = {}) {
  const ask = async (at, body) => {
    const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(here.exchange + at, body && post);
    return r.ok ? r.json() : fail(`the exchange answered ${r.status} to ${at}`);
  };
  const { venue } = await ask('/venue');
  return (await ask(route, { account: { venueId: venue.id, owner, subAccount: null }, ...more })).value;
}
const signed = (x) => (String(x).startsWith('-') ? -units(String(x).slice(1)) : units(x));
const near = (a, b, by) => (a > b ? a - b : b - a) <= by;
const times = (a, b) => (a * b) / ONE;
/** Dollars as the app writes them: rounded half up to the cent. */
export function dollars(n) {
  const cents = ((n < 0n ? -n : n) + ONE / 200n) / (ONE / 100n);
  return `${n < 0n && cents ? '−' : ''}$${(cents / 100n).toLocaleString('en-US')}.${String(cents % 100n).padStart(2, '0')}`;
}
/** Waits until it is so. `look` answers true, or what stands there instead. */
async function until(what, look, ms = 15_000) {
  let last;
  for (const end = performance.now() + ms; performance.now() < end; await wait(250)) {
    last = await look().catch((e) => why(e));
    if (last === true) return;
  }
  return fail(`${what}. Instead: ${String(last).slice(0, 300)}`);
}

/** Everything a row needs of this one person. */
function person(user, lt, ph) {
  const read = (route, more) => record(user(), route, more);
  const at = {
    position: async (coin) => (await read('/positions')).find((p) => p.symbol === `${coin}-PERP`) ?? null,
    exits: async (coin, role) => (await read('/open-orders')).filter((o) => o.symbol === `${coin}-PERP` && o.trigger?.role === role),
    waiting: async (coin) => (await read('/open-orders')).filter((o) => o.symbol === `${coin}-PERP` && !o.reduceOnly),
    /** How many orders to open something they ever sent. */
    entries: async (coin) =>
      (await read('/order-history')).filter(({ order: o }) => o.symbol === `${coin}-PERP` && !o.reduceOnly && !o.trigger).length,
    fills: () => read('/fills', { since: new Date(0).toISOString() }),
    equity: async () => signed((await read('/account-summary')).equity),
  };
  /** A page says this, wherever it stands. */
  const shows = async (t, room, words) => {
    await t.page.goto(kit.PUBLIC + room);
    await settlePage(t.page);
    const said = () => t.page.evaluate(() => document.body.innerText);
    await until(
      `The ${t.size} shows ${words.join(' and ')} on ${room}`,
      async () => {
        const text = await said();
        return words.every((w) => text.includes(w)) || `not there: ${words.filter((w) => !text.includes(w)).join(', ')}`;
      },
      20_000,
    );
  };
  return { at, shows, both: async (room, words) => (await shows(lt, room, words), await shows(ph, room, words)) };
}

/** Holds what sends, after what this device asks once before its first order. */
async function holds(t) {
  const hold = t.page.getByRole('button', { name: /^Hold to / }).last();
  const sheet = t.page.getByRole('dialog').last();
  if (t.size === 'phone') await (await recorded('next-phone.mjs')).allow(sheet, hold, new Set());
  await hold.click({ delay: 1200 });
}
/** Says an order in one line in Search, reads the review and holds. */
async function bySentence(t, words) {
  await t.ask(words);
  if (t.size === 'phone') await t.page.getByRole('button', { name: 'Review', exact: true }).last().tap();
  else await t.page.keyboard.press('Enter');
  await holds(t);
}
/** The exchange has the order, and its answer never comes back to the page. */
async function losesTheAnswer(t, sent, work) {
  const cdp = await t.ctx.newCDPSession(t.page);
  let lost = 0;
  cdp.on('Fetch.requestPaused', async ({ requestId }) => {
    const drop = !lost && (await sent().catch(() => false));
    if (drop) lost++;
    await cdp
      .send(drop ? 'Fetch.failRequest' : 'Fetch.continueRequest', { requestId, ...(drop && { errorReason: 'ConnectionReset' }) })
      .catch(() => {});
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/v1/venue/submit*', requestStage: 'Response' }] });
  const said = await work().then(() => 'the page took it as answered', why);
  await cdp.detach();
  if (!lost) fail(`no answer was lost: ${said}`);
}

const ROWS = {
  trade: {
    /** They say what they can lose, and it is never more than that at the stop. */
    async Size({ lt, ph, at, part }) {
      const fits = async (coin, stop, risk) => {
        await until(`${coin} is open with its stop`, async () =>
          Boolean((await at.position(coin)) && (await at.exits(coin, STOP)).length === 1),
        );
        const p = await at.position(coin);
        const size = units(p.size);
        const entry = units(p.entryPrice);
        const paid = (await at.fills())
          .filter((f) => f.symbol === `${coin}-PERP`)
          .reduce((n, f) => n + signed(f.venueFee) + signed(f.builderFee), 0n);
        const loses = times(size, entry - units(stop)) + 2n * paid;
        const most = units(risk);
        if (loses > most || loses < (most * 3n) / 4n) fail(`${coin} loses ${dollars(loses)} at its stop, and they said $${risk}`);
      };
      await part('On the laptop, in one sentence', async () => {
        await bySentence(lt, 'long btc risk $100 stop 58000');
        await fits('BTC', '58000', '100');
      });
      await part('On the phone, by what they can lose', async () => {
        await bySentence(ph, 'long eth risk $50 stop 2900');
        await fits('ETH', '2900', '50');
      });
    },
    /** It goes out once, exactly as read, with its stop. */
    async Enter({ lt, ph, at, part }) {
      await part('At market, pressed twice and with the answer lost', async () => {
        await losesTheAnswer(
          lt,
          async () => (await at.entries('SOL')) > 0,
          () => lt.long('SOL', 600, { stop: 140 }),
        );
        await until('the order has its stop', async () => (await at.exits('SOL', STOP)).length === 1 || 'no stop');
        await lt.page.goto(`${kit.PUBLIC}/trade/futures`);
        await settlePage(lt.page);
        await wait(2000);
        const many = await at.entries('SOL');
        if (many !== 1) fail(`${many} orders went out`);
      });
      await part('At a price, from the phone', async () => {
        await ph.long('XRP', 300, { limit: 2, stop: 1.9 });
        const [one, ...more] = await at.waiting('XRP');
        if (more.length || !one || units(one.price) !== units('2') || units(one.remaining) !== units('150'))
          fail(`waiting: ${JSON.stringify([one, ...more].map((o) => [o?.remaining, o?.price]))}`);
      });
    },
    /** What covers the trade is at the exchange, and both devices say the same. */
    async Protect({ lt, ph, at, part, shows }) {
      await part('A stop moved on the laptop, read on the phone', async () => {
        const f = await recorded('next-front.mjs');
        await lt.go('/trade/futures');
        const move = await f.anotherStop(lt.page, 'BTC-PERP', '59000');
        const { sends, words } = await f.review(move);
        if (!sends) fail(words);
        await f.send(move);
        await until('one stop at 59,000 covers all of it', async () => {
          const all = await at.exits('BTC', STOP);
          const p = await at.position('BTC');
          return (
            (all.length === 1 && units(all[0].trigger.price) === units('59000') && units(all[0].remaining) >= units(p.size)) ||
            JSON.stringify(all)
          );
        });
        await shows(ph, '/coin/BTC', ['59,000']);
      });
      await part('A stop moved on the phone, read on the laptop', async () => {
        await ph.page.goto(`${kit.PUBLIC}/coin/ETH`);
        await settlePage(ph.page);
        await ph.page.getByRole('button', { name: /^Move (stop loss|auto-)/i }).tap();
        const sheet = ph.page.getByRole('dialog').last();
        await sheet.getByRole('button', { name: 'At a price', exact: true }).tap();
        await sheet.getByRole('textbox').first().fill('2950');
        await sheet.getByRole('button').last().tap();
        await holds(ph);
        await until('one stop at 2,950', async () => {
          const all = await at.exits('ETH', STOP);
          return (all.length === 1 && units(all[0].trigger.price) === units('2950')) || JSON.stringify(all.map((o) => o.trigger.price));
        });
        await shows(lt, '/trade/futures?symbol=ETH-PERP', ['2,950']);
      });
      await part('Two targets that never close more than the trade', async () => {
        await lt.go('/trade/futures');
        const form = lt.page.getByRole('form', { name: /^Order for / });
        await lt.long('LINK', 400, { stop: 19, target: 22, send: false }).catch(() => {});
        await lt.page.keyboard.press('Escape');
        await form.getByRole('button', { name: '+ Another target', exact: true }).click();
        await form.getByRole('textbox', { name: 'Target 2', exact: true }).fill('24');
        await form.locator('button[type="submit"]').click();
        await lt.page
          .getByRole('button', { name: /^Confirm/ })
          .last()
          .click();
        await until('two targets and one stop', async () => {
          const [aims, stops, p] = [await at.exits('LINK', TARGET), await at.exits('LINK', STOP), await at.position('LINK')];
          const sum = aims.reduce((n, o) => n + units(o.remaining), 0n);
          return (aims.length === 2 && stops.length === 1 && p && sum === units(p.size)) || `${aims.length} targets, ${stops.length} stops`;
        });
      });
    },
    /** One press or one thumb, and it can only do what it says. */
    async Manage({ lt, ph, at, part, both }) {
      const halved = async (t, coin) => {
        const before = units((await at.position(coin)).size);
        await t.close(coin, { half: true });
        const left = units((await at.position(coin))?.size ?? '0');
        if (!near(left, before / 2n, before / 50n)) fail(`half of ${before} left ${left}`);
      };
      await part('Half, from the laptop', () => halved(lt, 'BTC'));
      await part('Half, from the phone', () => halved(ph, 'ETH'));
      await part('A trade from the laptop closed on the phone', async () => {
        await ph.close('SOL');
        if (await at.position('SOL')) fail('SOL is still open');
      });
      await part('Close all at once, and nothing is left behind', async () => {
        await lt.go('/trade/futures');
        await lt.page.keyboard.press('Escape');
        await lt.page.getByRole('button', { name: 'Close all', exact: true }).first().click();
        await lt.page.getByRole('button', { name: /^Confirm close all/ }).click();
        await until('nothing is open', async () => {
          for (const coin of ['BTC', 'ETH', 'LINK'])
            if ((await at.position(coin)) || (await at.exits(coin, STOP)).length) return `${coin} is there`;
          return true;
        });
      });
      await part('An order that waits is taken back', async () => {
        const f = await recorded('next-front.mjs');
        const off = f.cancel(lt.page, '2');
        const { sends, words } = await f.review(off);
        if (!sends) fail(words);
        await f.send(off);
        await until('nothing waits', async () => (await at.waiting('XRP')).length === 0 || 'it still waits');
      });
      await part('What is left, to the cent, on both', async () => {
        const made = (await at.fills()).reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n);
        const equity = await at.equity();
        if (equity !== units('10000') + made) fail(`the exchange has ${dollars(equity)}, and the trades made ${dollars(made)}`);
        await both('/home', [dollars(equity)]);
      });
    },
  },
};

/** Walks one part of the day. Every row goes on from the one before, and a broken one doesn't stop the next. */
export async function day(name, { home, user, print }) {
  const rows = ROWS[name] ?? fail(`the day has no part ${name}, only ${Object.keys(ROWS).join(', ')}`);
  const [ph, lt] = [await home('phone'), await home('laptop')];
  const done = [];
  for (const t of [lt, ph]) t.page.setDefaultTimeout(8_000);
  for (const [row, walk] of Object.entries(rows)) {
    const began = performance.now();
    const parts = [];
    const part = async (what, work) => {
      try {
        const soon = await work();
        parts.push({ what, state: soon ? 'soon' : 'works', ...(soon && { why: soon }) });
      } catch (e) {
        parts.push({ what, state: 'broken', why: why(e) });
        print(`  could be pressed: ${await kit.pressable(kit.usedLast() ?? lt.page).catch(why)}`.slice(0, 900));
        for (const t of [lt, ph]) await t.snap(`broken-${row}-${parts.length}`).catch(() => {});
      }
    };
    await walk({ lt, ph, part, print, user, ...person(user, lt, ph) }).catch((e) =>
      parts.push({ what: row, state: 'broken', why: why(e) }),
    );
    const pictures = [await lt.snap(`day-${row}`).catch(why), await ph.snap(`day-${row}`).catch(why)];
    done.push({ row, parts, pictures, seconds: Math.round((performance.now() - began) / 1000) });
    for (const { what, state, why: said } of parts) print(`${state} | ${row} | ${what}${said ? ` | ${said}` : ''}`);
  }
  return done;
}
