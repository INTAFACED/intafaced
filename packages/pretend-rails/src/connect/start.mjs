/** Starts a partner connection where svc-bank looks for its partner, in place of the pretend one (`../bank.mjs`), and with the same settings.
 *
 *   PARTNER_FORMAT=token|plain|snap|from-guest    which of `formats/`
 *   PARTNER_URL                        where that partner is. Blank: a stand-in of it starts here as well
 *   PARTNER_NODE, PARTNER_TOKEN        only for `from-guest`: a practice network on this computer, and the dollars there. Blank: a made-up one in memory
 *
 * Beside a stand-in lies a file `<TEST_BANK_FILE>.hands` with an address on this computer: what goes wrong at the partner is brought about there
 * (`hands.mjs`), and for `from-guest` also what the guest's wallet does.
 *
 * No stack starts this (the partner beside the pretend bank there is `../straight.mjs`). It runs only as a test, and in a walk that asks for it (`tooling/walk/straight.mjs`), and `onlyHere` lets it talk to nobody but a stand-in on this computer. The address and the
 * keys of a real partner have no place here yet: they come with the owner's yes, as secrets that the host keeps. */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { sampleCodes } from '../shops.mjs';
import { connection } from './core.mjs';
import { door } from './door.mjs';
import { handsOf } from './hands.mjs';
import { onlyHere } from './line.mjs';

const env = process.env;
if (!['dev', 'test'].includes(env.APP_ENV) || env.RAIL_BANK !== 'stand-in' || env.LOCAL_STACK_PUBLIC_ORIGIN)
  throw new Error('Partner connection disabled');
if (env.PARTNER_URL) {
  onlyHere(env.PARTNER_URL);
  throw new Error('A partner of its own has no keys here yet');
}
if (!['token', 'plain', 'snap', 'from-guest'].includes(env.PARTNER_FORMAT))
  throw new Error('Which format? token, plain, snap or from-guest');
const at = new URL(env.RAIL_BANK_URL);
onlyHere(`http://${at.hostname}:${at.port || '0'}/`);

process.umask(0o077);
const [{ format }, { standIn }] = await Promise.all([
  import(`./formats/${env.PARTNER_FORMAT}.mjs`),
  import(`./stand-ins/${env.PARTNER_FORMAT}.mjs`),
]);
let ahead = 0;
const clock = () => Date.now() + ahead;
const { PARTNER_NODE: node, PARTNER_TOKEN: token } = env;
const chain = node ? await (await import('./stand-ins/practice-chain.mjs')).practiceChain({ node, token }) : undefined;
const partner = await standIn({ clock, chain });
const { hands } = partner.book;
/** Where it calls us. */
let calls;
await handsOf(`${env.TEST_BANK_FILE}.hands`, {
  ...hands,
  clock: (ms) => void (ahead += Number(ms)),
  // Nobody asks often about what is paid, so a partner that takes it back calls.
  ...(hands.back && {
    async back(ref) {
      const said = await hands.back(ref);
      const { raw, headers } = partner.call(ref);
      const heard = await fetch(`${calls}/call`, { method: 'POST', headers, body: raw });
      if (!heard.ok) throw new Error(`Our side didn’t take the call: ${heard.status}`);
      return said;
    },
  }),
});
const terms = { fee: '0', doubtMs: 20_000, lateMs: 300_000, margin: 'allowed', payer: 'Test', ...partner.terms };
const ours = connection({
  db: new DatabaseSync(env.TEST_BANK_FILE),
  clock,
  samples: sampleCodes,
  format: format({ origin: partner.origin, clock, keys: partner.keys, rate: partner.rate, terms }),
});
const { url } = await door({ connection: ours, key: readFileSync(env.RAIL_BANK_SECRET_FILE), port: Number(at.port) });
calls = url;
process.stdout.write(`${new URL(url).port}\n`);
