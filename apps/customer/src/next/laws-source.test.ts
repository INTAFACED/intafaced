// @vitest-environment node
/**
 * Where every figure on the screens comes from, read from their code and drawn nowhere: so it also holds a line that no page of `laws-told.test.tsx`
 * draws, and it says so in seconds. What the page then shows of it is that file's part.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { beforeAll, expect, it } from 'vitest';

const NEXT = fileURLToPath(new URL('.', import.meta.url));

// ---------------------------------------------------------------- reading the code

/** A piece of the syntax tree. Every field but the first three is there only on some kinds of it. */
interface Piece {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [field: string]: unknown;
}
const isPiece = (it: unknown): it is Piece => typeof (it as Piece | null)?.type === 'string';
const one = (from: Piece, field: string): Piece | null => (isPiece(from[field]) ? from[field] : null);
const many = (from: Piece, field: string): readonly (Piece | null)[] => (Array.isArray(from[field]) ? (from[field] as Piece[]) : []);
/** The parts of a piece, without its types. */
function partsOf(from: Piece): Piece[] {
  const all: Piece[] = [];
  for (const field in from) {
    if (field.startsWith('type') || field === 'returnType') continue;
    const it = from[field];
    if (Array.isArray(it)) {
      for (const each of it) if (isPiece(each)) all.push(each);
    } else if (isPiece(it)) all.push(it);
  }
  return all;
}
/** What it stands for, without the brackets and the marks that only types read. */
function bare(from: Piece | null): Piece | null {
  let it = from;
  while (it && /^(Parenthesized|TSNonNull|TSAs|TSSatisfies|Chain)Expression$/.test(it.type)) it = one(it, 'expression');
  return it;
}
const nameOf = (it: Piece | null): string =>
  !it
    ? ''
    : typeof it.name === 'string'
      ? it.name
      : it.type === 'MemberExpression' && !it.computed
        ? nameOf(one(it, 'property'))
        : typeof it.value === 'string'
          ? it.value
          : '';
const cooked = (it: Piece | null): string => (it?.value as { cooked?: string } | undefined)?.cooked ?? '';
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** The words that stand written in it, a # for each figure in a sentence. */
const written = new WeakMap<Piece, string>();
function wordsIn(from: Piece): string {
  const known = written.get(from);
  if (known !== undefined) return known;
  let text = '';
  const walk = (it: Piece): void => {
    if (it.type === 'Literal') text += typeof it.value === 'string' ? ` ${it.value}` : '';
    else if (it.type === 'JSXText') text += ` ${String(it.value)}`;
    else if (it.type === 'TemplateElement') text += `${cooked(it)}#`;
    else if (it.type !== 'CallExpression' && it.type !== 'JSXAttribute') partsOf(it).forEach(walk);
  };
  walk(from);
  text = flat(text);
  written.set(from, text);
  return text;
}
const WORDS = /[A-Za-z]{2}/;

// ---------------------------------------------------------------- what a figure is

/** What writes a figure for a person to read, and what it writes. */
const WRITES = new Map([
  ...['cash', 'makes', 'gets', 'costs', 'usd', 'booked'].map((name) => [name, 'dollars'] as const),
  ...['priced', 'price'].map((name) => [name, 'a price'] as const),
  ...['pct', 'percent'].map((name) => [name, 'a share'] as const),
  ...['many', 'size'].map((name) => [name, 'a size'] as const),
]);
const WRITERS = new Set([...WRITES.keys(), 'money', 'exact', 'exactly', 'listed', 'signed', 'short', 'dollars', 'num']);
/** What reckons with figures and gives one back of the same kind. */
const RECKONS = new Set(['neg', 'abs', 'round', 'add', 'sub', 'min', 'max', 'cut', 'plain', 'toStep', 'noBetter', 'noLess', 'mul', 'div']);
/** What a figure is by its name. A name that stands for several kinds isn't here. */
const KIND = new Map(
  Object.entries({
    dollars:
      'value result fee fees funding earned margin openProfit withdrawable equity marginUsed notional profit net lost cost worth brings costs makes gets volume24h openInterest risk loss openNow openBefore perDay startEquity endEquity dollars mayLeave separateDollars inTrading held buysCoins',
    'a price':
      'price entry mark exit trigger liquidation bid ask last high24h low24h index entryPrice markPrice triggerPrice stopPrice targetPrice breakEven limitPrice',
    'a size': 'size filled baseSize quantity',
    'a share': 'share change24h move netPercent coinPercent distance rate winRate',
    leverage: 'leverage maxLeverage',
  }).flatMap(([kind, names]) => names.split(' ').map((name) => [name, kind] as const)),
);
/** Names that a figure has somewhere, and that far more often stand for something else. */
const ELSE = new Set(
  'now when all group coin coins money trades trade said times network venue asked held holds first day of top next step close set get has data mine own more end late start kept at in'.split(
    ' ',
  ),
);

