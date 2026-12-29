/**
 * What somebody wants, out of a sentence said the way people talk: each order in it as one line that `sayCore` reads strictly, or the one question that
 * is left. Every order is worked out twice, once here and once by that reader, and stands only where both say the same. Where a word could mean two
 * things that lead to different orders, it asks.
 */
import { patterned } from './patterns';
import type { Dec, Draft, Market, MarketId, Said } from '../../plug';
import type { Asks as Open, Heard, Want } from '../../plug/heard';
import { kindOf, read, wayOf, type Act, type Aim, type Group, type Mark, type When } from './talk-rules';
import { amiss } from './talk-check';
import { CHATTER } from './talk-chatter';
import { bareOf, otherwise } from './talk-phrases';
import { saidIn, without } from './talk-asides';
import { minded } from './talk-mine';
import { take, UNLISTED, type Figure, type Taken } from './talk-words';
import { div, mul, ONE, parse, posOf, text, toStep, ZERO, type Amount, type Look, type Mine, type Pos } from './seen';

export interface Hows {
  /** "Buy" is the coin itself, wherever one can own it. */
  readonly owns?: boolean;
  /** The market on screen. */
  readonly here?: MarketId | null;
  /** Reads one line strictly. */
  strict(line: string): Said;
}
type Side = 'long' | 'short';
interface Bare {
  readonly i: number;
  readonly is: Figure['is'];
  /** What stands beside it: a word, or "M", "Z", "" at the end. */
  readonly before: string;
  readonly after: string;
}
interface Level {
  readonly at: Aim;
  readonly coin: number | null;
  readonly all: boolean;
  readonly trail: boolean;
  readonly take: boolean;
}
/** Everything one order is said with. */
interface Frame {
  act: Act | null;
  weak: boolean;
  way: 'in' | 'out' | null;
  gone: boolean;
  side: Side | null;
  coins: number[];
  /** Named as a trade that is there. */
  held: { side: Side | null; coin: number | null; sure: boolean }[];
  size: { fig: number; free: boolean; own?: boolean } | null;
  bare: Bare[];
  part: number | 'all' | 'rest' | 'some' | null;
  less: boolean;
  risk: number | null;
  lev: number | 'most' | null;
  stop: Level | null;
  target: Level | null;
  when: When | null;
  exits: { when?: When; at?: number }[];
  /** `um`: "um 200 Dollar", which is how much as often as at which price. */
  limit: { fig: number; edge: boolean; money: boolean; um?: boolean } | null;
  which: Group | null;
  /** "My worst long": of these only. */
  also: Group[];
  but: number[];
  /** "But not my winners." */
  butOf: Group[];
  /** "Leave the rest running." */
  spares: boolean;
  /** "Down to 20 %": so much of it stays. */
  left: number | null;
  /** It names something that isn't traded here. */
  strange: boolean;
  /** Of a group of trades: a word nobody read stands behind it. */
  vague: boolean;
  /** "Not brent." */
  nots: number[];
  own: boolean;
  each: boolean;
  more: boolean;
  tell: boolean;
  orders: (Mark & { k: 'orders' }) | null;
  cant: (Mark & { k: 'cant' })['what'] | null;
  words: string[];
  or: boolean;
  fix: boolean;
  /** Two amounts for one thing. */
  twice: boolean;
  /** A word beside the wish that could turn it round, and that nothing here read: "not", "except", "unless". */
  odd: boolean;
  safe: boolean;
  /** "Bring it up to 1540." */
  to: number | 'entry' | null;
  again: boolean;
  split: boolean;
  /** "All the other trades." */
  others: boolean;
  /** "The loser": one, and not each of them. */
  one: boolean;
  question: boolean;
  soft: boolean;
  /** Which of its numbers came last, for "1500, no, 1450". */
  last: 'size' | 'stop' | 'target' | 'limit' | 'when' | 'exit' | 'lev' | 'risk' | null;
}
const empty = (): Frame => ({
  act: null,
  weak: false,
  way: null,
  gone: false,
  side: null,
  coins: [],
  held: [],
  size: null,
  bare: [],
  part: null,
  less: false,
  risk: null,
  lev: null,
  stop: null,
  target: null,
  when: null,
  exits: [],
  limit: null,
  which: null,
  also: [],
  but: [],
  butOf: [],
  spares: false,
  left: null,
  strange: false,
  vague: false,
  nots: [],
  own: false,
  each: false,
  more: false,
  tell: false,
  orders: null,
  cant: null,
  words: [],
  or: false,
  fix: false,
  twice: false,
  odd: false,
  safe: false,
  to: null,
  again: false,
  split: false,
  others: false,
  one: false,
  question: false,
  soft: false,
  last: null,
});

const SPLITS =
  /^(?:[,.!?]|and|und|&|then|dann|but|aber|plus|sowie|danach|afterwards|also|so|or|oder|anyway|jedenfalls|deswegen|deshalb|daher|therefore|because|weil|cause|cuz|denn|while|whereas)$/;
/** Behind these a new thought begins, whatever stood before. */
const AGAIN = /^(?:[.!?]|but|aber|so|also|anyway|jedenfalls|deswegen|deshalb|daher|therefore|dann|then)$/;
const OPENING: ReadonlySet<Act> = new Set(['buy', 'long', 'short', 'add', 'double']);
const LEAVING: ReadonlySet<Act> = new Set(['sell', 'close']);

/** Words that turn a wish round. Where one is left over nobody knows what it did. */
const TURNS =
  /^(?:not|never|no|kein\w*|without|ohne|except|ausser|unless|instead|statt|anstatt|dont|else|otherwise|sonst|neither|nor|weder)$/;
/** Words that carry a part of an order. Every one of them has to be read by a rule: where one is left over, something was said that nobody here understood. */
const HEAVY: ReadonlySet<string> = new Set(
  (
    'trailing trail trails nachziehen nachziehend mitziehen lass lasst lassen leave keep behalte behalten save amend revise modify edit adjust change move update shift correct withdraw withdrawal deposit transfer lend borrow stake staking convert exchange if when until till unless whether would were what why how which whose split equally evenly each every both all others another remaining remainder half halves third quarter twice double triple couple dozen pair less fewer least most max maximum minimum stop stops target limit limits entry cost profit profits loss losses risk margin leverage hedge order orders buy buying sell selling close closing long short cover cancel flip reverse reduce increase add trim exit above below under over rise fall rises falls drops reaches hits percent euro euros pound pounds francs yen chf eur gbp quid tomorrow later daily weekly monthly except apart besides ' +
    'wenn falls sobald bis ob wuerde waere was warum wieso wie welche welcher welches jeweils beide beiden alle jede jeden andere anderen restliche rest haelfte drittel viertel doppelt doppelte dreifach paar dutzend weniger hoechstens mindestens maximal minimal stopp ziel ziele einstieg gewinn gewinne verlust verluste risiko hebel auftrag auftraege kaufen kauf verkaufen verkauf schliessen zumachen ueber unter runter rauf hoch steigt faellt erreicht prozent franken pfund morgen spaeter taeglich woechentlich monatlich aendern aendere anpassen verschieben ueberweisen auszahlen einzahlen abheben leihen tauschen umtauschen'
  ).split(' '),
);
/** What somebody did, had or lost, and no wish. */
const GONE =
  /(?:ed|te|ten|tet|test)$|^ge\w+(?:t|en)$|^(?:lost|lose|verlor\w*|verlier\w*|hatte|had|owe|schulde|missed|bought|sold|held|kept|own|besitz\w*|won|made|spent|paid|got|forgot|vergess\w*|vergiss|forget|regret|bereu\w*|fast|almost|beinahe|nearly|nie|warte\w*|wait\w*|minus|plus|against|below|above|gegen|unter|ueber|half|lend|loan|borrow|leih\w*|send|schick\w*|win|bekam|kriegte)$/;
/** A number nobody could read. */
const NUMBERLIKE =
  /hundert|tausend|zi?g$|^(?:zwan|drei|vier|fuen?f|sech|sieb|acht|neun)\w*zehn|hundred|thousand|ty$(?<=(?:twen|thir|for|fif|six|seven|eigh|nine)ty)/;
/** "Twenty of them, that is": the same thing said once more. */
const RESTATES =
  /^(?:of|them|that|thats|this|is|are|das|waeren|waere|sind|ist|heisst|macht|makes|stueck|shares?|units?|pieces?|exactly|genau|about|etwa|so|all|it|in|total|insgesamt|zusammen|zur|zum|gleich|too|davon|namely|naemlich|i|mean|meine|ich)$/;
const CONDITION = /^(?:if|when|once|unless|until|till|wenn|falls|sobald|solange|bis|erst|sollte|should|whenever|provided)$/;
/** What the account itself says to an order: how much of it there is, how much of it goes and stays, and where its stop, its target and its waiting orders stand. */
function figuresOf(
  s: Mine,
  look: Look,
  h: Heard,
): {
  readonly said: ReadonlySet<string>;
  readonly away: readonly Amount[];
  /** "A third, that's two": worked out from a share, and never to the last digit. */ readonly about: readonly Amount[];
  /** What is lost at the stop: "max loss 20 dollars". */ readonly lost: readonly Amount[];
} {
  const out = new Set<string>(),
    away: Amount[] = [],
    about: Amount[] = [],
    lost: Amount[] = [],
    apart = (a: Amount, b: Amount): Amount => (a > b ? a - b : b - a),
    add = (v: Amount | undefined): void => void (v !== undefined && out.add(text(v)));
  const far = (at: Amount, from: Amount): void =>
    void (from > ZERO && away.push(((at > from ? at - from : from - at) * 100n * ONE) / from));
  for (const w of h.wants) {
    if (w.is === 'ask') continue;
    // "Once it breaks 51,000 go long with a 2 % stop": in the line the stop is a price.
    const prices = [...w.line.matchAll(/(?:stop|target|to|at|exactly) (\d+(?:\.\d+)?)(?![\d.]*%)/g)].map((m) => parse(m[1]!));
    for (const a of prices) for (const b of prices) if (a !== b) far(a, b);
    if (w.is !== 'order') continue;
    const d = w.said.draft;
    if (!d || !('market' in d) || !d.market) {
      if (d?.do === 'cancel' || d?.do === 'change order') for (const o of s.orders) if (o.price) add(parse(o.price));
      if (d?.do === 'close all' || d?.do === 'protect all') {
        const n = d.do === 'close all' ? (d.only?.length ?? s.pos.length - (d.except?.length ?? 0)) : d.stops.length;
        add(BigInt(n) * ONE);
        add(BigInt(s.pos.length) * ONE);
      }
      continue;
    }
    const { market } = d,
      p = posOf(s, market),
      size = p?.size ?? s.coins.find((c) => c.market === market)?.amount,
      mark = look.mark(market);
    if (d.do === 'cancel') for (const o of s.orders) if (o.price && o.market === market) add(parse(o.price));
    if (size !== undefined) {
      add(size);
      if (d.do === 'close') {
        about.push(mul(size, parse(d.share)));
        add(mul(size, parse(d.share)));
        add(size - mul(size, parse(d.share)));
      }
      if (d.do === 'open' && d.size.in === 'base') add(size + parse(d.size.amount));
    }
    if (d.do === 'open') {
      if (mark !== null) for (const a of prices) far(a, mark);
      const from = d.price ? parse(d.price) : mark;
      if (from && from > ZERO && d.stop && /^\d/.test(d.stop) && (d.size.in === 'base' || d.size.in === 'quote'))
        lost.push(mul(d.size.in === 'base' ? parse(d.size.amount) : div(parse(d.size.amount), from), apart(from, parse(d.stop))));
      continue;
    }
    add(p?.stop?.price);
    add(p?.target?.price);
    if (d.do !== 'protect' || mark === null) continue;
    if (p && p.size > ZERO && /^\d/.test(d.stop)) lost.push(mul(p.size, apart(div(p.cost, p.size), parse(d.stop))));
    // "A stop 5 % away" stands in the line as its price.
    for (const at of [d.stop, d.target]) {
      if (!/^\d/.test(at)) continue;
      for (const from of [mark, p && p.size > ZERO ? div(p.cost, p.size) : mark]) {
        away.push(((parse(at) > from ? parse(at) - from : from - parse(at)) * 100n * ONE) / from);
      }
    }
  }
  return { said: out, away, about, lost };
}
/** More than a name stands in it. */
const alive = (c: Frame): boolean =>
  c.act !== null ||
  c.bare.length > 0 ||
  !!c.size ||
  !!c.stop ||
  !!c.target ||
  !!c.when ||
  !!c.limit ||
  c.lev !== null ||
  c.risk !== null ||
  c.part !== null;
/** The figures of the sentence that no line has in it: "of the six hype close two" may never become all of them. */
function unsaidIn(s: Mine, look: Look, given: number, h: Heard, board: ReturnType<typeof read>, clauses: readonly Clause[]): string[] {
  const { figures } = board.taken,
    known = figuresOf(s, look, h),
    marks = board.marks,
    lines = h.wants
      .map((w) =>
        w.is === 'ask'
          ? ''
          : w.is === 'order' && w.open
            ? `${w.line} ${Object.values(w.open)
                .map((x) => (typeof x === 'object' ? Object.values(x).join(' ') : x))
                .join(' ')}`
            : w.line,
      )
      .join(' '),
    has = new Set([...lines.matchAll(/\d+(?:\.\d+)?/g)].map((m) => text(parse(m[0])))),
    /** Said, and then put right or set aside by the words themselves. */
    over = marks.some(
      (m) =>
        m.k === 'fix' ||
        m.k === 'reset' ||
        m.k === 'have' ||
        m.k === 'left' ||
        m.k === 'less' ||
        m.k === 'again' ||
        m.k === 'split' ||
        m.k === 'each',
    ),
    asleep = new Set(clauses.flatMap((c) => (c.idle === 'yes' ? c.bare.map((b) => b.i) : []))),
    apart = new Set(
      marks.flatMap((m): number[] =>
        m.k === 'size' && m.own
          ? [m.fig]
          : m.k === 'when' || m.k === 'exit'
            ? [m.when?.by || m.when?.near ? m.when.fig : -1]
            : m.k === 'level' && m.at !== null && typeof m.at === 'object' && (m.at.rel || m.at.off)
              ? [m.at.fig]
              : [],
      ),
    ),
    inText = new Set([...board.text.matchAll(/ [A-Z](\d+)(?= )/g)].filter((m) => !/^ [MZ]/.test(m[0])).map((m) => +m[1]!)),
    inMarks = new Set(
      marks.flatMap((m) => (m.k === 'skip' ? [] : [...JSON.stringify(m).matchAll(/"(?:fig|at|part)":(\d+)/g)].map((x) => +x[1]!))),
    );
  const not = new Set(clauses.flatMap((c) => c.nots.flatMap((n) => board.taken.coins[n]!.ms.map((m) => m.base.toLowerCase()))));
  // "Half my link and all my hype": a market that was named with a wish, and that no line is about.
  const lost = marks.some((m) => m.k === 'fix' || m.k === 'reset')
    ? []
    : clauses.flatMap((c) =>
        c.idle === 'yes' ||
        c.negated ||
        !(alive(c) || c.words.every((w) => QUIET.test(w) || /^(?:both|beide\w*|them|those|list|auch|also|too|noch)$/.test(w)))
          ? []
          : [...c.coins, ...c.held.map((x) => x.coin), c.stop?.coin, c.target?.coin, c.when?.coin].flatMap((n) => {
              if (n === null || n === undefined || c.nots.includes(n) || c.but.includes(n)) return [];
              const names = board.taken.coins[n]!.ms.map((m) => m.base.toLowerCase());
              if (names.every((b) => not.has(b))) return [];
              return names.some((b) => patterned(`(?:^|[ :])${b.replace(/[^a-z0-9]/g, '.')}(?=[ -]|$)`).test(lines.toLowerCase())) ||
                /(?:close (?:\S+ of )?(?:everything|all)|cancel all|stop on everything)/.test(lines)
                ? []
                : [`@${names[0]!}`];
            }),
      );
  if (lost.length) return lost;
  // "Once it's up 40, sell": no line may do that at once.
  if (
    clauses.some((c) => c.idle !== 'yes' && !c.negated && (c.when !== null || c.exits.some((e) => e.when))) &&
    !/(?:^| )(?:stop|target|at|if|when|entry)(?= )/.test(` ${lines} `) &&
    !h.wants.some((w) => w.is !== 'order')
  )
    return ['#when'];
  // "Said to be what it costs today", and it doesn't cost that.
  for (const m of marks)
    if (m.k === 'skip' && m.now !== undefined) {
      const f = figures[m.now]!;
      if (
        !has.has(text(f.v)) &&
        !board.taken.coins.some((c) =>
          c.ms.some((x) => {
            const p = look.mark(x.id);
            return p !== null && [f.v, f.v * 1000n, ...f.or].some((v) => (p > v ? p - v : v - p) * 16n <= p);
          }),
        )
      )
        return [`#${text(f.v)}`];
    }
  // What they put right last has to stand there, whatever they said before it.
  const items = board.text.trim().split(/\s+/),
    fixAt = items.findLastIndex((w) => /^Z\d+$/.test(w) && /^(?:fix|reset)$/.test(marks[Number(w.slice(1))]!.k)),
    late = new Set(
      fixAt < 0
        ? []
        : items.slice(fixAt + 1).flatMap((w) => {
            const n = Number(w.slice(1));
            return /^[NDCXSR]\d+$/.test(w)
              ? [n]
              : /^Z\d+$/.test(w) && marks[n]!.k !== 'skip'
                ? [...JSON.stringify(marks[n]).matchAll(/"(?:fig|at|part)":(\d+)/g)].map((x) => +x[1]!)
                : [];
          }),
    ),
    first0 = items.findIndex((w) => /^Z\d+$/.test(w) && marks[Number(w.slice(1))]!.k === 'fix'),
    /** What was said before the thought they put right: "when nvidia clears 145 get me in for a grand, and then half a litecoin, sorry, half an ether". */
    before0 = marks.some((m) => m.k === 'reset')
      ? -1
      : items.slice(0, Math.max(0, first0)).findLastIndex((w) => /^(?:and|und|then|dann|\.)$/.test(w)),
    loose = marks.some((m) => /^(?:have|left|less|again|split|each)$/.test(m.k));
  for (const w of items.slice(0, Math.max(0, before0))) {
    const n = Number(w.slice(1));
    if (/^[NDCXSR]\d+$/.test(w)) late.add(n);
    else if (/^Z\d+$/.test(w) && marks[n]!.k !== 'skip')
      for (const x of JSON.stringify(marks[n]).matchAll(/"(?:fig|at|part)":(\d+)/g)) late.add(+x[1]!);
  }
  if (over && (loose || !late.size)) return [];
  return figures.flatMap((f, i) => {
    if (
      (over && !late.has(i)) ||
      (!inText.has(i) && !inMarks.has(i) && !board.eaten.has(i)) ||
      asleep.has(i) ||
      apart.has(i) ||
      i >= given ||
      f.is === 'T' ||
      f.is === 'F'
    )
      return [];
    const all = [f.v, f.v * 1000n, f.v * 100n, f.v / 1000n, ...f.or];
    return all.some((v) => has.has(text(v)) || known.said.has(text(v))) ||
      ((f.is === 'C' || (f.is === 'N' && f.v <= 50n * ONE && figures.some((x) => x.is === 'C'))) &&
        known.away.some((a) => (a > f.v ? a - f.v : f.v - a) * 12n <= ONE)) ||
      known.about.some((a) => (a > f.v ? a - f.v : f.v - a) * 200n <= a) ||
      (f.is !== 'C' && known.lost.some((a) => (a > f.v ? a - f.v : f.v - a) * 30n <= a)) ||
      (f.is === 'S' && f.v === ONE)
      ? []
      : [`#${text(f.v)}`];
  });
}
const harmless = (w: string): boolean => (CHATTER.has(w) && !TURNS.test(w) && !HEAVY.has(w)) || w === UNLISTED;
/** Words that could still be about the order in a thought that names none of it: "but not yet", "aber nicht alles". */
const STAKES =
  /^(?:do|doing|did|make|mach\w*|tu|tue|tun|yet|now|jetzt|today|heute|tonight|order|orders|trade|trades|position|alles|all|everything|whole|entire|ganz\w*|half|halb\w*|rest|other|others|andere\w*|one|ones|that|this|want|will|willst|wollen|would|moecht\w*|soll\w*|should|must|muss|so|such|viel|much|many|big|gross\w*|large|more|mehr|less|weniger|really|wirklich|sure|sicher|kidding|joking|joke|spass|witz|scherz|psych|coins?|money|geld|do|go|start|again|both|beide\w*|either|these|those|diese\w*|anfassen|touch|only|nur|unless|except|ausser|instead|statt|anstatt|without|ohne)$/;
/** A part of a word that has to do with trading, inside one nobody read: "Zehnerhebel", "Teilverkauf". */
const TRADES =
  /hebel|stop|short|long|kauf|sell|buy|clos|schliess|limit|target|ziel|margin|marge|order|lever|prozent|percent|dollar|euro|gewinn|verlust|profit|loss|risk|risik|posit|trad|coin|aktie|hedg|cancel|storn|loesch|dreh|flip|trail|sicher/;
/** Words that make something else of a sentence, wherever they stand: a thing told or only thought of, a time, a way of trading that isn't here. */
const WEIGHTY =
  /^(?:said|says|saying|told|tells|telling|sagt\w*|meint\w*|erzaehl\w*|reckoned|advis\w*|suggest\w*|recommend\w*|empf\w*|raet|riet|geraten|dreamt?|traeum\w*|imagin\w*|suppos\w*|pretend\w*|hypoth\w*|theoret\w*|paper|demo|simul\w*|practi[cs]\w*|ueb\w*|test\w*|angenommen|wonder\w*|question\w*|frag\w*|ask\w*|tempt\w*|consider\w*|ueberleg\w*|debat\w*|avoid\w*|refus\w*|resist\w*|ignor\w*|skip\w*|hedg\w*|ladder\w*|scal(?:e|ing)|averag\w*|dca|twap|iceberg|oco|roll\w*|bridg\w*|grid|bots?|copy\w*|mirror\w*|options?|calls?|puts?|strike|expir\w*|next|naechst\w*|week\w*|woch\w*|month\w*|monat\w*|hour\w*|stund\w*|minut\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:mon|diens|donners|frei|sonn)tag\w*|mittwoch\w*|samstag\w*|sonnabend\w*|uhr|noon|midnight|mitternacht|hidden|post|reduce|only|nur|blo(?:ss|s)|nix|net|ned|nich|nicht\w*|never|nie\w*|nowt|neither|hardly|kaum|barely|scarcely|fail\w*|scheiter\w*|refund|rueckgaeng\w*|undo|revert|oppos\w*|gegen\w*|against|contrary|invers\w*|umgekehrt|andersrum|different|ander\w*|another|wrong|falsch\w*|mistake|versehen\w*|oops|hoppla|ups|typo|vertipp\w*|versproch\w*|meint\w*|oder|or|either|entweder|maybe|vielleicht|perhaps|possibly|eventuell|evtl)$/;
/** Behind one of these stands what a thing is or is called, and no deed: "for my retirement", "zur Sicherheit", "mir ist mulmig". */
const NAMES_A_THING =
  /^(?:for|fuer|zur|zum|zu|im|am|beim|vor|nach|before|after|with|without|mit|ohne|my|mein\w*|our|unser\w*|his|her|their|sein\w*|ihr\w*|the|der|die|das|des|dem|den|a|an|ne|nen|nem|ner|n|ein\w*|as|als|wegen|because|of|this|dies\w*|so|really|very|too|sehr|ganz|voll|echt|total|bit|bissl|bissle|bisschen|little|is|are|was|ist|war|waer\w*|bin|am|im|feel\w*|fuehl\w*|getting|gets|got|wird|werd\w*|seems?|looks?|being|bit|mir|me|own|eigen\w*|new|neu\w*|old|alt\w*|good|gut\w*|bad|schlecht\w*|whole|every|jed\w*|no|kein\w*|some|etwas|via|per|like|wie|during|waehrend|until|bis|from|von|vom|in|on|auf|at|bei|and|und)$/;
/** Somebody, and what they are up to. */
const UP_TO =
  /^(?:i|im|ive|ill|we|were|weve|got|gotta|my|our|the|theres|its|hes|shes|he|she|they|theyre|ich|hab|habe|bin|muss|sitz\w*|steh\w*|lieg\w*|wir|haben|sind|muessen|mein\w*|unser\w*|der|die|das|er|sie|es|noch|vor|before|after|nach|at|in|on|bei|beim|im|am|just|grad|gerade|gleich)$/;
/**
 * A word nobody here knows, where it can't change the order: in a thought of its own that names nothing of one, or as the name of a thing beside it. A verb that asks
 * for something, or a word that might be the market, is never let through.
 */
function light(word: string, text: string): boolean {
  if (
    !/^[a-z]{3,}$/.test(word) ||
    [TURNS, STAKES, NUMBERLIKE, CONDITION, WEIGHTY].some((re) => re.test(word)) ||
    HEAVY.has(word) ||
    (TRADES.test(word) && !word.endsWith('sicherheit'))
  )
    return false;
  const pieces = text
    .split(/ (?:[,.!?;]|and|und|then|dann|but|aber|because|weil|denn|cause|cuz|while|before|bevor|after|nachdem|damit|so)(?= )/)
    .map((x) => x.trim().split(' ').filter(Boolean));
  return pieces.every((p) => {
    const at = p.indexOf(word);
    if (at < 0) return true;
    const marked = p.some((w) => /^[ZMNDSCXRFT]\d/.test(w));
    if (!marked) return !p.some((w) => TURNS.test(w) || WEIGHTY.test(w) || CONDITION.test(w));
    if (GONE.test(word)) return false;
    // "Hab gleich Kundschaft, mach …": what they are up to, before or behind the wish itself.
    const first = p.findIndex((w) => /^[ZMNDSCXRFT]\d/.test(w)),
      last = p.findLastIndex((w) => /^[ZMNDSCXRFT]\d/.test(w)),
      own = at < first ? p.slice(0, first) : at > last ? p.slice(last + 1) : [];
    if (own.length > 2 && UP_TO.test(own[0]!) && !own.some((w) => TURNS.test(w) || WEIGHTY.test(w) || CONDITION.test(w))) return true;
    const before = p[at - 1] ?? '',
      after = p[at + 1] ?? '';
    // "Sobald die 400 geknackt sind", "once it slips under 95": what the price does there.
    if (at > 0 && CONDITION.test(p[0]!) && (at === p.length - 1 || /^(?:sind|ist|hat|haben|wird|werden|ist|is|are|has|have)$/.test(after)))
      return true;
    // "200 on foobar": the thing they mean, and nobody knows it.
    const places = /^(?:in|on|auf|of|von|vom|into|long|short)$/.test(before) && !p.some((w) => /^[MZ]\d/.test(w) && w !== before);
    return at > 0 && !places && NAMES_A_THING.test(before) && !/^(?:M\d|N\d|D\d)/.test(after);
  });
}
/** "He's teething", "my shift starts": who it is about. */
const SOMEBODY = /^(?:hes|shes|he|she|er|sie|they|theyre|my|mein\w*|our|unser\w*|kid|kids|baby|mum|mom|dad|mama|papa|i|ich|ive|im|we|wir)$/;
const EN_WORDS = / (?:the|and|my|is|it|to|of|on|at|for|with|so|just|you|i|im|me|if|that|get|out|close|buy|sell|put)(?= )/g,
  DE_WORDS =
    / (?:der|die|das|den|dem|und|ich|mir|mich|ist|auf|fuer|mit|bitte|mal|bei|wenn|von|zu|kauf|raus|mein|meine|meinen|ein|eine|einen|nicht)(?= )/g;
