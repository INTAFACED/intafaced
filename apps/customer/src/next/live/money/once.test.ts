import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOnce, type Lying, type Way } from './once';

afterEach(() => void vi.useRealTimers());

/** What the exchange and the network really say, second by second, of 100 dollars between trading (10,000) and the wallet (0). */
interface Truth {
  readonly trading: (t: number) => number;
  readonly wallet: (t: number) => number;
  readonly list: (t: number) => Way['there'] | 'flies' | null;
  /** This browser sent it, and says so until the list does. */
  readonly sent?: true;
}
const at = (t: number, ...of: [number, number][]) => of.filter(([from]) => t >= from).at(-1)![1];
const OUT: Truth = {
  trading: (t) => at(t, [-99, 10_000], [0, 9_900]),
  wallet: (t) => at(t, [-99, 0], [10, 99]),
  // the exchange looks at the network, and says so a little later
  list: (t) => (t < 0 ? null : t < 12 ? 'flies' : true),
};
const BACK: Truth = {
  trading: (t) => at(t, [-99, 10_000], [0, 9_900], [12, 10_000]),
  wallet: () => 0,
  list: (t) => (t >= 0 && t < 12 ? 'flies' : null),
};
const IN: Truth = {
  trading: (t) => at(t, [-99, 9_900], [8, 10_000]),
  wallet: (t) => at(t, [-99, 100], [0, 0]),
  list: (t) => (t < 1 ? null : t < 8 ? 'flies' : true),
};
/** So quick that its list never says that it flies. */
const QUICK: Truth = { ...OUT, wallet: (t) => at(t, [-99, 0], [4, 99]), list: (t) => (t < 5 ? null : true) };
const QUICK_IN: Truth = { ...IN, trading: (t) => at(t, [-99, 9_900], [4, 10_000]), list: (t) => (t < 5 ? null : true) };

/** The page reads each of them in its own time. Every sum it shows, with the second. */
function shown(
  { trading, wallet, list, sent }: Truth,
  way: Omit<Way, 'there'>,
  phase: { trading: number; wallet: number; list: number; worth?: number },
) {
  const once = createOnce();
  const read = <T>(of: (t: number) => T, every: number, from: number, t: number): T => of(from + Math.floor((t - from) / every) * every);
  const sums: { t: number; sum: number }[] = [];
  for (let t = -20; t <= 45; t += 0.5) {
    vi.setSystemTime(1_800_000_000_000 + t * 1000);
    // after a move signed here everything is read again at once
    const now = <T>(of: (t: number) => T, every: number, from: number): T =>
      t >= 1 && from + Math.floor((t - from) / every) * every < 1 ? of(1) : read(of, every, from, t);
    const [inTrading, inWallet] = [now(trading, 2, phase.trading), now(wallet, 10, phase.wallet)];
    const said = now(list, 15, phase.list);
    const makes = (at: number) => trading(at) + (Math.round(Math.abs(at) * 7) % 19) - 9;
    const worth = phase.worth === undefined ? inTrading : now(makes, 2, phase.worth);
    const lies = (id: 'trading' | 'wallet', n: number): Lying => ({
      id,
      where: id,
      coins: [{ asset: 'USDC', amount: String(n) }],
      ...(id === 'trading' ? { worth: String(worth) } : {}),
    });
    const unsaid: Way[] = sent && t >= -1 ? [{ ...way, unsaid: true }] : [];
    const ways = said === null ? unsaid : [{ ...way, ...(said === true ? { there: true as const } : {}) }];
    const between = once('ann', [lies('trading', inTrading), lies('wallet', inWallet)], { value: ways, at: Date.now() });
    const flies = 'value' in between ? between.value.reduce((sum, one) => sum + Number(one.amount), 0) : 0;
    sums.push({ t, sum: between.apart ? sums.at(-1)!.sum : worth + inWallet + flies });
  }
  return sums;
}

