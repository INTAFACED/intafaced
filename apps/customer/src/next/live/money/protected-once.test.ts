import { afterEach, expect, it, vi } from 'vitest';
import { createOnce, type Lying, type Way } from './once';

afterEach(() => void vi.useRealTimers());

interface Moved {
  readonly to: 'wallet' | 'protected';
  readonly amount: number;
  readonly block: number;
}
interface Chain {
  readonly moves: readonly Moved[];
  /** Paid to somebody out of the wallet. */
  readonly paid: readonly { readonly amount: number; readonly block: number }[];
}
const START = { wallet: 1_000, protected: 500 };
const until = <T extends { readonly amount: number }>(all: readonly T[], keep: (one: T) => boolean) =>
  all.filter(keep).reduce((sum, one) => sum + one.amount, 0);
const paidBy = ({ paid }: Chain, block: number) => until(paid, (one) => one.block <= block);
const wentTo = (c: Chain, to: Moved['to'], block: number) => until(c.moves, (one) => one.to === to && one.block <= block);
const inWallet = (c: Chain, block: number) => START.wallet - paidBy(c, block) + wentTo(c, 'wallet', block) - wentTo(c, 'protected', block);
const inProtected = (c: Chain, block: number) => START.protected + wentTo(c, 'protected', block) - wentTo(c, 'wallet', block);

/** When each was last read. A block is a second here. `list`: up to which block the wallet's own list is whole. Null: it hasn't answered yet. */
interface Read {
  readonly wallet: number;
  readonly protected: number;
  readonly list: number | null;
}
/** A page where nothing was sent: another device did it. */
function page(c: Chain) {
  const once = createOnce();
  return (read: Read) => {
    const of = { id: 'wallet-1', block: read.protected };
    const lies = (n: number) => [{ asset: 'USDC', amount: String(n) }];
    const places: Lying[] = [
      { id: 'wallet-1', where: 'wallet', coins: lies(inWallet(c, read.wallet)), block: read.wallet, at: Date.now() },
      { id: 'protected', where: 'protected', coins: lies(inProtected(c, read.protected)), read: of, at: Date.now() },
    ];
    const ways = c.moves.flatMap((one, i): Way[] => {
      const { to, amount, block } = one;
      const way = { id: `0x${i}`, to, asset: 'USDC', amount: String(amount), takes: String(amount), there: true, read: of, block } as const;
      // The wallet's own list says what left it. What came back is said by the protected account itself.
      if (to === 'protected')
        return read.list !== null && block <= read.list ? [{ ...way, from: 'wallet', debit: { id: 'wallet-1', block } }] : [];
      return block <= read.protected ? [{ ...way, from: 'protected' }] : [];
    });
    const seen = once('ann', places, { value: ways, at: Date.now() });
    if (!('value' in seen)) throw new Error('nothing was said');
    const flies = seen.value.reduce((sum, one) => sum + Number(one.amount), 0);
    return { apart: seen.apart === true, sum: inWallet(c, read.wallet) + inProtected(c, read.protected) + flies, seen };
  };
}
const whole = (c: Chain, wallet: number) => START.wallet + START.protected - paidBy(c, wallet);
const into: Chain = { moves: [{ to: 'protected', amount: 50, block: 20 }], paid: [] };

// Catches: "Everything you have $11,038.62" for $10,988.62 for a minute, and a month that opened $50 too high, on the laptop after $50 had gone into
// protected money from the phone: the wallet's list came after the page's first look, and the money had arrived before it (the beta, 2 Jan 2027).
it('doesn’t count again what had arrived before the page was opened', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const look = page(into);
  expect(look({ wallet: 25, protected: 25, list: null })).toMatchObject({ apart: false, sum: 1_500 });
  for (const at of [25, 26, 40]) {
    expect(look({ wallet: at, protected: at, list: 25 })).toMatchObject({ apart: false, sum: 1_500, seen: { value: [], flying: [] } });
    vi.advanceTimersByTime(5_000);
  }
});

