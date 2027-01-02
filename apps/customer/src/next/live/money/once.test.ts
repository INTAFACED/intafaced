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

const TICKS = Array.from({ length: 131 }, (_, i) => -20 + i / 2);

/** What the page has of one answer at every moment, when it reads it in its own time: every so many seconds, from `from` on. */
const readEvery = <T>(of: (t: number) => T, every: number, from: number): readonly T[] =>
  TICKS.map((t) => {
    const last = from + Math.floor((t - from) / every) * every;
    // after a move signed here everything is read again at once
    return of(t >= 1 && last < 1 ? 1 : last);
  });
interface Heard {
  readonly trading: readonly number[];
  readonly wallet: readonly number[];
  readonly list: readonly ReturnType<Truth['list']>[];
  /** What trading is worth: another read than its cash. */
  readonly worth: readonly number[];
}

/** Of every sum the page shows: the highest, the lowest and the last one. */
interface Shown {
  readonly most: number;
  readonly least: number;
  readonly last: number;
}
const LIES = (id: 'trading' | 'wallet', n: number, worth?: number): Lying => ({
  id,
  where: id,
  coins: [{ asset: 'USDC', amount: String(n) }],
  ...(worth === undefined ? {} : { worth: String(worth) }),
});
function sumsOf(heard: Heard, way: Omit<Way, 'there'>, sent: boolean): Shown {
  const once = createOnce();
  let [most, least, last] = [-Infinity, Infinity, NaN];
  const [flies, there, unsaid]: Way[][] = [[{ ...way }], [{ ...way, there: true }], sent ? [{ ...way, unsaid: true }] : []];
  // what a place says is written down again only when it says something else
  let [trading, wallet] = [LIES('trading', heard.trading[0]!, heard.worth[0]!), LIES('wallet', heard.wallet[0]!)];
  let clock = 0;
  // `vi.setSystemTime` makes several dates for each of the many thousand moments, and nothing here asks for more than the time
  Date.now = () => clock;
  TICKS.forEach((t, i) => {
    const [inTrading, inWallet, said, worth] = [heard.trading[i]!, heard.wallet[i]!, heard.list[i]!, heard.worth[i]!];
    clock = 1_800_000_000_000 + t * 1000;
    if (i > 0 && (inTrading !== heard.trading[i - 1] || worth !== heard.worth[i - 1])) trading = LIES('trading', inTrading, worth);
    if (i > 0 && inWallet !== heard.wallet[i - 1]) wallet = LIES('wallet', inWallet);
    const ways = said === true ? there! : said === 'flies' ? flies! : t >= -1 ? unsaid! : [];
    const between = once('ann', [trading, wallet], { value: ways, at: Date.now() });
    const away = 'value' in between ? between.value.reduce((sum, one) => sum + Number(one.amount), 0) : 0;
    if (!between.apart) last = worth + inWallet + away;
    [most, least] = [Math.max(most, last), Math.min(least, last)];
  });
  return { most, least, last };
}

/**
 * Many phases give the page exactly the same to read at every moment. What it shows of that is worked out once for each test, and compared for every
 * phase.
 */
function showing(truth: Truth, way: Omit<Way, 'there'>) {
  const makes = (at: number) => truth.trading(at) + (Math.round(Math.abs(at) * 7) % 19) - 9;
  const reads = {
    trading: remembered((from) => readEvery(truth.trading, 2, from)),
    wallet: remembered((from) => readEvery(truth.wallet, 10, from)),
    list: remembered((from) => readEvery(truth.list, 15, from)),
    worth: remembered((from) => readEvery(makes, 2, from)),
  };
  const known = new Map<string, Shown>();
  return (phase: { trading: number; wallet: number; list: number; worth?: number }) => {
    const trading = reads.trading(phase.trading);
    const [wallet, list] = [reads.wallet(phase.wallet), reads.list(phase.list)];
    const worth = phase.worth === undefined ? trading : reads.worth(phase.worth);
    const key = [trading.key, wallet.key, list.key, worth.key].join(';');
    const heard = { trading: trading.all, wallet: wallet.all, list: list.all, worth: worth.all };
    const sums = known.get(key) ?? sumsOf(heard, way, truth.sent === true);
    known.set(key, sums);
    return sums;
  };
}
function remembered<T>(of: (from: number) => readonly T[]) {
  const known = new Map<number, { readonly all: readonly T[]; readonly key: string }>();
  return (from: number) => {
    const all = known.get(from)?.all ?? of(from);
    const one = known.get(from) ?? { all, key: all.join() };
    known.set(from, one);
    return one;
  };
}

