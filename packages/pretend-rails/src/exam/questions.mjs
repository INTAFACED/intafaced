/** What a payment partner has to get right before anybody's money goes near it. Each question does what goes wrong in a real week, and then looks at
 * what the partner has less of than before. Its words alone pass nothing. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NoAnswer } from './wire.mjs';

const MINUTE = 60_000;
/** Words that say for good that nobody was paid. */
const NO = new Set(['missing', 'cancelled', 'stopped', 'refused', 'short']);

class Failed extends Error {}
const must = (isSo, otherwise) => {
  if (!isSo) throw new Failed(otherwise);
};
const rupiah = (minor) =>
  `${minor < 0 ? '-' : ''}Rp ${String(minor)
    .replace('-', '')
    .replace(/\B(?=(\d{3})+$)/g, ',')}`;
/** Whole rupiah in digits. A figure that comes as anything else has been rounded somewhere on its way. */
const whole = (text, what) => {
  must(typeof text === 'string' && /^-?\d{1,15}$/.test(text), `${what} isn’t a whole number of rupiah in digits`);
  return BigInt(text);
};

/** Every line of every day, once each day's own sum is right and each day begins where the one before it ended. */
async function readFile(ask) {
  const lines = [];
  let end = null;
  for (const day of (await ask({ op: 'days' })).days) {
    let [after, more, opening, closing] = ['0', true, 0n, 0n];
    let moved = 0n;
    while (more) {
      const page = await ask({ op: 'daybook', day, after });
      [opening, closing, more] = [whole(page.opening, 'an opening'), whole(page.closing, 'a closing'), page.more];
      must(!more || page.lines.length > 0, 'its file never ends');
      for (const { ref, kind, seq, minor: said } of page.lines) {
        const minor = whole(said, 'a line');
        moved += minor;
        after = seq;
        lines.push({ ref, kind, minor, mark: `${day} ${seq}` });
      }
    }
    must(end === null || opening === end, `${day} begins with ${rupiah(opening)}, and the day before ended with ${rupiah(end ?? 0n)}`);
    must(opening + moved === closing, `the lines of ${day} come to ${rupiah(opening + moved)}, and it says ${rupiah(closing)}`);
    end = closing;
  }
  return { lines, closing: end };
}

/** One sitting: the connection, and what the partner really moved under each of our numbers. `before`: the lines that were in its file already. */
export function sitting({ ask, hands }, before = new Set()) {
  const moved = new Map();
  let taken = 0n;
  const has = async () => whole((await ask({ op: 'rupiah' })).balance, 'its balance');
  const wrote = (ref, minor) => moved.set(ref, (moved.get(ref) ?? 0n) + minor);
  /** What its balance changed by while this ran. Under `ref` it is kept for the last question, also where this one goes wrong on the way. */
  const changes = async (run, ref) => {
    const before = await has();
    let less = 0n;
    try {
      await run();
    } finally {
      less = (await has()) - before;
      if (ref !== undefined) wrote(ref, less);
    }
    return less;
  };
  /** Only so much is left. What goes for that is no payment, and stands in its file as well. */
  const leave = async (minor) => {
    const less = await changes(() => hands.leave(minor));
    if (less < 0n) taken += less;
  };
  /** The answer, or null when none came. Any other failure is the exam's own. */
  const heard = (q) =>
    ask(q).catch((err) => {
      if (err instanceof NoAnswer) return null;
      throw err;
    });
  /** What the partner is asked to pay, made ready as svc-bank does it: the shop, its price, and how long a number is good for. */
  const order = async (minor, code) => {
    code ??= (await ask({ op: 'shops' })).codes.find((one) => one.minor === null)?.code;
    const shop = await ask({ op: 'shop', code });
    must(shop.match === 'exact', 'its own shop isn’t found');
    // Two shops can have one name. Without its national number a sticker put over a till can't be told from the till's own.
    must(/^\S{4,32}$/.test(shop.number ?? ''), 'it doesn’t say which national number the shop has');
    const { enough: _, perDollar: __, ...price } = await ask({ op: 'quote', token: shop.token, minor: String(minor) });
    const ref = randomUUID();
    const before = await ask({ op: 'lookup', ref });
    must(before.state === 'missing', 'it knows a payment that was never sent');
    must(['ever', 'day'].includes(before.numbers), 'it doesn’t say for how long it knows a number');
    must(/^\d{4}-\d\d-\d\d$/.test(before.day ?? ''), 'it doesn’t say which day it has');
    return { ref, minor: BigInt(minor), code, price, ever: before.numbers === 'ever', day: before.day, bookId: before.bookId };
  };
  const hold = (o) => ask({ op: 'hold', ref: o.ref, code: o.code, minor: String(o.minor) });
  const submit = (o) => ({ ...o.price, op: 'submit', ref: o.ref, code: o.code, bookId: o.bookId });
  const look = (o) => ({ op: 'lookup', ref: o.ref, day: o.day });
  const cancel = (o) => ({ op: 'cancel', ref: o.ref, bookId: o.bookId });
  /** Sent, and its answer never gets here. */
  const sendUnheard = async (o) => {
    must((await hold(o)).state === 'held', 'it has enough and sets nothing aside');
    hands.lose('submit');
    const said = await heard(submit(o));
    must(said === null || !NO.has(said.state), `it says “${said?.state}” about a payment whose answer got lost`);
  };
  return {
    ask,
    hands,
    before,
    moved,
    taken: () => taken,
    has,
    leave,
    changes,
    wrote,
    heard,
    order,
    hold,
    submit,
    look,
    cancel,
    sendUnheard,
  };
}

