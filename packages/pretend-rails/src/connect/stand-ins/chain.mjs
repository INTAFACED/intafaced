/** Where a guest's dollars lie, and what moves between addresses. This one is made up and lies in memory. One that looks at a practice network has the same
 * four things, so that the partner in `from-guest.mjs` doesn't know which it has. */
import { randomBytes } from 'node:crypto';

const some = (bytes) => `0x${randomBytes(bytes).toString('hex')}`;

/** `clock`: milliseconds. */
export function madeUpChain({ clock }) {
  const sent = [];
  const has = new Map();
  const gone = new Map();
  const move = (from, to, units) => {
    const one = { tx: some(32), from, to, units, at: clock() };
    has.set(from, (has.get(from) ?? 0n) - units);
    has.set(to, (has.get(to) ?? 0n) + units);
    sent.push(one);
    return one.tx;
  };
  return {
    chainId: 31337,
    token: some(20),
    /** The address of one payment, that nobody had before, and the block before which nothing can have come there. */
    address: async () => ({ to: some(20), since: sent.length }),
    /** What came to it from the block `since` on, in order: `{ tx, from, units, at }`, and from where to look the next time. */
    came: async (to, since = 0) => ({ all: sent.slice(since).filter((one) => one.to === to), next: sent.length }),
    /** From an address of `address` to a wallet, its `nth` transfer, counted from 0. Gives the transaction, and for the same one again the same. */
    async sends({ from, to, units, nth }) {
      const key = `${from} ${nth}`;
      if (!gone.has(key)) gone.set(key, move(from, to, units));
      return gone.get(key);
    },
    /** Only in the made-up one: somebody's wallet, and what it does. */
    wallet: (units) => {
      const own = some(20);
      has.set(own, units);
      return { own, has: () => has.get(own), pays: ({ to, units: much }) => move(own, to, BigInt(much)) };
    },
  };
}