const count = (re: RegExp, text: string): number => (text.match(re) ?? []).length;
/** A thought that names nothing of an order: "he's teething again", "ich steh am Gerüst und kann nicht schauen". */
function tale(c: Clause, english: boolean): boolean {
  if (
    c.act !== null ||
    c.coins.length ||
    c.held.length ||
    c.bare.length ||
    c.size ||
    c.stop ||
    c.target ||
    c.when ||
    c.exits.length ||
    c.limit ||
    c.which !== null ||
    c.part !== null ||
    c.lev !== null ||
    c.risk !== null ||
    c.orders ||
    c.tell ||
    c.left !== null ||
    c.odd ||
    (c.cant !== null && !(c.cant === 'later' && SOMEBODY.test(c.words[0] ?? ''))) ||
    c.to !== null ||
    c.strange ||
    c.own ||
    c.each ||
    c.split ||
    c.again ||
    c.but.length ||
    c.butOf.length ||
    c.spares ||
    c.fix ||
    c.or ||
    c.nots.length
  )
    return false;
  if (
    c.words.some(
      (w) => (HEAVY.has(w) && !(english && w === 'was')) || NUMBERLIKE.test(w) || CONDITION.test(w) || (TRADES.test(w) && !CHATTER.has(w)),
    )
  )
    return false;
  // "… and the sole one too": one more of something.
  if (
    /(?:and|und|&|also|plus|,)$/.test(c.lead) &&
    c.words.some((w) => /^(?:one|ones|too|auch|also)$/.test(w)) &&
    c.words.length < 6 &&
    !c.words.some((w) => SOMEBODY.test(w))
  )
    return false;
  if (/(?:because|weil|cause|cuz|denn)$/.test(c.lead)) return true;
  return (
    (c.words.length > 2 || (c.words.length === 2 && SOMEBODY.test(c.words[0]!))) &&
    !(
      c.words.some((w) => TURNS.test(w) || /^(?:nicht|nie|niemals|nix|nichts|nothing|havent|hasnt|cant|wont|isnt|didnt|doesnt)$/.test(w)) &&
      c.words.some((w) => STAKES.test(w))
    )
  );
}
interface Clause extends Frame {
  /** The separators before it. */
  readonly lead: string;
  idle: 'soft' | 'yes' | null;
  /** The question or the story began in this very clause, and not in one before it. */
  dozed: boolean;
  /** "Kauf btc nicht." */
  negated: boolean;
  /** "Don't buy btc". */
  no: boolean;
  /** An order stands before the story in it: "close the btc I bought yesterday". */
  acted: boolean;
}

/** The sentence, cut where one thought ends and the next begins. */
function clausesOf(taken: ReturnType<typeof read>): { clauses: Clause[]; gone: boolean; mentions: number[] } {
  const items = taken.text.trim().split(/\s+/).filter(Boolean),
    out: Clause[] = [],
    mentions: number[] = [];
  /** How many words stood before the group was named. */
  let whichAt = 0;
  let c: Clause = { ...empty(), lead: '', idle: null, acted: false, negated: false, no: false, dozed: false },
    lead = '',
    gone = false,
    /** Where it starts again: "scratch that, …". */
    again = 0,
    /** The market of what was taken back: "scratch that, short it". */
    dropped: number | null = null,
    /** A question or a daydream goes on until the sentence ends. */
    asleep: 'soft' | 'yes' | null = null;
  const filled = (x: Clause): boolean =>
    x.act !== null ||
    x.coins.length > 0 ||
    x.held.length > 0 ||
    x.bare.length > 0 ||
    x.size !== null ||
    x.stop !== null ||
    x.target !== null ||
    x.when !== null ||
    x.exits.length > 0 ||
    x.limit !== null ||
    x.which !== null ||
    x.part !== null ||
    x.lev !== null ||
    x.risk !== null ||
    x.orders !== null ||
    x.tell ||
    x.idle !== null ||
    x.words.length > 0 ||
    x.left !== null ||
    x.odd ||
    x.butOf.length > 0 ||
    x.spares ||
    x.own ||
    x.each ||
    x.more ||
    x.cant !== null ||
    x.but.length > 0 ||
    x.nots.length > 0 ||
    x.to !== null ||
    x.again ||
    x.split;
  const push = (by: string): void => {
    const small = LEAVING.has(c.act ?? 'buy')
      ? /^(?:runter|ab|raus|weg|off|out|down|zu|auf|hoch|short|long)$/
      : /^(?:rein|in|hoch|auf|rauf|margin|marge|collateral)$/;
    if (
      c.words.some((w) => TURNS.test(w) || ((HEAVY.has(w) || NUMBERLIKE.test(w)) && !small.test(w))) &&
      (c.act !== null ||
        c.bare.length > 0 ||
        c.when !== null ||
        c.stop !== null ||
        c.target !== null ||
        c.exits.length > 0 ||
        c.tell ||
        c.orders !== null ||
        c.which !== null ||
        c.to !== null)
    )
      c.odd = true;
    // Of several trades: a word nobody read says which ones, and "opened today" would be lost.
    if (c.which !== null && c.words.slice(whichAt).some((w) => !QUIET.test(w) && !IDLE.test(w) && kindOf(w) === null)) c.vague = true;
    // "Everything in stocks", "all longs that are stocks".
    if (c.which !== null) c.also.push(...c.words.slice(whichAt).flatMap((w) => kindOf(w) ?? []));
    if (c.words.includes(UNLISTED)) c.strange = true;
    if (c.when !== null && c.act === null && c.words.some((w) => !QUIET.test(w)) && !c.coins.length && !c.bare.length) c.odd = true;
    if (filled(c) || c.fix) {
      out.push(c);
      lead = by;
    } else lead += ` ${by}`;
    c = { ...empty(), lead, idle: asleep, acted: false, negated: false, no: false, dozed: false, fix: false };
  };
  const word = (k: number): string => {
    const w = items[k] ?? '';
    return /^[A-Z]\d+$/.test(w) ? w[0]! : w;
  };
  /** Does a market come next, before the clause ends or another verb stands there? */
  const coinAhead = (k: number): boolean => {
    for (let j = k + 1; j < items.length; j++) {
      if (SPLITS.test(items[j]!)) return false;
      if (/^M\d/.test(items[j]!)) return true;
      const z = /^Z(\d+)/.exec(items[j]!);
      const m = z && taken.marks[Number(z[1])];
      if (m && m.k === 'held') return true;
      if (m && m.k === 'act' && !m.weak) return false;
    }
    return false;
  };
  const sized = (): boolean => c.size !== null || c.bare.length > 0 || c.part !== null;
  let actAt = -1,
    coinAt = -1;
  const cut = (by: string): void => {
    push(by);
    actAt = -1;
    coinAt = -1;
    whichAt = 0;
  };
  const coin = (n: number, k: number): void => {
    // "Tesla 200 nvidia 200", "200 tesla 200 nvidia", said without a pause.
    const same0 = [...c.coins, ...c.held.flatMap((h) => (h.coin === null ? [] : [h.coin]))].some((y) =>
      taken.taken.coins[y]!.ms.some((a) => taken.taken.coins[n]!.ms.some((b) => a.base === b.base)),
    );
    if (!same0 && c.coins.length + c.held.length > 0 && sized() && coinAt >= 0 && c.when === null) {
      const last = c.bare.at(-1),
        behind =
          /^[NDCS]\d/.test(items[k - 1] ?? '') ||
          (/^(?:of|in|on|auf|into|worth|von)$/.test(items[k - 1] ?? '') && /^[NDCS]\d/.test(items[k - 2] ?? ''));
      if (behind && last && c.bare.length > 1) {
        c.bare.pop();
        cut('');
        c.bare.push(last);
      } else if (!/^(?:to|into|in|zu|not|for|fuer|gegen|against)$/.test(items[k - 1] ?? '')) cut('');
    }
    c.coins.push(n);
    coinAt = k;
  };
  for (let k = 0; k < items.length; k++) {
    const it = items[k]!;
    if (SPLITS.test(it)) {
      if (/^[.!?]$/.test(it)) {
        if (it === '?') {
          c.question = true;
          for (let j = out.length - 1; j >= 0 && !/[.!?]/.test(out[j + 1]?.lead ?? ''); j--) out[j]!.question = true;
        }
        asleep = null;
      }
      if (/^(?:or|oder)$/.test(it) && filled(c)) {
        cut(it);
        c.or = true;
        continue;
      }
      cut(it);
      continue;
    }
    const z = /^([A-Z])(\d+)$/.exec(it);
    if (!z) {
      if (
        /^(?:nicht|nie|niemals|nix)$/.test(it) &&
        c.act !== null &&
        (/^[A-Z]\d+$/.test(items[k - 1] ?? '') || !items[k + 1] || SPLITS.test(items[k + 1]!)) &&
        !/^(?:mehr|ganz|so|zu|dass)$/.test(items[k + 1] ?? '')
      )
        c.negated = true;
      c.words.push(it);
      continue;
    }
    const n = Number(z[2]);
    if (z[1] === 'M') {
      coin(n, k);
      continue;
    }
    if (z[1] === 'S') {
      if (typeof c.part === 'number') c.twice = true;
      c.part = n;
      c.last = 'size';
      continue;
    }
    if (z[1] !== 'Z') {
      // "Close the btc I bought yesterday at 48,000 for my mum": a number of the story.
      if (c.acted) continue;
      // "Ten more link."
      const next = /^Z(\d+)$/.exec(items[k + 1] ?? ''),
        more = !!next && taken.marks[Number(next[1])]!.k === 'more' && /^M\d/.test(items[k + 2] ?? '');
      c.bare.push({ i: n, is: z[1] as Figure['is'], before: word(k - 1), after: more ? 'M' : word(k + 1) });
      c.last = 'size';
      continue;
    }
    const m = taken.marks[n]!;
    switch (m.k) {
      case 'skip':
        break;
      case 'fix':
        if (
          filled(c) &&
          out.length > 0 &&
          !c.act &&
          (!items[k + 1] || SPLITS.test(items[k + 1]!) || (c.coins.length > 0 && !c.bare.length && !coinAhead(k)))
        ) {
          // "Apple, äh, Google mein ich": it is behind what it corrects.
          c.fix = true;
          break;
        }
        cut('fix');
        c.fix = true;
        break;
      case 'reset':
        cut('fix');
        dropped = out.flatMap((x) => [...x.coins, ...x.held.flatMap((h) => (h.coin === null ? [] : [h.coin]))]).at(-1) ?? null;
        c.fix = true;
        again = out.length;
        asleep = null;
        c.idle = null;
        break;
      case 'gone':
        gone = true;
        out.length = 0;
        c = { ...empty(), lead: '', idle: null, acted: false, negated: false, no: false, dozed: false };
        break;
      case 'idle':
        if (
          c.idle === null &&
          ((c.act !== null &&
            !c.weak &&
            (c.coins.length > 0 ||
              c.held.length > 0 ||
              c.which !== null ||
              c.part !== null ||
              c.bare.length > 0 ||
              c.size !== null ||
              c.orders !== null)) ||
            c.stop?.at === 'none' ||
            c.target?.at === 'none')
        ) {
          // "Close the btc I bought yesterday": the wish stands before the story. "All those I opened yesterday" are not all.
          if (c.which !== null) c.vague = true;
          c.acted = true;
          break;
        }
        c.dozed = true;
        if (m.no) c.no = true;
        c.idle = m.soft ? (c.idle ?? 'soft') : 'yes';
        c.soft = !!m.soft;
        if (m.over === 'sentence') asleep = c.idle;
        break;
      case 'act': {
        const strong = !m.weak;
        if (c.acted) break;
        if (
          c.idle === null &&
          c.act !== null &&
          !c.weak &&
          strong &&
          !meet(c.act, m.act) &&
          (sized() || c.coins.length + c.held.length > 0 || c.which !== null)
        ) {
          // "Btc zumachen eth kaufen" and "close sol buy eth": two wishes without a pause between them.
          if (actAt > coinAt && coinAt >= 0 && c.bare.length > 0 && !coinAhead(k)) {
            const [last] = [c.bare.pop()!];
            cut('');
            c.bare.push(last);
          } else cut('');
        } else if (c.act !== null && !c.weak && strong && c.act === m.act && sized() && c.coins.length + c.held.length > 0 && coinAhead(k))
          cut('');
        if (c.act === null && (m.act === 'cancel' || m.act === 'flip') && [c.stop, c.target].some((l) => l !== null && l.at !== null))
          cut('');
        if (c.act === null || (c.weak && strong) || (strong && meet(c.act, m.act) && RANK[m.act] > RANK[c.act])) {
          c.act = m.act;
          c.weak = !!m.weak;
        }
        if (strong && (m.act === 'long' || m.act === 'short')) c.side = m.act;
        if (m.way) c.way = m.way;
        if (m.gone) c.gone = true;
        actAt = k;
        break;
      }
      case 'level': {
        const v: Level = { at: m.at, coin: m.coin, all: !!m.all, trail: !!m.trail, take: !!m.take };
        // "Half of sol back, the stop of btc to 48,000", said without a pause.
        if (
          m.coin !== null &&
          m.at !== null &&
          c.act !== null &&
          !c.weak &&
          [...c.coins, ...c.held.flatMap((h) => (h.coin === null ? [] : [h.coin]))].some(
            (y) => !taken.taken.coins[y]!.ms.some((a) => taken.taken.coins[m.coin!]!.ms.some((b) => a.base === b.base)),
          )
        )
          cut('');
        if (c[m.what] && c[m.what]!.at !== null) {
          if (c[m.what]!.coin !== m.coin && m.coin !== null) cut('');
          else if (!c.fix && m.at !== null) c.twice = true;
        }
        c[m.what] = v.at === null && c[m.what] ? c[m.what] : v;
        c.last = m.what;
        break;
      }
      case 'when':
        if (c.when) c.twice = true;
        c.when = m.when;
        c.last = 'when';
        break;
      case 'exit':
        c.exits.push({ ...(m.when ? { when: m.when } : {}), ...(m.at === undefined ? {} : { at: m.at }) });
        c.last = 'exit';
        break;
      case 'moveto':
        c.to = m.fig;
        break;
      case 'again':
        c.again = true;
        break;
      case 'split':
        c.split = true;
        break;
      case 'size':
        if (c.size) c.twice = true;
        c.size = { fig: m.fig, free: !!m.free, own: !!m.own };
        c.last = 'size';
        break;
      case 'risk':
        if (c.risk !== null && c.risk !== m.fig && !c.fix) c.twice = true;
        c.risk = m.fig;
        c.last = 'risk';
        break;
      case 'lev':
        c.lev = m.fig;
        c.last = 'lev';
        break;
      case 'part':
        c.part = c.part !== null && typeof c.part === 'number' && typeof m.fig !== 'number' ? c.part : m.fig;
        break;
      case 'less':
        c.less = true;
        break;
      case 'limit':
        if (c.acted) break;
        if (m.um && c.limit && !c.limit.um) {
          c.bare.push({ i: m.fig, is: 'D', before: '', after: '' });
          break;
        }
        if (c.limit?.um && !m.um) c.bare.push({ i: c.limit.fig, is: 'D', before: '', after: '' });
        c.limit = { fig: m.fig, edge: !!m.edge, money: !!m.money, um: !!m.um };
        c.last = 'limit';
        break;
      case 'which':
        // "My winners and my shorts" are two groups, "all my green ones" is one.
        if (c.which && c.which !== 'all' && m.which !== 'all' && m.which !== c.which) c.odd = true;
        if (c.which === null) whichAt = c.words.length;
        c.which = c.which && c.which !== 'all' ? c.which : m.which;
        if (m.also) c.also.push(...m.also);
        if (m.others) c.others = true;
        if (m.one) c.one = true;
        break;
      case 'not':
        c.nots.push(m.coin);
        break;
      case 'but':
        c.but.push(...m.coins);
        if (m.of) c.butOf.push(m.of);
        if (m.rest) c.spares = true;
        break;
      case 'left':
        if (c.left !== null) c.twice = true;
        c.left = m.fig;
        break;
      case 'odd':
        c.odd = true;
        break;
      case 'held':
        if (m.coin !== null) {
          coin(m.coin, k);
          c.coins.pop();
        }
        c.held.push({ side: m.side, coin: m.coin, sure: !!m.sure });
        break;
      case 'side':
        c.side = m.side;
        break;
      case 'talk':
        if (m.coin !== null) mentions.push(m.coin);
        break;
      case 'safe':
        c.safe = true;
        break;
      case 'have':
        c.words.push('have');
        break;
      case 'own':
        c.own = true;
        break;
      case 'more':
        c.more = true;
        break;
      case 'each':
        c.each = true;
        break;
      case 'market':
      case 'total':
        break;
      case 'said':
        // "Buy tesla, says my brother."
        for (let j = out.length - 1; j >= 0; j--) {
          out[j]!.idle = 'yes';
          out[j]!.dozed = true;
          if (/[.!?]/.test(out[j]!.lead)) break;
        }
        c.idle = 'yes';
        c.dozed = true;
        break;
      case 'orders':
        // "Stop auf 48,000 die Order raus": two wishes.
        if (c.act === null && [c.stop, c.target].some((l) => l !== null && l.at !== null)) cut('');
        c.orders = m;
        break;
      case 'tell':
        c.tell = true;
        break;
      case 'cant':
        c.cant = m.what;
        break;
    }
  }
  push('');
  // "Forget it, I'm out."
  if (
    again > 0 &&
    out.slice(again).length > 0 &&
    out.slice(again).every((x) => x.act === null || x.gone) &&
    out.slice(again).some((x) => x.gone) &&
    !out.slice(again).some((x) => x.which !== null || x.coins.length + x.held.length > 0)
  ) {
    gone = true;
    out.length = 0;
  }
  // "Scratch that, buy eth" says it all anew. "Buy sol, scratch that, near" only corrects it.
  if (again > 0 && out.slice(again).some((x) => x.act !== null && (!x.weak || x.coins.length + x.held.length > 0))) {
    out.splice(0, again);
    // "Make it a long on the nasdaq, actually scratch that, short it."
    if (dropped !== null && out.every((x) => x.coins.length + x.held.length === 0 && x.which === null))
      out.find((x) => x.act !== null && x.words.some((w) => /^(?:it|that|this|ihn|es|den|das|die)$/.test(w)))?.coins.push(dropped);
    if (out[0]) out[0].fix = false;
  }
  return { clauses: out, gone, mentions };
}
/** Of two words for the same wish the one that says more: "buy a long", "sell short". */
const RANK: Readonly<Record<Act, number>> = {
  buy: 1,
  sell: 2,
  close: 3,
  add: 3,
  double: 5,
  long: 2,
  short: 2,
  flip: 6,
  cancel: 6,
  leverage: 4,
  margin: 6,
  change: 6,
  protect: 1,
};
function meet(a: Act, b: Act): boolean {
  if (a === b) return true;
  const both = (x: Act, y: Act): boolean => (a === x && b === y) || (a === y && b === x);
  return (
    both('buy', 'long') ||
    both('buy', 'add') ||
    both('long', 'add') ||
    both('short', 'add') ||
    both('sell', 'close') ||
    a === 'flip' ||
    b === 'flip' ||
    a === 'double' ||
    b === 'double' ||
    a === 'margin'
  );
}

const some = <T>(x: T | null | undefined): x is T => x !== null && x !== undefined;

/** Only a name so far. */
const nothing = (f: Frame): boolean =>
  !f.size &&
  !f.bare.length &&
  f.part === null &&
  f.left === null &&
  !f.stop &&
  !f.target &&
  !f.when &&
  !f.exits.length &&
  !f.limit &&
  f.lev === null &&
  f.risk === null &&
  f.which === null &&
  f.orders === null &&
  !f.tell;
/** Puts what a clause says into the order it belongs to, where nothing was said about that yet. */
function merge(f: Frame, c: Frame, equal: (a: number, b: number) => boolean): void {
  if (c.act !== null && (f.act === null || (f.weak && !c.weak) || (!c.weak && meet(f.act, c.act) && RANK[c.act] > RANK[f.act]))) {
    f.act = c.act;
    f.weak = c.weak;
  }
  if (c.side) f.side = c.side;
  if (c.way) f.way = c.way;
  if (c.gone) f.gone = true;
  if (!f.coins.length && !f.held.some((h) => h.coin !== null)) f.coins.push(...c.coins);
  f.held.push(...c.held);
  if (c.size) {
    if (f.size && !equal(f.size.fig, c.size.fig)) f.twice = true;
    f.size = c.size;
  }
  f.bare.push(...c.bare);
  if (c.part !== null) {
    // "All of my hype, well, half is enough": the one that says how much.
    if (typeof f.part === 'number' && typeof c.part === 'number') f.twice = true;
    if (f.part === null || typeof c.part === 'number') f.part = c.part;
  }
  if (c.less) f.less = true;
  if (f.risk !== null && c.risk !== null && !equal(f.risk, c.risk)) f.twice = true;
  f.risk ??= c.risk;
  f.lev ??= c.lev;
  for (const what of ['stop', 'target'] as const)
    if (c[what]) {
      if (
        f[what] &&
        f[what]!.at !== null &&
        c[what]!.at !== null &&
        !(typeof f[what]!.at === 'object' && typeof c[what]!.at === 'object'
          ? equal((f[what]!.at as { fig: number }).fig, (c[what]!.at as { fig: number }).fig)
          : f[what]!.at === c[what]!.at)
      )
        f.twice = true;
      if (!f[what] || f[what]!.at === null) f[what] = c[what];
    }
  f.when ??= c.when;
  f.exits.push(...c.exits);
  if (c.limit) {
    // "At five dollars, um 200": the second one says how much.
    if (f.limit && c.limit.um && !f.limit.um) f.bare.push({ i: c.limit.fig, is: 'D', before: '', after: '' });
    else if (f.limit?.um && !c.limit.um) {
      f.bare.push({ i: f.limit.fig, is: 'D', before: '', after: '' });
      f.limit = c.limit;
    } else {
      if (f.limit && !equal(f.limit.fig, c.limit.fig)) f.twice = true;
      f.limit ??= c.limit;
    }
  }
  if (f.which !== null && c.which !== null && f.which !== c.which && f.which !== 'all' && c.which !== 'all') f.odd = true;
  f.which = f.which === null || (f.which === 'all' && c.which !== null && !f.others && !c.others) ? (c.which ?? f.which) : f.which;
  f.also.push(...c.also);
  f.but.push(...c.but);
  f.butOf.push(...c.butOf);
  f.spares ||= c.spares;
  if (c.left !== null) {
    if (f.left !== null) f.twice = true;
    f.left = c.left;
  }
  f.strange ||= c.strange;
  f.vague ||= c.vague;
  f.nots.push(...c.nots);
  f.own ||= c.own;
  f.each ||= c.each;
  f.more ||= c.more;
  f.tell ||= c.tell;
  f.orders ??= c.orders;
  if (c.cant !== null && c.words.every((w) => QUIET.test(w))) f.cant ??= c.cant;
  f.or ||= c.or;
  f.odd ||= c.odd;
  f.safe ||= c.safe;
  if (c.to !== null) f.to = c.to;
  f.again ||= c.again;
  f.split ||= c.split;
  f.others ||= c.others;
  f.one ||= c.one;
  f.question ||= c.question;
  f.soft ||= c.soft;
  f.words.push(...c.words);
  f.last = c.last ?? f.last;
}
/** "No, 250": what is said now takes the place of what was said before. */
function correct(f: Frame, c: Frame, figures: readonly Figure[]): void {
  const strong = c.act !== null && !c.weak;
  if (strong && f.act !== null && !meet(f.act, c.act!) && !(OPENING.has(f.act) && OPENING.has(c.act!))) {
    // Another wish altogether. The market stays, and an amount only from one trade to its opposite.
    const keep = { coins: f.coins, held: f.held };
    Object.assign(f, empty(), keep);
    f.held = f.held.map((h) => ({ ...h }));
  }
  if (strong) {
    f.act = c.act;
    f.weak = false;
    f.side = c.side ?? (c.act === 'buy' ? null : f.side);
  }
  const coin = c.coins.length > 0 || c.held.some((h) => h.coin !== null);
  if (coin) {
    f.coins = [];
    f.held = f.held.filter((h) => h.coin === null);
  }
  const near = (a: number | undefined, b: number): boolean => {
    if (a === undefined) return false;
    return [figures[a]!.v, ...figures[a]!.or].some((x) =>
      [figures[b]!.v, ...figures[b]!.or].some((y) => x > 0n && y > 0n && x < y * 2n && y < x * 2n),
    );
  };
  const one = c.bare.length === 1 && !c.size ? c.bare[0]! : null;
  if (one && (one.is === 'N' || one.is === 'D' || one.is === 'C')) {
    // "100 near, no, 200": still so many of them, and no dollars.
    const was0 = f.bare.length === 1 ? f.bare[0]! : null;
    if (was0 && one.is === 'N' && was0.is === 'N' && !c.coins.length) c.bare = [{ ...one, before: was0.before, after: was0.after }];
    // A number alone takes the place of the one said last, where it could be the same thing.
    const at = (l: Level | null): number | undefined => (l && l.at !== null && typeof l.at === 'object' ? l.at.fig : undefined);
    for (const [slot, was] of [
      ['stop', at(f.stop)],
      ['target', at(f.target)],
      ['limit', f.limit?.fig],
    ] as const)
      // "Stop at 14, oh god no, 1540": what stood there was no price at all.
      if (
        f.last === slot &&
        was !== undefined &&
        (near(was, one.i) ||
          (figures[was]!.is !== 'C' && one.is !== 'C' && figures[was]!.v < 100n * ONE && figures[one.i]!.v > figures[was]!.v * 20n) ||
          (one.is === 'C' && figures[was]!.is === 'C'))
      ) {
        if (slot === 'limit') f.limit = { ...f.limit!, fig: one.i };
        else f[slot] = { ...f[slot]!, at: { fig: one.i } };
        c.bare = [];
      }
    if (c.bare.length && f.last === 'when' && f.when && (near(f.when.fig, one.i) || (one.is === 'C' && figures[f.when.fig]!.is === 'C'))) {
      f.when = { ...f.when, fig: one.i };
      c.bare = [];
    }
    if (c.bare.length && f.last === 'exit' && f.exits.length) {
      const e = f.exits.at(-1)!,
        old = e.when ? e.when.fig : e.at!;
      if (near(old, one.i) || (one.is === 'C' && figures[old]!.is === 'C')) {
        f.exits = [...f.exits.slice(0, -1), e.when ? { when: { ...e.when, fig: one.i } } : { at: one.i }];
        c.bare = [];
      }
    }
    if (c.bare.length && f.orders && (f.act === null || f.act === 'change') && one.is !== 'C') {
      // "That order at 45, make it 47."
      f.act = 'change';
      f.weak = false;
      f.limit = { fig: one.i, edge: false, money: false };
      c.bare = [];
    }
    if (c.bare.length && f.last === 'lev' && one.is === 'N' && figures[one.i]!.v <= 200n * ONE) {
      f.lev = one.i;
      c.bare = [];
    }
    if (c.bare.length && f.last === 'risk' && f.risk !== null) {
      f.risk = one.i;
      c.bare = [];
    }
  }
  if (c.limit && f.last === 'stop' && f.stop && !f.limit) {
    f.stop = { ...f.stop, at: { fig: c.limit.fig } };
    c.limit = null;
  }
  if (c.limit && f.last === 'target' && f.target && !f.limit) {
    f.target = { ...f.target, at: { fig: c.limit.fig } };
    c.limit = null;
  }
  if (c.size || c.bare.length || c.part !== null) {
    f.size = null;
    f.bare = [];
    f.part = null;
  }
  if (c.risk !== null) f.risk = null;
  if (c.lev !== null) f.lev = null;
  for (const what of ['stop', 'target'] as const)
    if (c[what]) {
      // "Move the btc stop to 48, no, to entry": of the same market.
      if (c[what]!.coin === null && f[what] && f[what]!.coin !== null) c[what] = { ...c[what]!, coin: f[what]!.coin };
      f[what] = null;
    }
  // "Close half of my eth, no, all of it."
  if (c.which === 'all' && f.which === null && f.act !== null && LEAVING.has(f.act) && !c.coins.length && !c.held.length) {
    c.which = null;
    c.part = 'all';
    f.part = null;
  }
  if (c.limit) f.limit = null;
  if (c.when) f.when = null;
  if (c.which) f.which = null;
  const act = f.act;
  merge(f, c, (a, b) => figures[a]!.v === figures[b]!.v);
  if (strong) f.act = act;
}

