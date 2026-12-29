/**
 * Every sentence is read twice, by rules and by a small model that learned from labelled sentences. Neither is right every time, and they are seldom wrong
 * in the same way: what both say is offered, what only one of them says is offered only if it is sure enough, and the rest is a question. The model
 * writes no amount of its own. It points at the figures of the sentence, and the strict reader makes the order of them.
 */
import { patterned } from './patterns';
import type { Market, MarketId } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { ONE, parse, type Look, type Mine } from './seen';
import { ruled, strictly, type Hows, type Ruled } from './talk';
import { saidIn } from './talk-asides';
import { amiss, never, passed, ruledOut } from './talk-check';
import { repeats, timed, trails } from './talk-later';
import { minded } from './talk-mine';
import { asSaid, guesses, netOf, plainOf, sightOf, widened, type Guess, type Net, type Seen } from './talk-net';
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
    had = lately.get(key) ?? guesses([model], seen);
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
  const taken = widened(minded(s, all, saidIn(sentence, take(sentence, all)), look.mark), all);
  return { taken, seen: sightOf(s, look, all, taken, here) };
}
/** Where the name of a market stands among the words. */
const namedIn =
  ({ coins }: Taken) =>
  (id: string): readonly number[] =>
    coins.flatMap((c, n) => (c.ms.some((m) => m.id.toLowerCase() === id) ? [n] : []));
const ACT = /^(?:long|short|buy|close\w*|protect|cancel\w*|flip|lever|\w+margin|change|alert)$/,
  /** Of which wish this step is. */
  actOf = (steps: Guess['steps'], i: number): string =>
    String(steps.slice(0, i).findLast((x) => typeof x === 'string' && ACT.test(x)) ?? '');
/** "All that are down", and then one of them once more by its name: it is closed already. */
const covered = (w: Want, of: readonly Want[]): boolean =>
  w.is !== 'ask' &&
  /^close \S+$/.test(w.line) &&
  of.some((x) => x.is !== 'ask' && /^close everything(?: except |$)/.test(x.line) && !x.line.split(/[ ,]+/).includes(w.line.slice(6)));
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
      (at) => {
        const f = taken.figures[seen[at]?.fig ?? -1];
        return f?.is === 'S' ? f.v * 2n === ONE : f?.is === 'C' && f.v === 50n * ONE;
      },
    )
  )
    return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  const plain = plainOf(steps, seen, taken, all, s),
    all0 = plain && strictly(s, look, all, plain, how),
    // The same order twice is one: nobody sends it again by saying it again.
    heard = all0 && {
      ...all0,
      wants: all0.wants.filter(
        (w, i, of) =>
          of.findIndex(
            (x) => x.is === w.is && (x.is === 'ask' ? w.is === 'ask' && x.words === w.words : w.is !== 'ask' && x.line === w.line),
          ) === i && !covered(w, of),
      ),
    };
  if (!heard) return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  if (never(s, asSaid(taken), heard.wants, namedIn(taken))) return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  if (
    passed(
      asSaid(taken),
      (n) => taken.figures[n]?.v ?? null,
      heard.wants,
      (line) => {
        const m =
          all.find((x) => line.split(/[ ,]/).includes(x.id.toLowerCase())) ??
          all.find((x) => x.kind === 'perp' && line.startsWith(`tell me when ${x.base.toLowerCase()} `));
        return m ? look.mark(m.id) : null;
      },
      s.orders.flatMap((o) => (o.price ? [parse(o.price)] : [])),
      s.pos.flatMap((p) => look.mark(p.market) ?? []),
    )
  )
    return { is: 'unread', heard: null, p, asks: false, odd: [], unused, double };
  const odd = amiss(s, asSaid(taken), heard.wants, namedIn(taken), (id) => {
    const m = all.find((x) => x.id.toLowerCase() === id);
    return m ? look.mark(m.id) : null;
  });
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
const plainly = (h: Heard, s?: Mine): string => [...new Set(h.wants.flatMap((w) => alike(saying(w), s)))].sort().join('|');
/** "Close half, stop to entry" is two things, and "all longs" is what "everything except the short" is where there are no others. */
function alike(line: string, s: Mine | undefined): readonly string[] {
  const and = /^(close (?:\S+% )?(\S+)), stop to (\S+)$/.exec(line);
  if (and) return [and[1]!, `${and[2]!} stop ${/^\d/.test(and[3]!) ? Number(and[3]).toPrecision(4) : and[3]!}`];
  const many = /^close (?:(\S+%) of )?(all longs|all shorts|everything)(?: except (.+))?$/.exec(line);
  if (!many || !s?.pos.length) return [line];
  const but = many[3]?.split(/[ ,]+/) ?? [];
  return s.pos
    .filter((p) => (many[2] === 'all longs' ? p.dir === 1 : many[2] === 'all shorts' ? p.dir === -1 : true) && !but.includes(p.market))
    .map((p) => `close ${many[1] ? `${many[1]} ` : ''}${p.market}`);
}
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
export function weighs({ heard: said, behind }: Ruled, readings: readonly Reading[], text: string, s?: Mine): readonly Weighed[] {
  const rules =
      (!said || !said.wants.length) && behind && !questions(behind)
        ? 'doubt'
        : !said
          ? 'null'
          : !said.wants.length
            ? 'none'
            : !questions(said)
              ? 'order'
              : behind && !questions(behind)
                ? 'doubt'
                : 'ask',
    theirs = rules === 'order' ? plainly(said!, s) : rules === 'doubt' ? plainly(behind!, s) : null,
    of = (is: Reading['is'], heard: Heard | null): string => (is === 'order' ? plainly(heard!, s) : is),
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
    0.22, 0.6, 0.7, 1.3, 0.51, 0.66, 0.25, -0.62, -0.49, -0.09, -0.23, -0.75, -0.44, -2.11, -0.39, 0.2, -0.22, 0.64, 0.56, 0.19, -0.39,
    0.13, -0.02,
  ],
  NONE_OF_THEM = -1.8,
  SURE = 0.7,
  /** Where the rules found nothing to do at all. */
  SURE_ALONE = 0.8;
