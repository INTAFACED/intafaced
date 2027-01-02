/** A made-up partner of the other kind: it buys a guest's dollars. They come straight from the guest's own wallet, for one payment, and the guest is
 * known to it by name. It pays the shop in rupiah. Nothing of it ever lies with us. No real interface stands behind this one.
 *
 * For each payment it gives an address that nobody had before, and signs for it: this payment, this wallet, this amount, until then. Whatever comes there
 * and isn't that goes back to the wallet it came from, each transfer for itself: too late, another amount, a second time, from somebody else.
 *
 * Beside "paid" it has two ends of its own: the dollars go back to the wallet they came from, within a working day, and the rupiah stay with it in the
 * guest's name. */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { practicePartner, addressWords } from '../../one-address.mjs';
import { inCode, readShopCode, writeShopCode } from '../../shops.mjs';
import { number, read, textOf, unitsOf } from '../line.mjs';
import { serve } from './book.mjs';
import { madeUpChain } from './chain.mjs';

const SECOND = 1000;
const DAY = 86_400_000;
const PLACES = 6;
const RATE = 18_500n;
/** Whoever lets the address lie for longer pays nothing there any more. */
const OPEN_MS = 180_000;
const ends = { returning: 'RETURNING', kept: 'KEPT_FOR_GUEST' };
const isWallet = (text) => /^0x[0-9a-f]{40}$/.test(text ?? '');

/** `share` and `least`: what it takes, in hundredths of a percent, and in rupiah at least. `backAfter`: how long dollars that go back need. `keeps`: broken
 * on purpose, it says nothing of dollars that don't fit and sends none of them back. */