describe('money on its way is counted once', () => {
  const out: Omit<Way, 'there'> = { id: '1', from: 'trading', to: 'wallet', asset: 'USDC', amount: '99', takes: '100' };
  const into: Omit<Way, 'there'> = { id: '2', from: 'wallet', to: 'trading', asset: 'USDC', amount: '100', takes: '100' };

  // Catches: $9,996.59 shown as $10,095.59 while $99 lay in the wallet and its list still said that it is on its way.
  it.each([
    ['one that arrives', OUT, out, 9_999],
    ['one that comes back', BACK, out, 10_000],
    ['one into trading', IN, into, 10_000],
    ['one that arrives before its list knows of it', QUICK, out, 9_999],
    ['one into trading before its list knows of it', QUICK_IN, into, 10_000],
  ] as const)('%s, however the reads fall', (_, truth, way, end) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const sums = shown(truth, way, { trading, wallet, list });
          const phase = JSON.stringify({ trading, wallet, list });
          expect(Math.max(...sums.map((one) => one.sum)), phase).toBeLessThanOrEqual(10_000);
          expect(sums.at(-1)!.sum, phase).toBe(end);
        }
  });

  // Catches: a withdrawal of $300 missing from the total for ten seconds, and the month that began $300 lower for as long.
  it.each([
    ['one that arrives', OUT, out, 9_999],
    ['one that comes back', BACK, out, 9_999],
    ['one that arrives before its list knows of it', QUICK, out, 9_999],
    ['one into trading', IN, into, 10_000],
    ['one into trading before its list knows of it', QUICK_IN, into, 10_000],
  ] as const)('%s is never missing where this browser sent it', (_, truth, way, least) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const sums = shown({ ...truth, sent: true }, way, { trading, wallet, list }).map((one) => one.sum);
          const phase = JSON.stringify({ trading, wallet, list });
          expect(Math.max(...sums), phase).toBeLessThanOrEqual(10_000);
          expect(Math.min(...sums), phase).toBeGreaterThanOrEqual(least);
        }
  });

  // Catches: the total $260 lower for half a second, between the read of trading's worth and the read of its cash.
  it.each([
    ['out of trading', QUICK, out, 9_999],
    ['into trading', IN, into, 10_000],
  ] as const)('%s, while trading’s two reads come one after the other and trades go on', (_, truth, way, least) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let worth = -20; worth > -22; worth -= 0.5)
        for (let wallet = -20; wallet > -30; wallet -= 3) {
          const sums = shown({ ...truth, sent: true }, way, { trading, wallet, list: -20, worth });
          const phase = JSON.stringify({ trading, worth, wallet });
          // its open trades make and lose up to 9 dollars
          expect(Math.max(...sums.map((one) => one.sum)), phase).toBeLessThanOrEqual(10_009);
          expect(Math.min(...sums.map((one) => one.sum)), phase).toBeGreaterThanOrEqual(least - 9);
        }
  });

  // Catches: "Arrived in your wallet" beside a wallet of $0 and $9 on its way, because the exchange's list was read before the wallet (the beta, 25 Dec 2026).
  it('stays on its way until its new place was read again, also when that place answers slowly', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const [once, T] = [createOnce(), 1_800_000_000_000];
    const look = (t: number, way: Partial<Way> | null, wallet: string, read: number) => {
      vi.setSystemTime(T + t * 1000);
      const places: Lying[] = [
        { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: t < 2 ? '10000' : '9900' }], at: T + t * 1000 },
        { id: 'wallet', where: 'wallet', coins: [{ asset: 'USDC', amount: wallet }], at: T + read * 1000 },
      ];
      const now = once('ann', places, { value: way ? [{ ...out, ...way }] : [], at: Date.now() });
      return [now.flying, 'value' in now ? now.value.length : null];
    };
    look(0, null, '0', 0);
    // its list knows it at once, before anybody saw it leave
    expect(look(1, { there: true }, '0', 0)).toEqual([['1'], 0]);
    expect(look(3, { there: true }, '0', 0)).toEqual([['1'], 1]);
    // twenty seconds without an answer from the wallet: nothing is told as there, and the sum doesn't fall
    expect(look(21, { there: true }, '0', 0)).toEqual([['1'], 1]);
    expect(look(22, { there: true }, '99', 22)).toEqual([[], 0]);
    // a wallet that says nothing, or of which only an old amount is known, is waited for no longer than ten minutes
    const never = createOnce();
    const silent = (t: number) => {
      vi.setSystemTime(T + t * 1000);
      const places: Lying[] = [{ id: 'wallet', where: 'wallet', coins: t === 0 ? [] : null, at: T + t * 1000 }];
      return never('ann', places, { value: t === 0 ? [out] : [{ ...out, there: true }], at: Date.now() }).flying;
    };
    expect([silent(0), silent(5), silent(300), silent(700)]).toEqual([['1'], ['1'], ['1'], []]);
  });

  // Catches: "Should arrive" for ten minutes on a page that can't read the wallet at all and shows no amount of it, while the exchange has long paid out (main's walk, 25 Dec 2026).
  it('takes its list’s word for a place that never answered, but not while it is still being read', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const T = 1_800_000_000_000;
    const said = (silent: boolean) => {
      const once = createOnce();
      return [0, 2, 5, 20].map((t) => {
        vi.setSystemTime(T + t * 1000);
        const places: Lying[] = [
          { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: t < 2 ? '10000' : '9900' }], at: T + t * 1000 },
          { id: 'wallet', where: 'wallet', coins: null, silent },
        ];
        return once('ann', places, { value: t < 2 ? [] : [{ ...out, ...(t < 5 ? {} : { there: true as const }) }], at: Date.now() }).flying;
      });
    };
    expect(said(true)).toEqual([[], ['1'], ['1'], []]);
    expect(said(false)).toEqual([[], ['1'], ['1'], ['1']]);
  });

  it('counts what was on its way before the page was opened, and forgets it with the person', () => {
    const lies: Lying[] = [{ id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: '9900' }] }];
    const once = createOnce();
    expect(once('ann', lies, { value: [out], at: 1 })).toMatchObject({ value: [{ id: '1', amount: '99' }] });
    // what had arrived before is there, however often its list says it again
    for (let i = 0; i < 2; i += 1)
      expect(once('ben', lies, { value: [{ ...out, there: true }], at: 1 })).toMatchObject({ value: [], flying: [] });
  });
});
// measured as it stands on main (#19407)
