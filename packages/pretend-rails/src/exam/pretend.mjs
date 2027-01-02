/** The pretend partner sits the exam: its own process, its own book in the exam's folder, and no way out of this computer. */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { rehearsal } from '../rehearsal.mjs';
import { RUPIAH_PER_DOLLAR } from '../shops.mjs';
import { TERMS } from '../terms.mjs';
import { overWire } from './wire.mjs';

export const name = 'the pretend partner';

/** What the made-up partners write. */
export const ANSWERS = {
  reversal: { does: 'Only what hasn’t gone back yet comes back. If all of it has, nothing does.' },
  kept: {
    how: 'The guest shows the number of the payment at our counter and gets the rupiah in cash.',
    within: 'The same day.',
    who: 'Our counter in Jakarta, with the number on their receipt.',
  },
};
/** `day`: it knows a number only for its own day, and says so. That is allowed, and then nothing is sent a second time. `slow`: a payment takes 68
 * seconds, and it says 90. That is allowed too. */
export async function open(folder, numbers = 'ever') {
  if (!['ever', 'day', 'slow'].includes(numbers)) throw new Error('ever, day or slow');
  const [file, secret, key] = [join(folder, 'book.sqlite'), join(folder, 'signing'), randomBytes(32)];
  writeFileSync(secret, key, { mode: 0o600 });
  const env = {
    APP_ENV: 'test',
    RAIL_BANK: 'stand-in',
    RAIL_BANK_URL: 'http://127.0.0.1:0',
    RAIL_BANK_SECRET_FILE: secret,
    TEST_BANK_FILE: file,
  };
  const bank = fork(fileURLToPath(new URL('../bank.mjs', import.meta.url)), [], { env });
  const [{ port }] = await once(bank, 'message');
  const book = new DatabaseSync(file, { timeout: 5000 });
  const now = () => Date.now() + book.prepare('SELECT offset FROM clock WHERE id=1').get().offset;
  const rehearse = (...words) => void rehearsal(book, now).call(words.map(String));
  if (numbers === 'day') rehearse('daily');
  if (numbers === 'slow') rehearse('slow', 68, 90);
  const url = `http://127.0.0.1:${port}/bank`;
  return {
    about: numbers === 'day' ? 'It knows a number only for a day, and says so.' : '',
    ask: overWire({ url, key }),
    agreed: Object.values(TERMS),
    answers: ANSWERS,
    hands: {
      lose: (op) => rehearse('lose', op, 1),
      silent: (on) => rehearse('silent', on ? 3600 : 0),
      clock: (ms) => rehearse('clock', ms),
      leave: (minor) => rehearse('leave', minor),
      back: (ref) => rehearse('back', ref),
      /** It has no market of its own here: this is the rate it was told of last. */
      market: () => Promise.resolve(RUPIAH_PER_DOLLAR * 100n),
      /** Somebody without its key gives the order, and is refused. */
      forge: (ref) => overWire({ url, key: randomBytes(32) })({ op: 'submit', ref }).catch(() => null),
    },
    /** Only for the partner that is broken on purpose. */
    rehearse,
    close: async () => {
      book.close();
      bank.kill();
      await once(bank, 'exit');
    },
  };
}
