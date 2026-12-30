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

/** Every sum the page shows, with the second. */
function sumsOf(heard: Heard, way: Omit<Way, 'there'>, sent: boolean) {
  const once = createOnce();
  const sums: { t: number; sum: number }[] = [];
  let clock = 0;
  // `vi.setSystemTime` makes several dates for each of the many thousand moments, and nothing here asks for more than the time
  Date.now = () => clock;
  TICKS.forEach((t, i) => {
    const [inTrading, inWallet, said, worth] = [heard.trading[i]!, heard.wallet[i]!, heard.list[i]!, heard.worth[i]!];
    clock = 1_800_000_000_000 + t * 1000;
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
  });
  return sums;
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
  const known = new Map<string, ReturnType<typeof sumsOf>>();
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
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const sums = shown({ trading, wallet, list });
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
    const shown = showing({ ...truth, sent: true }, way);
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let wallet = -20; wallet > -30; wallet--)
        for (let list = -20; list > -35; list--) {
          const sums = shown({ trading, wallet, list }).map((one) => one.sum);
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
    const shown = showing({ ...truth, sent: true }, way);
    for (let trading = -20; trading > -22; trading -= 0.5)
      for (let worth = -20; worth > -22; worth -= 0.5)
        for (let wallet = -20; wallet > -30; wallet -= 3) {
          const sums = shown({ trading, wallet, list: -20, worth });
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

// --- measuring only, never for main
import { Session } from 'node:inspector';
import { afterAll as afterAllM, beforeAll as beforeAllM } from 'vitest';
const sessionM = new Session();
interface ModuleM { id: string; evaluated: boolean; meta?: { externalize?: string } }
const spansM: { name: string; from: number; to: number; mods: number }[] = [];
const modsM = () => [...(globalThis as unknown as { __vitest_worker__: { evaluatedModules: { idToModuleMap: Map<string, ModuleM> } } }).__vitest_worker__.evaluatedModules.idToModuleMap.values()].filter((m) => m.evaluated && !m.meta?.externalize);
import { afterEach as afterEachM, beforeEach as beforeEachM } from 'vitest';
let fromM = 0;
let startM = 0;
beforeEachM(() => void (fromM = performance.now()));
afterEachM(({ task }) => void spansM.push({ name: task.name, from: fromM - startM, to: performance.now() - startM, mods: modsM().length }));
interface FrameM { functionName: string; url: string; lineNumber: number }
interface NodeM { id: number; callFrame: FrameM; children?: number[] }
interface ProfileM { nodes: NodeM[]; samples: number[]; timeDeltas: number[] }
const postM = (m: string, p?: object) =>
  new Promise<unknown>((ok, no) => sessionM.post(m as never, p as never, ((e: Error | null, r: unknown) => (e ? no(e) : ok(r))) as never));
beforeAllM(async () => {
  sessionM.connect();
  await postM('Profiler.enable');
  await postM('Profiler.setSamplingInterval', { interval: 500 });
  await postM('Profiler.start');
  startM = performance.now();
});
afterAllM(async () => {
  const { profile: p } = (await postM('Profiler.stop')) as { profile: ProfileM };
  const by = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  let total = 0;
  for (const t of p.timeDeltas) total += t / 1000;
  const [self, incl] = [new Map<string, number>(), new Map<string, number>()];
  const plus = (m: Map<string, number>, k: string, t: number) => m.set(k, (m.get(k) ?? 0) + t);
  const name = (c: FrameM) => `${c.functionName || '(anon)'} ${c.url.split('/').slice(-2).join('/')}:${c.lineNumber + 1}`;
  p.samples.forEach((s, i) => {
    const t = p.timeDeltas[i]! / 1000;
    plus(self, name(by.get(s)!.callFrame), t);
    const seen = new Set<string>();
    for (let x: number | undefined = s; x; x = parent.get(x)) {
      const q = name(by.get(x)!.callFrame);
      if (!seen.has(q)) {
        seen.add(q);
        plus(incl, q, t);
      }
    }
  });
  // idle in each test
  let clock = 0;
  const idle = spansM.map(() => 0);
  let between = 0;
  p.samples.forEach((s: number, i: number) => {
    clock += p.timeDeltas[i] / 1000;
    if (by.get(s)!.callFrame.functionName !== '(idle)') return;
    const at = spansM.findIndex((one) => clock >= one.from && clock <= one.to);
    if (at < 0) between += p.timeDeltas[i] / 1000;
    else idle[at]! += p.timeDeltas[i] / 1000;
  });
  // what loading each file costs: everything below its own outermost function, without what it calls in other files' outermost ones
  const load = new Map<string, number>();
  p.samples.forEach((s: number, i: number) => {
    for (let x: number | undefined = s; x; x = parent.get(x)) {
      const c = by.get(x)!.callFrame;
      const up = by.get(parent.get(x) ?? -1)?.callFrame.functionName;
      if (up === '_runInlinedModule' && c.url.includes('/src/')) return plus(load, c.url.split('/').slice(-4).join('/'), p.timeDeltas[i] / 1000);
    }
  });
  const rows = spansM.map((one, i) => [one.to - one.from, idle[i], one.name] as const);
  const out = [`total ${total.toFixed(0)}`, ...[...rows].sort((a, b) => b[0] - a[0]).slice(0, 9).map((r) => `${r[0].toFixed(0).padStart(6)} idle ${r[1]!.toFixed(0)} ${r[2].slice(0, 90)}`)];
  const top = (what: string, m: Map<string, number>, n: number) => out.push(what, ...[...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(6)} ${k}`));
  top('self', self, 30);
  top('inclusive', incl, 45);
  console.log(out.map((one) => 'PROF ' + one).join('\n'));
});