/** Money sent to somebody, between one's own places, or turned from one coin into another; and what runs for them. No order for a market, and read elsewhere. */
const MOVES =
  /^(?:(?:please|bitte|can you|could you|kannst du|i want to|i wanna|ich will|ich moechte|lets|go) )*(?:(?:send|pay|transfer|wire|withdraw|deposit|cash out(?! (?:all |half |some |most |everything|alles|a |S\d|C\d|of |my |the |die |den |das |mein\w* |bei |von |on |in |M\d|both|please))|top up|schick|schicke|sende|ueberweise?|zahle?|zahl)\b(?!.* (?:into|in|on|auf|nach) (?:the |my |a |den |die |das )?M\d)(?!.*\b(?:M\d+ (?:long|short|trade|position|margin)|(?:long|short) (?:on |auf |in )?M\d+)\b)|(?:swap|convert|exchange|trade|tausche?|wechs(?:el|le)|umtauschen)\b(?! (?:me |mir |mal |bitte )*[DNF]\d+ (?:in|into|to|for|gegen|zu) (?:the |a )?M\d+$).*\b(?:for|to|into|in|gegen|against|zu|nach)\b)|\b(?:auszahlen|einzahlen|ueberweisen|abheben|umtauschen)\b|^(?:stop|stoppe?|pause|halt|start|beende?)(?: (?:all|the|my|alle|meine|den|die))* (?:agents?|bots?|programs?|robots?|programme?|recording|music|app)\b|\b(?:day|daily|weekly|tages|week) ?limit\b/;
/** One word, or a thing to look for: "close", "add money". */
const LOOKS = /^(?:[^ ]+|add (?:some |more )?(?:money|funds|cash)|(?:my|the|open|show|all|meine) [a-z]+)$/;

const clean = (a: Attempt | null): boolean =>
  !!a && !a.unread.length && a.heard.wants.length > 0 && a.heard.wants.every((w) => w.is !== 'ask');
/** Said in another way it has to say how much, too: "I'm so bullish on zec" asks for nothing. */
const full = (a: Attempt | null): boolean =>
  clean(a) &&
  a!.heard.wants.every(
    (w) =>
      w.is !== 'order' ||
      !!w.said.draft ||
      !w.open ||
      !!(w.open.usd || w.open.coins || w.open.share || w.open.risk || w.open.stop || w.open.target),
  );
// ---- several wishes, each of them whole
/** Where one wish may end and the next begin. */
const JOINTS = / (?:(?:[,.] )?(?:and then|and also|und dann|und auch|und|and|then|dann|also|ausserdem|plus)(?: ,)?|[,.])(?= )/g;
/** "No wait, …": what stands behind it takes the place of what stands before it. */
const RIGHTS =
  / (?:, )?(?:(?:ach|oh|ah|uh|um|aeh|nee|ne|no|nein|halt|stop|wait|warte|actually|sorry|,) )*(?:no wait|wait no|actually no|no actually|scratch that|nee warte|warte nee|ach nein|nein warte|quatsch|no sorry|sorry i mean|sorry ich meine?|nein sorry|no no|hold on|hang on|on second thoughts?|nee sorry|sorry no|sorry nein|vergiss das|forget that|i mean|ich meine?)(?: [,.])?(?= )/g;
const DOES =
  / (?:(?:buy|by|bye|grab|sell|haette|haett|gern|gerne|aping|ape|yolo|riskier\w*|risk|bullish|bearish|wette|bet|close|cover|exit|dump|long|short|shorte|longe|cancel|flip|reverse|tell|ping|alert|notify|remind|kauf\w*|verkauf\w*|schliess\w*|loesch\w*|storn\w*|streich\w*|meld\w*|benachrichtig\w*|bescheid|nachricht|mitteilung|heads up|klingel\w*|buzz|notification|know|wissen|zumachen|dicht|stop|stopp|target|ziel|hebel|leverage|margin|steig\w*|einsteigen|out of|raus aus|get rid|reingehen|done with|weg damit|weg mit|fertig mit|shut|kill|ditch|want out|bin raus)|(?:do|lets)(?=(?: [^ ]+){0,3} [DNX]\d)|(?:can i|could i|let me|ill|may i) (?:have|get)(?=(?: [^ ]+){0,3} [NDSCX]\d)|(?:hau|knall\w*|baller\w*|schmeiss|wirf|schieb|pump|toss|slap|get|pick|put|set|move|raise|lower|take|let|add|stick|chuck|go|bid|cut|trim|hol|nimm|nehm|mach\w*|setz\w*|zieh\w*|leg|pack|stell\w*|dreh\w*|sag|jump|bump|crank|turn|drop|reduce|increase|erhoeh\w*|senk\w*|reduzier\w*|aender\w*|fahr|schraub|steck)(?=(?: [^ ]+){0,4} [NDSCRMX]\d)|(?:zu|raus)(?= (?:[,.]|$))|(?:throw|chuck|want|like|need|will|moechte|geh|gehe)(?=(?: [^ ]+){0,4} [NDSCRMX]\d))(?= )/;
const LOOSELY = / (?:put|get|go|take|stick|chuck|add|pack|leg|mach|hol|nimm|nehm|set|setz)(?= )/;
const CONDITION0 = / (?:if|when|once|soon|whenever|wenn|falls|sobald|sollte|should|unless|until|till|bis)(?= )/;
/** What is said of all of them at once, or takes up what stands before it. */
const SHARED =
    / (?:davon|of that(?! M\d)|of it|each|both|jeweils|je|beide\w*|same|gleich\w*|selbe\w*|insgesamt|total|together|zusammen|split|aufgeteilt|all three|them|everything else|others?|rest|andere\w*|instead|stattdessen)(?= )/,
  BACK =
    / (?:it|(?:that|this|those|these)(?! M\d)|money|cash|proceeds|davon|damit|dafuer|geld|erloes|es|ihn|kohle|profit|gewinn|there|dort|dahin)(?= )/;
/** What these words take up was named in the same part: "when ether is back at 1600, buy 100 of it". */
const reaches = (re: RegExp, text: string): boolean => {
  const at = re.exec(text.replace(/( [ND]\d+) (?:each|je|jeweils)(?= )/g, '$1'))?.index ?? -1,
    m = NAMED.exec(text)?.index ?? -1;
  return at >= 0 && (m < 0 || at < m || !/^ (?:it|that|this|them|davon|of that|of it|damit|dafuer|es|ihn)$/.test(re.exec(text)?.[0] ?? ''));
};
/** "…, but only | when btc falls": what comes next belongs to what stands before it. */
const LEANS = / (?:aber|but|only|erst|nur|just|erst dann|not before|as)(?: ,)? $/;
const NAMED_BEFORE = / (?:that|this|the|den|der|dem) (?:shorts?|longs?)(?= )/;
const linesOf = (h: Heard): string[] => h.wants.map((w) => (w.is === 'ask' ? `? ${w.words}` : w.line));
const opening = (w: Want): boolean => w.is === 'wait' || (w.is === 'order' && (!!w.open || w.said.draft?.do === 'open'));

const EXPECTS =
  / (?:going (?:down|up)|drop\w*|falls?|falling|crash\w*|rises?|rising|pump\w*|dump\w*|runter|hoch|rauf|faellt|fallen|steigt|steigen|moon)(?= )/;
const NAMED =
  / (?:M\d+|everything|alles|(?:my|mein\w*|vom|all|alle|all my|alle meine) (?:shorts?|longs?)|(?:buy|bid|order|kauf|limit) (?:[^ ]+ ){0,3}(?:sitting|waiting|resting)|(?:waiting|open|offene|wartende) (?:order|kauforder|bid|buy)|(?:one|trade|position|der|die|den) (?:thats|that|with|which|der|die|das) (?:[^ ]+ ){0,3}(?:losing|minus|red|down|rot|worst|verlust|hinten|gewinn|plus|up|green))(?= )/;
/** How a market stands, or what they think of it, with nothing to do yet: "nvidia's at 141 and I've got 500, go long". */
const STORY =
  / M\d+ (?:ist|is|steht|stands|geht|looks|sits|sitting|trades|kostet|will|wird|seems|sieht|s|at|bei|gefaellt|goes|gonna|going)(?= )/;
/** It begins with a wish of its own: a deed and what it is about, before the next pause. A condition may stand first. */
function begins(text: string, loosely = false): boolean {
  const pieces = text
      .split(/ (?:[,.]|and|und|then|dann|also|so)(?= )/)
      .filter((x) => x.trim())
      .map((x) => ` ${x.trim()} `),
    first = pieces[0] ?? '',
    head = CONDITION0.test(` ${first.trim().split(' ').slice(0, 2).join(' ')} `) ? `${first}${(pieces[1] ?? '').trimStart()}` : first,
    named = (x: string): boolean => NAMED.test(x);
  // Behind "no wait" a story may stand first, and nothing that puts a figure right.
  if (loosely) {
    const n = pieces.findIndex(named);
    return (
      n >= 0 &&
      (DOES.test(pieces[n]!) ||
        (DOES.test(text) && !pieces.slice(n + 1).some(named) && !/^ (?:auf|in|into|on|bei|for|fuer) M\d+ $/.test(pieces[n]!))) &&
      !pieces.slice(0, n).some((x) => / [NDSCRX]\d/.test(x))
    );
  }
  if (named(head) && (DOES.test(head) || (EXPECTS.test(text) && !DOES.test(text)))) return true;
  if (/^ (?:bei|on|for|fuer) (?:[^ ]+ )?M\d+ (?:[^ ]+ ){0,4}(?:X\d|[a-z]*hebel)/.test(first)) return true;
  const k = pieces.findIndex((x, n) => n > 0 && n < 4 && DOES.test(x));
  return STORY.test(first) && k > 0 && !pieces.slice(1, k + 1).some(named);
}

/**
 * "Close my hype and buy sol for 200", read one by one: where each part says all it needs, it means what it means alone, whatever stands beside it. Null:
 * they lean on each other, and only the whole sentence says what is meant.
 */
function apart(
  text: string,
  one: (text: string) => Attempt | null,
  /** What was read already, part by part and from a part to the end: ten orders in one breath would be read a thousand times over. */
  known = new Map<string, Attempt | null>(),
  ended = new Map<string, Heard | null>(),
): Heard | null {
  if (!ended.has(text)) ended.set(text, inParts(text, one, known, ended));
  return ended.get(text)!;
}
function inParts(
  text: string,
  one: (text: string) => Attempt | null,
  known: Map<string, Attempt | null>,
  ended: Map<string, Heard | null>,
): Heard | null {
  if (text.length > 700) return null;
  const alone = (t: string): Attempt | null => {
    if (!known.has(t)) known.set(t, NAMED.test(t) || NAMED_BEFORE.test(t) ? one(t) : null);
    return known.get(t)!;
  };
  // What they put right with a new wish: only that one is left.
  for (const m of [...text.matchAll(RIGHTS)].toReversed()) {
    const a = `${text.slice(0, m.index)} `,
      b = ` ${text.slice(m.index + m[0].length).trimStart()}`;
    if (!begins(b, true) || (reaches(BACK, b) && !/ (?:let|sag|tell) /.test(b))) continue;
    const y = alone(b),
      x = alone(a);
    if (!clean(y) || !clean(x) || x!.heard.wants.length !== 1) continue;
    const [p, q] = [x!.heard.wants[0]!, y!.heard.wants[0]!],
      before = p.is === 'ask' ? '' : p.line;
    // "Buy btc for 200, no wait, short eth": the 200 still counts. Two coins of the one aren't two of the other.
    if (!full(y) && opening(p) && p.is !== 'wait' && !/ (?:exactly|at) /.test(before)) continue;
    const way = (w: Want): string =>
        w.is === 'ask' ? '' : (/(?:^|, )(long|short|buy|close|cancel|flip|tell|add|move)(?= )/.exec(w.line)?.[1] ?? 'keep'),
      where = (w: Want): string =>
        w.is === 'ask' ? '' : (/([a-z0-9]+)-(?:perp|usdc)/i.exec(w.line.replace(/^if .*?, /i, ''))?.[1]?.toLowerCase() ?? '');
    // "Long btc 200, stop 2 %, no wait, long eth 200": the stop may still be meant.
    if (way(p) === way(q) && (where(p) === where(q) || / (?:stop|target) \d+(?:\.\d+)?%/.test(before))) continue;
    return y!.heard;
  }
  let tried = 0;
  for (const m of text.matchAll(JOINTS)) {
    const a = `${text.slice(0, m.index)} `,
      b = ` ${text.slice(m.index + m[0].length).trimStart()}`,
      dot = m[0].includes('.');
    if (!(NAMED.test(a) || NAMED_BEFORE.test(a)) || LEANS.test(a) || !(begins(b) || (dot && begins(b, true)))) continue;
    // "2 sol, no, 3 sol": put right, and nothing new.
    if (
      /^ (?:(?:(?:aber|but) )?(?:erst|only|nur|just|not before|nicht vor)(?: ,)? (?:if|when|once|wenn|falls|sobald|ab|after)|no|nope|nee|nein|ne|na|noe|sorry|wait|warte|actually|quatsch|ach|i mean|ich mein\w*|make it|lieber|doch|oder|or|not|nicht|rather|better|besser) /.test(
        b,
      )
    )
      continue;
    if (
      reaches(SHARED, b) ||
      / (?:fuer|for|with|mit|at|um)(?: (?:the|die|den))? S\d+ (?:davon|of that|of it|as much)(?= )/.test(b) ||
      [...text.matchAll(RIGHTS)].some((r) => r.index >= m.index)
    )
      continue;
    // "If btc hits 52,000, close half and buy eth": both of them wait. "Close half and buy eth if …": perhaps.
    const waits = !dot && CONDITION0.test(` ${a.trim().split(' ').slice(0, 2).join(' ')} `) && !CONDITION0.test(b);
    if (!dot && CONDITION0.test(b) && !CONDITION0.test(b.split(' ').slice(0, 5).join(' ') + ' ')) continue;
    if (++tried > 5) break;
    const x = alone(a);
    if (!clean(x)) continue;
    // "Sell my link, when they are at nine, and …": the condition closes the first wish, and opens no second one.
    if (!dot && CONDITION0.test(b.split(' ').slice(0, 3).join(' ') + ' ')) {
      const with_ = `${a}, ${b.split(/ (?:[,.]|and|und|then|dann|also|ausserdem)(?= )/)[0]!.trim()} `,
        z = alone(with_);
      if (clean(z) && linesOf(z!.heard).join() !== linesOf(x!.heard).join()) continue;
    }
    // An alert takes one figure. What else stands there belongs to what comes.
    if (x!.heard.wants.every((w) => w.is === 'tell') && (a.match(/ [NDSCXR]\d+(?= )/g) ?? []).length > x!.heard.wants.length) continue;
    // "Alert at 60, and risk 1 %, long gold …": the risk belongs to what comes.
    if (
      / (?:risk\w*|risiko|riskier\w*) (?:[^ ]+ ){0,2}[CD]\d| [CD]\d+ (?:risk|risiko) /.test(a) &&
      !x!.heard.wants.some((w) => w.is !== 'ask' && / risk /.test(w.line))
    )
      continue;
    const y0 = alone(b),
      y = y0 && clean(y0) ? y0.heard : apart(b, one, known, ended);
    if (!y) continue;
    const opens = x!.heard.wants.some(opening);
    // "Short btc 100 and put 200 in sol": the second could be short as well.
    const buys =
      / (?:put|stick|chuck|throw|pack|leg|steck|hau)(?: [^ ]+){0,2} (?:[DNSC]\d+|everything|alles|all)(?: [^ ]+){0,6} (?:in|into) (?:the |den |die |das |some )?M\d/.test(
        b,
      );
    if (opens && !buys && !DOES.test(b.replace(patterned(LOOSELY, 'g'), ' '))) continue;
    // "Long avax, stop 5.40, and bump my sol to 10x": the first still waits for its size, and nothing of the second is one.
    if (!full(x) || (y0 && !full(y0))) {
      if ((opens && (y.wants.some(opening) || !full(y0))) || BACK.test(b)) continue;
    }
    // "If xrp falls to 75, short it and take the stop off eth": both of them wait, or only the first. Nobody can tell.
    if (waits && !x!.heard.wants.every((w) => w.is === 'tell'))
      return { wants: [{ is: 'ask', words: 'One at a time, please. What should happen first?', next: [] }], sure: 2 };
    return { wants: [...x!.heard.wants, ...y.wants], sure: 2 };
  }
  return null;
}

/** The one says all that the other says, and perhaps more: the same deed, with a size or a stop beside it. */
function within(line: string, whole: string): boolean {
  const parts = (l: string): string[] =>
    l
      .replace(/^if .*?, /i, '')
      // A coin or the bet on it: "long btc for 100, and 200 of doge" can be meant either way.
      .replace(/^buy /, 'long ')
      .replace('-USDC', '-PERP')
      .split(/ (?=(?:stop|target|at|exactly|margin|risk)(?= ))| (?!\d)/);
  const [a, b] = [parts(line), parts(whole)];
  return a[0] === b[0] && a.every((x) => b.includes(x));
}
const SORRY =
  / (?:no|nope|nee|ne|nein|sorry|wait(?! (?:till|until|for|bis))|warte(?! bis)|halt|actually|quatsch|ach|aeh|aehm|um|uh|correction|korrektur|hang on|hold on|moment|scratch|lieber|doch|mein ich|i mean|i meant|ich mein\w*|instead|make (?:it|that)|you know what)(?= )/;
const SHARES_OUT =
  / (?:split|divide|verteil\w*|aufteil\w*|teil\w*|spread|evenly|equally|gleichmaessig|beide\w*|both|each|je|jeweils|all)(?= )/;
/** What a part says by itself, and the whole sentence reads otherwise: then one of the two readings is wrong, and nobody knows which. */
function quarrels(text: string, one: (text: string) => Attempt | null, h: Heard): boolean {
  if (!h.wants.some((w) => w.is !== 'ask') || text.length > 700) return false;
  const lines = linesOf(h);
  // "…, no wait, …" with the old wish and the new one both on offer.
  if (lines.length > 1)
    for (const m of text.matchAll(RIGHTS)) {
      const a = `${text.slice(0, m.index)} `,
        b = ` ${text.slice(m.index + m[0].length).trimStart()}`;
      if (!NAMED.test(a) || !begins(b, true)) continue;
      const [x, y] = [one(a), one(b)];
      if (clean(x) && clean(y) && [x!, y!].every((z) => linesOf(z.heard).every((l) => lines.includes(l)))) return true;
    }
  let tried = 0;
  for (const m of text.matchAll(JOINTS)) {
    const a = `${text.slice(0, m.index)} `,
      b = ` ${text.slice(m.index + m[0].length).trimStart()}`;
    if (!(NAMED.test(a) || NAMED_BEFORE.test(a)) || !NAMED.test(b) || LEANS.test(a)) continue;
    if (/^ (?:(?:aber|but) )?(?:erst|only|nur|just|not before|nicht vor)(?: ,)? (?:if|when|once|wenn|falls|sobald|ab|after) /.test(b))
      continue;
    if (++tried > 12) break;
    const begun = begins(b),
      // "M1 and then long M2", "nvidia 200 too", "1800 on eth": it goes on with what stands before it.
      idle = !DOES.test(b),
      goesOn =
        (m[0].trim() === ',' && /^ [NDSCXR]\d/.test(b)) ||
        / (?:too|auch|as well|ebenfalls|genauso) /.test(b) ||
        /^ (?:von |vom |on |auf |bei |in |into )?(?:M\d+(?= (?:[,.]|and|und|then|dann|also|for|fuer|mit|with|at|bei|[NDSCRX]\d))|[NDSC]\d+ (?:on|auf|in|into|bei|of|von|vom|fuer|for) (?:the |den |die |der |my |mein\w* )?M\d+(?! (?:, )?(?:long|short)))/.test(
          b,
        ),
      whole = m[0].includes('.'),
      // "10 percent of my free money in sol", "one solana for my wallet": a wish of its own, whatever way the first one went.
      asked =
        / (?:can i|could i|get me|gimme|give me|let me have|kann ich|gib mir|free money|freien geld|freien guthaben\w*|verfuegbaren guthaben|free cash|available|wallet|behalten|halten)(?= )/.test(
          b,
        ) ||
        (whole && / (?:please|bitte|haette|haett)(?= )/.test(b)) ||
        // "Short spx risking 40, then a hundred in strategy": into it, and not against it.
        (/ [DN]\d+ (?:in|into) (?:the |den |die |das |some )?M\d/.test(b) && !/ (?:in|into) (?:the |den |die |das |some )?M\d/.test(a));
    if ((goesOn || idle) && asked && !SHARES_OUT.test(text) && !SORRY.test(b.split(' ').slice(0, 4).join(' ') + ' ')) {
      const y = one(b),
        l = clean(y) && y!.heard.wants.length === 1 ? /^(?:buy|long) (.*?(\S+)-(?:PERP|USDC).*)$/.exec(linesOf(y!.heard)[0]!) : null;
      if (l && lines.some((x) => /^(?:short|close|add) /.test(x) && x.includes(`${l[2]!}-`))) return true;
    }
    for (const t of [a, b]) {
      if (/ S\d+ (?:davon|of that|of it|as much)(?= )/.test(t) || (t === a && reaches(SHARED, b))) continue;
      // "Buy sol, no, near", "tesla 200 and nvidia 200": the one leans on the other.
      if (
        !begun &&
        (SHARES_OUT.test(text) ||
          ((goesOn || (idle && t === b)) && !(whole && asked)) ||
          SORRY.test(
            t === a
              ? ` ${a.trim().split(' ').slice(-3).join(' ')} ${b.trim().split(' ').slice(0, 4).join(' ')} `
              : ` ${b.trim().split(' ').slice(0, 3).join(' ')} `,
          ))
      )
        continue;
      const y = one(t);
      if (!clean(y) || y!.heard.wants.some((w) => w.is === 'ask')) continue;
      const l = linesOf(y!.heard).find((l) => !lines.some((x) => within(l, x)));
      if (l) return true;
    }
  }
  return false;
}
/** "Buy the dip, so 300 dollars of btc" behind "close my eth": a buy without a size, of what they get out of or of what stands there whole already, is only the way it was said. */
function tidy(h: Heard): Heard {
  const id = (l: string): string => /(\S+)-(?:PERP|USDC)/.exec(l)?.[1] ?? '',
    whole = (l: string): boolean => /^(?:long|short|buy) (?:.*(?:\$|exactly |%|risk )\S* ?)/.test(l);
  if (h.wants.length < 2) return h;
  const lines = linesOf(h),
    left = h.wants.filter((w, n) => {
      const l = lines[n]!,
        bare = /^(long|short|buy) \S+$/.exec(l)?.[1];
      if (!bare || w.is !== 'order') return true;
      const others = lines.filter((_, k) => k !== n);
      return !others.some(
        (x) => id(x) === id(l) && (patterned(`^${bare} `).test(x) ? whole(x) : x.startsWith('close ') && others.some(whole)),
      );
    });
  return left.length === h.wants.length ? h : { ...h, wants: left };
}
const EACH_ALONE: Heard = {
  wants: [{ is: 'ask', words: 'I can read that in two ways. Say them one at a time, please.', next: [] }],
  sure: 2,
};

/** Without the greeting before it and the thanks behind it. */
const trimmed = (given: Taken): Taken => {
  const text = given.text
    .replace(
      /^ (?:(?:hey|hi|hello|hallo|yo|moin|servus|aehm|aeh|uh|uhm|umm|er|erm|ok so|okay so|alright|listen|pass auf|hoer mal|digga|alter|bro|mate|dude|good morning|guten (?:morgen|tag|abend))(?: [,.!])* )+(?=[^ ]+ [^ ]+ )/,
      ' ',
    )
    .replace(
      /(?<= [^ ]+ [^ ]+)(?: [,.!?])*(?: (?:ok|okay|thanks|thank you|thx|cheers|mate|bro|dude|danke|danke dir|danke schoen|merci|for me|fuer mich|alter|digga)(?: [,.!?])*)+ $/,
      ' ',
    );
  return / [MNDCSXZ]\d/.test(text) || given.text === text ? { ...given, text } : given;
};

