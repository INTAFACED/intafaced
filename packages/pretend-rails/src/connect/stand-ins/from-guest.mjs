/** A made-up partner of the other kind: it buys a guest's dollars. They come straight from the guest's own wallet, for one payment, and the guest is
 * known to it by name. It pays the shop in rupiah. Nothing of it ever lies with us. No real interface stands behind this one.
 *
 * For each payment it gives an address that nobody had before, and signs for it: this payment, this wallet, this amount, until then. Whatever comes there
 * and isn't that goes back to the wallet it came from, each transfer for itself: too late, another amount, a second time, from somebody else.
 *
 * Beside "paid" it has two ends of its own: the dollars go back to the wallet they came from, within a working day, and the rupiah stay with it in the
 * guest's name.
 *
 * With a `db` it lies on disk, and goes on after a restart where it was. Whatever it sends is written down with its number first, so that it goes out once. */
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
/** Dollars go back so long before the time that it names for them: the network needs its moment, and the bank looks every 40 seconds. */
const SPARE = 90 * SECOND;
const ends = { returning: 'RETURNING', kept: 'KEPT_FOR_GUEST' };
const isWallet = (text) => /^0x[0-9a-f]{40}$/.test(text ?? '');

/** What lies on disk: amounts in the smallest unit keep every digit. */
const write = (value) => JSON.stringify(value, (_, one) => (typeof one === 'bigint' ? { units: String(one) } : one));
const readBack = (text) =>
  JSON.parse(text, (_, one) => (one && typeof one === 'object' && Object.keys(one).join() === 'units' ? BigInt(one.units) : one));

/** `share` and `least`: what it takes, in hundredths of a percent, and in rupiah at least. `backAfter`: how long it keeps dollars before it sends them back. `keeps`: broken
 * on purpose, it says nothing of dollars that don't fit and sends none of them back. `reads`: the shops' codes that it knows beside those of its own bills.
 * `numberOf`: the national number that a shop has already. `givesBack`: whether it gives guests something back for a shop. It says so with each bill.
 * `takesBack(name)`: how long after it was paid a sale of a shop with that name on its bill comes back. Undefined: it stays paid. */
