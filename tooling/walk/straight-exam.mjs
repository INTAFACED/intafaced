/**
 * The exam of a payment partner (packages/pretend-rails/src/exam/questions.mjs), sat through the app: a guest holds the button in Pay, a shop looks at its
 * till, and what left the wallet is counted on the network each time. Only for the partner of straight.mjs, before anybody has paid a shop:
 *
 *   const partner = await kit.straight();
 *   await partner.sit({ t, user, print })                     all of them, about 12 minutes, so in parts: a step may take nine
 *   await partner.sit({ t, user, print, only: [1, 3, 9] })    these, by their numbers in the exam. 3, 2, 5, 16 and 17 go last, in this order: they move
 *                                                             the partner's clock
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as kit from './kit.mjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TIMED = 20;
const LAST = [3, 2, 5, 16, 17];
const must = (isSo, otherwise) => (isSo ? undefined : kit.fail(otherwise));

/** What a guest does and reads in Pay. */
export function guest({ t, user, partner }) {
  const { page } = t;
  const read = async () => (await kit.squash(page.locator('.py-till'))).replace('Simulated money. Not a real payment. ', '');
  const button = page.getByRole('button', { name: /^Hold to pay/ });
  const off = async () => (await button.isDisabled()) || (await button.getAttribute('aria-disabled')) === 'true';
  async function until(what, seconds = 60) {
    let now = '';
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await kit.wait(200)) {
      now = await read().catch(() => '');
      if (what.test(now)) return now;
    }
    return kit.fail(`never ${what} in ${seconds} s. It reads: ${now}`);
  }
  /** Opens a code as somebody without a camera does, and types the amount where it names none. */
  async function scan({ code, rupiah } = {}) {
    await page.goto(`${kit.PUBLIC}/my/pay/shop`);
    await page.locator('.py-tries .py-hit').first().waitFor();
    if (code) await page.getByPlaceholder('000201…').fill(code);
    else
      await page
        .getByRole('button', { name: /^Warung Dua/ })
        .first()
        .click();
    if (rupiah) await page.getByLabel('Amount in rupiah').fill(String(rupiah));
    await button.waitFor();
  }
  async function hold() {
    for (const end = Date.now() + 20_000; await off(); await kit.wait(200))
      if (Date.now() > end) kit.fail(`the hold stays off: ${await read()}`);
    const had = await partner.has(user);
    const known = (await partner.orders()).length;
    await button.click({ delay: 1800 });
    return {
      had,
      /** What has left the wallet since, in units. */
      less: async () => had - (await partner.has(user)),
      async order() {
        for (const end = Date.now() + 20_000; Date.now() < end; await kit.wait(100)) {
          const all = await partner.orders();
          if (all.length > known) return all[known];
        }
        return kit.fail(`the partner never heard of it: ${await read()}`);
      },
    };
  }
  return { page, read, until, scan, hold, off, pay: async (what) => (await scan(what), hold()) };
}

/** A shop beside them, with a till of its own. */
export async function shopkeeper() {
  const t = await kit.another('laptop', 'shop');
  const { page } = t;
  const read = () => kit.squash(page.locator('.till-box').first());
  await page.goto(`${kit.PUBLIC}/my/shop`);
  await page.getByLabel('Shop name').fill('Kopi Ubud');
  await page.getByLabel('Town').fill('Ubud');
  await page.getByRole('button', { name: 'Open the shop' }).click();
  return {
    t,
    read,
    async until(what, seconds = 90) {
      for (const end = Date.now() + seconds * 1000; Date.now() < end; await kit.wait(300)) if (what.test(await read())) return read();
      return kit.fail(`the till never says ${what} in ${seconds} s. It reads: ${await read()}`);
    },
    /** Of the sale that stands there. */
    async givesBack(rupiah) {
      await page.getByRole('button', { name: 'Give money back' }).click();
      await page.locator('.till-giveback input').first().fill(String(rupiah));
      await page.getByRole('button', { name: /^Hold to give back Rp/ }).click({ delay: 1800 });
    },
    /** A new sale, and the code that the guest scans. */
    async sells(rupiah) {
      await page.goto(`${kit.PUBLIC}/my/shop`);
      await page.locator('.till-form input').first().fill(String(rupiah));
      await page.getByRole('button', { name: /^Show code/ }).click();
      await page.getByText('Waiting for payment').waitFor();
      return codeOf(page);
    },
  };
}
const codeOf = async (page) => {
  const copy = page.getByRole('button', { name: 'Copy code' });
  await page.evaluate(() => {
    window.copied = null;
    navigator.clipboard.writeText = async (text) => void (window.copied = text);
  });
  await copy.click();
  return page.evaluate(() => window.copied);
};

