/**
 * The net under every reader that may guess. It holds an order against the sentence it was made of, both ways: each fact in the order needs a word or a
 * figure behind it, and each word that changes an order has to be found in it. What fails is never offered: the one thing that doesn't fit is asked.
 */
import type { Draft, Market, MarketId, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { wordsIn } from './cover';
import type { Sort, Word } from './cover-words';
import { abs, div, mul, ONE, parse, text, ZERO, type Amount, type Look, type Mine } from './seen';
import type { Figure } from './talk-words';

/** One order, as facts. */
interface Fact {
  readonly line: string;
  readonly does: 'open' | 'close' | 'close all' | 'flip' | 'protect' | 'leverage' | 'margin' | 'cancel' | 'change' | 'tell' | 'other';
  readonly markets: readonly MarketId[];
  readonly side?: 'long' | 'short';
  /** A sum, a count and a price are told apart, so that "at 300" never passes for "$300". */
  readonly usd?: Amount;
  readonly units?: Amount;
  readonly share?: Amount;
  readonly risk?: Amount;
  readonly riskShare?: Amount;
  readonly lever?: Amount;
  readonly levels: readonly Amount[];
  readonly at?: Amount;
  readonly when?: Amount;
  readonly bare?: { readonly stop?: string; readonly target?: string };
}
const HUNDRED = 100n * ONE;
const num = (v: string | undefined): Amount | undefined => (v !== undefined && /^\d+(?:\.\d+)?$/.test(v) ? parse(v) : undefined);
const baseOf = (id: MarketId): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
const close = (a: Amount, b: Amount, permille = 6n): boolean => abs(a - b) * 1000n <= (a > b ? a : b) * permille;

function factOf(line: string, d: Draft, s: Mine): Fact {
  const base = { line, levels: [] as Amount[] };
  switch (d.do) {
    case 'open': {
      const size = d.size as { in: string; amount: string } | undefined,
        v = num(size?.amount);
      return {
        ...base, does: 'open', markets: [d.market], side: d.side as 'long' | 'short',
        ...(v === undefined ? {} : size!.in === 'base' ? { units: v } : size!.in === 'risk' ? { risk: v } : { usd: v }),
        lever: num((d as { leverage?: string }).leverage),
        levels: [num(d.stop as string), num(d.target as string)].flatMap((k) => (k === undefined ? [] : [k])),
        at: num((d as { price?: string }).price),
      }; // prettier-ignore
    }
    case 'close':
      return {
        ...base,
        does: 'close',
        markets: [d.market],
        share: num(d.share),
        at: num(d.price),
        levels: [num(d.stopTo), num(d.targetTo)].flatMap((k) => (k === undefined ? [] : [k])),
      };
    case 'close all':
      return {
        ...base,
        does: 'close all',
        markets: d.only ?? s.pos.map((p) => p.market).filter((m) => !d.except?.includes(m)),
        share: num(d.share) ?? ONE,
      };
    case 'protect':
      return {
        ...base,
        does: 'protect',
        markets: [d.market],
        levels: [num(d.stop), num(d.target)].flatMap((k) => (k === undefined ? [] : [k])),
        bare: { stop: d.stop, target: d.target },
      };
    case 'protect all':
      return {
        ...base,
        does: 'protect',
        markets: d.stops.map((k) => k.market),
        levels: d.stops.flatMap((k) => num(k.stop) ?? []),
        bare: { stop: 'all' },
      };
    case 'flip':
      return { ...base, does: 'flip', markets: [d.market] };
    case 'leverage':
      return { ...base, does: 'leverage', markets: [d.market], lever: num(d.leverage) };
    case 'margin':
      return { ...base, does: 'margin', markets: [d.market], usd: num(d.amount) };
    case 'cancel':
      return { ...base, does: 'cancel', markets: d.market ? [d.market] : [] };
    case 'change order': {
      const o = s.orders.find((k) => k.id === d.orderId);
      return { ...base, does: 'change', markets: o ? [o.market] : [], at: num(d.price), units: num(d.size) };
    }
    default:
      return { ...base, does: 'other', markets: [] };
  }
}
/** What a line says beyond its draft: the percentage and the sum as they were written. */
function written(f: Fact, line: string): Fact {
  const l = line.toLowerCase(),
    head = /^(?:close|long|short|buy|add|remove) (?:exactly )?/.exec(l)?.[0] ?? '',
    out: { -readonly [K in keyof Fact]: Fact[K] } = { ...f },
    pct = /^close (\d+(?:\.\d+)?)% /.exec(l)?.[1],
    exact = /^(?:close|long|short|buy) exactly (\d+(?:\.\d+)?) /.exec(l)?.[1],
    usd = /^(?:close|long|short|buy|add|remove) (?:\S+ )?\$(\d+(?:\.\d+)?)(?: |$)/.exec(l)?.[1],
    risk = / risk (\$?)(\d+(?:\.\d+)?)(%?)/.exec(l),
    free = /^(?:long|short|buy) \S+ (\d+(?:\.\d+)?)%/.exec(l)?.[1];
  void head;
  if (pct) out.share = (parse(pct) * ONE) / HUNDRED;
  if (exact) out.units = parse(exact);
  if (usd) out.usd = parse(usd);
  if (free) out.share = (parse(free) * ONE) / HUNDRED;
  if (risk) {
    if (risk[3]) out.riskShare = parse(risk[2]!);
    else out.risk = parse(risk[2]!);
    delete out.usd;
  }
  return out;
}
/** `wait` lines: "if btc-perp falls to 48000, short …". */
function factsOf(w: Want, s: Mine, strict: (line: string) => { readonly draft: Draft | null }, all: readonly Market[]): Fact | null {
  if (w.is === 'ask') return null;
  if (w.is === 'tell') {
    const m = /^tell me when (\S+) \S+ to (\S+)$/i.exec(w.line);
    return {
      line: w.line,
      does: 'tell',
      markets: m ? all.filter((k) => k.base.toLowerCase() === m[1]!.toLowerCase()).map((k) => k.id) : [],
      levels: [],
      when: num(m?.[2]),
    };
  }
  if (w.is === 'wait') {
    const m = /^if (\S+) \S+ to ([\d.]+), (.*)$/i.exec(w.line),
      inner = m ? strict(m[3]!).draft : null;
    if (!m) return null;
    const f = inner
      ? written(factOf(w.line, inner, s), m[3]!)
      : {
          line: w.line,
          does: 'open' as const,
          markets: all.filter((k) => m[3]!.toLowerCase().includes(k.id.toLowerCase())).map((k) => k.id),
          levels: [],
        };
    return {
      ...f,
      when: num(m[2]),
      markets: [...f.markets, ...all.filter((k) => k.id.toLowerCase() === m[1]!.toLowerCase()).map((k) => k.id)],
      ...(m[3]!.startsWith('short') ? { side: 'short' as const } : /^(?:long|buy)/.test(m[3]!) ? { side: 'long' as const } : {}),
    };
  }
  if (w.said.draft) return written(factOf(w.line, w.said.draft, s), w.line);
  const o = w.open;
  if (!o) return null;
  return {
    line: w.line, does: 'open', markets: [o.market], side: o.side, usd: num(o.usd), units: num(o.coins), lever: num(o.lever), at: num(o.at),
    ...(o.share ? { share: num(o.share) } : {}), ...(o.risk ? ('usd' in o.risk ? { risk: num(o.risk.usd) } : { riskShare: mul(num(o.risk.share)!, HUNDRED) }) : {}),
    levels: [num(o.stop), num(typeof o.target === 'string' ? o.target : undefined)].flatMap((k) => (k === undefined ? [] : [k])),
  }; // prettier-ignore
}

type Slot = 'usd' | 'units' | 'share' | 'risk' | 'riskShare' | 'lever' | 'level' | 'at' | 'when';
/** Which facts a figure can stand behind, itself or worked out. */
function backs(g: Figure, f: Fact, slot: Slot, v: Amount, x: { s: Mine; look: Look; all: readonly Market[] }): boolean {
  const reads = [g.v, ...g.or, ...(g.is === 'N' || g.is === 'D' ? [g.v * 1000n] : [])],
    same = reads.includes(v),
    m = f.markets[0],
    mark = m ? x.look.mark(m) : null,
    pos = x.s.pos.find((p) => p.market === m),
    from = f.at ?? mark,
    units = f.units ?? (f.usd !== undefined && from ? div(f.usd, from) : pos && f.share !== undefined ? mul(pos.size, f.share) : pos?.size),
    lev = f.lever ?? pos?.lev ?? (m ? x.s.setting(m)?.lev : undefined) ?? ONE,
    market = m ? x.look.market(m) : null;
  switch (slot) {
    case 'usd':
      if (g.is === 'C' || g.is === 'S') {
        const share = g.is === 'S' ? g.v * 100n : g.v,
          free = market ? x.s.money?.free(market, null, f.side ?? 'long') : null;
        return [free, x.s.money?.equity, mark && pos ? mul(pos.size, mark) : null].some((k) => !!k && close(v, (k * share) / HUNDRED));
      }
      return (
        (g.is === 'D' || g.is === 'N') && (same || close(v, mul(g.v, lev), 1n) || (g.is === 'N' && !!from && close(v, mul(g.v, from))))
      );
    case 'units':
      return g.is === 'S' ? v === g.v : (g.is === 'N' || g.is === 'D') && ((g.is === 'N' && same) || (!!from && close(mul(v, from), g.v)));
    case 'share': {
      if (g.is === 'S') return close(v, g.v, 1n) || close(ONE - v, g.v, 1n);
      if (g.is === 'C') return close(v, g.v / 100n, 1n) || close(ONE - v, g.v / 100n, 1n);
      const held = pos?.size ?? x.s.coins.find((c) => c.market === m)?.amount;
      return !!held && !!mark && (close(mul(held, v), g.v) || close(mul(mul(held, v), mark), g.v) || close(held - mul(held, v), g.v));
    }
    case 'risk':
      return (g.is === 'D' || g.is === 'N') && same;
    case 'riskShare':
      return (g.is === 'C' && g.v === v) || (g.is === 'S' && g.v * 100n === v);
    case 'lever':
      return (g.is === 'X' || g.is === 'N' || g.is === 'S') && (g.v === v || (!!pos && close(v, mul(pos.lev, g.v), 1n)));
    default: {
      if ((g.is === 'N' || g.is === 'D') && same) return true;
      const bases = [
        mark,
        f.at,
        pos && pos.size > ZERO ? div(pos.cost, pos.size) : null,
        pos?.stop?.price,
        pos?.target?.price,
        ...x.s.orders.filter((o) => o.market === m && o.price).map((o) => parse(o.price!)),
        slot === 'when' ? x.look.mark(f.markets.at(-1)!) : null,
      ];
      return bases.some((b) => {
        if (!b) return false;
        const way = abs(v - b);
        if (g.is === 'C' || g.is === 'S') {
          const c = g.is === 'S' ? g.v * 100n : g.v;
          return close(way, (b * c) / HUNDRED, 40n) || close(way, div((b * c) / HUNDRED, lev), 40n);
        }
        if (g.is === 'R') return f.levels.length > 1 || f.levels.includes(v);
        return (g.is === 'D' || g.is === 'N') && (close(way, g.v, 40n) || (!!units && close(mul(way, units), g.v, 40n)));
      });
    }
  }
}
const slots = (f: Fact): [Slot, Amount][] => [
  ...(['usd', 'units', 'risk', 'riskShare', 'lever', 'at', 'when'] as const).flatMap((k): [Slot, Amount][] =>
    f[k] === undefined ? [] : [[k, f[k]!]],
  ),
  // All of it needs no figure.
  ...(f.share !== undefined && f.share < ONE && f.units === undefined && f.usd === undefined
    ? ([['share', f.share]] as [Slot, Amount][])
    : []),
  ...f.levels.map((v): [Slot, Amount] => ['level', v]),
];

/** "All 45 of my LINK", "from 20 down to 10", "all three orders", "leave the other four": it tells what is there already, and is true. */
function known(g: Figure, facts: readonly Fact[], s: Mine): boolean {
  if (g.is !== 'N' && g.is !== 'X' && g.is !== 'D') return false;
  if (g.is === 'N' && facts.length === 1 && facts[0]!.does === 'cancel' && !facts[0]!.markets.length)
    return g.v === BigInt(s.orders.length) * ONE;
  return facts.some((f) =>
    f.markets.some((m) => {
      const pos = s.pos.find((p) => p.market === m),
        size = pos?.size ?? s.coins.find((c) => c.market === m)?.amount;
      // "The 7,600 target can go": the price it has.
      if (
        g.is !== 'X' &&
        (f.does === 'protect' || f.does === 'close') &&
        [pos?.stop?.price, pos?.target?.price].some((v) => v === g.v || v === g.v * 1000n)
      )
        return true;
      if (f.does === 'leverage') return g.is !== 'D' && pos?.lev === g.v;
      if (f.does === 'change' || f.does === 'cancel')
        return s.orders.some((o) => o.market === m && !!o.price && [g.v, g.v * 1000n].includes(parse(o.price)));
      if ((f.does !== 'close' && f.does !== 'flip') || !size || g.is !== 'N') return false;
      const goes = f.units ?? (f.share === undefined ? size : mul(size, f.share));
      return g.v === size || (goes < size && close(g.v, size - goes, 1n));
    }),
  );
}

const UNSURE = 'I’m not sure I got that right.';
/** Words that no reader has to place: they say how somebody feels, and nothing about the order. */
const LONGEST = 3;
/** The order, or the question that is left where a word or a fact has nothing behind it. */
export function proven(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  heard: Heard,
  strict: (line: string) => { readonly draft: Draft | null },
  /** Given, the words nobody knows are put in here instead of being asked about: then whoever calls decides about them. */
  strangers?: string[],
  /** The reader that made it is as good as sure: that a stock is bought and a trade closed needs no word of its own then. */
  trusted = false,
): Heard {
  const offers = heard.wants.filter((w) => w.is !== 'ask');
  if (!offers.length) return heard;
  const words = wordsIn(sentence, all);
  if (words === null) return { wants: [{ is: 'ask', words: `${UNSURE} Say it once more, shorter.`, next: [] }], sure: 2 };
  if (!Array.isArray(words)) return { wants: [words], sure: 2 };
  const facts = offers.flatMap((w) => factsOf(w, s, strict, all) ?? []),
    x = { s, look, all },
    ask = (q: string, next: readonly string[] = []): Heard => ({ wants: [{ is: 'ask', words: q, next }], sure: 2 });
  if (facts.length < offers.length) return ask(`${UNSURE} Say it once more, shorter.`);
  // What was put right counts from where it was put right.
  const real = (w: Word): boolean => !['fill', 'and', 'end', 'it', 'at', 'to', 'of', 'by', 'do', 'fix'].includes(w.sort),
    fixed = words.findLastIndex((w, i) => w.sort === 'fix' && words.slice(0, i).some(real) && words.slice(i + 1).some(real)),
    late = fixed < 0 ? words : words.slice(fixed + 1),
    has = (...k: Sort[]): boolean => words.some((w) => k.some((y) => w.can.has(y))),
    is = (...k: Sort[]): boolean => words.some((w) => k.includes(w.sort)),
    lines = offers.map((w) => w.line),
    opens = facts.filter((f) => f.does === 'open'),
    shuts = facts.filter((f) => f.does === 'close' || f.does === 'close all'),
    bases = new Set(facts.flatMap((f) => f.markets.map(baseOf)));

  // Which way.
  for (const f of opens) {
    const pos = s.pos.find((p) => p.market === f.markets[0]),
      grows = !!pos && (pos.dir === 1) === (f.side === 'long'),
      coin = (f.markets[0] ?? '').endsWith('-USDC');
    if (f.side === 'short' && !has('short', 'down', 'sell') && !(grows && has('add', 'double'))) return ask('Up or down?');
    if (
      f.side === 'long' &&
      !coin &&
      !has('long', 'up', 'buy') &&
      !(grows && has('add', 'double')) &&
      !(trusted && !pos && !has('short', 'down', 'sell', 'lever', 'flip') && !words.some((w) => w.fig?.is === 'X'))
    )
      return ask('Up or down?');
    if (f.side === 'long' && is('short') && !is('long', 'up', 'buy') && fixed < 0 && !has('close', 'flip')) return ask('Up or down?');
    if (coin && (is('short') || f.side === 'short') && opens.length === 1 && !shuts.length)
      return ask('The coin itself can only be bought. The coin, or a trade?');
  }
  // The coin itself, or a trade in it.
  const spoken = words.filter((w, i) => w.sort === 'coin' && !(w.said.startsWith('coin') && /^(?:N|S)\d+$/.test(words[i - 1]?.said ?? '')));
  if (spoken.length && ![...facts].some((f) => f.markets.some((m) => m.endsWith('-USDC')))) {
    const f = facts.find((k) => k.does === 'open' || k.does === 'close' || k.does === 'close all');
    if (f) {
      const base = baseOf(f.markets[0] ?? '');
      return ask(base ? `The ${base} coin itself, or a trade in it?` : 'The coins, or the trades?');
    }
  }
  for (const f of shuts)
    for (const m of f.does === 'close' ? f.markets : []) {
      const other = m.endsWith('-USDC')
          ? s.pos.some((p) => baseOf(p.market) === baseOf(m))
          : s.coins.some((c) => baseOf(c.market) === baseOf(m)),
        trade = is('trade', 'trades', 'long', 'short', 'lever', 'margin', 'stop', 'target') || words.some((w) => w.fig?.is === 'X');
      if (other && !spoken.length && !(trade && !m.endsWith('-USDC'))) return ask(`Your ${baseOf(m)} coins or the ${baseOf(m)} trade?`);
    }
  // Every market that was named, and none that wasn't.
  const named = late.filter((w, i) => w.sort === 'market' && !late.slice(0, i).some((y) => ['except', 'keep', 'not'].includes(y.sort)));
  for (const w of named) {
    if (!w.coin!.ms.some((m) => bases.has(m.base)) && !facts.some((f) => f.does === 'cancel' && !f.markets.length))
      return ask(`What about ${w.coin!.ms[0]?.base ?? w.coin!.said}?`);
  }
  const called = new Set(words.flatMap((w) => w.coin?.ms.map((m) => m.base) ?? []));
  for (const f of facts)
    if (f.does !== 'close all' && f.does !== 'cancel')
      for (const m of f.markets)
        if (
          called.size &&
          !called.has(baseOf(m)) &&
          !has(
            'all',
            'trades',
            'win',
            'lose',
            'stock',
            'crypto',
            'goods',
            'oldest',
            'newest',
            'biggest',
            'smallest',
            'best',
            'worst',
            'toplever',
            'lowlever',
            'only',
            'both',
          )
        )
          return ask(`${UNSURE} Which market?`);
  // Which of theirs: each word that chooses has to be true of all that is touched, and nothing it fits may be left out.
  const touched = facts
      .filter((f) => f.does !== 'open' && f.does !== 'cancel' && f.does !== 'change' && f.does !== 'tell')
      .flatMap((f) => f.markets),
    held = s.pos.filter((p) => touched.includes(p.market));
  if (held.length && !called.size) {
    const keep = (p: (typeof held)[number]): boolean =>
      (!is('win') || (p.profit ?? ZERO) > ZERO) && (!is('lose') || (p.profit ?? ZERO) < ZERO) && (!is('long', 'longs' as Sort) || is('short') || p.dir === 1) && (!is('short') || is('long') || p.dir === -1) &&
      (!is('stock') || all.find((m) => m.id === p.market)?.group === 'stock') && (!is('crypto') || all.find((m) => m.id === p.market)?.group === 'crypto'); // prettier-ignore
    if (!opens.length && !held.every(keep)) return ask('Which one?');
    if (!opens.length && has('all') && !is('except', 'keep', 'not') && s.pos.filter(keep).length !== held.length) return ask('Which ones?');
  }
  if (is('oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever') && !called.size && touched.length)
    return ask('Which one?', s.pos.length <= 4 ? [] : []);
  // "Stop at 15 percent of the stake": of the price it would be another stop.
  const ofMargin = words.some((w, i) => {
    let k = i + 1;
    while (words[k] && ['of', 'fill', 'it'].includes(words[k]!.sort)) k++;
    return w.fig?.is === 'C' && k > i + 1 && words[k]?.sort === 'margin';
  });
  if (ofMargin && facts.some((f) => / (?:stop|target) [\d.]+%/.test(f.line))) return ask(`${UNSURE} At which price?`);
  // The same worked out: 25 percent off the price is no 25 percent of the margin.
  if (
    ofMargin &&
    facts.some(
      (f) =>
        f.does === 'protect' &&
        f.levels.some((v) =>
          s.pos.some(
            (p) =>
              f.markets.includes(p.market) &&
              [look.mark(p.market), div(p.cost, p.size)].some(
                (from) =>
                  from !== null &&
                  from > ZERO &&
                  words.some((w) => w.fig?.is === 'C' && close(abs(div(v, from) - ONE) * 100n, w.fig.v, 30n)),
              ),
          ),
        ),
    ) &&
    s.pos.some((p) => p.lev !== ONE && facts.some((f) => f.markets.includes(p.market)))
  )
    return ask(`${UNSURE} At which price?`);
  // "Once I'm 50 dollars up": that isn't where a loss ends.
  if (
    is('up', 'gain') &&
    is('when') &&
    !is('stop', 'down', 'loss', 'lose') &&
    opens.some((f) => / stop /.test(f.line) && !/ target /.test(f.line))
  )
    return ask(`${UNSURE} Where should the target go?`);
  // Figures, both ways.
  const figs = (l: readonly Word[]): Figure[] => l.flatMap((w) => (w.fig ? [w.fig] : []));
  for (const g of figs(late)) {
    const count = g.is === 'N' && g.v === BigInt(Math.max(touched.length, facts.length)) * ONE;
    if (
      !count &&
      !earned(s, sentence, g.v) &&
      !known(g, facts, s) &&
      !facts.some(
        (f) =>
          slots(f).some(([slot, v]) => backs(g, f, slot, v, x)) ||
          (g.is === 'X' && f.markets.some((m) => s.pos.some((p) => p.market === m && p.lev === g.v))) ||
          (g.is === 'R' && / target /.test(f.line)) ||
          ((g.is === 'N' || g.is === 'D') && s.orders.some((o) => o.price && f.does !== 'open' && parse(o.price) === g.v)),
      )
    )
      return facts.length === 1 && facts[0]!.line.startsWith('flip ') && /stopp?(?!\p{L})/iu.test(sentence)
        ? ask('A flip goes on its own. Turn it round first, then set the stop for the new side.')
        : g.is === 'C' &&
            facts.length === 1 &&
            facts[0]!.line.startsWith('if ') &&
            /(?<!\p{L})(?:stopp?|target|ziel)(?!\p{L})/iu.test(sentence)
          ? ask('At which price should that be? A share of the price isn’t known before the order is in.')
          : ask(`I can’t place “${text(g.v)}${g.is === 'C' ? '%' : g.is === 'X' ? 'x' : ''}”. Is it the amount, the price or the stop?`);
  }
  for (const f of facts)
    for (const [slot, v] of slots(f)) {
      if (figs(words).some((g) => backs(g, f, slot, v, x))) continue;
      if (slot === 'lever' && s.pos.some((p) => p.market === f.markets[0] && p.lev === v)) continue;
      // "BTC isolated": how it is held changes, and its leverage stays.
      if (
        slot === 'lever' &&
        / (?:isolated|cross)$/.test(
          sentence
            .trim()
            .toLowerCase()
            .replace(/^(isolated|cross) (.*)$/, '$2 $1')
            .replace(/ margin$/, ''),
        ) &&
        !words.some((w) => w.fig)
      )
        continue;
      if (slot === 'share' && has('halve') && close(v, ONE / 2n)) continue;
      if (slot === 'level' && has('entry')) continue;
      if ((slot === 'units' || slot === 'usd') && has('double', 'flip')) continue;
      if (slot === 'usd' && (has('free', 'proceeds') || is('all'))) continue;
      return ask(
        slot === 'usd' || slot === 'units' || slot === 'share' || slot === 'risk' || slot === 'riskShare'
          ? 'How much should it be?'
          : slot === 'lever'
            ? 'With how much leverage?'
            : `${UNSURE} At which price?`,
      );
    }
  // A condition, and what its money is of.
  if (is('when') && !facts.some((f) => f.when !== undefined || f.at !== undefined || f.levels.length || f.does === 'tell'))
    return ask('Now, or only when the price gets there?');
  if (words.some((w, i) => w.fig && (w.fig.is === 'C' || w.fig.is === 'S') && words.slice(i + 1, i + 5).some((y) => y.sort === 'account')))
    return ask('A share of everything in the account, or of what is free?');
  if (has('proceeds') && is('proceeds') && opens.length && shuts.length && !shuts.some((f) => f.markets.some((m) => m.endsWith('-USDC'))))
    return ask('How much of it should go in?');
  if (
    is('margin') &&
    opens.length &&
    !opens.some((f) =>
      figs(words).some((g) => (g.is === 'D' || g.is === 'N') && f.usd !== undefined && close(f.usd, mul(g.v, f.lever ?? ONE), 1n)),
    ) &&
    !words.some((w) => w.fig?.is === 'C')
  )
    return ask('Is that your own money in it, or the size of the whole trade?');
  if (is('except', 'keep') && facts.some((f) => /(?:everything|all longs|all shorts)$/.test(f.line))) return ask('Which ones?');
  // What was asked for by name: a stop, a target, a turn, an order taken back.
  if (is('stop') && !facts.some((f) => / (?:no )?stop(?: |$)|, stop to/i.test(f.line) || f.bare?.stop))
    return ask('Where should the stop go?');
  if (is('target') && !facts.some((f) => / (?:no )?target(?: |$)/i.test(f.line) || f.at !== undefined || f.bare?.target))
    return ask('Where should the target go?');
  if (is('cancel') && !facts.some((f) => f.does === 'cancel' || f.does === 'change' || / no (?:stop|target)/.test(f.line)) && fixed < 0)
    return ask('Close the trade, or cancel an order that waits?');
  if (facts.some((f) => f.does === 'flip') && !has('flip', 'short', 'long')) return ask('Turn it round?');
  if (
    shuts.length &&
    !has('close', 'sell', 'out', 'halve', 'cancel', 'target', 'stop', 'short', 'down') &&
    // Without such a word something of theirs has to be named, and hardly a word may be strange: "glad HYPE is carrying the squad" is no order.
    !(
      trusted &&
      shuts.every((f) => f.usd === undefined) &&
      (called.size > 0 || is('trade', 'trades', 'long', 'short', 'win', 'lose')) &&
      !words.some((w, i) => w.sort === 'none' && words[i + 1]?.sort === 'trades') &&
      words.filter((w) => w.sort === 'unknown').length < 3
    )
  )
    return ask(`${UNSURE} Close it?`);
  // A word nobody knows may be the one that changes it. The order is one press away, and never stands ready by itself.
  const odd = words
    .filter(
      (w) =>
        w.sort === 'unknown' &&
        w.said.length > LONGEST &&
        !(
          /^(?:isolated|isoliert|cross)$/.test(w.said) &&
          facts.every((f) => f.does === 'change' || f.does === 'leverage' || /\d+x|isolated|cross/.test(f.line))
        ),
    )
    .map((w) => w.said);
  if (strangers) strangers.push(...words.filter((w) => w.sort === 'unknown').map((w) => w.said));
  else if (odd.length) return ask(`I don’t know “${odd[0]!}” here. Is this what you mean?`, lines.length === 1 ? lines : []);
  return heard;
}

/** What is in the sentence besides the order: something they ask, or something that isn't to happen. */
const ASIDE =
  /\?(?=.*\p{L})|(?<!\p{L})(?:hab(?:e)? ich (?:überhaupt|ueberhaupt|noch|genug|denn)|do i (?:even |still )?(?:have|own|need)|have i got|figure for|tell me|sag mir|zeig|show)(?!\p{L})/iu;
/**
 * The order of the reader that has learned how people talk, where the one that knows every word is at a loss. It stands only with a proof behind all of it:
 * each fact has its word, each figure and each name its place, and a word nobody knows is none that could turn, count or compare.
 */
export function vouched(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  guess: Heard | null,
  strict: (line: string) => { readonly draft: Draft | null },
  careful: (word: string) => boolean,
): Heard | null {
  if (!guess?.wants.length || guess.wants.some((w) => w.is === 'ask') || guess.fact || ASIDE.test(sentence)) return null;
  const strange: string[] = [];
  if (proven(s, look, all, sentence, guess, strict, strange) !== guess) return null;
  const words = wordsIn(sentence, all);
  if (!Array.isArray(words) || strange.length > 3 || strange.some(careful)) return null;
  if (words.some((w) => w.sort === 'not' || w.sort === 'keep' || w.sort === 'except')) return null;
  const facts = guess.wants.flatMap((w) => factsOf(w, s, strict, all) ?? []);
  const holds = facts.every((f) => {
    const pos = s.pos.find((p) => p.market === f.markets[0]);
    switch (f.does) {
      case 'open':
        // "Nibble at my wallet's bitcoin": beside a word nobody knows, more of a coin they have has to be bought in so many words.
        if (strange.length && s.coins.some((k) => f.markets.includes(k.market)) && !words.some((w) => w.sort === 'buy' || w.sort === 'add'))
          return false;
        return f.usd !== undefined || f.units !== undefined || f.share !== undefined || f.risk !== undefined || f.riskShare !== undefined;
      case 'close all':
      case 'flip':
        return !strange.length;
      // What is so already was hardly the wish.
      case 'leverage':
        return pos?.lev !== f.lever;
      case 'protect':
        return !f.levels.length || !f.levels.every((v) => v === pos?.stop?.price || v === pos?.target?.price);
      case 'change':
        return f.at === undefined || !s.orders.some((o) => f.markets.includes(o.market) && !!o.price && parse(o.price) === f.at);
      case 'other':
        return false;
      default:
        return true;
    }
  });
  return holds ? guess : null;
}

/** "The coins": the learned reader writes the trade for both, so what it closes is the coin itself where the coins were named and no trade was. */
export function itself(s: Mine, all: readonly Market[], sentence: string, heard: Heard, strict: (line: string) => Said): Heard {
  const words = wordsIn(sentence, all);
  if (!Array.isArray(words)) return heard;
  const coins = words.some((w, i) => w.sort === 'coin' && !(w.said.startsWith('coin') && /^(?:N|S)\d+$/.test(words[i - 1]?.said ?? '')));
  if (!coins || words.some((w) => ['trade', 'trades', 'long', 'short', 'lever', 'margin'].includes(w.sort))) return heard;
  return {
    ...heard,
    wants: heard.wants.map((w) => {
      const m = w.is === 'order' ? /^close (?:\S+ )*?(\S+)-PERP(?= |$)/.exec(w.line)?.[1] : undefined;
      if (w.is !== 'order' || !m || !s.coins.some((c) => c.market === `${m}-USDC`)) return w;
      const line = w.line.replace(`${m}-PERP`, `${m}-USDC`);
      return { is: 'order', line, said: strict(line) };
    }),
  };
}
/** The two readers say things that can't both be meant: another deed, another market, another way, or another part of it. */
export function clash(
  s: Mine,
  all: readonly Market[],
  a: Heard,
  b: Heard,
  strict: (line: string) => { readonly draft: Draft | null },
  sentence: string,
): boolean {
  // It heard a part of the same, or took the order that waits for a new one: the reader that knows every word has both.
  const [la, lb] = [a, b].map((h) => h.wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line.toLowerCase()])));
  if (a.every && lb!.length > 0 && lb!.length < la!.length && lb!.every((l) => la!.includes(l))) return false;
  // "Half of all my coins" is no half of the trades.
  if (
    a.every &&
    lb!.length === 1 &&
    /everything/.test(lb![0]!) &&
    la!.every((l) => l.endsWith('-usdc')) &&
    /(?<!\p{L})(?:coins?|münzen|spot)(?!\p{L})/iu.test(sentence)
  )
    return false;
  if (a.every && la!.length === 1 && /^(?:move|size) \S+ order to /.test(la![0]!) && lb!.length === 1 && !/order/.test(lb![0]!))
    return false;
  // "Put 130 of margin behind the short and set a stop": the word margin was said, so it is no bigger trade.
  if (
    /(?<!\p{L})(?:margin|sicherheit|collateral)(?!\p{L})/iu.test(sentence) &&
    la!.some((l) => / margin (?:to|from) /.test(l)) &&
    lb!.some((l) => /^(?:long|short) /.test(l))
  )
    return false;
  const said = (h: Heard): Fact[] => h.wants.flatMap((w) => factsOf(w, s, strict, all) ?? []),
    x = said(a),
    y = said(b),
    deeds = (f: Fact): string[] => {
      const line = f.line.replace(/^if [^,]*, /, '');
      return f.markets.length
        ? f.markets.flatMap((m) =>
            f.does === 'close all'
              ? [`close ${baseOf(m)}`]
              : f.does === 'close' &&
                  f.at !== undefined &&
                  !/ stop /.test(line) &&
                  x.concat(y).some((k) => k.does === 'protect' && k.levels.includes(f.at!))
                ? [`protect ${baseOf(m)}`]
                : f.does === 'close' && f.levels.length
                  ? [`close ${baseOf(m)}`, `protect ${baseOf(m)}`]
                  : f.does === 'margin'
                    ? [`${line.startsWith('remove ') ? 'less' : 'more'} ${baseOf(m)}`]
                    : f.does === 'open'
                      ? [`${f.side} ${baseOf(m)}`]
                      : [`${f.does} ${baseOf(m)}`],
          )
        : [f.does];
    },
    [dx, dy] = [x, y].map((l) => [...new Set(l.flatMap(deeds))].sort().join('|'));
  if (dx !== dy) return true;
  // The same trade, and another price for its stop or its target: "a stop down at 134" is no loss of 134. Where a loss or a distance was said it has to be worked out, which only the first reader does.
  if (
    !/(?<!\p{L})(?:loss|lose|verlust|verlier\p{L}*|room|luft|platz|closer|tighter|enger|higher|lower|höher|tiefer|further|weiter|points|punkte|by|um|margin|sicherheit|collateral|einsatz\p{L}*|stake|profit|gewinn|up|plus)(?!\p{L})/iu.test(
      sentence,
    ) &&
    y.some((f) => {
      const twin = x.find((k) => k.does === f.does && k.markets[0] === f.markets[0]);
      return (
        !!twin &&
        f.does === 'protect' &&
        f.levels.length > 0 &&
        twin.levels.length === f.levels.length &&
        !f.levels.every((v) => twin.levels.some((u) => close(u, v, 4n)))
      );
    })
  )
    return true;
  // The same deed, and another part of it.
  return y.some((f) => {
    const twin = x.find((k) => k.does === f.does && k.markets[0] === f.markets[0]);
    if (!twin || f.does !== 'close' || x.filter((k) => k.markets[0] === f.markets[0]).length > 1) return false;
    const [p, q] = [twin, f].map((k) => {
      const size = s.pos.find((o) => o.market === k.markets[0])?.size ?? s.coins.find((o) => o.market === k.markets[0])?.amount;
      return k.share ?? (k.units !== undefined && size ? div(k.units, size) : k.usd === undefined ? ONE : null);
    });
    return p != null && q != null && !close(p, q, 30n);
  });
}
/** The learned reader's order where it is as good as sure of it, and nothing in the sentence speaks against it. */
export function trusted(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  guess: Heard | null,
  strict: (line: string) => { readonly draft: Draft | null },
  careful: (word: string) => boolean,
): Heard | null {
  if (!guess?.wants.length || guess.wants.some((w) => w.is === 'ask' || (w.is === 'order' && !w.said.draft)) || ASIDE.test(sentence))
    return null;
  const strange: string[] = [];
  if (proven(s, look, all, sentence, guess, strict, strange, true) !== guess || strange.some(careful)) return null;
  // "It doesn't need that any more", "the part that isn't a trade": what is not to be is seldom told to this reader as well as it thinks.
  const words = wordsIn(sentence, all);
  if (
    !Array.isArray(words) ||
    words.some((w) => w.sort === 'not') ||
    strange.some((w) => /^(?:\p{L}+nt|cannot|kein\p{L}*|nicht|nix|nie)$/u.test(w))
  )
    return null;
  return guess;
}

