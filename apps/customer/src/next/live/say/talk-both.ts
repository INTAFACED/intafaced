/**
 * Every sentence is read twice, by rules and by a small model that learned from labelled sentences. Neither is right every time, and they are seldom wrong
 * in the same way: what both say is offered, what only one of them says is offered only if it is sure enough, and the rest is a question. The model
 * writes no amount of its own. It points at the figures of the sentence, and the strict reader makes the order of them.
 */
import type { Market, MarketId } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import type { Look, Mine } from './seen';
import { ruled, strictly, type Hows, type Ruled } from './talk';
import { amiss, ruledOut } from './talk-check';
import { minded } from './talk-mine';
import { guesses, netOf, plainOf, sightOf, widened, type Guess, type Net, type Seen } from './talk-net';
import { take, type Taken } from './talk-words';

let net: Net | null = null;
/** The model's file is here. */
export const learned = (file: ArrayBuffer): void => {
  net = netOf(file);
  lately.clear();
};
export const knows = (): boolean => net !== null;
/** What it said to the last few sentences. A box reads the same words again with every price that comes in, and seldom does that change what it sees. */
const lately = new Map<string, readonly Guess[]>(),
  FEW = 12;
function guessed(model: Net, seen: readonly Seen[]): readonly Guess[] {
  const key = seen.map((x) => `${x.key ?? ''}|${x.on.join()}`).join('\n'),
    had = lately.get(key) ?? guesses(model, seen);
  lately.delete(key);
  lately.set(key, had);
  if (lately.size > FEW) lately.delete(lately.keys().next().value!);
  return had;
}

/** One thing the sentence could mean, as the model wrote it and the strict reader took it. */
export interface Reading {
  readonly is: 'none' | 'ask' | 'order' | 'unread';
  readonly heard: Heard | null;
  /** How sure the model is of all of it. */
  readonly p: number;
  /** The strict reader has a question left, such as a stop on the wrong side of the price. */
  readonly asks: boolean;
  /** Words of the sentence that nothing in it answers to. */
  readonly odd: readonly string[];
  /** Figures that were said and stand nowhere in it, and figures that stand in it as two things. */
  readonly unused: number;
  readonly double: number;
}
export interface Looked {
  readonly taken: Taken;
  readonly seen: readonly Seen[];
}
export function looked(s: Mine, look: Look, all: readonly Market[], sentence: string, here: MarketId | null): Looked {
  const taken = widened(minded(s, all, take(sentence, all)), all);
  return { taken, seen: sightOf(s, look, all, taken, here) };
}
const ACT = /^(?:long|short|buy|close\w*|protect|cancel\w*|flip|lever|\w+margin|change|alert)$/,
  /** Of which wish this step is. */
  actOf = (steps: Guess['steps'], i: number): string =>
    String(steps.slice(0, i).findLast((x) => typeof x === 'string' && ACT.test(x)) ?? '');
