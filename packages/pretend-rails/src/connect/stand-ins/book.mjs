/** The book of a made-up partner that pays shops out of a balance we have with it. Each stand-in server speaks another interface in front of it. It lies
 * in memory, knows only the made-up shops of `shops.mjs`, and what goes wrong in it is brought about on purpose. */
import { readShopCode } from '../../shops.mjs';

const SECOND = 1000;

/**
 * `rate`: rupiah for a dollar. `fee`: in the smallest unit, for each payment. `step`: what it rounds a cost up to. `takes`: milliseconds until a shop
 * has its rupiah. `has`: what lies there at first. `forgets`: it knows a number only on the day it came. `reads`: how it reads a shop's code.
 */
export function partnerBook({
  clock,
  rate = 18_500n,
  fee = 0n,
  step = 1n,
  places = 6,
  takes = 3 * SECOND,
  has,
  forgets = false,
  reads = readShopCode,
}) {
  const payments = new Map();
  const added = [];
  const lost = new Map();
  let balance = has;
  let silent = false;
  let n = 0;
  const unit = 10n ** BigInt(places);
  const cost = (minor) => {
    const exact = places === 0 ? BigInt(minor) : (BigInt(minor) * unit + rate - 1n) / rate;
    return ((exact + step - 1n) / step) * step + fee;
  };
  const dayOf = (at) => Math.floor((at + 7 * 3_600_000) / 86_400_000);
  const keyOf = (ref, at) => (forgets ? `${ref} ${dayOf(at)}` : ref);
  /** As it stands now: some seconds under way, then paid, or with a closed shop failed and back in the balance. */
  const now = (one) => {
    if (one?.state === 'under_way' && clock() >= one.at + takes) {
      one.state = one.closed ? 'failed' : 'paid';
      if (one.closed) balance += one.units;
    }
    return one;
  };
  return {
    rate,
    cost,
    read: reads,
    balance: () => balance,
    added: () => added,
    isSilent: () => silent,
    /** What was done is done, and its answer never leaves. */
    loses(op) {
      const left = lost.get(op) ?? 0;
      if (left > 0) lost.set(op, left - 1);
      return left > 0;
    },
    /** `known`: it has had this number. `short`: too little lies there. `shop`: it can't read the code, or the amount isn't the code's. */
    pay({ ref, code, minor }) {
      const key = keyOf(ref, clock());
      if (payments.has(key)) return { no: 'known' };
      const shop = reads(code);
      if (!shop || (shop.minor !== null && shop.minor !== minor)) return { no: 'shop' };
      const units = cost(minor);
      if (units > balance) return { no: 'short' };
      balance -= units;
      n += 1;
      const one = {
        ref,
        n,
        id: `P${String(n).padStart(9, '0')}`,
        minor,
        units,
        at: clock(),
        state: 'under_way',
        closed: shop.token === 'shop_closed',
      };
      one.receipt = String(700_000_000_000 + n);
      payments.set(key, one);
      return { one: now(one) };
    },
    find: (ref, at = clock()) => now(payments.get(keyOf(ref, at))),
    payments: () => [...payments.values()].map(now),
    /** A shop gives rupiah back. */
    gives(one, units) {
      const its = [...payments.values()].find((row) => row.ref === one.ref && row.n === one.n);
      its.given = (its.given ?? 0n) + units;
      balance += units;
    },
    hands: {
      lose: (op) => void lost.set(op, 1),
      silent: (on) => void (silent = on),
      /** More is paid in, and that stands in its list. Less is taken out, and it tells nobody. */
      leave(minor) {
        const units = cost(minor);
        if (units > balance) added.push({ id: `D${added.length + 1}`, units: units - balance, at: clock() });
        balance = units;
      },
      /** What its shop has given back of it already doesn't come a second time. */
      back(ref) {
        const one = [...payments.values()].find((row) => row.ref === ref && now(row).state === 'paid');
        one.state = 'back';
        balance += one.units - (one.given ?? 0n);
      },
    },
  };
}

/** A server on this computer around such a book. `answer` gives `{ status, body, op }`. */
export async function serve(book, answer) {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    void (async () => {
      let raw = '';
      req.setEncoding('utf8');
      for await (const part of req) raw += part;
      if (book.isSilent()) return void res.destroy();
      const {
        status = 200,
        body,
        op,
      } = await answer({ method: req.method, url: new URL(req.url, 'http://here'), headers: req.headers, raw });
      if (op && book.loses(op)) return void res.destroy();
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    })().catch(() => res.writeHead(500).end('broken'));
  });
  await new Promise((done) => void server.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((done) => void (server.close(done), server.closeAllConnections())),
  };
}