// Below, `expect` is only asked for a way the reads fall that doesn't hold, and then it says which: asking takes longer than the comparison itself.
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
    const shown = showing(truth, way);
    let ways = 0;
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const { most, last } = shown({ trading, wallet, list });
          ways += 1;
          if (most <= 10_000 && last === end) continue;
          const phase = JSON.stringify({ trading, wallet, list });
          expect(most, phase).toBeLessThanOrEqual(10_000);
          expect(last, phase).toBe(end);
        }
    expect(ways).toBe(600);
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
    const shown = showing({ ...truth, sent: true }, way);
    let ways = 0;
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const { most, least: lowest } = shown({ trading, wallet, list });
          ways += 1;
          if (most <= 10_000 && lowest >= least) continue;
          const phase = JSON.stringify({ trading, wallet, list });
          expect(most, phase).toBeLessThanOrEqual(10_000);
          expect(lowest, phase).toBeGreaterThanOrEqual(least);
        }
    expect(ways).toBe(600);
  });

  // Catches: the total $260 lower for half a second, between the read of trading's worth and the read of its cash.
  it.each([
    ['out of trading', QUICK, out, 9_999],
    ['into trading', IN, into, 10_000],
  ] as const)('%s, while trading’s two reads come one after the other and trades go on', (_, truth, way, least) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const shown = showing({ ...truth, sent: true }, way);
    let ways = 0;
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let worth = -20; worth > -22; worth -= 0.5)
        for (let wallet = -20; wallet > -30; wallet -= 3) {
          const { most, least: lowest } = shown({ trading, wallet, list: -20, worth });
          ways += 1;
          // its open trades make and lose up to 9 dollars
          if (most <= 10_009 && lowest >= least - 9) continue;
          const phase = JSON.stringify({ trading, worth, wallet });
          expect(most, phase).toBeLessThanOrEqual(10_009);
          expect(lowest, phase).toBeGreaterThanOrEqual(least - 9);
        }
    expect(ways).toBe(64);
  });

  // Catches: a form that says "$89 is on its way" beside a wallet that has it, because the exchange's list is read less often than the wallet.
  it('names what lies in the wallet while its list still says that it is on its way', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const [once, T] = [createOnce(), 1_800_000_000_000];
    const look = (t: number, way: Partial<Way> | null, wallet: string) => {
      vi.setSystemTime(T + t * 1000);
      const places: Lying[] = [
        { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: t < 2 ? '10000' : '9900' }], at: T + t * 1000 },
        { id: 'wallet', where: 'wallet', coins: [{ asset: 'USDC', amount: wallet }], at: T + t * 1000 },
      ];
      const now = once('ann', places, { value: way ? [{ ...out, ...way }] : [], at: Date.now() });
      return [now.flying, now.landed];
    };
    look(0, null, '0');
    expect(look(1, {}, '0')).toEqual([['1'], undefined]);
    expect(look(3, {}, '0')).toEqual([['1'], undefined]);
    expect(look(9, {}, '99')).toEqual([[], ['1']]);
    // Its list says it too: then there is nothing to name.
    expect(look(20, { there: true }, '99')).toEqual([[], undefined]);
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

  // Catches: $18.12 missing from the total while it was on its way, because somebody else's $250 reached the wallet meanwhile (Bombadil, 2 Jan 2027).
  it('takes no other payment for the one it waits for', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const T = 1_800_000_000_000;
    const play = () => {
      const once = createOnce();
      return (t: number, [wallet, block]: [string, number], whole: number | null | undefined, came?: number) => {
        vi.setSystemTime(T + t * 1000);
        const places: Lying[] = [
          { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: t < 1 ? '10000' : '9900' }], at: T + t * 1000 },
          { id: 'wallet-1', where: 'wallet', block, coins: [{ asset: 'USDC', amount: wallet }], at: T + t * 1000 },
        ];
        const arrival = { whole: { 'wallet-1': whole }, ...(came === undefined ? {} : { came: { id: 'wallet-1', block: came } }) };
        const now = once('ann', places, { value: t < 1 ? [] : [{ ...out, arrival }], at: Date.now() });
        return now.apart ? 'waits' : 'value' in now ? now.value.length : null;
      };
    };
    const other = play();
    expect([other(0, ['0', 10], 10), other(2, ['0', 10], 10)]).toEqual([0, 1]);
    // $250 came, and nobody can tell yet whether the $99 are among them. The wallet's own list does, and then the $99 are still on their way.
    expect(other(4, ['250', 12], 10)).toBe('waits');
    expect([other(6, ['250', 12], 12), other(30, ['250', 13], 13)]).toEqual([1, 1]);
    expect(other(40, ['349', 15], 13)).toBe(0);
    // Both came between two reads of the wallet: its list says with which block, and nothing counts twice.
    const both = play();
    expect([both(0, ['0', 10], 10), both(2, ['0', 10], 10), both(4, ['349', 12], 10)]).toEqual([0, 1, 'waits']);
    expect(both(6, ['349', 12], 12, 12)).toBe(0);
    // Its list has it with a later block than the one with the $250.
    const later = play();
    expect([later(0, ['0', 10], 10), later(2, ['0', 10], 10), later(4, ['250', 12], 14, 14)]).toEqual([0, 1, 1]);
    expect(later(6, ['349', 14], 14, 14)).toBe(0);
    // Nobody can read that list, or it stays behind: then the rise has to do, as before.
    const unread = play();
    expect([unread(0, ['0', 10], null), unread(2, ['0', 10], null), unread(4, ['250', 12], null)]).toEqual([0, 1, 0]);
    const behind = play();
    expect([behind(0, ['0', 10], 10), behind(2, ['0', 10], 10), behind(4, ['250', 12], 10), behind(25, ['250', 12], 10)]).toEqual([
      0,
      1,
      'waits',
      0,
    ]);
  });

  // Catches: $25 in the wallet and on its way as well, for 8 to 34 seconds: another payment had left the wallet just before, and its fall was taken for
  // this one leaving (Bombadil, 2 Jan 2027).
  describe('takes no other payment that left the wallet for the one it waits for', () => {
    const T = 1_800_000_000_000;
    const play = () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const once = createOnce();
      const sent: Way = { id: '0x25', from: 'wallet', to: 'trading', asset: 'USDC', amount: '25', takes: '25' };
      return (t: number, [wallet, block]: [string, number], way: Partial<Way> | null) => {
        vi.setSystemTime(T + t * 1000);
        const places: Lying[] = [
          { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: '9000' }], worth: '9000', at: T + t * 1000 },
          { id: 'wallet-1', where: 'wallet', block, coins: [{ asset: 'USDC', amount: wallet }], at: T + t * 1000 },
        ];
        const now = once('ann', places, { value: way ? [{ ...sent, ...way }] : [], at: Date.now() });
        return now.apart ? 'waits' : 'value' in now ? now.value.length : null;
      };
    };
    const upTo = (block: number | null) => ({ departs: { whole: { 'wallet-1': block } } });
    const mine = { unsaid: true, leftAt: T } as const;

    it.each(['60', '25', '13'])('where $%s went out before it was sent, and no block has it yet', (paid) => {
      const look = play();
      const after = String(961.05 - Number(paid));
      expect([look(-20, ['961.05', 10], null), look(-6, [after, 11], null)]).toEqual([0, 0]);
      // the wallet's own list is read less often than the wallet, and isn't whole up to that block yet
      for (const t of [1, 5, 9, 17]) expect(look(t, [after, 11], { ...mine, ...upTo(10) }), `${t} s`).toBe(0);
      expect(look(18, [after, 11], { ...mine, ...upTo(11) })).toBe(0);
      const gone = String(Number(after) - 25);
      expect(look(20, [gone, 12], { ...mine, ...upTo(12), debit: { id: 'wallet-1', block: 12 } })).toBe(1);
    });
    it('where the exchange lists it before the wallet was read again', () => {
      const look = play();
      look(-20, ['855.17', 10], null);
      look(-6, ['795.17', 11], null);
      expect(look(1, ['795.17', 11], { ...mine, ...upTo(11) })).toBe(0);
      for (const t of [2, 6, 10, 16]) expect(look(t, ['795.17', 11], { leftAt: T + 1000, ...upTo(11) }), `${t} s`).toBe(0);
      expect(look(17, ['770.17', 12], { leftAt: T + 1000, ...upTo(12), debit: { id: 'wallet-1', block: 12 } })).toBe(1);
    });
    it('where the other one leaves while this one waits: the wallet’s list says which of them it was', () => {
      const look = play();
      look(-5, ['961.05', 10], null);
      expect(look(1, ['961.05', 10], { ...mine, ...upTo(10) })).toBe(0);
      expect(look(4, ['901.05', 11], { ...mine, ...upTo(10) })).toBe('waits');
      expect(look(6, ['901.05', 11], { ...mine, ...upTo(11) })).toBe(0);
      expect(look(9, ['876.05', 12], { ...mine, ...upTo(12), debit: { id: 'wallet-1', block: 12 } })).toBe(1);
    });
    it('where as much went to somebody else a moment before, and the wallet shows it only now', () => {
      const look = play();
      look(-5, ['961.05', 10], null);
      expect(look(1, ['936.05', 11], { ...mine, ...upTo(10) })).toBe('waits');
      expect(look(3, ['936.05', 11], { ...mine, ...upTo(11) })).toBe(0);
    });
    it('and it isn’t lost where more came in between the same two reads, so that the wallet only rose', () => {
      const look = play();
      look(-5, ['961.05', 10], null);
      expect(look(1, ['961.05', 10], { ...mine, ...upTo(10) })).toBe(0);
      expect(look(4, ['1436.05', 11], { ...mine, ...upTo(10) })).toBe('waits');
      expect(look(6, ['1436.05', 11], { ...mine, ...upTo(11), debit: { id: 'wallet-1', block: 11 } })).toBe(1);
    });
    // Catches: $120.005151 twice, sent 8.4 s after $250 of their own (Bombadil, 2 Jan 2027): one fall of the wallet, and it was the first one's.
    it.each([
      ['250', '120.005151', 'the larger first'],
      ['120.005151', '250', 'the smaller first'],
      ['250', '250', 'both alike'],
    ])('where the one before it was their own way to trading as well: %s, then %s (%s)', (one, two) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const once = createOnce();
      const way = (id: string, amount: string, sentAt: number, whole: number, block?: number): Way => ({
        ...{ id, from: 'wallet', to: 'trading', asset: 'USDC', amount, takes: amount, unsaid: true, leftAt: T + sentAt * 1000 },
        ...{ departs: { whole: { 'wallet-1': whole } }, ...(block === undefined ? {} : { debit: { id: 'wallet-1', block } }) },
      });
      const look = (t: number, [wallet, block]: [number, number], ...ways: Way[]) => {
        vi.setSystemTime(T + t * 1000);
        const places: Lying[] = [
          { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: '9607.6' }], worth: '9607.6', at: T + t * 1000 },
          { id: 'wallet-1', where: 'wallet', block, coins: [{ asset: 'USDC', amount: wallet.toFixed(6) }], at: T + t * 1000 },
        ];
        const now = once('ann', places, { value: ways, at: Date.now() });
        return now.apart ? 'waits' : 'value' in now ? now.value.map(({ id }) => id) : null;
      };
      const [all, after, last] = [1045.17, 1045.17 - Number(one), 1045.17 - Number(one) - Number(two)];
      expect(look(-5, [all, 10])).toEqual([]);
      expect(look(1, [all, 10], way('a', one, 0, 10))).toEqual([]);
      expect(look(9, [all, 10], way('a', one, 0, 10), way('b', two, 8.4, 10))).toEqual([]);
      // one fall, and the wallet's list hasn't come that far
      expect(look(10, [after, 11], way('a', one, 0, 10), way('b', two, 8.4, 10))).toBe('waits');
      for (const t of [12, 16, 20, 30])
        expect(look(t, [after, 11], way('a', one, 0, 11, 11), way('b', two, 8.4, 11)), `${t} s`).toEqual(['a']);
      // the exchange lists them, and the list still says where the second one lies
      const listed = (one: Way): Way => {
        const said: { -readonly [K in keyof Way]: Way[K] } = { ...one };
        delete said.unsaid;
        return said;
      };
      expect(look(31, [after, 11], listed(way('a', one, 0, 11, 11)), listed(way('b', two, 8.4, 11)))).toEqual(['a']);
      expect(look(32, [last, 12], listed(way('a', one, 0, 12, 11)), listed(way('b', two, 8.4, 12, 12)))).toEqual(['a', 'b']);
    });
    // Catches: $120.005151 too much, as in that game: nobody took the first one's fall, because the page was opened after it had left.
    it('where the page was opened between two of their own, and saw the wallet fall by the first', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const once = createOnce();
      const way = (id: string, amount: string, whole: number, more: Partial<Way>): Way => ({
        ...{ id, from: 'wallet', to: 'trading', asset: 'USDC', amount, takes: amount, departs: { whole: { 'wallet-1': whole } } },
        ...more,
      });
      const look = (t: number, [wallet, block]: [string, number], ...ways: Way[]) => {
        vi.setSystemTime(T + t * 1000);
        const places: Lying[] = [
          { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: '9607.6' }], worth: '9607.6', at: T + t * 1000 },
          { id: 'wallet-1', where: 'wallet', block, coins: [{ asset: 'USDC', amount: wallet }], at: T + t * 1000 },
        ];
        const now = once('ann', places, { value: ways, at: Date.now() });
        return now.apart ? 'waits' : 'value' in now ? now.value.map(({ id }) => id) : null;
      };
      const first = { leftAt: T, debit: { id: 'wallet-1', block: 11 } };
      const second = { unsaid: true, leftAt: T + 8_400 } as const;
      look(2, ['1045.17', 10], way('a', '250', 11, first));
      look(9, ['1045.17', 10], way('a', '250', 11, first), way('b', '120.005151', 11, second));
      expect(look(10, ['795.17', 12], way('a', '250', 11, first), way('b', '120.005151', 11, second))).not.toEqual(['a', 'b']);
      for (const t of [12, 16, 24])
        expect(look(t, ['795.17', 12], way('a', '250', 12, first), way('b', '120.005151', 12, second)), `${t} s`).toEqual(['a']);
    });
    it('and where nobody can read that list, a fall after it was sent still has to do', () => {
      const look = play();
      look(-5, ['961.05', 10], null);
      expect([look(1, ['961.05', 10], { ...mine, ...upTo(null) }), look(4, ['936.05', 11], { ...mine, ...upTo(null) })]).toEqual([0, 1]);
    });
  });

  // Catches: both transfers in trading and on their way as well, until the exchange's list said so: they had come between two reads, as one rise of $370.
  it.each([
    ['into trading', 'wallet', 'trading'],
    ['out of it', 'trading', 'wallet'],
  ] as const)('knows two that went %s between two reads of it, by what they are together', (_, from, to) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const once = createOnce();
    const way = (id: string, amount: string): Way => ({ id, from, to, asset: 'USDC', amount, takes: amount });
    const ways = [way('a', '250'), way('b', '120.005151'), way('c', '33')];
    const look = (t: number, trading: string, wallet: string) => {
      vi.setSystemTime(1_800_000_000_000 + t * 1000);
      const places: Lying[] = [
        { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: trading }], worth: trading, at: Date.now() },
        { id: 'wallet-1', where: 'wallet', coins: [{ asset: 'USDC', amount: wallet }], at: Date.now() },
      ];
      const now = once('ann', places, { value: t < 0 ? [] : ways, at: Date.now() });
      return now.apart ? 'waits' : 'value' in now ? now.value.map(({ id }) => id) : null;
    };
    look(-1, '9000', '1000');
    if (from === 'wallet') {
      // each left by itself
      for (const [t, left] of [
        [0, '750'],
        [1, '629.994849'],
        [2, '596.994849'],
      ] as const)
        look(t, '9000', left);
      expect(look(3, '9000', '596.994849')).toEqual(['a', 'b', 'c']);
      // with a cent of funding in the same change
      look(5, '9370.015151', '596.994849');
      // for four seconds the worth can have the third one too
      expect(look(10, '9370.015151', '596.994849')).toEqual(['c']);
      look(12, '9403.015151', '596.994849');
      expect(look(13, '9403.015151', '596.994849')).toEqual([]);
    } else {
      expect(look(1, '8629.994849', '1000')).toEqual(['a', 'b']);
      expect(look(3, '8596.994849', '1000')).toEqual(['a', 'b', 'c']);
    }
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