export function readingOf(s: Mine, look: Look, all: readonly Market[], { taken, seen }: Looked, how: Hows, { steps, p }: Guess): Reading {
  const first = steps[0],
    points = steps.flatMap((x) => (typeof x === 'number' && seen[x]!.fig !== undefined ? [seen[x]!.key!] : [])),
    figures = new Set(seen.flatMap((x) => (x.fig === undefined ? [] : [x.key!]))),
    unused = [...figures].filter((x) => !points.includes(x)).length;
  if (first === 'none' || first === 'ask') return { is: first, heard: null, p, asks: false, odd: [], unused, double: 0 };
  // The same amount for two trades is no surprise, and the same number as an amount and as a price is one.
  const within: string[][] = [[]];
  for (const [i, x] of steps.entries()) {
    if (typeof x === 'string' && ACT.test(x)) within.push([]);
    if (typeof x === 'number' && seen[x]!.fig !== undefined) within.at(-1)!.push(`${seen[x]!.key!} ${String(steps[i - 1])}`);
  }
  const double = within.reduce((sum, of) => {
    const keys = of.map((x) => x.slice(0, x.lastIndexOf(' ')));
    return sum + keys.length - new Set(keys).size;
  }, 0);
  const words = taken.text.trim().split(/\s+/),
    used = steps.flatMap((x, i) =>
      typeof x === 'number' && typeof steps[i - 1] === 'string' ? [{ act: actOf(steps, i), what: String(steps[i - 1]), at: x }] : [],
    );
  if (
    ruledOut(
      words,
      used,
      steps.filter((x): x is string => typeof x === 'string'),
    )
  )
    return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  const plain = plainOf(steps, seen, taken, all, s),
    all0 = plain && strictly(s, look, all, plain, how),
    // The same order twice is one: nobody sends it again by saying it again.
    heard = all0 && {
      ...all0,
      wants: all0.wants.filter((w, i, of) => w.is === 'ask' || of.findIndex((x) => x.is === w.is && x.line === w.line) === i),
    };
  if (!heard) return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  const odd = amiss(
    s,
    taken.text,
    heard.wants,
    (id) => taken.coins.flatMap((c, n) => (c.ms.some((m) => m.id.toLowerCase() === id) ? [n] : [])),
    (id) => {
      const m = all.find((x) => x.id.toLowerCase() === id);
      return m ? look.mark(m.id) : null;
    },
  );
  return { is: 'order', heard, p, asks: heard.wants.some((w) => w.is === 'ask'), odd, unused, double };
}

/** What is known of a reading before one of them is offered. `BY` says how much each of these counts for or against it, learned from labelled sentences. */
export const KNOWN = [
  'logp',
  'first',
  'p95',
  // What the rules made of the sentence: the same, the same before a doubt took it away, or something else.
  'agree',
  'behind',
  'nones',
  'asksboth',
  'clash_order',
  'clash_none',
  'clash_ask',
  'clash_doubt',
  'asks',
  'odd',
  'unread',
  'unused',
  'unused_fix',
  'double',
  'ruleonly',
  'is_none',
  'is_ask',
  'orders2',
  // A change of mind stands behind it, or it is told as past, planned or somebody else's.
  'taken_back',
  'told',
] as const;
export interface Weighed {
  readonly is: Reading['is'];
  /** Two readings that would send the same are one. */
  readonly key: string;
  readonly heard: Heard | null;
  readonly known: readonly number[];
}
const FIXES =
    / (?:no|nope|nee|ne|nein|noe|sorry|wait|warte|halt|actually|quatsch|ach|aeh|aehm|um|uh|correction|korrektur|hang on|hold on|moment|scratch|lieber|doch|mein|mean|meant|meine|meinte|instead|rather|make (?:it|that)|sondern|statt|not|nicht|eher|well|oder|or) /,
  BACK =
    / (?:nvm|never ?mind|nevermind|forget|scrap|scratch|strike|skip|drop|ignore|leave|hold off|cancel that|dont|don t|do not|not|nothing|nix|nichts|nee|nein|nope|no|egal|vergiss|lass|lassen|streich|streiche|kommando zurueck|doch nicht|stopp|stop that|sod it|undo|abort|bin that|instead|wait|warte|actually|quatsch) /,
  TOLD =
    / (?:he|she|they|his|her|their|er|sie|mate|friend|buddy|bruder|brother|sister|freund|freundin|kumpel|kollege|colleague|boss|wife|husband|frau|mann|says|said|sagt|sagte|meinte|reckons|thinks|thought|told|yesterday|gestern|earlier|vorhin|last|letzte|letzten|letztes|already|schon|just|gerade|was|were|war|waren|had|hatte|haette|did|would|wuerde|should|sollte|could|koennte|might|maybe|vielleicht|if|falls|wenn|when|tomorrow|morgen|later|spaeter|thinking|ueberlege|considering|almost|nearly|fast|beinahe|wish|wuenschte|imagine|remember|wonder|why|warum|what|was|how|wie|who|wer|someone|jemand|people|leute|everyone|alle) /;
