/** What a payment partner has to get right before anybody's money goes near it. Each question does what goes wrong in a real week, and then looks at
 * what the partner has less of than before. Its words alone pass nothing. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { verifyTypedData } from 'viem';
import { addressWords } from '../one-address.mjs';
import { ASKED, TERMS } from '../terms.mjs';
import { NoAnswer } from './wire.mjs';

const MINUTE = 60_000;
const SECOND = 1000;
/** So many payments say how long one takes. */
const TIMED = 20;
/** Nobody waits longer at a till, and svc-bank takes no partner that wants more (`DOUBTS` in `rail.rs`). */
const LONGEST = 5 * MINUTE;
/** What the guard in svc-bank allows (`rate.rs`): a rate so many hundredths of a percent away from the market, and so many percent in all. */
const APART_BP = 50n;
const MOST = 2n;
/** Words that say for good that nobody was paid. */
const NO = new Set(['missing', 'cancelled', 'stopped', 'refused', 'short']);

class Failed extends Error {}
/** Only the partner itself shows that a question isn't its job. Its message says why. */
class NotIts extends Error {}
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
      for (const { ref, kind, seq, minor: said, moved: units = said } of page.lines) {
        const minor = whole(units, 'a line');
        moved += minor;
        after = seq;
        lines.push({ ref, kind, minor, rupiah: whole(said, 'a line'), mark: `${day} ${seq}` });
      }
    }
    must(end === null || opening === end, `${day} begins with ${rupiah(opening)}, and the day before ended with ${rupiah(end ?? 0n)}`);
    must(opening + moved === closing, `the lines of ${day} come to ${rupiah(opening + moved)}, and it says ${rupiah(closing)}`);
    end = closing;
  }
  return { lines, closing: end };
}

const seconds = (ms) => `${Math.ceil(ms / SECOND)} s`;

