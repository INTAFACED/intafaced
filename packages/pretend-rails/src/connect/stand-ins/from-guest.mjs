/** A made-up partner of the other kind: it buys a guest's dollars. They come straight from the guest's own wallet, for one payment, and the guest is
 * known to it by name. It pays the shop in rupiah. Nothing of it ever lies with us. No real interface stands behind this one.
 *
 * Beside "paid" it has two ends of its own: the dollars go back to the wallet they came from, a working day later, and the rupiah stay with it in the
 * guest's name. The guest's wallet and the chain are made up here too. */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { number, read, textOf } from '../line.mjs';
import { readShopCode } from '../../shops.mjs';
import { serve } from './book.mjs';

const SECOND = 1000;
const DAY = 86_400_000;
const PLACES = 6;
const RATE = 18_500n;
/** Whoever lets the address lie for longer pays nothing there any more. */
const OPEN_MS = 180_000;
const ends = { returning: 'RETURNING', kept: 'KEPT_FOR_GUEST' };

/** `share` and `least`: what it takes, in hundredths of a percent, and in rupiah at least. */
export async function standIn({ clock, share = 70n, least = 300n, takes = 8 * SECOND }) {
  const keys = { pass: randomBytes(24).toString('hex'), calls: randomBytes(32).toString('hex') };
  const orders = new Map();
  const chain = new Map();
  let wallet = 2_000_000_000n;
  let next = null;
  let silent = false;
  const lost = new Map();
  const cost = (minor) => {
    const part = (BigInt(minor) * share + 9_999n) / 10_000n;
    return ((BigInt(minor) + (part > least ? part : least)) * 1_000_000n + RATE - 1n) / RATE;
  };
  const now = (one) => {
    const coming = one && [...chain.values()].find((tx) => tx.to === one.to);
    if (!coming) return one;
    if (one.state === 'WAITING' || (one.state === 'CLOSED' && !one.sentBack)) {
      // Whatever comes too late, or isn't the exact sum, goes back.
      const fits = one.state === 'WAITING' && coming.units === one.units && coming.at <= one.until;
      Object.assign(one, { state: fits ? 'BUYING' : 'RETURNING', got: coming.units, at: coming.at, sentBack: !fits });
    }
    if (one.state === 'BUYING' && clock() >= one.at + takes) one.state = one.end ?? 'PAID';
    if (one.state === 'RETURNING' && clock() >= one.at + DAY) {
      one.state = 'RETURNED';
      wallet += one.got;
    }
    return one;
  };
  const no = (why) => ({ status: 422, body: { why } });
  const tell = (one) => ({
    status: 200,
    body: {
      ref: one.ref,
      state: one.state,
      dollars: textOf(one.got ?? one.units, PLACES),
      to: one.to,
      until: number(one.until),
      receipt: one.state === 'PAID' ? one.receipt : null,
    },
  });
  const answer = ({ method, url, headers, raw }) => {
    if (headers.authorization !== `Bearer ${keys.pass}`) return { status: 401, body: {} };
    const q = raw ? read(raw) : {};
    const [, room, ref, what] = url.pathname.split('/');
    if (room === 'price') return { body: { dollars: textOf(cost(q.rupiah), PLACES), perDollar: number(RATE) } };
    if (room === 'read') {
      const shop = readShopCode(q.code);
      return shop ? { body: { name: shop.name, rupiah: shop.minor === null ? null : number(shop.minor) } } : no('code');
    }
    if (room !== 'orders') return { status: 404, body: {} };
    if (method === 'POST' && !ref) {
      if (q.guest !== 'guest-known') return no('guest');
      const was = orders.get(q.ref);
      if (was) return tell(now(was));
      const shop = readShopCode(q.code);
      if (!shop || (shop.minor !== null && shop.minor !== q.rupiah)) return no('code');
      const one = {
        ref: q.ref,
        state: 'WAITING',
        units: cost(q.rupiah),
        to: `0x${randomBytes(20).toString('hex')}`,
        until: clock() + OPEN_MS,
        end: next,
      };
      one.receipt = String(800_000_000_000 + orders.size);
      next = null;
      orders.set(q.ref, one);
      return tell(one);
    }
    const one = now(orders.get(ref));
    if (!one) return { status: 404, body: { why: 'order' } };
    // The dollars are what counts. The word that they were sent only makes it look.
    if (what === 'sent') return { ...tell(one), op: 'submit' };
    if (what === 'close' && one.state === 'WAITING') one.state = 'CLOSED';
    return tell(one);
  };
  const server = await serve(
    {
      isSilent: () => silent,
      loses(op) {
        const left = lost.get(op) ?? 0;
        if (left > 0) lost.set(op, left - 1);
        return left > 0;
      },
    },
    answer,
  );
  const call = (ref, state = 'PAID', key = keys.calls) => {
    const raw = JSON.stringify({ id: randomUUID(), ref, state });
    return { raw, headers: { 'x-tag': createHmac('sha256', key).update(raw).digest('hex') } };
  };
  const hands = {
    lose: (op) => void lost.set(op, 1),
    silent: (on) => void (silent = on),
    wallet: () => ({ unit: 'USDC', places: PLACES, balance: String(wallet) }),
    /** The guest's wallet pays. Gives the number of that payment on the chain. */
    pays({ to, units }) {
      const tx = `0x${randomBytes(32).toString('hex')}`;
      wallet -= BigInt(units);
      chain.set(tx, { to, units: BigInt(units), at: clock() });
      return tx;
    },
    /** The next one doesn't reach its shop. `end`: `returning` or `kept`. */
    ends: (end) => void (next = ends[end]),
    /** The shop's side sends it back after it was paid, and the guest gets the dollars again. */
    back(ref) {
      const one = now(orders.get(ref));
      one.state = 'RETURNED';
      wallet += one.got;
    },
    guest: (who) => (who === 'known' ? 'guest-known' : 'guest-nobody-knows'),
  };
  return { ...server, keys, book: { rate: RATE, hands }, call };
}