/** What the rules make of a sentence. */
export interface Ruled {
  /** Null: nothing in it is about an order, and it isn't a sentence either. */
  readonly heard: Heard | null;
  /** What stood there before a doubt took it away: never offered by itself. */
  readonly behind: Heard | null;
}
/** Reads the sentence. */
export const talk = (s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Heard | null =>
  ruled(s, look, all, sentence, how).heard;
export function ruled(s: Mine, look: Look, all: readonly Market[], sentence: string, how: Hows): Ruled {
  if (sentence.length > 1200) return { heard: null, behind: null };
  const taken = minded(s, all, saidIn(sentence, trimmed(take(sentence, all))), look.mark),
    whole = ruling(s, look, all, sentence, taken, how),
    asks = (h: Heard | null): boolean => !h?.wants.length || h.wants.some((w) => w.is === 'ask'),
    rest = asks(whole.heard) && asks(whole.behind) ? without(taken.text) : null;
  if (!rest) return whole;
  // What it is without a remark beside it: said only where somebody else hears the same in all of it.
  const alone = ruling(s, look, all, sentence, { ...taken, text: rest }, how).heard;
  return asks(alone) ? whole : { heard: whole.heard, behind: alone };
}
function ruling(s: Mine, look: Look, all: readonly Market[], sentence: string, taken: Taken, how: Hows): Ruled {
  const plain = (heard: Heard | null): Ruled => ({ heard, behind: null }),
    first = attempt(s, look, all, taken, how);
  // Read elsewhere, or a word or two that nobody here knows.
  const one = (text: string): Attempt | null => {
      const a = attempt(s, look, all, { ...taken, text }, how);
      if (!a || clean(a)) return a;
      const other = otherwise(text),
        b = other.trim() === text.trim() ? null : attempt(s, look, all, { ...taken, text: other }, how, text);
      return clean(b) ? b : a;
    },
    /** One of its parts says something else. */
    unless = (h: Heard, ...texts: string[]): Ruled =>
      texts.some((t) => quarrels(t, one, h)) ? { heard: EACH_ALONE, behind: h } : plain(h);
  const parts = first ? apart(taken.text, one) : null;
  if (parts) {
    const [x, y] = [linesOf(parts), linesOf(first!.heard)];
    if (!clean(first) || x.length !== y.length || x.some((l) => !y.includes(l))) return plain(parts);
  }
  if (!first) return plain(null);
  if (clean(first)) return unless(tidy(first.heard), taken.text);
  // A question or a story stays one, however it is said. Being told of a price moves nothing.
  const only = first.asleep && !first.heard.wants.length,
    /** What was understood already, and only the rest of the sentence is said in another way. */
    lines = first.heard.wants.map((w) => (w.is === 'ask' ? '' : w.line)).join('|');
  // Said in another way: with the words the rules know, and then without those that only fill.
  // A word nobody knows can still be read by where it stands: "whip 100 out of eth". Never one that could turn it round, and never what is over already.
  const odd = new Set(
    first.unread.filter((w) => /^[a-z]{2,}$/.test(w) && !TURNS.test(w) && !HEAVY.has(w) && !STAKES.test(w) && !GONE.test(w)),
  );
  const other = otherwise(taken.text, odd),
    twice = otherwise(other, odd);
  /** A question that says what is missing, where the first reading only says it isn't sure. */
  let asks: Heard | null = null;
  const lost = (h: Heard): boolean => h.wants.length > 0 && h.wants.every((w) => w.is === 'ask' && w.words.startsWith('I’m not sure'));
  for (const text of new Set([other, bareOf(taken.text), bareOf(other), twice, bareOf(twice)])) {
    if (text.trim() === taken.text.trim()) continue;
    const next = attempt(s, look, all, { ...taken, text }, how, taken.text);
    if (
      next &&
      agrees(first.heard, next.heard) &&
      (only
        ? clean(next) && next!.heard.wants.every((w) => w.is === 'tell')
        : full(next) || (clean(next) && next!.heard.wants.map((w) => (w.is === 'ask' ? '' : w.line)).join('|') === lines))
    )
      return unless(tidy(next!.heard), text, taken.text);
    if (
      next &&
      !asks &&
      !only &&
      (lost(first.heard) || first.heard === NOTHING) &&
      !next.unread.length &&
      next.heard.wants.length === 1 &&
      next.heard.wants[0]!.is === 'ask' &&
      !lost(next.heard)
    )
      asks = next.heard;
  }
  if (asks) return plain(asks);
  if (first.heard === NOTHING) return plain(null);
  // Nothing in what nobody read could change it.
  if (
    first.heard.wants.length &&
    first.unread.length < 5 &&
    first.unread.every((w) => first.light.has(w)) &&
    full({ ...first, unread: [] }) &&
    !/\?\s*$/.test(sentence) &&
    !quarrels(taken.text, one, tidy(first.heard))
  )
    return plain(tidy(first.heard));
  const heard = first.unread.length ? doubted(first.heard, first.unread, sentence) : first.heard;
  if (heard !== first.heard) return { heard, behind: first.heard };
  return unless(heard, taken.text);
}
/** Wishes in plain sentences, each read strictly. A question one of them leaves is an answer, too. Null: one of them can't be read. */
export function strictly(
  s: Mine,
  look: Look,
  all: readonly Market[],
  plain: { texts: readonly string[]; taken: Taken },
  how: Hows,
): Heard | null {
  const wants: Want[] = [];
  for (const text of plain.texts) {
    const a = attempt(s, look, all, { ...plain.taken, text }, how);
    if (!a || a.unread.length || !a.heard.wants.length) return null;
    wants.push(...a.heard.wants);
  }
  return { wants, sure: 2 };
}
/** Said in another way it may say more than it did, and never open what nobody asked for: a stop that was moved doesn't become a new trade. */
function agrees(a: Heard, b: Heard): boolean {
  const opens = (w: Want): boolean => w.is === 'wait' || (w.is === 'order' && (!w.said.draft || w.said.draft.do === 'open'));
  return !a.wants.length || a.wants.some((w) => w.is === 'ask' || opens(w)) || !b.wants.some(opens);
}
/** A few words, and nothing of an order in them. */
const NOTHING: Heard = { wants: [], sure: 0 };
/** Something in it wasn't understood, so what was understood isn't what they mean, or nobody knows. It names the word, and never offers the rest of it as an order. */
function doubted(heard: Heard, unread: readonly string[], sentence: string): Heard {
  if (!heard.wants.some((w) => w.is === 'order' || w.is === 'wait')) return heard;
  const said = ` ${sentence.toLowerCase().replace(/[^\p{L}\p{N}.%$€£-]+/gu, ' ')} `,
    odd = unread.map((w) => w.replace(/^[#@]/, '')).find((w) => (w.length > 2 || /^\d/.test(w)) && said.includes(` ${w} `));
  const asked = heard.wants.filter((w) => w.is === 'ask');
  if (asked.length) return { wants: asked, sure: heard.sure };
  return {
    wants: [
      {
        is: 'ask',
        words: odd
          ? `I’m not sure what “${odd}” means here. Say it once more, shorter.`
          : 'I’m not sure I got that right. Say it once more, shorter.',
        next: [],
      },
    ],
    sure: 2,
  };
}
interface Attempt {
  readonly heard: Heard;
  /** Words that no rule read and that aren't known to be harmless. */
  readonly unread: readonly string[];
  /** Of those, the ones that can't change what was asked for. */
  readonly light: ReadonlySet<string>;
  /** A part of it is a question, a story, or something they don't want. */
  readonly asleep: boolean;
}
/** `said`: the sentence as it was, where this reads it in other words. */
function attempt(s: Mine, look: Look, all: readonly Market[], given: Taken, how: Hows, said = given.text): Attempt | null {
  const taken: Taken = { ...given, figures: [...given.figures] },
    left: string[] = [],
    slept = { yes: false, light: new Set<string>() },
    heard = reading(s, look, all, taken, how, left, slept, said);
  return heard && { heard, unread: left, light: slept.light, asleep: slept.yes };
}
function reading(
  s: Mine,
  look: Look,
  all: readonly Market[],
  taken: Taken,
  how: Hows,
  left: string[],
  sleeps: { yes: boolean; light: Set<string> },
  original: string,
): Heard | null {
  const said = taken.text.trim().replace(/[ .!?]+$/, '');
  if (LOOKS.test(said)) return null;
  // "500 dollars of btc", and not a word of what to do with it: a sum.
  if (/^(?:about |like |around |etwa |ca )?[DN]\d+ (?:(?:dollars?|worth) )?(?:of|in|worth of) (?:a |the )?M\d+$/.test(said)) return null;
  const given = taken.figures.length,
    board = read(taken),
    { clauses, gone, mentions } = clausesOf(board);
  sleeps.yes = clauses.some((c) => c.idle === 'yes');
  const english = count(EN_WORDS, taken.text) > count(DE_WORDS, taken.text);
  left.push(
    ...clauses.flatMap((c) =>
      c.idle === 'yes' || tale(c, english) ? [] : c.words.filter((w) => !harmless(w) && !(english && w === 'was')),
    ),
  );
  for (const w of left) if (light(w, ` ${board.taken.text} `)) sleeps.light.add(w);
  const told = (h: Heard | null): Heard | null => {
    if (h?.wants.some((w) => w.is === 'order' || w.is === 'wait')) left.push(...unsaidIn(s, look, given, h, board, clauses));
    // "Half of it, ah well, all": the whole of it was said, and one part of one trade is offered.
    if (
      h?.wants.length === 1 &&
      h.wants[0]!.is === 'order' &&
      / \d+(?:\.\d+)?% (?!of |all|everything)/.test(h.wants[0]!.line) &&
      !/(?:half|haelfte|S\d+|C\d+|quarter|viertel|third|drittel) (?:of |von |vom )?(?:alles|everything|all)/.test(taken.text) &&
      !/(?:M\d+|Z\d+) (?:. )?(?:let|lass|keep|und lass)/.test(taken.text) &&
      / (?:alles|everything|all of it)(?= )/.test(taken.text)
    )
      left.push('all');
    if (h?.wants.some((w) => w.is === 'order' && / (?:exactly |\$)?0(?:%| |$)/.test(w.line))) left.push('0');
    if (h)
      left.push(
        ...amiss(
          s,
          original,
          h.wants,
          (id) => taken.coins.flatMap((c, n) => (c.ms.some((m) => m.id.toLowerCase() === id) ? [n] : [])),
          (id) => {
            const m = all.find((x) => x.id.toLowerCase() === id);
            return m ? look.mark(m.id) : null;
          },
        ).map((w) => `!${w}`),
      );
    return h;
  };
  if (gone && !clauses.length) return { wants: [], sure: 2 };
  if (MOVES.test(said) && !board.marks.some((m) => m.k === 'tell' || m.k === 'orders' || m.k === 'which')) return null;
  // "Same as yesterday" with a history to look at, and "sol isolated": read elsewhere, and strictly.
  if (board.marks.some((m) => m.k === 'cant' && (m.what === 'mode' || (m.what === 'last' && !!s.trades?.length)))) return null;
  if (
    s.trades?.length &&
    /(?:gestern|yesterday|yesterdays|last (?:trade|one)|letzten? trade).* (?:nochmal|again|wieder|noch mal|repeat|same)(?= |$)/.test(said)
  )
    return null;
  const figures = board.taken.figures,
    coins = [...taken.coins];
  const baseOf = (n: number): string => coins[n]!.ms[0]!.base;
  const same = (a: number, b: number): boolean => coins[a]!.ms.some((x) => coins[b]!.ms.some((y) => x.base === y.base));
  /** Every market it can be is one they don't mean. "The american oil, not brent" still leaves one. */
  const ruledOut = (a: number, nots: readonly number[]): boolean =>
    nots.length > 0 && coins[a]!.ms.every((x) => nots.some((n) => coins[n]!.ms.some((y) => x.base === y.base)));
  const coinOf = (f: Frame): number | null =>
    f.held.find((h) => h.coin !== null)?.coin ??
    f.coins[0] ??
    (f.act === null || !OPENING.has(f.act) || f.weak ? ([f.stop, f.target].find((l) => l && l.coin !== null)?.coin ?? null) : null);

  // ---- clauses into orders
  const frames: Frame[] = [];
  /** "Eth is going lower", they say, and then "200 on it": which way is meant? */
  const thinks = board.marks.flatMap((m) => (m.k === 'talk' && m.way ? [m.way] : []));
  /** "Eth keeps dropping, buy 100": how it moves today is no wish to sell it. */
  const onlyFacts = board.marks.every((m) => m.k !== 'talk' || !m.way || m.fact);
  let slept = false,
    /** "No wait, I have a long there. Then close it": what takes the first one back comes a thought later. */
    owed = false,
    /** "Not that one", and no other was named yet. */
    swapped: Frame | null = null,
    /** "…, but put 200 on it, stop at 64": awake until the sentence ends. */
    awake = false,
    unclear = false,
    f: Frame | null = null;
  const mentioned: number[] = [...mentions];
  const alone = (c: Clause): boolean =>
    c.act !== null ||
    c.size !== null ||
    c.bare.length > 0 ||
    c.stop !== null ||
    c.target !== null ||
    c.exits.length > 0 ||
    c.lev !== null ||
    c.risk !== null ||
    c.limit !== null ||
    c.when !== null ||
    c.part !== null ||
    c.which !== null ||
    c.orders !== null ||
    c.tell ||
    (c.cant !== null && c.words.every((w) => QUIET.test(w))) ||
    c.own ||
    c.each ||
    c.but.length > 0 ||
    c.butOf.length > 0 ||
    c.spares ||
    c.left !== null ||
    c.odd ||
    c.strange ||
    c.to !== null ||
    c.again ||
    c.split;
  /** A story goes on behind a comma: "don't long btc, stop 44100". */
  let asleep = false;
  for (const c of clauses) {
    if (/[.!?]/.test(c.lead)) awake = asleep = false;
    // "Don't long btc, stop 44100, target 47000": all of it.
    if (
      asleep &&
      c.act === null &&
      !c.fix &&
      !c.words.length &&
      coinOf(c) === null &&
      /^(?: ?(?:,|and|und|with|mit))+$/.test(c.lead) &&
      c.idle === null
    )
      continue;
    asleep = false;
    // "…, so fine, let's do 500 gold": now it is them again.
    const sigh =
      c.words.length > 0 &&
      c.act === null &&
      !c.coins.length &&
      c.words.every((w) =>
        /^(?:so|fine|ok|okay|fuck|it|screw|whatever|alright|right|well|anyway|gut|na|also|egal|scheiss|drauf|solls|was|yolo|lets|go|then|but|hell|with|why|not|sod|bugger|los|gehts|komm|come|on|doch|sure)$/.test(
          w,
        ),
      );
    if (sigh && c.idle === 'yes' && !c.dozed) {
      awake = true;
      continue;
    }
    if (c.idle !== null) {
      // A new thought that begins with what to do is awake again: "…, but put 200 on it".
      const wakes = AGAIN.test(c.lead.trim().split(' ').at(-1) ?? '') && c.act !== null && !c.soft && c.idle === 'yes' && !c.dozed;
      if (wakes) awake = true;
      if (c.idle === 'yes' && !wakes && !(awake && !c.dozed)) {
        slept = true;
        asleep = c.act !== null || c.no;
        mentioned.push(...c.coins, ...c.held.flatMap((h) => (h.coin === null ? [] : [h.coin])));
        continue;
      }
    }
    if (c.act !== null && c.negated && !c.fix) {
      slept = asleep = true;
      continue;
    }
    // "… because it's 5 % down": a number of the reason.
    if (
      /(?:because|weil|cause|cuz|denn|while|whereas)$/.test(c.lead) &&
      c.act === null &&
      !c.stop &&
      !c.target &&
      !c.size &&
      c.lev === null &&
      c.risk === null &&
      c.bare.every((b) => b.is !== 'D')
    ) {
      mentioned.push(...c.coins);
      continue;
    }
    const cc = coinOf(c),
      fc: number | null = f ? coinOf(f) : null,
      strong = c.act !== null && !c.weak;
    if (!alone(c)) {
      // A name alone: one more of a list, a correction, or what the next words are about.
      if (cc === null) {
        // "When it is down at …, then buy": a condition that wasn't understood is no small thing.
        if (
          c.words.length > 1 &&
          c.words.some((w) => CONDITION.test(w)) &&
          !c.question &&
          !c.words.some((w) =>
            /^(?:hes|shes|he|she|you|youre|they|theyre|him|er|ihr|du|i|ich|wir|we|possible|moeglich|geht|passt|need|needed|noetig)$/.test(
              w,
            ),
          )
        ) {
          if (f) f.odd = true;
          else unclear = true;
        }
        if (c.fix) owed = true;
        if (f && f.act !== null && LEAVING.has(f.act) && c.words.some((w) => /^(?:erloes|proceeds|geld|money|cash|kohle)$/.test(w))) {
          f = { ...empty(), words: [...c.words] };
          frames.push(f);
          continue;
        }
        // "… except btc and banana", "that are red and stocks": one more of a list, and nobody read it.
        if (
          f &&
          f.which !== null &&
          c.words.length < 3 &&
          /^(?: ?(?:and|und|&|or|oder|plus|sowie))+$/.test(c.lead) &&
          c.words.some((w) => (!QUIET.test(w) && !IDLE.test(w)) || kindOf(w) !== null)
        )
          f.vague = true;
        // "Close sol, no, not sol, hype": the one that is named next takes its place.
        if (f && fc !== null && f.act !== null && ruledOut(fc, c.nots)) {
          owed = true;
          swapped = f;
        }
        // "The american one, not brent."
        f?.words.push(...c.words);
        f?.nots.push(...c.nots);
        if (f && c.fix && c.words.some((w) => /^(?:breakeven|entry|einstand|einstieg|half|double|all|everything|alles)$/.test(w)))
          f.odd = true;
        continue;
      }
      // "Close sol, not sol, hype", in one breath.
      if (f && fc !== null && f.act !== null && !owed && ruledOut(fc, f.nots)) {
        owed = true;
        swapped = f;
      }
      // "On that gas one, natural gas": said twice.
      if (f && fc !== null && same(cc, fc) && !c.fix && !c.or) continue;
      if (f && (c.fix || owed) && fc !== null) {
        owed = false;
        if (swapped) f.nots = f.nots.filter((n) => !same(n, fc));
        swapped = null;
        f.coins = [cc];
        f.held = [];
      } else if (f && fc === null) {
        f.coins.push(...c.coins);
        f.held.push(...c.held);
      } else if (
        f &&
        (c.or || /^(?: ?(?:,|and|und|&|plus|sowie|or|oder))+$/.test(c.lead)) &&
        (!c.words.length || (f.split && c.words.every((w) => /^(?:one|of|a|in|on|half|to|for|into)$/.test(w))))
      ) {
        if (c.or) f.or = true;
        const g: Frame = {
          ...empty(),
          act: f.act,
          weak: f.weak,
          side: f.side,
          coins: c.coins,
          held: c.held,
          each: f.each,
          part: f.part,
          which: null,
          own: f.own,
          more: f.more,
        };
        g.words = ['list'];
        frames.push(g);
        f = g;
      } else {
        mentioned.push(cc);
        // "Bitcoin, two hundred, long": it is what comes next that says what about it.
        f = { ...empty(), coins: c.coins, held: c.held, words: c.words };
        frames.push(f);
      }
      continue;
    }
    if ((c.fix || owed) && f && !/^(?:also|auch|noch)$/.test(c.words[0] ?? '')) {
      owed = false;
      const about = cc === null ? f : (frames.findLast((x) => coinOf(x) !== null && same(coinOf(x)!, cc)) ?? f);
      correct(about, c, figures);
      continue;
    }
    // "My losers, close them all", "btc and eth, sell them all": those, and nothing else.
    if (
      f &&
      f.act === null &&
      c.which === 'all' &&
      c.act !== null &&
      !c.others &&
      ((f.which !== null && f.which !== 'all') || (fc !== null && c.words.some((w) => /^(?:them|those|these)$/.test(w))))
    )
      c.which = null;
    const other = cc !== null && fc !== null && !same(cc, fc),
      // The stop of another trade, in the middle of an order.
      aside = [c.stop, c.target].find((l) => l && l.coin !== null && fc !== null && !same(l.coin, fc) && !c.act && cc === null),
      another = !!f && f.act !== null && strong && !meet(f.act, c.act!) && !(f.weak && !other),
      // "Close everything and buy btc".
      full =
        (!!f &&
          (f.which !== null || f.orders !== null) &&
          !(f.act === null && f.which !== null && f.orders === null && strong && LEAVING.has(c.act!) && cc === null && c.which === null) &&
          (strong ||
            (c.act !== null && (cc !== null || (f.orders !== null && (c.limit !== null || c.bare.length > 0 || c.size !== null)))))) ||
        (!!f && c.orders !== null && f.orders === null && !nothing(f)) ||
        (!!f && f.which !== null && [c.stop, c.target].some((l) => l !== null && l.coin !== null)) ||
        (!!f &&
          f.act === null &&
          f.coins.length > 0 &&
          (f.bare.length > 0 || f.size !== null) &&
          strong &&
          (c.which !== null || LEAVING.has(c.act!))) ||
        (!!f && f.act === 'cancel' && (c.stop !== null || c.target !== null || c.when !== null || c.exits.length > 0)),
      again =
        !!f &&
        f.act !== null &&
        !f.weak &&
        strong &&
        c.act === f.act &&
        cc !== null &&
        fc !== null &&
        (f.size !== null || f.bare.length > 0) &&
        (c.size !== null || c.bare.length > 0),
      set =
        !!f &&
        (f.stop?.at ?? null) !== null &&
        c.stop !== null &&
        c.stop.at !== null &&
        c.act === null &&
        cc === null &&
        c.stop.coin !== null &&
        fc !== null &&
        !same(c.stop.coin, fc),
      // "Stop at 48,500, and when gold is at 3,600 tell me": the price belongs to what comes next.
      early =
        !!f &&
        c.when !== null &&
        c.act === null &&
        c.when.coin !== null &&
        fc !== null &&
        !same(c.when.coin, fc) &&
        (f.act !== null || f.stop !== null || f.target !== null) &&
        !!clauses[clauses.indexOf(c) + 1]?.tell,
      // "My phone is on two percent, close the smallest one": that number is about something else.
      apart =
        !!f &&
        f.act === null &&
        fc === null &&
        f.bare.length > 0 &&
        !f.size &&
        f.words.some((w) => !QUIET.test(w)) &&
        strong &&
        LEAVING.has(c.act!) &&
        (c.which !== null || cc !== null),
      told =
        !!f &&
        c.tell !== f.tell &&
        (((f.act !== null || f.tell || f.stop !== null || f.target !== null || f.orders !== null || f.lev !== null) &&
          (c.act !== null || c.tell) &&
          (strong || c.tell)) ||
          (f.tell && f.when !== null && (c.stop !== null || c.target !== null || c.lev !== null))),
      // "A hundred more margin on my short, and make the leverage 4x."
      both0 =
        !!f &&
        ((f.act === 'margin' && c.lev !== null && c.act === null) ||
          (c.act === 'margin' && f.lev !== null && (f.act === null || f.weak || f.act === 'leverage'))),
      // "300 at 48,000 and 500 at 46,000."
      next0 =
        !!f &&
        f.act !== null &&
        OPENING.has(f.act) &&
        (c.act === null || OPENING.has(c.act)) &&
        !c.fix &&
        f.limit !== null &&
        c.limit !== null &&
        !c.limit.um &&
        !f.limit.um &&
        figures[f.limit.fig]!.v !== figures[c.limit.fig]!.v &&
        (f.size !== null || f.bare.length > 0) &&
        (c.size !== null || c.bare.length > 0) &&
        !other,
      // "200 now, and if it drops to 5 another 200."
      next1 =
        !!f &&
        (f.act === null ? fc !== null : OPENING.has(f.act)) &&
        !c.fix &&
        !c.tell &&
        !other &&
        !f.when &&
        !f.limit &&
        (c.when !== null || c.limit !== null) &&
        (f.size !== null || f.bare.length > 0) &&
        (c.size !== null || c.bare.length > 0) &&
        ((c.act !== null && OPENING.has(c.act) && !c.weak) || c.more);
    if (!f || other || aside || another || full || again || set || told || early || apart || both0 || next0 || next1) {
      const g: Frame = { ...c, words: [...c.words] };
      if (unclear) g.odd = true;
      unclear = false;
      if (f) {
        // "… and 200 of sol": the same thing again, with another market.
        // "Long gold 200 and silver 100, both with a 3 % stop": the same thing, too.
        const more = c.size !== null || c.bare.length > 0 || c.each;
        if (
          (other || aside) &&
          c.act === null &&
          c.which === null &&
          ((!c.stop && !c.target) || (more && f.act !== null && OPENING.has(f.act) && (c.stop?.coin ?? c.target?.coin ?? null) === null))
        ) {
          // "Btc weg und 200 in sol": out of the one, and into the other.
          const into = (x: Frame): boolean => x.bare.some((b) => /^(?:in|into|auf|on|onto|nach|rein)$/.test(b.after));
          if (LEAVING.has(f.act ?? 'buy') && into(g) && !into(f)) {
            g.act = 'buy';
            g.weak = true;
            frames.push(g);
            f = g;
            continue;
          }
          g.act = f.act;
          g.weak = f.weak;
          g.side = f.side;
          g.more = g.more || f.more;
          if (!g.size && !g.bare.length && g.part === null && LEAVING.has(f.act ?? 'buy')) g.part = f.part;
          // "Close ether, and of the money … 200 of link": a word nobody read may be the verb.
          if (LEAVING.has(f.act ?? 'buy') && !f.weak && c.words.some((w) => !QUIET.test(w))) g.odd = true;
        }
        if (g.again && !g.size && !g.bare.length && g.part === null && g.risk === null) {
          // "25 dollars in doge and the same again in ada".
          g.size = f.size;
          g.bare = [...f.bare];
          g.part = f.part;
          g.risk = f.risk;
          g.again = false;
          if (g.lev === null) g.lev = f.lev;
        }
        if ((other || aside) && c.act === null && c.which === null && !c.stop && !c.target) {
          if (g.stop === null && g.target === null && f.act === null && (f.stop || f.target) && g.limit) {
            // "A stop on hype at 66 and on sol at 63."
            const at = { at: { fig: g.limit.fig }, coin: null, all: false, trail: false, take: false };
            if (f.stop) g.stop = at;
            else g.target = at;
            g.limit = null;
          }
        } else if (
          (other || aside) &&
          c.weak &&
          f.act !== null &&
          LEAVING.has(f.act) &&
          c.size === null &&
          !c.bare.length &&
          c.part !== null
        ) {
          // "Mach Bitcoin halb zu, Ether ganz".
          g.act = f.act;
          g.weak = false;
        }
        // "Close eth and go short with 500": still about the same.
        if ((next0 || next1) && g.act === null) {
          g.act = f.act;
          g.weak = f.weak;
          g.side = f.side;
        }
        if (cc === null && (another || again || both0 || next0 || next1) && f.which === null && g.which === null && g.orders === null) {
          g.coins = [...f.coins];
          g.held = f.held.map((h) => ({ ...h }));
        }
      }
      if (f && other && strong && (f.act === null || f.weak) && nothing(f)) {
        // "Ether und Bitcoin zumachen": the verb comes last, and is about both.
        for (const y of frames.toReversed()) {
          // "For 75 each ada, xrp and sui": the amount stands with the first one.
          if ((y.act !== null && !y.weak) || (!nothing(y) && !(y.each && OPENING.has(g.act!) && !y.limit && !y.when))) break;
          y.act = g.act;
          y.weak = false;
          y.side = g.side;
          if (LEAVING.has(g.act!)) y.part = g.part;
        }
      }
      frames.push(g);
      f = g;
      continue;
    }
    const again0 = c.words.every((w) => QUIET.test(w) || RESTATES.test(w));
    if (
      !again0 &&
      f.act !== null &&
      LEAVING.has(f.act) &&
      !f.weak &&
      c.act === null &&
      (c.size !== null || c.bare.length > 0) &&
      cc === null &&
      c.words.some((w) => !QUIET.test(w))
    ) {
      if (c.words.some((w) => /^(?:erloes|proceeds|geld|money|cash|kohle|profit|gewinn|davon|dafuer|it|that)$/.test(w))) {
        // "… and with the proceeds, 312 dollars, buy avax": it belongs to what follows.
        const g: Frame = { ...c, words: [...c.words] };
        frames.push(g);
        f = g;
        continue;
      }
      f.odd = true;
    }
    // "Sixty-five? Sixty-six. Sixty-six": thinking aloud, and the last one is it.
    const again1 =
      c.bare.length === 1 &&
      c.act === null &&
      cc === null &&
      f.bare.length === 1 &&
      c.bare[0]!.is === f.bare[0]!.is &&
      !c.words.length &&
      /[.?]/.test(c.lead)
        ? c.bare[0]!
        : null;
    if (again1 && figures[again1.i]!.v * 2n > figures[f.bare[0]!.i]!.v && figures[again1.i]!.v < figures[f.bare[0]!.i]!.v * 2n) {
      f.bare = [again1];
      continue;
    }
    // "Bitcoin and ether, close them both."
    if (f.act === null && strong && cc === null && c.which === null)
      for (let i = frames.length - 1; i > 0 && frames[i]!.words[0] === 'list'; i--) {
        const y = frames[i - 1]!;
        if (y.act !== null || !nothing(y)) break;
        y.act = c.act;
        y.weak = c.weak;
        y.side = c.side;
        if (LEAVING.has(c.act!)) y.part = c.part;
      }
    merge(f, c, (a, b) => figures[a]!.v === figures[b]!.v);
  }

  if (swapped) (swapped as Frame).odd = true;
  for (const x of frames) {
    const its = coinOf(x);
    if (x.act !== null && its !== null && ruledOut(its, x.nots)) x.odd = true;
  }
  // "Eth to 3x and stop 1500", "set the eth stop at 1500 and take it to 3x": two things about the one that is open.
  for (let i = 0; i < frames.length; i++) {
    const x = frames[i]!,
      before = i > 0 ? coinOf(frames[i - 1]!) : null;
    if (
      x.lev === null ||
      !(x.act === null || x.weak || x.act === 'leverage') ||
      x.size ||
      x.bare.length ||
      x.risk !== null ||
      x.limit ||
      x.when
    )
      continue;
    if (coinOf(x) === null && before !== null && x.which === null) x.held = [{ side: null, coin: before, sure: true }];
    const c = coinOf(x),
      open = c !== null && coins[c]!.ms.some((m) => posOf(s, m.id));
    if (open && (x.held.length || (x.stop?.coin ?? x.target?.coin ?? null) !== null) && (x.stop || x.target)) {
      if (!x.held.length) x.held = [{ side: null, coin: c, sure: true }];
      frames.splice(i++, 1, { ...x, stop: null, target: null }, { ...x, act: null, lev: null });
    }
  }
  // "200 in eth now, and 200 more if it dips": the second one is like the first.
  for (let i = 1; i < frames.length; i++) {
    const [a, b] = [frames[i - 1]!, frames[i]!];
    if (
      b.more &&
      !a.more &&
      a.act !== 'add' &&
      b.act !== 'add' &&
      !b.held.length &&
      coinOf(a) !== null &&
      coinOf(b) !== null &&
      same(coinOf(a)!, coinOf(b)!) &&
      (a.act === null || OPENING.has(a.act)) &&
      (a.size || a.bare.length) &&
      (b.size || b.bare.length)
    )
      b.more = false;
  }
  // "60 percent of my cash in btc and 40 in eth": percent, both.
  for (let i = 1; i < frames.length; i++) {
    const [a, b] = [frames[i - 1]!, frames[i]!],
      n = b.bare.length === 1 && !b.size ? b.bare[0]! : null;
    if (
      !n ||
      n.is !== 'N' ||
      n.after === 'M' ||
      COUNTED.test(n.after) ||
      !a.size?.free ||
      figures[a.size.fig]!.is !== 'C' ||
      figures[a.size.fig]!.v + figures[n.i]!.v > 100n * ONE
    )
      continue;
    b.size = { fig: figures.push({ is: 'C', v: figures[n.i]!.v, or: [] }) - 1, free: true };
    b.bare = [];
  }
  // ---- "cancel the 45k order and put a new one in at 46k": the same one, moved
  for (let i = 1; i < frames.length; i++) {
    const [a, b] = [frames[i - 1]!, frames[i]!];
    if (
      a.act !== 'cancel' ||
      !a.orders ||
      !b.limit ||
      b.size ||
      b.bare.length ||
      b.stop ||
      b.target ||
      (b.act !== null && !OPENING.has(b.act)) ||
      (coinOf(b) !== null && a.orders.coin !== null && !same(coinOf(b)!, a.orders.coin))
    )
      continue;
    if (!b.words.some((w) => /^(?:new|neue[nrs]?|one|instead|stattdessen|again|wieder|it|order)$/.test(w)) && !b.more) continue;
    frames.splice(i - 1, 2, { ...a, act: 'change', limit: b.limit });
  }

  // ---- "for 100 each", "half of both"
  for (let i = 0; i < frames.length; i++) {
    let j = i;
    while (
      frames[j + 1] &&
      (frames[j + 1]!.act === frames[i]!.act || (OPENING.has(frames[j + 1]!.act ?? 'sell') && OPENING.has(frames[i]!.act ?? 'sell'))) &&
      coinOf(frames[j + 1]!) !== null
    )
      j++;
    const run = frames.slice(i, j + 1);
    if (run.length > 1) {
      const from = run.some((x) => x.split)
        ? undefined
        : (run.find((x) => x.each && (x.size || x.bare.length || x.part !== null)) ??
          (run.some((x) => x.each) ? run.find((x) => x.size || x.bare.length || x.part !== null) : undefined));
      for (const x of run) {
        if (from && x !== from && !x.size && !x.bare.length && x.part === null) {
          x.size = from.size;
          x.bare = from.bare;
          x.part = from.part;
        }
        if (from) x.lev ??= from.lev;
      }
      // "Bitcoin for 400 and ether for 200, both with a 5 % stop", "50 on this and 50 on that, no stops".
      const last0 = run.at(-1)!;
      for (const what of ['stop', 'target'] as const) {
        const l = last0[what];
        if (
          !l ||
          l.coin !== null ||
          l.at === null ||
          run.slice(0, -1).some((x) => x[what] !== null || x.exits.length > 0) ||
          !OPENING.has(last0.act ?? 'buy')
        )
          continue;
        if (!(
          l.all ||
          last0.each ||
          / (?:(?:no|kein\w*|without|ohne|any) (?:stops|targets|stopps|ziele)(?= |$)|(?:stops|targets|stopps|ziele) (?:at |of |bei |auf |von |um |are |all |each |jeweils )*[NDCR]\d)/.test(
            taken.text,
          )
        ))
          continue;
        if (l.at !== 'none' && !(typeof l.at === 'object' && /^[CR]$/.test(figures[l.at.fig]!.is))) for (const x of run) x.twice = true;
        else
          for (const x of run) {
            x[what] = l;
            // Said with an amount of its own, it is an order and not a level for something open.
            if (x.act === null && (x.size || x.bare.length)) x.act = last0.act ?? 'buy';
          }
      }
      // "100 btc 100 eth 100 sol": dollars, where one of them can't be coins.
      const ns = run.map((x) => (x.bare.length === 1 && !x.size && x.bare[0]!.is === 'N' ? x.bare[0]! : null));
      if (
        ns.every((b) => b !== null && !COUNTED.test(b.after) && figures[b.i]!.v === figures[ns[0]!.i]!.v) &&
        run.every((x) => OPENING.has(x.act ?? 'buy')) &&
        run.some((x) => {
          const p = look.mark(coins[coinOf(x)!]!.ms[0]!.id);
          return p !== null && mul(figures[ns[0]!.i]!.v, p) > (s.money?.equity ?? 10_000n * ONE) * 3n;
        })
      )
        for (const x of run) x.bare = [{ ...x.bare[0]!, is: 'D', i: figures.push({ is: 'D', v: figures[x.bare[0]!.i]!.v, or: [] }) - 1 }];
      const all0 = run.find((x) => x.split);
      if (all0) {
        // "Split 600 between btc and eth".
        const whole = run.filter((x) => x.size || x.bare.length);
        const g =
          whole.length === 1 ? (whole[0]!.size ? whole[0]!.size.fig : whole[0]!.bare.length === 1 ? whole[0]!.bare[0]!.i : null) : null;
        if (g !== null && figures[g]!.v % BigInt(run.length) === 0n) {
          const fig = figures.push({ is: figures[g]!.is, v: figures[g]!.v / BigInt(run.length), or: [] }) - 1;
          for (const x of run) {
            if (whole[0]!.size) x.size = { fig, free: whole[0]!.size.free };
            else x.bare = [{ ...whole[0]!.bare[0]!, i: fig }];
            x.split = false;
          }
        }
      }
    }
    i = j;
  }

  // ---- each order, as a line
  const wants: Want[] = [];
  let sure: 0 | 1 | 2 = 0;
  const ask = (words: string, ...next: string[]): void => void wants.push({ is: 'ask', words, next });
  /** Asked, and that is the answer to "was anything left unsaid?". */
  const asked = (words: string, ...next: string[]): true => {
    ask(words, ...next);
    return true;
  };
  const names = new Set(
    frames
      .flatMap((x) => [
        ...x.coins,
        ...(x.orders?.coin != null ? [x.orders.coin] : []),
        ...[x.stop, x.target].flatMap((l) => (l && l.coin !== null ? [l.coin] : [])),
        ...x.held.flatMap((h) => (h.coin === null ? [] : [h.coin])),
      ])
      .map(baseOf),
  );
  const value = (n: number): Amount => figures[n]!.v;
  const prices = (x: Frame): boolean =>
    (!x.odd || x.words.every((w) => ALERTS.test(w) || wayOf(w) !== null)) &&
    x.cant === null &&
    (x.act === null || x.weak) &&
    !x.stop &&
    !x.target &&
    !x.size &&
    !x.orders &&
    !x.exits.length &&
    !x.held.length &&
    x.which === null &&
    x.part === null &&
    x.lev === null &&
    x.risk === null;
  if (frames[0]?.tell && frames.every(prices) && !board.marks.some((m) => m.k === 'fix' || m.k === 'reset' || m.k === 'gone')) {
    const each = alerts();
    if (each) return { wants: each, sure: 2 };
  }

  const passed: string[] = [];
  for (let at = 0; at < frames.length; at++) {
    const x = frames[at]!;
    if (x.cant === 'last' && !x.tell && !x.stop && !x.target && !x.bare.length && coinOf(x) === null) {
      sure = 2;
      ask('Which market, and how much?');
      continue;
    }
    if (x.cant !== null && !x.act && !x.tell && !x.stop && !x.target && coinOf(x) === null) {
      // "Tomorrow" alone belongs to what stands beside it.
      const beside = frames[at + 1] ?? frames[at - 1];
      if (beside && beside.act && x.words.every((w) => QUIET.test(w))) beside.cant ??= x.cant;
      continue;
    }
    const before = wants.length;
    order(x, at);
    // "200 in eth now, and another 200 if it dips": one of the two was understood.
    if (wants.length === before && coinOf(x) !== null && (x.size || x.bare.length) && x.risk === null) passed.push(baseOf(coinOf(x)!));
  }
  if (passed.length && wants.some((w) => w.is === 'order' || w.is === 'wait')) left.push(...passed);

  function exits0of(x: Frame): boolean {
    return x.stop !== null || x.target !== null || x.exits.length > 0;
  }
  /** Positions that weren't read are never "none", and neither are those that may have changed since. */
  function lacks(words: string): string {
    return s.unread ? UNREAD : s.old ? 'Checking what you have open.' : words;
  }
  function order(x: Frame, at0: number): void {
    const at = at0;
    let act = x.act;
    if (
      s.unread &&
      act !== null &&
      !x.weak &&
      (LEAVING.has(act) ||
        act === 'flip' ||
        act === 'margin' ||
        act === 'add' ||
        act === 'double' ||
        act === 'leverage' ||
        x.which !== null)
    ) {
      sure = 2;
      return ask(UNREAD);
    }
    const weak = x.weak || act === null,
      figs = x.bare,
      money = x.size !== null || figs.some((b) => b.is === 'D' || b.is === 'N' || b.is === 'F' || b.is === 'C');
    let n = coinOf(x);
    if (x.strange && (act !== null || money || x.stop || x.target || x.tell)) {
      sure = 2;
      return ask(`${taken.unlisted[0] ?? 'That'} isn’t traded here.`);
    }
    if (x.cant === 'worth' || (act !== null && frames[at0 + 1]?.cant === 'worth')) {
      if (weak) return;
      sure = 2;
      return ask('How much is that in dollars?');
    }
    if (x.cant === 'candle' && (act !== null || x.stop || x.target || x.exits.length || x.tell)) {
      sure = 2;
      return ask('An order here goes when the price is touched, and not at the close of a candle. At which price?');
    }
    if (x.cant === 'last' && LEAVING.has(act ?? 'buy')) {
      sure = 2;
      return ask('Which trade do you mean? Name it.');
    }
    if (n === null) {
      const level = [x.stop, x.target].find((l) => l && l.coin !== null);
      if (level) n = level.coin;
    }
    if (n === null) {
      // "Buy the short back", "flip my short": the only one there is.
      const side = x.held.find((h) => h.side !== null)?.side,
        those = side ? s.pos.filter((p) => (p.dir === 1) === (side === 'long')) : [];
      if (those.length === 1) n = indexOf(those[0]!.market);
    }
    if (x.to !== null) {
      // "That 1500 stop on ether, bring it up to 1540".
      const l = x.last === 'stop' || x.last === 'target' ? x.last : x.stop ? 'stop' : x.target ? 'target' : null,
        at: Aim = x.to === 'entry' ? 'entry' : { fig: x.to };
      if ((x.orders || act === 'change') && x.to !== 'entry')
        return order({ ...x, to: null, act: 'change', weak: false, limit: { fig: x.to, edge: false, money: false } }, at0);
      if (l && x[l]) return order({ ...x, to: null, bare: x.bare.filter((b) => b.is !== 'N' && b.is !== 'D'), [l]: { ...x[l]!, at } }, at0);
      sure = 2;
      return ask('What should be moved there?', ...s.pos.slice(0, 3).map((p) => `${nameOf(p.market)} stop `));
    }
    if (
      x.each &&
      frames.length === 1 &&
      !x.limit &&
      !x.when &&
      figs.length === 1 &&
      (figs[0]!.is === 'D' || figs[0]!.is === 'N') &&
      (x.size !== null || x.part !== null || x.which !== null) &&
      act !== null
    )
      // "Sell all my link for $10 each": the price of one.
      return order(
        {
          ...x,
          each: false,
          bare: [],
          limit: { fig: figs[0]!.i, edge: false, money: false },
          which: null,
          part: x.which === 'all' ? 'all' : x.part,
        },
        at0,
      );
    if (x.split && act !== null) {
      sure = 2;
      return ask('How much for each of them?');
    }
    // "Die Order unten raus."
    if (x.orders && act !== null && LEAVING.has(act) && !x.held.length && !x.coins.length && x.part === null && x.which === null && !money)
      act = 'cancel';
    const foreign = figs.some((b) => b.is === 'F');
    // ---- waiting orders
    if (act === 'cancel' || act === 'change') {
      sure = 2;
      // "Make my order a bit cheaper, say 44 thousand."
      if (act === 'change' && !x.limit && figs.length === 1 && (figs[0]!.is === 'N' || figs[0]!.is === 'D'))
        x = { ...x, limit: { fig: figs[0]!.i, edge: false, money: false }, bare: [] };
      return waiting(x, act, coinOf(x));
    }
    // ---- "tell me when"
    if (x.tell) {
      sure = 2;
      // A stop or an order beside it would be lost.
      if (x.stop || x.target || (act !== null && !weak)) return ask('I’m not sure I got that right. Say it once more, shorter.');
      if (n === null && x.when?.coin == null) {
        // "Pull that bid and tell me if it gets there": the market just named, or the one whose order that was.
        const about = [...new Set([...mentioned.map(baseOf), ...names])],
          before = frames.slice(0, at).findLast((y) => y.orders || coinOf(y) !== null),
          d = wants.at(-1),
          id = d?.is === 'order' && d.said.draft && 'market' in d.said.draft ? d.said.draft.market : undefined;
        if (about.length === 1) n = mentioned.at(-1) ?? frames.map((y) => coinOf(y) ?? y.orders?.coin).find(some) ?? null;
        else if (!about.length && before?.orders && (id || s.orders.length === 1)) n = indexOf(id ?? s.orders[0]!.market);
      }
      return tell(x, n);
    }
    const openings = act !== null && OPENING.has(act);
    if (act === 'leverage' && x.lev === null && !exits0of(x) && !money) {
      // "Leverage mal hoch bitte": of which one, and how far.
      sure = 2;
      const one = n === null ? only() : (s.pos.find((p) => coins[n!]!.ms.some((m) => m.id === p.market)) ?? null);
      if (!one) return ask('On which trade, and how many times?', ...s.pos.slice(0, 4).map((p) => nameOf(p.market)));
      return ask(
        `How many times? ${look.market(one.market)?.base ?? ''} goes up to ${look.market(one.market)?.maxLeverage ?? '?'}×.`,
        `${nameOf(one.market)} `,
      );
    }
    // ---- all of them, or the losing ones
    if (act !== null && LEAVING.has(act) && x.size?.free && n === null) {
      // "Close mein ganzes Portfolio."
      sure = 2;
      return closeMany({
        ...x,
        which: 'all',
        size: null,
        part: figures[x.size.fig]!.is === 'S' && value(x.size.fig) < ONE ? x.size.fig : null,
      });
    }
    if (x.which !== null && (act === null || LEAVING.has(act) || act === 'protect' || x.stop || x.target) && !(openings && !weak)) {
      const levels = (x.stop && x.stop.at !== 'none') || x.target || (x.stop && !LEAVING.has(act ?? 'buy'));
      if (x.target?.take && x.target.at === null && !x.stop && !x.bare.length && n === null) {
        // "Take profit on everything that's green."
        sure = 2;
        return closeMany({ ...x, which: x.which === 'all' ? 'winning' : x.which });
      }
      if ((x.stop || x.target) && LEAVING.has(act ?? 'buy') && !(x.target?.take && !x.stop)) {
        sure = 2;
        return ask('Close them, or change their stops?');
      }
      if (levels && !LEAVING.has(act ?? 'buy')) {
        sure = 2;
        return guardAll(x);
      }
      if (act !== null && LEAVING.has(act)) {
        sure = 2;
        if (n === null || x.but.length || x.others) return closeMany(x);
      }
    }
    // "Leave ethereum alone and close the rest."
    if (
      n === null &&
      act !== null &&
      LEAVING.has(act) &&
      (x.part === 'rest' || x.others) &&
      x.which === null &&
      (x.but.length > 0 || x.butOf.length > 0)
    ) {
      sure = 2;
      return closeMany({ ...x, which: 'all', part: null, others: false });
    }
    // "I'm bearish on eth now, get me out": the one market they talk about.
    if (
      n === null &&
      x.gone &&
      mentioned.length &&
      new Set(mentioned.map(baseOf)).size === 1 &&
      !names.size &&
      s.pos.some((p) => look.market(p.market)?.base === baseOf(mentioned[0]!))
    )
      n = mentioned[0]!;
    if (n === null && x.gone && x.part === null && !figs.length) {
      sure = 2;
      return closeMany({ ...x, which: 'all' });
    }
    if (n === null) n = x.when?.coin ?? x.exits.find((e) => e.when && e.when.coin !== null)?.when?.coin ?? null;
    if (n === null) {
      // The one market the sentence is about, though this part doesn't name it again.
      const rest = [...new Set([...mentioned.map(baseOf), ...names])];
      const said = mentioned.length
        ? mentioned.at(-1)!
        : (frames
            .slice(0, at)
            .map((y) => coinOf(y) ?? y.orders?.coin)
            .findLast(some) ?? null);
      if (rest.length === 1 && said !== null) n = said;
      else if (at > 0 && frames[at - 1] && coinOf(frames[at - 1]!) !== null && !openings) n = coinOf(frames[at - 1]!);
    }
    const last = at > 0 ? frames[at - 1]! : null;
    if (n === null && last?.orders && openings) {
      const w = wants.at(-1),
        d = w?.is === 'order' ? w.said.draft : null,
        id = d && d.do === 'cancel' && 'market' in d ? d.market : null,
        ids = id ? [id] : [...new Set(s.orders.map((y) => y.market))];
      if (ids.length === 1) n = indexOf(ids[0]!);
    }
    const has = act !== null && (!weak || money);
    if (n === null) {
      if (x.cant === 'vague' && (money || act !== null)) {
        sure = 2;
        return ask('Which market?');
      }
      if (foreign && act !== null) {
        sure = 2;
        return ask('How much is that in dollars?');
      }
      if ((x.stop || x.target || x.exits.length) && !(openings && !weak && money)) {
        sure = 2;
        const one = only() ?? priced(x);
        if (!one) return ask('On which trade?', ...s.pos.slice(0, 4).map((p) => `${nameOf(p.market)} ${x.stop ? 'stop' : 'target'} `));
        return guard(x, one.market);
      }
      if (act !== null && LEAVING.has(act) && !weak) {
        sure = 2;
        const one = only();
        if (one) return leave(x, one.market);
        return ask('Which one?', ...s.pos.slice(0, 4).map((p) => `close ${nameOf(p.market)}`));
      }
      if (act === 'flip' || act === 'margin' || (x.lev !== null && !money && !(openings && !weak))) {
        sure = 2;
        return ask('On which trade?', ...s.pos.slice(0, 4).map((p) => nameOf(p.market)));
      }
      if (x.cant === 'last') {
        sure = 2;
        return ask('Which market, and how much?');
      }
      if (act !== null && !weak) {
        sure = 2;
        // "Buy $500, no stop" beside a chart.
        const m =
          openings && how.here && money && frames.length === 1 && !x.held.length && x.words.every((w) => QUIET.test(w))
            ? look.market(how.here)
            : undefined;
        if (m) return order({ ...x, coins: [indexOf(m.id)] }, at0);
        return ask('Which market?');
      }
      if (act !== null && typeof x.part === 'number' && !money && frames.length === 1 && x.words.filter((w) => !QUIET.test(w)).length < 3) {
        sure = 1;
        return ask('Of which trade?', ...s.pos.slice(0, 4).map((p) => `close half of ${nameOf(p.market)}`));
      }
      if (
        act !== null &&
        money &&
        frames.length === 1 &&
        (x.words.length < 5 || x.words.some((w) => /^(?:coin|stock|one|thing|token|aktie|crypto|krypto)$/.test(w)))
      ) {
        sure = 1;
        return ask('Which market?');
      }
      return;
    }
    // ---- which market
    const not = x.nots.flatMap((i) => coins[i]!.ms.map((m) => m.base)),
      of = (b: string): boolean =>
        (b === 'CL' ? /american|amerika|us|wti|texas/ : b === 'BRENTOIL' ? /brent|nordsee|sea|european/ : /^$/).test(x.words.join(' ')),
      ms0 = coins[n]!.ms.filter((m) => !not.includes(m.base)),
      ms1 = ms0.some((m) => of(m.base)) ? ms0.filter((m) => of(m.base)) : ms0,
      ms = ms1.length ? ms1 : coins[n]!.ms,
      bases = [...new Set(ms.map((m) => m.base))];
    let base = bases[0]!;
    if (bases.length > 1) {
      const mine = bases.filter((b) => s.pos.some((p) => look.market(p.market)?.base === b));
      if (mine.length === 1 && !openings) base = mine[0]!;
      else if (has || x.stop || x.target || x.tell || money) {
        sure = 2;
        return ask(
          `Which one: ${bases.map((b) => ms.find((m) => m.base === b)!.name ?? b).join(' or ')}?`,
          ...bases.map((b) =>
            replaced(
              n!,
              ms.find((m) => m.base === b)!,
            ),
          ),
        );
      }
    }
    const mine = ms.filter((m) => m.base === base),
      perps = mine.filter((m) => m.kind === 'perp'),
      perp = perps.find((m) => posOf(s, m.id)) ?? perps.find((m) => !m.id.includes(':')) ?? perps[0] ?? null,
      spot = mine.find((m) => m.kind === 'spot') ?? null,
      pos = perp ? posOf(s, perp.id) : undefined,
      owned = s.coins.find((c) => mine.some((m) => m.id === c.market && m.kind === 'spot')),
      any = perp ?? spot;
    if (!any) return;
    // "Close btc and eth", said without the "and".
    const more0 = [...x.coins, ...x.held.flatMap((h) => (h.coin === null ? [] : [h.coin]))].filter(
      (i, k, list) => !same(i, n!) && list.findIndex((j) => same(i, j)) === k,
    );
    if (more0.length > 0 && act !== null && !weak) {
      if (
        LEAVING.has(act) &&
        !money &&
        x.part === null &&
        x.left === null &&
        !x.stop &&
        !x.target &&
        !x.limit &&
        !x.when &&
        !x.odd &&
        !x.nots.length
      ) {
        for (const i of [n, ...more0]) order({ ...x, coins: [i], held: x.held.filter((h) => h.coin !== null && same(h.coin, i)) }, at0);
        return;
      }
      sure = 2;
      return ask('Which one, and how much of each?');
    }
    const heldSure = x.held.some((h) => h.sure),
      exits0 = x.stop !== null || x.target !== null || x.exits.length > 0;
    // "Top up my sol so it doesn't get liquidated", "Margin bei SOL aufstocken".
    if (
      pos &&
      (x.safe || x.words.some((w) => /^(?:margin|marge|sicherheit(?:en)?|collateral)$/.test(w))) &&
      (act === 'add' || x.more || (x.safe && weak))
    ) {
      act = 'margin';
      x.way ??= 'in';
    }

    if ((x.or && at > 0 && openings) || (act !== null && LEAVING.has(act) && (x.or || frames[at - 1]?.or))) {
      wants.length = 0;
      sure = 2;
      return ask('Which of them?');
    }
    // "Take profit on btc, a third": that part now. With a price it is a target.
    // "Take my profit on solana": the trade ends there.
    if (
      x.target?.take &&
      x.target.at === null &&
      !x.limit &&
      !x.stop &&
      !x.when &&
      !x.exits.length &&
      x.part === null &&
      !figs.length &&
      x.lev === null &&
      pos &&
      (pos.profit ?? ZERO) > ZERO &&
      / (?:take|taking|book|bank|lock in|cash in|nimm|nehm\w*|realisier\w*)(?: (?:the|my|mein\w*|den|die|mal|bitte))* (?:profits?|gewinne?|takeprofit)(?= )| (?:profits?|gewinne?|takeprofit) (?:[^ ,.]+ ){0,4}(?:mitnehmen|mitnahme|nehmen|sichern|einsacken|realisieren|raus|mit)(?= )/.test(
        taken.text,
      ) &&
      !/ (?:some|a bit|a little|etwas|bisschen|teil|paar|partial|bissl|set|setz\w*|put|add|leg\w*|at|bei|a|an) (?:of |the |my |mein\w* |den |die )*(?:profits?|gewinne?|take ?profit)(?= )/.test(
        taken.text,
      )
    ) {
      sure = 2;
      return leave({ ...x, act: 'close', target: null }, perp!.id);
    }
    if (
      x.target?.take &&
      x.target.at === null &&
      (!x.limit || (x.part !== null && x.part !== 'all')) &&
      (act === null || weak || LEAVING.has(act))
    ) {
      sure = 2;
      if (!pos && !owned) return ask(lacks(`No ${base} trade is open.`));
      if (x.part === null && !figs.length)
        return ask(
          `Take profit on ${base} at which price, or how much of it now?`,
          `close half of ${base.toLowerCase()}`,
          `${base.toLowerCase()} target `,
        );
      return leave({ ...x, act: 'close', target: null }, pos ? perp!.id : spot!.id);
    }
    if (foreign && (act !== null || x.held.length === 0) && (has || figs.length > 0)) {
      if (act === null && x.words.filter((w) => !QUIET.test(w) && !harmless(w)).length > 1) return;
      sure = 2;
      return ask('How much is that in dollars?');
    }
    // "Close my btc short", and it is a long.
    const wrong = pos
      ? x.held.find((h) => h.side !== null && (h.side === 'long') !== (pos.dir === 1) && (h.coin === null || same(h.coin, n!)))
      : undefined;
    if (wrong && !(act !== null && OPENING.has(act) && !weak)) {
      sure = 2;
      return ask(`You have no ${base} ${wrong.side}. Your position is a ${pos!.dir === 1 ? 'long' : 'short'}.`);
    }
    if (x.odd && (act !== null || exits0)) {
      sure = 2;
      return ask('I’m not sure I got that right. Say it once more, shorter.');
    }
    if (x.twice) {
      sure = 2;
      return ask('There are two numbers for the same thing. Which one counts?');
    }
    if (x.cant === 'trail' && (x.stop || x.target) && pos) {
      sure = 2;
      return ask(`A stop that follows the price isn’t possible here. Where should the stop of ${base} go?`);
    }
    if (((x.cant === 'later' && !weak) || x.cant === 'repeat') && act !== null) {
      sure = 2;
      return ask(
        x.cant === 'later' ? 'An order can wait for a price here, not for a time.' : 'An order that repeats itself isn’t possible here.',
      );
    }

    // ---- a trade that is there
    if (act === 'flip') {
      sure = 2;
      if (!pos) return ask(lacks(`No ${base} trade is open.`));
      // It turns round as it is. What else was said would be lost.
      if (exits0 || money || x.risk !== null || x.lev !== null || x.limit || x.when || (x.part !== null && x.part !== 'all'))
        return ask(
          'A flip goes on its own: the same size, the other way. The stop for the new side comes after it.',
          `flip ${base.toLowerCase()}`,
        );
      return line(`flip ${perp!.id}`, (d) => d.do === 'flip' && d.market === perp!.id);
    }
    if (act === 'margin') {
      sure = 2;
      if (!pos) return ask(lacks(`No ${base} trade is open.`));
      if (exits0 && !x.exits.length && figs.length + (x.size ? 1 : 0) === 1 && [x.stop, x.target].every((l) => !l || l.at !== null)) {
        order({ ...x, stop: null, target: null }, at0);
        return guard({ ...x, act: null, weak: false, way: null, size: null, bare: [], more: false, safe: false }, perp!.id);
      }
      if (exits0 || figs.length + (x.size ? 1 : 0) > 1)
        return ask('One thing at a time: the margin, or the stop?', `${base.toLowerCase()} stop `);
      const m = x.size ? x.size.fig : figs.find((b) => b.is === 'D' || b.is === 'N')?.i;
      if (m === undefined) return ask(`How much margin for ${base}?`, `add $100 margin to ${base.toLowerCase()}`);
      const amount = text(value(m));
      return x.way === 'out'
        ? line(
            `remove $${amount} margin from ${perp!.id}`,
            (d) => d.do === 'margin' && d.market === perp!.id && d.change !== 'add' && same2(d.amount, amount),
          )
        : line(
            `add $${amount} margin to ${perp!.id}`,
            (d) => d.do === 'margin' && d.market === perp!.id && d.change === 'add' && same2(d.amount, amount),
          );
    }
    if (act === 'double') {
      sure = 2;
      if (!pos)
        return owned && spot
          ? opened({ ...x, act: 'buy' }, spot, 'long', { coins: owned.amount })
          : ask(lacks(`No ${base} trade is open.`));
      return opened(x, perp!, pos.dir === 1 ? 'long' : 'short', { coins: pos.size });
    }
    // "Can you put a stop on the sol thing … sixty-six": the number is where it goes.
    const open0 = [x.stop, x.target].find((l) => l && l.at === null);
    if (open0 && pos && (act === null || weak) && !x.size && figs.length === 1 && !(x.stop && x.target)) {
      const b = figs[0]!,
        p = look.mark(perp!.id);
      if (b.is === 'C' || (p !== null && (b.is === 'N' || heldSure) && priceAt(b.i, perp!, p / 2n, p * 2n) !== null)) {
        sure = 2;
        const l = { ...open0, at: { fig: b.i } };
        return guard({ ...x, bare: [], stop: x.stop ? l : null, target: x.target ? l : null }, perp!.id);
      }
    }
    const wish = act !== null && !weak;
    const exits = x.stop !== null || x.target !== null || x.exits.length > 0;
    // "Hype auf 3x, und stop auf 64": two things about the trade that is there.
    if (
      typeof x.lev === 'number' &&
      !money &&
      exits &&
      !x.exits.length &&
      pos &&
      [x.stop, x.target].every((l) => !l || l.at !== null) &&
      x.risk === null &&
      !x.limit &&
      !x.when &&
      x.part === null &&
      (heldSure || act === 'leverage' || act === null) &&
      !(wish && openings)
    ) {
      sure = 2;
      order({ ...x, act: 'leverage', weak: false, stop: null, target: null }, at0);
      return guard({ ...x, act: null, lev: null }, perp!.id);
    }
    // "Set leverage on my sol to 3x", "mach das btc ding mit 10x".
    if (x.lev !== null && !money && !exits && pos && (heldSure || act === null || weak) && x.side === null && !(wish && openings)) {
      sure = 2;
      if (x.lev === 'most') return ask(`How many times? ${base} goes up to ${perp!.maxLeverage ?? '?'}×.`);
      const lev = text(value(x.lev));
      return line(`${perp!.id} ${lev}x`, (d) => d.do === 'leverage' && d.market === perp!.id && same2(d.leverage, lev));
    }
    if (act !== null && LEAVING.has(act) && !weak) {
      sure = 2;
      // "Cover my sol and put 10 % of my free cash into bitcoin": that part buys.
      if (x.size?.free) return order({ ...x, act: 'buy', weak: false }, at0);
      // Somebody who names an amount of what they don't hold wants to be short.
      if (act === 'sell' && !pos && !owned && (s.unread || s.old || s.coinsUnread)) return ask(lacks('Checking what you have open.'));
      if (act === 'sell' && !pos && !owned && money && perp && !heldSure && x.part === null)
        return opened({ ...x, act: 'short' }, perp, 'short');
      if (act === 'sell' && !pos && !owned)
        return s.unread || s.old || s.coinsUnread
          ? ask(lacks('Checking what you have open.'))
          : ask(`You hold no ${base}. Do you want to short it?`, `short ${base.toLowerCase()} `);
      if (!pos && (!owned || (act === 'close' && x.held.some((h) => h.side !== null)))) return ask(lacks(`No ${base} trade is open.`));
      if (act === 'sell' && pos && pos.dir === -1 && !owned && !heldSure && x.part === null && money)
        return ask(
          `You are short ${base} already. Close that, or short more?`,
          `close ${base.toLowerCase()}`,
          `add to ${base.toLowerCase()} `,
        );
      return leave(x, pos ? perp!.id : spot!.id);
    }
    // "My link up for sale at 8.50", "sell them when they are at nine".
    const e0 = x.exits.length === 1 ? x.exits[0]! : null,
      sale = e0?.at ?? (e0?.when && !e0.when.by && e0.when.way !== 'down' && e0.when.coin === null ? e0.when.fig : undefined);
    if (!pos && owned && spot && sale !== undefined && !x.stop && !x.target && !(wish && openings) && !x.limit) {
      sure = 2;
      return leave({ ...x, act: 'close', exits: [], limit: { fig: sale, edge: false, money: false } }, spot.id);
    }
    // "Solana short, stop at 64, target 52": the one that is open, by its name.
    if (
      x.stop &&
      x.target &&
      !money &&
      pos &&
      x.side !== null &&
      (x.side === 'long') === (pos.dir === 1) &&
      (act === null || act === x.side) &&
      x.lev === null &&
      x.risk === null &&
      !x.limit &&
      !x.when &&
      patterned(`^ ?(?:(?:my|the|mein\\w*|der|den|beim|for|fuer|on|and|und|,) )*M\\d+ (?:long|short)(?: (?:trade|position))? ,`).test(
        line0(),
      )
    ) {
      sure = 2;
      return guard({ ...x, act: null, side: null }, perp!.id);
    }
    // "Make sure I don't lose more than 100 on btc", and btc is open.
    if (
      pos &&
      (act === null || weak) &&
      x.risk !== null &&
      figures[x.risk]!.is !== 'C' &&
      !money &&
      !exits0 &&
      x.side === null &&
      x.lev === null &&
      !x.limit &&
      !x.when &&
      / (?:max loss|max verlust|hoechstens|lose|losing|verlier\w*|verlust|loss) /.test(line0())
    ) {
      sure = 2;
      return guard(x, perp!.id);
    }
    // A stop, a target or a way out for what is open, and no amount beside it.
    if (exits && !money && !(wish && openings) && x.side === null) {
      sure = 2;
      if (pos) return guard(x, perp!.id);
      if (
        owned &&
        spot &&
        x.target &&
        !x.stop &&
        levelFig(x.target) !== undefined &&
        (figures[levelFig(x.target)!]!.is === 'C' || x.limit || x.part !== null)
      )
        return ask(`At which price should your ${base} be sold?`, `sell ${base.toLowerCase()} at `);
      if (owned && spot && x.target && !x.stop && levelFig(x.target) !== undefined)
        return leave({ ...x, act: 'close', limit: { fig: levelFig(x.target)!, edge: false, money: false }, target: null }, spot.id);
      const side = x.held.find((h) => h.side !== null)?.side;
      // "For the nasdaq short a stop at 28,100, and I'm good losing 50 on it": it isn't open yet.
      if (!owned && side && x.risk !== null && act === null && perp && !s.unread && !s.old)
        return opened({ ...x, held: [], side }, perp, side);
      return ask(lacks(`No ${base} trade is open.`));
    }
    // "Stop at 7 on 2 link": of the trade that is there, and a stop covers all of it.
    if (act === null && exits && money && x.last === 'size' && x.side === null && !x.more) {
      sure = 2;
      if (!pos)
        return ask(`No ${base} trade is open. Do you want a new one?`, `long ${base.toLowerCase()} `, `short ${base.toLowerCase()} `);
      return ask(
        `A stop or a target covers your whole ${base} ${pos.dir === 1 ? 'long' : 'short'}, not a part of it.`,
        `${base.toLowerCase()} stop `,
      );
    }
    // ---- a new one
    const amount = money || x.risk !== null || x.part !== null;
    if (act === null && x.side === null) {
      const h = x.held.find((y) => y.side !== null && y.coin === null);
      if (h) x.side = h.side;
    }
    // "Tesla is going lower, 300 on that": on what they think.
    const bets =
      money &&
      (/ (?:drauf|darauf|rein|on (?:it|that|this))(?= )/.test(line0()) || !onlyFacts) &&
      new Set(thinks).size === 1 &&
      !/ (?:buy|kauf\w*) /.test(line0());
    if (act === null || weak) {
      // "200 on nvda", "get some eth": an amount beside a market, or a wish with its verb.
      if (
        !money &&
        x.risk === null &&
        x.part === null &&
        !(x.lev !== null && x.side !== null) &&
        !(act === 'buy' && x.limit && / (?:rein|in|einsteigen|einstieg|enter|kauf\w*|buy|get|hol\w*)(?= )/.test(line0()))
      ) {
        // "… and put the money in ether": what comes out of the one before, and nobody knows yet how much.
        if (!(
          act !== null &&
          at > 0 &&
          LEAVING.has(frames[at - 1]!.act ?? 'buy') &&
          x.words.some((w) => /^(?:geld|money|it|that|cash|proceeds|erloes|rest|kohle|das)$/.test(w))
        ))
          return;
      }
      if (act === null) {
        if (x.part !== null && (pos || owned) && !money && x.words.filter((w) => !QUIET.test(w)).length < 3) {
          sure = 2;
          return ask(`What should happen with that part of ${base}?`, `close half of ${base.toLowerCase()}`);
        }
        const beside =
          bets ||
          figs.some((b) => /^(?:M|on|in|into|auf|of|for|fuer|worth|Z)$/.test(b.after) || /^(?:M|Z|for|fuer|with|mit)$/.test(b.before)) ||
          x.size !== null ||
          x.risk !== null ||
          (frames.length === 1 &&
            / (?:in|into|on|auf|nach) (?:the |den |die |das )?M\d+ ,? ?(?:for |fuer |about |etwa |so )?[ND]\d/.test(line0()));
        if ((!beside && !x.lev && x.side === null && !x.more) || (!x.more && x.words.filter((w) => !QUIET.test(w)).length > 3)) return;
        if (heldSure && !x.more) {
          sure = 2;
          // "My eth mustn't lose more than 60 dollars."
          if (pos && x.risk !== null && figures[x.risk]!.is !== 'C' && !x.exits.length && !x.stop) return guard(x, perp!.id);
          return ask(`What should happen with ${base}?`);
        }
      }
      sure = sure || 1;
    }
    if (act !== null && !weak) sure = 2;
    if (x.question && x.act !== null && !amount && !x.soft) return;
    if (x.soft && !amount && !x.stop && !x.target) return;
    const more =
      act === 'add' ||
      (x.more &&
        !!pos &&
        !x.own &&
        !(pos.dir === -1 && !heldSure && (act === 'buy' || act === null)) &&
        (heldSure || act === 'buy' || act === null || weak) &&
        x.side === null);
    if (more && (pos || owned)) {
      const long = x.side ?? (pos ? (pos.dir === 1 ? 'long' : 'short') : 'long');
      if (pos && x.side !== null && (x.side === 'long') !== (pos.dir === 1)) return opened(x, perp!, x.side);
      return pos ? opened(x, perp!, long) : opened(x, spot!, 'long');
    }
    if (x.part !== null && !money && typeof x.part === 'number') {
      // "Half my eth": half of it what?
      if ((pos || owned) && (weak || heldSure || act === null)) {
        sure = 2;
        return ask(`What should happen with that part of ${base}?`, `close half of ${base.toLowerCase()}`);
      }
      // "Half a bitcoin".
      return opened(x, x.side || !spot || !how.owns ? (perp ?? spot!) : spot, x.side ?? 'long', { coins: value(x.part) });
    }
    if ((act === null || weak) && x.side === null && bets) x.side = thinks[0] === 'down' ? 'short' : 'long';
    if ((act === null || weak || (act === 'buy' && !onlyFacts)) && x.side === null && thinks.includes('down') && !thinks.includes('up')) {
      sure = 2;
      return ask(`Is ${base} going down, so short it? Or buy it?`, `short ${base.toLowerCase()} `, `long ${base.toLowerCase()} `);
    }
    const once = x.lev !== null && x.lev !== 'most' && value(x.lev) === ONE;
    const future = x.side !== null || (x.lev !== null && !once) || x.risk !== null || exits;
    const m = x.own && spot ? spot : !future && spot && how.owns ? spot : (perp ?? spot!);
    // "Buy" on the desk, where both stand side by side: the future, or the coin itself?
    return opened(x, m, x.side ?? 'long', undefined, !how.owns && !future && act === 'buy' && !weak && m === perp ? spot : null);
  }

  /** A market as one that was named. */
  function indexOf(id: MarketId): number {
    const at = coins.findIndex((c) => c.ms.some((m) => m.id === id));
    if (at >= 0) return at;
    const base = look.market(id)?.base;
    return coins.push({ said: base ?? id, ms: all.filter((m) => m.base === base) }) - 1;
  }

  // ---- how it is said to the strict reader
  function line(said: string, check: (d: Draft) => boolean, open?: Open, some1 = false): void {
    let r = how.strict(said);
    // Both readers have to come to the same order.
    // "Some btc": what is missing is how much.
    if (some1 && open && !open.usd && !open.coins && !open.share && !open.risk && !r.draft)
      r = { ...r, problems: [{ field: 'size', words: 'How much exactly?', weight: 'stops' }] };
    if (r.draft && !check(r.draft)) return ask('I’m not sure I got that right. Say it once more, shorter.');
    if (open && !r.draft && (open.share || (open.risk && 'share' in open.risk))) {
      // "Half of my free money", without a stop: the same sum as with one, in dollars, for the form that asks for it.
      const d = how.strict(`${said} no stop`).draft,
        size = d?.do === 'open' ? d.size : null,
        { share: _, risk: __, ...rest } = open;
      if (size)
        open = {
          ...rest,
          ...(size.in === 'quote' ? { usd: size.amount } : size.in === 'base' ? { coins: size.amount } : { risk: { usd: size.amount } }),
        };
    }
    wants.push({ is: 'order', line: said, said: r, ...(open ? { open } : {}) });
  }
  function nameOf(id: MarketId): string {
    return (look.market(id)?.base ?? id).toLowerCase();
  }
  function only(): Pos | null {
    return s.pos.length === 1 ? s.pos[0]! : null;
  }
  /** "Move my take profit to 54k": the one trade whose price is near that. Null: none, or another one costs about as much. */
  function priced(x: Frame): Pos | null {
    const figs = [levelFig(x.stop), levelFig(x.target)].filter(some);
    if (!figs.length || figs.some((i) => (figures[i]!.is !== 'N' && figures[i]!.is !== 'D') || x.stop?.at === 'entry')) return null;
    if ([x.stop, x.target].some((l) => l !== null && l.at !== null && typeof l.at === 'object' && (l.at.off || l.at.rel))) return null;
    const side = x.held.find((h) => h.side !== null)?.side ?? null,
      within = (p: Pos, by: bigint): boolean => {
        const m = look.mark(p.market);
        return (
          m !== null && figs.every((i) => [value(i), value(i) * 1000n, ...figures[i]!.or].some((v) => v * by > m * 10n && v * 10n < m * by))
        );
      },
      wide = s.pos.filter((p) => within(p, 22n)),
      one = wide.length === 1 && within(wide[0]!, 13n) ? wide[0]! : null;
    return one && (side === null || (one.dir === 1) === (side === 'long')) ? one : null;
  }
  function levelFig(l: Level | null): number | undefined {
    return l && l.at !== null && typeof l.at === 'object' ? l.at.fig : undefined;
  }
  /** The sentence once more, with the market said so that only one is meant. */
  function replaced(n: number, m: Market): string {
    void n;
    return m.name ?? m.base;
  }
  /** A price as it was meant: 1,550 or 15.50, 48 for 48,000, or a coin that is counted in thousands. Null: none of its readings lies there. */
  function priceAt(i: number, m: Market, low: Amount, high: Amount): Amount | null {
    const g = figures[i]!,
      p = look.mark(m.id) ?? ZERO,
      ways = [
        g.v,
        ...g.or,
        ...(/^k[A-Z]/.test(m.base) ? [g.v * 1000n] : []),
        ...(g.is === 'N' && g.v * 100n < p && g.v * 3000n > p && g.v * 1000n < p * 3n ? [g.v * 1000n] : []),
      ];
    return ways.find((v) => v > low && v < high) ?? null;
  }
  /** Where a stop or a target goes, as a price. */
  function levelPrice(
    l: Level,
    what: 'stop' | 'target',
    m: Market,
    side: Side,
    from: Amount,
  ): Dec | 'none' | 'entry' | { r: Dec } | { ask: string } {
    if (l.at === 'none' || l.at === 'entry') return l.at;
    if (l.at !== null && figures[l.at.fig]!.v <= ZERO) return { ask: 'Enter a distance above zero.' };
    if (l.at === null) return { ask: what === 'stop' ? 'Where should the stop go?' : 'Where should the target go?' };
    const g = figures[l.at.fig]!,
      up = (side === 'long') === (what === 'target');
    if (g.is === 'R') return { r: text(g.v) };
    // "With a 1,500 dollar stop" is where, "with a 50 dollar stop" is how far.
    const there = l.at.off && l.at.or === 'price' && g.is !== 'C' && g.v * 2n > from;
    if (g.is === 'C' || (l.at.off && !there)) {
      const far = g.is === 'C' ? mul(from, g.v / 100n) : g.v,
        price = toStep(m, up ? from + far : from - far);
      return price > ZERO ? text(price) : { ask: 'That far the price can’t fall.' };
    }
    const v = priceAt(l.at.fig, m, up ? from : from / 20n, up ? from * 20n : from);
    // "If it climbs ten percent take the money, and if it's five down call it quits": percent, both.
    const each = g.is === 'N' && g.v <= 50n * ONE && figures.some((x) => x.is === 'C');
    if (v === null && each) return text(toStep(m, up ? from + mul(from, g.v / 100n) : from - mul(from, g.v / 100n)));
    if (v !== null && what === 'stop' && (v * 3n < from || v > from * 3n))
      return each
        ? text(toStep(m, up ? from + mul(from, g.v / 100n) : from - mul(from, g.v / 100n)))
        : { ask: `${text(g.v)} is far from the price of ${m.base}. Where should the stop go?` };
    // On the wrong side, or no price of this market: the strict reader says what is wrong with it.
    return v === null ? { ask: `${text(g.v)} can’t be the ${what} of a ${side} on ${m.base} at ${text(toStep(m, from))}.` } : text(v);
  }
  /** The price of a "when". */
  function whenPrice(w: When, m: Market): { price: Amount; way: 'up' | 'down' } | { ask: string } {
    const p = look.mark(m.id);
    if (p === null) return { ask: `No price for ${m.base} yet.` };
    if (w.by) {
      if (!w.way) return { ask: 'Up or down?' };
      const far = figures[w.fig]!.is === 'C' ? mul(p, value(w.fig) / 100n) : value(w.fig),
        price = toStep(m, w.way === 'up' ? p + far : p - far);
      return price > ZERO ? { price, way: w.way } : { ask: 'That far the price can’t fall.' };
    }
    if (w.near) return nearly2(w, m, p);
    const v = priceAt(w.fig, m, p / 5n, p * 5n);
    if (v === null) return { ask: `${text(value(w.fig))} is far from the price of ${m.base}. Which price?` };
    const way = v > p ? 'up' : 'down';
    // "Falls to 50,000" while it stands at 49,000.
    if (w.way && w.way !== way) return { ask: `${m.base} is ${w.way === 'up' ? 'above' : 'below'} ${text(v)} already.` };
    return { price: v, way };
  }

  /** "At 8 % profit" is up for a long and down for a short. */
  function goesOf(w: When, side: Side): 'up' | 'down' | null {
    return w.made ? ((w.made === 'won') === (side === 'long') ? 'up' : 'down') : w.way;
  }
  /** "A stop on eth, so I lose 50 dollars at most": the money says where it goes. */
  function pursed(x: Frame): Frame {
    // "Bei 3500 ist Stopp", "bei 405 zieh ich die Reißleine".
    if (x.stop?.at === null && !x.stop.trail && x.limit && !x.limit.um && !x.exits.length)
      x = { ...x, stop: { ...x.stop, at: { fig: x.limit.fig } }, limit: null };
    const said = (made: 'won' | 'lost'): boolean => x.exits.some((e) => e.when?.purse && e.when.made === made);
    return {
      ...x,
      stop: x.stop?.at === null && !x.stop.trail && said('lost') ? null : x.stop,
      target: x.target?.at === null && said('won') ? null : x.target,
    };
  }
  /** The price at which so much money is made or lost. Rounded in the person's favour: never a larger loss, never a smaller gain than they said. */
  function pursePrice(w: When, m: Market, side: Side, from: Amount, size: Amount): Amount | null {
    const up = (w.made === 'won') === (side === 'long'),
      far = div(value(w.fig), size),
      price = up ? from + far : from - far;
    if (far <= ZERO || price <= ZERO) return null;
    const near = toStep(m, price),
      step = parse(m.priceStep(text(price)));
    return side === 'long' ? (near < price ? near + step : near) : near > price ? near - step : near;
  }
  /** "If it's down 30 dollars": on the trade when the price moves that far in a minute, on the price when the trade is too small for it. */
  function purseIs(w: When, from: Amount, size: Amount): boolean | null {
    if (w.purse !== 'maybe') return w.purse === true;
    const v = value(w.fig);
    if (v * 200n < from) return true;
    return v >= mul(size, from) ? false : null;
  }
  /** "If it drops 45,000" is where to, "drops 2,000 dollars" is how far, and "drops 20" could be dollars or percent. */
  function nearly2(w: When, m: Market, from: Amount): { price: Amount; way: 'up' | 'down' } | { ask: string } {
    const to = priceAt(w.fig, m, (from * 6n) / 10n, (from * 14n) / 10n),
      v = value(w.fig);
    if (to !== null && (w.way === null || to > from === (w.way === 'up'))) return { price: to, way: to > from ? 'up' : 'down' };
    if (figures[w.fig]!.is !== 'D' || !w.way || (w.way === 'down' && v * 2n > from))
      return { ask: `${text(v)} dollars, or ${text(v)} percent?` };
    const price = toStep(m, w.way === 'up' ? from + v : from - v);
    return { price, way: w.way };
  }

  // ---- a new trade, or a coin
  function opened(x: Frame, m: Market, side: Side, given?: { coins: Amount }, either: Market | null = null): void {
    x = pursed(x);
    const p = look.mark(m.id);
    if (p === null) return ask(`No price for ${m.base} yet.`);
    // Whatever was said has to go somewhere. What an order can't hold is a question, and never dropped.
    if (x.which !== null || x.but.length || x.orders || ((typeof x.part === 'number' || x.part === 'rest') && !given))
      return ask('I’m not sure I got that right. Say it once more, shorter.');
    if (x.limit?.um && !x.size && !x.bare.length && x.risk === null && !given)
      x = { ...x, bare: [{ i: x.limit.fig, is: 'D', before: '', after: '' }], limit: null };
    const o: { -readonly [K in keyof Open]: Open[K] } = { market: m.id, side };
    // ---- the price it waits for
    let from = p,
      wait: { coin: Market; price: Amount; way: 'up' | 'down' } | null = null,
      leftover: { fig: number; money: boolean } | null = null;
    if (x.limit && !(x.limit.fig in figures && figures[x.limit.fig]!.is === 'C')) {
      const v = priceAt(x.limit.fig, m, p / 4n, p * 4n);
      if (v !== null) from = v;
      else leftover = x.limit;
    }
    if (x.when) {
      const about = x.when.coin === null ? null : coins[x.when.coin]!.ms,
        here = about === null || about.some((y) => y.base === m.base);
      const on = here ? m : (about!.find((y) => y.kind === 'perp') ?? about![0]!);
      const w = whenPrice(x.when, on);
      if ('ask' in w) return ask(w.ask);
      if (here && (w.way === 'down') === (side === 'long')) from = w.price;
      else wait = { coin: on, ...w };
    } else if (
      from !== p &&
      x.limit &&
      from > p === (side === 'long') &&
      !(x.limit.edge && /above|over|ueber|oberhalb/.test(line0()) === false)
    ) {
      // "Long sui at 0.62" while it costs 0.57: it waits until the price has risen there.
      wait = { coin: m, price: from, way: from > p ? 'up' : 'down' };
    }
    const start = wait && wait.coin.id === m.id ? wait.price : from;
    // ---- how much
    const free = x.size?.free ?? false,
      sizes = [...(x.size ? [{ i: x.size.fig, is: figures[x.size.fig]!.is, before: '', after: '' }] : []), ...x.bare].filter(
        (b) => b.is !== 'T' && b.is !== 'X' && b.is !== 'R',
      );
    const put = (v: Partial<Open>): void => void Object.assign(o, v);
    if (given) put({ coins: text(given.coins) });
    else if (x.risk !== null) {
      // "Risk 200 risk 500", "500 of eth, risk 2 %": one of them would be lost.
      // "500 of eth, max loss 20 dollars": the stop goes where it has lost that.
      if (sizes.length && figures[x.risk]!.is !== 'C' && !x.stop && !x.exits.some((e) => !e.when || e.when.made !== 'won'))
        return opened(
          { ...x, risk: null, exits: [...x.exits, { when: { coin: null, fig: x.risk, way: null, by: true, made: 'lost', purse: true } }] },
          m,
          side,
          given,
          either,
        );
      if (sizes.length) return ask('How large, or how much to risk? One order takes one of them.');
      const g = figures[x.risk]!;
      put({ risk: g.is === 'C' ? { share: text(g.v / 100n) } : { usd: text(g.v) } });
    } else {
      const left = [...sizes];
      // One of two bare numbers can be the price: "bid eth 1540 for 0.75".
      if (left.length === 2 && from === p && !wait) {
        const k = left.findIndex(
          (b) => b.is === 'N' && priceAt(b.i, m, (p * 8n) / 10n, (p * 12n) / 10n) !== null && b.before !== 'for' && b.before !== 'fuer',
        );
        if (k >= 0 && (side === 'long') === priceAt(left[k]!.i, m, (p * 8n) / 10n, (p * 12n) / 10n)! < p) {
          from = priceAt(left[k]!.i, m, (p * 8n) / 10n, (p * 12n) / 10n)!;
          left.splice(k, 1);
        }
      }
      if (leftover && !left.length) left.push({ i: leftover.fig, is: 'D', before: '', after: '' });
      else if (leftover) return ask(`${text(value(leftover.fig))} is far from the price of ${m.base}. Which price?`);
      if (left.length > 1) return ask('How much should it be? There are two amounts.');
      const b = left[0];
      if (b && b.before === 'minus') return ask('Enter a size above zero.');
      // "3 reasons to buy eth", "long btc 45200": no amount, or a price.
      if (b && b.is === 'N' && /^[a-z]/.test(b.after) && !SPLITS.test(b.after) && !QUIET.test(b.after) && !COUNTED.test(b.after))
        return ask('I’m not sure I got that right. Say it once more, shorter.');
      if (
        b &&
        b.is === 'N' &&
        from === p &&
        !wait &&
        !/^(?:for|fuer|mit|with|worth|um)$/.test(b.before) &&
        b.after !== 'M' &&
        !COUNTED.test(b.after)
      ) {
        const v = value(b.i),
          // "200" and "3,000" are amounts people say. "1,485" is a price.
          even = /^\d0*$/.test(text(v));
        if (!even && v * 10n > p * 9n && v * 10n < p * 11n) return ask(`$${text(v)}, or at a price of ${text(v)}?`);
      }
      if (b) {
        const v = value(b.i);
        if (b.is === 'D') put({ usd: text(v) });
        else if (b.is === 'S') put(free ? { share: text(v) } : { coins: text(v) });
        else if (b.is === 'C') {
          if (!free) return ask(`${text(v)} % of what?`, `${text(v)}% of my free money`);
          put({ share: text(v / 100n) });
        } else {
          const c = counted(b, v, m, p, start);
          if ('ask' in c) return ask(c.ask, ...c.next);
          put(c);
        }
      } else if (free && x.size) put({ share: text(value(x.size.fig)) });
    }
    if (o.risk === undefined && free && o.share === undefined && x.size) put({ share: text(value(x.size.fig)) });
    // "200 margin at 5x" is a trade of 1,000.
    if (x.size?.own) {
      if (x.lev === null || x.lev === 'most' || !o.usd) return ask('How many times? For example 5×.');
      put({ usd: text(mul(parse(o.usd), value(x.lev))) });
    }
    // ---- how many times
    if (x.lev !== null) {
      if (x.lev === 'most') put({ lever: String(Math.floor(m.maxLeverage ?? 1)) });
      else if (m.kind === 'spot' && value(x.lev) === ONE) void 0;
      else put({ lever: text(value(x.lev)) });
    }
    // ---- where it ends
    /** As it was said, in percent: the strict reader counts from the best price there is. */
    const far = new Map<'stop' | 'target', string>();
    for (const what of ['stop', 'target'] as const) {
      const l = x[what];
      if (!l) continue;
      const v = levelPrice(l, what, m, side, start);
      if (typeof v === 'object' && 'ask' in v) {
        if (l.at === null && what === 'stop') continue;
        return ask(v.ask);
      }
      if (v === 'entry') return ask(`Where should the ${what} go?`);
      if (l.trail && what === 'stop') return ask('A stop that follows the price isn’t possible here. A fixed one is.');
      put({ [what]: typeof v === 'object' ? { r: v.r } : v });
      if (l.at !== null && typeof l.at === 'object' && figures[l.at.fig]!.is === 'C') far.set(what, `${text(figures[l.at.fig]!.v)}%`);
    }
    for (const e of x.exits) {
      const w = e.when,
        i = w ? w.fig : e.at!;
      if (w && w.coin !== null && !coins[w.coin]!.ms.some((y) => y.base === m.base))
        return ask('A trade can end at a price of its own market only.');
      let price: Amount | null;
      const size0 = o.coins ? parse(o.coins) : o.usd ? div(parse(o.usd), start) : null;
      if (w?.purse && size0 === null) return ask('How much should it be? Then I can work out that price.');
      const purse = w?.purse ? purseIs(w, start, size0!) : false;
      if (purse === null) return ask(`${text(value(i))} dollars on the trade, or on the price?`);
      if (w && purse) {
        price = pursePrice(w, m, side, start, size0!);
        if (price === null) return ask('That is more than this trade can lose. At which price should it end?');
      } else if (w?.by) {
        const goes = goesOf(w, side);
        if (!goes) return ask('Up or down?');
        const far = figures[i]!.is === 'C' ? mul(start, value(i) / 100n) : value(i);
        price = toStep(m, goes === 'up' ? start + far : start - far);
        // "If I lose 50 dollars" is what it may lose, and not how far the price falls.
        if (figures[i]!.is === 'D' && far * 2n > start) return ask('At which price should it end?');
      } else if (w?.near) {
        const y = nearly2(w, m, start);
        if ('ask' in y) return ask(y.ask);
        price = y.price;
      } else price = priceAt(i, m, start / 10n, start * 10n);
      if (price === null || price <= ZERO || price === start) return ask('At which price should it end?');
      const what = price < start === (side === 'long') ? 'stop' : 'target';
      if (o[what] !== undefined) return ask(`There are two prices for the ${what}. Which one counts?`);
      put({ [what]: text(price) });
    }
    // "Buy one bitcoin", with seven thousand dollars there.
    if (m.kind === 'spot' && o.coins === '1' && s.money) {
      const cost = mul(parse(o.coins), from),
        there = s.money.free(m, null, 'long');
      if (cost > (there ?? s.money.equity))
        return ask(`${o.coins} ${m.base} costs $${text(cost - (cost % (ONE / 100n)))}, more than there is to spend. How much?`);
    }
    if (from !== p && !(wait && wait.coin.id === m.id)) put({ at: text(from) });
    const said = lineOf(from === p && !wait && far.size ? { ...o, ...Object.fromEntries(far) } : o, m);
    if (wait)
      return void wants.push({
        is: 'wait',
        line: `if ${wait.coin.id.toLowerCase()} ${wait.way === 'up' ? 'rises' : 'falls'} to ${text(wait.price)}, ${said}`,
      });
    line(said, (d) => matches(d, o), o, x.part === 'some');
    const made = wants.at(-1);
    if (either && made?.is === 'order' && !made.said.draft && (o.usd || o.coins || o.share))
      wants[wants.length - 1] = {
        ...made,
        said: {
          ...made.said,
          problems: [{ field: 'market', words: `${m.base} futures or ${m.base} the coin?`, weight: 'stops' }],
          next: [said, lineOf(o, either)],
        },
      };
  }
  function line0(): string {
    return board.taken.text;
  }
  /** A number with nothing said about it: coins, or dollars. */
  function counted(
    b: Bare,
    v: Amount,
    m: Market,
    p: Amount,
    start: Amount,
  ): { usd: Dec } | { coins: Dec } | { ask: string; next: string[] } {
    const worth = mul(v, p),
      k = /^k[A-Z]/.test(m.base),
      coinsOf = (): { coins: Dec } => ({ coins: text(k ? v / 1000n : v) }),
      small = v < 10n * ONE,
      word = COUNTED.test(b.after);
    void start;
    // "Für 1.500": a thousand and a half, the way half of the world writes it. "1.125 btc" stays what it is: a thousand of them is more than anybody has.
    if (b.is === 'N' && v < 1000n * ONE && figures[b.i]!.or.includes(v * 1000n)) {
      const real = (k ? worth / 1000n : worth) * 1000n;
      if ((!word && b.after !== 'M') || real <= (s.money?.equity ?? 10_000n * ONE) * 12n) return counted(b, v * 1000n, m, p, start);
    }
    if (word) return coinsOf();
    // "Pepe zehn Millionen kaufen."
    const all1 = s.money?.equity ?? 10_000n * ONE;
    if (v > all1 * 20n && (k ? worth / 1000n : worth) <= all1) return coinsOf();
    if (/^(?:for|fuer|mit|with|worth|um|using|spend|einsatz|size)$/.test(b.before) && !small && b.after !== 'M') return { usd: text(v) };
    if (b.after === 'M' || small) {
      // "Long btc 5", "long sol with 9": coins, dollars, or how many times.
      if (
        b.after !== 'M' &&
        v % ONE === 0n &&
        (/^(?:for|fuer|mit|with)$/.test(b.before) || (k ? worth / 1000n : worth) > (s.money?.equity ?? 10_000n * ONE))
      )
        return { ask: `${text(v)} ${m.base}, or $${text(v)}?`, next: [] };
      if (small || v < 20n * ONE) return coinsOf();
      const all = s.money?.equity ?? 10_000n * ONE,
        real = k ? worth / 1000n : worth;
      if (/^(?:for|fuer|mit|with)$/.test(b.before) && real > all) return { usd: text(v) };
      // "Gib mir 200 hype": more than there is to spend, and a round sum of money.
      if (v >= 50n * ONE && v % (10n * ONE) === 0n && s.money && real <= all && real > (s.money.free(m, null, 'long') ?? all))
        return { usd: text(v) };
      if (real <= all) return coinsOf();
      if (real >= all * 12n) return { usd: text(v) };
      return { ask: `${text(v)} ${m.base}, or $${text(v)} of it?`, next: [] };
    }
    return { usd: text(v) };
  }
  function lineOf(o: Open, m: Market): string {
    const parts = [m.kind === 'spot' ? 'buy' : o.side, ...(o.coins ? [`exactly ${o.coins}`] : []), m.id];
    if (o.usd) parts.push(`$${o.usd}`);
    if (o.share) parts.push(`${text(parse(o.share) * 100n)}%`);
    if (o.risk) parts.push('usd' in o.risk ? `risk $${o.risk.usd}` : `risk ${text(parse(o.risk.share) * 100n)}%`);
    if (o.lever) parts.push(`${o.lever}x`);
    if (o.at) parts.push(`at ${o.at}`);
    if (o.stop) parts.push(o.stop === 'none' ? 'no stop' : `stop ${o.stop}`);
    if (o.target && o.target !== 'none') parts.push(typeof o.target === 'object' ? `target ${o.target.r}r` : `target ${o.target}`);
    return parts.join(' ');
  }
  function matches(d: Draft, o: Open): boolean {
    if (d.do !== 'open' || d.market !== o.market || d.side !== o.side) return false;
    if ((d.price ?? null) !== null ? !o.at || !same2(d.price!, o.at) : !!o.at) return false;
    if (o.stop && (o.stop === 'none' ? d.stop !== 'none' : d.stop === undefined || d.stop === 'none' || !close2(d.stop, o.stop)))
      return false;
    if (typeof o.target === 'string' && (o.target as string) !== 'none' && (!d.target || !close2(d.target, o.target))) return false;
    if ((o.target as unknown) === 'none' && d.target && d.target !== 'none') return false;
    if (!o.target && d.target && d.target !== 'none') return false;
    if (o.lever && (!d.leverage || !same2(d.leverage, o.lever))) return false;
    if (o.usd) return d.size.in === 'quote' && same2(d.size.amount, o.usd);
    if (o.coins) return d.size.in === 'base' && same2(d.size.amount, o.coins);
    if (o.risk) return d.size.in === 'risk' && (!('usd' in o.risk) || same2(d.size.amount, o.risk.usd));
    if (o.share) return d.size.in === 'quote' || d.size.in === 'base';
    return false;
  }

  // ---- out of a trade that is open, or of a coin
  function leave(x: Frame, id: MarketId): void {
    // "Till I'm up 40, then sell": not now.
    if (x.exits.length === 1 && x.exits[0]!.when && !x.when) return leave({ ...x, when: x.exits[0]!.when, exits: [] }, id);
    // "Close it if I'm down 40 dollars": that is where its stop goes.
    if (x.when?.purse && x.part === null && !x.size && !x.bare.length && x.left === null && !x.limit && posOf(s, id))
      return guard({ ...x, act: null, when: null, exits: [...x.exits, { when: x.when }] }, id);
    const m = look.market(id),
      p = look.mark(id);
    if (!m || p === null) return ask('No price for it yet.');
    if (
      x.lev !== null ||
      x.risk !== null ||
      x.orders ||
      x.exits.length > (x.stop || x.target ? 0 : 1) ||
      x.but.some((i) => coins[i]!.ms.some((y) => y.base === m.base))
    )
      return ask('I’m not sure I got that right. Say it once more, shorter.');
    const pos = posOf(s, id),
      dir: 1 | -1 = pos?.dir ?? 1,
      side: Side = dir === 1 ? 'long' : 'short',
      whole = pos?.size ?? s.coins.find((c) => c.market === id)?.amount ?? ZERO;
    // ---- how much of it
    let part = '',
      share: Amount | null = null,
      check: { share?: Amount } = {};
    const figs = [...(x.size ? [{ i: x.size.fig, is: figures[x.size.fig]!.is, before: '', after: '' }] : []), ...x.bare].filter(
      (b) => b.is !== 'T' && b.is !== 'X',
    );
    if (figs.some((b) => b.before === 'minus')) return ask(`How much of ${m.base}?`);
    if (x.left !== null) {
      // "Cut btc down to 20 %": the rest goes.
      if (figs.length || (x.part !== null && x.part !== 'all')) return ask(`How much of ${m.base}?`);
      const g = figures[x.left]!,
        gone = g.is === 'S' ? ONE - g.v : g.is === 'C' ? ONE - g.v / 100n : null;
      if (gone !== null) share = gone;
      else {
        const off = g.is === 'N' ? whole - g.v : mul(whole, p) - g.v;
        if (off <= ZERO) return ask(`Your ${m.base} is smaller than that already.`);
        part = g.is === 'N' ? `exactly ${text(off)}` : `$${text(off - (off % (ONE / 100n)))}`;
      }
    }
    if (x.part !== null && typeof x.part === 'number') share = value(x.part);
    else if (x.part === 'some') return ask(`How much of ${m.base}?`, `close half of ${nameOf(id)}`, `close 25% of ${nameOf(id)}`);
    const c = figs.find((b) => b.is === 'C');
    if (c) {
      if (share !== null) return ask(`How much of ${m.base}?`);
      if (x.less && /^(?:to|auf)$/.test(c.before)) return ask(`Close ${text(value(c.i))} % of it, or down to that?`);
      share = value(c.i) / 100n;
    }
    const n = figs.find((b) => b.is === 'D' || b.is === 'N' || b.is === 'S');
    if (n && share === null) {
      const v = value(n.i);
      if (n.is === 'D') part = `$${text(v)}`;
      else {
        // "Close btc 50": dollars, coins or percent.
        if (n.is === 'N' && n.before === 'M' && !COUNTED.test(n.after) && v >= ONE && v <= 100n * ONE)
          return ask(`${text(v)}${v <= whole ? ` ${m.base}` : ' dollars'} of it, or ${text(v)} %?`, `close ${text(v)}% of ${nameOf(id)}`);
        if (n.is === 'N' && v > whole && v < (n.after === 'M' ? 200n : 20n) * ONE)
          return ask(`You hold ${text(whole)} ${m.base}. How much of it?`, `close half of ${nameOf(id)}`);
        const coinsLike = v <= whole || n.after === 'M' || /^(?:coins?|shares?|stueck|tokens?|aktien?|of|davon)$/.test(n.after);
        if (coinsLike && v * 1n > whole && !/^(?:M|coins?|shares?|stueck|aktien?)$/.test(n.after)) part = `$${text(v)}`;
        else if (v > whole && mul(whole, p) >= v) part = `$${text(v)}`;
        else if (v > whole) return ask(`You hold ${text(whole)} ${m.base}. How much of it?`);
        else part = v === whole ? '' : `exactly ${text(v)}`;
      }
      if (n.is === 'D' && v > mul(whole, p)) return ask(`Your ${m.base} is worth less than that. Close all of it?`, `close ${nameOf(id)}`);
    }
    if (share !== null) {
      if (share <= ZERO || share > ONE) return ask(`How much of ${m.base}?`);
      if (share < ONE) part = `${text(share * 100n)}%`;
      check = { share };
    }
    if (x.less && !part && x.part !== 'all') return ask(`By how much?`, `close half of ${nameOf(id)}`, `close 25% of ${nameOf(id)}`);
    // ---- at which price
    let at: Amount | null = null;
    const where = x.when ?? null;
    if (where && (where.coin === null || coins[where.coin]!.ms.some((y) => y.base === m.base))) {
      const w = whenPrice(where, m);
      if ('ask' in w) return ask(w.ask);
      at = w.price;
    } else if (where) {
      const on = coins[where.coin!]!.ms.find((y) => y.kind === 'perp') ?? coins[where.coin!]!.ms[0]!,
        w = whenPrice(where, on);
      if ('ask' in w) return ask(w.ask);
      return void wants.push({
        is: 'wait',
        line: `if ${on.id.toLowerCase()} ${w.way === 'up' ? 'rises' : 'falls'} to ${text(w.price)}, close ${part ? `${part} ` : ''}${id}`,
      });
    }
    if (x.limit) {
      const v = priceAt(x.limit.fig, m, p / 4n, p * 4n);
      if (v === null) return ask(`${text(value(x.limit.fig))} is far from the price of ${m.base}. Which price?`);
      at = v;
    }
    if (at !== null) {
      const good = at > p === (dir === 1);
      if (!good) {
        // Below the price of now it would happen at once: what waits there is a stop.
        if (!pos) return ask(`${m.base} costs more than that now. Sell it at once?`, `sell ${nameOf(id)}`);
        if (part)
          return void wants.push({
            is: 'wait',
            line: `if ${id.toLowerCase()} ${at > p ? 'rises' : 'falls'} to ${text(at)}, close ${part} ${id}`,
          });
        return line(`${id} stop ${text(at)}`, (d) => d.do === 'protect' && d.market === id && same2(d.stop, text(at!)));
      }
      const price = text(at);
      // "Half of it at 50,000, stop to entry": once that part is sold, or now?
      if (pos && (x.stop || x.target)) {
        if (!part || [x.stop, x.target].some((l) => l !== null && typeof l.at !== 'object'))
          return ask('The stop can only move once that part has closed. Close at the market, or move the stop on its own.');
        line(
          `close ${part} ${id} at ${price}`,
          (d) => d.do === 'close' && d.market === id && !!d.price && same2(d.price, price) && shares(d, check.share),
        );
        return guard({ ...x, exits: [], limit: null, when: null, bare: [], size: null, part: null }, id);
      }
      if (pos && !part && !x.limit)
        return line(`${id} target ${price}`, (d) => d.do === 'protect' && d.market === id && same2(d.target, price));
      return line(
        `close ${part ? `${part} ` : ''}${id} at ${price}`,
        (d) => d.do === 'close' && d.market === id && !!d.price && same2(d.price, price) && shares(d, check.share),
      );
    }
    // ---- and what happens to the rest
    const levels: string[] = [],
      want: { stop?: Dec; target?: Dec } = {};
    if ((x.stop || x.target) && !part) return ask(`Close ${m.base}, or change its stop?`, `close ${nameOf(id)}`);
    for (const what of ['stop', 'target'] as const) {
      const l = x[what];
      if (!l) continue;
      const v = levelPrice(l, what, m, side, p);
      if (typeof v === 'object') return ask('ask' in v ? v.ask : 'Where should the target go?');
      levels.push(v === 'none' ? `no ${what}` : `${what} to ${v}`);
      want[what] = v;
    }
    const said = `close ${part ? `${part} ` : ''}${id}${levels.length ? `, ${levels.join(' ')}` : ''}`;
    if (levels.length) {
      const both = how.strict(said);
      if (
        both.draft &&
        both.draft.do === 'close' &&
        both.draft.market === id &&
        shares(both.draft, check.share) &&
        (!want.stop || some(both.draft.stopTo)) &&
        (!want.target || some(both.draft.targetTo))
      )
        return void wants.push({ is: 'order', line: said, said: both });
      line(`close ${part ? `${part} ` : ''}${id}`, (d) => d.do === 'close' && d.market === id && shares(d, check.share));
      return guard({ ...x, exits: [] }, id);
    }
    line(said, (d) => d.do === 'close' && d.market === id && shares(d, part ? check.share : ONE));
  }
  function shares(d: Draft & { do: 'close' }, want: Amount | undefined): boolean {
    if (want === undefined) return true;
    const have = parse(d.share);
    return have > want ? have - want < ONE / 50n : want - have < ONE / 50n;
  }

  // ---- a stop or a target for one that is open
  function guard(x: Frame, id: MarketId): void {
    // "A stop on my eth so I lose 50 dollars at most."
    if (x.risk !== null && figures[x.risk]!.is !== 'C' && !x.exits.length && (!x.stop || x.stop.at === null))
      x = { ...x, risk: null, exits: [{ when: { coin: null, fig: x.risk, way: null, by: true, made: 'lost', purse: true } }] };
    x = pursed(x);
    const m = look.market(id),
      p = look.mark(id),
      pos = posOf(s, id);
    if (!m || p === null || !pos) return ask(lacks('No trade is open there.'));
    if (
      (x.part !== null && x.part !== 'all' && x.part !== 'rest') ||
      x.lev !== null ||
      x.risk !== null ||
      x.size !== null ||
      x.orders ||
      x.when ||
      x.but.some((i) => coins[i]!.ms.some((y) => y.base === m.base))
    )
      return ask('I’m not sure I got that right. Say it once more, shorter.');
    const side: Side = pos.dir === 1 ? 'long' : 'short',
      parts: string[] = [],
      want: { stop?: Dec; target?: Dec } = {};
    const add = (what: 'stop' | 'target', v: Dec | 'none' | 'entry'): boolean => {
      if (want[what] !== undefined) return false;
      want[what] = v;
      parts.push(v === 'none' ? `no ${what}` : `${what} ${v}`);
      return true;
    };
    // "A stop on hype", "at sixty-two": the price may stand apart from the word.
    const spare = [
      ...(x.limit ? [x.limit.fig] : []),
      ...x.bare.filter((b) => b.is === 'N' || b.is === 'D' || b.is === 'C').map((b) => b.i),
    ];
    for (const what of ['stop', 'target'] as const) {
      let l = x[what];
      if (!l) continue;
      if (l.at === null && spare.length) l = { ...l, at: { fig: spare.shift()! } };
      if (l.trail) return ask(`A stop that follows the price isn’t possible here. Where should the stop of ${m.base} go?`);
      const now = pos[what]?.price,
        at0 = l.at !== null && typeof l.at === 'object' ? l.at : null,
        // "Move it up 500", and not "up 48,000". "A thousand lower" where nothing stands yet: from the price.
        rel =
          at0 && ((at0.or === 'price' && priceAt(at0.fig, m, p / 2n, p * 2n) !== null) || (at0.off && now === undefined))
            ? undefined
            : at0?.rel;
      if (rel && now === undefined) return ask(`${m.base} has no ${what} yet. Where should it go?`, `${nameOf(id)} ${what} `);
      if (rel) {
        const g = figures[(l.at as { fig: number }).fig]!,
          by = g.is === 'C' ? mul(now!, g.v / 100n) : g.v,
          up = rel === 'up' || ((rel === 'near' || rel === 'far') && now! < p === (rel === 'near')),
          to = toStep(m, up ? now! + by : now! - by);
        if (to <= ZERO || to < p !== ((side === 'long') === (what === 'stop')))
          return ask(`${text(to)} can’t be the ${what} of a ${side} on ${m.base} at ${text(toStep(m, p))}.`);
        if (!add(what, text(to))) return ask(`There are two prices for the ${what}. Which one counts?`);
        continue;
      }
      const v = levelPrice(l, what, m, side, p);
      if (typeof v === 'object') {
        if ('ask' in v) return ask(l.at === null ? `Where should the ${what} of ${m.base} go?` : v.ask, `${nameOf(id)} ${what} `);
        return ask(`At which price should the ${what} of ${m.base} be?`);
      }
      if (!add(what, v)) return ask(`There are two prices for the ${what}. Which one counts?`);
    }
    for (const e of x.exits) {
      if (e.when?.purse && (e.when.coin === null || coins[e.when.coin]!.ms.some((y) => y.base === m.base))) {
        const is = purseIs(e.when, p, pos.size);
        if (is === null) return ask(`${text(value(e.when.fig))} dollars on the trade, or on the price?`);
        if (is) {
          // What it has made so far counts: from the price it was bought at.
          const at =
            pos.profit === undefined
              ? null
              : pursePrice(e.when, m, side, pos.dir === 1 ? p - div(pos.profit, pos.size) : p + div(pos.profit, pos.size), pos.size);
          if (at === null) return ask(`At which price should ${m.base} be closed?`, `${nameOf(id)} stop `);
          if (at > p !== ((e.when.made === 'won') === (side === 'long')))
            return ask(`Your ${m.base} trade is there already. Close it now?`, `close ${nameOf(id)}`);
          if (!add(e.when.made === 'won' ? 'target' : 'stop', text(at)))
            return ask('There are two prices for the same thing. Which one counts?');
          continue;
        }
      }
      const w: When = e.when ? { ...e.when, way: goesOf(e.when, side) } : { coin: null, fig: e.at!, way: null, by: false };
      if (w.coin !== null && !coins[w.coin]!.ms.some((y) => y.base === m.base)) {
        const on = coins[w.coin]!.ms.find((y) => y.kind === 'perp') ?? coins[w.coin]!.ms[0]!,
          y = whenPrice(w, on);
        if ('ask' in y) return ask(y.ask);
        return void wants.push({
          is: 'wait',
          line: `if ${on.id.toLowerCase()} ${y.way === 'up' ? 'rises' : 'falls'} to ${text(y.price)}, close ${id}`,
        });
      }
      const y = whenPrice(w, m);
      if ('ask' in y) return ask(y.ask);
      if (!add((y.way === 'up') === (side === 'long') ? 'target' : 'stop', text(y.price)))
        return ask('There are two prices for the same thing. Which one counts?');
    }
    if (!parts.length) return;
    if (spare.length) return ask('There is a number I can’t place. Say it once more, shorter.');
    line(
      `${id} ${parts.join(' ')}`,
      (d) => d.do === 'protect' && d.market === id && level(d.stop, want.stop) && level(d.target, want.target),
    );
  }
  function level(have: Dec | 'keep' | 'none' | 'entry' | undefined, want: Dec | undefined): boolean {
    if (want === undefined) return have === undefined || have === 'keep';
    if (want === 'none' || want === 'entry') return have === want || (want === 'entry' && have !== undefined && /^\d/.test(have));
    return have !== undefined && /^\d/.test(have) && same2(have, want);
  }

  // ---- several at once
  function chosen(x: Frame): MarketId[] | null {
    if (/losing|winning|worst|best/.test([x.which, ...x.also, ...x.butOf].join(' ')) && s.pos.some((p) => p.profit === undefined))
      return null;
    const is = (p: Pos, g: Group): boolean =>
      g === 'losing'
        ? p.profit! < ZERO
        : g === 'winning'
          ? p.profit! > ZERO
          : g === 'longs'
            ? p.dir === 1
            : g === 'shorts'
              ? p.dir === -1
              : g === 'bare'
                ? p.stop === null
                : g === 'all' || g === 'coins' || look.market(p.market)?.group === g;
    const pool = s.pos.filter((p) => x.also.every((g) => is(p, g)) && !x.butOf.some((g) => is(p, g))),
      all0 = pool.map((p) => p.market),
      of = (f0: (p: Pos) => boolean): MarketId[] => pool.filter(f0).map((p) => p.market),
      by = (f0: (a: Pos, b: Pos) => boolean): MarketId[] => (pool.length ? [pool.reduce((a, b) => (f0(b, a) ? b : a)).market] : []);
    const worth = (p: Pos): Amount => mul(p.size, look.mark(p.market) ?? ZERO);
    let ids =
      x.which === 'losing'
        ? of((p) => p.profit! < ZERO)
        : x.which === 'winning'
          ? of((p) => p.profit! > ZERO)
          : x.which === 'longs'
            ? of((p) => p.dir === 1)
            : x.which === 'shorts'
              ? of((p) => p.dir === -1)
              : x.which === 'bare'
                ? of((p) => p.stop === null)
                : x.which === 'worst'
                  ? by((a, b) => a.profit! < b.profit!).filter((id) => x.also.includes('winning') || posOf(s, id)!.profit! < ZERO)
                  : x.which === 'best'
                    ? by((a, b) => a.profit! > b.profit!).filter((id) => x.also.includes('losing') || posOf(s, id)!.profit! > ZERO)
                    : x.which === 'biggest'
                      ? by((a, b) => worth(a) > worth(b))
                      : x.which === 'smallest'
                        ? by((a, b) => worth(a) < worth(b))
                        : all0;
    if (x.others) {
      // All but the ones the sentence names.
      const named = [
        ...frames.flatMap((y) => [...y.coins, ...y.but, ...y.held.flatMap((h) => (h.coin === null ? [] : [h.coin]))]),
        ...mentioned,
      ].map(baseOf);
      if (!x.but.length && !ids.some((id) => named.includes(look.market(id)?.base ?? ''))) return [];
      ids = ids.filter((id) => !named.includes(look.market(id)?.base ?? ''));
    }
    const but = [...x.but, ...x.nots];
    if (but.length) ids = ids.filter((id) => !but.some((n) => coins[n]!.ms.some((m) => m.base === look.market(id)?.base)));
    return ids;
  }
  /** Something was said about the group that its orders wouldn't hold. */
  function unsaid(x: Frame): boolean {
    if (x.odd || x.vague || x.twice || x.lev !== null || x.risk !== null || x.orders || x.left !== null)
      return asked('I’m not sure I got that right. Say it once more, shorter.');
    if (x.own || (x.also.includes('coins') && s.coins.some((c) => c.amount > ZERO)))
      return asked(
        'Coins you own are sold one at a time. Which one?',
        ...s.coins.slice(0, 3).map((c) => `sell all my ${nameOf(c.market)}`),
      );
    // "Everything except doge", and there is no doge.
    // "Close the lot, but not my link": coins they own aren't among the trades anyway.
    const none = [...x.but, ...x.nots].find(
      (i) =>
        !s.pos.some((p) => coins[i]!.ms.some((m) => m.base === look.market(p.market)?.base)) &&
        !s.coins.some((c) => coins[i]!.ms.some((m) => m.id === c.market)),
    );
    if (none !== undefined) return asked(`No ${baseOf(none)} trade is open. Close all of them?`, 'close everything');
    if (x.spares && !x.but.length && !x.butOf.length && (x.which === 'all' || x.which === null))
      return asked('Which one?', ...s.pos.slice(0, 4).map((p) => `close ${nameOf(p.market)}`));
    return false;
  }
  function closeMany(x: Frame): void {
    if (unsaid(x)) return;
    const ids = chosen(x);
    if (!ids) return ask('What each trade has made isn’t known yet.');
    if (!ids.length) return ask(lacks('No open trade is like that.'));
    if (x.one && ids.length > 1) return ask(`Which one: ${ids.map(nameOf).join(' or ')}?`, ...ids.map((id) => `close ${nameOf(id)}`));
    const c = x.bare.find((b) => b.is === 'C') ?? (x.size && figures[x.size.fig]!.is === 'C' ? { i: x.size.fig } : undefined),
      share = typeof x.part === 'number' ? value(x.part) : c ? value(c.i) / 100n : ONE;
    if (x.part === 'some' || (x.less && share === ONE)) return ask('How much of each?', 'close half of everything');
    if (x.bare.some((b) => b.is === 'D' || b.is === 'N')) return ask('How much of each?', 'close half of everything');
    if (share <= ZERO || share > ONE) return ask('How much of each?');
    if (x.when || x.limit || x.exits.length || x.stop || (x.target && !x.target.take))
      return ask('Several trades can’t wait for one price. Give each a stop or a target of its own.');
    const part = share === ONE ? '' : `${text(share * 100n)}% of `;
    if (ids.length === 1)
      return line(
        `close ${part ? `${text(share * 100n)}% ` : ''}${ids[0]!}`,
        (d) => d.do === 'close' && d.market === ids[0] && shares(d, share),
      );
    const rest = s.pos.map((p) => p.market).filter((id) => !ids.includes(id)),
      said =
        x.which === 'longs' && !x.but.length && !x.also.length && !x.butOf.length && !x.others && !x.nots.length
          ? `close ${part}all longs`
          : x.which === 'shorts' && !x.but.length && !x.also.length && !x.butOf.length && !x.others && !x.nots.length
            ? `close ${part}all shorts`
            : `close ${part}everything${rest.length ? ` except ${rest.join(' ')}` : ''}`;
    line(said, (d) => {
      if (d.do !== 'close all') return false;
      const got = d.only ?? s.pos.map((p) => p.market).filter((id) => !(d.except ?? []).includes(id));
      return (
        got.length === ids.length &&
        ids.every((id) => got.includes(id)) &&
        (share === ONE ? !d.share || parse(d.share) === ONE : !!d.share && parse(d.share) === share)
      );
    });
  }
  function guardAll(x: Frame): void {
    if (unsaid(x)) return;
    if (x.when || x.exits.length || x.limit || x.size) return ask('I’m not sure I got that right. Say it once more, shorter.');
    const ids = chosen(x) ?? [];
    if (!ids.length) return ask(lacks('No open trade is like that.'));
    const spare = x.bare.find((b) => b.is === 'C')?.i;
    const fix = (l: Level | null): Level | null => (l && l.at === null && spare !== undefined ? { ...l, at: { fig: spare } } : l);
    const stop = fix(x.stop),
      target = fix(x.target),
      one = stop ?? target!;
    if (one.at === null) return ask(`How far away should the ${stop ? 'stops' : 'targets'} be?`, `stop on everything 5%`);
    if (typeof one.at === 'object' && figures[one.at.fig]!.is !== 'C' && ids.length > 1)
      return ask('One price doesn’t fit them all. How many percent away?');
    // The strict reader keeps them together: one thing to confirm.
    const c =
      one.at !== null && typeof one.at === 'object' && !(stop && target) && stop && !stop.trail
        ? `stop on everything ${text(figures[one.at.fig]!.v)}%`
        : null;
    if (c && ids.length > 1 && ids.length === s.pos.length) {
      const r = how.strict(c);
      if (r.draft?.do === 'protect all' && r.draft.stops.length === ids.length) return void wants.push({ is: 'order', line: c, said: r });
    }
    const before = wants.length;
    for (const id of ids)
      guard(
        {
          ...x,
          which: null,
          but: [],
          butOf: [],
          also: [],
          stop,
          target,
          exits: [],
          part: null,
          bare: x.bare.filter((b) => b.i !== spare || (stop !== x.stop ? false : target === x.target)),
        },
        id,
      );
    // One that can't be done, and nobody knows what is meant with the others.
    const bad = wants.slice(before).find((w) => w.is === 'ask');
    if (bad) wants.splice(before, wants.length, bad);
  }

  // ---- orders that wait
  function waiting(x: Frame, act0: 'cancel' | 'change', n: number | null): void {
    const o = x.orders,
      c = o?.coin ?? n,
      base = c === null ? null : baseOf(c),
      left0 = [...x.but, ...x.nots].map(baseOf),
      hit = s.orders.filter(
        (y) => (base === null || look.market(y.market)?.base === base) && !left0.includes(look.market(y.market)?.base ?? ''),
      );
    if (
      x.odd ||
      x.butOf.length ||
      x.also.length ||
      (x.which !== null && x.which !== 'all') ||
      x.held.some((h) => h.side !== null) ||
      (x.side !== null && !o?.side && act0 === 'cancel')
    )
      return ask(
        o?.at == null && !x.odd && act0 === 'cancel'
          ? 'Close the trade, or cancel an order that waits?'
          : 'I’m not sure I got that right. Say it once more, shorter.',
      );
    if (s.ordersUnread) return ask('Your orders can’t be read right now. Try again in a moment.');
    if (!s.orders.length) return ask('No order is waiting.');
    if (!hit.length) return ask(`No ${base} order is waiting.`);
    const at = o?.at ?? null,
      told =
        at === null
          ? hit
          : hit.filter(
              (y) =>
                y.price &&
                figures[at]!.v > ZERO &&
                [figures[at]!.v, figures[at]!.v * 1000n, ...figures[at]!.or].some((v) => parse(y.price!) === v),
            ),
      some1 = told.length ? told : hit.length === 1 && hit[0]!.price === undefined ? hit : [];
    if (!some1.length) return ask('No order is waiting at that price.');
    if (act0 === 'cancel') {
      if (x.limit || x.size || x.stop || x.target || x.when) return ask('I’m not sure I got that right. Say it once more, shorter.');
      if (c === null && (o?.all || some1.length === s.orders.length))
        return line(s.orders.length === 1 ? `cancel ${s.orders[0]!.market}` : 'cancel all', (d) => d.do === 'cancel');
      const ids = [...new Set(some1.map((y) => y.market))];
      if (ids.length > 1) return ask('Which order?', ...ids.map((id) => `cancel ${nameOf(id)}`));
      if (some1.length < hit.length) return ask('Which of these orders?', `cancel ${nameOf(ids[0]!)}`);
      return line(`cancel ${ids[0]!}`, (d) => d.do === 'cancel' && (d.market === undefined || d.market === ids[0]));
    }
    if (some1.length > 1) return ask('Which order?');
    const y = some1[0]!,
      m = look.market(y.market),
      p = look.mark(y.market);
    if (x.size && !x.limit && m && p !== null && y.id && y.price) {
      // Another size for it. Dollars become coins at its own price, and never more than was said.
      const f = figures[x.size.fig]!,
        rests = parse(y.price)!;
      if (!x.size.free && f.v * 4n > p && f.v < p * 4n) return ask(`At ${text(f.v)}, or $${text(f.v)} worth of ${m.base}?`);
      const coins =
        f.is === 'D'
          ? false
          : f.v < ONE || patterned(` N${x.size.fig} (?:coins?|M\\d+) `).test(line0())
            ? true
            : f.v >= 10n * ONE && rests > 100n * ONE
              ? false
              : null;
      if (coins === null) return ask(`${text(f.v)} ${m.base}, or $${text(f.v)}?`);
      const step = parse(m.sizeStep) ?? ONE,
        v = ((coins ? f.v : div(f.v, rests)) / step) * step;
      if (v <= ZERO) return ask(`That is less than the smallest size of ${m.base}. How much?`);
      wants.push({
        is: 'order',
        line: `size ${nameOf(y.market)} order to ${text(v)}${coins ? '' : ` for $${text(f.v)}`}`,
        said: { draft: { do: 'change order', orderId: y.id, size: text(v) }, parts: [], problems: [], next: [] },
      });
      return;
    }
    if (!m || p === null || !y.id || !x.limit) return ask('To which price?');
    const v = priceAt(x.limit.fig, m, p / 4n, p * 4n);
    if (v === null) return ask(`${text(value(x.limit.fig))} is far from the price of ${m.base}. Which price?`);
    if (y.side && v > p === (y.side === 'buy')) return ask(`At ${text(v)} it would trade at once. Which price?`);
    wants.push({
      is: 'order',
      line: `move ${nameOf(y.market)} order to ${text(v)}`,
      said: { draft: { do: 'change order', orderId: y.id, price: text(v) }, parts: [], problems: [], next: [] },
    });
  }
  /** "Tell me when btc is above 52k or below 45k, and when eth hits 1500": one for each price. Null: it is one, or it says more than prices. */
  function alerts(): Want[] | null {
    const words = line0().trim().split(' '),
      at = words.flatMap((w, i) => (/^[MNDC]\d+$/.test(w) ? [{ i, coin: w.startsWith('M'), n: +w.slice(1), is: w[0]! }] : [])),
      prices = at.filter((a) => !a.coin),
      own = at.filter((a) => a.coin),
      both =
        /(?:^| )(?:either (?:way|direction|side)|up or down|down or up|(?:hoch|rauf|rauf|steigt|oben) oder (?:runter|faellt|unten|nunter)|(?:runter|faellt|unten) oder (?:hoch|rauf|steigt|oben)|(?:beide|jede) richtung(?:en)?)(?: |$)/.test(
          line0(),
        );
    if (
      !own.length ||
      words.some((w) => /^[SXRFTZ]\d+$/.test(w)) ||
      /(?:^| )(?:from|von|vom|between|zwischen|until|bis)(?: |$)/.test(line0())
    )
      return null;
    if (prices.length < 2 && !(both && prices.length === 1 && prices[0]!.is === 'C')) return null;
    const first = at[0]!.coin,
      several = own.some((a) => !same(a.n, own[0]!.n));
    if (several && first === at.at(-1)!.coin) return null;
    const out: Want[] = [];
    for (const p of prices) {
      const c = !several ? own[0]! : first ? own.filter((a) => a.i < p.i).at(-1) : own.find((a) => a.i > p.i);
      if (!c) return null;
      const m = coins[c.n]!.ms.find((y) => y.kind === 'perp') ?? coins[c.n]!.ms[0]!,
        k = at.indexOf(p),
        before = words.slice((at[k - 1]?.i ?? -1) + 1, p.i).join(' '),
        after = words.slice(p.i + 1, at[k + 1]?.i ?? words.length).join(' '),
        way = wayOf(before) ?? (at[k + 1] ? null : wayOf(after));
      for (const w of both && p.is === 'C' ? (['up', 'down'] as const) : [way]) {
        const y = whenPrice({ coin: c.n, fig: p.n, way: p.is === 'C' ? w : null, by: p.is === 'C' }, m);
        out.push(
          'ask' in y
            ? { is: 'ask', words: y.ask, next: [] }
            : { is: 'tell', line: `tell me when ${m.base.toLowerCase()} ${y.way === 'up' ? 'rises' : 'falls'} to ${text(y.price)}` },
        );
      }
    }
    return out;
  }
  function tell(x: Frame, n: number | null): void {
    const c = x.when?.coin ?? n,
      m = c === null ? null : (coins[c]!.ms.find((y) => y.kind === 'perp') ?? coins[c]!.ms[0]!);
    if (!m) return ask('Which market?');
    const i = x.when
        ? null
        : (x.limit?.fig ??
          levelFig(x.target) ??
          levelFig(x.stop) ??
          x.bare.find((b) => b.is === 'N' || b.is === 'D' || b.is === 'C')?.i ??
          null),
      w: When | null =
        x.when ?? (i === null ? null : { coin: null, fig: i, way: wayOf(line0().replace(/[A-Z]\d+/g, ' ')), by: figures[i]!.is === 'C' });
    if (!w) return ask('At which price?');
    const y = whenPrice(w, m);
    if ('ask' in y) return ask(y.ask);
    wants.push({ is: 'tell', line: `tell me when ${m.base.toLowerCase()} ${y.way === 'up' ? 'rises' : 'falls'} to ${text(y.price)}` });
  }
  if (!wants.length && frames.some((x) => x.odd)) {
    sure = sure || 1;
    ask('I’m not sure I got that right. Say it once more, shorter.');
  }
  // "Long btc 500, stop 44100, closed": into it and out of it at once.
  const drafts = wants.flatMap((w) => (w.is === 'order' && w.said.draft ? [w.said.draft] : [])),
    opens = wants.flatMap((w) => (w.is === 'order' && w.open ? [w.open] : []));
  if (
    opens.some((o) =>
      drafts.some(
        (d) =>
          d.do === 'close' &&
          d.market === o.market &&
          !d.price &&
          parse(d.share) === ONE &&
          (posOf(s, o.market)?.dir ?? 1) === (o.side === 'long' ? 1 : -1),
      ),
    )
  )
    return { wants: [{ is: 'ask', words: 'Buy it, or close it?', next: [] }], sure: 2 };
  // "Shut it all down, all trades closed": said twice, wanted once.
  for (let i = wants.length - 1; i > 0; i--)
    if (
      wants
        .slice(0, i)
        .some((w) =>
          w.is === 'ask'
            ? wants[i]!.is === 'ask' && w.words === (wants[i] as typeof w).words
            : wants[i]!.is === w.is && w.line === (wants[i] as typeof w).line && /^(?:close|cancel|tell|flip)/.test(w.line),
        )
    )
      wants.splice(i, 1);
  // Nothing is offered while a part of it is in other money: the answer changes the whole of it.
  const other = wants.find((w) => w.is === 'ask' && /in dollars/.test(w.words));
  if (other) return { wants: [other], sure };
  if (!wants.length) return clauses.length && (slept || taken.text.trim().split(' ').length > 3) ? { wants, sure } : NOTHING;
  return told({ wants, sure });
}
const UNREAD = 'Your positions can’t be read right now. Try again in a moment.';
/** The same price, but for a step or two between the best price and the last one. */
function close2(a: Dec | undefined, b: Dec): boolean {
  if (a === undefined || !/^\d/.test(a)) return false;
  const [x, y] = [parse(a), parse(b)];
  return (x > y ? x - y : y - x) * 200n <= y;
}
/** Two amounts that are the same number. */
function same2(a: Dec | undefined, b: Dec): boolean {
  return a !== undefined && /^\d/.test(a) && parse(a) === parse(b);
}
/** What stands behind a number of coins. */
const COUNTED =
  /^(?:coins?|shares?|stueck|stuecke|tokens?|contracts?|aktien?|anteile?|units?|pieces?|of them|davon|unzen?|ounces?|oz|barrels?|fass|faesser)$/;
/** Said around a wish about several trades, and never which ones. */
const IDLE =
  /^(?:money|ive|im|that|thats|are|was|were|be|can|could|you|kannst|koenntest|going|sleep|bed|bye|night|goodnight|scared|done|enough|im|am|i|we|us|me|get|got|out|fuck|fucking|shit|damn|god|hell|holy|please|trades?|positions?|positionen|posis?|ones|bags|as|zu|dicht|ab|ein|raus|weg|leer|runter|beschert|bringt|einbringt|einfaehrt|macht|derzeit|momentan|aktuell|gerade|currently|moment|stueck|sofort|asap|completely|today|heute|right|away|here|again|wieder|mir|uns|reichts|genug|schluss|ende|feierabend|danke|thx|cheers|love|honey|dear|kindly|quickly|fast|schnell|hurry|panic|panik|scheisse|verdammt|oh|ah|ach|ooh|omg|wow|ugh|puh|oof|bitch|everyone|ihr|euch|vom|zusammen|together|this|market|markt|instant|instantly|immediately|once|bzw|sozusagen|quasi|basically|literally|honestly|ehrlich|mach|mache|machen|make|do|tu|tue|tun|have|has|had|hab|habe|haben|ist|sind|sein|werden|wird|would|will|want|wanna|need|gonna|gotta|to|too|need|brauch|brauche|moechte|soll|sollen|sollte|muss|muessen|kann|koennen|darf|think|guess|glaub|glaube|denk|denke|halt|eben|doch|einfach|sowieso|eh|schon|nun|endlich|finally|simply|straight|direkt|komplett)$/;
/** What stands between the prices of several alerts. */
const ALERTS =
  /^(?:to|zu|auf|bei|at|or|oder|and|und|is|ist|it|er|es|hits?|reach(?:es)?|touch(?:es)?|trades?|gets?|goes?|geht|kommt|erreicht|beruehrt|steht|trifft|when|wenn|if|falls|sobald|once|also|auch|either|entweder|back|wieder|the|der|die|das|a|an|even|sogar|again)$/;
/** Words that say nothing about an order. */
const QUIET =
  /^(?:the|a|an|of|on|in|into|to|for|at|with|my|me|and|please|pls|bitte|mal|ma|der|die|das|den|dem|ein|eine|einen|auf|fuer|mit|von|vom|im|i|ich|it|is|yo|bro|bruder|mate|ok|okay|um|uh|hey|just|now|jetzt|then|dann|also|auch|worth|perp|size|einsatz|x|s|so|like|yeah|ja|lol|lmao|thanks|danke|right|alright|well|long|short|bucks|yolo|really|quick|hier|here|noch|both|es|zu|alter|digga|man|dude|guys|boys|sir|sie|du|ey|na|nu|gut|good|fine|cool|nice|morning|hello|hi|hallo|servus|moin|only|nur|zur|zum|too|let|lets|go|see|coin|coins|stock|stocks|aktie|aktien|position|trade|order|vielleicht|maybe)$/;