it('counts it as on its way for exactly as long as protected money was read before its block', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const look = page(into);
  look({ wallet: 10, protected: 10, list: 10 });
  const flies = { apart: false, sum: 1_500, seen: { value: [{ id: '0x0', amount: '50' }], flying: ['0x0'] } };
  expect(look({ wallet: 21, protected: 19, list: 21 })).toMatchObject(flies);
  // However long that takes: no clock ends it.
  vi.advanceTimersByTime(60_000);
  expect(look({ wallet: 80, protected: 19, list: 80 })).toMatchObject(flies);
  expect(look({ wallet: 80, protected: 80, list: 80 })).toMatchObject({ apart: false, sum: 1_500, seen: { value: [], flying: [] } });
});

// Catches: the $50 in both places, or in neither, in the seconds before any list tells what the phone sent.
it('keeps the sum from before while one of the two places is behind and no list tells why', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const [twice, gone] = [page(into), page(into)];
  for (const look of [twice, gone]) look({ wallet: 10, protected: 10, list: 10 });
  expect(twice({ wallet: 19, protected: 21, list: 10 }).seen).toMatchObject({ apart: true, asks: true });
  expect(gone({ wallet: 21, protected: 19, list: 10 }).seen).toMatchObject({ apart: true, asks: true });
  for (const look of [twice, gone]) expect(look({ wallet: 21, protected: 21, list: 10 })).toMatchObject({ apart: false, sum: 1_500 });
});

// Catches: any sum that nobody ever had, whichever of the three is read first and whenever the page is opened.
it('never shows a sum that wasn’t there, there and back, whatever is read when', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  let seed = 7;
  const upTo = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
  let [shown, held, told, unlisted] = [0, 0, 0, 0];
  for (let story = 0; story < 800; story += 1) {
    const chain: Chain = {
      moves: Array.from({ length: 1 + upTo(3) }, () => ({
        to: upTo(2) ? ('wallet' as const) : ('protected' as const),
        amount: 30 + upTo(3) * 10,
        block: 12 + upTo(40),
      })),
      paid: Array.from({ length: upTo(3) }, () => ({ amount: 30 + upTo(3) * 10, block: 12 + upTo(40) })),
    };
    const look = page(chain);
    const opens = 10 + upTo(45);
    // On opening both places are read at the same moment, and the wallet's list a while later. From then on each has its own turn.
    const reads: { wallet: number; protected: number; list: number | null } = { wallet: opens, protected: opens, list: null };
    const [w, p, l, first] = [upTo(10), upTo(8), upTo(20), opens + upTo(6)];
    for (let now = opens; now < opens + 50; now += 1) {
      if (now % 10 === w) reads.wallet = now;
      if (now % 8 === p) reads.protected = now;
      if (now === first || (now > first && now % 20 === l)) reads.list = now;
      const { apart, sum, seen } = look(reads);
      told += seen.value.length;
      // Only one of the two places has it, and what would tell of it was read before it. A payment beside it can hide what changed: nobody can know of it then.
      const half = (one: Moved) => one.block <= reads.wallet !== one.block <= reads.protected;
      const untold = (one: Moved) => one.block > (one.to === 'wallet' ? reads.protected : (reads.list ?? 0));
      const hides = chain.moves.length + chain.paid.length > 1 && chain.moves.some((one) => half(one) && untold(one));
      if (hides) unlisted += 1;
      else if (apart) held += 1;
      else {
        shown += 1;
        expect(sum, JSON.stringify({ story, now, reads, chain })).toBe(whole(chain, reads.wallet));
      }
      vi.advanceTimersByTime(1_000);
    }
  }
  expect(shown).toBeGreaterThan(held * 2);
  expect(told).toBeGreaterThan(100);
  expect(unlisted).toBeLessThan(shown / 5);
});

// Catches: the same dollars twice, where another transfer takes what the first one explained.
it('counts two of the same amount on their own', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const look = page({
    moves: [
      { to: 'protected', amount: 50, block: 20 },
      { to: 'protected', amount: 50, block: 24 },
    ],
    paid: [],
  });
  look({ wallet: 10, protected: 10, list: 10 });
  expect(look({ wallet: 25, protected: 22, list: 25 })).toMatchObject({ apart: false, sum: 1_500, seen: { value: [{ id: '0x1' }] } });
  expect(look({ wallet: 25, protected: 26, list: 25 })).toMatchObject({ apart: false, sum: 1_500, seen: { value: [] } });
});
