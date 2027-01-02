import { afterEach, expect, it, vi } from 'vitest';
import { createOnce, type Lying, type Way } from './once';

afterEach(() => void vi.useRealTimers());

interface Moved {
  readonly id: string;
  readonly to: 'wallet' | 'savings';
  readonly amount: number;
  /** The service decided it at the first block, and it was in the second. */
  readonly from: number;
  readonly lands: number;
}
interface Chain {
  readonly moves: readonly Moved[];
  /** Paid to somebody out of the wallet. */
  readonly paid: readonly { readonly amount: number; readonly block: number }[];
}
const START = { wallet: 1_000, savings: 5_000 };
const until = <T extends { readonly amount: number }>(all: readonly T[], keep: (one: T) => boolean) =>
  all.filter(keep).reduce((sum, one) => sum + one.amount, 0);
const paidBy = ({ paid }: Chain, block: number) => until(paid, (one) => one.block <= block);
const inWallet = (c: Chain, block: number) =>
  START.wallet -
  paidBy(c, block) +
  until(c.moves, (m) => m.to === 'wallet' && m.lands <= block) -
  until(c.moves, (m) => m.to === 'savings' && m.lands <= block);
const inSavings = (c: Chain, block: number) =>
  START.savings +
  until(c.moves, (m) => m.to === 'savings' && m.lands <= block) -
  until(c.moves, (m) => m.to === 'wallet' && m.lands <= block);

/** One look at a page that read the wallet at one block and the savings at another. A block is a second here. */
function page(c: Chain, saysBlock = false) {
  const once = createOnce();
  return (wallet: number, savings: number) => {
    const places: Lying[] = [
      { id: 'wallet-1', where: 'wallet', coins: [{ asset: 'USDC', amount: String(inWallet(c, wallet)) }], block: wallet, at: Date.now() },
      { id: 'savings', where: 'savings', coins: [{ asset: 'USDC', amount: String(inSavings(c, savings)) }], at: Date.now() },
    ];
    const ways = c.moves.flatMap((m): Way[] =>
      m.from > savings
        ? []
        : [
            {
              id: m.id,
              from: m.to === 'wallet' ? 'savings' : 'wallet',
              to: m.to,
              asset: 'USDC',
              amount: String(m.amount),
              takes: String(m.amount),
              read: { id: 'wallet-1', block: savings },
              ...(m.lands <= savings ? { there: true as const, ...(saysBlock ? { block: m.lands } : {}) } : { unsaid: true as const }),
            },
          ],
    );
    const seen = once('ann', places, { value: ways, at: Date.now() });
    if (!('value' in seen)) throw new Error('nothing was said');
    const flies = seen.value.reduce((sum, one) => sum + Number(one.amount), 0);
    return { apart: seen.apart === true, sum: inWallet(c, wallet) + inSavings(c, savings) + flies, seen };
  };
}
const whole = (c: Chain, wallet: number) => START.wallet + START.savings - paidBy(c, wallet);

// Catches: $70 too much for 13 seconds, because a payment and what savings brought back for it lay between two reads of the wallet, so that it never rose.
it('counts what came back once, where the wallet stands as before', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const look = page({ moves: [{ id: 'fill', to: 'wallet', amount: 70, from: 12, lands: 14 }], paid: [{ amount: 70, block: 11 }] });
  expect(look(10, 10)).toMatchObject({ apart: false, sum: 6_000 });
  // The savings say it first, and the wallet was read before it: it is on its way, and counted.
  expect(look(10, 13)).toMatchObject({ apart: false, sum: 6_000 });
  expect(look(10, 15)).toMatchObject({ apart: false, sum: 6_000, seen: { flying: ['fill'] } });
  // Then the wallet has $1,000 as before, and it is $70 less in all.
  expect(look(20, 15)).toMatchObject({ apart: false, sum: 5_930, seen: { value: [], flying: [] } });
});

// Catches: any sum that nobody ever had, in whichever order the two places are read, with payments in between.
it('never shows a sum that wasn’t there, whatever is read when', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  let seed = 7;
  const upTo = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
  let [shown, held, told, unlisted] = [0, 0, 0, 0];
  for (let story = 0; story < 600; story += 1) {
    const moves = Array.from({ length: 1 + upTo(3) }, (_, i): Moved => {
      const from = 12 + upTo(40);
      return { id: `m${i}`, to: upTo(2) ? 'wallet' : 'savings', amount: 30 + upTo(3) * 10, from, lands: from + 1 + upTo(8) };
    });
    const chain = { moves, paid: Array.from({ length: upTo(4) }, () => ({ amount: 30 + upTo(3) * 10, block: 12 + upTo(40) })) };
    const look = page(chain);
    let [wallet, savings] = [10, 10];
    const [w, s] = [upTo(10), upTo(5)];
    for (let now = 10; now < 80; now += 1) {
      if (now % 10 === w) wallet = now;
      if (now % 5 === s) savings = now;
      const { apart, sum, seen } = look(wallet, savings);
      told += seen.value.length;
      // One that landed before the savings were read again, up to five seconds, is in no list yet: nobody can know of it.
      if (moves.some((m) => m.from > savings && m.lands <= wallet)) unlisted += 1;
      else if (apart) held += 1;
      else {
        shown += 1;
        expect(sum, JSON.stringify({ story, now, wallet, savings, chain })).toBe(whole(chain, wallet));
      }
      vi.advanceTimersByTime(1_000);
    }
  }
  // It mostly says something, and some of it was on its way.
  expect(shown).toBeGreaterThan(held * 2);
  expect(told).toBeGreaterThan(100);
  expect(unlisted).toBeLessThan(shown / 20);
});

// Catches: $500 gone or there twice on a page that opens right after a move, when the savings were read after its block and the wallet before it.
it('is right from the first look on, whenever the page opens', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  let [shown, held] = [0, 0];
  for (const to of ['wallet', 'savings'] as const)
    for (const amount of [40, 500])
      for (let wallet = 10; wallet <= 30; wallet += 1)
        for (let savings = 10; savings <= 30; savings += 1) {
          const chain: Chain = { moves: [{ id: 'one', to, amount, from: 14, lands: 20 }], paid: [{ amount: 30, block: 19 }] };
          // It landed before the savings were read at all since they decided it: nobody can know of it.
          if (savings < 14 && wallet >= 20) continue;
          const look = page(chain, true);
          for (const [w, s] of [
            [wallet, savings],
            [wallet, savings],
            [Math.max(wallet, 21), Math.max(savings, 21)],
          ] as const) {
            const { apart, sum } = look(w, s);
            if (apart) held += 1;
            else {
              shown += 1;
              expect(sum, JSON.stringify({ to, amount, wallet, savings, w, s })).toBe(whole(chain, w));
            }
            vi.advanceTimersByTime(1_000);
          }
        }
  expect(shown).toBeGreaterThan(held * 2);
  expect(held).toBeGreaterThan(0);
});

// Catches: a total that stands still for ever, once the savings stopped answering in the middle of a move.
it('doesn’t wait for an answer that never comes', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const look = page({ moves: [{ id: 'fill', to: 'wallet', amount: 70, from: 12, lands: 40 }], paid: [] });
  look(10, 10);
  look(10, 13);
  expect(look(20, 13).apart).toBe(true);
  vi.advanceTimersByTime(14_000);
  expect(look(30, 13).apart).toBe(false);
});