describe('money between the wallet and a protected account is counted once', () => {
  const HAD = 3000;
  /** The wallet is read every ten seconds and the account every eight. In between nobody knows, whichever comes first, that the other has changed. */
  function shown(to: 'wallet' | 'protected', phase: { wallet: number; protected: number }, said: number): number[] {
    const [once, from] = [createOnce(), to === 'wallet' ? 'protected' : 'wallet'] as const;
    const way: Way = { id: '0xtx', from, to, asset: 'USDC', amount: String(HAD), takes: String(HAD) };
    const lastRead = (t: number, every: number, first: number) => first + Math.floor((t - first) / every) * every;
    let whole = NaN;
    return TICKS.map((t) => {
      vi.setSystemTime(1_800_000_000_000 + t * 1000);
      const places = (
        [
          ['wallet', 10],
          ['protected', 8],
        ] as const
      ).map(([where, every]): Lying => {
        const read = lastRead(t, every, phase[where]);
        // the network has it two seconds after it was signed
        const there = read >= 2 === (where === to);
        return { id: where, where, coins: there ? [{ asset: 'USDC', amount: String(HAD) }] : [], at: 1_800_000_000_000 + read * 1000 };
      });
      const ways: Way[] = t < 0 ? [] : [{ ...way, ...(t < said ? { unsaid: true } : { there: true }) }];
      const now = once('ann', places, { value: ways, at: Date.now() });
      const on = 'value' in now ? now.value.reduce((sum, one) => sum + Number(one.amount), 0) : NaN;
      if (!now.apart) whole = places.reduce((sum, one) => sum + Number(one.coins?.[0]?.amount ?? 0), on);
      return whole;
    });
  }

  // Catches: $3,000 told twice, or not at all, for the seconds between the read of the wallet and the read of the account.
  it.each(['protected', 'wallet'] as const)('on its way into the %s one, however the reads fall', (to) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let wallet = -20; wallet > -30; wallet--)
      for (let kept = -20; kept > -28; kept--)
        for (const said of [3, 6, 12])
          expect(new Set(shown(to, { wallet, protected: kept }, said)), JSON.stringify({ wallet, kept, said })).toEqual(new Set([HAD]));
  });
});
