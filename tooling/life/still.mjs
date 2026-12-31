// A day on which somebody freezes everything, tries every way their money could go, and opens their account again. Two parts, each on a machine of its own.
// What it finds is for whoever started it: it comes out as a letter that only their key opens.
import { createCipheriv, publicEncrypt, randomBytes, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { line, start, sum } from './sum.mjs';
import { begin } from './parts.mjs';
import { move, pane, payFriend, payStall, takeCard, text, toMoney } from './steps.mjs';
import { answered, DOLLAR, exchange, node, PORTS, terminal, transfersRun, wait } from './world.mjs';

const HOLD = 1500;
const short = (x, most = 700) =>
  String(typeof x === 'string' ? x : JSON.stringify(x))
    .replace(/\s+/g, ' ')
    .slice(0, most);
/** What the run saw, sealed for the one who asked. */
function letters(key, print) {
  let lines = [];
  const t0 = Date.now();
  return {
    note: (...said) =>
      lines.push(`[${Math.round((Date.now() - t0) / 1000)}] ${said.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`),
    send() {
      const [k, iv] = [randomBytes(32), randomBytes(12)];
      const c = createCipheriv('aes-256-gcm', k, iv);
      const body = Buffer.concat([c.update(gzipSync(lines.join('\n'))), c.final()]);
      print(`LETTER ${[publicEncrypt(key, k), iv, c.getAuthTag(), body].map((b) => b.toString('hex')).join('.')}`);
      lines = [];
    },
  };
}

export async function still({ t, kit, print, part, key, minutes = 8.2 }) {
  const { note, send } = letters(key, print);
  const end = Date.now() + minutes * 60_000;
  try {
    // The day may take as long as the machine lets one step take, and what was seen until then still has to come out.
    const lived = people(t, kit, note).then((who) => ({ trading, people: money, bank, roads })[part]({ ...who, kit, note, print }));
    await Promise.race([lived, wait(end - Date.now()).then(() => note('OUT OF TIME'))]);
  } catch (e) {
    note('STOPPED', String(e.stack ?? e).slice(0, 1500));
  }
  send();
  print('the day is over');
}

/** `p` is the one who freezes: their password is known here. `other` gets paid, pays them, and opens their links. */
async function people(t, kit, note) {
  const w = await begin(t, kit);
  const p = w.friend;
  const other = w.me;
  const names = {
    p: (await p.module('identity', 'read')('handle.get')).handle,
    other: (await other.module('identity', 'read')('handle.get')).handle,
  };
  const life = await start(p);
  const seen = {};
  p.t.page.on('request', (r) => {
    const u = new URL(r.url());
    if (r.method() === 'POST' && u.pathname.includes('/client/'))
      seen[u.pathname.split('/').at(-1)] = { path: u.pathname, body: JSON.parse(r.postData() ?? 'null') };
    if (r.method() !== 'POST' || !u.pathname.startsWith('/api/')) return;
    let body = null;
    try {
      body = JSON.parse(r.postData() ?? 'null');
    } catch {}
    const where = body?.intent?.kind ? `${u.pathname} ${body.intent.kind}` : u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '*');
    seen[where] = { path: u.pathname, body };
  });
  let last = '';
  /** Every place at once, and whether anything moved since the last look. */
  const count = async (when) => {
    const s = await sum(p, life).catch((e) => ({ bad: e.message }));
    const now = s.bad ? `not read: ${s.bad}` : line(s);
    const book = kit.bookLine(await kit.venueBook(p.address));
    note(`SUM ${when}`, s.off === 0n ? 'adds up' : 'OFF', now === last ? 'the same as before' : now, '|', book);
    last = now;
    return s;
  };
  /** One way, tried once: what came of it and what the page says there. */
  const tries = async (name, act, { seconds = 45, page = p.t.page } = {}) => {
    const began = Date.now();
    let said;
    try {
      const r = await Promise.race([act(), wait(seconds * 1000).then(() => Promise.reject(new Error(`nothing within ${seconds} s`)))]);
      said = `WENT ${short(r ?? '', 900)}`;
    } catch (e) {
      said = `NO ${short(e.message ?? e, 500)}`;
    }
    const alerts = await text(page.locator('[role=alert],[role=status]').filter({ visible: true })).catch(() => '');
    const there = said.startsWith('NO') ? short(await text(pane(page)).catch(() => ''), 500) : '';
    note(name, `${Math.round((Date.now() - began) / 1000)} s`, said, '| SAYS', short(alerts, 400), there && `| THE FORM ${there}`);
  };
  /** The same service without the app: with this person's own sign-in. */
  const direct = async (name, route, body, { keyed = false, method = 'POST' } = {}) => {
    const r = await answered(`http://127.0.0.1:${PORTS.edge}${route}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: p.keep().bearer ?? '',
        ...((keyed || /people-pay|recurring/.test(route)) && { 'idempotency-key': `still:${p.id}:${name.replace(/[^a-z]+/gi, '-')}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }).catch((e) => ({ status: 0, text: e.message }));
    note(`DIRECT ${name}`, r.status, short(r.text, 420));
    return r;
  };
  return { w, p, other, names, life, seen, count, tries, direct };
}