const UNREAD = /(?:still being|can’t be) read|^Checking what/,
  early = (w: Want): boolean =>
    w.is === 'ask' ? UNREAD.test(w.words) : w.is === 'order' && w.said.problems.some((p) => UNREAD.test(p.words));
/** What isn't there at all: the close of a candle, a stop that follows, an order for tomorrow. */
const cannot = (w: Want): boolean =>
  w.is === 'ask' && /not at the close of a candle|isn’t possible here|wait for a price here, not for a time/.test(w.words);
/** "0.5 btc in usd": a sum, and the box works it out. */
const SUM = / N\d+ M\d+ (?:in|to|into|nach|as) (?:usd|usdt|usdc|dollars?|eur|euros?|chf|gbp|pounds?|D\d+|F\d+) $/;
/** "If btc falls below 47, close my eth", "verkaufe eth wenn es 5 Prozent steigt": the whole sentence, and each word of it is known. */
const ONE_WISH = [
    '(?:long|short|buy) M\\d+ for D\\d+(?:(?: with)? X\\d+| (?:stop|target) (?:at )?[CRN]\\d+)*',
    'close (?:[SCD]\\d+ of )?(?:my )?M\\d+(?: at N\\d+)?',
    'set the (?:stop|target) of M\\d+ to (?:[NC]\\d+|entry)',
    'set the stop of M\\d+ to N\\d+ and the target to N\\d+',
    'remove the (?:stop|target) of M\\d+',
    'set the leverage of M\\d+ to X\\d+',
  ].join('|'),
  WHOLE = [
    patterned(`^ (?:${ONE_WISH})(?:(?: (?:and|,|then))+ (?:${ONE_WISH}))+ (?:\\. )?$`),
    /^ set the stop of M\d+ to N\d+ and the target to N\d+ (?:\. )?$/,
    /^ (?:if|when|once|as soon as|wenn|sobald|falls) M\d+ (?:(?:hits|reaches|gets|goes|falls|drops|rises|climbs|to|at|below|under|above|over|auf|unter|ueber|down|up) )+[NDC]\d+ (?:(?:faellt|steigt|ist|geht) )?, close my M\d+ (?:\. )?$/,
    /^ (?:sell|close|verkauf|verkaufe|schliess|schliesse) (?:my |mein\w* )?M\d+ (?:when|if|once|wenn|sobald|falls) (?:it|es|er|sie|der kurs|the price) (?:um |by )?(?:(?:rises|falls|drops|climbs) (?:by )?C\d+|C\d+ (?:steigt|faellt)) (?:\. )?$/,
  ];
/** Neither of them is sure. */
const AGAIN: Heard = { wants: [{ is: 'ask', words: 'I’m not sure I got that right. Say it once more, shorter.', next: [] }], sure: 2 };