// ---------------------------------------------------------------- what is told of a reading

/** Asks whether something is read. */
const ASKS = /(Read|\.is|\bis) (===|!==) '\w+'|\bunread\b|\bhas\(/g;
/** Says that something isn't. */
const UNREAD =
  /\b(un)?read\b|\breading\b|\bunknown\b|(not|isn’t) known|couldn|can’t (be|say|tell)|not checked|\bchecking\b|unconfirmed|^[–…]$|loading|\bwaiting for\b|try again|isn’t here yet|a moment/i;
/** Says that there is nothing, or that all is well. */
const NONE =
  /^(No(ne|thing|body)?\b(?! longer)|Set (one|an?)\b|Never\b|[+−]?\$0(\.00)?$|Add (one|an?)\b|You have no|All (of it|is)|Every(thing)?\b|Safe\b|Protected\b|Covered\b)|\b(has|you have) no\b|\bnothing\b|\bno (open|auto|stop|target|orders?|trades?|coins?)\b/i;
/** Which way a question goes while the thing isn't read. Null where it asks for more than that. */
function whileUnread(question: string): 'consequent' | 'alternate' | null {
  const way = (it: string): string =>
    /(Read|\bis) (=== '(loading|unknown|unread|missing)'|!== 'known')$|^[\w.?]*\bunread\b$|^!has\([^()]*\)$/.test(it)
      ? 'consequent'
      : /(Read|\bis) (=== 'known'|!== '(loading|unknown|unread|missing)')$|^![\w.?]*\bunread\b$|^has\([^()]*\)$/.test(it)
        ? 'alternate'
        : '';
  const or = flat(question).split(' || '),
    and = flat(question).split(' && ');
  if (or.length > 1) return and.length === 1 && or.every((it) => way(it) === 'consequent') ? 'consequent' : null;
  if (and.length > 1) return and.some((it) => way(it) === 'consequent') ? 'consequent' : null;
  return (way(and[0]!) || null) as ReturnType<typeof whileUnread>;
}

// ---------------------------------------------------------------- one file

interface Read {
  /** Under each words or name, the figures that stand there: "Fee" → fee. With where each begins. */
  readonly told: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly asks: number;
  readonly says: number;
  /** What breaks a law wherever it stands. */
  readonly mixed: readonly string[];
  readonly cut: readonly string[];
  readonly byHand: readonly string[];
  readonly early: readonly string[];
}
const lineAt = (code: string, start: number): number => code.slice(0, start).split('\n').length;
const TITLES = /^(name|words|label|title|k|text|what|head|aria-label)$/;
function read(code: string, file: string, figures: ReadonlySet<string>): Read {
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw new Error(`${file}: ${errors[0]!.message}`);
  const told = new Map<string, Map<string, number>>();
  const mixed: string[] = [],
    cut: string[] = [],
    byHand: string[] = [],
    early: string[] = [];
  let says = 0;
  const at = (it: Piece): string => `${file}:${lineAt(code, it.start)} ${flat(code.slice(it.start, it.end)).slice(0, 110)}`;
  const calls = (it: Piece | null): string => (it?.type === 'CallExpression' ? nameOf(one(it, 'callee')) : '');

  /** The words or the name a piece stands under, and by which sum it goes in there. Null in a question, which tells nothing. */
  const under = (it: Piece, above: readonly Piece[]): { readonly words: string; readonly by: string } | null => {
    let child = it,
      by = '',
      into = '',
      handed = '';
    const found = (words: string) => ({ words: into + words, by });
    for (let i = above.length - 1; i >= 0; i--) {
      const p = above[i]!;
      if ((p.type === 'IfStatement' || p.type === 'ConditionalExpression') && p.test === child) return null;
      if (p.type === 'CallExpression' && p.callee !== child) {
        const name = nameOf(one(p, 'callee')),
          place = many(p, 'arguments').indexOf(child);
        handed ||= `${name}#${place}`;
        if (!by && RECKONS.has(name)) by = `${name}#${place}:`;
      }
      if (p.type === 'TemplateLiteral') {
        const k = many(p, 'expressions').indexOf(child),
          said = (n: number): string => cooked(many(p, 'quasis')[n] ?? null);
        const text = flat(`${said(k).slice(-40)}#${said(k + 1).slice(0, 25)}`);
        if (WORDS.test(text)) return found(text);
      }
      if (p.type === 'JSXAttribute') into = `${nameOf(one(p, 'name'))}=`;
      if (p.type === 'ArrayExpression') {
        const all = many(p, 'elements');
        for (let k = all.indexOf(child) - 1; k >= 0; k--) {
          const text = all[k] ? wordsIn(all[k]!) : '';
          if (WORDS.test(text)) return found(text.slice(0, 60));
        }
      }
      if (p.type === 'ObjectExpression') {
        const own = nameOf(one(child, 'key'));
        for (const field of many(p, 'properties')) {
          const title = field && field !== child && TITLES.test(nameOf(one(field, 'key'))) ? one(field, 'value') : null;
          const text = title ? wordsIn(title) : '';
          if (WORDS.test(text)) return found(`${text.slice(0, 60)} .${own}`);
        }
        if (own) return found(`.${own}`);
      }
      if (p.type === 'JSXElement') {
        const all = many(p, 'children'),
          k = all.indexOf(child),
          tag = one(p, 'openingElement')!;
        for (let n = k - 1; n >= 0; n--) {
          const text = wordsIn(all[n]!);
          if (WORDS.test(text)) return found(text.slice(-60));
        }
        for (const field of many(tag, 'attributes')) {
          const text = field && TITLES.test(nameOf(one(field, 'name'))) && isPiece(field.value) ? wordsIn(field.value) : '';
          if (WORDS.test(text)) return found(text.slice(0, 60));
        }
        for (let n = k + 1; k >= 0 && n < all.length; n++) {
          const text = wordsIn(all[n]!);
          if (WORDS.test(text)) return found(`…${text.slice(0, 60)}`);
        }
        if (into) return found(`<${nameOf(one(tag, 'name'))}`);
      }
      if (p.type === 'VariableDeclarator' && nameOf(one(p, 'id'))) return found(`=${nameOf(one(p, 'id'))}`);
      if (p.type === 'AssignmentExpression' && p.right === child) return found(`=${nameOf(one(p, 'left'))}`);
      if (p.type === 'FunctionDeclaration') return found(flat(`${nameOf(one(p, 'id'))}() ${handed}`));
      child = p;
    }
    return found(flat(`() ${handed}`));
  };
  const tell = (it: Piece, figure: string, above: readonly Piece[]): void => {
    const place = under(it, above);
    if (!place) return;
    const here = told.get(place.words) ?? new Map<string, number>();
    told.set(place.words, here);
    if (!here.has(place.by + figure)) here.set(place.by + figure, it.start);
  };

  const kindOf = (from: Piece | null): string | null => {
    const it = bare(from);
    if (it?.type === 'MemberExpression') return it.computed ? null : (KIND.get(nameOf(it)) ?? null);
    if (it?.type === 'LogicalExpression') return (it.operator === '??' ? kindOf(one(it, 'left')) : null) ?? kindOf(one(it, 'right'));
    if (it?.type === 'ConditionalExpression') return kindOf(one(it, 'consequent')) ?? kindOf(one(it, 'alternate'));
    if (it?.type === 'CallExpression' && RECKONS.has(calls(it)) && !/^(mul|div)$/.test(calls(it)))
      return many(it, 'arguments').reduce<string | null>((kind, each) => kind ?? kindOf(each), null);
    return null;
  };
  /** Judges one call: that it is given what it writes, and that what it writes stands to its last digit. */
  const call = (it: Piece, above: readonly Piece[]): void => {
    const name = calls(it),
      given = many(it, 'arguments');
    const kinds = given.map(kindOf);
    const wants = WRITES.get(name),
      gets = name === 'priced' ? kinds[1] : kinds[0];
    if (wants && gets && gets !== wants && !(name === 'many' && gets === 'leverage')) mixed.push(`${at(it)} — ${gets}, written as ${wants}`);
    const summed = new Set(/^(add|sub|cmp|min|max)$/.test(name) ? kinds.filter((kind) => kind !== null) : []);
    if (summed.size > 1) mixed.push(`${at(it)} — ${[...summed].join(' with ')}`);
    // With how many digits it is written, and which way it is rounded, is part of what stands there.
    const digits = given.flatMap((each) => {
      const how = bare(each);
      if (how?.type === 'Literal') return typeof how.value === 'number' || /^(floor|ceil|half-up)$/.test(String(how.value)) ? [how.value] : [];
      return how?.type === 'ObjectExpression'
        ? many(how, 'properties').flatMap((field) => (field && nameOf(one(field, 'key')) === 'places' ? [one(field, 'value')?.value] : []))
        : [];
    });
    const callee = one(it, 'callee');
    if (digits.length && (WRITERS.has(name) || RECKONS.has(name) || name === 'toFixed')) tell(it, `${name}·${digits.join('·')}`, above);
    if (callee?.type === 'MemberExpression' && /^(slice|substring|replace)$/.test(nameOf(callee)) && WRITERS.has(calls(bare(one(callee, 'object'))))) {
      const way = given[0]?.regex as { pattern: string } | undefined;
      // What goes may be a sign, a space or cents that are all zero, never a digit that says something.
      if (nameOf(callee) !== 'replace' || (way && /\\d|\[0-9|\.\$|^\.\*/.test(way.pattern.replace(/\(\?[=!<].*?\)/g, '')))) cut.push(at(it));
    }
    if (WRITERS.has(name) && given.some((each) => calls(bare(each)) === 'round' && many(bare(each)!, 'arguments')[1]?.value === 0) && !digits.includes(0))
      cut.push(at(it));
    if (WRITERS.has(name) && given.some((each) => /\?\? '0(\.0+)?'\)*$/.test(each ? code.slice(each.start, each.end) : ''))) byHand.push(at(it));
  };
  /** All that is written in a piece, but for names of the page's own. */
  const texts = (from: Piece, take: (text: string, it: Piece) => void): void => {
    if (from.type === 'JSXAttribute' && /^(className|id|key|style|k)$/.test(nameOf(one(from, 'name')))) return;
    const text = from.type === 'TemplateLiteral' ? wordsIn(from).replace(/#$/, '') : /^(Literal|JSXText)$/.test(from.type) ? wordsIn(from) : '';
    if (text) take(text, from);
    partsOf(from).forEach((it) => texts(it, take));
  };
  const never = (from: Piece): void =>
    texts(from, (text, it) => {
      if (NONE.test(text) && !UNREAD.test(text)) early.push(at(it));
    });

  /** Whether it is handed as it is to what writes a figure or reckons with it: then it is one, whatever its name. */
  const given = (above: readonly Piece[], it: Piece): boolean => {
    let i = above.length - 1;
    while (/^(TSNonNull|Chain|Parenthesized)Expression$/.test(above[i]?.type ?? '')) i--;
    const to = above[i];
    return to?.type === 'CallExpression' && to.callee !== it && (WRITERS.has(calls(to)) || RECKONS.has(calls(to)));
  };
  const above: Piece[] = [];
  const walk = (it: Piece): void => {
    if (/^(Import|ExportAll)/.test(it.type) || /^TS.*(Type|Interface|Alias)/.test(it.type)) return;
    if (it.type === 'CallExpression') call(it, above);
    else if (it.type === 'MemberExpression' && !it.computed && (figures.has(nameOf(it)) || given(above, it))) {
      const parent = above.at(-1);
      if (!(parent?.type === 'CallExpression' && parent.callee === it)) {
        const whole = bare(one(it, 'object'));
        const from = whole?.type === 'MemberExpression' && !whole.computed ? `${nameOf(whole)}.` : '';
        tell(it, from + nameOf(it), above);
      }
    } else if (it.type === 'Identifier') {
      if (given(above, it) && !/^(m|market)$/.test(nameOf(it))) tell(it, nameOf(it), above);
    } else if (it.type === 'ConditionalExpression' || it.type === 'IfStatement') {
      const way = whileUnread(code.slice(one(it, 'test')!.start, one(it, 'test')!.end)),
        said = way && one(it, way);
      if (said && said.type !== 'ConditionalExpression') never(said);
    } else if (it.type === 'Property' && /^(loading|unknown|unread|missing|failed)$/.test(nameOf(one(it, 'key')))) never(one(it, 'value')!);
    if (/^(Literal|JSXText|TemplateLiteral)$/.test(it.type)) {
      const text = wordsIn(it);
      if (UNREAD.test(text)) says += 1;
      if (/^[+−-]?\$0(\.0+)?$/.test(text)) byHand.push(at(it));
    }
    above.push(it);
    partsOf(it).forEach(walk);
    above.pop();
  };
  if (isPiece(program)) walk(program);
  const asks = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(ASKS)?.length ?? 0;
  return { told, asks, says, mixed, cut, byHand, early };
}

// ---------------------------------------------------------------- what stands there now

/*
 * Under the words or the name on the left, each file tells the figures on the right: "Fee" → fee. `=net` is a name in the code, `.net` a field, `net()` a
 * function; `neg#0:` before a figure says that it goes in there turned round, `pct·1` that it is written with one digit.
 *
 * Whoever tells another figure under the same words is told of it here. Is the new one right? Then write both lists again with
 * `TOLD=write node_modules/.bin/vitest run src/next/laws-source.test.ts`, and read each line that changed: a wrong figure is written down as gladly as a
 * right one. New words, new files and words that go need nothing.
 */
const TOLD = `
`;
/** How often each file asks whether something is read, and how often it says that it isn't. */
const READING = `
`;
/** Right as they stand, though they break a law by their looks. Whoever adds one says why. */
const RIGHT: readonly string[] = [
  // A name that stands for something else there: a fee in a coin, a size typed in dollars, a result as a share, a level of the chart, a price in dollars.
  'live/moves/sending/rows.ts many(one.fee, one.coin) — dollars, written as a size',
  'ui/desk/PriceFrom.tsx cash(t.size) — a size, written as dollars',
  'ui/desk/after/SaidWas.tsx add(said.price, said.fees) — a price with dollars',
  'ui/desk/chart/Chart.tsx price(k.value) — dollars, written as a price',
  'ui/desk/chart/Chart.tsx price(mark.value, m) — dollars, written as a price',
  'ui/desk/parts/Levels.tsx price(r.value, m) — dollars, written as a price',
  'ui/desk/parts/Shared.tsx pct(t.result) — dollars, written as a share',
  'ui/desk/parts/scans.ts pct(row.funding, 1) — dollars, written as a share',
  'ui/glass/activity-story.tsx cash(s.price, true) — a price, written as dollars',
  'ui/glass/stage-taken.tsx pct(t.result, 1) — dollars, written as a share',
  'ui/glass/sums.tsx many(x.price, 6) — a price, written as a size',
  'ui/phone/taken.tsx pct(t.result, 1) — dollars, written as a share',
  'ui/you/news.tsx many(f.price, 10) — a price, written as a size',
  // Whole dollars on purpose: an example, the calendar's narrow days, and what may leave, never told as more than it is.
  'live/say/reader.ts usd(round(free.equity / 100n, 0))',
  "ui/glass/activity-days.tsx cash(round(of, 0, 'half-up'), true)",
  "ui/glass/activity-days.tsx cash(round(mul(of, '0.001', 'half-up'), 0, 'half-up'), true)",
  "ui/glass/stage-lists.tsx cash(may.amount).replace(/\\.\\d+$/, '')",
  // A zero that is one: what writes an amount, the line of zero in a chart, a trade that is closed, no trade at all.
  "live/reading/open.ts usd('Your trades', x.trades ?? '0')",
  "ui/desk/Review.tsx cash(v.margin && add(v.margin, v.waits ?? '0'), true)",
  "ui/desk/core.tsx '$0.00'",
  "ui/glass/hero-ink.ts '$0'",
  "ui/glass/money-picture.tsx many(summed(all.map((y) => y.amount)) ?? '0', 5)",
  "ui/phone/home.tsx '$0'",
  "ui/replay/charts.tsx '$0.00'",
  "ui/replay/format.ts '$0.00'",
  "ui/replay/format.ts '$0'",
  // Only as wide as the figure that comes, and hidden from everybody.
  "ui/first/before.tsx dollars(account?.everything ?? '0', 0)",
  // A page that no engine fills yet. Whoever fills it says here what isn't known, instead of a zero.
  "ui/glass/sums.tsx many(x.amount ?? '0', 5)",
  "ui/glass/sums.tsx many(x.left ?? '0', 5)",
  // A name of the code's own, and words that say what isn't there because it couldn't be read.
  "live/copy/look-only.ts 'no stop'",
  "live/risk/walk.ts 'no stop'",
  'ui/columns/state.tsx `no ${no.why}`',
  "ui/columns/state.tsx 'no'",
  "ui/desk/chart/Chart.tsx 'No candles'",
  "ui/phone/coin.tsx 'No price right now'",
  "ui/sheet/histories.ts 'none'",
  // What to do next, whatever could be read.
  'ui/you/parts.tsx "Add an authenticator"',
  "ui/you/words.ts 'Nothing else is asked. A passkey on this device closes that in a minute.'",
];

// ---------------------------------------------------------------- the laws

const HOW =
  'Is the code right and this list old? Then write the lists again, as the comment above TOLD says, and read each line that changed';
const SCREENS = /^(ui|live)\/(?!.*(\.(test|testkit|fixtures)\.|\/recorded\/)).*\.tsx?$/;
const texts = new Map<string, string>();
const all = new Map<string, Read>();
/** A list by its file: each stands on a line of its own, and what belongs to it on the lines after it. */
const listed = (list: string): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  let lines: string[] = [];
  for (const line of list.split('\n').filter(Boolean))
    if (line.startsWith('  ')) lines.push(line.slice(2));
    else out.set(line, (lines = []));
  return out;
};
const cellsOf = (line: string): [words: string, figures: string[]] => [
  line.slice(0, line.lastIndexOf(' → ')),
  line.slice(line.lastIndexOf(' → ') + 3).split(' | '),
];
/** What stands in the code now, put into the lists above. */
function writeAgain(): void {
  const lists = {
    TOLD: [...all].flatMap(([file, { told }]) =>
      told.size ? [file, ...[...told].map(([words, figures]) => `  ${words} → ${[...figures.keys()].join(' | ')}`).sort()] : [],
    ),
    READING: [...all].flatMap(([file, { asks, says }]) => (asks || says ? [`${file} → ${asks} | ${says}`] : [])),
  };
  const file = join(NEXT, 'laws-source.test.ts');
  let text = readFileSync(file, 'utf8');
  for (const [name, lines] of Object.entries(lists)) {
    const start = text.indexOf(`const ${name} = \``) + `const ${name} = \``.length;
    const safe = lines.join('\n').replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
    text = `${text.slice(0, start)}\n${safe}\n${text.slice(text.indexOf('`;', start))}`;
  }
  writeFileSync(file, text);
}
beforeAll(() => {
  for (const it of (readdirSync(NEXT, { recursive: true }) as string[]).map((path) => path.split(sep).join('/')).sort())
    if (/\.tsx?$/.test(it) && !/\.test\./.test(it)) texts.set(it, readFileSync(join(NEXT, it), 'utf8'));
  // To the types an amount is a string. Whatever is called one anywhere is one here by its name.
  const figures = new Set<string>();
  for (const code of texts.values())
    for (const [, name] of code.matchAll(/\b(\w\w+)\??: (?:null \| )?Dec\b/g)) if (!ELSE.has(name!)) figures.add(name!);
  for (const [file, code] of texts) if (SCREENS.test(file)) all.set(file, read(code, file, figures));
  if (process.env.TOLD === 'write') writeAgain();
}, 60_000);

/** Everything of one kind that breaks a law, without what is known to be right. A place is known by its file and its text, so that it may move. */
const breaks = (law: 'mixed' | 'cut' | 'byHand' | 'early'): string[] =>
  [...all.values()].flatMap((it) => it[law]).filter((it) => !RIGHT.includes(it.replace(/:\d+/, '')));

// Catches: a size written as dollars, a price as a percentage, a fee added to a price; to the types all of them are strings.
it('writes a figure as what it is: dollars as dollars, a price as a price, a size as a size', () => {
  expect(breaks('mixed')).toEqual([]);
});

// Catches: "$1,204.5" for $1,204.56: a digit cut off after the figure is written, or its cents rounded away before; each is still a figure.
it('writes a figure to its last digit', () => {
  expect(breaks('cut')).toEqual([]);
});

// Catches: "$0.00" for what nobody read; a zero of the code's own looks like one that was read.
it('writes no zero of its own', () => {
  expect(breaks('byHand')).toEqual([]);
});

// Catches: "None", "No open orders" or "Set one" in the place that is there for what isn't read; #19364, #19506 and #19572 were of this kind.
it('says of what isn’t read that it isn’t, and never that there is none', () => {
  expect(breaks('early')).toEqual([]);
});

// Catches: another figure than before beside the same words, its sign turned, what stood before instead of after, a digit less; also on lines that no page
// of `laws-told.test.tsx` draws, and in seconds.
it('tells under the same words the figure it told there', () => {
  const list = listed(TOLD),
    other: string[] = [];
  let gone = 0,
    lines = 0;
  for (const [file, was] of list)
    for (const [words, right] of was.map(cellsOf)) {
      const here = all.get(file)?.told.get(words);
      lines += 1;
      if (!here) gone += 1;
      for (const [figure, start] of here ?? [])
        if (!right.includes(figure)) other.push(`${file}:${lineAt(texts.get(file)!, start)} “${words}” tells ${figure}; it told ${right.join(' | ')}`);
    }
  expect(other, HOW).toEqual([]);
  // Whoever renames a file or its words needs no new line. But a law that finds hardly any of them has gone blind.
  expect(gone, HOW).toBeLessThan(lines / 4);
});

// Catches: a question "is it read?" that is gone, or its answer: what isn't read then reads as none, as nothing, or as now; it still draws, and every type
// still fits.
it('goes on asking whether something is read, and saying that it isn’t', () => {
  const silent: string[] = [],
    list = listed(TOLD);
  for (const [file] of listed(READING)) {
    const [name, [asked, said]] = cellsOf(file) as [string, [string, string]];
    const now = all.get(name);
    // Where words went as well, a part of the page went, and its questions with it.
    if (!now || list.get(name)?.some((line) => !now.told.has(cellsOf(line)[0]))) continue;
    if (now.asks < Number(asked)) silent.push(`${name} asks ${now.asks} times whether something is read; it asked ${asked} times`);
    if (now.says < Number(said)) silent.push(`${name} says ${now.says} times that something isn’t read; it said so ${said} times`);
  }
  expect(silent, HOW).toEqual([]);
});
