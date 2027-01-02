/** A partner that buys the guest's dollars and pays the shop. This one is made up: it shows what such a connection has to carry.
 *
 * - We hold nothing. `ready` opens one payment there for the sum that the guest has read, in whole cents. It gives the address that the guest's own wallet
 *   pays, that sum and until when, with the partner's signature under all of it. Who checks that is the service that lets the wallet sign, and the page that signs (`packages/personal-pay-vault/src/straight.ts`).
 * - It knows the guest. Whoever it doesn't know is refused before anything moves. `guest` is the number that it gave the guest, never a name.
 * - `returning`: the shop wasn't paid, and the dollars are on their way back to the wallet they came from, until `backBy` (unix seconds). `back`: they are
 *   there, by the transaction `came`. Whoever tells the guest looks at the chain itself before it says so.
 * - `kept`: the shop wasn't paid, and the rupiah lie there in the guest's name. Nobody else can move them. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Unknown, line, number, textOf, unitsOf } from '../line.mjs';

const PLACES = 6;
const STATES = new Map([
  ['PAID', 'paid'],
  ['RETURNING', 'returning'],
  ['RETURNED', 'back'],
  ['KEPT_FOR_GUEST', 'kept'],
  ['CLOSED', 'failed'],
]);

/** @param {{ origin: string, keys: { pass: string, calls: string }, terms: { doubtMs: number, lateMs?: number, margin?: string } }} with_ */
export function format({ origin, keys, terms }) {
  const ask = line({ origin });
  const call = async (method, path, body) => {
    const raw = body ? JSON.stringify(body) : undefined;
    const { status, said } = await ask({ method, path, headers: { authorization: `Bearer ${keys.pass}` }, raw });
    return { isYes: status === 200, why: said.why, said };
  };
  const must = ({ isYes, why, said }) => {
    if (!isYes) throw new Unknown(`refused with ${why}`);
    return said;
  };
  const read = (one) => ({
    state: STATES.get(one.state) ?? 'under_way',
    units: unitsOf(one.dollars, PLACES),
    theirs: one.to,
    receipt: one.receipt ?? undefined,
    backBy: one.backBy ? Number(one.backBy) : undefined,
    came: one.back ?? undefined,
  });
  const at = (ref) => `/orders/${encodeURIComponent(ref)}`;
  return {
    unit: 'USDC',
    places: PLACES,
    facts: { doubtMs: terms.doubtMs, margin: terms.margin, lateMs: terms.lateMs, shopSees: true, guest: true },
    async price(minor) {
      const { dollars, perDollar } = must(await call('POST', '/price', { rupiah: number(minor) }));
      return { units: unitsOf(dollars, PLACES), perDollar };
    },
    async shop(code) {
      const { isYes, why, said } = await call('POST', '/read', { code });
      if (!isYes && why === 'code') return null;
      const { name, rupiah } = must({ isYes, why, said });
      return { name, minor: rupiah };
    },
    async ready({ ref, guest, from, code, minor, units }) {
      const order = { ref, guest, from, code, rupiah: number(minor), dollars: number(textOf(units, PLACES)) };
      const { isYes, why, said } = await call('POST', '/orders', order);
      if (!isYes && ['guest', 'code', 'price'].includes(why)) return { no: why };
      const one = must({ isYes, why, said });
      const { to, token, signature } = one;
      return { to, units: unitsOf(one.dollars, PLACES), until: Number(one.until), chainId: Number(one.network), token, signature };
    },
    /** It may be closed only while no dollars have come. What it says then is what counts. */
    close: async (ref) => read(must(await call('POST', `${at(ref)}/close`, {}))),
    pay: async ({ ref, payment }) => read(must(await call('POST', `${at(ref)}/sent`, { payment }))),
    async ask({ ref }) {
      const { isYes, why, said } = await call('GET', at(ref));
      return !isYes && why === 'order' ? { state: 'missing' } : read(must({ isYes, why, said }));
    },
    // It signs shops up as well, and their bills are codes that any guest of it can pay. With each bill it says whether it gives something back of it: the
    // dollars were never with us, so nobody else can.
    till: {
      async shop({ owner, name, city }) {
        const { number: id } = must(await call('POST', '/shops', { owner, name, city }));
        return { number: id, merchant: id };
      },
      async bill({ bill, merchant, minor }) {
        const { code, refunds } = must(await call('POST', '/bills', { bill, merchant, rupiah: number(minor) }));
        return { code, theirs: bill, refunds: refunds === true };
      },
      close: async ({ bill }) => void must(await call('POST', `/bills/${bill}/close`, {})),
      async paid({ bill }) {
        const { paidAt, receipt } = must(await call('GET', `/bills/${bill}`));
        return paidAt === null ? null : { at: Number(paidAt), receipt };
      },
      async refund({ ref, paid, minor, units }) {
        const back = { refund: ref, rupiah: number(minor), dollars: number(textOf(units, PLACES)) };
        const { isYes, why, said } = await call('POST', `${at(paid)}/refunds`, back);
        return !isYes && why === 'refund' ? 'refused' : { state: 'done', came: must({ isYes, why, said }).back };
      },
      async refunded({ ref, paid }) {
        const { isYes, why, said } = await call('GET', `${at(paid)}/refunds?refund=${encodeURIComponent(ref)}`);
        return !isYes && why === 'missing' ? 'missing' : { state: 'done', came: must({ isYes, why, said }).back };
      },
    },
    heard({ headers, raw }) {
      const tag = headers['x-tag'];
      if (!/^[a-f0-9]{64}$/.test(tag ?? '')) return null;
      const right = createHmac('sha256', keys.calls).update(raw).digest();
      return timingSafeEqual(right, Buffer.from(tag, 'hex')) ? (JSON.parse(raw).ref ?? null) : null;
    },
  };
}