export function settle(rules: Ruled, readings: readonly Reading[], text: string, s?: Mine): Heard | null {
  const said = rules.heard,
    all = weighs(rules, readings, text, s),
    score = all.map((x) => Math.exp(x.known.reduce((sum, v, i) => sum + v * BY[i]!, 0))),
    whole = score.reduce((a, b) => a + b, Math.exp(NONE_OF_THEM)),
    best = score.indexOf(Math.max(...score)),
    one = all[best]!,
    sure = score[best]! / whole,
    needs = one.known[KNOWN.indexOf('clash_none')] ? SURE_ALONE : SURE;
  // A question of the rules says what is missing. Where they found nothing to do, only something that looks like a wish is asked back.
  if (said && !said.wants.length && said.sure === 2 && sure < needs) return said;
  if (sure < needs || one.is === 'unread' || one.is === 'ask')
    return said?.wants.length ? (questions(said) ? said : AGAIN) : one.is !== 'none' && sure > 0.4 ? AGAIN : said;
  // Nothing in it is a wish: what the rules say to it, or nothing. That something can't be done here is said all the same.
  if (one.is === 'none') return !said?.wants.length || said.wants.some(cannot) ? said : { wants: [], sure: 0 };
  // The same question, and the rules know its words better: "some" is no amount.
  const [mine, theirs] = [one.heard!.wants, said?.wants ?? []],
    asked = theirs[0]?.is === 'ask' ? theirs[0].words : theirs[0]?.is === 'order' ? theirs[0].said.problems[0]?.words : undefined;
  if (mine.length === 1 && theirs.length === 1 && asked?.startsWith('How much') && openOf(mine[0]!) === 'size') return said;
  // "200 solana", which is more than they have: so many of it, or dollars?
  if (mine.length === 1 && theirs.length === 1 && asked && COINS_OR_DOLLARS.test(asked)) return said;
  return one.heard;
}
const COINS_OR_DOLLARS = /^[\d.]+ \S+, or \$[\d.]+(?: of it)?\?$/;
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

/** What the rules read, without what nobody may offer. */
export function rulesOf(s: Mine, { heard, behind }: Ruled, { taken }: Looked): Ruled {
  const bad = (h: Heard | null): boolean => !!h && never(s, asSaid(taken), h.wants, namedIn(taken));
  return bad(heard) ? { heard: AGAIN, behind: null } : { heard, behind: bad(behind) ? null : behind };
}
/** Words a wish begins with. */
const BIDS =
    /^(?:(?:please|pls|bitte|ok|okay|so|hey|just|can you|could you|kannst du|also|and|und|then|dann)[, ]+)*(?:buy|get|grab|sell|close|cancel|cut|take|move|set|put|add|raise|lower|make|long|short|flip|turn|open|stop|tell me|let me know|alert|ping|cover|exit|trim|reduce|remove|kauf|kaufe|hol|hole|verkauf|verkaufe|schlie(?:ß|ss)e?|mach|mache|nimm|setz|setze|zieh|ziehe|leg|lege|geh|pack|stell|stelle|storniere?|l(?:ö|oe)sche?|dreh|drehe|sag|melde|erh(?:ö|oe)he|reduziere?|gib|steck|stecke)(?= )/i,
  /** Where somebody begins to say why. */
  WHY =
    /^(?:ich|i|i'm|im|i've|ive|i'll|weil|because|cause|cos|since|denn|it|its|it's|that|that's|thats|he|she|my|der|die|das|er|sie|es|ist|wir|we|before|bevor)$/i,
  /** What may say something about the wish itself, so that it can't be left out. */
  WEIGHS =
    /(?<!\p{L})(?:not|no|n't|\p{L}+n['’]?t|nicht|kein\p{L}*|nie|never|nee|nein|but|aber|only|nur|if|wenn|falls|when|sobald|or|oder|else|sonst|unless|until|bis|except|au(?:ß|ss)er|maybe|vielleicht|eventuell|should|soll\p{L}*|would|w(?:ü|ue)rde\p{L}*|k(?:ö|oe)nnte\p{L}*|might|instead|statt\p{L}*|lieber|rather|actually|eigentlich|mean|meant|mein\p{L}{0,2} ich|meinte|sorry|wait|warte|forget|vergiss|mind|said|says|told|sagt\p{L}*|meint\p{L}*|thought|dachte|did|hatte|habe? .* (?:ge\p{L}+|ver\p{L}+)|yesterday|gestern|last|letzte\p{L}*|ago|tomorrow|morgen|later|sp(?:ä|ae)ter|tonight|heute abend|stop\p{L}*|target|ziel|limit|leverage|hebel|margin|long|longs|short|shorts|buy|sell|close|half|h(?:ä|ae)lfte|third|quarter|all|alle\p{L}*|both|beide\p{L}*|rest|double|doppelt|triple|percent|prozent|euros?|pounds?|francs?|franken|yen|wrong|falsch|too|zu|leave|keep|lass\p{L}*|behalt\p{L}*|already|schon|bereits|pending|correct|right|hinfällig|nichts|nothing)(?!\p{L})/iu;
