/**
 * A sentence as the small model sees it: one entry for each word, figure and market, and one for each trade, coin and order of theirs, so that "my
 * short" can point at it. A figure is seen by what it could be (near this market's price, the stop that stands there, a small number), never by itself.
 */
import { patterned } from './patterns';
import type { Market, MarketId } from '../../plug';
import { ONE, parse, toStep, ZERO, type Amount, type Look, type Mine } from './seen';
import type { Figure, Taken } from './talk-words';

export interface Seen {
  /** What is known of it, by name. */
  readonly on: readonly string[];
  /** The figure or the market it stands for. */
  readonly fig?: number;
  readonly coin?: number;
  /** A market of theirs, for what isn't in the sentence. */
  readonly own?: string;
  /** What it stands for: the same market or the same number has the same one, wherever it is said. */
  readonly key?: string;
}

/** Numbers that hide in a word: "Dreierhebel", "a couple of", "twice the risk". In hundredths. */
const HIDDEN: readonly (readonly [RegExp, Figure['is'], bigint])[] = [
  ...Object.entries({
    zweier: 2n,
    dreier: 3n,
    vierer: 4n,
    fuenfer: 5n,
    sechser: 6n,
    siebener: 7n,
    achter: 8n,
    zehner: 10n,
    zwoelfer: 12n,
    fuenfzehner: 15n,
    zwanziger: 20n,
    fuenfziger: 50n,
  }).map(([w, n]) => [patterned(` ${w}n?(?: |-)?hebel(?= )`, 'g'), 'X', n * 100n] as const),
  [/ (?:double|doubled|doppelt\w*|zweifach\w*) (?:leverage|hebel|gehebelt)(?= )/g, 'X', 200n],
  [/ (?:triple|tripled|dreifach\w*) (?:leverage|hebel|gehebelt)(?= )/g, 'X', 300n],
  [
    / (?:twice|double|zweimal|doppelt\w*|(?:the |das |dem |zum )?(?:doppelte\w*|zweifache\w*)) (?:the |my |that |das |mein\w* |vom |des |the amount i |what i(?:m| am) )?(?:risk|risking|risiko\w*|einsatz\w*)(?= )/g,
    'R',
    200n,
  ],
  [
    / (?:three times|triple|dreimal|(?:the |das |dem |zum )?dreifache\w*) (?:the |my |that |das |mein\w* |vom |des |what i(?:m| am) )?(?:risk|risking|risiko\w*)(?= )/g,
    'R',
    300n,
  ],
  [/ (?:doubles|doubled|verdoppelt|verdoppelt hat)(?= )/g, 'C', 10_000n],
  [/ (?:a |nen? )?couple(?: of)?(?= )/g, 'N', 200n],
  [/ (?:a |ein |nen? )?(?:dozen|dutzend)(?: of)?(?= )/g, 'N', 1200n],
  [/ (?:anderthalb|eineinhalb)tausend(?= )/g, 'N', 150_000n],
  [/ (?:anderthalb|eineinhalb|einundeinhalb)(?= )/g, 'N', 150n],
  [/ (?:a )?nickel(?= )/g, 'D', 5n],
  [/ (?:a )?dime(?= )/g, 'D', 10n],
  [/ (?:nen?|einen|an|auf|half a|a half|ein\w* halbe\w*|an halben|nen halben|half) halben? dollar(?= )/g, 'D', 50n],
  [/ (?:half a|a half|ein\w* halbe\w*|an halben|nen? halben) dollar(?= )/g, 'D', 50n],
  [/ (?:nen?|einen|einem|nem|den|an|a|one|the) dollar(?= )/g, 'D', 100n],
  [/ (?:a |ein )?(?:zwanzigstel|twentieth)(?= )/g, 'S', 5n],
  [/ (?:three quarters|drei vierteln?|dreiviertel)(?= )/g, 'S', 75n],
  [/ (?:nen?|einen) fuenfer(?= )/g, 'D', 500n],
  ...Object.entries({
    zwei: 2n,
    drei: 3n,
    vier: 4n,
    fuenf: 5n,
    sechs: 6n,
    sieben: 7n,
    acht: 8n,
    neun: 9n,
    zehn: 10n,
    elf: 11n,
    zwoelf: 12n,
  }).map(([w, n]) => [patterned(`(?<= die) ${w}(?= )`, 'g'), 'N', n * 100n] as const),
];
/** The names that are words as well: "near", "trump". The model sees both, and decides. */
const ALSO_WORDS =
  /^(?:near|trump|gas|gaspreise?\w*|erdgas|link|link?s|sand|move|safe|people|not|cake|flow|sol|sui|hype|ada|comp|gala|ens|rune|mask|pump|bat)$/;
export function widened(given: Taken, all: readonly Market[] = []): Taken {
  const figures = [...given.figures],
    coins = [...given.coins];
  let text = given.text;
  for (const [re, is, n] of HIDDEN) text = text.replace(re, () => ` ${is}${figures.push({ is, v: (n * ONE) / 100n, or: [] }) - 1}`);
  text = text.replace(/ ([a-z]+)(?= )/g, (hit, w: string) => {
    if (!ALSO_WORDS.test(w)) return hit;
    const base = /gas/.test(w) ? 'natgas' : w,
      ms = all.filter((m) => m.base.toLowerCase() === base);
    return ms.length ? ` M${coins.push({ said: `?${w}`, ms }) - 1}` : hit;
  });
  return { ...given, text, figures, coins };
}
/** The words again that are hardly ever the name: "I'm not selling" is about no coin. */
export const asSaid = ({ text, coins }: Taken): string =>
  text.replace(/ M(\d+)(?= )/g, (hit, n: string) => {
    const { said } = coins[Number(n)]!;
    return /^\?(?:not|move|safe|people|pump|cake|flow|sand|mask)$/.test(said) ? ` ${said.slice(1)}` : hit;
  });

