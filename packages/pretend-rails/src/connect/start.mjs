/** Starts a partner connection where svc-bank looks for its partner, in place of the pretend one (`../bank.mjs`), and with the same settings.
 *
 *   PARTNER_FORMAT=token|plain|snap|from-guest    which of `formats/`
 *   PARTNER_URL                        where that partner is. Blank: a stand-in of it starts here as well
 *
 * Beside a stand-in lies a file `<TEST_BANK_FILE>.hands` with an address on this computer: what goes wrong at the partner is brought about there
 * (`hands.mjs`), and for `from-guest` also what the guest's wallet does.
 *
 * Nothing starts this on any stack. It runs only as a test, and `onlyHere` lets it talk to nobody but a stand-in on this computer. The address and the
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
const partner = await standIn({ clock });
await handsOf(`${env.TEST_BANK_FILE}.hands`, { ...partner.book.hands, clock: (ms) => void (ahead += Number(ms)) });
const terms = { fee: '0', doubtMs: 20_000, lateMs: 300_000, margin: 'allowed', payer: 'Test', ...partner.terms };
const ours = connection({
  db: new DatabaseSync(env.TEST_BANK_FILE),
  clock,
  samples: sampleCodes,
  format: format({ origin: partner.origin, clock, keys: partner.keys, rate: partner.rate, terms }),
});
const { url } = await door({ connection: ours, key: readFileSync(env.RAIL_BANK_SECRET_FILE), port: Number(at.port) });
process.stdout.write(`${new URL(url).port}\n`);