/** What somebody wants, and behind it why: "move my stop to break even ich will nicht mehr …". The wish alone, where the reason has no figure, no market and no word that could change it. */
export function hear(s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Heard | null {
  const whole = heardIn(s, look, all, sentence, how);
  if (
    !whole?.wants.length ||
    whole.wants.some((w) => w.is !== 'ask' || !w.words.startsWith('I’m not sure')) ||
    !BIDS.test(sentence.trim()) ||
    sentence.length > 300
  )
    return whole;
  const words = sentence.trim().split(/\s+/),
    cuts = words.flatMap((w, i) => (i >= 3 && words.length - i >= 3 && WHY.test(w.replace(/[^\p{L}'’]/gu, '')) ? [i] : [])).slice(0, 4);
  for (const i of cuts) {
    const why = words.slice(i).join(' ');
    if (/\d/.test(why) || WEIGHS.test(why)) continue;
    const { figures, coins } = take(why, all);
    if (figures.length || coins.length) continue;
    const wish = heardIn(
      s,
      look,
      all,
      words
        .slice(0, i)
        .join(' ')
        .replace(/[\s,;–-]+$/, ''),
      how,
    );
    if (wish?.wants.length && wish.wants.every((w) => w.is !== 'ask')) return wish;
  }
  return whole;
}
/** Null: nothing in it is about an order, and it isn't a sentence either. */
function heardIn(s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Heard | null {
  const first = ruled(s, look, all, sentence, how);
  // A name to look for, a room, a payment: no sentence about a trade, and nothing for the model. And what can't be read yet can't be judged yet.
  if (!first.heard || first.heard.wants.some(early)) return first.heard;
  const sight = looked(s, look, all, sentence, how.here ?? null),
    rules = rulesOf(s, first, sight);
  // Said in so few words that nothing is left to weigh.
  if (WHOLE.some((x) => x.test(sight.taken.text)) && rules.heard?.wants.length && !questions(rules.heard))
    return able(rules.heard, asSaid(sight.taken));
  const model = net;
  if (!model || sentence.length > 700) return able(rules.heard, asSaid(sight.taken));
  if (sight.seen.length > 160 || SUM.test(sight.taken.text)) return able(rules.heard, asSaid(sight.taken));
  return able(
    settle(
      rules,
      guessed(model, sight.seen).map((g) => readingOf(s, look, all, sight, how, g)),
      asSaid(sight.taken),
      s,
    ),
    asSaid(sight.taken),
  );
}
/** "Close my trades at 5pm": nothing here waits for a time, and closing them now isn't what was asked. The same for a stop that follows the price. */
function able(heard: Heard | null, said: string): Heard | null {
  if (!heard?.wants.some((w) => w.is === 'ask' || !w.line.startsWith('tell me '))) return heard;
  if (heard.wants.some(cannot)) return heard;
  const ask = (words: string, next: readonly string[]): Heard => ({ wants: [{ is: 'ask', words, next: [...next] }], sure: 2 });
  if (timed(said)) return ask('An order can wait for a price here, not for a time.', []);
  if (repeats(said)) return ask('An order that repeats itself isn’t possible here.', []);
  const stops = heard.wants.flatMap((w) => (w.is !== 'ask' && / stop /.test(w.line) ? [w.line] : []));
  if (trails(said) && (stops.length || heard.wants.every((w) => w.is === 'ask')))
    return ask('A stop that follows the price isn’t possible here.', stops);
  return heard;
}

/** What the learned reader alone makes of a sentence, and how sure it is of all of it. Null: its file isn't here yet, or there is too much to read. */
export interface Surest {
  readonly is: Reading['is'];
  readonly heard: Heard | null;
  readonly p: number;
}
export function surest(s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Surest | null {
  if (!net || sentence.length > 700) return null;
  const sight = looked(s, look, all, sentence, how.here ?? null);
  if (sight.seen.length > 160) return null;
  const kinds = new Map<string, Surest>();
  for (const g of guessed(net, sight.seen)) {
    const r = readingOf(s, look, all, sight, how, g),
      key = r.is === 'order' ? r.heard!.wants.map((w) => (w.is === 'ask' ? `? ${w.words}` : w.line)).join('\n') : r.is,
      had = kinds.get(key);
    kinds.set(key, { is: r.is, heard: had?.heard ?? r.heard, p: Math.min(1, (had?.p ?? 0) + r.p) });
  }
  return [...kinds.values()].reduce<Surest | null>((best, k) => (best && best.p >= k.p ? best : k), null);
}