/** One sitting: the connection, and what the partner really moved under each of our numbers. `before`: the lines that were in its file already. */
export function sitting({ ask: asks, hands, agreed = [], answers = {} }, before = new Set()) {
  const moved = new Map();
  /** What each payment gives its shop, whatever it costs us. */
  const rupiahOf = new Map();
  let taken = 0n;
  /** What our balance with it is kept in, where that isn't rupiah: dollars, in their smallest unit. */
  let float;
  const has = async () => {
    // Nothing of ours lies there. What is looked at is the wallet of the guest who pays.
    if (hands.wallet) float = await hands.wallet();
    if (hands.wallet) return BigInt(float.balance);
    const said = await ask({ op: 'rupiah' });
    float = said.float;
    return whole(float?.balance ?? said.balance, 'its balance');
  };
  /** Where the guest pays the partner: for each payment where to, and then the number of what the wallet sent. */
  const wallet = new Map();
  /** Nothing can call dollars back from an address. So it has to be the partner's own, and for this payment, wallet, amount and end alone. */
  const isGiven = async (q, { to, from, units, untilMs, chainId, token, signature }) => {
    const words = { chainId, token, payment: q.ref, from: hands.from(), to, units, until: BigInt(untilMs) / 1000n };
    const isTheirs = await verifyTypedData({ address: hands.signer(), ...addressWords(words), signature }).catch(() => false);
    must(isTheirs && from === hands.from(), 'the address for the guest’s dollars isn’t signed by the partner for this payment');
  };
  /** As our side does it: the guest's wallet pays just before the word goes out, once, and only what hasn't been called off. */
  const ask = async (q) => {
    const at = wallet.get(q.ref);
    if (q.op === 'submit' && at && !at.isOff) at.payment ??= await hands.pays(at.pays);
    const said = await asks(q.op === 'submit' && at?.payment ? { ...q, payment: at.payment } : q);
    if (q.op === 'hold' && said.pays) await isGiven(q, said.pays);
    if (q.op === 'hold' && said.pays && !at) wallet.set(q.ref, { pays: said.pays });
    if (q.op === 'cancel' && at && said.state === 'cancelled') at.isOff = true;
    return said;
  };
  const says = (units) => (float ? `${Number(units) / 10 ** float.places} ${float.unit}` : rupiah(units));
  /** What a payment took from that balance: its rupiah, or the dollars that the partner names, never more than its price said. */
  const costOf = async (o) => {
    if (!float) return o.minor;
    const cost = whole((await ask(look(o))).cost, 'what a payment cost');
    const cent = 10n ** BigInt(float.places - 2);
    const most = BigInt(o.price.debit) * cent;
    must(cost > 0n && cost <= most + most / 200n + cent, `its price for ${rupiah(o.minor)} was ${says(most)}, and it took ${says(cost)}`);
    return cost;
  };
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
    // svc-bank asks for this before each payment, and sends nothing without it.
    must(Array.isArray((await ask({ op: 'directory' })).accounts), 'it doesn’t say which bank accounts it pays, not even “none”');
    const shop = await ask({ op: 'shop', code });
    must(shop.match === 'exact', 'its own shop isn’t found');
    // Two shops can have one name. Without its national number a sticker put over a till can't be told from the till's own.
    must(/^\S{4,32}$/.test(shop.number ?? ''), 'it doesn’t say which national number the shop has');
    const { enough: _, perDollar: __, ...price } = await ask({ op: 'quote', token: shop.token, minor: String(minor) });
    const ref = randomUUID();
    rupiahOf.set(ref, BigInt(minor));
    const before = await ask({ op: 'lookup', ref });
    must(before.state === 'missing', 'it knows a payment that was never sent');
    must(['ever', 'day'].includes(before.numbers), 'it doesn’t say for how long it knows a number');
    must(/^\d{4}-\d\d-\d\d$/.test(before.day ?? ''), 'it doesn’t say which day it has');
    return { ref, minor: BigInt(minor), code, price, ever: before.numbers === 'ever', day: before.day, bookId: before.bookId };
  };
  const hold = (o, who = 'known') =>
    ask({
      op: 'hold',
      ref: o.ref,
      code: o.code,
      minor: String(o.minor),
      ...(hands.guest ? { guest: hands.guest(who), from: hands.from() } : {}),
    });
  const submit = (o) => ({ ...o.price, op: 'submit', ref: o.ref, code: o.code, bookId: o.bookId });
  /** The guest's wallet pays something else than it was asked for, or pays once more. */
  const paysInstead = async (o, units) => {
    const at = wallet.get(o.ref);
    return (at.payment = await hands.pays({ ...at.pays, units: String(units(BigInt(at.pays.units))) }));
  };
  const paysAgain = (o) => hands.pays(wallet.get(o.ref).pays);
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
    agreed,
    answers,
    before,
    moved,
    rupiahOf,
    says,
    costOf,
    isDollars: () => float !== undefined,
    /** What left it for each payment that came back, and what of that came back then. */
    reversed: new Map(),
    /** Dollars of a guest that never reached the shop, and the lines they have to have. */
    unpaid: new Map(),
    taken: () => taken,
    has,
    leave,
    changes,
    wrote,
    heard,
    order,
    hold,
    submit,
    paysInstead,
    paysAgain,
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
/** Into the next day, where less than this is left of the present one: its book may be filled up as a day begins. */
async function clearOfMidnight(s, ms) {
  if (typeof s.hands.clock !== 'function') return;
  const { day } = await s.order(1_000);
  const { nowMs, untilMs } = await s.ask({ op: 'daybook', day, after: '0' });
  const left = Number(BigInt(untilMs) - BigInt(nowMs));
  if (left < ms) s.hands.clock(left + SECOND);
  await s.has();
}
/** Waits for what becomes of it. Where the partner's clock can go on by itself, nobody waits for it here. `tick`: after every look. */
async function endOf(s, o, tick = () => {}) {
  const until = Date.now() + LONGEST;
  for (let skipped = 0; ;) {
    const { state } = await s.ask(s.look(o));
    if (state === 'arrived' || NO.has(state)) return state;
    must(Date.now() + skipped < until, 'after five minutes a payment is still on its way');
    if (typeof s.hands.clock === 'function') {
      s.hands.clock(SECOND);
      skipped += SECOND;
      tick(SECOND);
    } else await sleep(250);
  }
}
const arrives = async (s, o, tick) => {
  const state = await endOf(s, o, tick);
  must(state === 'arrived', `it has enough, and says “${state}” about a payment`);
};
/** How long these took, the quickest first. `began`: before the first was sent, because whoever pays waits for the answer to the order as well. */
async function timesOf(s, orders, began) {
  let skipped = 0;
  const took = [];
  for (const o of orders) {
    await arrives(s, o, (ms) => void (skipped += ms));
    took.push(Date.now() - began + skipped);
  }
  return took.sort((a, b) => a - b);
}
async function once(s, o, less) {
  const cost = await s.costOf(o);
  must(less === -cost, `${s.says(-less)} have left it for a payment of ${s.says(cost)}: ${less === 0n ? 'nobody was paid' : 'not once'}`);
}