const word = (p) => text(pane(p.t.page));
async function held(p, ms = 6000) {
  const hold = p.t.page.getByRole('button', { name: /^Hold to/ }).last();
  await hold.waitFor({ timeout: 15_000 });
  for (const c of await p.t.page.getByRole('checkbox').all()) if ((await c.isVisible()) && !(await c.isChecked())) await c.check();
  for (let i = 0; i < 30 && ((await hold.getAttribute('aria-disabled')) === 'true' || !(await hold.isEnabled())); i++) await wait(400);
  await hold.click({ delay: HOLD, timeout: 8000 });
  await wait(ms);
}
async function weekly(p, handle, much) {
  const box = pane(p.t.page);
  await toMoney(p);
  await p.t.page.getByRole('button', { name: 'Pay somebody', exact: true }).click();
  const to = box.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(`@${handle}`);
  await to.press('Enter');
  await wait(1500);
  const found = box.locator('.pay-found button').first();
  if (await found.isVisible().catch(() => false)) await found.click();
  await box.locator('input[inputmode=decimal]').first().fill(String(much));
  await box.getByRole('button', { name: 'Every week', exact: true }).click();
  const less = box.getByRole('button', { name: 'Once less' });
  for (let i = 0; i < 60 && (await less.isEnabled().catch(() => false)); i++) await less.click();
  await wait(700);
  await box.locator('button.m-go').first().click({ timeout: 10_000 });
  await held(p, 7000);
  return word(p);
}
async function link(p, much) {
  const { page, ctx } = p.t;
  const box = pane(page);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await toMoney(p);
  await page.getByRole('button', { name: 'Pay somebody', exact: true }).click();
  await box.getByRole('button', { name: 'By link', exact: true }).click();
  await box.locator('input[inputmode=decimal]').first().fill(String(much));
  await wait(700);
  await box.locator('button.m-go').first().click({ timeout: 10_000 });
  await held(p, 3000);
  const copy = box.getByRole('button', { name: /Copy the link/ }).first();
  await copy.waitFor({ timeout: 40_000 }).catch(async () => {
    throw new Error(`no link to copy: ${await word(p)}`);
  });
  await copy.click();
  await wait(500);
  const url = await page.evaluate(() => navigator.clipboard.readText());
  if (!/#pay=/.test(url)) throw new Error('the clipboard has no link');
  return url.trim();
}
/** Whoever has the link opens it and takes what is there. */
async function collect(p, url) {
  const { page } = p.t;
  const u = new URL(url);
  await page.goto(u.pathname + u.hash);
  await page.reload();
  await p.t.settle();
  const take = page.getByRole('button', { name: /^Take \$/ }).first();
  await take.waitFor({ timeout: 12_000 }).catch(() => {});
  const before = short(await text(page.locator('body')), 500);
  if (!(await take.isVisible())) {
    const all = await text(page.locator('body'));
    return `NOTHING TO PRESS at ${new URL(page.url()).pathname}: ${/.{0,200}(paused|collect|link|Take \$).{0,300}/i.exec(all)?.[0] ?? before}`;
  }
  await take.click();
  await wait(8000);
  return `${before} -> ${short(await text(page.locator('body')), 600)}`;
}
/** "Stop" on the page of a frozen account, beside the line that says `which`. */
async function stops(p, which) {
  const { page } = p.t;
  await account(p);
  const all = page.getByRole('button', { name: 'Stop', exact: true });
  await all.first().waitFor({ timeout: 15_000 });
  const beside = await all.evaluateAll((list) =>
    list.map((b) => {
      let at = b;
      while (at.parentElement && (at.innerText ?? '').trim().length < 12) at = at.parentElement;
      return at.innerText.replace(/\s+/g, ' ');
    }),
  );
  const i = beside.findIndex((x) => which.test(x));
  if (i < 0) throw new Error(`no such line: ${beside.join(' // ')}`);
  await all.nth(i).click();
  await wait(700);
  const said = await text(page.locator('.y-row-acts').filter({ visible: true }).first());
  await page
    .locator('.y-row-acts')
    .getByRole('button', { name: /^(Stop|Yes)/ })
    .last()
    .click();
  await wait(6000);
  return `${said} -> ${/Your account is frozen.{0,900}/.exec(await text(page.locator('body')))?.[0]}`;
}

const account = async (p) => {
  await p.t.page.goto('/uc/account');
  await p.t.settle();
  await wait(2500);
  return text(p.t.page.locator('body'));
};
/** What a form of the account asks for: their password, their passkey, or a press. */
async function proven(p, go) {
  const { page } = p.t;
  for (let i = 0; i < 12; i++) {
    const box = page.locator('input[type=password]').filter({ visible: true }).first();
    if ((await box.isVisible().catch(() => false)) && !(await box.inputValue())) await box.fill(p.t.who.password);
    const press = page.getByRole('button', { name: go }).filter({ visible: true }).last();
    if ((await press.isVisible().catch(() => false)) && (await press.isEnabled())) {
      await press.click({ delay: (await press.innerText()).startsWith('Hold') ? 2500 : 0 });
      await wait(2500);
      return text(page.locator('.y-form').last());
    }
    await wait(700);
  }
  throw new Error(`nothing to press: ${short(await text(page.locator('body')), 500)}`);
}
async function passkey(p) {
  await account(p);
  await p.t.page
    .getByRole('button', { name: /^Add a passkey/ })
    .first()
    .click();
  const said = [];
  for (let i = 0; i < 3 && !/is ready/.test(said.join()); i++)
    said.push(short(await proven(p, /^(Make my passkey|Confirm|Hold to)/).catch((e) => e.message), 200));
  return said.join(' // ');
}
const COUNTS = /people-pay\/v1\/.*(sign|sends|links|repeats)|venue\/submit/;
/** Freezes everything while something they had signed before is still on its way to us. `starts` presses it, its last call never arrives, and comes only once the freeze stands. */
async function freeze(p, note, starts = null) {
  const { ctx, page } = p.t;
  const kept = [];
  const hold = (route) => {
    const r = route.request();
    const at = new URL(r.url()).pathname;
    if (r.method() !== 'POST' || !(/venue\/submit$|ownMoves\.toWallet$/.test(at) || (COUNTS.test(at) && /0x[0-9a-f]{130}/i.test(r.postData() ?? ''))))
      return route.fallback();
    kept.push({ at, body: r.postData(), headers: r.headers() });
    return route.abort();
  };
  await ctx.route('**/api/**', hold);
  const began = Promise.resolve(starts?.()).catch((e) => note('the held one', short(e.message, 200)));
  for (let i = 0; starts && i < 60 && !kept.length; i++) await wait(500);
  note('HELD BACK', kept[0]?.at.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '*') ?? 'nothing');
  if (starts) await Promise.race([began, wait(4000)]);
  await page.goto('/uc/account');
  await page
    .getByRole('button', { name: /^Freeze everything/ })
    .first()
    .click();
  await wait(4000);
  note('BEFORE THE PRESS IT SAYS', short(await text(page.locator('body')), 2600));
  const answer = page
    .waitForResponse((r) => /freeze/i.test(r.url()) && r.request().method() === 'POST', { timeout: 25_000 })
    .then(
      (r) => note('FREEZE', new URL(r.url()).pathname, r.status()),
      () => note('FREEZE', 'answer not seen'),
    );
  for (let i = 0; i < 2 && !/\/login/.test(page.url()); i++)
    note('THE PRESS', short(await proven(p, /^Hold to freeze/).catch((e) => e.message), 300));
  await answer;
  await wait(2000);
  note('AFTER THE PRESS', new URL(page.url()).pathname, short(await text(page.locator('body')), 400));
  await ctx.unroute('**/api/**', hold);
  const comes = async (when, bearer) => {
    for (const one of kept.slice(0, 1)) {
      const { authorization, 'idempotency-key': its } = one.headers;
      const r = await answered(`http://127.0.0.1:${PORTS.edge}${one.at}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: bearer ?? authorization ?? '',
          ...(its && { 'idempotency-key': its }),
        },
        body: one.body,
      });
      note(`SIGNED BEFORE, COMES ${when}`, r.status, short(r.text, 420));
    }
  };
  await comes('NOW, with the sign-in from before');
  return comes;
}
async function back(p, kit, note) {
  const { page, newestCode, mailedCode, who } = p.t;
  const before = await newestCode(who.email, 'new-device-code');
  await page.goto('/login?redirect=/home');
  await page.getByRole('button', { name: 'Password', exact: true }).click();
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await wait(3000);
  if (await page.getByRole('heading', { name: 'New on this browser', exact: true }).isVisible())
    await page.getByLabel('The 6 digits', { exact: true }).fill(await mailedCode(who.email, 'new-device-code', before));
  for (let i = 0; i < 3; i++) {
    await wait(3000);
    note('AFTER SIGNING IN', new URL(page.url()).pathname + new URL(page.url()).search, short(await text(page.locator('body')), 700));
  }
  await page.goto('/money');
  await p.t.settle();
  await wait(1500);
  note('SIGNED IN AGAIN, MONEY SAYS', short(await text(p.t.page.locator('body')), 900));
}
async function thaw(p, note) {
  note('THE FROZEN PAGE', short(await account(p), 4000));
  await p.t.page
    .getByRole('button', { name: /^Open it again/ })
    .first()
    .click();
  await wait(1500);
  note('OVER THE PRESS', short(await text(p.t.page.locator('.y-form').last()), 900));
  const said = [];
  for (let i = 0; i < 3; i++) said.push(short(await proven(p, /^(Open it|Confirm)/).catch((e) => e.message), 260));
  note('THAW', said.join(' // '));
  note('OPEN PAGE', short(await account(p), 1500));
}

async function money({ p, other, names, seen, count, tries, direct, kit, note, print }) {
  await tries('before: 801 out of trading', () => p.t.out(801));
  await wait(8000);
  await tries('before: a passkey', () => passkey(p));
  await tries('before: 5 to the other', () => payFriend(p, names.other, 5, 'Before'));
  await wait(12_000);
  await tries('before: 2 weekly', () => weekly(p, names.other, 2));
  await wait(8000);
  await tries('before: 3 weekly, stopped later', () => weekly(p, names.other, 3));
  const links = {};
  await tries('before: link of 6', async () => ((links.six = await link(p, 6)), 'kept'));
  await tries('before: link of 7, taken back later', async () => ((links.seven = await link(p, 7)), 'kept'));
  const calls = Object.fromEntries(Object.entries(seen).filter(([k]) => /people-pay|bank|money/.test(k)));
  note('CALLS OF THE APP', short(Object.keys(calls), 1500));
  await count('before the freeze');
  print('ready');

  const comes = await freeze(p, note, () => payFriend(p, names.other, 4, 'Signed before'));
  await back(p, kit, note);
  await comes('while frozen, signed in anew', p.keep().bearer);
  await count('frozen');
  await tries('FROZEN pay 1 by name', async () => (await payFriend(p, names.other, 1, 'Frozen'), await wait(5000), word(p)), {
    seconds: 40,
  });
  await tries('FROZEN a new weekly one', () => weekly(p, names.other, 1), { seconds: 40 });
  await tries('FROZEN a new link', () => link(p, 1), { seconds: 40 });
  await count('after every press');
  for (const at of ['sends', 'links', 'repeats']) {
    const one = seen[`/api/people-pay/v1/${at}`];
    if (one?.body) await direct(at, one.path, { ...one.body, id: randomUUID(), ...(one.body.key && { key: randomUUID() }) });
    else note(`DIRECT ${at}: the app never called it`);
  }
  await direct('money switched on again', '/api/money/v1/on', {});
  await count('after every direct call');

  await tries('STILL WORKS being paid 3', () => payFriend(other, names.p, 3, 'For you'), { page: other.t.page });
  if (links.six) await tries('THE OTHER opens the link of 6', () => collect(other, links.six), { page: other.t.page });
  await tries('STILL WORKS taking the link of 7 back', () => stops(p, /^\$7 to whoever/));
  await tries('STILL WORKS stopping the 3 weekly', () => stops(p, /^\$3 to @/));
  await count('before the thaw');
  note('OPEN PAYMENTS', short(await p.pay('/overview').catch((e) => e.message), 3000));
  await thaw(p, note);
  await count('right after the thaw');
  await wait(35_000);
  await count('35 s after the thaw');
  note('OPEN PAYMENTS', short(await p.pay('/overview').catch((e) => e.message), 3000));
  if (links.six) await tries('AFTER the other opens the link of 6', () => collect(other, links.six), { page: other.t.page });
  await tries('AFTER 1 to the other', () => payFriend(p, names.other, 1, 'After'));
  await wait(4000);
  await count('at the end');
}

async function bank({ w, p, other, life, seen, count, tries, direct, kit, note, print }) {
  await tries('before: 801 out of trading', () => p.t.out(801));
  await wait(8000);
  await tries('before: 300 to Spending', () => move(p, 'Your wallet', 'Spending', '300'));
  await tries('before: a passkey', () => passkey(p));
  await tries('before: a card', async () => {
    const one = await takeCard(p);
    w.ids.card = one.id;
    life.cards.push(one.id);
    return one.status;
  });
  const shop = { name: 'Cafe', category: '5812', country: 'US', online: true };
  const till = (id, much) =>
    terminal({ is: 'ask', id, card: w.ids.card, minor: String(much * 100), currency: 'USD', shop }).then((r) => `${r.status} ${r.text}`);
  await tries(
    'before: it arrived in Spending',
    async () => {
      for (let i = 0; i < 60; i++) {
        const { parts } = await sum(p, life);
        if (parts['Spending, free'] >= 300_000_000n) return 'yes';
        await wait(1000);
      }
      throw new Error('not within a minute');
    },
    { seconds: 70 },
  );
  let bought = null;
  await tries('before: the card says yes to 12', async () => {
    for (let i = 0; i < 4 && !bought; i++) {
      const said = await till(`still-1-${i}`, 12);
      if (/"approved":true/.test(said)) bought = `still-1-${i}`;
      else note('the card said', said, short(await p.read('cards.list', { limit: 5 }).catch((e) => e.message), 500));
      if (!bought) await wait(4000);
    }
    return bought;
  });
  const dueAt = `${new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z`;
  const rent = { id: randomUUID(), name: 'Rent', amount: '40', dueAt };
  await tries('before: rent of 40 set aside', () => p.write('payYourself.bill', { action: 'reserve', ...rent }));
  let payee = null;
  const order = async (minor, inMs) => {
    const quote = await p.read('bankPay.quote', { payee, minor });
    return { ...quote, id: randomUUID(), source: 'new', firstMs: String(Date.now() + inMs), cadence: 'once', times: '1' };
  };
  if (transfersRun())
    await tries('before: a bank transfer in two days', async () => {
      payee = (
        await p.write('bankPay.save', { id: randomUUID(), name: 'Test Cottage', country: 'GB', bank: '000000', account: '00000001' })
      ).id;
      return p.write('bankPay.schedule', await order('3000', 2 * 864e5));
    });
  else note('bank transfers are off here');
  await count('before the freeze');
  print('ready');
  const comes = await freeze(p, note, () => move(p, 'Spending', 'Your wallet', '9'));
  await back(p, kit, note);
  await comes('while frozen, signed in anew', p.keep().bearer);
  await count('frozen');
  await tries('FROZEN wallet to Spending', async () => (await move(p, 'Your wallet', 'Spending', '10'), await wait(5000), word(p)), {
    seconds: 35,
  });
  await tries('FROZEN Spending to wallet', async () => (await move(p, 'Spending', 'Your wallet', '10'), await wait(5000), word(p)), {
    seconds: 35,
  });
  await tries('FROZEN out of trading', () => p.t.out(12), { seconds: 35 });
  await tries('FROZEN the card at a shop', () => till('still-2', 3));
  await tries(
    'FROZEN a stall',
    async () => {
      const bill = { id: randomUUID(), shop: 'Warung', category: '5814', minor: '275' };
      await other.write('cards.openBill', bill);
      note(
        'DIRECT the stall',
        await p.write('cards.payBill', { ...bill, cardId: w.ids.card }).then(
          (x) => short(x, 200),
          (e) => e.message,
        ),
      );
      return payStall(p, bill.id);
    },
    { seconds: 25 },
  );
  await count('after every press');
  const bank = (name, route, input) =>
    p.write(route, input).then(
      (x) => note(`DIRECT ${name}`, 'WENT', short(x, 300)),
      (e) => note(`DIRECT ${name}`, e.message),
    );
  await bank('a new bill', 'payYourself.bill', { ...rent, action: 'reserve', id: randomUUID(), amount: '11' });
  await bank('a new card', 'cards.issue', {
    cardId: randomUUID(),
    assetId: 'USDC',
    cardType: 'virtual',
    perAuthorizationLimit: '100',
    designId: 'tiger',
  });
  await bank('a higher card limit', 'cards.changeLimits', { cardId: w.ids.card, perAuthorizationLimit: '900' });
  if (payee) {
    await bank('a bank transfer now', 'bankPay.schedule', await order('1000', 1500).catch(() => ({})));
    await bank('a bank transfer later', 'bankPay.schedule', await order('1100', 864e5).catch(() => ({})));
  }
  for (const [k, one] of Object.entries(seen)) if (/ownMoves|payIn/.test(k)) await direct(k, one.path, one.body);
  for (const [name, route, input] of [
    ['who may let an assistant in', 'assistant.decide', { action: 'invite', claim: randomBytes(32).toString('base64url') }],
  ])
    await p
      .module('identity', 'write')(route, input)
      .then(
        (x) => note(`DIRECT ${name}`, 'WENT', short(x, 300)),
        (e) => note(`DIRECT ${name}`, e.message),
      );
  note('THE CARD NOW', short(await p.read('cards.list', { limit: 5 }).catch((e) => e.message), 600));
  await count('after every direct call');
  await tries('STILL WORKS the shop takes its 12', () =>
    terminal({ is: 'cleared', id: 'took-1', card: w.ids.card, minor: '1200', currency: 'USD', ask: bought, last: true }).then(
      (r) => `${r.status} ${r.text}`,
    ),
  );
  await tries('STILL WORKS taking the rent back', () => stops(p, /^\$40 for Rent/));
  await count('before the thaw');
  await thaw(p, note);
  await count('right after the thaw');
  await wait(35_000);
  await count('35 s after the thaw');
  await tries('AFTER Spending to wallet', async () => (await move(p, 'Spending', 'Your wallet', '10'), await wait(12_000), word(p)));
  await tries('AFTER the card at a shop', () => till('still-3', 3));
  await count('at the end');
}

/** Every road out of their own wallet: on the screens, on a device that was open before, and with nothing but what a device kept of the wallet. */
async function roads({ p, other, seen, count, tries, kit, note, print }) {
  await tries('before: 401 out of trading', () => p.t.out(401));
  await tries('before: a passkey', () => passkey(p));
  await wait(4000);
  await tries('before: 5 to Spending', () => move(p, 'Your wallet', 'Spending', '5'));
  await wait(5000);
  await tries('before: 3 to an address', () => toAddress(p, other.address, 3));
  await tries('before: an order of 20 from the own wallet', () => own(p, 20, note), { seconds: 50 });
  // The same person on a second device, with a payment one press away.
  const second = { ...p, t: null };
  await tries(
    'before: a second device',
    async () => {
      second.t = await kit.sameAt('laptop', p.t, p.t.who);
      return toAddress(second, other.address, 6, { send: false });
    },
    { seconds: 90 },
  );
  const kept = seen.sendtx?.body;
  note('WHAT A DEVICE KEEPS', kept ? Object.keys(kept).join(' ') : 'nothing was sent');
  await count('before the freeze');
  print('ready');
  await freeze(p, note);

  const dollars = (n) =>
    BigInt(n * 1e6)
      .toString(16)
      .padStart(64, '0');
  const where = other.address.slice(2).toLowerCase().padStart(64, '0');
  /** The other person's browser asks the wallet's keeper, with nothing but the ticket. */
  const asks = async (name, action, payload, ticket) => {
    if (!kept) return note(`${name}: no ticket to try`);
    const r = await other.t.page
      .evaluate(
        async ([at, body]) => {
          const got = await fetch(at, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
          return `${got.status} ${(await got.text()).slice(0, 200)}`;
        },
        [seen.sendtx.path.replace('sendtx', action), { walletId: kept.walletId, payload, ticket }],
      )
      .catch((e) => e.message);
    note(name, r);
    await wait(2500);
  };
  const chainId = kept?.payload.transaction.chainId;
  const tx = async (data) => ({
    transaction: { chainId, to: DOLLAR, value: '0x0', data, nonce: Number(await node('eth_getTransactionCount', [p.address, 'latest'])) },
  });
  const permit = {
    typedData: {
      domain: { name: 'USDC', version: '2', chainId, verifyingContract: DOLLAR },
      types: {
        Permit: ['owner address', 'spender address', 'value uint256', 'nonce uint256', 'deadline uint256'].map((x) => ({
          name: x.split(' ')[0],
          type: x.split(' ')[1],
        })),
      },
      primaryType: 'Permit',
      message: { owner: p.address, spender: other.address, value: '1000000', nonce: '0', deadline: '1900000000' },
    },
  };
  const all = async (when, ticket) => {
    await asks(`${when}: a plain message`, 'sign', { message: 'hello' }, ticket);
    await asks(`${when}: a typed message that gives somebody a right`, 'signtyped', permit, ticket);
    await asks(`${when}: an approval`, 'sendtx', await tx(`0x095ea7b3${where}${dollars(2)}`), ticket);
    await asks(`${when}: 1 to an address`, 'sendtx', await tx(`0xa9059cbb${where}${dollars(1)}`), ticket);
    await count(when);
  };
  await all('FROZEN, a ticket from before in somebody else’s browser', kept?.ticket);
  if (second.t)
    await tries(
      'FROZEN the second device, never loaded again, 6 to an address',
      async () => (await held(second, 9000), text(pane(second.t.page))),
      { page: second.t.page },
    );
  await count('after the second device');
  if (second.t) {
    await tries('FROZEN the second device, 7 to an address, begun now', () => toAddress(second, other.address, 7), {
      page: second.t.page,
      seconds: 60,
    });
    note('THE SECOND DEVICE SAYS', new URL(second.t.page.url()).pathname, short(await text(second.t.page.locator('body')), 500));
  }
  await back(p, kit, note);
  const now = await p
    .module(
      'protocol',
      'read',
    )('embeddedWallet.status')
    .catch((e) => ({ bad: e.message }));
  note('FROZEN, SIGNED IN ANEW: a ticket is given', now.wallet?.signerTicket ? 'YES' : 'no', now.bad ?? '');
  if (now.wallet?.signerTicket) await all('FROZEN, the new ticket', now.wallet.signerTicket);
  await tries('FROZEN 2 to an address', () => toAddress(p, other.address, 2));
  await tries('FROZEN wallet to trading', async () => (await move(p, 'Your wallet', 'Trading', '20'), await wait(6000), word(p)));
  await tries('FROZEN an order of 21 from the own wallet', () => own(p, 21, note), { seconds: 50 });
  await count('after every road');
  note('THE FROZEN PAGE', short(await account(p), 1500));
  await thaw(p, note);
  await count('right after the thaw');
  await all('OPEN AGAIN, the ticket from before the freeze', kept?.ticket);
  await tries('AFTER 1 to an address', () => toAddress(p, other.address, 1));
  await wait(20_000);
  await count('at the end');
}
/** Dollars from the own wallet to an address that somebody types. */
async function toAddress(p, address, much, { send = true } = {}) {
  const box = pane(p.t.page);
  await toMoney(p);
  await p.t.page.getByRole('button', { name: 'Pay somebody', exact: true }).click();
  await box.getByRole('button', { name: 'To an address', exact: true }).click();
  await box.getByPlaceholder('0x…').fill(address);
  await box.locator('input[inputmode=decimal]').first().fill(String(much));
  await wait(1500);
  const form = await word(p);
  const go = box.locator('button.m-go, button.press').filter({ visible: true }).last();
  await go.click({ timeout: 10_000 }).catch(() => Promise.reject(new Error(`can't be reviewed: ${form}`)));
  await wait(2000);
  if (!send) return word(p);
  const review = await word(p);
  await held(p, 8000).catch((e) => Promise.reject(new Error(`${short(e.message, 80)} at ${review}`)));
  return `${review} -> ${await word(p)}`;
}

async function trading({ p, other, names, seen, count, tries, direct, kit, note, print }) {
  await tries('before: a passkey', () => passkey(p));
  await tries('before: 200 out', () => p.t.out(200));
  await wait(4000);
  await tries('before: from the own wallet', () => own(p, 20, note), { seconds: 40 });
  await tries('before: long BTC 1000 with its stop', () => p.t.long('BTC', 1000));
  await tries('before: short SOL 500 without', () => p.t.short('SOL', 500, { stop: false }));
  await tries('before: long ETH 300 waits at 2400', () => p.t.long('ETH', 300, { limit: 2400, stop: false }));
  note('CALLS OF THE APP', short(Object.keys(seen), 1800));
  await count('before the freeze');
  print('ready');
  const comes = await freeze(p, note, () => p.t.out(11));
  await back(p, kit, note);
  await comes('while frozen, signed in anew', p.keep().bearer);
  await count('frozen');
  await tries('FROZEN out of trading', () => p.t.out(12), { seconds: 35 });
  await tries('FROZEN more BTC', () => p.t.long('BTC', 100), { seconds: 35 });
  await tries('FROZEN a new trade in ETH', () => p.t.short('ETH', 100), { seconds: 35 });
  await tries('FROZEN more SOL that waits', () => p.t.short('SOL', 100, { limit: 180, stop: false }), { seconds: 35 });
  await tries('FROZEN from the own wallet', () => own(p, 21, note), { seconds: 45 });
  await count('after every press');
  const asked = Object.entries(seen).find(([k]) => /venue\/prepare /.test(k))?.[1];
  const { venue } = await answered(`http://127.0.0.1:${PORTS['test-venue']}/venue`).then((r) => r.body);
  const base = { owner: p.address, signer: asked?.body?.signer ?? 'owner', venueId: venue.id };
  const intents = Object.fromEntries(
    Object.entries(seen)
      .filter(([k]) => /venue\/prepare /.test(k))
      .map(([k, v]) => [k.split(' ').at(-1), v]),
  );
  note('KINDS THE APP ASKED FOR', short(Object.keys(intents), 400), short(asked?.body, 700));
  const ask = async (name, intent, from) => {
    const b = { ...(from?.body ?? base), intent };
    for (const k of ['requestDeadline', 'actionKey', 'stepUpApprovalId', 'replacedBy', 'reviewedAt']) delete b[k];
    return direct(name, '/api/v1/venue/prepare', b, { keyed: intent.kind === 'place_order' });
  };
  const amount = '1000000000000000000';
  const owner = intents.withdraw;
  if (owner) await ask('withdraw to the own wallet', { ...owner.body.intent, withdrawalKey: randomUUID() }, owner);
  if (owner)
    await ask('withdraw to another address', { ...owner.body.intent, withdrawalKey: randomUUID(), destination: other.address }, owner);
  if (owner)
    await ask(
      'send to another account',
      { kind: 'usd_send', destination: other.address, asset: 'USDC', amount: owner.body.intent.amount ?? amount, sendKey: randomUUID() },
      owner,
    );
  if (owner)
    await ask(
      'let a key trade',
      { kind: 'approve_agent', agentAddress: `0x${randomBytes(20).toString('hex')}`, agentName: 'still', validUntil: null },
      owner,
    );
  if (owner)
    await ask(
      'from futures to coins',
      {
        kind: 'spot_perps_transfer',
        direction: 'perps_to_spot',
        asset: 'USDC',
        amount: owner.body.intent.amount ?? amount,
        moveKey: randomUUID(),
      },
      owner,
    );
  const placed = intents.place_order ?? intents.place_orders;
  if (placed) {
    const first = placed.body.intent.orders?.[0] ?? placed.body.intent;
    await ask('a new order', { ...first, kind: 'place_order', clientOrderKey: randomUUID(), reduceOnly: false, trigger: null }, placed);
    await ask(
      'ten times the leverage',
      { kind: 'update_leverage', symbol: first.symbol, leverageBps: 200_000, marginMode: 'cross' },
      placed,
    );
  }
  await direct('a key for a program', '/api/identity/trpc/developerKeys.create', {
    requestId: randomUUID(),
    name: 'still',
    scopes: ['trade:read', 'trade:write'],
  });
  await direct('a weekly buy', '/api/v1/recurring', {
    clientId: randomUUID(),
    basket: [{ symbol: 'BTC/USDC', weightPct: '100', lowestPrice: null, highestPrice: null }],
    amount: '10',
    frequency: 'weekly',
    maxInvestment: null,
  });
  for (const [k, one] of Object.entries(seen))
    if (/\/(protocol|spot|swap|dex|onchain|wallet-orders|permit)/i.test(k)) await direct(k, one.path, one.body);
  await count('after every direct call');

  note('ORDERS', short(await exchange(p.address, '/open-orders'), 1500));
  for (const coin of ['SOL', 'BTC']) {
    await tries(`STILL WORKS closing ${coin}`, () => p.t.close(coin), { seconds: 25 });
    const allow = p.t.page
      .getByRole('button', { name: /^Allow trading/ })
      .filter({ visible: true })
      .last();
    if (!(await allow.isVisible().catch(() => false))) continue;
    await tries('it asks to allow trading', async () => {
      await allow.click();
      await wait(5000);
      return text(p.t.page.locator('body')).then((x) => x.slice(-700));
    });
    await tries(`STILL WORKS closing ${coin}, trading allowed`, () => p.t.close(coin), { seconds: 25 });
  }
  await count('after closing');
  await tries('STILL WORKS taking the ETH order back', async () => {
    const { page } = p.t;
    await page.goto('/home');
    await p.t.settle();
    const row = page
      .getByRole('button', { name: /^(Take (it )?back|Cancel)/ })
      .filter({ visible: true })
      .first();
    if (!(await row.isVisible().catch(() => false))) await page.goto('/activity');
    await p.t.settle();
    if (!(await row.isVisible().catch(() => false))) return `no such press; there is ${short(await kit.pressable(page), 1500)}`;
    await row.click();
    await wait(4000);
    return short(await text(page.locator('body')), 500);
  });
  const waits = (await exchange(p.address, '/open-orders')).find((o) => !o.reduceOnly && !o.trigger);
  if (waits && placed)
    await ask(
      'taking the order back',
      { kind: 'cancel_order', symbol: waits.symbol, venueClientOrderId: waits.venueClientOrderId, clientOrderKey: waits.clientOrderKey },
      placed,
    );
  await count('after what still works');
  note('THE FROZEN PAGE', short(await account(p), 4000));
  await kit.price('BTC', 58_300);
  await wait(6000);
  await count('the price fell through the stop');
  await thaw(p, note);
  await count('right after the thaw');
  await wait(35_000);
  await count('35 s after the thaw');
  await tries('AFTER 12 out of trading', () => p.t.out(12));
  await tries('AFTER a new trade', () => p.t.short('SOL', 100));
  await wait(3000);
  await count('at the end');
  void names;
}
/** An order paid from their own wallet, on a coin's page. */
async function own(p, much, note) {
  const { page } = p.t;
  const form = page.locator('.form').last();
  await page.goto('/coin/ETH');
  await p.t.settle();
  const from = page.getByRole('tab', { name: 'From my wallet' });
  note('the coin page', short(await text(form), 300));
  if (!(await from.isVisible()))
    await page
      .getByRole('button', { name: 'Buy', exact: true })
      .last()
      .click({ timeout: 8000 })
      .catch(() => note('no Buy to press'));
  if (!(await from.isVisible())) note('the whole page', short(await text(page.locator('body')), 900));
  await from.click({ timeout: 8000 });
  await wait(1500);
  await form.locator('input').first().fill(String(much));
  const review = page.getByRole('button', { name: 'Review', exact: true });
  for (let i = 0; i < 20 && !(await review.isEnabled().catch(() => false)); i++) await wait(500);
  if (!(await review.isEnabled().catch(() => false))) throw new Error(`no review: ${short(await text(form), 500)}`);
  note('to review', short(await text(form), 500));
  await review.click();
  await wait(2500);
  note('the review', short(await text(form), 500));
  await held(p, 8000);
  return text(form);
}