const LN = (a: Amount, b: Amount): number => Math.log(Number(a) / Number(b));
const STEPS = [-2, -0.7, -0.25, -0.11, -0.035, -0.003, 0.003, 0.035, 0.11, 0.25, 0.7, 2];
const step = (x: number): number => STEPS.filter((s) => x > s).length;

/** How large a number is, in steps of half a zero: 1 is 0, 3.2 is 1, 10 is 2. Nothing smaller than -6 or larger than 12. */
const HALF_ZEROS = Array.from({ length: 18 }, (_, i) => i - 5).map((k) => {
  const zeros = Math.floor(k / 2),
    one = k % 2 === 0 ? ONE : parse('3.162277660168379332');
  return zeros < 0 ? one / 10n ** BigInt(-zeros) : one * 10n ** BigInt(zeros);
});
const tallness = (v: Amount): number => HALF_ZEROS.filter((x) => v >= x).length - 6;

export function sightOf(s: Mine, look: Look, all: readonly Market[], taken: Taken, here: MarketId | null = null): Seen[] {
  const base = (id: MarketId): string => all.find((m) => m.id === id)?.base ?? id,
    markOf = (b: string): Amount | null => {
      const m = all.find((x) => x.base === b && x.kind === 'perp') ?? all.find((x) => x.base === b);
      return m ? look.mark(m.id) : null;
    },
    bases = taken.coins.map((c) => [...new Set(c.ms.map((m) => m.base))]),
    words = taken.text.trim().split(/\s+/),
    named = new Set(
      words.flatMap((w) => (/^M\d+$/.test(w) && !taken.coins[Number(w.slice(1))]!.said.startsWith('?') ? bases[Number(w.slice(1))]! : [])),
    );
  if (!named.size && here) named.add(base(here));
  /** Every way to read a figure as a price of this market. */
  const forms = (f: Figure, mark: Amount): Amount[] => [
    f.v,
    ...f.or,
    ...((f.is === 'N' || f.is === 'D') && f.v < 1000n * ONE && mark >= 1000n * ONE ? [f.v * 1000n] : []),
    ...(f.is === 'N' && mark < ONE * 3n ? [f.v / 100n] : []),
  ];
  const away = (f: Figure, b: string): number | null => {
    const mark = markOf(b);
    if (!mark || f.v <= ZERO || !/[ND]/.test(f.is)) return null;
    return forms(f, mark)
      .filter((v) => v > ZERO)
      .map((v) => LN(v, mark))
      .reduce((a, x) => (Math.abs(x) < Math.abs(a) ? x : a), 99);
  };
  const facts = (b: string): string[] => {
    const out: string[] = [],
      p = s.pos.find((x) => base(x.market) === b);
    if (p) {
      out.push(p.dir === 1 ? 'long' : 'short', p.stop ? 'stop' : 'nostop', p.target ? 'target' : 'notarget');
      if (p.profit !== undefined) out.push(p.profit < ZERO ? 'red' : 'green');
    }
    if (s.coins.some((c) => base(c.market) === b)) out.push('coin');
    for (const o of s.orders) if (base(o.market) === b && o.side) out.push(`waits${o.side}`);
    return out;
  };
  /** What stands there already, of these markets. */
  const known = (f: Figure, of: ReadonlySet<string> | null, tag: string): string[] => {
    const out: string[] = [],
      yes = (b: string): boolean => !of || of.has(b),
      is = (v: Amount, loose = 0n): boolean => [f.v, f.v * 1000n, ...f.or].some((x) => (x > v ? x - v : v - x) * 1000n <= v * loose);
    for (const p of s.pos) {
      if (!yes(base(p.market))) continue;
      if (p.stop && is(p.stop.price)) out.push(`${tag}stop`);
      if (p.target && is(p.target.price)) out.push(`${tag}target`);
      if (f.v === p.size) out.push(`${tag}size`);
      if (p.profit !== undefined && f.v === (p.profit < ZERO ? -p.profit : p.profit)) out.push(`${tag}profit`);
      const mark = markOf(base(p.market));
      if (mark && is((p.size * mark) / ONE, 12n)) out.push(`${tag}worth`);
      if (p.size > ZERO && is((p.cost * ONE) / p.size, 1n)) out.push(`${tag}entry`);
    }
    for (const c of s.coins) if (yes(base(c.market)) && f.v === c.amount) out.push(`${tag}size`);
    for (const o of s.orders) if (yes(base(o.market)) && o.price && is(parse(o.price))) out.push(`${tag}order`);
    return out;
  };
  const near = (i: number, dir: 1 | -1): string | null => {
    for (let k = i + dir; k >= 0 && k < words.length; k += dir) {
      const m = /^M(\d+)$/.exec(words[k]!);
      if (m && bases[Number(m[1])]!.length) return bases[Number(m[1])]![0]!;
    }
    return null;
  };
  const seen: Seen[] = [],
    met: string[] = [];
  for (const [i, w] of words.entries()) {
    const m = /^M(\d+)$/.exec(w),
      g = /^([A-Z])(\d+)$/.exec(w);
    if (m) {
      const n = Number(m[1]),
        b = bases[n]!,
        ms = taken.coins[n]!.ms;
      seen.push({
        coin: n,
        key: `m ${b.join(' ')}`,
        on: [
          'market',
          ...(taken.coins[n]!.said.startsWith('?') ? ['maybe', `=${taken.coins[n]!.said.slice(1)}`] : []),
          ...(b.length > 1 ? ['many'] : facts(b[0]!).map((x) => `m${x}`)),
          ms.some((x) => x.kind === 'spot') ? 'mowned' : 'mbet',
          ...(b.some((x) => met.includes(x)) ? ['again'] : []),
        ],
      });
      met.push(...b);
    } else if (g && taken.figures[Number(g[2])]) {
      const f = taken.figures[Number(g[2])]!,
        on = ['figure', `u${f.is}`, `u${f.is}z${tallness(f.v)}`];
      if (f.v % ONE === ZERO && f.v <= 12n * ONE) on.push(`is${f.v / ONE}`);
      if (f.v % (1000n * ONE) === ZERO) on.push('k');
      if (f.v % ONE !== ZERO) on.push('dot');
      if (f.or.length) on.push('or');
      if (
        words.slice(0, i).some((y) => {
          const h = /^[A-Z](\d+)$/.exec(y);
          return h && !y.startsWith('M') && taken.figures[Number(h[1])]?.v === f.v;
        })
      )
        on.push('twice');
      const all0 = [...named].map((b) => away(f, b)).filter((y): y is number => y !== null);
      if (all0.length) on.push(`r${step(all0.reduce((a, y) => (Math.abs(y) < Math.abs(a) ? y : a)))}`);
      const [l, r] = [near(i, -1), near(i, 1)];
      const al = l && away(f, l),
        ar = r && away(f, r);
      if (al !== null && al !== '') on.push(`l${step(al as number)}`);
      if (ar !== null && ar !== '') on.push(`n${step(ar as number)}`);
      if (/[ND]/.test(f.is)) {
        const held = [...new Set([...s.pos, ...s.orders].map((p) => base(p.market)))]
          .map((b) => away(f, b))
          .filter((y): y is number => y !== null);
        if (held.some((y) => Math.abs(y) < 0.12)) on.push('nearheld');
      }
      on.push(...new Set(known(f, named, 'e')), ...new Set(known(f, null, 'a')));
      seen.push({ fig: Number(g[2]), key: `${f.is} ${[f.v, ...f.or].join(' ')}`, on });
    } else seen.push({ on: [`=${w}`] });
  }
  const worth = (p: Mine['pos'][number]): Amount => (p.size * (markOf(base(p.market)) ?? ZERO)) / ONE,
    gain = (p: Mine['pos'][number]): Amount => p.profit ?? ZERO,
    /** None of theirs has more of it, or less. */
    top = (p: Mine['pos'][number], of: typeof worth): boolean => s.pos.every((x) => of(x) <= of(p)),
    low = (p: Mine['pos'][number], of: typeof worth): boolean => s.pos.every((x) => of(x) >= of(p));
  for (const p of s.pos) {
    const b = base(p.market),
      side = s.pos.filter((x) => x.dir === p.dir),
      way = (p.profit ?? ZERO) < ZERO;
    seen.push({
      own: b,
      key: `m ${b}`,
      on: [
        'trade',
        ...facts(b).map((x) => `t${x}`),
        ...(named.has(b) ? ['tnamed'] : []),
        ...(side.length === 1 ? ['tonlyside'] : []),
        ...(s.pos.filter((x) => (x.profit ?? ZERO) < ZERO === way).length === 1 ? ['tonlyway'] : []),
        ...(top(p, worth) ? ['tmost'] : []),
        ...(low(p, worth) ? ['tleast'] : []),
        ...(top(p, gain) ? ['tbest'] : []),
        ...(low(p, gain) ? ['tworst'] : []),
      ],
    });
  }
  for (const c of s.coins)
    seen.push({ own: base(c.market), key: `m ${base(c.market)}`, on: ['holding', ...(named.has(base(c.market)) ? ['tnamed'] : [])] });
  for (const o of s.orders)
    if (o.side)
      seen.push({
        own: base(o.market),
        key: `m ${base(o.market)}`,
        on: ['waiting', `w${o.side}`, ...(named.has(base(o.market)) ? ['tnamed'] : [])],
      });
  return seen;
}

