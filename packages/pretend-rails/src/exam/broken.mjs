/** The pretend partner, broken on purpose in one way. Each way has to fail the exam, or the exam proves nothing. */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { TERMS } from '../terms.mjs';
import { ANSWERS, open as openGood } from './pretend.mjs';
import { NoAnswer } from './wire.mjs';

/** The second time the same order comes, it does it again: under another number the good one can't know that it has. */
function paysAgain(ask, op) {
  const had = new Set();
  return async (q) => {
    if (q.op !== op) return ask(q);
    const again = had.has(q.ref);
    had.add(q.ref);
    return again ? { ...(await ask({ ...q, ref: randomUUID() })), ref: q.ref } : ask(q);
  };
}

/** Its book is right, and the file it hands out isn't. */
const inItsFile = (ask, write) => async (q) => {
  const said = await ask(q);
  return q.op === 'daybook' ? { ...said, lines: write(said.lines) } : said;
};

/** What is wrong with it, and how it answers then. */
export const WAYS = {
  midnight: {
    about: 'says that a number is good for ever, and forgets it at midnight',
    breaks: (ask, { rehearse }) => {
      rehearse('daily');
      return async (q) => {
        const said = await ask(q);
        return said.numbers ? { ...said, numbers: 'ever' } : said;
      };
    },
  },
  again: {
    about: 'pays again when the same number comes again',
    breaks: (ask) => paysAgain(ask, 'submit'),
  },
  silence: {
    about: 'calls a payment stopped when it gets no answer',
    breaks: (ask) => (q) =>
      ask(q).catch((err) => {
        if (err instanceof NoAnswer && q.op === 'lookup') return { ref: q.ref, state: 'stopped', numbers: 'ever' };
        throw err;
      }),
  },
  no: {
    about: 'takes its yes back when somebody cancels too late',
    breaks: (ask) => {
      const late = new Set();
      return async (q) => {
        if (q.op === 'cancel') late.add(q.ref);
        const said = await ask(q);
        return late.has(q.ref) && said.state === 'arrived' ? { ...said, state: 'stopped' } : said;
      };
    },
  },
  yes: {
    about: 'pays what was cancelled when the order comes in late',
    breaks: (ask) => async (q) => {
      const said = await ask(q);
      if (q.op !== 'submit' || said.state !== 'cancelled') return said;
      return { ...(await ask({ ...q, ref: randomUUID() })), ref: q.ref };
    },
  },
  refund: {
    about: 'gives back again when the same refund comes again',
    breaks: (ask) => paysAgain(ask, 'refund'),
  },
  second: {
    about: 'signs the same refund of dollars under a second number while the first can still go',
    breaks: (ask) => paysAgain(ask, 'dollars'),
  },
  empty: {
    about: 'says that it has enough when it hasn’t',
    breaks: (ask) => async (q) => {
      const said = await ask(q);
      return q.op === 'hold' ? { ...said, state: 'held' } : said;
    },
  },
  last: {
    about: 'sets the same rupiah aside for two payments',
    breaks: (ask) => async (q) => {
      const said = await ask(q);
      return q.op === 'hold' && BigInt(said.balance) >= BigInt(q.minor) ? { ...said, state: 'held' } : said;
    },
  },
  file: {
    about: 'writes one rupiah too few into the day’s file',
    breaks: (ask) =>
      inItsFile(ask, (lines) => {
        const line = lines.find((one) => one.kind === 'paid');
        return lines.map((one) => (one === line ? { ...one, minor: String(BigInt(one.minor) + 1n) } : one));
      }),
  },
  twice: {
    about: 'writes one payment into the day’s file twice, and the sums still agree',
    breaks: (ask) =>
      inItsFile(ask, (lines) => {
        const line = lines.findLast((one) => one.kind === 'paid');
        return lines.flatMap((one) =>
          one === line
            ? [
                { ...one, minor: String(BigInt(one.minor) + 1n) },
                { ...one, minor: '-1' },
              ]
            : [one],
        );
      }),
  },
  unasked: {
    about: 'has a payment in the day’s file that nobody asked for, and the sums still agree',
    breaks: (ask) =>
      inItsFile(ask, (lines) => {
        const [line] = lines.slice(-1);
        if (!line) return lines;
        return [
          ...lines,
          { ...line, ref: randomUUID(), kind: 'paid', minor: '-5000' },
          { ...line, ref: 'filled-again', kind: 'filled', minor: '5000' },
        ];
      }),
  },
  slow: {
    about: 'takes longer than it says before a payment is in doubt',
    breaks: (ask, { rehearse }) => {
      rehearse('slow', 68, 20);
      return ask;
    },
  },
  queue: {
    about: 'says how long a payment takes, and not how long an order waits for its turn before that',
    breaks: (ask, { rehearse }) => {
      rehearse('slow', 18, 20);
      let turn = Promise.resolve();
      return async (q) => {
        if (q.op === 'submit') await (turn = turn.then(() => sleep(200)));
        return ask(q);
      };
    },
  },
  margin: {
    about: 'hides one percent in its rate',
    breaks: (ask, { rehearse }) => {
      rehearse('hides', 100);
      return ask;
    },
  },
  fixed: {
    about: 'gives the market’s rate and adds thirty cents to every payment',
    breaks: (ask) => async (q) => {
      const cents = (text, more) => String(BigInt(text) + more);
      if (q.op === 'submit') return ask({ ...q, debit: cents(q.debit, -30n) });
      const said = await ask(q);
      return q.op === 'quote' ? { ...said, debit: cents(said.debit, 30n) } : said;
    },
  },
  stranger: {
    about: 'believes anybody who says that a payment is made',
    breaks: (ask, { hands }) => {
      const told = new Set();
      hands.forge = (ref) => Promise.resolve(told.add(ref));
      return async (q) => {
        const said = await ask(q);
        return q.op === 'lookup' && told.has(q.ref) && said.state === 'missing' ? { ...said, state: 'arrived' } : said;
      };
    },
  },
  silentback: {
    about: 'gets a payment back, and goes on saying that it has arrived',
    breaks: (ask) => async (q) => {
      const said = await ask(q);
      return said.state === 'returned' ? { ...said, state: 'arrived' } : said;
    },
  },
  wholeback: {
    about: 'gets a payment back, and gives back once more what its shop had given back already',
    breaks(ask) {
      const [given, back] = [new Map(), new Set()];
      return async (q) => {
        const said = await ask(q);
        if (q.op === 'refund' && said.state === 'done') given.set(q.of, (given.get(q.of) ?? 0n) + BigInt(q.minor));
        if (q.op === 'lookup' && said.state === 'returned') back.add(q.ref);
        if (q.op !== 'rupiah') return said;
        const more = [...back].reduce((all, ref) => all + (given.get(ref) ?? 0n), 0n);
        return { ...said, balance: String(BigInt(said.balance) + more) };
      };
    },
  },
  unread: {
    about: 'hasn’t said yes to whose loss a late word is',
    agreed: Object.values(TERMS).filter((one) => one !== TERMS.aDay),
    breaks: (ask) => ask,
  },
  unlooked: {
    about: 'hasn’t said yes to looking before it signs a refund under a new number',
    agreed: Object.values(TERMS).filter((one) => one !== TERMS.newNumber),
    breaks: (ask) => ask,
  },
  unanswered: {
    about: 'says how a guest gets rupiah that it keeps, and not whom they ask',
    answers: { ...ANSWERS, kept: { ...ANSWERS.kept, who: ' ' } },
    breaks: (ask) => ask,
  },
  more: {
    about: 'hasn’t said yes to giving back no more than came',
    agreed: Object.values(TERMS).filter((one) => one !== TERMS.neverMore),
    breaks: (ask) => ask,
  },
  nameless: {
    about: 'keeps a shop’s national number to itself',
    breaks: (ask) => async (q) => {
      const { number: _, ...said } = await ask(q);
      return said;
    },
  },
};
export const name = 'the partner that is broken on purpose';

export async function open(folder, way = 'midnight') {
  if (!Object.hasOwn(WAYS, way)) throw new Error(`One of: ${Object.keys(WAYS).join(', ')}`);
  const good = await openGood(folder);
  const { about, breaks, agreed = good.agreed, answers = good.answers } = WAYS[way];
  return { ...good, agreed, answers, about: `It ${about}.`, ask: breaks(good.ask, good) };
}