/** Each by its number in the exam. It answers with what was seen, and fails with what was wrong. */
const sits = {
  async 1({ g, partner }) {
    await partner.hand('lose', 'submit');
    const one = await g.pay({ rupiah: 97_501 });
    await g.until(/\bPaid\b/, 90);
    const order = await one.order();
    must(order.came.length === 1 && (await one.less()) === BigInt(order.units), 'not paid exactly once');
    return `Found again, and ${order.units} units left the wallet once.`;
  },
  async 2({ g, partner }) {
    await partner.hand('lose', 'submit');
    const one = await g.pay({ rupiah: 64_203 });
    const order = await one.order();
    await g.until(/is with the partner|\bPaid\b/, 30);
    await partner.hand('clock', DAY);
    await g.until(/\bPaid\b/, 90);
    must((await one.less()) === BigInt(order.units), 'not paid exactly once');
    return 'The partner’s day changed in between, and it was paid once.';
  },
  async 3({ g, partner, t }) {
    const one = await g.pay({ rupiah: 41_007 });
    await g.until(/is with the partner/, 30);
    await partner.hand('silent', true);
    try {
      const says = await g.until(/Checking/, 60);
      await t.snap('exam-3-nobody-knows');
      must(/Don’t pay this again/.test(says) && !/Pay another way|paid another way/.test(says), `it reads: ${says}`);
      // The rest of the ten minutes pass at the partner.
      await partner.hand('clock', 10 * MINUTE);
      await kit.wait(8000);
      must(/Checking/.test(await g.read()), 'silence became an answer');
    } finally {
      await partner.hand('silent', false);
    }
    await g.until(/\bPaid\b/, 60);
    must((await one.less()) === BigInt((await one.order()).units), 'not paid exactly once');
    return '“Checking… Don’t pay this again” all the time, and “Paid” once it answered.';
  },
  async 4({ g }) {
    const one = await g.pay({ rupiah: 18_522 });
    await g.until(/\bPaid\b/, 60);
    const names = await g.page.locator('.py-till button').allInnerTexts();
    must(!names.some((name) => /cancel|stop|another way/i.test(name)), `it offers ${names.join(', ')}`);
    await kit.wait(5000);
    must(/\bPaid\b/.test(await g.read()) && (await one.less()) === BigInt((await one.order()).units), 'what is paid didn’t stay paid');
    return 'Nothing on the screen can stop it any more, and it stays paid.';
  },
  async 5({ g, partner, user, t }) {
    // Their wallet signs, and the signature never gets to us.
    const cut = (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback());
    await g.page.route('**/people-pay/v1/spends/**', cut);
    const one = await g.pay({ rupiah: 35_004 });
    const order = await one.order();
    await kit.wait(3000);
    await g.page.unroute('**/people-pay/v1/spends/**', cut);
    must((await one.less()) === 0n, 'something left the wallet');
    for (const end = Date.now() + 4 * MINUTE; (await partner.stage(order.ref)) !== 'cancelled'; await kit.wait(1000))
      if (Date.now() > end) kit.fail(`after four minutes it is still ${await partner.stage(order.ref)}`);
    await t.snap('exam-5-never-left');
    // And now its dollars come all the same.
    await partner.sends(user, order.to, order.units);
    await partner.hand('clock', DAY + MINUTE);
    const end = (await partner.orders()).find((each) => each.ref === order.ref);
    must(
      !['PAID', 'BUYING'].includes(end.state) && (await one.less()) === 0n,
      `it is ${end.state}, and ${await one.less()} units are missing`,
    );
    return 'It ended without any dollars. Those that came afterwards went back, and no shop was paid with them.';
  },
  async 6({ g, shop, partner, t }) {
    const s = await shop();
    await s.sells(97_500);
    const says = await s.read();
    await s.t.snap('exam-6-refunds-in-cash');
    must(/Refunds for this sale: cash only\./.test(says), `the till reads: ${says}`);
    await partner.hand('givesBack', true);
    try {
      const code = await s.sells(60_003);
      must(!/cash only/.test(await s.read()), 'the till still says that refunds are in cash');
      const one = await g.pay({ code });
      await g.until(/\bPaid\b/, 60);
      await s.until(/Rp 60,003 received/);
      const { units } = await one.order();
      // The first answer gets lost: it is done there, and nobody here heard of it.
      await partner.hand('lose', 'refund');
      await s.givesBack(20_001);
      await s.until(/Rp 20,001 given back/, 90);
      must((await one.less()) < BigInt(units), 'nothing of the first part is there');
      await t.snap('exam-6-part-back-guest');
      await s.givesBack(40_002);
      await s.until(/Rp 40,002 given back/, 90);
      await s.t.snap('exam-6-given-back-shop');
      must((await one.less()) === 0n, `${await one.less()} units are missing`);
      await t.snap('exam-6-given-back-guest');
      return 'Where it gives nothing back, the shop reads that with the code. Where it does, both parts are in the wallet again, each once and to the unit.';
    } finally {
      await partner.hand('givesBack', false);
    }
  },
  async 7({ g, partner }) {
    const began = Date.now();
    const refs = [];
    // Below some Rp 20,000 its least fee is more than we let it take, and the guest reads that before the hold.
    for (let n = 0; n < TIMED; n++) refs.push((await (await g.pay({ rupiah: 50_000 + n })).order()).ref);
    let took;
    do {
      await kit.wait(1000);
      took = await partner.took(refs);
    } while (took.length < TIMED && Date.now() - began < 8 * MINUTE);
    must(took.length === TIMED, `${took.length} of ${TIMED} are paid`);
    const [typical, slow] = [took[TIMED / 2], took[Math.ceil(TIMED * 0.9) - 1]].map((ms) => Math.ceil(ms / 1000));
    must(slow < 20, `the slowest tenth takes ${slow} s, and after 20 s it is in doubt`);
    return `${TIMED} payments, from the hold to “Paid”: one in two in ${typical} s or less, the slowest tenth ${slow} s. In doubt after 20 s.`;
  },
  async 8({ g, partner, t }) {
    await g.scan({ rupiah: 45_000 });
    await g.until(/You pay \$2\.45/, 20);
    await partner.hand('gives', '18000');
    try {
      await g.until(/There’s no fair rate for rupiah right now\. Nothing was sent\./, 40);
      must(await g.off(), 'the hold is still on');
      await t.snap('exam-8-no-fair-rate');
    } finally {
      await partner.hand('gives', '18500');
    }
    await g.until(/You pay \$2\.45/, 40);
    return 'Too far from the market it is refused with the price, before the hold. Back at its own rate it goes on.';
  },
  async 9({ g, partner }) {
    const one = await g.pay({ rupiah: 27_303 });
    const order = await one.order();
    const status = await partner.forged(order.ref);
    const says = await g.read();
    must(status === 401 && !/\bPaid\b/.test(says), `a stranger’s word got ${status}, and the guest read: ${says}`);
    const first = /Receipt …\w+/.exec(await g.until(/\bPaid\b/, 60))?.[0];
    await kit.wait(5000);
    must(first && (await g.read()).includes(first), 'the number of the receipt changed');
    return 'A stranger’s word counts for nothing, and the receipt keeps its number.';
  },
  async 10({ g, partner, shop, t }) {
    const s = await shop();
    const one = await g.pay({ code: await s.sells(31_009) });
    await g.until(/\bPaid\b/, 60);
    await s.until(/Rp 31,009 received/);
    await partner.hand('back', (await one.order()).ref);
    await g.until(/It was paid, and then reversed\. .* is back in your wallet/, 150);
    await t.snap('exam-10-reversed-guest');
    await s.until(/This payment was reversed after it arrived/);
    await s.t.snap('exam-10-reversed-shop');
    must((await one.less()) === 0n, 'not all of it is back');
    return 'The guest and the shop both read it, and all of it is back in the wallet.';
  },
  async 13({ g, partner, user, t }) {
    const had = await partner.has(user);
    await partner.forgets();
    await g.scan({ rupiah: 36_001 });
    await g.until(/doesn’t know you yet\. Nothing was sent\./, 20);
    must(await g.off(), 'the hold is on');
    await t.snap('exam-13-not-known');
    await partner.knows();
    must((await partner.has(user)) === had, 'something left the wallet');
    return 'Told so with the price, and there is nothing to hold.';
  },
  async 14({ g, partner, shop, t }) {
    const s = await shop();
    const code = await s.sells(38_002);
    await partner.hand('ends', 'returning');
    const one = await g.pay({ code });
    const says = await g.until(/on its way back to your wallet, by .* at the latest/, 60);
    await t.snap('exam-14-on-the-way-back');
    await s.until(/The last payment didn’t arrive\. This code can be paid again\./);
    await s.t.snap('exam-14-never-arrived-shop');
    must((await one.less()) === BigInt((await one.order()).units), 'the dollars aren’t with the partner');
    await partner.hand('back', (await one.order()).ref);
    await g.until(/is back in your wallet/, 100);
    await t.snap('exam-14-back');
    must((await one.less()) === 0n, 'not all of it is back');
    return `“${/The shop couldn’t[^]*latest\./.exec(says)?.[0]}” Then “back”, and all of it is there.`;
  },
  async 15({ g, partner, t }) {
    await partner.hand('ends', 'kept');
    const one = await g.pay({ rupiah: 39_003 });
    const says = await g.until(/Rp 39,003 is with the partner in your name/, 60);
    await t.snap('exam-15-kept');
    must(!/\bPaid\b/.test(says) && (await one.less()) === BigInt((await one.order()).units), `it reads: ${says}`);
    return 'The guest reads how many rupiah lie there in their name. It is no “Paid”, and nothing “came back”.';
  },
  async 16({ g, partner, user }) {
    const one = await g.pay({ rupiah: 44_006 });
    await g.until(/\bPaid\b/, 60);
    const order = await one.order();
    await partner.sends(user, order.to, order.units);
    await partner.sends(user, order.to, '1000001');
    must((await one.less()) === BigInt(order.units) * 2n + 1_000_001n, 'the two didn’t leave');
    await partner.hand('clock', 3 * MINUTE + 2000);
    // Its address is no longer open now.
    await partner.sends(user, order.to, '70000');
    await partner.hand('clock', DAY + MINUTE);
    await partner.orders();
    must((await one.less()) === BigInt(order.units), `${(await one.less()) - BigInt(order.units)} units didn’t come back`);
    must(/\bPaid\b/.test(await g.read()), 'the payment itself changed');
    return 'A second time, another amount and too late: each went back to the wallet, and the payment stays paid.';
  },
  async 17({ partner }) {
    // So that the newest lines are older than what the comparison lets pass. A day that is closed isn't read again.
    await kit.wait(125_000);
    const { days, lines, open } = await partner.days();
    must(
      days.every((day) => day.unexplained === '0' && (day.closed || day.msAgo < 2 * MINUTE)),
      `its days: ${JSON.stringify(days)}`,
    );
    must(open.length === 0, `still ringing: ${JSON.stringify(open)}`);
    const all = await partner.orders();
    const kinds = { PAID: 'paid', KEPT_FOR_GUEST: 'kept' };
    for (const { ref, state, rupiah } of all) {
      const its = lines.filter((line) => line.ref === ref).map(({ kind, minor }) => `${kind} ${minor}`);
      const want = kinds[state] ? [`${kinds[state]} -${rupiah}`] : null;
      must(!want || its.join() === want.join(), `${state} of ${rupiah}, and the file says ${its.join(', ') || 'nothing'}`);
      // What ended before anything left isn't in our book, and what somebody sent there by hand afterwards isn't either.
      if (state === 'RETURNED' && (await partner.stage(ref)) === 'cancelled')
        must(its.length === 0, `it never left, and the file says ${its.join(', ')}`);
      else if (state === 'RETURNED')
        must(its.length === 2 && its[1] === `returned ${rupiah}`, `sent back, and the file says ${its.join(', ') || 'nothing'}`);
    }
    return `${lines.length} lines for ${all.length} payments, and nobody has to explain any.`;
  },
};
const NOT_ITS = 'Nothing of ours lies with this partner, so it can’t run out.';