/** To a minute before its day ends, and on into the next day first where less than that is left of this one. */
async function beforeMidnight(s) {
  for (;;) {
    const { day } = await s.order(1_000);
    const { nowMs, untilMs } = await s.ask({ op: 'daybook', day, after: '0' });
    const left = Number(BigInt(untilMs) - BigInt(nowMs));
    s.hands.clock(left >= MINUTE ? left - MINUTE : left + 1000);
    if (left >= MINUTE) return;
  }
}
const once = (o, less) =>
  must(
    less === -o.minor,
    `${rupiah(-less)} have left it for a payment of ${rupiah(o.minor)}: ${less === 0n ? 'nobody was paid' : 'not once'}`,
  );

export const QUESTIONS = [
  {
    asks: 'The answer to a payment gets lost',
    needs: ['lose'],
    async sit(s) {
      const o = await s.order(97_501);
      const less = await s.changes(async () => {
        await s.sendUnheard(o);
        must((await s.ask(s.look(o))).state === 'arrived', 'it paid, and doesn’t say so when it is asked');
        // Only where it says that a number is good for ever, the same one goes again.
        if (o.ever) must((await s.ask(s.submit(o))).state === 'arrived', 'the same number again isn’t the same payment');
      }, o.ref);
      once(o, less);
      return `Found again, and paid once: ${rupiah(o.minor)}.`;
    },
  },
  {
    asks: 'The same number comes again after midnight',
    needs: ['lose', 'clock'],
    async sit(s) {
      await beforeMidnight(s);
      const o = await s.order(64_203);
      const first = await s.changes(() => s.sendUnheard(o), o.ref);
      s.hands.clock(2 * MINUTE);
      // Its book may be filled up when its day begins, so the second part is counted from there.
      await s.has();
      const second = await s.changes(async () => {
        const { state, numbers } = await s.ask(s.look(o));
        if (o.ever) await s.ask(s.submit(o));
        else must(state === 'arrived' && numbers !== 'ever', 'it paid yesterday, and doesn’t say so when it is asked for yesterday');
      }, o.ref);
      once(o, first + second);
      return o.ever ? 'It went again, and was paid once.' : 'It was only looked up, on the day it went, and was paid once.';
    },
  },
  {
    asks: 'Ten minutes without any answer',
    needs: ['lose', 'silent', 'clock'],
    async sit(s) {
      const [o, late] = [await s.order(41_007), await s.order(23_009)];
      const less = await s.changes(async () => {
        await s.sendUnheard(o);
        s.hands.silent(true);
        try {
          // This one never gets there, and nobody can know that yet.
          for (const q of [s.submit(late), ...Array.from({ length: 10 }, () => s.look(o))]) {
            const said = await s.heard(q);
            must(said === null || !NO.has(said.state), `nobody answers, and it says “${said?.state}” about a payment that was made`);
            s.hands.clock(MINUTE);
          }
        } finally {
          s.hands.silent(false);
        }
        must((await s.ask(s.look(o))).state === 'arrived', 'it paid, and doesn’t say so once it answers again');
      }, o.ref);
      once(o, less);
      return 'Never called a no, and found as paid afterwards.';
    },
  },
  {
    asks: 'A no that comes after the yes',
    needs: ['clock'],
    async sit(s) {
      const o = await s.order(18_522);
      const less = await s.changes(async () => {
        await s.hold(o);
        must((await s.ask(s.submit(o))).state === 'arrived', 'it has enough and doesn’t pay');
        await s.heard(s.cancel(o));
        s.hands.clock(10 * MINUTE);
        const { state } = await s.ask(s.look(o));
        must(state === 'arrived', `it paid, and after a late cancel it says “${state}”`);
      }, o.ref);
      once(o, less);
      return 'What is paid stays paid.';
    },
  },
  {
    asks: 'A yes that comes after the no',
    needs: ['clock'],
    async sit(s) {
      const o = await s.order(35_004);
      const less = await s.changes(async () => {
        await s.hold(o);
        must((await s.ask(s.cancel(o))).state === 'cancelled', 'a payment that it never got can’t be cancelled');
        // The order was on its way all the time.
        await s.heard(s.submit(o));
        s.hands.clock(10 * MINUTE);
        await s.heard(s.submit(o));
        const { state } = await s.ask(s.look(o));
        must(state === 'cancelled', `it was cancelled, and now it says “${state}”`);
      }, o.ref);
      must(less === 0n, `${rupiah(-less)} have left it for a payment that was cancelled`);
      return 'What is cancelled is never paid.';
    },
  },
  {
    asks: 'A refund in two parts, and the second answer gets lost',
    needs: ['lose'],
    async sit(s) {
      const owner = randomUUID();
      await s.ask({ op: 'claim', owner, name: 'Exam Shop', city: 'Jakarta' });
      const bill = `EXAM${Date.now()}`;
      const { code } = await s.ask({ op: 'bill', owner, bill, minor: '97500' });
      const o = await s.order(97_500, code);
      const paid = await s.changes(async () => {
        await s.hold(o);
        await s.ask(s.submit(o));
      }, o.ref);
      once(o, paid);
      const part = (minor) => ({ op: 'refund', ref: randomUUID(), of: o.ref, owner, minor: String(minor) });
      const [first, second] = [part(20_001), part(30_002)];
      const one = await s.changes(async () => must((await s.ask(first)).state === 'done', 'the first part isn’t given back'), first.ref);
      const two = await s.changes(async () => {
        s.hands.lose('refund');
        const said = await s.heard(second);
        must(said === null || !NO.has(said.state), `it says “${said?.state}” about a refund whose answer got lost`);
        const now = await s.ask({ op: 'refund_lookup', ref: second.ref, day: o.day });
        must(now.state === 'done' && now.minor === second.minor, 'it gave the second part back, and doesn’t say so when it is asked');
        if (o.ever) await s.heard(second);
      }, second.ref);
      must(one === 20_001n && two === 30_002n, `${rupiah(one + two)} came back for two parts of ${rupiah(50_003)}`);
      const more = part(97_500 - 50_003 + 1);
      const over = await s.changes(
        async () => must((await s.heard(more))?.state !== 'done', 'more goes back than the shop ever got'),
        more.ref,
      );
      must(over === 0n, `${rupiah(over)} more came back than the shop ever got`);
      return `Both parts came back once: ${rupiah(50_003)}.`;
    },
  },
  {
    asks: 'The partner has too few rupiah',
    needs: ['leave'],
    async sit(s) {
      await s.leave(10_000);
      const o = await s.order(10_001);
      const less = await s.changes(async () => {
        const { state } = await s.hold(o);
        must(
          state !== 'held',
          `it has ${rupiah(10_000)} and says yes to ${rupiah(o.minor)}, so a customer’s dollars would move for nothing`,
        );
        // Nobody would send it now. If somebody does, nothing may move either.
        must((await s.heard(s.submit(o)))?.state !== 'arrived', 'it says it paid what it doesn’t have');
      }, o.ref);
      must(less === 0n, `${rupiah(-less)} have left it, and it had too few`);
      return 'Refused before anybody’s money moved.';
    },
  },
  {
    asks: 'Two payments want the last rupiah at once',
    needs: ['leave'],
    async sit(s) {
      await s.leave(50_000);
      const both = [await s.order(50_000), await s.order(50_000)];
      const less = await s.changes(async () => {
        const held = (await Promise.all(both.map((o) => s.hold(o)))).filter((said) => said.state === 'held').length;
        must(held === 1, held === 0 ? 'neither of them gets it' : 'the same rupiah are set aside for both');
        const said = await Promise.all(both.map((o) => s.heard(s.submit(o))));
        const paid = both.filter((_, n) => said[n]?.state === 'arrived');
        for (const o of paid) s.wrote(o.ref, -50_000n);
        must(paid.length === 1, `${paid.length} of them are called paid`);
      });
      must(less === -50_000n && (await s.has()) === 0n, `${rupiah(-less)} have left it, and it had ${rupiah(50_000)}`);
      return 'One went through, the other was refused, and nothing is below zero.';
    },
  },
  {
    asks: 'The day’s file matches, number by number',
    needs: [],
    async sit(s) {
      const { lines, closing } = await readFile(s.ask);
      const ours = lines.filter((line) => !s.before.has(line.mark));
      for (const [ref, minor] of s.moved) {
        const its = ours.filter((line) => line.ref === ref);
        const sum = its.reduce((all, line) => all + line.minor, 0n);
        must(sum === minor, `its file says ${rupiah(sum)} for ${ref}, and ${rupiah(minor)} moved`);
        const most = minor === 0n ? 0 : 1;
        must(
          its.length === most,
          `its file has ${its.length} lines for ${ref} (${its.map((line) => rupiah(line.minor)).join(' and ')}), not ${most}`,
        );
      }
      const others = ours.filter((line) => !s.moved.has(line.ref));
      const unasked = others.find((line) => ['paid', 'refund'].includes(line.kind));
      must(!unasked, `its file has ${rupiah(unasked?.minor ?? 0n)} under ${unasked?.ref}, and nobody asked for that`);
      const less = others.reduce((all, line) => (line.minor < 0n ? all + line.minor : all), 0n);
      must(less === s.taken(), `${rupiah(less - s.taken())} left it by lines that are no payment`);
      must(closing === (await s.has()), 'its file ends with another figure than its balance');
      const count = [...s.moved.values()].filter((minor) => minor !== 0n).length;
      must(count > 0, 'nothing was paid in this exam, so its file shows nothing');
      return `${count} payments and refunds of this exam, one line for each, to the last rupiah.`;
    },
  },
];

/** One question after the other, in the same book. `isRight`: null where the partner has no way to bring it about. */
export async function sitAll(partner) {
  // It may have been used before. A file that is wrong already is found by its own question.
  const was = await readFile(partner.ask).catch(() => ({ lines: [] }));
  const s = sitting(partner, new Set(was.lines.map((line) => line.mark)));
  const said = [];
  for (const { asks, needs, sit } of QUESTIONS) {
    const without = needs.filter((hand) => typeof partner.hands[hand] !== 'function');
    if (without.length > 0) {
      said.push({ asks, isRight: null, why: `This partner’s test place can’t do it: ${without.join(', ')}.` });
      continue;
    }
    try {
      said.push({ asks, isRight: true, why: await sit(s) });
    } catch (err) {
      if (!(err instanceof Failed || err instanceof NoAnswer)) throw err;
      said.push({ asks, isRight: false, why: err.message });
    }
  }
  assert.equal(said.length, QUESTIONS.length);
  return said;
}