/** The same trade whichever way it is written: a stop as a distance or as the price it comes to, and the coin itself or the bet on it, which the screen decides. */
const plainly = (h: Heard): string => [...new Set(h.wants.map(saying))].sort().join('|');
function saying(w: Want): string {
  if (w.is === 'ask') return `? ${w.words}`;
  const line = w.line.replace(/-USDC\b/g, '-PERP').replace(/\bbuy /g, 'long ');
  if (w.is !== 'order') return line;
  const d = w.said.draft,
    ends: { readonly stop?: unknown; readonly target?: unknown } = d?.do === 'open' || d?.do === 'protect' ? d : (w.open ?? {});
  return line.replace(/ (stop|target) (?=\d)\S+/g, (hit, what: 'stop' | 'target') => {
    const at = ends[what];
    return typeof at === 'string' && /^\d/.test(at) ? ` ${what} ${Number(at).toPrecision(4)}` : hit;
  });
}
const questions = (h: Heard): boolean => h.wants.some((w) => w.is === 'ask');

/** Everything the sentence could mean, each with what is known of it. */
export function weighs({ heard: said, behind }: Ruled, readings: readonly Reading[], text: string): readonly Weighed[] {
  const rules = !said ? 'null' : !said.wants.length ? 'none' : !questions(said) ? 'order' : behind && !questions(behind) ? 'doubt' : 'ask',
    theirs = rules === 'order' ? plainly(said!) : rules === 'doubt' ? plainly(behind!) : null,
    of = (is: Reading['is'], heard: Heard | null): string => (is === 'order' ? plainly(heard!) : is),
    fix = FIXES.test(` ${text} `),
    kinds = new Map<string, { r: Reading; p: number }>();
  for (const r of readings) {
    const key = of(r.is, r.heard),
      had = kinds.get(key);
    kinds.set(key, { r: had && had.p >= r.p ? had.r : r, p: Math.min(1, (had?.p ?? 0) + r.p) });
  }
  const top = Math.max(...[...kinds.values()].map((x) => x.p)),
    row = (f: Partial<Record<(typeof KNOWN)[number], number | boolean>>): readonly number[] => KNOWN.map((k) => Number(f[k] ?? 0)),
    out: Weighed[] = [];
  for (const [key, { r, p }] of kinds) {
    const order = r.is === 'order',
      same = order && key === theirs,
      other = order && !same;
    out.push({
      is: r.is,
      key,
      heard: r.heard,
      known: row({
        logp: Math.log(Math.max(p, 1e-4)),
        first: p === top,
        p95: p > 0.95,
        agree: same && rules === 'order',
        behind: same && rules === 'doubt',
        nones: r.is === 'none' && (rules === 'none' || rules === 'null'),
        asksboth: r.is === 'ask' && rules === 'ask',
        clash_order: rules === 'order' && (other || r.is === 'none' || r.is === 'ask'),
        clash_none: other && (rules === 'none' || rules === 'null'),
        clash_ask: other && rules === 'ask',
        clash_doubt: other && rules === 'doubt',
        asks: r.asks,
        odd: r.odd.length > 0,
        unread: r.is === 'unread',
        unused: order && !fix && Math.min(3, r.unused),
        unused_fix: order && fix && Math.min(3, r.unused),
        double: Math.min(2, r.double),
        is_none: r.is === 'none',
        is_ask: r.is === 'ask',
        orders2: order && r.heard!.wants.length > 1,
        taken_back: order && BACK.test(` ${text} `),
        told: order && TOLD.test(` ${text} `),
      }),
    });
  }
  if (rules === 'order' && !kinds.has(theirs!))
    out.push({
      is: 'order',
      key: theirs!,
      heard: said,
      known: row({
        logp: Math.log(1e-4),
        ruleonly: true,
        orders2: said!.wants.length > 1,
        taken_back: BACK.test(` ${text} `),
        told: TOLD.test(` ${text} `),
      }),
    });
  return out;
}
/** How much each of `KNOWN` counts, what stands against all of them, and how sure one has to be before it is offered. */
const BY: readonly number[] = [
    0.21, 0.32, 0.52, 1.47, 0.11, 0.52, 0.43, -0.33, -0.89, -0.34, -0.05, -0.47, -0.2, -1.57, -0.02, 0.3, -0.07, 0.82, 1.24, 0.17, -0.75,
    -0.61, -0.48,
  ],
  NONE_OF_THEM = -1.6,
  SURE = 0.6;