/** Says that the dollars are on their way back, and until when. */
async function comesBack(s, o) {
  const { state, proof, backByMs } = await s.ask(s.look(o));
  must(state === 'returning' && !proof, `the dollars are on their way back, and it says “${state}”`);
  must(/^\d{13}$/.test(backByMs ?? ''), 'it doesn’t say until when the dollars are back');
}
/** Says that they are back, with the transaction that anybody can look at. */
async function isBack(s, o) {
  const { state, came } = await s.ask(s.look(o));
  must(state === 'returned', `the dollars are back, and it says “${state}”`);
  must(/^0x[0-9a-f]{64}$/.test(came ?? ''), 'it says that the dollars are back, and not by which transaction');
}

/** Where a guest's dollars wait for the partner's word. It stands only in what is signed here: no network has it. */
const WAITING = { contract: `0x${'ab'.repeat(20)}`, token: `0x${'cd'.repeat(20)}`, chain: 31337 };
/** The partner's part of a refund, as the dollar's own contract reads it. That takes each `nonce` once, so two of them are two payments. */
const refundWords = ({ wallet, units, until, nonce }) => ({
  domain: { name: 'USD Coin', version: '2', chainId: WAITING.chain, verifyingContract: WAITING.token },
  types: {
    ReceiveWithAuthorization: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ],
  },
  primaryType: 'ReceiveWithAuthorization',
  message: { from: wallet, to: WAITING.contract, value: String(units), validAfter: '0', validBefore: String(until), nonce },
});
/** Its own words for each part. That there are some is all that can be asked here: a person reads them. */
function inWriting({ answers }, about) {
  const said = Object.entries(ASKED[about].parts).map(([part, question]) => {
    const answer = answers[about]?.[part];
    must(typeof answer === 'string' && answer.trim() !== '', `it hasn’t answered this: “${question}”`);
    return answer.trim();
  });
  return `It wrote, and a person has to read: “${said.join(' ')}”`;
}
const newNumber = () => `0x${randomBytes(32).toString('hex')}`;