// ---- the model: a small encoder, and a decoder that writes a wish in a few words of its own and points into the sentence for everything else

const ACTS =
    'long short buy close closeall closelosing closewinning closelongs closeshorts closebut protect cancel cancelall flip lever addmargin takemargin change alert ask none end'.split(
      ' ',
    ),
  /** `split`: of all these together. `left`: so much of it stays. `by`: a price of another market. `…off`: so far from where it is. `…pc`, `…r`: a bare number that is a percent, or so many times the risk. */
  ARGS =
    'usd split coins free risk part left at by up down uppc downpc stop stopoff stoploss stoppc target targetoff targetpc targetr lev'.split(
      ' ',
    ),
  CONSTS = 'nil entry one half third every here X'.split(' '),
  WORDS = ['<s>', ...ACTS, ...ARGS, ...CONSTS],
  WORD = new Map(WORDS.map((w, i) => [w, i])),
  /** The acts that need a market. */
  OF_MARKET = new Set('long short buy close closebut protect cancel flip lever addmargin takemargin change alert'.split(' ')),
  EXITS = 'stop stopoff stoploss stoppc target targetoff targetpc targetr'.split(' '),
  OPENS = [...'usd split coins free risk at by up down uppc downpc'.split(' '), ...EXITS, 'lev'],
  TAKES: Readonly<Record<string, readonly string[]>> = {
    long: OPENS,
    short: OPENS,
    buy: OPENS,
    close: [...'part left usd coins at by up down uppc downpc'.split(' '), ...EXITS],
    closeall: ['part', 'left'],
    closelosing: ['part', 'left'],
    closewinning: ['part', 'left'],
    closelongs: ['part', 'left'],
    closeshorts: ['part', 'left'],
    closebut: ['part', 'left'],
    protect: EXITS,
    lever: ['lev'],
    addmargin: ['usd'],
    takemargin: ['usd'],
    change: ['at', 'usd', 'coins'],
    alert: ['at', 'up', 'down', 'uppc', 'downpc'],
  },
  FIXED: Readonly<Record<string, readonly string[]>> = {
    stop: ['nil', 'entry', 'X'],
    target: ['nil', 'entry', 'X'],
    lev: ['one', 'X'],
    part: ['half', 'third', 'X'],
    left: ['half', 'third', 'one', 'X'],
    coins: ['one', 'half', 'X'],
    free: ['every', 'half', 'X'],
  };
