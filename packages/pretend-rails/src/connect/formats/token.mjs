/** A partner that pays a shop's code out of our dollars with it. It wants a token, and each question signed with the secret that came with the token.
 *
 * - Our number is its key: the same one again is refused, and then it is asked for.
 * - It refuses with a code of its own or with 4xx, and never with 4xx when it doesn't know. 5xx or no answer: nobody knows.
 * - Its rate beforehand is a guide. What a payment really cost stands in its answer, with the fee.
 * - A payment can come back after it was paid. */
import { createHash, createHmac, createSign, randomBytes, timingSafeEqual } from 'node:crypto';
import { Unknown, line, number, tongue, unitsOf } from '../line.mjs';

const PLACES = 6;
const STATES = new Map([
  ['PAID', 'paid'],
  ['CANCELLED', 'failed'],
  ['REVERSED', 'back'],
]);
/** Renewed a little before it runs out. */
const EARLY_MS = 60_000;
const OK = '200';
const KNOWN = 'known_ref';
/** Its own error, and it doesn't say what became of the question. */
const LOST = 'broken';

/** The top fields in order, as it wants a body to be signed. */
export const tidy = (body) => JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1))));
export const hash = (raw) => createHash('sha256').update(raw).digest('hex');

/**
 * @param {{ origin: string, clock: () => number, words?: object, keys: { merchant: string, apiKey: string, privateKey: string, calls: string },
 *   terms: { fee: string, doubtMs: number, lateMs?: number, margin?: string, payer: string } }} with_
 * `terms`: what the contract with it says. `fee` in dollars for each payment: its rate doesn't name one. `payer`: who pays, by name. It wants one.
 */
export function format({ origin, clock, words, keys, terms }) {
  const ask = line({ origin });
  const say = tongue(words);
  let pass = null;
  const headers = (signature, stamp, nonce) => ({
    [say.header('x-key')]: keys.apiKey,
    'x-timestamp': stamp,
    'x-nonce': nonce,
    'x-signature': signature,
  });
  const fresh = () => [String(Math.floor(clock() / 1000)), randomBytes(16).toString('hex')];
  async function token() {
    if (pass && clock() < pass.until) return pass;
    const [stamp, nonce] = fresh();
    const path = say.path('/token');
    const raw = tidy(say.say({ merchant: keys.merchant, grant: 'client_credentials' }));
    const text = ['POST', path, hash(raw), keys.apiKey, keys.merchant, stamp, nonce].join(':');
    const signature = createSign('RSA-SHA256').update(text).sign(keys.privateKey, 'base64');
    const { said } = await ask({ method: 'POST', path, headers: headers(signature, stamp, nonce), raw });
    const { code, data } = say.hear(said);
    if (code !== OK) throw new Unknown(`no token: ${code}`);
    return (pass = { token: data.token, secret: data.secret, until: clock() + Number(data.seconds) * 1000 - EARLY_MS });
  }
  async function call(to, body) {
    const { token: bearer, secret } = await token();
    const [stamp, nonce] = fresh();
    const path = say.path(to);
    const raw = tidy(say.say(body));
    const signature = createHmac('sha512', secret)
      .update(['POST', path, bearer, hash(raw), stamp, nonce].join(':'))
      .digest('base64');
    const head = { ...headers(signature, stamp, nonce), [say.header('x-pass')]: `Bearer ${bearer}` };
    const { status, said } = await ask({ method: 'POST', path, headers: head, raw });
    const heard = say.hear(said);
    return { ...heard, code: status === 200 ? String(heard.code) : `http ${status}` };
  }
  const must = (said) => {
    if (said.code !== OK) throw new Unknown(`refused with ${said.code}`);
    return said.data;
  };
  const read = (row) => ({
    state: STATES.get(row.state) ?? 'under_way',
    units: unitsOf(row.cost, PLACES),
    theirs: row.payment,
    receipt: row.receipt ?? undefined,
  });
  const look = async (ref) => {
    const row = must(await call('/payments', { refs: [ref] })).find((one) => one.ref === ref);
    return row ? read(row) : { state: 'missing' };
  };
  return {
    unit: 'USDT',
    places: PLACES,
    facts: { doubtMs: terms.doubtMs, margin: terms.margin, lateMs: terms.lateMs, shopSees: true },
    async price(minor) {
      const { rates } = must(await call('/rate', { source: 'USDT', targets: ['IDR'], kind: 'to_shop', factors: { forCode: true } }));
      // So many millionths of a rupiah for a dollar. Asked for a payment by code: it can have another rate for those.
      const rate = unitsOf(rates.find((one) => one.target === 'IDR').rate, PLACES);
      const cost = (BigInt(minor) * 10n ** BigInt(2 * PLACES) + rate - 1n) / rate;
      return { units: cost + unitsOf(terms.fee, PLACES), perDollar: String(rate / 10n ** BigInt(PLACES)) };
    },
    async shop(code) {
      const said = must(await call('/read', { qr: code, target: 'IDR', country: 'ID' }));
      return said.success === true ? { name: said.name, minor: said.amount === null ? null : String(unitsOf(said.amount, 0)) } : null;
    },
    async pay({ ref, code, minor }) {
      const said = await call('/pay', {
        qr: code,
        ref,
        payAmount: number(minor),
        payCurrency: 'IDR',
        from: 'USDT',
        kind: 'to_shop',
        payer: { type: 'BUSINESS', company: terms.payer },
      });
      if (said.code === OK) return read(said.data);
      if (said.code === LOST) throw new Unknown('an error of its own');
      // It has this number already, so an earlier question got there.
      return said.code === KNOWN ? look(ref) : { state: 'refused' };
    },
    ask: ({ ref }) => look(ref),
    async balance() {
      const row = must(await call('/balance', {})).find((one) => one.coin === 'USDT');
      return row ? unitsOf(row.amount, PLACES) : 0n;
    },
    async added() {
      const { rows } = must(await call('/deposits', { state: 'RECEIVED', page: number('1'), size: number('500') }));
      return rows.map((one) => ({ ref: one.id, units: unitsOf(one.amount, PLACES) }));
    },
    heard({ headers: head, raw }) {
      const [stamp, tag] = [head['x-webhook-timestamp'], /^sha256=([a-f0-9]{64})$/.exec(head['x-webhook-signature'] ?? '')?.[1]];
      if (!tag || Math.abs(clock() - Number(stamp)) > 300_000) return null;
      const right = createHmac('sha256', keys.calls).update(`${stamp}.${raw}`).digest();
      return timingSafeEqual(right, Buffer.from(tag, 'hex')) ? (say.hear(JSON.parse(raw)).data?.ref ?? null) : null;
    },
  };
}