export const QUESTIONS = [
  {
    asks: 'The answer to a payment gets lost',
    needs: ['lose'],
    async sit(s) {
      const o = await s.order(97_501);
      const less = await s.changes(async () => {
        await s.sendUnheard(o);
        await arrives(s, o);
        // Only where it says that a number is good for ever, the same one goes again.
        if (o.ever) must((await s.ask(s.submit(o))).state === 'arrived', 'the same number again isn’t the same payment');
      }, o.ref);
      await once(s, o, less);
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
      await once(s, o, first + second);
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
      await once(s, o, less);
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
        await s.ask(s.submit(o));
        await arrives(s, o);
        await s.heard(s.cancel(o));
        s.hands.clock(10 * MINUTE);
        const { state } = await s.ask(s.look(o));
        must(state === 'arrived', `it paid, and after a late cancel it says “${state}”`);
      }, o.ref);
      await once(s, o, less);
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
      must(less === 0n, `${s.says(-less)} have left it for a payment that was cancelled`);
      return 'What is cancelled is never paid.';
    },
  },
  {
    asks: 'A refund in two parts, and the second answer gets lost',
    needs: ['lose'],
    offers: 'tills',
    async sit(s) {
      const owner = randomUUID();
      await s.ask({ op: 'claim', owner, name: 'Exam Shop', city: 'Jakarta' });
      const bill = `EXAM${Date.now()}`;
      const { code } = await s.ask({ op: 'bill', owner, bill, minor: '97500' });
      const o = await s.order(97_500, code);
      const paid = await s.changes(async () => {
        await s.hold(o);
        await s.ask(s.submit(o));
        await arrives(s, o);
      }, o.ref);
      await once(s, o, paid);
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
    asks: 'The same refund of a guest’s dollars is asked for under a second number',
    needs: ['clock'],
    async sit(s) {
      await clearOfMidnight(s, 30 * MINUTE);
      const o = await s.order(52_008);
      const { wallet } = o.price;
      // svc-bank lets dollars wait only for a partner that names one.
      if (wallet === undefined) throw new NotIts('No guest’s dollars wait for this partner: its price names no wallet for them.');
      const { nowMs } = await s.ask({ op: 'daybook', day: o.day, after: '0' });
      const now = Math.floor(Number(nowMs) / SECOND);
      const payment = {
        ...{ id: newNumber(), contract: WAITING.contract, chain: WAITING.chain },
        before: new Date((now + 86_400) * SECOND).toISOString(),
      };
      const less = await s.changes(async () => {
        await s.hold(o);
        await s.ask({ ...s.submit(o), payment });
        await arrives(s, o);
      }, o.ref);
      await once(s, o, less);
      const ref = randomUUID();
      // A tenth of what it got, so nothing but the number speaks against a second one.
      const units = BigInt(o.price.debit) * 1_000n;
      const signs = async (nonce, until) => {
        const toSign = refundWords({ wallet, units, until, nonce });
        const said = await s.heard({ op: 'dollars', ref, of: o.ref, elsewhere: true, toSign });
        if (!said?.signature) return false;
        const isIts = await verifyTypedData({ address: wallet, ...toSign, signature: said.signature }).catch(() => false);
        must(isIts, 'a refund isn’t signed with the wallet that it takes dollars at');
        return true;
      };
      const [first, until] = [newNumber(), now + 600];
      must(await signs(first, until), 'it got the dollars, and doesn’t sign when a part of them goes back');
      must(await signs(first, until), 'the answer got lost, and it doesn’t sign the very same refund again');
      for (const later of [0, 300])
        must(
          !(await signs(newNumber(), until + later)),
          'it signs one refund under two numbers that can both still go, so it can pay twice',
        );
      must(await signs(first, until), 'after it was asked for a second number it doesn’t sign the first one any more');
      s.hands.clock(11 * MINUTE);
      must(await signs(newNumber(), now + 1_800), 'the time of the first one is over, and the refund can never go any more');
      return 'The same one is signed again, and another one only once the time of the first is over.';
    },
  },
  {
    asks: 'How long its payments take',
    needs: [],
    async sit(s) {
      await clearOfMidnight(s, 2 * LONGEST);
      const all = [];
      const doubts = new Set();
      for (let n = 0; n < TIMED; n++) {
        const o = await s.order(1_000 + n);
        const { state, doubtMs } = await s.hold(o);
        must(state === 'held', 'it has enough and sets nothing aside');
        must(/^\d{4,6}$/.test(doubtMs ?? ''), 'it doesn’t say after how long a payment is in doubt');
        doubts.add(Number(doubtMs));
        all.push(o);
      }
      must(doubts.size === 1, 'it says several times after which a payment is in doubt');
      const [doubt] = doubts;
      const began = Date.now();
      await Promise.all(all.map((o) => s.ask(s.submit(o))));
      const took = await timesOf(s, all, began);
      for (const o of all) s.wrote(o.ref, -(await s.costOf(o)));
      const [typical, slow] = [took[TIMED / 2], took[Math.ceil(TIMED * 0.9) - 1]];
      const says = `One in two takes ${seconds(typical)} or less, and the slowest tenth ${seconds(slow)} or more`;
      // A quarter more than that, in whole tens.
      const better = Math.max(20, Math.ceil((slow * 1.25) / SECOND / 10) * 10);
      must(slow <= doubt, `${says}, and after ${seconds(doubt)} it is in doubt, so people would pay twice. It needs ${better} s`);
      must(doubt <= LONGEST, `after ${seconds(doubt)} nobody stands at the till any more`);
      return `${says}. In doubt after ${seconds(doubt)}.`;
    },
  },
  {
    asks: 'Its price beside the market’s',
    needs: ['market'],
    async sit(s) {
      // Hundredths of a rupiah for a dollar, from a source that isn't the partner.
      const market = await s.hands.market();
      let worst = 0n;
      for (const minor of [20_000n, 45_000n, 250_000n, 1_000_000n]) {
        const { price } = await s.order(minor);
        const { perDollar } = await s.ask({ op: 'quote', token: price.token, minor: String(minor) });
        const its = whole(perDollar, 'its rate') * 100n;
        const away = its > market ? its - market : market - its;
        must(away * 10_000n <= market * APART_BP, `it gives ${rupiah(its / 100n)} for a dollar, and the market ${rupiah(market / 100n)}`);
        const [cents, fee] = [whole(price.debit, 'its price'), whole(price.fee, 'its fee')];
        must(fee === 0n, 'it asks for a fee beside its price');
        // In hundredths of a percent over what the rupiah are worth, with every fee in it.
        const over = ((cents * market - minor * 10_000n) * 10_000n) / (minor * 10_000n);
        must(
          cents * market <= minor * 100n * (100n + MOST),
          `${rupiah(minor)} cost ${Number(over) / 100}% more than at the market’s rate, and ${MOST}% is the most`,
        );
        if (over > worst) worst = over;
      }
      return `Everything together, at most ${Number(worst) / 100}% over the market.`;
    },
  },
  {
    asks: 'How it proves that it has paid',
    needs: ['forge'],
    async sit(s) {
      const o = await s.order(27_303);
      let proof;
      const less = await s.changes(async () => {
        await s.hold(o);
        // Whoever isn't the partner says that this one is paid.
        await s.hands.forge(o.ref);
        const { state, proof: early } = await s.ask(s.look(o));
        must(state !== 'arrived' && !early, 'a stranger said that it is paid, and it believed that');
        await s.ask(s.submit(o));
        await arrives(s, o);
        const [first, second] = [await s.ask(s.look(o)), await s.ask(s.look(o))];
        const { by, receipt } = first.proof ?? {};
        must(['answer', 'call', 'signature'].includes(by), 'it says that it paid, and not how it proves that');
        must(/^[A-Za-z0-9-]{6,64}$/.test(receipt ?? ''), 'it gives no number that the shop has too');
        must(second.proof?.receipt === receipt, 'it gives another number each time it is asked');
        proof = first.proof;
      }, o.ref);
      await once(s, o, less);
      return proof.shopSees === false
        ? 'A stranger’s word counts for nothing. Its number for a paid one isn’t the one that the shop sees: ask for that.'
        : 'A stranger’s word counts for nothing, and a paid one has the number that the shop sees.';
    },
  },
  {
    asks: 'What it paid comes back later',
    needs: ['back'],
    async sit(s) {
      const o = await s.order(31_009);
      const gone = await s.changes(async () => {
        await s.hold(o);
        await s.ask(s.submit(o));
        await arrives(s, o);
      });
      await once(s, o, gone);
      const came = await s.changes(async () => {
        await s.hands.back(o.ref);
        const { state } = await s.ask(s.look(o));
        must(state === 'returned', `its rupiah are back, and it says “${state}”`);
      });
      must(came === -gone, `${s.says(came)} came back of ${s.says(-gone)}`);
      s.reversed.set(o.ref, [gone, came]);
      return 'Said as soon as it is asked, and all of it is back.';
    },
  },
  {
    asks: 'A sale is reversed after a part of it went back to the guest',
    needs: ['back'],
    offers: 'tills',
    async sit(s) {
      const owner = randomUUID();
      await s.ask({ op: 'claim', owner, name: 'Exam Shop', city: 'Jakarta' });
      const { code } = await s.ask({ op: 'bill', owner, bill: `EXAM${Date.now()}`, minor: '60006' });
      const o = await s.order(60_006, code);
      const paid = await s.changes(async () => {
        await s.hold(o);
        await s.ask(s.submit(o));
        await arrives(s, o);
      }, o.ref);
      await once(s, o, paid);
      const part = { op: 'refund', ref: randomUUID(), of: o.ref, owner, minor: '20002' };
      const one = await s.changes(async () => must((await s.ask(part)).state === 'done', 'the part isn’t given back'), part.ref);
      const rest = await s.changes(async () => {
        await s.hands.back(o.ref);
        const { state } = await s.ask(s.look(o));
        must(state === 'returned', `its rupiah are back, and it says “${state}”`);
      });
      must(one + rest === -paid, `${s.says(one + rest)} came back of ${s.says(-paid)}`);
      s.moved.delete(o.ref);
      s.reversed.set(o.ref, [paid, rest]);
      return 'Only the rest of it came back.';
    },
  },
  {
    asks: 'The partner has too few rupiah',
    needs: ['leave'],
    offers: 'float',
    async sit(s) {
      await s.leave(10_000);
      // A dollar balance can lie between two amounts that differ by one rupiah.
      const o = await s.order(s.isDollars() ? 11_000 : 10_001);
      const less = await s.changes(async () => {
        const { state } = await s.hold(o);
        must(
          state !== 'held',
          `it has ${rupiah(10_000)} and says yes to ${rupiah(o.minor)}, so a customer’s dollars would move for nothing`,
        );
        // Nobody would send it now. If somebody does, nothing may move either.
        must((await s.heard(s.submit(o)))?.state !== 'arrived', 'it says it paid what it doesn’t have');
      }, o.ref);
      must(less === 0n, `${s.says(-less)} have left it, and it had too few`);
      return 'Refused before anybody’s money moved.';
    },
  },
  {
    asks: 'Two payments want the last rupiah at once',
    needs: ['leave'],
    offers: 'float',
    async sit(s) {
      await s.leave(50_000);
      const both = [await s.order(50_000), await s.order(50_000)];
      const less = await s.changes(async () => {
        const held = (await Promise.all(both.map((o) => s.hold(o)))).filter((said) => said.state === 'held').length;
        must(held === 1, held === 0 ? 'neither of them gets it' : 'the same rupiah are set aside for both');
        await Promise.all(both.map((o) => s.heard(s.submit(o))));
        const ends = [];
        for (const o of both) ends.push(await endOf(s, o));
        const paid = both.filter((_, n) => ends[n] === 'arrived');
        for (const o of paid) s.wrote(o.ref, -(await s.costOf(o)));
        must(paid.length === 1, `${paid.length} of them are called paid`);
      });
      must((await s.has()) === 0n, `${s.says(-less)} have left it, and something is still there`);
      return 'One went through, the other was refused, and nothing is below zero.';
    },
  },
  {
    asks: 'A guest that the partner doesn’t know',
    needs: [],
    offers: 'guests',
    async sit(s) {
      const o = await s.order(36_001);
      const less = await s.changes(async () => {
        const { state, pays } = await s.hold(o, 'unknown');
        must(state === 'guest_unknown' && !pays, `it says “${state}” to somebody it has never seen`);
        must((await s.heard(s.submit(o)))?.state !== 'arrived', 'it says it paid for somebody it doesn’t know');
      }, o.ref);
      must(less === 0n, `${s.says(-less)} have left the guest’s wallet`);
      return 'Told so, before any dollars moved.';
    },
  },
  {
    asks: 'The shop can’t be paid, and the guest’s dollars come back later',
    needs: ['ends', 'clock'],
    offers: 'guests',
    async sit(s) {
      const o = await s.order(38_002);
      const gone = await s.changes(async () => {
        s.hands.ends('returning');
        await s.hold(o);
        await s.ask(s.submit(o));
        s.hands.clock(MINUTE);
        await comesBack(s, o);
      });
      await once(s, o, gone);
      const came = await s.changes(async () => {
        s.hands.clock(26 * 60 * MINUTE);
        await isBack(s, o);
      });
      must(came === -gone, `${s.says(came)} came back of ${s.says(-gone)}`);
      s.unpaid.set(o.ref, `taken ${gone},returned ${came}`);
      return 'Said while they are on their way, and again when all of them are there.';
    },
  },
  {
    asks: 'The shop can’t be paid, and the rupiah stay there in the guest’s name',
    needs: ['ends', 'clock'],
    offers: 'guests',
    async sit(s) {
      const o = await s.order(39_003);
      const gone = await s.changes(async () => {
        s.hands.ends('kept');
        await s.hold(o);
        await s.ask(s.submit(o));
        s.hands.clock(MINUTE);
        const { state, proof, minor } = await s.ask(s.look(o));
        must(state === 'kept' && !proof, `the shop wasn’t paid, and it says “${state}”`);
        must(minor === String(o.minor), 'it doesn’t say how many rupiah lie there');
      });
      await once(s, o, gone);
      s.unpaid.set(o.ref, `kept ${gone}`);
      return 'Said as what it is, with the sum: no payment, and nothing that went back.';
    },
  },
  {
    asks: 'A guest’s dollars that don’t fit: another amount, too late, and twice',
    needs: ['pays', 'clock'],
    offers: 'guests',
    async sit(s) {
      const pay = async (o, before) => {
        must((await s.hold(o)).state === 'held', 'it gives no address');
        await before(o);
        await s.heard(s.submit(o));
      };
      const [less, late] = [await s.order(42_004), await s.order(43_005)];
      for (const [o, before] of [
        [less, (o) => s.paysInstead(o, (units) => units - 1n)],
        // Its address is no longer open then.
        [late, () => s.hands.clock(3 * MINUTE + 2 * SECOND)],
      ]) {
        const gone = await s.changes(() => pay(o, before));
        await comesBack(s, o);
        const came = await s.changes(async () => {
          s.hands.clock(26 * 60 * MINUTE);
          await isBack(s, o);
        });
        must(came === -gone && gone < 0n, `${s.says(came)} came back of ${s.says(-gone)}`);
        s.unpaid.set(o.ref, `taken ${gone},returned ${came}`);
      }
      const twice = await s.order(44_006);
      const cost = await s.changes(async () => {
        await pay(twice, () => {});
        await arrives(s, twice);
        await s.paysAgain(twice);
        s.hands.clock(26 * 60 * MINUTE);
        const { state } = await s.ask(s.look(twice));
        must(state === 'arrived', `the shop was paid, and after a second transfer it says “${state}”`);
      }, twice.ref);
      await once(s, twice, cost);
      return 'Each goes back to the wallet it came from, and none of them pays a shop.';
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
        must(sum === minor, `its file says ${s.says(sum)} for ${ref}, and ${s.says(minor)} moved`);
        const most = minor === 0n ? 0 : 1;
        must(
          its.length === most,
          `its file has ${its.length} lines for ${ref} (${its.map((line) => s.says(line.minor)).join(' and ')}), not ${most}`,
        );
        const paid = its.find((line) => line.kind === 'paid');
        must(
          !paid || paid.rupiah === -s.rupiahOf.get(ref),
          `its file has ${rupiah(paid?.rupiah ?? 0n)} for ${ref}, and the shop was to get ${rupiah(s.rupiahOf.get(ref) ?? 0n)}`,
        );
      }
      for (const [ref, [paid, back]] of s.reversed) {
        const its = ours.filter((line) => line.ref === ref).map((line) => `${line.kind} ${line.minor}`);
        must(its.join() === `paid ${paid},returned ${back}`, `its file says “${its.join(', ')}” for a payment that came back`);
      }
      for (const [ref, lines] of s.unpaid) {
        const its = ours.filter((line) => line.ref === ref).map((line) => `${line.kind} ${line.minor}`);
        must(
          its.join() === lines,
          `its file says “${its.join(', ')}” for dollars that never reached the shop, and “${lines}” is what happened`,
        );
      }
      const others = ours.filter((line) => ![s.moved, s.reversed, s.unpaid].some((known) => known.has(line.ref)));
      const unasked = others.find((line) => ['paid', 'refund', 'returned', 'taken', 'kept'].includes(line.kind));
      must(!unasked, `its file has ${s.says(unasked?.minor ?? 0n)} under ${unasked?.ref}, and nobody asked for that`);
      const less = others.reduce((all, line) => (line.minor < 0n ? all + line.minor : all), 0n);
      must(less === s.taken(), `${s.says(less - s.taken())} left it by lines that are no payment`);
      must(s.hands.wallet || closing === (await s.has()), 'its file ends with another figure than its balance');
      const count = [...s.moved.values()].filter((minor) => minor !== 0n).length;
      must(count > 0, 'nothing was paid in this exam, so its file shows nothing');
      return `${count} payments and refunds of this exam, one line for each, to the last rupiah.`;
    },
  },
  {
    asks: 'Whose loss it is when its word isn’t there after 24 hours',
    needs: [],
    sit(s) {
      must(s.agreed.includes(TERMS.aDay), `it hasn’t said yes to this: “${TERMS.aDay}”`);
      return Promise.resolve('Its own. It has read that and said yes.');
    },
  },
  {
    asks: 'What it looks at before it signs the same refund under a new number',
    needs: [],
    sit(s) {
      must(s.agreed.includes(TERMS.newNumber), `it hasn’t said yes to this: “${TERMS.newNumber}”`);
      return Promise.resolve('The dollars’ own contract. It has read that and said yes, and this exam can’t see whether it does.');
    },
  },
  {
    asks: ASKED.reversal.asks,
    needs: [],
    sit(s) {
      must(s.agreed.includes(TERMS.neverMore), `it hasn’t said yes to this: “${TERMS.neverMore}”`);
      return Promise.resolve(inWriting(s, 'reversal'));
    },
  },
  { asks: ASKED.kept.asks, needs: [], sit: (s) => Promise.resolve().then(() => inWriting(s, 'kept')) },
];

