/** Where a guest's dollars lie, and what moves between addresses. This one is made up and lies in memory. One that looks at a practice network has the same
 * four things, so that the partner in `from-guest.mjs` doesn't know which it has. */
import { randomBytes } from 'node:crypto';

const some = (bytes) => `0x${randomBytes(bytes).toString('hex')}`;

/** `clock`: milliseconds. */
export function madeUpChain({ clock }) {
  const sent = [];
  const has = new Map();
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
    /** A new address that nobody had before. */
    address: async () => some(20),
    /** Everything that ever came to it, in order: `{ tx, from, units, at }`. */
    came: async (to) => sent.filter((one) => one.to === to),
    /** From an address of `address` to a wallet. Gives the transaction. */
    sends: async ({ from, to, units }) => move(from, to, units),
    /** Only in the made-up one: somebody's wallet, and what it does. */
    wallet: (units) => {
      const own = some(20);
      has.set(own, units);
      return { own, has: () => has.get(own), pays: ({ to, units: much }) => move(own, to, BigInt(much)) };
    },
  };
}
