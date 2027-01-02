/** A partner that pays a shop's code out of our dollars with it. A name and a password go with every question, and there is no signature.
 *
 * - Our number is its key: the same one again is refused with a reason of its own, and then it is asked for.
 * - 4xx with a reason is a no. 5xx or no answer: nobody knows.
 * - It names the price before the payment, with every fee.
 * - Its number for a payment is its own. The one that the shop sees isn't in its description: it has to be asked for. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Unknown, line, number, tongue, unitsOf } from '../line.mjs';

const PLACES = 6;
const STATES = new Map([
  ['paid', 'paid'],
  ['failed', 'failed'],
]);
/** Every reason it gives for a no: it writes them in three places. */
const reasons = (error) =>
  [...(error?.context?.details ?? []), ...(Array.isArray(error?.details) ? error.details : []), error ?? {}].map((one) => one.code);

/**
 * @param {{ origin: string, clock: () => number, words?: object, keys: { merchant: string, name: string, password: string, calls: string },
 *   terms: { doubtMs: number, lateMs?: number, margin?: string } }} with_
 */
export function format({ origin, words, keys, terms }) {
  const ask = line({ origin });
  const say = tongue(words);
  const headers = {
    authorization: `Basic ${Buffer.from(`${keys.name}:${keys.password}`).toString('base64')}`,
    [say.header('x-merchant')]: keys.merchant,
  };
  async function call(method, path, body, tail = '') {
    const query = method === 'GET' && body ? `?${new URLSearchParams(Object.entries(say.say(body)))}` : '';
    const raw = method === 'POST' ? JSON.stringify(say.say(body)) : undefined;
    const { status, said } = await ask({ method, path: say.path(path) + tail + query, headers, raw });
    const heard = say.hear(said);
    return { isYes: status === 200 && (heard.state ?? 'success') === 'success', status, data: heard.data, why: reasons(heard.error) };
  }
  const must = (said) => {
    if (!said.isYes) throw new Unknown(`refused with ${said.why.join()}`);
    return said.data;
  };
  async function look(ref) {
    const said = await call('GET', '/orders', undefined, `/${encodeURIComponent(ref)}`);
    if (said.why.includes('unknown_order')) return { state: 'missing' };
    const { id, state, source } = must(said);
    return { state: STATES.get(state) ?? 'under_way', units: unitsOf(source.amount, PLACES), theirs: id };
  }
  return {
    unit: 'USDT',
    places: PLACES,
    facts: { doubtMs: terms.doubtMs, margin: terms.margin, lateMs: terms.lateMs, shopSees: false },
    async price(minor) {
      const said = must(await call('GET', '/rates', { kind: 'pay_out', from: 'USDT', to: 'IDR', amount: minor, direction: 'reverse' }));
      const [units, fee] = [unitsOf(said.costs, PLACES), unitsOf(said.fees, PLACES)];
      // Its own "rate" is written the other way round for some pairs, so the two amounts say it.
      return { units, perDollar: String((BigInt(minor) * 10n ** BigInt(PLACES)) / (units - fee)) };
    },
    async shop(code) {
      const said = await call('GET', '/read', { qr: code, currency: 'IDR' });
      if (said.why.includes('unread_code')) return null;
      const { name, amount } = must(said);
      const minor = unitsOf(amount, 0);
      return { name, minor: minor === 0n ? null : String(minor) };
    },
    async pay({ ref, code, minor }) {
      const said = await call('POST', '/orders', {
        kind: 'pay_out',
        ref,
        reason: 'vendor_payment',
        source: { currency: 'USDT' },
        destination: { currency: 'IDR', amount: number(minor), qr: code },
      });
      // Its first answer has no cost in it. It also has this number if an earlier question got there.
      if (said.isYes || said.why.includes('known_ref')) return look(ref);
      return { state: 'refused' };
    },
    ask: ({ ref }) => look(ref),
    async balance() {
      const row = must(await call('GET', '/balance')).balance.find((one) => one.currency === 'USDT');
      return row ? unitsOf(row.free, PLACES) : 0n;
    },
    async added() {
      const { orders } = must(await call('GET', '/orders', { kind: 'pay_in', state: 'paid', limit: '100' }));
      return orders.map((one) => ({ ref: one.id, units: unitsOf(one.destination.amount, PLACES) }));
    },
    heard({ headers: head, raw }) {
      const tag = head[say.header('x-call-signature').toLowerCase()];
      if (!/^[a-f0-9]{64}$/.test(tag ?? '')) return null;
      const right = createHmac('sha256', keys.calls).update(raw).digest();
      return timingSafeEqual(right, Buffer.from(tag, 'hex')) ? (say.hear(JSON.parse(raw)).about?.ourRef ?? null) : null;
    },
  };
}
