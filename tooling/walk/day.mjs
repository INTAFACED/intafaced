// One trader's day as a person walks it, on the laptop and the phone with one account. A row checks what the person got: the order at the
// exchange, the amount to the cent, the same on the other device. Never a wording or a place on the screen.
// Its parts stand in day/<part>.mjs: the rows that go on from each other. A new part also goes in the list `part` of the job "The day"
// (.github/workflows/real-app-journeys.yml), which walks each on its own machine, on every version that comes to main.
// A row gets `part(what, work)`, and `work` may answer with why it isn't open yet; `proof(t, room)` takes the picture that shows the row is so.
// By hand: a file with `return kit.day('trade', { home, user: () => user, print })` for `walk.mjs run <file> --own-prices`.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as kit from './kit.mjs';
import { opened } from './steps.mjs';

const { fail, here, settlePage, units, wait, why } = kit;
export const ONE = 10n ** 18n;
export const STOP = 'stop_loss';
export const TARGET = 'take_profit';
export const recorded = (file) => import(path.join(process.cwd(), 'apps/customer/tests/real-app', file));

/** What the exchange has on record for them. */
async function record(owner, route, more = {}) {
  const ask = async (at, body) => {
    const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(here.exchange + at, body && post);
    return r.ok ? r.json() : fail(`the exchange answered ${r.status} to ${at}`);
  };
  const { venue } = await ask('/venue');
  return ask(route, { account: { venueId: venue.id, owner, subAccount: null }, ...more });
}
export const signed = (x) => (String(x).startsWith('-') ? -units(String(x).slice(1)) : units(x));
export const near = (a, b, by) => (a > b ? a - b : b - a) <= by;
export const times = (a, b) => (a * b) / ONE;
/** Dollars as the app writes them: rounded half up to the cent. */
export function dollars(n) {
  const cents = ((n < 0n ? -n : n) + ONE / 200n) / (ONE / 100n);
  return `${n < 0n && cents ? '−' : ''}$${(cents / 100n).toLocaleString('en-US')}.${String(cents % 100n).padStart(2, '0')}`;
}
/** Waits until it is so. `look` answers true, or what stands there instead. */
export async function until(what, look, ms = 15_000) {
  let last;
  for (const end = performance.now() + ms; performance.now() < end; await wait(250)) {
    last = await look().catch((e) => why(e));
    if (last === true) return;
  }
  return fail(`${what}. Instead: ${String(last).slice(0, 300)}`);
}

/** Opens a room by its address, and waits until it stands. */
export async function visit(t, room) {
  await opened(t.page, room);
  await settlePage(t.page);
}
/** The levels they drew on the charts of this coin, as this device keeps them. */
export const levels = (t, coin) =>
  t.page.evaluate((of) => {
    const key = Object.keys(localStorage).find((k) => k.endsWith(`desk:drawings:${of}-PERP`));
    return JSON.parse(localStorage.getItem(key) ?? '[]').flatMap((one) => (one.shape === 'level' ? one.at.map(({ p }) => p) : []));
  }, coin);
/** Draws a level on the chart that stands there, and says at which price. */
export async function drawsLevel(t, coin) {
  const box = t.page.locator('[data-box="chart1"]');
  await box.getByRole('button', { name: 'Draw', exact: true }).click();
  await box.getByRole('button', { name: 'Level', exact: true }).click();
  const at = await box.locator('canvas[role="application"]').first().boundingBox();
  await t.page.mouse.click(at.x + at.width / 2, at.y + at.height / 3);
  await until('the level is kept', async () => (await levels(t, coin)).length === 1 || JSON.stringify(await levels(t, coin)));
  return (await levels(t, coin))[0];
}
/** Everything a row needs of this one person. */
function person(user, lt, ph) {
  const read = async (route, more) => (await record(user(), route, more)).value;
  const at = {
    position: async (coin) => (await read('/positions')).find((p) => p.symbol === `${coin}-PERP`) ?? null,
    exits: async (coin, role) => (await read('/open-orders')).filter((o) => o.symbol === `${coin}-PERP` && o.trigger?.role === role),
    waiting: async (coin) => (await read('/open-orders')).filter((o) => o.symbol === `${coin}-PERP` && !o.reduceOnly),
    /** How many orders to open something they ever sent. */
    entries: async (coin) =>
      (await read('/order-history')).filter(({ order: o }) => o.symbol === `${coin}-PERP` && !o.reduceOnly && !o.trigger).length,
    fills: () => read('/fills', { since: new Date(0).toISOString() }),
    /**
     * What holding a trade over the full hour cost them (below zero) or brought them. The exchange counts a struck hour at once and writes it
     * down when its rate is published. Until then it says that its list reaches only so far, and this waits.
     */
    funding: async () => {
      let paid;
      await until(
        'every full hour is paid',
        async () => {
          const { value, asOf, reportedAt } = await record(user(), '/funding-payments', { since: new Date(0).toISOString() });
          paid = value;
          return reportedAt === asOf || `paid only up to ${reportedAt}`;
        },
        90_000,
      );
      return paid;
    },
    equity: async () => signed((await read('/account-summary')).equity),
    /** The same without what the open trades stand at: a trade beside it can move by a cent while money leaves. */
    settled: async () => {
      const open = async () => (await read('/positions')).reduce((n, p) => n + signed(p.unrealisedPnl), 0n);
      for (let before = await open(); ;) {
        const equity = signed((await read('/account-summary')).equity);
        const after = await open();
        if (after === before) return equity - after;
        before = after;
      }
    },
    /** What left the exchange, as it wrote it down: what arrived, what it kept, where to, and in which transaction once it is paid. */
    departures: async () =>
      Promise.all(
        (await read('/departures')).map(async (one) => ({
          ...one,
          txHash: (await read('/withdrawal', { nonce: one.nonce }))?.txHash ?? null,
        })),
      ),
  };
  /** A page says this, wherever it stands. A figure that moves by itself comes as a question, asked again at every look: an hour that strikes takes funding. */
  const shows = async (t, room, words) => {
    await visit(t, room);
    const said = () => t.page.evaluate(() => document.body.innerText);
    await until(
      `The ${t.size} shows ${typeof words === 'function' ? 'what the exchange says now' : words.join(' and ')} on ${room}`,
      async () => {
        const [text, now] = [await said(), typeof words === 'function' ? await words() : words];
        return now.every((w) => text.includes(w)) || `not there: ${now.filter((w) => !text.includes(w)).join(', ')}`;
      },
      20_000,
    );
  };
  return { at, shows, both: async (room, words) => (await shows(lt, room, words), await shows(ph, room, words)) };
}