/** "It gave me six bucks, so take half off": what a trade has made or lost is no amount. */
const earned = (s: Mine, sentence: string, v: Amount): boolean =>
  /(?<!\p{L})(?:up|down|profit|gain\p{L}*|made|gave|earned|win|winner|mitnehmen|loss|lost|gewinn|verlust|plus|minus)(?!\p{L})/iu.test(
    sentence,
  ) && s.pos.some((p) => p.profit !== undefined && close(abs(p.profit), v, 50n));
/** A figure that was said and stands nowhere in the order. It looks only at the figures, so it holds for the reader that knows every word as well. */
export function unplaced(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  heard: Heard,
  strict: (line: string) => { readonly draft: Draft | null },
): Figure | null {
  // "Two $36 bids" are two of them, and no two dollars.
  const words = wordsIn(sentence.replace(/(?<=(?:^|\s)(?:two|three|four|five|zwei|drei|vier|fünf|[2-5]) )(?=\$ ?\d)/giu, 'orders '), all);
  if (!Array.isArray(words)) return null;
  const facts = heard.wants.flatMap((w) => factsOf(w, s, strict, all) ?? []),
    // "At 3700 or 3500": both of them, and the first isn't taken back.
    fixed = words.findLastIndex((w) => w.sort === 'fix' && !/^(?:oder|or)$/iu.test(w.said)),
    x = { s, look, all },
    lines = heard.wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line])),
    // How many there are: of the orders made here, of those that wait, and of the trades that go.
    counts = [
      facts.length,
      s.orders.length,
      s.pos.length,
      new Set(facts.flatMap((f) => f.markets)).size,
      lines.filter((l) => l.startsWith('close')).length,
    ],
    // "Ladder $600 into it, $200 at each of three prices."
    whole = facts.flatMap((f) => f.usd ?? []).reduce((a, b) => a + b, ZERO),
    opens = facts.some((f) => f.does === 'open'),
    shuts = facts.some((f) => f.does === 'close' || f.does === 'close all');
  // An order that waits, or coins they have, explain a figure only where they are spoken of.
  const market = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    inIt = new Set([
      ...facts.flatMap((f) => f.markets.map(market)),
      ...words.flatMap((w) => (w.sort === 'market' && w.coin ? w.coin.ms.map((m) => market(m.id)) : [])),
    ]),
    spokenOf = (id: string): boolean => !inIt.size || inIt.has(market(id));
  const placed = (g: Figure): boolean => {
    const plain = g.is === 'N' || g.is === 'D';
    if (plain && close(g.v, whole, 2n)) return true;
    if (plain && s.orders.some((o) => spokenOf(o.market) && [o.size, o.price].some((k) => !!k && parse(k) === g.v))) return true;
    // "All three in profit except Bitcoin": one of the three stays.
    if (g.is === 'N' && counts.some((n) => g.v === BigInt(n) * ONE || g.v === BigInt(n + 1) * ONE)) return true;
    // "Leave the 3x trade alone" names one of theirs.
    // The leverage of the trade that is spoken of, and of no other one.
    if (
      g.is === 'X' &&
      (s.pos.some(
        (p) =>
          p.lev === g.v &&
          (!facts.length ||
            facts.some((f) => f.markets.includes(p.market)) ||
            words.some((w) => w.sort === 'market' && w.coin?.ms.some((m) => m.id === p.market)) ||
            !words.some((w) => w.sort === 'market')),
      ) ||
        lines.some((l) => l.includes(` ${text(g.v)}x`) || l.includes(` ${text(g.v)}r`)))
    )
      return true;
    if (plain && earned(s, sentence, g.v)) return true;
    // "Leave my 12 coins alone": how many of them there are.
    if (g.is === 'N' && s.coins.some((c) => c.amount === g.v && spokenOf(c.market))) return true;
    // "Sell 0.012 of them, keep 0.008": what stays is what is left, to the last bit.
    if (
      plain &&
      facts.some(
        (f) =>
          f.units !== undefined &&
          f.does === 'close' &&
          [...s.pos.map((p) => [p.market, p.size] as const), ...s.coins.map((c) => [c.market, c.amount] as const)].some(
            ([id, size]) => f.markets.includes(id) && size - f.units! === g.v,
          ),
      )
    )
      return true;
    // "Make my trade 10 shares": as big as it is afterwards.
    if (
      plain &&
      facts.some(
        (f) => f.units !== undefined && f.does === 'open' && s.pos.some((p) => f.markets.includes(p.market) && p.size + f.units! === g.v),
      )
    )
      return true;
    if (g.is === 'R') return lines.some((l) => / target /.test(l));
    // Half of what a sale brings in is worked out in dollars.
    if ((g.is === 'S' || g.is === 'C') && (g.v === HUNDRED || (opens && shuts))) return true;
    // "Six hundred, half now and half at 0.115": two halves of the same.
    if (g.is === 'S' && g.v * 2n === ONE && facts.length === 2 && facts[0]!.usd !== undefined && facts[0]!.usd === facts[1]!.usd)
      return true;
    // "In two halves: 0.01 at 53,000 and 0.01 at 57,000": as many equal parts as there are orders.
    if (
      g.is === 'S' &&
      facts.length > 1 &&
      g.v * BigInt(facts.length) === ONE &&
      facts.every((f) => f.units !== undefined && f.units === facts[0]!.units && f.does === facts[0]!.does)
    )
      return true;
    if (lines.some((l) => l.includes(`$${text(g.v)}`)) || known(g, facts, s)) return true;
    // "Four point two cents", "thirty percent off, no, let's say forty".
    return facts.some((f) => slots(f).some(([slot, v]) => backs(g, f, slot, v, x) || (g.is === 'N' && v * 100n === g.v)));
  };
  return (
    words
      .slice(fixed + 1)
      .flatMap((w) => (w.fig ? [w.fig] : []))
      .find((g) => !placed(g)) ?? null
  );
}
