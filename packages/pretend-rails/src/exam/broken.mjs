/** The pretend partner, broken on purpose in one way. Each way has to fail the exam, or the exam proves nothing. */
import { randomUUID } from 'node:crypto';
import { open as openGood } from './pretend.mjs';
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
    breaks: (ask) => async (q) => {
      const said = await ask(q);
      if (q.op !== 'daybook') return said;
      const at = said.lines.findIndex((line) => line.kind === 'paid');
      return { ...said, lines: said.lines.map((line, n) => (n === at ? { ...line, minor: String(BigInt(line.minor) + 1n) } : line)) };
    },
  },
};
export const name = 'the partner that is broken on purpose';

export async function open(folder, way = 'midnight') {
  if (!Object.hasOwn(WAYS, way)) throw new Error(`One of: ${Object.keys(WAYS).join(', ')}`);
  const good = await openGood(folder);
  return { ...good, about: `It ${WAYS[way].about}.`, ask: WAYS[way].breaks(good.ask, good) };
}
