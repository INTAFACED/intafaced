/** A partner connection sits the exam, with a stand-in of the partner behind it. Both are started here, with keys that are made here.
 *
 *   node src/exam/exam.mjs src/connect/sit.mjs token           passes. `plain` too
 *   node src/exam/exam.mjs src/connect/sit.mjs token lost      the same connection broken on purpose, which fails (`WAYS`)
 *   PARTNER_WORDS=<file> node ...                              with the partner's own words for its paths, fields and headers, from a private file
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { overWire } from '../exam/wire.mjs';
import { sampleCodes } from '../shops.mjs';
import { connection } from './core.mjs';
import { door } from './door.mjs';
import { Unknown } from './line.mjs';

export const name = 'a partner connection';
export const KINDS = ['token', 'plain'];
/** How a connection can be wrong. `changes`: its format. `stand`: how the partner is, which the connection doesn't know. */
export const WAYS = {
  lost: {
    about: 'takes a lost answer for a no',
    changes: (format) => ({
      ...format,
      pay: (order) =>
        format.pay(order).catch((err) => {
          if (err instanceof Unknown) return { state: 'failed' };
          throw err;
        }),
    }),
  },
  resends: {
    about: 'sends a payment again under a new number when the answer is lost',
    changes: (format) => ({
      ...format,
      pay: (order) =>
        format.pay(order).catch((err) => {
          if (err instanceof Unknown) return format.pay({ ...order, ref: `${order.ref}-2` });
          throw err;
        }),
    }),
  },
  fee: { about: 'doesn’t know of thirty cents that its partner takes for each payment', stand: { fee: 300_000n } },
};

export async function open(folder, kind = 'token', way) {
  if (!KINDS.includes(kind) || (way && !Object.hasOwn(WAYS, way)))
    throw new Error(`One of: ${KINDS.join(', ')}. Broken: ${Object.keys(WAYS).join(', ')}`);
  const [{ format }, { standIn }] = await Promise.all([import(`./formats/${kind}.mjs`), import(`./stand-ins/${kind}.mjs`)]);
  let offset = 0;
  const clock = () => Date.now() + offset;
  const words = process.env.PARTNER_WORDS ? JSON.parse(readFileSync(process.env.PARTNER_WORDS, 'utf8')) : undefined;
  const { about, changes = (same) => same, stand = {} } = WAYS[way] ?? {};
  const partner = await standIn({ clock, words, ...stand });
  const terms = { fee: '0', doubtMs: 20_000, lateMs: 300_000, margin: 'allowed', payer: 'Exam' };
  const db = new DatabaseSync(join(folder, 'connection.sqlite'));
  const key = randomBytes(32);
  const ours = connection({
    db,
    clock,
    samples: sampleCodes,
    format: changes(format({ origin: partner.origin, clock, words, keys: partner.keys, terms })),
  });
  const at = await door({ connection: ours, key });
  return {
    about: about ? `It ${about}.` : `Its format: ${kind}.`,
    ask: overWire({ url: `${at.url}/bank`, key }),
    offers: { tills: false },
    partner,
    hands: {
      ...partner.book.hands,
      leave: (minor) => partner.book.hands.leave(String(minor)),
      clock: (ms) => void (offset += ms),
      market: () => Promise.resolve(partner.book.rate * 100n),
      /** Somebody who isn't the partner calls and says that it is paid. */
      async forge(ref) {
        const { raw, headers } = partner.call(ref, undefined, 'somebody else');
        await fetch(`${at.url}/call`, { method: 'POST', headers, body: raw });
      },
    },
    /** The partner itself calls. */
    called: (ref) => {
      const { raw, headers } = partner.call(ref);
      return fetch(`${at.url}/call`, { method: 'POST', headers, body: raw }).then((reply) => reply.status);
    },
    close: async () => {
      await at.close();
      await partner.close();
      db.close();
    },
  };
}