export async function standIn({
  clock,
  share = 70n,
  least = 300n,
  takes = 8 * SECOND,
  backAfter = DAY,
  keeps = false,
  chain = madeUpChain({ clock }),
  reads = readShopCode,
  numberOf = () => undefined,
  givesBack = false,
  takesBack = () => undefined,
  db = null,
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
  db?.exec('CREATE TABLE IF NOT EXISTS partner_kept(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,id))');
  const puts = db?.prepare('INSERT INTO partner_kept VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value');
  const kept = (kind) => db?.prepare('SELECT id,value FROM partner_kept WHERE kind=? ORDER BY rowid').all(kind) ?? [];
  for (const { id, value } of kept('shop')) shops.set(id, readBack(value));
  for (const { id, value } of kept('bill')) bills.set(id, readBack(value));
  for (const { id, value } of kept('order')) {
    const { came, refunds, main, ...one } = readBack(value);
    Object.assign(one, { came: new Map(came.map((each) => [each.tx, each])), refunds: new Map(refunds.map((each) => [each.ref, each])) });
    orders.set(id, Object.assign(one, { main: one.came.get(main) }));
  }
  const keepShop = (owner) => puts?.run('shop', owner, write(shops.get(owner)));
  const keepBill = (number_) => puts?.run('bill', number_, write(bills.get(number_)));
  const keep = (one) => {
    const plain = (all) => [...all.values()].map((each) => ({ ...each, going: undefined }));
    const all = { ...one, turn: undefined, wakes: undefined, came: plain(one.came), refunds: plain(one.refunds), main: one.main?.tx };
    puts?.run('order', one.ref, write(all));
  };
  const shopOf = (code) => [...bills.values()].find((one) => one.code === code)?.shop ?? reads(code);
  const cost = (minor) => {
    const part = (BigInt(minor) * share + 9_999n) / 10_000n;
    return ((BigInt(minor) + (part > least ? part : least)) * 1_000_000n + rate - 1n) / rate;
  };
  /** To where it came from, and only once: its number among what this address sends is written down before it goes, and its transaction after. */
  const sendsBack = async (one, its, to = its.from, units = its.units) => {
    if (its.back) return its.back;
    if (its.nth === undefined) {
      its.nth = one.sent;
      one.sent += 1;
      keep(one);
    }
    its.going ??= chain
      .sends({ ref: one.ref, from: one.to, to, units, nth: its.nth, since: one.born })
      .then((tx) => {
        its.back = tx;
        keep(one);
        return tx;
      })
      // One that failed is tried again with the next look, under the same number.
      .finally(() => void (its.going = undefined));
    return its.going;
  };
  /** What the shop hasn't given back of a sale goes to the guest. From its first step on, nothing more of it can be given back: see `refunds`. */
  const isLeft = (one) => [...one.refunds.values()].reduce((left, its) => left - its.units, one.main.units);
  const reverses = async (one) => {
    one.back = await sendsBack(one, one.main, one.from, isLeft(one));
    one.state = 'RETURNED';
  };
  const backAt = (one) => {
    const after = takesBack([...bills.values()].find(({ code }) => code === one.code)?.shop.name);
    return after === undefined || one.state !== 'PAID' || isLeft(one) <= 0n ? undefined : one.main.at + takes + after;
  };
  const move = async (one) => {
    const was = one.state;
    const { all, next: since } = await chain.came(one.to, one.since);
    // Anybody can write "nothing came from your wallet" on a chain.
    const fresh = all.filter((coming) => coming.units !== 0n && !one.came.has(coming.tx));
    for (const coming of fresh) one.came.set(coming.tx, { ...coming, back: null });
    one.since = since;
    if (fresh.length > 0) keep(one);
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
    if (clock() >= (backAt(one) ?? Infinity)) await reverses(one);
    if (one.state !== was) keep(one);
    // It sends them by itself, whether anybody asks or not, and so that they are there by the time it has named.
    if (one.state === 'RETURNING') {
      clearTimeout(one.wakes);
      one.wakes = setTimeout(() => void now(one).catch(() => {}), Math.max(SECOND, one.main.at + backAfter - clock())).unref();
    }
  };
  /** One after the other, so that nothing goes back twice. */
  const now = async (one) => {
    if (!one) return one;
    one.turn = (one.turn ?? Promise.resolve()).catch(() => {}).then(() => move(one));
    await one.turn;
    return one;
  };
  for (const one of orders.values()) if (one.state === 'RETURNING') void now(one).catch(() => {});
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
      backBy: one.state === 'RETURNING' ? number(Math.ceil((one.main.at + backAfter + SPARE) / SECOND)) : null,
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
      ...{ state: 'WAITING', units: dollars, until: Math.floor((clock() + OPEN_MS) / SECOND), end: next ?? ends[shop.end] ?? null },
      ...{ came: new Map(), refunds: new Map(), sent: 0, receipt: String(800_000_000_000 + orders.size) },
    };
    next = null;
    orders.set(q.ref, one);
    // Whoever asks for the same one meanwhile waits for its address.
    one.turn = (async () => {
      const { to, since } = await chain.address(one.ref);
      Object.assign(one, { to, since, born: since });
      const { chainId, token } = chain;
      one.signature = await signer.signTypedData(addressWords({ chainId, token, payment: one.ref, ...one }));
      keep(one);
    })();
    try {
      await one.turn;
    } catch (err) {
      orders.delete(one.ref);
      throw err;
    }
    return tell(one);
  };
  /** A bill is paid once one payment for its code is, and it stays so unless that one is sent back. */
  const billed = async (q, number_, what) => {
    if (!number_) {
      const shop = [...shops.values()].find((one) => one.id === q.merchant);
      if (!shop) return no('shop');
      const code = writeShopCode({ ...shop, name: inCode(shop.name) }, q.bill, q.rupiah);
      if (!bills.has(q.bill)) {
        bills.set(q.bill, { code, shop: { name: shop.name, minor: q.rupiah }, isClosed: false, refunds: givesBack });
        keepBill(q.bill);
      }
      return { body: { code: bills.get(q.bill).code, refunds: bills.get(q.bill).refunds } };
    }
    const bill = bills.get(number_);
    if (!bill) return { status: 404, body: { why: 'bill' } };
    if (what === 'close') {
      bill.isClosed = true;
      keepBill(number_);
    }
    const its = [...orders.values()].filter((one) => one.code === bill.code);
    for (const one of its) await now(one);
    const payer = its.find((one) => one.state === 'PAID');
    return { body: { paidAt: payer ? number(payer.main.at + takes) : null, receipt: payer?.receipt ?? null } };
  };
  /** What a shop gives back: it takes the rupiah from the shop, and sends the dollars to the wallet they came from. Once for each number. */
  const refunds = async (one, { refund, rupiah, dollars }) => {
    const was = one.refunds.get(refund);
    if (was) return { status: 200, body: { back: await sendsBack(one, was, one.from) } };
    if (!rupiah) return { status: 404, body: { why: 'missing' } };
    const bill = [...bills.values()].find(({ code }) => code === one.code);
    const units = unitsOf(dollars, PLACES);
    const sum = (name, first) => [...one.refunds.values()].reduce((all, each) => all + each[name], first);
    if (
      !bill?.refunds ||
      one.state !== 'PAID' ||
      one.main.nth !== undefined ||
      sum('units', units) > one.units ||
      sum('rupiah', BigInt(rupiah)) > BigInt(one.rupiah)
    )
      return no('refund');
    const its = { ref: refund, units, rupiah: BigInt(rupiah), back: null };
    one.refunds.set(refund, its);
    return { status: 200, op: 'refund', body: { back: await sendsBack(one, its, one.from) } };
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
      // It keeps its number for good, whatever it is called later.
      const id = shops.get(q.owner)?.id ?? numberOf(q.owner) ?? `ID${String(9_000_000_000_000 + shops.size)}`;
      shops.set(q.owner, { id, name: q.name, city: q.city });
      keepShop(q.owner);
      return { body: { number: shops.get(q.owner).id } };
    }
    if (room === 'bills') return billed(q, ref, what);
    if (room !== 'orders') return { status: 404, body: {} };
    if (method === 'POST' && !ref) return opens(q);
    const one = orders.get(ref);
    if (!one) return { status: 404, body: { why: 'order' } };
    // The dollars are what counts. The word that they were sent only makes it look.
    if (what === 'sent') {
      one.named = q.payment;
      keep(one);
    }
    await now(one);
    if (what === 'refunds') return refunds(one, raw ? q : { refund: url.searchParams.get('refund') });
    if (what === 'sent') return { ...tell(one), op: 'submit' };
    if (what === 'close' && one.state === 'WAITING') {
      one.state = 'CLOSED';
      keep(one);
    }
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
      if (isLeft(one) <= 0n) throw new Error('The shop gave all of it back already');
      await reverses(one);
      keep(one);
    },
    /** Whether a payment that was paid has come back by itself, or does so with the next look. */
    isBack: (ref) => {
      const one = orders.get(ref);
      return Boolean(one) && (one.state === 'RETURNED' || clock() >= (backAt(one) ?? Infinity));
    },
    /** From the next bill on it gives guests back what their shop gives back, or doesn't any more. */
    givesBack: (on) => void (givesBack = on),
    /** So many whole rupiah for a dollar from now on. */
    gives: (perDollar) => void (rate = BigInt(perDollar)),
    /** Every payment that it has an address for, as it stands now. */
    orders: async () => {
      for (const one of orders.values()) await now(one);
      return [...orders.values()].map((one) => ({
        ...{ ref: one.ref, state: one.state, from: one.from, to: one.to, units: String(one.units), rupiah: one.rupiah, code: one.code },
        came: [...one.came.values()].map(({ tx, units, back }) => ({ tx, units: String(units), back })),
      }));
    },
    guest: (who) => (who === 'known' ? 'guest-known' : 'guest-nobody-knows'),
  };
  return { ...server, keys, book: { rate: RATE, hands }, call };
}