const HEADS = 4,
  REACH = 10;

export interface Net {
  readonly names: ReadonlyMap<string, number>;
  readonly grams: number;
  readonly wide: number;
  readonly narrow: number;
  readonly layers: { readonly enc: number; readonly dec: number };
  readonly t: Readonly<Record<string, Float32Array>>;
}
/** One file: a line of JSON that names each table, and behind it the tables in bytes, each row with its own scale. */
export function netOf(file: ArrayBuffer): Net {
  const size = new DataView(file).getUint32(0, true),
    head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as {
      names: string[];
      grams: number;
      wide: number;
      narrow: number;
      enc: number;
      dec: number;
      tables: { name: string; rows: number; cols: number; at: number }[];
    },
    start = 4 + size + ((4 - (size % 4)) % 4),
    t: Record<string, Float32Array> = {};
  for (const { name, rows, cols, at } of head.tables) {
    const scale = new Float32Array(file.slice(start + at, start + at + rows * 4)),
      bytes = new Int8Array(file, start + at + rows * 4, rows * cols),
      out = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = bytes[r * cols + c]! * scale[r]!;
    t[name] = out;
  }
  return {
    names: new Map(head.names.map((n, i) => [n, i])),
    grams: head.grams,
    wide: head.wide,
    narrow: head.narrow,
    layers: { enc: head.enc, dec: head.dec },
    t,
  };
}

/** x (n rows of a) times a weight (b rows of a), and what is added to each. Two rows of each at a time: that is most of the time a sentence takes. */
function lin(x: Float32Array, n: number, a: number, w: Float32Array, add: Float32Array | undefined, b: number): Float32Array {
  const out = new Float32Array(n * b);
  let i = 0;
  for (; i + 1 < n; i += 2) {
    const p = i * a,
      q = p + a,
      to = i * b;
    for (let j = 0; j < b; j += 2) {
      // The last one of an odd number is done twice.
      const r0 = j * a,
        r1 = j + 1 < b ? r0 + a : r0;
      let s0 = 0,
        s1 = 0,
        t0 = 0,
        t1 = 0;
      for (let k = 0; k < a; k++) {
        const u = x[p + k]!,
          v = x[q + k]!,
          c = w[r0 + k]!,
          d = w[r1 + k]!;
        s0 += u * c;
        s1 += u * d;
        t0 += v * c;
        t1 += v * d;
      }
      out[to + j] = s0;
      out[to + b + j] = t0;
      if (r1 !== r0) {
        out[to + j + 1] = s1;
        out[to + b + j + 1] = t1;
      }
    }
  }
  if (i < n) {
    const at = i * a;
    for (let j = 0; j < b; j += 4) {
      const r0 = j * a,
        r1 = j + 1 < b ? r0 + a : r0,
        r2 = j + 2 < b ? r1 + a : r1,
        r3 = j + 3 < b ? r2 + a : r2;
      let s0 = 0,
        s1 = 0,
        s2 = 0,
        s3 = 0;
      for (let k = 0; k < a; k++) {
        const v = x[at + k]!;
        s0 += v * w[r0 + k]!;
        s1 += v * w[r1 + k]!;
        s2 += v * w[r2 + k]!;
        s3 += v * w[r3 + k]!;
      }
      const to = i * b + j;
      out[to] = s0;
      if (j + 1 < b) out[to + 1] = s1;
      if (j + 2 < b) out[to + 2] = s2;
      if (j + 3 < b) out[to + 3] = s3;
    }
  }
  if (add) for (let k = 0; k < n * b; k++) out[k]! += add[k % b]!;
  return out;
}
function norm(x: Float32Array, n: number, d: number, w: Float32Array, add: Float32Array): Float32Array {
  const out = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    let mean = 0,
      far = 0;
    for (let k = 0; k < d; k++) mean += x[i * d + k]!;
    mean /= d;
    for (let k = 0; k < d; k++) far += (x[i * d + k]! - mean) ** 2;
    const by = 1 / Math.sqrt(far / d + 1e-5);
    for (let k = 0; k < d; k++) out[i * d + k] = (x[i * d + k]! - mean) * by * w[k]! + add[k]!;
  }
  return out;
}
const gelu = (x: number): number => 0.5 * x * (1 + Math.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x)));
/** Heads that look from n rows at m rows. `bias` moves what a head thinks of a pair before it looks. */
function attend(
  q: Float32Array,
  n: number,
  k: Float32Array,
  v: Float32Array,
  m: number,
  d: number,
  bias?: (h: number, i: number, j: number) => number,
): Float32Array {
  const each = d / HEADS,
    out = new Float32Array(n * d),
    a = new Float32Array(m);
  for (let i = 0; i < n; i++)
    for (let h = 0; h < HEADS; h++) {
      let top = -Infinity;
      for (let j = 0; j < m; j++) {
        let sum = 0;
        for (let c = 0; c < each; c++) sum += q[i * d + h * each + c]! * k[j * d + h * each + c]!;
        a[j] = sum / Math.sqrt(each) + (bias ? bias(h, i, j) : 0);
        if (a[j]! > top) top = a[j]!;
      }
      let all = 0;
      for (let j = 0; j < m; j++) all += a[j] = Math.exp(a[j]! - top);
      for (let j = 0; j < m; j++) {
        const share = a[j]! / all;
        if (share > 1e-6) for (let c = 0; c < each; c++) out[i * d + h * each + c]! += share * v[j * d + h * each + c]!;
      }
    }
  return out;
}
const plus = (a: Float32Array, b: Float32Array): Float32Array => a.map((x, i) => x + b[i]!);
/** Rows of a wide table cut into its thirds or halves. */
const cut = (x: Float32Array, n: number, d: number, parts: number, which: number): Float32Array => {
  const out = new Float32Array(n * d);
  for (let i = 0; i < n; i++) out.set(x.subarray((i * parts + which) * d, (i * parts + which + 1) * d), i * d);
  return out;
};