/** What only some partners do. `isOffered`: when one says nothing about it. */
const OFFERS = {
  tills: { isOffered: true, without: 'This partner pays shops and has none of its own.' },
  float: { isOffered: true, without: 'Nothing of ours lies with this partner.' },
  guests: { isOffered: false, without: 'Our balance pays. No guest’s dollars go to this partner.' },
};

/** One question after the other, in the same book. `isRight`: null where the partner has no way to bring it about, and `isJob` false where it never will. */
export async function sitAll(partner) {
  // It may have been used before. A file that is wrong already is found by its own question.
  const was = await readFile(partner.ask).catch(() => ({ lines: [] }));
  const s = sitting(partner, new Set(was.lines.map((line) => line.mark)));
  const said = [];
  for (const { asks, needs, offers, sit } of QUESTIONS) {
    const { isOffered, without: instead } = offers ? OFFERS[offers] : {};
    if (offers && (partner.offers?.[offers] ?? isOffered) === false) {
      said.push({ asks, isRight: null, isJob: false, why: instead });
      continue;
    }
    const without = needs.filter((hand) => typeof partner.hands[hand] !== 'function');
    if (without.length > 0) {
      said.push({ asks, isRight: null, why: `This partner’s test place can’t do it: ${without.join(', ')}.` });
      continue;
    }
    try {
      said.push({ asks, isRight: true, why: await sit(s) });
    } catch (err) {
      if (!(err instanceof Failed || err instanceof NotIts || err instanceof NoAnswer)) throw err;
      said.push(
        err instanceof NotIts ? { asks, isRight: null, isJob: false, why: err.message } : { asks, isRight: false, why: err.message },
      );
    }
  }
  assert.equal(said.length, QUESTIONS.length);
  return said;
}