export async function sit({ partner, t, user, print, only = null }) {
  const { QUESTIONS } = await import(pathToFileURL(path.resolve('packages/pretend-rails/src/exam/questions.mjs')).href);
  t.page.setDefaultTimeout(15_000);
  await partner.knows();
  const g = guest({ t, user, partner });
  let keeper = null;
  const shop = () => (keeper ??= shopkeeper().then(async (one) => (await partner.knows(), one)));
  const asked = QUESTIONS.map((q, at) => ({ ...q, n: at + 1 })).filter(({ n }) => !only || only.includes(n));
  const order = [...asked.filter(({ n }) => !LAST.includes(n)), ...LAST.flatMap((n) => asked.filter((q) => q.n === n))];
  let wrong = 0;
  for (const { n, asks, offers } of order) {
    const began = Date.now();
    if (!sits[n]) {
      // A question that is new in the exam has to be asked here as well.
      if (offers !== 'float') kit.fail(`nobody asks question ${n} through the app: ${asks}`);
      print(`${n}  not its  ${asks}\n    ${NOT_ITS}`);
      continue;
    }
    const [is, why] = await sits[n]({ g, partner, user, t, shop }).then(
      (said) => ['right', said],
      (e) => ['WRONG', kit.why(e)],
    );
    if (is === 'WRONG') {
      wrong++;
      await t.snap(`exam-${n}-wrong`).catch(() => {});
    }
    print(`${n}  ${is}  ${asks}\n    ${why} (${Math.round((Date.now() - began) / 1000)} s)`);
  }
  if (wrong) kit.fail(`${wrong} of ${order.length} are wrong`);
}