const hash = (s: string): number => {
  let v = 2166136261;
  for (let i = 0; i < s.length; i++) v = Math.imul(v ^ s.charCodeAt(i), 16777619) >>> 0;
  return v;
};
function idsOf(net: Net, on: readonly string[]): number[] {
  const out: number[] = [];
  for (const t of on) {
    const own = net.names.get(t);
    if (own !== undefined) out.push(own);
    if (t[0] === '=' && /[a-z]/.test(t)) {
      const w = `<${t.slice(1)}>`;
      for (const n of [3, 4, 5]) for (let i = 0; i + n <= w.length; i++) out.push(net.names.size + (hash(w.slice(i, i + n)) % net.grams));
    }
  }
  return out;
}

/** What it wrote: words of its own, or a place in what it saw. */
export type Step = string | number;
export interface Guess {
  readonly steps: readonly Step[];
  /** How sure it is of all of it. */
  readonly p: number;
}
/** What a layer kept of the steps before. */
interface Kept {
  readonly k: Float32Array;
  readonly v: Float32Array;
}
interface Path extends Guess {
  readonly at: { readonly is: 'act' | 'mk' | 'arg' | 'val'; readonly act: string; readonly arg: string; readonly used: readonly string[] };
  /** Of each model, each of its layers. */
  readonly past: readonly (readonly Kept[])[];
}
/** A path that is this much less likely than the best one isn't followed. */
const LOST = 0.01,
  LONGEST = 48;