export async function standIn({
  clock,
  share = 70n,
  least = 300n,
  takes = 8 * SECOND,
  backAfter = DAY,
  keeps = false,
  chain = madeUpChain({ clock }),
}) {
  const keys = { pass: randomBytes(24).toString('hex'), calls: randomBytes(32).toString('hex') };
  const signer = practicePartner();
  const orders = new Map();
  const purse = chain.wallet?.(2_000_000_000n);
  let rate = RATE;
  let next = null;
  let silent = false;
  const lost = new Map();
  /** The shops that it signed up, and the code of each of their bills. */
  const shops = new Map();
  const bills = new Map();
  /** Whether it gives guests something back for a shop. It says so with each bill. */
  let givesBack = false;
  const shopOf = (code) => [...bills.values()].find((one) => one.code === code)?.shop ?? readShopCode(code);
  const cost = (minor) => {
    const part = (BigInt(minor) * share + 9_999n) / 10_000n;
    return ((BigInt(minor) + (part > least ? part : least)) * 1_000_000n + rate - 1n) / rate;
  };
  /** Back to where it came from, and only once: its transaction is written down with it. */
  const sendsBack = async (one, coming) => {
    coming.back ??= chain.sends({ from: one.to, to: coming.from, units: coming.units });
    return coming.back;
  };
  const move = async (one) => {
    for (const coming of await chain.came(one.to)) {
      // Anybody can write "nothing came from your wallet" on a chain.
      if (coming.units === 0n || one.came.has(coming.tx)) continue;
      one.came.set(coming.tx, { ...coming, back: null });
    }
    for (const coming of one.came.values()) {
      const isGuests = coming.from === one.from;
      const fits = isGuests && coming.units === one.units && coming.at <= one.until * SECOND;
      // The payment's own dollars: the ones that fit, or what the guest's wallet sent in their place.
      if (!one.main && fits && one.state === 'WAITING') Object.assign(one, { main: coming, state: 'BUYING' });
      else if (!one.main && isGuests && (one.named === coming.tx || one.state === 'CLOSED') && !keeps)
        Object.assign(one, { main: coming, state: 'RETURNING' });
      else if (one.main !== coming && !keeps && clock() >= coming.at + backAfter) await sendsBack(one, coming);
    }
    if (one.state === 'BUYING' && clock() >= one.main.at + takes) one.state = one.end ?? 'PAID';
    if (one.state === 'RETURNING' && clock() >= one.main.at + backAfter) {
      one.back = await sendsBack(one, one.main);
      one.state = 'RETURNED';
    }
  };
  /** One after the other, so that nothing goes back twice. */
  const now = async (one) => {
    if (!one) return one;
    one.turn = (one.turn ?? Promise.resolve()).catch(() => {}).then(() => move(one));
    await one.turn;
    return one;
  };
  const no = (why) => ({ status: 422, body: { why } });
  const tell = (one) => ({
    status: 200,
    body: {
      ref: one.ref,
      state: one.state,
      dollars: textOf(one.main?.units ?? one.units, PLACES),
      to: one.to,
      until: number(one.until),
      signature: one.signature,
      network: number(chain.chainId),
      token: chain.token,
      // Until when they are back, and then the transaction that brought them.
      backBy: one.state === 'RETURNING' ? number(Math.ceil((one.main.at + backAfter) / SECOND)) : null,
      back: one.state === 'RETURNED' ? one.back : null,
      receipt: one.state === 'PAID' ? one.receipt : null,
    },
  });
  const opens = async (q) => {
    if (q.guest !== 'guest-known') return no('guest');
    if (!isWallet(q.from)) return no('wallet');
    const was = orders.get(q.ref);
    // The same number for another wallet, code or amount is another payment.
    const dollars = unitsOf(q.dollars, PLACES);
    const isSame = was && was.from === q.from && was.code === q.code && was.rupiah === q.rupiah && was.units === dollars;
    if (was) return isSame ? tell(await now(was)) : no('ref');
    const shop = shopOf(q.code);
    if (!shop || [...bills.values()].some((one) => one.code === q.code && one.isClosed) || (shop.minor !== null && shop.minor !== q.rupiah))
      return no('code');
    if (dollars < cost(q.rupiah)) return no('price');
    const one = {
      ...{ ref: q.ref, from: q.from, code: q.code, rupiah: q.rupiah },
      ...{ state: 'WAITING', units: dollars, until: Math.floor((clock() + OPEN_MS) / SECOND), end: next },
      ...{ came: new Map(), refunds: new Map(), receipt: String(800_000_000_000 + orders.size) },
    };
    next = null;
    orders.set(q.ref, one);
    one.to = await chain.address();
    const { chainId, token } = chain;
    one.signature = await signer.signTypedData(addressWords({ chainId, token, payment: one.ref, ...one }));
    return tell(one);
  };
  /** A bill is paid once one payment for its code is, and it stays so unless that one is sent back. */
  const billed = async (q, number_, what) => {
    if (!number_) {
      const shop = [...shops.values()].find((one) => one.id === q.merchant);
      if (!shop) return no('shop');
      const code = writeShopCode({ ...shop, name: inCode(shop.name) }, q.bill, q.rupiah);
      if (!bills.has(q.bill)) bills.set(q.bill, { code, shop: { name: shop.name, minor: q.rupiah }, isClosed: false, refunds: givesBack });
      return { body: { code: bills.get(q.bill).code, refunds: bills.get(q.bill).refunds } };
    }
    const bill = bills.get(number_);
    if (!bill) return { status: 404, body: { why: 'bill' } };
    if (what === 'close') bill.isClosed = true;
    const its = [...orders.values()].filter((one) => one.code === bill.code);
    for (const one of its) await now(one);
    const payer = its.find((one) => one.state === 'PAID');
    return { body: { paidAt: payer ? number(payer.main.at + takes) : null, receipt: payer?.receipt ?? null } };
  };
  /** What a shop gives back: it takes the rupiah from the shop, and sends the dollars to the wallet they came from. Once for each number. */
  const refunds = async (one, { refund, rupiah, dollars }) => {
    const was = one.refunds.get(refund);
    if (was) return { status: 200, body: { back: await was.back } };
    if (!rupiah) return { status: 404, body: { why: 'missing' } };
    const bill = [...bills.values()].find(({ code }) => code === one.code);
    const units = unitsOf(dollars, PLACES);
    const sum = (name, first) => [...one.refunds.values()].reduce((all, each) => all + each[name], first);
    if (!bill?.refunds || one.state !== 'PAID' || sum('units', units) > one.units || sum('rupiah', BigInt(rupiah)) > BigInt(one.rupiah))
      return no('refund');
    const its = { units, rupiah: BigInt(rupiah), back: chain.sends({ from: one.to, to: one.from, units }) };
    one.refunds.set(refund, its);
    return { status: 200, op: 'refund', body: { back: await its.back } };
  };
  const answer = async ({ method, url, headers, raw }) => {
    if (headers.authorization !== `Bearer ${keys.pass}`) return { status: 401, body: {} };
    const q = raw ? read(raw) : {};
    const [, room, ref, what] = url.pathname.split('/');
    if (room === 'price') return { body: { dollars: textOf(cost(q.rupiah), PLACES), perDollar: number(rate) } };
    if (room === 'read') {
      const shop = shopOf(q.code);
      return shop ? { body: { name: shop.name, rupiah: shop.minor === null ? null : number(shop.minor) } } : no('code');
    }
    if (room === 'shops') {
      const id = `ID${String(9_000_000_000_000 + shops.size)}`;
      if (!shops.has(q.owner)) shops.set(q.owner, { id, name: q.name, city: q.city });
      return { body: { number: shops.get(q.owner).id } };
    }
    if (room === 'bills') return billed(q, ref, what);
    if (room !== 'orders') return { status: 404, body: {} };
    if (method === 'POST' && !ref) return opens(q);
    const one = orders.get(ref);
    if (!one) return { status: 404, body: { why: 'order' } };
    // The dollars are what counts. The word that they were sent only makes it look.
    if (what === 'sent') one.named = q.payment;
    await now(one);
    if (what === 'refunds') return refunds(one, raw ? q : { refund: url.searchParams.get('refund') });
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
    /** What the guest's wallet has. What is on its way back comes with the next look, as on a real network. */
    async wallet() {
      for (const one of orders.values()) await now(one);
      return { unit: 'USDC', places: PLACES, balance: String(purse.has()) };
    },
    from: () => purse.own,
    /** Whose signature has to stand under an address. */
    signer: () => signer.address,
    /** The guest's wallet pays. Gives the number of that payment on the chain. */
    pays: (one) => purse.pays(one),
    /** The next one doesn't reach its shop. `end`: `returning` or `kept`. */
    ends: (end) => void (next = ends[end]),
    /** The shop's side sends it back after it was paid, and the guest gets what the shop hadn't given back of it by then. */
    async back(ref) {
      const one = await now(orders.get(ref));
      const units = [...one.refunds.values()].reduce((left, its) => left - its.units, one.main.units);
      if (units <= 0n) throw new Error('The shop gave all of it back already');
      one.main.back ??= chain.sends({ from: one.to, to: one.from, units });
      one.back = await one.main.back;
      one.state = 'RETURNED';
    },
    /** From the next bill on it gives guests back what their shop gives back, or doesn't any more. */
    givesBack: (on) => void (givesBack = on),
    /** So many whole rupiah for a dollar from now on. */
    gives: (perDollar) => void (rate = BigInt(perDollar)),
    /** Every payment that it has an address for, as it stands now. */
    orders: async () => {
      for (const one of orders.values()) await now(one);
      const all = [...orders.values()].map(async (one) => ({
        ...{ ref: one.ref, state: one.state, from: one.from, to: one.to, units: String(one.units), rupiah: one.rupiah, code: one.code },
        came: await Promise.all(
          [...one.came.values()].map(async ({ tx, units, back }) => ({ tx, units: String(units), back: await back })),
        ),
      }));
      return Promise.all(all);
    },
    guest: (who) => (who === 'known' ? 'guest-known' : 'guest-nobody-knows'),
  };
  return { ...server, keys, book: { rate: RATE, hands }, call };
}