/** Holds what sends, after what this device asks once before its first order. */
export async function holds(t) {
  const hold = t.page.getByRole('button', { name: /^Hold to / }).last();
  const sheet = t.page.getByRole('dialog').last();
  if (t.size === 'phone') await (await recorded('next-phone.mjs')).allow(sheet, hold, new Set());
  await hold.click({ delay: 1200 });
}
/** Says an order in one line in Search, reads the review and holds. */
export async function bySentence(t, words) {
  await t.ask(words);
  if (t.size === 'phone') await t.page.getByRole('button', { name: 'Review', exact: true }).last().tap();
  else await t.page.keyboard.press('Enter');
  await holds(t);
}
/** The exchange has the order, and its answer never comes back to the page. `of`: another call whose answer is lost; `sent` hears the status it had. */
export async function losesTheAnswer(t, sent, work, of = '*/api/v1/venue/submit*') {
  const cdp = await t.ctx.newCDPSession(t.page);
  let lost = 0;
  cdp.on('Fetch.requestPaused', async ({ requestId, responseStatusCode }) => {
    const drop = !lost && (await sent(responseStatusCode).catch(() => false));
    if (drop) lost++;
    await cdp
      .send(drop ? 'Fetch.failRequest' : 'Fetch.continueRequest', { requestId, ...(drop && { errorReason: 'ConnectionReset' }) })
      .catch(() => {});
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: of, requestStage: 'Response' }] });
  const said = await work().then(() => 'the page took it as answered', why);
  await cdp.detach();
  if (!lost) fail(`no answer was lost: ${said}`);
}

/** What they see, sharp when somebody opens it: the phone draws three dots for each of its own, and the laptop gets two here. */
async function picture(t, name) {
  if (t.size === 'phone') return t.snap(name);
  const { width, height } = kit.SIZES.laptop.viewport;
  await t.page.mouse.move(width / 2, height - 10);
  await wait(600);
  const cdp = await t.ctx.newCDPSession(t.page);
  const clip = { x: 0, y: 0, width, height, scale: 2 };
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 75, clip });
  await cdp.detach();
  writeFileSync(path.join(here.out, `laptop-${name}.webp`), Buffer.from(data, 'base64'));
  return `laptop-${name}.webp`;
}

/** Walks one part of the day. Every row goes on from the one before, and a broken one doesn't stop the next. */
export async function day(name, { home, elsewhere, user, print }) {
  const { default: rows } = await import(`./day/${name}.mjs`);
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
    const taken = {};
    // A picture that fails is no fault of the row.
    const proof = async (t, room) => {
      try {
        if (room) await visit(t, room);
        taken[t.size] = await picture(t, `day-${row}`);
      } catch (e) {
        print(`no picture of ${row} on the ${t.size}: ${why(e)}`);
      }
    };
    await walk({ lt, ph, part, proof, elsewhere, print, user, ...person(user, lt, ph) }).catch((e) =>
      parts.push({ what: row, state: 'broken', why: why(e) }),
    );
    for (const t of [lt, ph]) if (!taken[t.size]) await proof(t);
    const pictures = [taken.laptop, taken.phone].filter(Boolean);
    done.push({ row, parts, pictures, seconds: Math.round((performance.now() - began) / 1000) });
    for (const { what, state, why: said } of parts) print(`${state} | ${row} | ${what}${said ? ` | ${said}` : ''}`);
  }
  return done;
}