const joined = (a: Float32Array, b: Float32Array): Float32Array => {
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
/** What one model made of the sentence before it writes, and how much each next step then has for it. */
function reads(net: Net, seen: readonly Seen[]) {
  const { wide: d, narrow: e, t } = net,
    n = seen.length,
    told = seen.filter((x) => !x.own).length,
    small = new Float32Array(n * e);
  for (const [i, x] of seen.entries())
    for (const id of idsOf(net, x.on)) for (let k = 0; k < e; k++) small[i * e + k]! += t['emb']![id * e + k]!;
  let x: Float32Array = lin(small, n, e, t['up.weight']!, t['up.bias'], d);
  const apartBy = (i: number, j: number): number =>
    i < told ? (j < told ? Math.max(-REACH, Math.min(REACH, j - i)) + REACH : 2 * REACH + 1) : j < told ? 2 * REACH + 2 : 2 * REACH + 3;
  for (let l = 0; l < net.layers.enc; l++) {
    const w = (name: string): Float32Array => t[`enc.${l}.${name}`]!,
      a = lin(norm(x, n, d, w('n1.weight'), w('n1.bias')), n, d, w('q.weight'), w('q.bias'), 3 * d),
      rel = w('rel.weight'),
      f = w('f1.bias').length;
    const looks = attend(cut(a, n, d, 3, 0), n, cut(a, n, d, 3, 1), cut(a, n, d, 3, 2), n, d, (h, i, j) => rel[apartBy(i, j) * HEADS + h]!);
    x = plus(x, lin(looks, n, d, w('o.weight'), w('o.bias'), d));
    const mid = lin(norm(x, n, d, w('n2.weight'), w('n2.bias')), n, d, w('f1.weight'), w('f1.bias'), f).map(gelu);
    x = plus(x, lin(mid, n, f, w('f2.weight'), w('f2.bias'), d));
  }
  const mem = norm(x, n, d, t['ne.weight']!, t['ne.bias']!),
    points = lin(mem, n, d, t['pk.weight']!, t['pk.bias'], d),
    put = lin(mem, n, d, t['pin.weight']!, t['pin.bias'], d),
    sides = Array.from({ length: net.layers.dec }, (_, l): Kept => {
      const kv = lin(mem, n, d, t[`dec.${l}.ck.weight`]!, t[`dec.${l}.ck.bias`], 2 * d);
      return { k: cut(kv, n, d, 2, 0), v: cut(kv, n, d, 2, 1) };
    }),
    none = new Float32Array(0);
  return {
    start: sides.map((): Kept => ({ k: none, v: none })),
    /** One step further: how much there is for each of `open`, and what to keep. */
    step(
      steps: readonly Step[],
      kept: readonly Kept[],
      open: readonly Step[],
    ): { readonly said: readonly number[]; readonly past: readonly Kept[] } {
      const turn = steps.length,
        last = steps.at(-1) ?? '<s>',
        past: Kept[] = [];
      let y: Float32Array =
        typeof last === 'number' ? put.slice(last * d, last * d + d) : t['g.weight']!.slice(WORD.get(last)! * d, WORD.get(last)! * d + d);
      for (const [l, side] of sides.entries()) {
        const w = (name: string): Float32Array => t[`dec.${l}.${name}`]!,
          a = lin(norm(y, 1, d, w('n1.weight'), w('n1.bias')), 1, d, w('q.weight'), w('q.bias'), 3 * d),
          back = w('back.weight'),
          f = w('f1.bias').length,
          k = joined(kept[l]!.k, a.subarray(d, 2 * d)),
          v = joined(kept[l]!.v, a.subarray(2 * d, 3 * d));
        past.push({ k, v });
        const own = attend(a.subarray(0, d), 1, k, v, turn + 1, d, (h, _, j) => back[Math.min(31, turn - j) * HEADS + h]!);
        y = plus(y, lin(own, 1, d, w('o.weight'), w('o.bias'), d));
        const asks = lin(norm(y, 1, d, w('n2.weight'), w('n2.bias')), 1, d, w('cq.weight'), w('cq.bias'), d);
        y = plus(y, lin(attend(asks, 1, side.k, side.v, n, d), 1, d, w('co.weight'), w('co.bias'), d));
        const mid = lin(norm(y, 1, d, w('n3.weight'), w('n3.bias')), 1, d, w('f1.weight'), w('f1.bias'), f).map(gelu);
        y = plus(y, lin(mid, 1, f, w('f2.weight'), w('f2.bias'), d));
      }
      y = norm(y, 1, d, t['nd.weight']!, t['nd.bias']!);
      const words = lin(y, 1, d, t['out.weight']!, t['out.bias'], WORDS.length),
        aim = lin(y, 1, d, t['pq.weight']!, t['pq.bias'], d),
        said = open.map((o) => {
          if (typeof o === 'string') return words[WORD.get(o)!]!;
          let sum = 0;
          for (let k = 0; k < d; k++) sum += aim[k]! * points[o * d + k]!;
          return sum / Math.sqrt(d);
        }),
        top = Math.max(...said),
        all = said.reduce((sum, b) => sum + Math.exp(b - top), 0);
      return { said: said.map((one) => Math.exp(one - top) / all), past };
    },
  };
}
/** What the sentence could mean, the likeliest first. Each step is weighed by all of the models, and one that only one of them would take counts for less. */
export function guesses(nets: readonly Net[], seen: readonly Seen[], most = 5): Guess[] {
  const all = nets.map((net) => reads(net, seen));
  /** The path one step further, in every way that is likely enough. */
  const further = (path: Path): Path[] => {
    const { steps, at } = path,
      open: Step[] =
        at.is === 'act'
          ? ACTS.filter((a) => a !== 'end' || at.used.length)
          : at.is === 'mk'
            ? ['here', 'X']
            : at.is === 'arg'
              ? [...(TAKES[at.act] ?? []).filter((a) => !at.used.includes(a)), ...ACTS.filter((a) => a !== 'none' && a !== 'ask')]
              : [...(FIXED[at.arg] ?? ['X'])];
    if (at.is === 'mk' || at.arg === 'by') for (const [i, s] of seen.entries()) if (s.coin !== undefined || s.own) open.push(i);
    if (at.is === 'val' && at.arg !== 'by') for (const [i, s] of seen.entries()) if (s.fig !== undefined) open.push(i);
    const each = all.map((one, k) => one.step(steps, path.past[k]!, open)),
      past = each.map((x) => x.past),
      // The same market or the same figure, wherever it stands, is one answer.
      same = new Map<string, { p: number; best: number; o: Step }>();
    for (const [i, o] of open.entries()) {
      const q = each.reduce((sum, x) => sum + x.said[i]!, 0) / each.length,
        key = typeof o === 'string' ? o : (seen[o]!.key ?? `#${o}`),
        was = same.get(key);
      same.set(key, was ? { p: was.p + q, best: Math.max(was.best, q), o: q > was.best ? o : was.o } : { p: q, best: q, o });
    }
    return [...same.values()]
      .filter((got) => got.p >= LOST)
      .map((got) => ({
        steps: [...steps, got.o],
        p: path.p * got.p,
        past,
        at:
          at.is === 'val'
            ? { ...at, is: 'arg', arg: '' }
            : at.is === 'mk'
              ? { ...at, is: 'arg' }
              : typeof got.o === 'string' && ACTS.includes(got.o)
                ? { is: OF_MARKET.has(got.o) ? 'mk' : 'arg', act: got.o, arg: '', used: [] }
                : { ...at, is: 'val', arg: got.o as string, used: [...at.used, got.o as string] },
      }));
  };
  const whole: Path[] = [];
  let open: Path[] = [{ steps: [], p: 1, at: { is: 'act', act: '', arg: '', used: [] }, past: all.map((one) => one.start) }];
  for (let turn = 0; turn < LONGEST && open.length; turn++) {
    const next = open.flatMap(further),
      over = (x: Path): boolean => /^(?:end|none|ask)$/.test(String(x.steps.at(-1)));
    whole.push(...next.filter(over));
    whole.sort((a, b) => b.p - a.p);
    const least = Math.max((whole[0]?.p ?? 0) * LOST, whole[most - 1]?.p ?? 0),
      best = Math.max(0, ...next.map((x) => x.p));
    open = next
      .filter((x) => !over(x) && x.p > least && x.p >= best * LOST)
      .sort((a, b) => b.p - a.p)
      .slice(0, most);
  }
  return whole.slice(0, most).map(({ steps, p }) => ({ steps, p }));
}

const UNLEVERED =
  / (?:no|not|nicht|without|ohne|kein\w*|un\w*|one|1x?|einfach\w*|eins|einser|ein\w*|spot|weg|off|out|raus|remove|zero|null|drop|normal)(?= )/;
/** The wishes it wrote, each as a plain sentence that the rules read strictly, and the figures and markets those sentences name. Null: it can't be said that way. */
export function plainOf(
  steps: readonly Step[],
  seen: readonly Seen[],
  given: Taken,
  all: readonly Market[],
  s: Mine,
): { texts: string[]; taken: Taken } | null {
  const shares = steps.filter((x) => x === 'split').length,
    whole = given.text;
  const figures: Figure[] = [...given.figures],
    coins = [...given.coins],
    /** A figure again, as what it is meant to be here. */
    as = (f: Figure): string => `${f.is}${figures.push(f) - 1}`,
    texts: string[] = [];
  let bad = false;
  const market = (s: Step | undefined): string => {
    if (typeof s !== 'number') {
      if (s !== 'here') bad = true;
      return '';
    }
    const { coin, own } = seen[s]!;
    if (coin !== undefined) {
      const c = coins[coin]!,
        // "Oil, the american one": the word that says which stands somewhere else.
        one = [
          / (?:american|amerikan\w*|us|u s|wti|texas|states|amerika)(?= )/.test(whole) ? 'CL' : '',
          / (?:brent|european|europae\w*|north sea|nordsee\w*)(?= )/.test(whole) ? 'BRENTOIL' : '',
        ].filter(Boolean),
        said = coins.find((o) => o !== c && o.ms.length && o.ms.length < c.ms.length && o.ms.every((x) => c.ms.includes(x))),
        left = said ? said.ms : c.ms.filter((m) => m.base === one[0]);
      if ((said || one.length === 1) && left.length && left.length < c.ms.length) return `M${coins.push({ ...c, ms: left }) - 1}`;
      return `M${coin}`;
    }
    return `M${coins.push({ said: own!.toLowerCase(), ms: all.filter((m) => m.base === own) }) - 1}`;
  };
  const figure = (s: Step | undefined): Figure | null => {
    const f = typeof s === 'number' && seen[s]!.fig !== undefined ? given.figures[seen[s]!.fig!]! : null;
    if (!f) bad = true;
    return f;
  };
  const sum = (s: Step | undefined): string => {
      const f = figure(s);
      return f ? as({ is: 'D', v: f.v, or: [] }) : '';
    },
    count = (s: Step | undefined): string => {
      if (s === 'one' || s === 'half') return as({ is: 'N', v: s === 'one' ? ONE : ONE / 2n, or: [] });
      const f = figure(s);
      // "2.500 doge": the strict reader knows by the price whether that is two and a half or two and a half thousand.
      return f ? as({ is: 'N', v: f.v, or: f.or.length === 1 && f.or[0] === f.v * 1000n ? f.or : [] }) : '';
    },
    share = (s: Step | undefined): string => {
      if (s === 'half' || s === 'third' || s === 'every')
        return s === 'every' ? as({ is: 'C', v: 100n * ONE, or: [] }) : as({ is: 'S', v: s === 'half' ? ONE / 2n : ONE / 3n, or: [] });
      const f = figure(s);
      return f ? as(f.is === 'S' ? f : { is: 'C', v: f.v, or: [] }) : '';
    },
    times = (s: Step | undefined): string => {
      if (s === 'one') {
        // "Without any": somebody has to have said so.
        if (!UNLEVERED.test(whole)) bad = true;
        return as({ is: 'X', v: ONE, or: [] });
      }
      const f = figure(s);
      return f ? as({ is: 'X', v: f.v, or: [] }) : '';
    },
    /** A price, a distance, or so many times the risk. */
    level = (s: Step | undefined): string => {
      if (s === 'entry') return 'entry';
      const f = figure(s);
      return f
        ? as(f.is === 'C' || f.is === 'R' ? f : f.is === 'S' ? { is: 'C', v: f.v * 100n, or: [] } : { is: 'N', v: f.v, or: f.or })
        : '';
    };
  const ends = new Map<string, { readonly at: number }>(),
    basesOf = (m: string): string => [...new Set(coins[Number(m.slice(1))]?.ms.map((x) => x.base))].join();
  let i = 0;
  while (i < steps.length) {
    const act = steps[i++];
    if (act === 'end') break;
    if (typeof act !== 'string' || act === 'none' || act === 'ask') return null;
    const m = OF_MARKET.has(act) ? market(steps[i++]) : '',
      of = new Map<string, Step>();
    while (i < steps.length && typeof steps[i] === 'string' && ARGS.includes(steps[i] as string)) {
      of.set(steps[i] as string, steps[i + 1]!);
      i += 2;
    }
    // "Get me 4 litecoin": nobody can trade for four dollars.
    const few = of.get('usd');
    if (/^(?:long|short|buy)$/.test(act) && typeof few === 'number') {
      const f = given.figures[seen[few]!.fig ?? -1];
      if (f?.is === 'N' && f.v > ZERO && f.v < 10n * ONE && !of.has('coins')) {
        of.delete('usd');
        of.set('coins', few);
      }
    }
    const has = (k: string): boolean => of.has(k),
      get = (k: string): Step | undefined => of.get(k),
      /** What was paid for it. */
      paid = (): string => {
        const id = coins[Number(m.slice(1))]?.ms.map((x) => x.base),
          p = s.pos.find((x) => id?.includes(all.find((y) => y.id === x.market)?.base ?? ''));
        if (!p || p.size <= ZERO) bad = true;
        const market0 = p && all.find((y) => y.id === p.market);
        return p && market0 ? as({ is: 'N', v: toStep(market0, (p.cost * ONE) / p.size), or: [] }) : '';
      },
      percent = (x: Step | undefined): string => ((f) => (f ? as({ is: 'C', v: f.v, or: [] }) : ''))(figure(x)),
      moves = (way: string, to: string): string =>
        ` when ${has('by') ? market(get('by')) : 'it'} ${way} ${to[0] === 'C' ? '' : 'to '}${to}`,
      when = has('up')
        ? moves('rises', level(get('up')))
        : has('down')
          ? moves('falls', level(get('down')))
          : has('uppc')
            ? moves('rises', percent(get('uppc')))
            : has('downpc')
              ? moves('falls', percent(get('downpc')))
              : '',
      exit = (what: 'stop' | 'target'): string =>
        has(what)
          ? get(what) === 'nil'
            ? ` no ${what}`
            : ` ${what} ${what === 'target' && get(what) === 'entry' ? paid() : level(get(what))}`
          : has(`${what}off`)
            ? ` ${what} ${sum(get(`${what}off`))} ${(act === 'short') === (what === 'stop') ? 'above' : 'below'}`
            : has(`${what}pc`)
              ? ` ${what} ${percent(get(`${what}pc`))}`
              : what === 'target' && has('targetr')
                ? ` target ${((f) => (f ? as({ is: 'R', v: f.v, or: [] }) : ''))(figure(get('targetr')))}`
                : what === 'stop' && has('stoploss')
                  ? ` , get me out if im down ${sum(get('stoploss'))}`
                  : '',
      exits = exit('stop') + exit('target'),
      at = has('at') ? ` at ${level(get('at'))}` : '',
      part = has('part')
        ? `${share(get('part'))} of `
        : has('usd')
          ? `${sum(get('usd'))} of `
          : has('coins')
            ? `${count(get('coins'))} `
            : '',
      stays = has('left')
        ? ((f) =>
            typeof get('left') === 'string'
              ? ` and leave ${get('left') === 'one' ? count('one') : share(get('left'))}`
              : f
                ? ` and leave ${as(f.is === 'S' || f.is === 'C' || f.is === 'D' ? f : { is: 'N', v: f.v, or: [] })}`
                : '')(typeof get('left') === 'string' ? null : figure(get('left')))
        : '';
    if (act === 'long' || act === 'short' || act === 'buy') {
      const size = has('usd')
        ? ` for ${sum(get('usd'))}`
        : has('split')
          ? ((f) => (f ? ` for ${as({ is: 'D', v: (f.v / BigInt(shares) / (ONE / 100n)) * (ONE / 100n), or: [] })}` : ''))(
              figure(get('split')),
            )
          : has('risk')
            ? ((f) => (f ? ` risk ${as({ is: f.is === 'C' ? 'C' : 'D', v: f.v, or: [] })}` : ''))(figure(get('risk')))
            : has('free')
              ? ` with ${share(get('free'))} of my free money`
              : '';
      texts.push(
        `${act} ${has('coins') ? `${count(get('coins'))} coins of ` : ''}${m}${size}${has('lev') ? ` ${times(get('lev'))}` : ''}${at}${exits}${when}`,
      );
    } else if (act === 'close')
      texts.push(`close ${part}my ${m}${at}${when}${stays}${has('stop') ? ` and move the stop to ${level(get('stop'))}` : ''}`);
    else if (act === 'closebut') {
      // All but one, and all but another: all but the two.
      const had = texts.findIndex((x) => /^close .*everything except /.test(x));
      if (had < 0) texts.push(`close ${part}everything except ${m}${stays}`);
      else if (!part && !stays && /^close everything except M\d+(?: and M\d+)*$/.test(texts[had]!)) texts[had] += ` and ${m}`;
      else bad = true;
    } else if (act.startsWith('close'))
      texts.push(
        `close ${part}${{ closeall: 'everything', closelosing: 'all losing trades', closewinning: 'all winning trades', closelongs: 'all longs', closeshorts: 'all shorts' }[act]}`,
      );
    else if (act === 'protect') {
      // "Move the stop to 48,600, and the target to 54k": one order.
      const whose = coins[Number(m.slice(1))]?.ms.map((x) => x.id).join() ?? '',
        had = ends.get(whose);
      if (had && !(/ stop /.test(exits) && / stop /.test(texts[had.at]!)) && !(/ target /.test(exits) && / target /.test(texts[had.at]!)))
        texts[had.at] += exits;
      else {
        ends.set(whose, { at: texts.length });
        texts.push(`${m}${exits}`);
      }
    } else if (act === 'cancel') texts.push(`cancel the ${m} order`);
    else if (act === 'cancelall') texts.push('cancel all orders');
    else if (act === 'flip') texts.push(`flip ${m}`);
    else if (act === 'lever') texts.push(`set the leverage of ${m} to ${times(get('lev'))}`);
    else if (act === 'addmargin') texts.push(`add ${sum(get('usd'))} margin to ${m}`);
    else if (act === 'takemargin') texts.push(`remove ${sum(get('usd'))} margin from ${m}`);
    else if (act === 'change')
      texts.push(
        has('at')
          ? `move the ${m} order to ${level(get('at'))}`
          : `change the size of the ${m} order to ${has('usd') ? sum(get('usd')) : has('coins') ? `${count(get('coins'))} coins` : 'nothing'}`,
      );
    else if (act === 'alert')
      texts.push(`tell me when ${m}${has('at') ? ` hits ${level(get('at'))}` : when.replace(/ when (?:it|M\d+)/, '')}`);
  }
  // All of them but bitcoin, and ether as well: ether was in "all of them" already.
  const kept = texts.flatMap((x) => (/ everything except (.*?)(?: and leave .*)?$/.exec(x)?.[1] ?? '').match(/M\d+/g) ?? []).map(basesOf),
    whole1 = texts.some((x) => /^close .*everything/.test(x));
  if (whole1 && texts.some((x) => /^close (?!.*everything)/.test(x) && !kept.includes(basesOf(/ my (M\d+)/.exec(x)?.[1] ?? ''))))
    bad = true;
  return bad || !texts.length
    ? null
    : { texts: texts.map((t) => ` ${t.replace(/ +/g, ' ').trim()} `), taken: { ...given, figures, coins } };
}