const UNREAD = /(?:still being|can’t be) read|^Checking what/,
  early = (w: Want): boolean =>
    w.is === 'ask' ? UNREAD.test(w.words) : w.is === 'order' && w.said.problems.some((p) => UNREAD.test(p.words));
/** What isn't there at all: the close of a candle, a stop that follows, an order for tomorrow. */
const cannot = (w: Want): boolean =>
  w.is === 'ask' && /not at the close of a candle|isn’t possible here|wait for a price here, not for a time/.test(w.words);
/** "0.5 btc in usd": a sum, and the box works it out. */
const SUM = / N\d+ M\d+ (?:in|to|into|nach|as) (?:usd|usdt|usdc|dollars?|eur|euros?|chf|gbp|pounds?|D\d+|F\d+) $/;
/** Neither of them is sure. */
const AGAIN: Heard = { wants: [{ is: 'ask', words: 'I’m not sure I got that right. Say it once more, shorter.', next: [] }], sure: 2 };

export function settle(rules: Ruled, readings: readonly Reading[], text: string): Heard | null {
  const said = rules.heard,
    all = weighs(rules, readings, text),
    score = all.map((x) => Math.exp(x.known.reduce((sum, v, i) => sum + v * BY[i]!, 0))),
    whole = score.reduce((a, b) => a + b, Math.exp(NONE_OF_THEM)),
    best = score.indexOf(Math.max(...score)),
    one = all[best]!,
    sure = score[best]! / whole;
  // A question of the rules says what is missing. Where they found nothing to do, only something that looks like a wish is asked back.
  if (said && !said.wants.length && said.sure === 2 && sure < SURE) return said;
  if (sure < SURE || one.is === 'unread' || one.is === 'ask')
    return said?.wants.length ? (questions(said) ? said : AGAIN) : one.is !== 'none' && sure > 0.4 ? AGAIN : said;
  // Nothing in it is a wish: what the rules say to it, or nothing. That something can't be done here is said all the same.
  if (one.is === 'none') return !said?.wants.length || said.wants.some(cannot) ? said : { wants: [], sure: 0 };
  // The same question, and the rules know its words better: "some" is no amount.
  const [mine, theirs] = [one.heard!.wants, said?.wants ?? []],
    asked = theirs[0]?.is === 'ask' ? theirs[0].words : theirs[0]?.is === 'order' ? theirs[0].said.problems[0]?.words : undefined;
  if (mine.length === 1 && theirs.length === 1 && asked?.startsWith('How much') && openOf(mine[0]!) === 'size') return said;
  return one.heard;
}
/** What a trade still misses. */
const openOf = (w: Want): 'size' | 'stop' | null =>
  w.is !== 'order'
    ? null
    : !w.open
      ? w.said.problems[0]?.words.startsWith('How much')
        ? 'size'
        : null
      : (w.open.usd ?? w.open.coins ?? w.open.share ?? w.open.risk) === undefined
        ? 'size'
        : 'stop';

/** Null: nothing in it is about an order, and it isn't a sentence either. */
export function hear(s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Heard | null {
  const rules = ruled(s, look, all, sentence, how);
  // A name to look for, a room, a payment: no sentence about a trade, and nothing for the model. And what can't be read yet can't be judged yet.
  if (!net || !rules.heard || sentence.length > 700 || rules.heard.wants.some(early)) return rules.heard;
  const sight = looked(s, look, all, sentence, how.here ?? null);
  if (sight.seen.length > 160 || SUM.test(sight.taken.text)) return rules.heard;
  return settle(
    rules,
    guessed(net, sight.seen).map((g) => readingOf(s, look, all, sight, how, g)),
    sight.taken.text,
  );
}
