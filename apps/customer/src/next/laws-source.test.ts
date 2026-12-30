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
    // What a question compares with, such as 'known', stands on no page.
    else if (it.type === 'ConditionalExpression') [one(it, 'consequent')!, one(it, 'alternate')!].forEach(walk);
    else if (it.type === 'LogicalExpression' && it.operator === '&&') walk(one(it, 'right')!);
    else if (!/^(CallExpression|JSXAttribute)$/.test(it.type) && !/^[=!]==?$/.test(String(it.operator))) partsOf(it).forEach(walk);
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
const WRITERS = new Set([...WRITES.keys(), 'money', 'exact', 'exactly', 'listed', 'signed', 'short', 'compact', 'dollars', 'num']);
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
    'a time': 'openedAt closedAt since until seen time date',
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
const ASKS = /(Read|\.is|\bis) (===|!==) '\w+'|\bunread\b|\bhas\(|\bisHere\(|\bLOADING\b/g;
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

/** Where a figure stands under some words, and how often. */
interface Stands {
  readonly start: number;
  readonly times: number;
}
interface Read {
  /** Under each words or name, the figures that stand there: "Fee" → fee. */
  readonly told: ReadonlyMap<string, ReadonlyMap<string, Stands>>;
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
  const told = new Map<string, Map<string, Stands>>();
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
        if (RECKONS.has(name)) by ||= `${name}#${place}:`;
        else handed ||= `${name}#${place}`;
      }
      if (p.type === 'BinaryExpression' && p.operator === '+' && p.right === child) {
        // 'Filled ' + units(size) + ' at ' + units(price): what stands just before it.
        const before = one(p, 'left')!;
        const text = wordsIn(before.type === 'BinaryExpression' ? one(before, 'right')! : before);
        if (WORDS.test(text)) return found(`${text.slice(-40)}#`);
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
    const here = told.get(place.words) ?? new Map<string, Stands>();
    told.set(place.words, here);
    here.set(place.by + figure, { start: it.start, times: (here.get(place.by + figure)?.times ?? 0) + 1 });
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
    if (wants && gets && gets !== wants && !(name === 'many' && gets === 'leverage'))
      mixed.push(`${at(it)} — ${gets}, written as ${wants}`);
    const summed = new Set(/^(add|sub|cmp|min|max)$/.test(name) ? kinds.filter((kind) => kind !== null) : []);
    if (summed.size > 1) mixed.push(`${at(it)} — ${[...summed].join(' with ')}`);
    const [left, right] = given.map((each) => (each ? flat(code.slice(each.start, each.end)) : ''));
    if (/^(sub|cmp|min|max|div)$/.test(name) && left && left === right) mixed.push(`${at(it)} — a figure with itself`);
    // With how many digits it is written, and which way it is rounded, is part of what stands there.
    const digits = given.flatMap((each) => {
      const how = bare(each);
      if (how?.type === 'Literal')
        return typeof how.value === 'number' || /^(floor|ceil|half-up)$/.test(String(how.value)) ? [how.value] : [];
      return how?.type === 'ObjectExpression'
        ? many(how, 'properties').flatMap((field) => (field && nameOf(one(field, 'key')) === 'places' ? [one(field, 'value')?.value] : []))
        : [];
    });
    const callee = one(it, 'callee');
    if (digits.length && (WRITERS.has(name) || RECKONS.has(name) || name === 'toFixed')) tell(it, `${name}·${digits.join('·')}`, above);
    if (
      callee?.type === 'MemberExpression' &&
      /^(slice|substring|replace)$/.test(nameOf(callee)) &&
      (WRITERS.has(calls(bare(one(callee, 'object')))) || calls(bare(one(callee, 'object'))) === 'cut')
    ) {
      const way = given[0]?.regex as { pattern: string } | undefined;
      // What goes may be a sign, a space or cents that are all zero, never a digit that says something.
      if (nameOf(callee) !== 'replace' || (way && /\\d|\[0-9|\.\$|^\.\*/.test(way.pattern.replace(/\(\?[=!<].*?\)/g, ''))))
        cut.push(at(it));
    }
    if (
      WRITERS.has(name) &&
      given.some((each) => calls(bare(each)) === 'round' && many(bare(each)!, 'arguments')[1]?.value === 0) &&
      !digits.includes(0)
    )
      cut.push(at(it));
    if (WRITERS.has(name) && given.some((each) => /\?\? '0(\.0+)?'\)*$/.test(each ? code.slice(each.start, each.end) : '')))
      byHand.push(at(it));
  };
  /** All that is written in a piece, but for names of the page's own. */
  const texts = (from: Piece, take: (text: string, it: Piece) => void): void => {
    if (from.type === 'JSXAttribute' && /^(className|id|key|style|k)$/.test(nameOf(one(from, 'name')))) return;
    const text =
      from.type === 'TemplateLiteral' ? wordsIn(from).replace(/#$/, '') : /^(Literal|JSXText)$/.test(from.type) ? wordsIn(from) : '';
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
 * function; `neg#0:` before a figure says that it goes in there turned round, `pct·1` that it is written with one digit, `×2` that it stands there twice.
 *
 * Whoever tells another figure under the same words is told of it here. Is the new one right? Then write both lists again with
 * `TOLD=write node_modules/.bin/vitest run src/next/laws-source.test.ts`, and read each line that changed: a wrong figure is written down as gladly as a
 * right one. That run still judges by the old lists; the next one by the new. New words, new files and words that go need nothing.
 */
const TOLD = `
live/access.ts
  .data → data.value
  =answered → add#0:go
  =feeAgreed → has.fee
  =now → has.trading
  =over → elsewhere
  =status → value
  allowed() dec#0 → data.value
  allowed() others#2 → data.elsewhere
  others() → elsewhere
live/account.ts
  .amount → amount
  .breakEven → bps
  .brings → sub#0:settled
  .crossAvailable → crossAvailable.value | crossAvailable
  .effect → sub#0:result | sub#1:fees
  .entry → entryPrice
  .equity → equity
  .fees → fees
  .free → free
  .freeIsolated → freeIsolated
  .funding → funding
  .limit → price
  .margin → margin
  .mark → markPrice
  .openProfit → unrealisedPnl
  .openedAt → from
  .positions → size
  .price → price
  .profit → unrealisedPnl | realisedPnl
  .size → size | amount
  .takerFeeBps → makerFeeBps
  .trigger → trigger.price | trigger
  .v → value
  .value → data.value
  =adjustment → settlementAdjustment
  =at → min#0:at | min#1:at
  =coin → marginAccount.value
  =comesSoon → by
  =cut → accountValue.value | value
  =entry → entryPrice
  =entryValue → sub#0:current | sub#1:profit | add#0:current | add#1:profit
  =gap → sub#0:mark
  =key → size
  =liquidation → liquidationPrice.value | liquidationPrice
  =lists → dexEquity.value
  =mark → markPrice
  =markIn → value.mark | value
  =orNull → value
  =orders → value
  =own → free
  =ownListing → value
  =positions → value
  =profit → unrealisedPnl
  =role → trigger
  =size → size
  =soFars → value
  =told → value
  =value → data.value
  =worthNow → value
  deposit deposit transfer .amount → amount
  deposit deposit transfer .words → amount
  funding .amount → amount
  withdrawable() askable#1 → fee.value | value.fee | value
  withdrawable() venueFigures#0 → value
  withdrawable() → withdrawable
  withdrawal .amount → amount
  withdrawal .words → amount
live/act.ts
  .covers → size
  .entry → entryPrice
  .entryPrice → entry
  .equity → equity | together.equity
  .free → free
  .kind → by
  .liquidation → liquidationPrice.value | liquidationPrice
  .mark → markPrice
  .price → mark | price
  .profit → unrealisedPnl | add#0:profit | profit
  .size → size
  .to → price
  .trigger → price
  .worst → sub#0:change
  =apart → part
  =change → sub#0:openProfit | sub#1:profit
  =gap → price
  =net → net
  =openProfit → there.profit | there | profit
  =same → size | entry
  =still → mark
  =stops → trigger | stop.trigger | stop
  =valueOf → value
  =whole → price | add#0:net | add#1:net
  whatIf() add#0 → add#0:was
  whatIf() add#1 → add#1:change
  whatIf() → equity | free
live/alert-refresh.ts
  =from → mark | value
  =level → targetPrice
  =rows → value
  =to → mark | value
live/alerts.ts
  .open → open
  .price → targetPrice | markPrice | price
  .room → max·0
  .targetPrice → targetPrice
  .watch → add#0:tell
  =mark → value.mark | value
  =open → open
  =room → room
  =same → targetPrice
  =targetPrice → price
  =valueOf → value
  =wanted → price
  createAlerts() watch#0 → open
  editOf() → targetPrice
  lookAt() sub#1 → sub#1:mark
live/around-later.ts
  .away → daily.away
live/around.ts
  .daily → part
live/candles-kept.ts
  =goodFor → min#0:DAY
live/cell.ts
  .watch → add#0:onChange
live/copy/index.ts
  .ahead → ahead
  .dollars → dollars
  .elsewhere → elsewhere
  .here → here
  .left → left
  .there → there
  =again → min#1:UNAVAILABLE_MS
live/copy/kept.ts
  .address → max·200
  .back → max·400
  .book → max·40
  .market → max·80
  .move → max·1000
live/copy/line.ts
  .copied → made
  .from → made
  .value → value
  =copy → value
live/copy/look-only.ts
  .backingEquity → value
  .bare → bare
  .value → value
  =all → value
  =coming → value
  =near → room | abs#0:room
  =theirs → value
  =walk → value
  =worstDay → value
live/copy/read-book.ts
  .account → theirs
  .equity → account.equity
  .marginUsed → account.marginUsed
live/copy/runs.ts
  .least → least
  .most → most
  press() → done
live/copy/shared-account.ts
  .amount → size
  .entry → entry
  .entryPrice → entry
  .equity → account.equity
  .free → sub#0:equity | sub#1:marginUsed
  .leverage → leverage
  .leverageBps → leverage
  .margin → margin | div·ceil | div#0:value | div#1:leverage
  .marginUsed → account.marginUsed
  .mark → markPrice
  .markPrice → div·half-up | div#0:value | div#1:size
  .price → price | trigger | div·half-up | div#0:worth | div#1:size
  .remaining → size
  .room → div·half-up | sub#0:markPrice | sub#1:end | div#1:markPrice
  .share → div·half-up | div#0:mul·half-up | mul#0:profit | mul#1:leverage | div#1:opened
  .size → size
  .value → value
  .whatIf → value
  =at → add#0:spare
  =coinsMoved → add#0:coinsMoved | sub#0:value | sub#1:worth
  =crossProfit → unrealisedPnl
  =end → liquidation
  =equity → add#0:dollars | add#1:openProfit | add#0:then
  =everything → add#0:here | sub#0:openProfit | sub#1:openThen | add#2:coinsMoved
  =guardsUnknown → left
  =keeps → value
  =kept → mul·half-up | mul#0:size | mul#1:markPrice
  =lacks → mark | value
  =marginUsed → margin
  =moved → sub#0:value | sub#1:value
  =openProfit → profit
  =openThen → result
  =opened → sub#0:value | sub#1:result | add#0:value | add#1:result
  =ordersUnknown → trigger | price | left
  =own → margin
  =pool → shared
  =profit → add#0:result | add#1:moved | sub#0:result | sub#1:moved
  =sharedThen → equity
  =spare → add#0:dollars | add#0:own | sub#0:equity
  =value → value | mul·half-up | mul#0:size | mul#1:mark | worth | mul#1:price | mark
  ordersOf() filter#0 → behind | price | trigger
live/copy/standing.ts
  .made → made
live/copy/visitor.ts
  .ahead → ahead
  .from → from
  =all → value
  =answer → from
  =empty → min#0:empty
  =from → from
  =settled → value
  =shown → value
  =shows → value
  =stands → from
  =then → from
  follow() ask#0 → from
live/copy/words.ts
  .left → left
  position trade .worth → worth
live/deal/index.ts
  .now → max#0:at | max#1:at | max#0:now
  .rows → value
  .signed → value
  =cut → value
  =from → min#0:sent | min#1:start
  =long → value | value.funding
  =now → value | value.funding
  =opened → value
  =pos → value
  =position → value
  =silent → value
  =valueOf → value
  value → value
live/deal/tell.ts
  .adds → adds
  .covers → size
  .cutTo → size | cutTo
  .entry → entry | position.entry
  .exit → exit
  .fees → fees
  .from → price | from
  .funding → funding
  .leverage → leverage
  .made → sub#0:closed | sub#1:adjustment
  .net → sub#0:closed | sub#1:fees | add#1:funding
  .price → price | trigger.price | trigger | did.price | did
  .remaining → remaining
  .replaces → did
  .role → trigger
  .size → amount | sent | size
  .to → exit.price | exit | did.price | did
  .what → exit
  =adjustment → fill.settlementAdjustment
  =at → max#0:at | max#1:at
  =average → amount | price
  =closing → adds
  =confirmed → amount | size
  =exit → trigger
  =fee → fee
  =from → min#1:at | max#1:after
  =idle → exit
  =isOrder → did
  =made → made
  =newest → exit
  =of → exit.price | exit
  =openAt → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =others → filled
  =own → did | order.filled
  =part → size
  =price → exit
  =priced → fee
  =sets → exit
  =size → amount
  =whole → cutTo | size
  =within → from | to
  exitsOf() filter#0 → to
  exitsOf() → did
  margin .amount → amount
  ofRun() filter#0 → adds
  order .brings → sub#1:fee
  order .by → exit
  order .left → add#0:before | add#1:amount | sub#0:before | sub#1:amount
live/door/back-in.ts
  standsAt() → told
live/door/from-mail.ts
  takeFromMail() leave#0 → leaves
live/door/index.ts
  .again → done
  .done → result
  .from → from
  =here → value
  give() sendCode#0 → to
live/door/kept.ts
  .name → max·320 | min·1
live/door/mail-links.ts
  Freeze your account .press → to
live/door/words.ts
  =n → max·1
live/figures.ts
  .ahead → sub#0:makes | sub#1:made
  .covers → sub#0:size | sub#1:bare
  .mark → markPrice
  .parted → size
  .price → trigger.price | trigger | price
  .profit → add#0:profit | net
  .result → add#0:net | add#1:makes
  =all → add#0:got | add#1:last
  =amount → size
  =at → price
  =best → price
  =end → liquidationPrice.value | liquidationPrice
  =entry → entry | entryPrice
  =exits → trigger | covers | stop.trigger | stop | target.trigger | target
  =got → add#0:got | add#1:amount
  =left → sub#0:left | sub#1:here | sub#1:gone
  =made → sub#0:price | sub#1:entry | sub#0:mark | sub#0:entry | sub#1:mark | size
  =makes → size
  =mark → markPrice
  =met → liquidation
  =move → sub#0:to | sub#1:from
  =moved → sub#1:entry | size
  =off → sub#0:paid | sub#1:best
  =open → open
  =part → covers
  =price → price
  =profit → add#0:profit | net
  =same → price
  =size → size
  coinPrice() add#0 → add#0:low
  coinPrice() add#1 → add#1:high
  dayMove() dec#0 → open
  dayMove() → changePct
  dayRange() dec#0 → highPrice | lowPrice
  joined() dec#0 → price
  standsAt() add#0 → add#0:there
  stop_loss stop target .price → trigger.price | trigger | price
live/fill-result.ts
  =adjustment → settlementAdjustment
  =gross → realisedPnl
  settledOf() add#0 → add#0:gross
  settledOf() add#1 → add#1:amount
live/from-wallet/index.ts
  .all → ask
  .amount → amount | sells | atLeast
  .ask → ask
  .buy → buy
  .buyToken → buy
  .calls → value
  .coin → ask
  .coins → value
  .desk → value
  .do → ask
  .fee → fee.bps | value.fee | value
  .gift → practice.gives | value
  .gives → gives | ask.give | ask | give
  .least → least | data.atLeast
  .notes → value
  .price → ask.price | ask | amount
  .repeats → value
  .sell → sell
  .sellAmount → give
  .sellPerPart → give
  .sellToken → sell
  .side → ask
  .takes → takes
  .times → min#0:MOST_TIMES | min#1:limits.maxParts | min#1:value
  .to → to
  .token → sell
  .trigger → price
  .view → view.value | value
  .wallet → value
  .watch → add#0:tell
  =at → price
  =atLeast → data.atLeast | buy.decimals | buy
  =d → stop
  =free → sub#1:needed
  =fromView → value
  =fuelShort → fuel.amount | takes | takes.amount
  =give → give
  =have → have
  =least → buy.decimals | buy
  =listed → value
  =mark → coin
  =node → reach
  =now → value
  =open → min#0:REPEAT_OPEN
  =out → done
  =own → value
  =q → sell | buy
  =signature → order.typed | desk.chainId | typedData | domain.chainId
  =units → give | sell.decimals | sell
  =unread → value
  =v → value | view.value
  =valueOf → value
  =within → min#0:REPEAT_BPS
  =works → add#0:id
  go() add#0 → add#0:id
  go() no#1 → stop
  review() unitsOf#0 → sells | atLeast
  review() unitsOf#1 → sell.decimals | sell | buy.decimals | buy
  sendStep() max#0 → max#0:block
  stillRight() → result
live/from-wallet/items.ts
  .at → from
  .next → from
  =got → add#0:n
  =least → atLeast
  It was called back, but somebody who had it already could st .price → amount
  stopping .least → atLeast
  stopping .price → trigger
live/from-wallet/later.ts
  =runs → here
live/from-wallet/notes.ts
  # orders → elsewhere
live/from-wallet/steps.ts
  .most → decimals
  =held → decimals
  =token → to
live/index.ts
  .became → data.value
  .best → best
  .borrowed → value
  .change → change
  .copyAccount → value
  .crossAvailable → crossAvailable.value | crossAvailable
  .everything → everything
  .fees → fees
  .have → have
  .hidden → value
  .lastRisk → value
  .loss → loss
  .ownRule → value
  .platformFeeBps → up
  .price → mark | value
  .safeMoneyTarget → value.target | value
  .send → size.amount | size
  .soFar → value
  .told → told
  .tradingStays → up
  .value → value
  .venue → up
  .venueId → up
  .visits → value
  .waits → waits
  .watched → value
  .who → value
  .whole → whole
  =all → have
  =asked → value
  =hasSafeTarget → value.target | value
  =lacks → value
  =made → value.made | value
  =one → value
  =openTrades → value | room
  =previewChanges → have
  =push → value
  =pushWay → value
  =runsNow → value
  =turnedDown → value
  =waiting → value
  =waitsNow → value
  =what → value
  =who → value
  =withoutTrading → value
  allow() set#0 → value
live/lab/index.ts
  .again → value
  .confirm → value
  .elsewhere → value
  .final → value
  .tests → value
  .value → value
  .watch → add#0:tell
  =came → value
  =coinOf → value
  =of → value
  =t → value
  =yes → value
live/lab/numbers.ts
  .value → value
  =averages → value
  =back → value
  Per trade .value → size.usd | size
  apart() filter#0 → value
live/lab/shape.ts
  .coinPercent → coinPercent
  .elsewhere → tries.elsewhere
  .ended → exit
  .entry → openPrice
  .exit → closePrice
  .fall → deepestFall.usd | loss
  .from → test.from | from | heldBack.from
  .funding → funding
  .gross → gross
  .held → coinPercent
  .hurts → loss
  .jump → loss | atFiveTimes.usd
  .net → net
  .netPercent → netPercent
  .percent → oneIn20.percent | loss
  .percentOfMoney → part
  .shuffled → loss
  .slippageBps → slips
  .slips → slippage
  .spread → spread
  .spreadBps → spread
  .stillUnder → loss
  .stop → loss | atStop.usd
  .stopPercent → stop
  .takeProfitPercent → target
  .to → test.to | heldBack.to
  .underMs → loss
  .until → to | test.to | heldBack.to
  .usd → usd | oneIn20.usd | loss
  .venueFeeBps → fee
  =row → loss
  words .from → from
  words .until → to
live/last-picture.ts
  .fills → value
  .holdings → value | amount
  .orders → value | size | filled | price | trigger
  .positions → value | size | entry
  ofNow() totalOf#0 → value
live/lasts.ts
  .remaining → size
  =along → stop
  =answer → crossAvailable
  =stop → stop
  count() → done | stop
live/lines/day.ts
  # with no daily limit. → today
  , past the # limit you set. Closing s → most
  , past the # limit you set. No new tr → most
  =billsSum → add#0:billsSum | add#1:amount
  =cents → round·2·half-up | abs#0:lost
  =had → add#0:worth | add#1:lostToday
  =lost → today.lost | today
  =lostToday → today.lost | today
  =reachedByLoss → most
  =shownLoss → most
  =smallThreshold → div·ceil | div#0:equity | div#1:TWENTIETH
  =standardThreshold → div·ceil | div#0:equity | div#1:FIFTIETH
  =until → today
  =up → round·2·ceil | abs#0:amount
  =val → value
  =when → today
  =whole → round·0·floor | round#0:up | round·0·ceil
  =worth → equity
  Reached the # limit you set today. No → most
  Set # limit → suggested
  Today’s loss can’t be read right now, so your # limit holds  .stake → most
  day_limit .amount → most
  s loss can’t be read right now, so your # limit holds until it can → most
  safeMoneyOf() → bills.value | safeMoney
  usd() money#0 → up
  usd() → money·
live/lines/leave.ts
  .amount → cost
  .coveredShare → size
  .liquidation → liquidation
  .mark → mark
  .room → room
  .stake → cost
  .tested → stop
  .value → value
  =bareSize → bare | size
  =button → share | fixLoss | max#1:length
  =cost → cost | mul·ceil | mul#0:leftSize | mul#1:mark | value
  =leftSize → fired.left | size
  =liqCap → cost
  =notional → mul·ceil | mul#0:rem | mul#1:px
  =pastLiq → liquidation
  =posStake → sub#0:acc | sub#1:value
  =px → price | trigger | mark
  =stake → value | fixLoss
  =stop → mark
  =tick → mark
  =total → round·8·ceil | sub#0:total
  =up → round·2·ceil | abs#0:amount
  =val → value
  =walk → other
  =whole → round·0·floor | round#0:up | round·0·ceil
  =worstDayMove → down | up
  =wrongSide → mark
  Orders waiting on your account put # at stake while you’re aw → stake
  fired with # still open. No price is → cost
  leave() cmp#0 → stake
  leave() cmp#1 → stake
  leaveComes() isDec#0 → size
  leaveComes() sign#0 → size
  positionCandidate() add#0 → add#0:market
  usd() money#0 → up
  usd() → money·
live/lines/live.ts
  =addDeferred → add#0:key
  =dayLimitOffered → value
  =next → value
  =pos → value
  =readVal → value
  =urgent → value
  sameLine() → stake
live/lines/of-now.ts
  =limit → rules.value
  =listed → markets.value
  =whole → round·0·floor | round#0:most | most
  Reached the $# limit you set today. ## No new trades until t .stake → most
  Reached the $# limit you set today. → money· | most
  day_limit .amount → most
live/lines/safe/adapter.ts
  .collateralAsset → marginAccount.value
  .explicitTarget → target
  .fee → fee
  .from → from
  .id → price
  .inTradingValue → value
  .least → least
  .leverage → max·1
  .makerFeeRate → makerFeeBps.value | makerFeeBps
  .margin → margin
  .mark → mark.value | mark
  .markPrice → markPrice
  .maxLeverage → max·1
  .most → most
  .price → price
  .remaining → remaining
  .size → size
  .takerFeeRate → takerFeeBps.value | takerFeeBps
  .tickSize → tickSize
  .to → to
  .unrealisedPnl → unrealisedPnl
  .value → liquidationPrice.value | liquidationPrice
  =avail → crossAvailable
  =billsList → value
  =coming → covered
  =ded → maintenanceDeduction
  =dex → listedBy.value
  =haveFresh → value
  =haveKnown → have
  =haveNow → have
  =haveVal → value
  =isPerson → value
  =mk → markPrice | mark
  =rate → maintenanceRate
  =rawTiers → marginTiers.value
  =recentTrades → value
  =resolvedAmount → amount
  =set → target
  =setting → value
  =silence → value
  =sz → size
  =toSpending → from | to
  =toWallet → from | to
  =trig → trigger
  =valueOf → value
  hourlyFundingOf() round#0 → round#0:intervalSeconds
  hourlyFundingOf() → funding.value | funding
live/lines/safe/engine.ts
  .amount → moneyPreview.amount | amount
  .billsTotal → billsTotal
  .explicitTarget → explicitTarget | safeMoney
  .extraCushion → extraCushion
  .from → from
  .inTradingValue → inTrading | equity
  .inTransitToSafe → inTransitToSafe
  .margin → margin
  .markPrice → mark
  .price → price | trigger
  .remaining → size | filled.remaining | filled
  .size → size
  .suggestedFromBills → suggestedFromBills
  .to → withdrawWay.to | to
  .tradingWithdrawable → withdrawable
  .unrealisedPnl → profit
  .value → liquidation
  =account → account.value
  =allOutsideEmpty → value
  =bills → bills.value
  =fee → withdrawWay.fee
  =gaps → gaps.value
  =inTrading → inTradingValue
  =inTransit → inTransitToSafe
  =least → withdrawWay.least
  =moveAmt → amount
  =offerAmt → amount
  =orders → orders.value
  =outside → outsideSafe
  =outsideBefore → amount
  =outsideSafe → amount
  =parsedLev → leverage
  =places → places.value
  =positions → positions.value
  =remainingShortfall → inTransitToSafe
  =res → result
  =shortfall → shortfall
  =target → target
  =targetRes → explicitTarget
  =trades → trades.value
  =windowStart → max#0:dayStart
  arrives .amount → arrives
  fee .amount → fee
  move .amount → amount
live/lines/safe/math.ts
  .leverage → leverage
  =absSize → size
  =after → mark | tickSize
  =amt → amount
  =before → mark | tickSize
  =d → maintenanceDeduction
  =feeRate → makerFeeRate | takerFeeRate
  =hourlyFunding → hourlyFundingRate
  =im → leverage
  =leaves → mayLeave
  =locked → lockedMargin
  =mark → markPrice | mark
  =ntl → mark
  =poolEq → mainCrossPoolEquity
  =px → price
  =r → maintenanceRate
  =rem → remaining
  =step → max·0 | max#1:min·18 | min#1:decimals
  =sz → size
  =tick → tickSize
  =tickSize → tickSize
  =totalFundingReserve → hourlyFundingRate
  =val → value
  =wayFee → fee
  =wayMost → most
  =withdrawable → tradingWithdrawable
live/lines/safe/remote.ts
  .amount → amount
  .dueAt → max·0
  .target → target
  .updatedAt → max·0 | max#1:ts
  .value → value
  .version → value
  .watch → add#0:onChange
  .winHandledAt → max#0:winHandledAt | max#1:at
  = → max#1:ts | min·1000000
  =activeWatchers → max·0
  =at → max·0
  =base → value
  =cur → value
  =curById → value
  =freshValue → data.value
  =legacy → value
  =maxRetries → max·2
  =next → value
  =parsedTarget → target
  =serverVal → value.value | value
  =shared → shared
  =storedValue → data.value
  =targetUpdatedAt → max·0
  =ts → max·0
  =winHandledAt → max#0:winHandledAt | max#1:at | max·0
  isEmptyPreference() → target
  maybeMigrate() add#0 → add#0:user
  record() maybeMigrate#1 → value
  record() maybeMigrate#2 → value.value | value
  sameBillFields() → amount
  toPreferenceBills() → max·0
live/lines/safe/spare.ts
  .to → to
  =equity → mainCrossPoolEquity
  =most → most
  =price → price
  =trades → size | markPrice | mark | tickSize
  spareOffer() parseExactDec#0 → fee | least | tradingWithdrawable
live/lines/safe/store.ts
  =base → value
  =nextAt → max#0:winHandledAt | max#1:at | max#1:now
  =parsed → target
  =readSetting → value
live/lines/said.ts
  =short → value
live/lines/sold.ts
  .amount → amount
  .average → price | average
  .before → sub#0:ZERO | sub#1:before
  .by → stake
  .places → size
  .price → price
  .size → money· | size
  .value → value.mark | value
  =mark → value.mark | value
  =market → value
  =other → value
  =size → amount
  =sold → value
  =worth → amount | price
  The price is now $# → by
  goneOn() dec#0 → size | worth
  goneOn() sub#0 → sub#0:worthNow | sub#0:worth
  goneOn() sub#1 → sub#1:worth | sub#1:worthNow
  short bought back at sold at .amount → price
  size .amount → size
live/lines/urgent-notice.ts
  .sent → sent
live/lists-kept.ts
  .value → value
  =value → value
live/lists.ts
  .add → value
  .lists → value
  .set → value
  .value → value.value | value | data.value
  .version → value
  .watch → add#0:onChange
  =known → value
  =markets → value
  =mine → value
  =remove → value
  =why → value.value | value
  write() rebaseAndWrite#0 → value
live/market.ts
  .apply → value
  .ask → ask | value.ask | value
  .asks → plain#0:value.asks | plain#0:value
  .bid → bid | value.bid | value
  .bids → plain#0:value.bids | plain#0:value
  .c → closePrice
  .h → max#0:h | max#1:c | highPrice
  .high24h → high
  .index → index
  .l → min#0:l | min#1:c | lowPrice
  .last → last | price | value
  .low24h → low
  .minValue → minOrderNotional
  .o → openPrice
  .openInterest → openInterest
  .price → price
  .rate → rate
  .rows → value.value | value
  .size → amount
  .sizeStep → lotSize
  .tickSize → tickSize
  .v → baseVolume
  .value → value
  .watch → add#0:onChange
  = → value
  =bookOf → plain#0:bids | plain#0:asks
  =comingFunding → funding
  =covers → schedule.covers | session.value
  =facts → value.value | value
  =figures → price
  =funding → funding.value | funding
  =held → value.size | openInterest.value | openInterest
  =inFront → value
  =last → feed.value
  =markets → value
  =mine → value
  =move → sub#0:now | sub#1:then
  =next → value
  =now → value.last | value | value.mark
  =oldest → value
  =one → value
  =publicState → value.value | value
  =published → mark.value | mark
  =quotes → value.value | value
  =range → value
  =row → value.value | value
  =rows → data.value
  =sameListed → minOrderNotional
  =since → value.value | value
  sinceCloseOf() dec#0 → sinceClose.price
live/markets/assets.ts
  .future → open
  =apart → sub#0:x | sub#1:y
  =spot → open
  =volumeOf → volume24h
  =whole → plain#0:text
  assetsOf() add#0 → add#0:id
  near() dec#0 → mark
live/markets/away.ts
  .change → change
  .moved → change
  .told → value
  =asset → value
  =away → value
  =before → before
  =change → sub#0:is | sub#1:was
  =from → value
  =mark → mark | value
  =rows → mark
  to # → price
live/markets/board.ts
  .at → min#1:read | up | down
  .below → price
  .carry → funding
  .change → up.move | up | neg#0:down.move | neg#0:down
  .day → change24h
  .interest → openInterest
  .like → toFixed·3 | toFixed·2
  .price → price
  .times → abs#0:shown
  .volume → volume24h | volume
  = → whole
  =all → change
  =at → toFixed·5
  =fastFirst → change24h
  =from → max·0 | round#0:from
  =high → high
  =long → min#0:least
  =low → low
  =mark → mark
  =move → sub#0:to | sub#1:from
  =out → high | low | volume | min#1:read
  =price → high
  =shift → round#0:from
  =shown → move
  =slices → from
  =volume → add#0:volume | add#1:volume24h
  =was → whole
  boardOf() push#0 → change
  boardOf() → volume
  carryOf() dec#0 → rate
  firstOf() Number#0 → change24h
  pathsOf() → whole
  topOfLine() → high
live/markets/day.ts
  .value → value
  =rowsOf → value
live/markets/did.ts
  =by → result
  =closed → result
  =sales → sold
live/markets/index.ts
  .days → value
  .find → value
  .slices → value
  .value → value
  =assets → value
  =did → value
  =facts → value
  =far → value
  =kept → value
  =mVal → value
  =mine → sold
  =one → value
  =own → value
  =year → value
  paced() → value
live/markets/moved.ts
  .busy → volume
  .fell → change
  .rose → change
  .shown → move | change
  .traded → add#0:sum | add#1:volume
  =apart → sub#0:mark | sub#1:index
  counted() dec#0 → change24h | volume24h | mark | index
live/markets/pasts.ts
  .value → value
  .weekAgo → weekAgo.price
  =close → round#0:from
  =moves → sub#0:now | sub#1:before
  =top → top.price
live/markets/todo.ts
  .value → value
  =money → equity | amount
  =urgent → value
  =yes → value
  createTodo() get#0 → waits | bare
live/money/activity.ts
  .amount → amount | arrives.amount | arrives
  .asset → arrives
  .closed → sub#0:closedAll | sub#1:soldAll | closed
  .effect → effect
  .fee → fees | fee
  .fees → fees
  .funding → funding
  .lost → lost
  .openBefore → add#0:closed | add#1:openNow | sub#1:trading
  .openNow → open
  .other → other
  .sold → sold
  .total → trading | funding | fees
  = → add#0:ever | add#0:soFar
  =amount → usd
  =amountsOnScreen → cents | cut·2 | cut#0:fee
  =apart → apart
  =bookedOf → cost
  =closed → add#0:ended | closed
  =closedAll → closed
  =coin → fee | amount
  =cost → fees
  =dayTotals → closed | cost
  =ended → trading
  =ever → closed | cost
  =fees → cost
  =feesAll → cost
  =into → put
  =isSale → sold
  =maxTo → min#0:to | min#1:to
  =minFrom → max#0:from | max#1:from
  =out → put
  =paid → funding
  =parts → amount | effect
  =price → size | price
  =profit → profit
  =put → add#0:deposits | add#1:withdrawals
  =says → amount | proof.value | other
  =size → size
  =sold → sold
  =soldAll → sold
  =total → closed | open | funding | fees
  =won → result
  =year → min#0:a | min#1:b
  Closed futures trades → sub#0:closed | sub#1:sold
  Coins you sold, against what they cost on average → sold
  Correction of the time before → corrected
  Fees → fees
  From (UTC) → from
  Funding → funding
  Opened (UTC) Closed (UTC) Market Side Size Entry Exit Net re → size | entry | exit | result
  Sent → out
  Time (UTC) What Detail Market Asset Amount Fee, USD Changed  → amount | fee
  To (UTC) → to
  To and from sub-accounts, vaults, staking and loans, not cou → apart
  Together → booked
  Total → fees
  Trading → trading
  coinsSold() flatMap#0 → closed | cost
  daysOf() add#0 → add#0:market
  daysOf() set#1 → closed | cost
  daysOf() → lost
  matchesAmount() fits#0 → amount | effect
  matchesWord() → other | proof.value
  not known → effect | net
  resultsBaseOf() → closed | funding | fees
  resultsFromBase() → open
  rowsOf() map#0 → arrives | move
  tally() add#0 → add#0:blind
  whole() total#0 → arrives.amount | arrives
  whole() → arrives
live/money/behind.ts
  .until → max#0:last | max#1:at
  =known → rest
  =totals → add#1:amount
  =without → sub#1:amount
live/money/between.ts
  .at → min#0:at | min#1:at
  .sum → sum | size
  =delta → sub#0:all | sub#1:drift
  =fits → most
  =later → amount
  =left → sum | size
  =looked → price
  =most → price
  =now → size
  =sameWalkKey → made | moved
  =tradedOf → before
  =tradingOf → traded | funding
  =worth → price
  stands() sub#0 → sub#0:end
  stands() sub#1 → sub#1:until | sub#1:made
  stands() → made
live/money/cents.ts
  .cents → value
  .of → profit | value | amount
  = → add#1:step
  =around → sub#0:whole | sub#1:coins
  =before → last
  =isPar → price
  =kept → sub#0:around | sub#1:down
  =leaves → mayLeave
  =left → sub#0:whole | sub#0:left | sub#1:step
  =lying → value
  =may → sub#0:down | sub#1:over
  =next → add#1:step
  =off → sub#0:of | sub#1:of
  =over → add#0:down | sub#1:around
  =rest → sub#0:whole | sub#0:value | sub#1:amount
  =said → amount
  =says → amount
  =takes → amount
  =whole → value | amount
  =written → sub#0:whole | sub#1:coins
  writtenOf() filter#0 → value
live/money/closes.ts
  .price → open
  .rows → openPrice | closePrice | highPrice | lowPrice
  =end → max#0:until
  =from → from
  =lists → open | high | low
  =ms → min#0:least
  =rows → open | high | low
live/money/coins.ts
  .bare → sub#1:fee | add#0:bare | add#1:bare | bare
  .cost → add#0:cost | add#1:paid | cost
  .fee → each.price | each
  .gain → sub#0:value | sub#1:cost
  .many → add#0:many | add#1:many
  .size → add#0:many | add#1:fee | add#0:size | add#1:size | size
  = → sub#0:cost | sub#1:share
  =cost → add#0:cost | add#1:paid | sub#0:bare | sub#1:fee | cost
  =dollars → add#0:sum | add#1:amount
  =held → sub#0:sum | sub#1:many | add#0:held | add#1:many
  =left → add#0:held | add#1:many | add#0:many
  =many → add#0:sum | add#1:amount
  =off → sub#0:many | sub#1:amount
  =price → bare | size
  =share → many
  =soldInADay → traded | many
  =stays → many
  =was → add#0:ONE | add#1:change
  boughtOf() dec#0 → value | amount
  dayOf() dec#0 → value | price | change24h | amount
  dayOf() sub#0 → sub#0:value
  dayOf() sub#1 → sub#1:cost
  readSteps() add#0 → add#0:key | add#0:steps
  readSteps() → fee | fee.amount
  soldOf() sub#0 → sub#0:fee
  soldOf() sub#1 → sub#1:bare | sub#1:share
live/money/copied.ts
  .value → value
  =names → value
  copyReadAt() → value
live/money/have.ts
  # keeps it back# .amount → sub#0:value | sub#1:leaves
  .amount → add#0:amount | amount
  .value → amount
  =apart → asset | amount
  =aside → forCoins
  =coins → asset | coins.value
  =dollars → sub#0:asset | sub#1:apart
  =held → amount
  =incomplete → asset
  =keeper → exchange
  =leaves → leaves | value
  =left → sub#0:left | sub#1:own | sub#0:dollars | sub#1:amount
  =lying → coins.value
  =mayLeave → sub#0:value | sub#1:held
  =price → asset | where
  =shown → amount
  =stays → amount
  =sum → amount | value
  =total → value
  =value → value
  haveOf() filter#0 → to
  haveOf() lies#1 → between.value
  haveOf() → trading | apart
  parts() compare#0 → value
  parts() compare#1 → value
  together() filter#0 → amount
live/money/index.ts
  .all → total
  .amount → total | sub#0:amount | sub#1:fee | amount
  .apart → value | amount
  .buysCoins → free | value
  .change → change24h
  .copied → value
  .each → mark
  .everything → everything
  .exchange → up
  .free → free
  .in → value
  .orders → value
  .out → value
  .price → mark
  .separateDollars → amount
  .stays → value
  .takes → amount | add#0:asked | add#1:fee.value | add#1:fee
  .value → value
  .words → symbol | remaining
  .worth → value
  =amount → amount
  =behind → value
  =coinsBehind → value.moved | value
  =counted → value
  =debit → add#0:id
  =everything → value.everything | value
  =extra → value | equity
  =known → value
  =lands → sub#0:asked | sub#1:networkFee.value
  =last → value
  =lying → value
  =margins → value | margin
  =match → value | amount
  =mayLeave → value
  =other → value
  =ownAccount → value
  =priced → value
  =rows → value
  =separate → value
  =silent → value
  =sum → mayLeave
  =till → value
  =total → add#0:sum | add#1:amount
  =unsaid → value
  =value → value
  =waits → value
  =whole → value.moved | value
  at # → price
  between() add#0 → add#0:credit
  between() dec#0 → amount
live/money/lists.ts
  .amount → fee | decimals | amount | token.decimals
  .credits → value
  .door → value
  .fresh → value
  .with → from | to
  = → min#0:at | min#1:at
  =home → value
  =newer → value
  =passed → value
  =take → value
  =up → value
live/money/months-kept.ts
  .months → value
live/money/months.ts
  .apart → apart
  .at → to
  .fees → fees
  .funding → funding
  .out → out
  .trading → trading
  .until → sub#0:end | sub#1:was
  .value → worth
  = → sub#0:end | sub#1:corrected
  =at → to
  =corrected → sub#0:worth | sub#1:start
  =end → worth
  =pinsOf → made
  =price → asset | t
  =start → value
  What happened since # can’t be told right now. → to
live/money/moved.ts
  # at → amount
  .amount → amount | sub#0:came | sub#1:cost | gross | fee.beside | fee | sub#0:amount | sub#1:paid
  .asset → fee
  .beside → fee | sub#0:paid | sub#1:inside
  .cost → add#0:amount | add#1:fee | add#0:lands | add#1:inside
  .gross → amount | add#0:lands | add#1:inside
  .lands → sub#0:amount | sub#1:networkFee.value
  =amount → amount
  =both → left | amount
  =by → proof.value
  =diff → sub#0:lands | sub#1:amount
  =each → price
  =eligible → to
  =elsewhere → elsewhere
  =i → amount
  =isLinks → other
  =kept → sub#0:amount | sub#1:amount
  =known → value
  =lands → gross | amount
  =legs → amount
  =less → fee
  =links → other
  =list → value
  =name → other
  =out → funding
  =own → to
  =paid → add#0:fee.inside | add#0:fee | add#1:fee.beside | add#1:fee | sub#0:gross | sub#1:amount
  =signed → left
  =spent → to
  =swap → size
  To # → to
  at # → price
  fee .amount → amount
  funding .amount → amount
  funding .funding → amount
  movedOf() add#0 → add#0:hash | add#0:id | add#0:line.id
  movedOf() of#0 → amount
  movedOf() set#0 → value
  movedOf() → apart
  trade .amount → realisedPnl
  transfer .amount → sub#0:amount | sub#1:paid
  transfer .more → place
  transfer deposit .amount → amount
  transfer deposit .at → min#0:at
  transfer in deposit withdrawal .more → with
  transfer in deposit withdrawal .words → amount
  transfer withdrawal .amount → cost
  transfer withdrawal .other → to
  transfer withdrawal .words → gross
live/money/moves.ts
  .address → other
  .amount → amount
  .arrives → sub#0:gross | sub#1:inside
  .id → other
  .lastSent → max#1:at
  .name → other
  .where → to
  =beside → fee
  =comesOff → fee
  =gross → add#0:amount | add#1:fee.value | add#1:fee | add#0:told | add#1:inside
  =kept → fee.amount | fee
  =out → amount | to
  =taken → add#0:networkFee.value | add#1:fee.value | add#1:fee
  =told → amount
  =was → other
  =went → sub#0:sum | sub#1:amount
  moveOf() → row.left
  peopleOf() set#0 → other
live/money/names.ts
  .from → value
  .is → value
  .value → value.value | value | data.value
  .version → value
  .watch → add#0:onChange
  =same → plain#0:a | plain#0:b
  =why → value
live/money/once.ts
  =by → sub#0:worth | sub#1:worth
  =counted → left | whole
  =isBy → add#0:step | add#1:step
  =landed → left
  =late → left
  =off → sub#0:amount | sub#1:step | sub#0:step | sub#1:amount
  =rest → sub#0:rest | sub#1:amount
  =step → up | rest
  =worth → worth
  createOnce() add#0 → add#0:id
  createOnce() → value
  isApart() add#0 → add#0:by
  isApart() add#1 → add#1:by
  isApart() → worth | left | whole
  moved() → rest
live/money/past.ts
  .apart → add#0:apart | add#1:apart
  .deposits → add#0:deposits | add#1:deposits
  .fees → sub#0:fees | sub#1:fees | add#0:fees | add#1:fees
  .from → worth
  .funding → funding | add#0:funding | add#1:funding
  .had → add#0:worth
  .into → add#0:into | add#1:fresh
  .made → sub#0:end | sub#1:until
  .put → add#0:put | add#1:value
  .stopped → from
  .to → worth
  .trading → closed | sub#0:result | sub#1:funding | add#1:futures
  .value → value
  .where → fee
  .withdrawals → add#0:withdrawals | add#1:withdrawals
  .worth → add#0:worth | add#1:value | sub#0:rest | sub#1:result | add#1:dollars | worth
  =all → sub#0:deposits | sub#0:withdrawals | sub#0:apart | sub#0:fees
  =both → value
  =by → add#0:coins | add#1:made
  =byPrice → add#0:SMALL
  =cents → made
  =coins → sub#0:worth | sub#1:worth | sub#1:rest
  =dollars → amount
  =each → asset | at | each.price | each
  =end → value
  =fee → fee
  =feeOf → fee.amount | fee
  =fees → sub#0:fees | sub#1:cost
  =from → max#1:from
  =futures → sub#0:futures | sub#1:fees
  =gone → worth
  =halves → proof.value
  =inWallet → amount
  =isSame → moved | price | told | amount | from
  =last → value
  =lay → add#0:then | add#1:by
  =left → cents | sub#0:dollars | sub#1:worth | sub#1:made
  =made → sub#0:worth | sub#1:worth
  =names → each
  =others → sub#0:sum | sub#1:coins | add#1:fees
  =put → add#0:put | add#1:value
  =rest → sub#0:all | sub#1:dollars | add#0:rest | add#1:value
  =result → add#0:until | add#1:drift
  =rows → each
  =sum → add#0:sum | add#1:amount
  =takes → max·0 | max#1:amount
  =times → sub#1:value | sub#0:end | sub#1:last
  =told → value
  =touches → fee
  =unsaid → add#0:inWallet | add#1:wallet
  =value → value
  =waits → amount
  =worthIn → each.price | each | asset | at
  coinsOf() compare#0 → made | cents
  coinsOf() compare#1 → made | cents
  coinsOf() → cents
  feesBefore() → moved
  madeOf() sub#0 → sub#0:end
  pastOf() heldBy#1 → last
  pastOf() → last
  putInto() add#1 → add#1:rest
  sinceRange() slice#0 → max·0
  wayBack() add#1 → add#1:value
  worthAt() times#0 → amount
  worthAt() → amount
live/money/reads.ts
  .amount → withdrawable
  .at → value
  .data → value
  .into → value
  .leaves → value
  .unread → value
  .value → value
  =block → value
  =coins → value
  =held → value
  =known → value
  =late → value
  =of → min#0:everyMs | min#1:FAILED_MS
  =up → value
  mayLeaveOf() → withdrawable
  nodeOf() → value
live/money/rooms.ts
  .copied → value
  .dollar → value
  .gaps → value
  .into → value
  .label → value
  .leaves → value | value.leaves
  .likely → value
  .past → value
  .profit → unrealisedPnl
  .silent → value
  .watch → add#0:onChange
  .why → value
  =all → value
  =coming → value
  =crossed → from | to
  =daysFor → value
  =drawn → value
  =fees → perpetual.takerFeeBps | perpetual.makerFeeBps
  =flies → value
  =main → up
  =out → value
  =price → value.moved | value
  =ready → value
  =said → value
  =since → min#0:first | min#1:t | min#1:value
  =terms → value
  =told → value
  =volume → volume.value | account.volume
  =waits → corrected
  =why → value
  =years → value
  Older trades are still being read → value
  file() yearFile#1 → value
  file() yearFile#2 → value
  file() → value
  ratesOf() mine#0 → takerFeeBps | makerFeeBps
  ratesOf() mine#1 → takerFeeBps | makerFeeBps
  standingNow() → value
live/money/settled.ts
  .watch → add#0:onChange
  =more → from
  =onPage → from
live/money/stands.ts
  .everything → everything
  .exchange → seen.exchange
  =all → value.trading | value
  =lost → value
  =said → value
  =same → trading
  =trading → trading
  createStands() → value
live/money/then.ts
  .amount → amount
  .asset → value
  .at → min#0:at | min#1:at | min#2:at | min#3:at
  .day → made
  .dayExact → exact
  .end → value | pnl.value
  .first → min#0:at | min#1:first
  .from → from
  .last → max#0:at | max#1:last
  .legs → fee
  .lists → value
  .made → sub#0:last | sub#1:first
  .mark → markPrice
  .moved → moved
  .one → value.whole | value
  .past → value
  .size → size
  .together → value
  .v → worth
  .value → value | value.fees | max#0:first | max#1:value | max#2:from
  .whole → value
  .why → value
  .worth → value | sub#1:aside
  =aside → value
  =assetsIn → fee
  =began → accountValue.value | value
  =behind → value | value.moved
  =by → value | value.by
  =dayAgo → mark | change24h | add#0:ONE | add#1:change
  =dollars → amount
  =drift → value
  =early → made.size | made
  =empty → value
  =ends → value
  =equity → value
  =explained → value.moved | value
  =fees → value
  =first → value
  =firstInWallet → min#0:least | min#1:at
  =firstMove → min#0:least | min#1:at
  =gap → value
  =held → value
  =hidden → value | amount
  =holdings → value
  =holdsOn → coins.value | amount
  =isAfter → moved
  =isSame → size
  =isSilent → value
  =joined → value.whole | value
  =known → value
  =lastDay → value
  =left → value
  =lie → value
  =lies → value
  =missed → value
  =moved → value
  =near → value
  =older → moved
  =open → add#0:size | add#0:markPrice | add#1:traded | value
  =paid → moved
  =passed → moved
  =pastFor → value | moved
  =pnlOf → value
  =priceOf → price
  =priceThen → asset | at
  =recorded → value
  =records → value
  =rows → value
  =sameAgos → size
  =seenPrice → one
  =shared → moved
  =silent → value
  =spent → value
  =traded → value
  =trades → value | in.moved
  =unpriced → fee | each | value
  =until → pnl.value | value
  =value → value
  =was → before
  =why → value
  =worth → amount | price | accountValue.value | value
  aheadOf() dec#0 → value
  aheadOf() sub#0 → sub#0:is
  aheadOf() sub#1 → sub#1:was
  aheadOf() → accountValue.value
  changeUntil() changeOf#2 → value
  driftNow() dec#0 → value
  groundNow() derive#0 → value
  missedOf() add#0 → add#0:was
  missedOf() add#1 → add#1:size
  pricesAt() set#1 → value
  seenBy() seenAt#0 → value
  sharedCloses() → value
  steadyPrice() → price
live/money/unlisted.ts
  .lay → max#0:at | max#1:at
  .left → sub#0:dollars | sub#0:amount
  .made → sub#0:last | sub#1:made
  .most → most | left
  .next-funding → funding
  .next-withdrawals → withdrawals
  .worth → value
  =amount → amount
  =dollars → amount
  =each → value | amount
  =here → value
  =inOpen → value | unrealisedPnl
  =inWallet → add#1:amount
  =isMore → each | left
  =isOld → value
  =known → sub#0:left | sub#1:one | sub#0:one | sub#1:left
  =last → value
  =lies → value
  =made → value
  =madeByLists → add#0:closed | add#1:funding | sub#1:fee.amount | sub#1:fee
  =moved → value.moved | value
  =open → value
  =over → sub#0:left | sub#1:most
  =pointsOf → value
  =priced → value | amount
  =there → value.moved | value
  =worth → size | markPrice
live/money/ways.ts
  .most → amount
  .off → coin | most | asset
  .takes → into.takes
  =door → value
  =fee → add#0:cost | add#1:kept
  =holds → value | amount
  =least → add#1:CENT | add#0:fee
  =most → amount
  =why → asset | amount | least
  =whyNot → dollar | may | least
  costOf() of#0 → add#0:networkFee.value | add#1:fee.value | add#1:fee
  to # and → exchange
  to # → exchange
  to #. What → exchange
  waysOf() dec#0 → leaves | into.fee
  waysOf() → terms.value | spending.leaves
live/moves/coin-ask.ts
  .amount → gives | gets
  .cost → add#0:off | add#1:fee
  .price → average
  .worst → worst
  =amount → size.amount | size
  =apart → have
  =costs → mul·ceil | mul#0:size | mul#1:limit
  =fee → add#0:fees.venue | add#0:fees | add#1:fees.own | add#1:fees
  =goes → mul·ceil | add#1:lotSize | mul#1:worst
  =kept → sub#0:ONE | sub#1:div·ceil | div#0:bps
  =least → div·ceil | div#0:minOrderNotional | div#1:price | lotSize
  =leastOf → lotSize
  =middle → add#0:bid | add#1:ask
  =most → maxPerConvert.amount
  =off → mul·ceil | sub#0:average | sub#1:middle | sub#0:middle | sub#1:average | mul#1:size
  =share → div·ceil | div#0:size | div#1:coin | share
  =size → lotSize | mul·floor | mul#0:coin | mul#1:share | div·floor | div#0:mul·floor | mul#0:dollars | mul#1:amount | div#1:limit
  =sizeWithin → div·floor | div#0:spend | div#1:limit
  =smallest → mul·ceil | mul#0:least
  =typed → give
  =wants → div·ceil | div#0:amount | div#1:mul·floor | mul#0:at | sub#0:ONE | sub#1:div·ceil | div#0:bps | mul#0:best | mul#1:kept
  =worth → mul·ceil | mul#0:size | mul#1:limit
  That is less than one step of # → lotSize
  buy() → have
  goes in steps of #. Type → lotSize
  now, about # → mul·ceil | mul#0:least | mul#1:best
  sell() → have
  sizeOf() dec#0 → ask | bid | limit
  swapOf() dec#0 → ask | bid | limit
  told() dec#0 → bid | ask
  tooSmallToBuy() dec#0 → minOrderNotional
  waitingFor() → have
live/moves/coin-figures.ts
  , and at least # → worst
  .gets → sub#0:size | sub#1:fee | sub#0:gross | sub#1:both
  .gives → add#0:gross | add#1:extra
  .gross → mul·floor | mul#0:size | mul#1:average
  .slippage → mul·half-up | mul#0:size | mul#1:best
  .value → value
  .venue → mul·ceil | mul#0:fee | mul#1:average
  .worst → mul·ceil | mul#0:size | mul#1:limit | add#0:most | add#1:extra
  =apart → sub#0:a | sub#1:b | sub#0:b | sub#1:a
  =average → average
  =both → add#0:venue | add#1:own
  =gets → sub#0:size | sub#1:fee
  =gross → mul#0:size | mul#1:best | mul·ceil | mul#1:average
  =left → sub#0:free | sub#1:size
  =own → amount.value | builderFee.amount
  =sellsAll → add#0:coin | add#1:kept
  =shareOf → div·ceil | div#0:mul·ceil | mul#0:value | mul#1:bps | div#1:BPS
  =slippage → mul·half-up | mul#0:size | mul#1:best
  =upTo → add#0:down
  =worst → sub#0:mul·floor | mul#0:size | mul#1:limit | sub#1:both
  and never more than # → worst
  at the price of now, for about # → gives | gets
  estimate() dec#0 → ask | bid | limit
  fixed() dec#0 → size | limitPrice | bestPrice.price | venueFee.amount | fill.amount
  ownRate() dec#0 → value
  wordsOf() add#0 → add#0:fees.venue | add#0:fees
  wordsOf() add#1 → add#1:fees.own | add#1:fees
  wordsOf() str#0 → size | limit | gets
live/moves/coin-stops.ts
  , for about # → brings
  .amount → brings
  .fee → fee
  .ifStop → made
  .made → sub#0:brings | sub#1:mul·ceil | mul#0:size | mul#1:cost
  .size → size
  .target → target
  .value → gross
  =asWanted → triggerPrice
  =asked → stop
  =brings → sub#0:gross | sub#1:fee
  =exact → div·ceil | div#0:mul·ceil | mul#0:cost | mul#1:BPS | sub#0:BPS | sub#1:bps
  =fee → div·ceil | div#0:mul·ceil | mul#0:gross | mul#1:bps | div#1:BPS
  =gross → mul·floor | mul#0:size | mul#1:at
  =least → least
  =stands → triggerPrice
  =sum → add#0:all
  =was → triggerPrice
  Your stop at # is as it was. → triggerPrice
  after fees of about # → fee
  all of it is worth less than # → least
  at # is over already: its pri → triggerPrice
  at # → triggerPrice
  sameStops() some#0 → triggerPrice
live/moves/coins.ts
  .amount → size | gets
  .ask → ask
  .bid → bid
  .fee → add#0:fees.venue | add#0:fees | add#1:fees.own | add#1:fees
  .filled → filled
  .marginUsed → marginUsed
  .platform → fees
  .price → limitPrice | average
  .problems → size | lotSize
  .size → size
  .slippage → slippage
  .until → min#0:lives | min#1:REVIEW_MS
  .value → gross
  .venue → fees
  .words → left
  .worst → amount | limit
  =after → add#0:before | add#1:gives | add#1:gets
  =answers → from | to
  =apart → sub#0:after | sub#1:before | sub#0:before | sub#1:after
  =asks → builderFee.bps
  =before → dollars
  =bounds → add#0:best | add#1:run | sub#0:best | sub#1:run
  =fits → size
  =follows → size
  =limit → value | tickSize | limitPrice
  =limited → from | to
  =now → size
  =onSigned → left
  =price → owner | up | pair | sized | limit
  =run → mul·floor | mul#0:best | mul#1:slip
  =short → limit
  =spend → mul·ceil | mul#0:size
  =upTo → data.value
  =way → from | to
  =why → worst
  Only # of → filled
  The amount went from # to → size
  The price went from # to → average
  This needs up to # → worst
  an move while it goes out, and you have # → dollars
  changed() add#0 → add#0:fees.venue | add#0:fees
  changed() add#1 → add#1:fees.own | add#1:fees
  changed() sub#0 → sub#0:limit | sub#0:average
  changed() sub#1 → sub#1:average | sub#1:limit
  outcomeOf() dec#0 → filled
  outcomeOf() → figures.size
  sendInTurn() over#0 → result | left
  shownAs() → data.value
  to # → size | average
  tooFar() dec#0 → bestPrice.price | price | slip
live/moves/index.ts
  .agreed → data.value
  .ask → value.ask | value
  .bid → value.bid | value | data.value
  .glance → up
  .has → data.value
  .have → data.value | balances.value | mode.value
  .limit → value | tickSize
  .lotSize → lotSize
  .minOrderNotional → minOrderNotional
  .orders → data.value
  .pairs → data.value
  .pricesAway → feed.value
  .tickSize → tickSize
  =listed → data.value
  =mine → value
  =permissions → value
  =row → data.value
live/moves/left-behind.ts
  =pair → to | from
live/moves/listed.ts
  =crossed → value
  =mine → value
  =one → value
  =paid → from | proof.value
  =receipts → value | elsewhere | proof.value
  =ways → value
  movesOf() together#1 → value
live/moves/owned.ts
  .agreed → agreed
  .bid → bid
  .cost → cost
  .covers → div·floor | div#0:sold | div#1:size
  .has → value
  .least → minOrderNotional
  .lot → lotSize
  .price → triggerPrice
  .size → amount
  .stop → triggerPrice | bps
  .takerFeeBps → makerFeeBps
  .target → price
  .up → up
  .value → fee | value
  =costOf → bought.cost | amount | div·ceil | div#0:cost | div#1:amount
  =failed → mul·ceil | mul#0:whole | mul#1:triggerPrice | least
  =held → add#0:sum | add#1:remaining
  =last → triggerPrice
  =live → triggerPrice
  =mine → value
  =own → spot.takerFeeBps | value
  =rate → takerFeeBps
  =row → data.value
  =salesIn → trigger | price
  =size → amount
  =target → price
  =totalOf → total
  =withFailed → value
  at # was reached and didn’t s → stop
  coinFee() → value
  createOwned() live#1 → data.value
live/moves/rule-engine.ts
  =changed → stop
live/moves/sending/book.ts
  .id → min·1
  .key → min·1
  .owner → min·1
  .watch → add#0:onChange
live/moves/sending/index.ts
  .decimals → decimals
  .fee → fee
  .flying → to
  .has → amount
  .may → sub#0:may
  .places → value
  .price → mark
  .verified → value
  .watch → add#0:onChange
  =facts → value
  =flies → value
  =holds → amount | coins.value
  =look → value
  =match → value
  =othersGlance → value
  =outNow → value
  =outOf → value
  =people → value
  =priced → value
  =pursesGlance → up
  =route → value
  =tillGlance → value
  =trades → value
  =value → to
  =waits → value
  =whole → from
  passedOn() one#0 → to
  passedOn() one#2 → amount
live/moves/sending/pace.ts
  =one → value
live/moves/sending/person.ts
  =alike → to
  =before → to
  This is another address than #, which you sent to befor → alike
live/moves/sending/rows.ts
  # to → coin
  .amount → amount
  .expected → takes
  .fee → fee
  =amount → amount
  =arrived → out
  =arrives → sub#0:amount | sub#1:fee
  =isSame → move
  =late → takes
  =one → value
  =them → to
  =there → value
  =tx → out
  =unread → takes
  =what → amount | coin
  at # → to
  · # fee → fee | coin
live/moves/sending/send.ts
  . # arrives there → arrives | coin
  . # takes → exchange
  . The network takes about # → amount
  .amount → amount
  .decimals → decimals
  .fee → fee | amount
  .has → gas.amount
  .may → sub#0:may | sub#1:waits | sub#0:has
  .onSigned → add#0:id
  .signed → amount | arrives
  .takes → takes
  .terms → data.value
  .to → to
  .words → takes
  : # before, → was | coin
  =elsewhere → decimals
  =facts → data.value | amount
  =fits → to
  =goal → to
  =here → to
  =left → entry.to | entry
  =list → data.value
  =may → withdrawable | sub#0:token.amount | sub#1:waits
  =other → amount
  =paid → owner
  =price → asset
  =purse → amount
  =sameWay → amount
  =shares → size
  =signed → sub#0:amount | sub#1:beside
  =step → max·0
  =to → to
  =trades → data.value
  =units → amount
  =what → amount | coin
  It arrives at # as soon as the network c → to
  It goes through your wallet, and arrives#. → takes
  Move # from trading to Spending → amount | coin
  Move # from your wallet to Spen → amount | coin
  Move # from your wallet to Spending. It can be spent#.# once .shown → amount
  Move # from your wallet to trad → amount | coin
  Move # from your wallet to trading. It’s there#.# once the e .shown → amount
  Once more: # → amount | coin
  Send # from trading to → amount | coin
  Send # from your wallet to # on #.# .shown → amount
  Send # from your wallet to → arrives | coin
  Take # out of trading. → amount | coin
  The fee is # now, and you saw → coin
  The network’s fee went up to about # → amount
  Your wallet signs for #. → signed | coin
  at # → to
  before, # now → is | coin
  can be spent#. → takes
  deposit() no#1 → stop
  from Spending to your wallet. # arrives there on → arrives | coin
  from trading to Spending. # can be spent → arrives | coin
  from your wallet to trading. It’s there#. → takes
  goes() add#0 → add#0:id
  gone() dec#0 → amount | add#0:amount | add#1:fee.value | add#1:fee
  leave() → done
  listed() → data.value
  lookNow() findDeposit#2 → data.value
  lookNow() mined#2 → data.value
  moreNow() add#0 → add#0:networkFee
  moreNow() add#1 → add#1:beside
  moreNow() dec#0 → add#1:beside
  next.# → stop
  now, and you saw #. → coin
  out of trading. # arrives in your wallet → arrives | coin
  outNow() listed#0 → owner
  outNow() → data.value
  payout() add#0 → add#0:id
  reply() → done
  reviewIn() no#1 → stop
  takes # beside it → coin
  wroteArrival() add#0 → add#0:id
  your wallet to Spending. It can be spent#. → takes
live/moves/sending/ways.ts
  # may leave → asset
  # to → fee | coin
  .fee → fee
  .from → from
  .least → add#0:networkFee | add#1:beside | add#1:CENT
  .most → cut#0:may | cut#1:decimals
  .takes → takes
  .to → to
  =after → add#0:before | add#1:by
  =asked → most | amount
  =before → value
  =cut → min·18 | min#1:places
  =fee → add#0:networkFee | add#1:beside | add#0:fee | add#1:fee
  =lands → sub#0:amount | sub#1:fee
  It has to be more than the fee of #. → asset
  Nothing in # can leave now. → from
  The least is #. Less than that is never → asset
  and #. → to
  costOf() dec#0 → networkFee.value | fee.value | fee
  goes between # and → from
  leaves #. → from
  may leave # now. → from
  never credits less than #, and it doesn’t come bac → least | coin
  previewOf() dec#0 → most | fee | least
live/orders/as-it-stands.ts
  =beyond → value
  =ended → value
  =open → open
  =rests → value
  =value → value
live/orders/aside.ts
  .equity → equity
  .free → free
  =all → add#0:margin | add#1:waits | add#1:beside
  =closes → add#0:sum | size
  =counts → part
  =inFull → price
  =liesApart → whole
  =list → part
  =oneBalance → whole
  =opens → trigger
  =own → value
  =reckoned → remaining | amount
  =results → add#0:sum | add#1:unrealisedPnl
  =said → sub#0:worth | sub#1:free
  bareMargin() dec#0 → margin | unrealisedPnl | summary.equity | summary.free
  behindTrade() add#0 → add#0:margin
  behindTrade() add#1 → add#1:result
  behindTrade() dec#0 → margin | unrealisedPnl
  belowZero() dec#0 → equity
  besideMargin() dec#0 → margin
  besideMargin() sub#0 → sub#0:all
  freed() sub#0 → sub#0:now
  freed() sub#1 → sub#1:then
  keptIn() add#0 → add#0:least
  keptIn() add#1 → add#1:closing
  setAside() dec#0 → summary.equity | summary.free
live/orders/change.ts
  # of it has filled already → filled
  .after → after
  .coin → add#0:coin | add#1:locked
  .dollars → add#0:dollars | add#1:locked
  .entryAt → price
  .free → sub#0:is | sub#1:was | sub#0:free | sub#1:locked
  .marginUsed → add#0:others | add#1:keeps | add#0:aside | add#1:locked
  .words → remaining
  =at → trigger.price | trigger
  =before → before
  =had → sub#0:free | sub#1:keeps
  =kind → trigger
  =left → remaining | sub#0:size | sub#1:filled
  =moved → price | amount
  =price → price
  =samePrice → price
  =size → size
  =to → price
  =withDollars → before.free | before | after.free | after
  The old order at # is cancelled. → price
  You have # → size
  from # to → price | amount
  judge() dec#0 → before.free | before | before.marginUsed
  judgeOwned() dec#0 → before.free | before | before.marginUsed
  planChange() dec#0 → filled | amount
live/orders/coin.ts
  , and you have # → dollars
  .equity → equity
  .free → dollars
  .marginUsed → add#0:used | add#1:holds | marginUsed
  .value → size.amount | size
  .venue → mul·ceil | mul#0:venue | mul#1:fills
  =amount → size.amount | size
  =band → priceBand.value
  =chargedIn → value
  =fee → fee
  =fees → fees
  =fills → ask | bid
  =first → fee
  =free → sub#0:dollars | sub#1:holds | dollars | add#0:dollars | add#1:gets
  =gets → sub#0:many | sub#1:venue | sub#0:gross | sub#1:own | arrives.amount | arrives
  =gross → mul#0:many | mul#1:fills
  =holds → mul·ceil | mul#0:many | mul#1:at
  =meets → ask | bid
  =minNotional → minOrderNotional
  =most → mul·ceil
  =next → fee
  =now → before | fill.value
  =paid → add#0:venue | add#1:own
  =passed → price | ask | bid
  =priced → price
  =rate → makerFeeBps | takerFeeBps
  =rateOf → value
  =share → share
  =shareOf → div·ceil | div#0:mul·ceil | mul#0:value | mul#1:bps | div#1:BPS
  =size → price
  =used → marginUsed
  =was → fill.value
  =whole → sub#0:coin | sub#1:many | lotSize
  =worst → tickSize
  =worthAt → ask
  At # it would trade at once, → price
  judgeCoin() dec#0 → value
  judgeCoin() unsoldStep#3 → lotSize
  namedBy() dec#0 → value.amount | builderFee.value
  namedBy() → venueFee.value
  sameCoinTerms() dec#0 → arrives.amount | arrives
  sameCoinTerms() sameCost#0 → feeParts.platform
  sameCoinTerms() sameCost#1 → feeParts.platform
  sizeOf() canonical#0 → size
  sizeOf() div#0 → div#0:mul·floor
  sizeOf() downTo#0 → mul·floor | div·floor
  sizeOf() mul#0 → mul#0:coin | mul#0:dollars
  sizeOf() mul#1 → mul#1:share | mul#1:amount
live/orders/cost.ts
  .total → add#0:spread | add#1:slippage | add#1:fees
  =fees → add#0:paid | add#1:paid
  =fits → average
  =left → sub#0:left | sub#1:take
  =off → sub#0:paid
  =paid → add#0:paid
  =price → price
  =size → size
  =slippage → sub#0:paid | sub#1:paid | sub#1:spread
  =visible → add#0:visible | add#1:size
  inAndOut() dec#0 → price
  taken() dec#0 → price
  walk() dec#0 → price | size
live/orders/end.ts
  .at → value
  .step → tickSize
  =all → size
  =behindAt → sub#1:worth
  =end → liquidationPrice
  =left → sub#0:all | sub#1:closed
  =long → size
  =size → size
  =then → sub#0:cash | sub#1:paid | add#0:cash
live/orders/ends.ts
  .liquidation → value
  .words → value
  =end → perpetual.liquidationPrice
  =said → its
  =stop → trigger
  asExchange() ending#0 → value
live/orders/engine.ts
  # of it filled at once. → filled
  .again → before
  .at → trigger
  .covers → amount | size
  .each → made
  .filled → filled | add#0:filled | add#1:filled | add#0:had | add#1:has
  .id → made
  .left → hour
  .leverage → leverage
  .leverageBps → leverage
  .listed → data.value
  .made → made
  .makerFeeBps → market.makerFeeBps
  .now → data.value
  .order → entry
  .orders → data.value
  .positions → data.value
  .preview → difference
  .price → price
  .quantity → size
  .sent → sent
  .size → size
  .sum → sum
  .takerFeeBps → market.takerFeeBps
  .terms → leverage
  .value → value
  .words → left
  =alone → preview.effect
  =away → from
  =back → entry
  =before → sent
  =by → data.value
  =covers → remaining
  =early → data.value
  =filled → filled
  =from → from
  =had → filled
  =has → filled
  =left → max·0 | max#1:left | beside
  =less → filled | amount
  =market → data.value
  =more → filled | sub#0:filled | sub#1:filled
  =name → made
  =next → data.value | seen
  =noted → left
  =open → open | size
  =order → data.value
  =own → sent
  =partial → draft.share
  =rates → data.value
  =said → data.value | made
  =short → left
  =size → filled
  =sum → sum
  =surelyHasFee → stop | target
  =tellHolds → add#0:review
  =v → data.value
  =waits → waits
  =words → to
  Only # of → filled
  The price moved, so at # it would have traded at → price
  at # was set on its own. → trigger
  at # → trigger
  inTime() → stop
  of # → amount
  review() seal#2 → made
  reviewWide() seal#2 → made
  sendInTurn() add#0 → add#0:terms
  stillBeside() find#0 → trigger
live/orders/facts.ts
  .best → data.value
  .capBps → slippageCapBps.value
  .coins → data.value
  .free → free
  .freeIsolated → freeIsolated
  .makerFeeBps → spot.makerFeeBps
  .price → price
  .size → size
  .summary → data.value
  .takerFeeBps → spot.takerFeeBps
  =alive → data.value
  =alone → free | freeIsolated
  =apart → summary.whole
  =by → add#0:sum | add#1:by
  =feeAllowed → data.value
  =found → data.value
  =free → free
  =from → was
  =kept → add#1:by
  =last → data.value | max#0:latest
  =more → add#0:from | add#1:by
  =said → coins.dollars
  =size → size
  =sure → size
  =then → add#0:from | add#1:by
  =trades → data.value
  =valueOf → data.value
  modeOf() modeIn#2 → leverage
  openAfter() dec#0 → filled
  readResults() set#1 → result
  waitingAt() → leverage
live/orders/fired-of.ts
  .done → filled
  =all → trigger
  =asks → remaining
  =prices → trigger.price | trigger
  =size → size
  =sum → add#0:n
live/orders/guards.ts
  .covers → remaining | covers
  .kind → trigger
  .remaining → remaining
  .trigger → trigger.price | trigger | triggerPrice
  =asks → remaining
  =at → trigger.price | trigger
  =bare → sub#0:bare | sub#1:closes
  =exitsOf → trigger
  =isExit → trigger
  =orderFill → filled
  =unanswered → trigger
  metFirst() compare#0 → price
  metFirst() compare#1 → price
live/orders/holds.ts
  .price → price
  .trigger → trigger
  =closesAll → share
  =first → sent
  =nothingLeft → order.trigger | after
  =places → max·0
  =role → order.trigger
  =says → amount
  The # in → trigger
  The old # at → trigger
  at # did reach the exchange → trigger.price | trigger
  at # still rests beside it. C → trigger.price | trigger
  at #. → price
  averaged() round#0 → round#0:price
  averaged() round#1 → round#1:places
  averaged() shown#0 → round·half-up
live/orders/keep.ts
  # covers the # # you keep.# .entryAt → price
  , # filled: → filled
  .size → sub#0:open | sub#1:there
  =all → trigger.price | trigger
  =at → trigger.price | trigger
  =bare → sub#0:bare
  =exits → add#1:back
  =filled → filled
  =filledOf → filled
  =owedAt → triggerPrice
  =restsAt → trigger.price | trigger | add#0:sum | add#1:remaining
  =several → by
  Cancel # → remaining
  The # → by
  You hold # without its → open
  at #. → price
  bareOfIt() add#0 → add#0:sum
  exitWords() named#1 → by
  on all of the # you keep yet. → open
  on the # you keep, but the exchan → open
  openOf() dec#0 → size
  order at #, → price
  the # you keep. → open
live/orders/ladder.ts
  # # # at # or better.# buy Buy Sell .onceSet → leverage
  .before → liquidation.before | liquidation
  .bestAsk → ask
  .bestBid → bid
  .carriedByRest → carriedByRest
  .closes → covers
  .crossAvailable → crossAvailable.value | crossAvailable
  .entryFeeBps → most
  .exitFeeBps → out
  .ifStop → whole | part
  .ifTarget → whole
  .inBps → price
  .margin → preview.margin
  .position → leverage
  .restIfStop → rest
  .restIfTarget → rest
  .size → market.lotSize
  .value → preview.value
  =bare → add#0:bare | bare
  =fits → size | price
  =leverageOf → leverage
  =lost → stop
  =lotOf → lotSize
  =meetsAt → ask | bid
  =paid → add#0:paid
  =share → size.amount | size
  =size → size
  =stop → stop
  =target → target
  =worth → price | size
  at their stop, more than the # → amount
  byRisk() dec#0 → size.amount | size
  judgeRungs() all#0 → margin | fee | value | feeParts.platform
  leastOf() → lotSize | minOrderNotional
  pricesOf() dec#0 → from | to
  ratesOf() map#0 → value
  ratesOf() → makerFeeBps | takerFeeBps
  sizesOf() dec#0 → size.amount | size
  wordsOf() shown#0 → size
  wordsOf() → price
  worth at least # → minOrderNotional
live/orders/leaves.ts
  .entryPrice → entryPrice
live/orders/margin.ts
  , before your stop at # is reached. → trigger.price | trigger
  .free → free
  .margin → margin | add#0:margin | add#1:change
  .marginUsed → add#0:used | add#1:change
  =account → before
  =adds → change
  =after → change
  =amount → amount
  =before → liquidationPrice
  =end → liquidationPrice
  =most → free | removable
  =said → free
  =toCent → add#0:down | add#1:CENT
  =used → marginUsed
  At most # → removable
  You have # → free
  endWith() add#0 → add#0:cash
  endWith() add#1 → add#1:by
  endWith() sub#0 → sub#0:cash
  endWith() sub#1 → sub#1:by
live/orders/move-orders.ts
  # stays: → price
  .after → liquidation.before | liquidation | after
  .before → liquidation.before | liquidation
  .from → price
  .marginUsed → before.marginUsed | before
  .name → price
  .price → price
  =at → toStep#0:to | toStep#1:market
  =by → by.amount | by
  =exitAt → trigger.price | trigger
  =first → price
  =late → price
  =left → sub#0:amount | sub#1:filled
  =locked → value | margin
  =to → add#0:ONE | add#1:amount | add#0:price
  =waiting → trigger
  after() → after
  atItsStop() → preview.ownIfStop | preview.ifStop
  ifAllFill() add#0 → add#0:sum
  ifAllFill() add#1 → add#1:one
  target() dec#0 → price | amount
live/orders/moved.ts
  .each → made
  .sent → each
  .since → each | made
  .size → size
  =far → sub#0:now | sub#1:before | sub#0:before | sub#1:now
  =held → size
  =key → made
  =lines → each
  =now → made
  =partial → share
  =uses → leverage
  =worse → price
  The size went from # to → preview.size
  for # → size
  movedIn() coinOf#0 → made
  movedIn() leverageMoved#0 → made
  movedIn() newWarnings#0 → made
  movedIn() newWarnings#1 → made
  movedIn() pricesMoved#0 → made
  movedIn() pricesMoved#1 → made
  pricesMoved() dec#0 → preview.size | preview.fee
  to # → preview.size
live/orders/plan.ts
  # at → trigger
  , for a loss of about # → makes
  , you can lose more than # → size.amount | size
  , you could lose more, about # → makes
  .again → price | size.amount | size
  .amount → size
  .closes → covers
  .free → coins.dollars
  .onceSet → leverage
  .price → price
  .size → size
  =all → before
  =at → ask | bid | trigger.price | order.trigger
  =bare → stop | sub#0:of | sub#1:closes
  =brings → made
  =cancelled → remaining
  =close → size
  =entry → size
  =even → exits.stop
  =exit → trigger.price | trigger
  =leftovers → trigger
  =leverageBps → leverage
  =made → earns.amount | result
  =marginUsed → sub#0:used | sub#1:back
  =middle → add#0:before
  =most → max·1
  =near → filled.ifStop | filled
  =restingIds → trigger | remaining
  =role → trigger
  =same → size
  =sameBehind → margin
  =to → leverage
  =used → marginUsed
  Close # of your → size
  The added # → adds
  What still rested in # is cancelled.# .whole → whole
  Your order to close rests at #. → price
  at # is cancelled. → price
  at # off your → trigger.price | order.trigger
  at # or better → price
  at # then has no → price
  at # → trigger.price | trigger
  at #. → price | trigger.price | trigger
  bareWords() dec#0 → covers
  from # to → trigger.price | order.trigger
  if the order gets in at # → price
  it, the exchange closes the trade near # → price
  of your # → size
  orderYour order to close rests at #.# → size
  than # → price
  than #. → price
  to #, for a loss of about → price
  too#. → made
  waitingExitParentWords() add#0 → add#0:line
live/orders/plans.ts
  .after → behind
  .before → preview.before
  .brings → earns.amount
  .fee → preview.fee
  .filled → filled | add#0:sum
  .state → result
  .stop → stop
  .value → preview.value
  .was → stop
  : only # of → filled
  =at → price | trigger.price | trigger
  =atStops → makes
  =closedAll → filled
  =earned → earns.amount
  =names → size
  =of → add#0:began | add#1:change
  =open → size
  =others → part
  =own → behind.part | behind
  =parts → behind.part | behind
  =reductions → trigger
  =same → size | behind
  =share → share
  =shareScaled → share
  =size → filled
  =sizeOf → intent.amount
  =taken → result
  =total → add#0:sum | add#1:one
  =whole → earns.whole
  =worth → filled | price
  Each # stays until its position → each
  The waiting close for # → remaining
  Your # on open positions stay.# → keeps
  at # → stop | price
live/orders/record.ts
  .amount → amount | sub#0:came | sub#1:fee
  .price → price
  =after → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =amount → amount
  =closeFees → sub#0:cost | sub#0:amount | sub#1:before
  =filled → amount
  =none → order.filled
  =remaining → order.filled
  =worth → amount | price
  did() dec#0 → amount
live/orders/rules.ts
  , before your stop at # is reached. Move that st → trigger.price | trigger
  , on the losing side of your entry at #. A stop there would fire → entryPrice
  . A stop at your entry of # would still cost about → entryPrice
  .after → before | liquidation.before | liquidation
  .aheadIfStop → makes
  .aheadIfTarget → makes
  .amount → add#0:net | add#1:brings
  .before → liquidation.before | liquidation
  .bestAsk → ask
  .bestBid → bid
  .carriedByRest → carriedByRest | size | add#1:fee
  .closes → sub#0:of | sub#1:bare
  .equity → summary.equity | equity
  .free → free | add#0:behind
  .fromEntry → sub#0:brings | sub#0:asked
  .ifStop → makes
  .ifTarget → whole | makes
  .leverage → leverage
  .liquidation → liquidation
  .lot → lotSize
  .makes → size
  .margin → margin
  .marginUsed → marginUsed | sub#0:behind | sub#1:paid
  .mark → mark.value | mark
  .markPrice → markPrice
  .minNotional → minOrderNotional
  .part → sub#0:alone | add#1:fee
  .platform → builderFee.amount
  .position → leverage
  .price → price
  .restIfStop → rest | makes
  .restIfTarget → rest | makes
  .size → size.amount | size | sub#0:size
  .slippage → slippage
  .stop → stop | trigger.price | trigger
  .target → target
  .tick → tickSize
  .value → size.amount | size
  .venue → venueFee.amount
  .was → was
  .whole → add#0:alone | add#1:net | sub#1:fee
  =above → sub#0:at | sub#1:mark | sub#0:mark | sub#1:at
  =adds → preview.size
  =all → remaining | size
  =alone → sub#0:got | sub#1:paid | add#0:got | add#1:paid
  =also → trigger
  =asked → makes
  =at → size.amount | size | sub#1:least | add#1:least | add#1:step | bid | ask | markPrice
  =atReach → size
  =band → priceBand.value | tickSize
  =behind → sub#0:at | sub#1:now | sub#0:now | sub#1:at
  =buffered → size
  =cap → slip
  =change → sub#0:brings
  =closes → sub#0:of | sub#1:bare
  =comesBack → add#0:gone | add#1:change
  =cost → margin
  =costs → entryPrice
  =covered → bare
  =crossAvailable → crossAvailable.value | crossAvailable
  =endOf → value
  =entry → toStep#0:entryPrice | toStep#2:long
  =fee → fee | sub#1:brings | size | price
  =fill → ask | bid
  =fillAt → ask | bid
  =fits → margin | fee
  =forAll → remaining | size
  =frees → add#0:comesBack | add#1:back
  =gone → sub#0:margin | sub#1:stays
  =got → size
  =judged → price
  =last → size
  =leverageBps → leverage
  =likely → average
  =limit → size.amount | size
  =liquidation → liquidationPrice.value | liquidationPrice
  =lossEntry → average
  =lost → add#0:paid | add#1:above
  =lot → lotSize
  =lots → size
  =maker → makerFeeBps.value | makerFeeBps
  =makes → whole | part | size
  =marginMode → leverage
  =mark → mark.value | mark | market.mark
  =meets → ask | bid
  =minNotional → minOrderNotional
  =moved → sub#1:entryPrice | sub#0:entryPrice
  =nearer → trigger.price | trigger
  =none → preview.size
  =now → f | mode | leverage | mark.value | mark | ask | bid | marginMode
  =of → size | add#0:had | add#1:size
  =own → stop | price | add#1:brings
  =part → size
  =plain → margin
  =price → price
  =pricesAway → feed.value
  =reached → liquidation
  =rests → ask | bid
  =share → size.amount | size | share
  =size → size.amount | size | lotSize
  =sizedAt → bid
  =stop → stop
  =stopAt → stop
  =sum → soFar
  =taken → was
  =taker → takerFeeBps.value | takerFeeBps
  =target → target
  =then → before
  =usual → tickSize
  =waitsMore → leverage
  =whole → size | trigger.price | trigger | add#0:net | add#1:makes
  =wholeTrade → net
  =worst → preview.worst | price | tickSize
  =worth → size | price
  =worthAt → ask
  That part is smaller than one step of # → lotSize
  The exchange takes prices between # and → priceBand.value
  afterClose() dec#0 → size | unrealisedPnl | marginUsed
  already to close # → remaining
  and # right now. → priceBand.value
  exitsOn() filter#0 → trigger
  exitsOn() test#0 → trigger
  feesPerUnit() dec#0 → add#0:entry | add#1:stop
  fromNow() dec#0 → markPrice | entryPrice | sub#1:size
  fromNow() sub#0 → sub#0:makes | sub#0:here | sub#0:entry
  fromNow() sub#1 → sub#1:entry | sub#1:here
  guardedAt() leaves#1 → size
  is worth less than the smallest order, # → least
  isolated → equity
  judgeSized() at#0 → price
  judgeSized() shown#0 → price
  mostThatFits() dec#0 → lotSize
  mostThatFits() → leverage
  move in steps of #. → price
  onceAdded() dec#0 → size | entryPrice
  onceAdded() stillOf#0 → soFar
  stop → stop
  target → targetTo | target
  wholeAtStops() add#1 → add#1:left
  wholeAtStops() dec#0 → add#0:net
  withOldStop() judge#0 → stop
live/orders/so-far.ts
  .entry → entryPrice
  .entryPrice → entryPrice
  .net → sub#0:realised | sub#1:fees | sub#1:funding | add#0:net | add#1:size | add#1:price
  .size → size | sub#0:size | sub#1:size
  =after → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =amount → amount
  =at → toStep#0:exact | toStep#2:long
  =carriedBy → size
  =fee → add#0:venueFee | add#1:builderFee
  =last → max#0:long | max#1:short
  =prior → long | short
  =realised → made
  =share → amount
  =size → size
  =taker → takerFeeBps.value | takerFeeBps
  dealOf() → amount
  walkSymbol() max#0 → max#0:periodAtMs
  walkSymbol() max#1 → max#1:openedAt
  walkSymbol() → funding | fees
  wayOutBps() add#0 → add#0:taker
  wayOutBps() add#1 → add#1:ours
  wholeAt() add#0 → add#0:net
live/orders/turn.ts
  .after → liquidation.after | liquidation | after
  .amount → size
  .before → liquidation.before | liquidation | before
  .equity → equity
  .fee → preview.fee | fee
  .size → size
  .value → value | add#0:more | add#1:kept | preview.value
  .worst → preview.worst | worst
  =at → toStep#1:market
  =back → add#0:margin
  =bounds → price | intent.price
  =cross → crossAvailable
  =kept → maintenanceMargin.value
  =margin → margin
  =mark → mark.value | market.mark
  =more → sub#0:got | sub#1:unrealisedPnl
  =moved → add#0:was | add#1:by
  =stop → stop
  =target → target
  of # into a → size
live/pay/index.ts
  , who was called @#. → was
  .amount → amount
  .handle → to
  .link → message.to
  .made → made
  .to → to
  .watch → add#0:tell
  .who → to
  =after → sub#1:amount
  =all → waits | made
  =codes → value
  =drop → waits
  =elsewhere → made | waits
  =free → value
  =here → made | waits
  =id → amount | to | total | from
  =keep → waits
  =keepMade → made
  =left → sub#1:value
  =same → made
  =shares → from | amount
  =to → to
  =total → amount
  =totalOf → amount
  =valueOf → value
  =waiting → waits
  =waitingFor → waits
  =who → to
  Shared bill .includeMe → total
  Shared bill .shares → from
  Shared bill .total → total
  This is your own link. .from → from
  Your wallet has #. → most
  ask() → from
  settle() → waits
live/pay/items.ts
  .amount → amount | total
  .saw → changed
  .who → to | from
  =back → goes
  =billed → shares
  =fromMe → from
  =mine → from
  =parts → shares
  =single → sent
  =who → to
  itemsOf() → sent
live/pay/later.ts
  .elsewhere → elsewhere
  =runs → here
live/pay/link.ts
  .watch → add#0:tell
  keep() setItem#1 → by
live/pay/whose-payment.ts
  .value → value
  =before → value.by | value
  =by → value.by | value
  =other → to | from
  =shares → shares
  betweenOf() put#1 → from
  betweenOf() → sent
live/reading/choose.ts
  =all → add#0:theme
  =scaleOf → result
  =worth → min·1 | min#1:stake
live/reading/facts.ts
  .fees → add#0:fees | add#1:fee
  .value → add#0:value | add#1:value
  =all → fill.amount
  =behind → add#0:behind | add#1:value
  =bySize → result
  =entry → add#1:value | add#0:held | add#1:amount
  =factsOf → to | from
  =fee → amount
  =held → sub#0:held | sub#1:amount | add#0:held | add#1:amount
  =result → result
  =resultOf → add#0:sum | add#1:result
  =value → amount | price
  =worse → sub#0:entry | sub#1:price | sub#0:price | sub#1:entry
live/reading/habits.ts
  .at → to | from
  .by → to
  .days → size
  .fees → fees
  .figures → made | funding | left | before | after | length | fees | coin | sum | market | rest | facts.length | plus | minus | lost | other | size | result | won | win | sub#0:minus | sub#1:sum | without | top
  .gone → sub#0:top | sub#1:sum
  .how → fees | booked
  .lost → sum
  .made → sum
  .split → to | from
  .stake → stake | sub#0:before | sub#1:after | sub#0:fees | sub#1:value | sum
  .than → than
  .trades → took.value
  .until → max#0:last | max#1:to
  .value → value
  .whole → whole
  =all → add#0:value | add#1:value
  =badDay → add#0:day
  =days → to | from
  =fewWins → sub#0:left | sub#1:sum
  =firstOf → min#0:first | min#1:from
  =group → to | from | behind
  =lasted → to | from
  =left → add#0:made | add#1:funding | sub#1:fees
  =losersLonger → result
  =lost → traded | sum
  =low → traded
  =marketPrice → value | fees
  =most → min·5 | min#1:max·1
  =needs → add#0:win | add#1:loss
  =newest → to
  =opened → from
  =order → from
  =others → behind
  =quick → closed
  =rest → sub#0:whole | sub#1:sum | sub#1:result
  =rows → by
  =same → result
  =shares → share
  =since → to
  =sizes → peak
  =split → result | from | to
  =splits → split.other
  =sum → add#0:sum | add#1:result
  =took → sub#0:fees | sub#1:funding
  =top → traded
  =usual → max·0
  =was → min#0:at | min#1:place
  =whole → sum
  =wholeOf → add#0:closed | add#1:funding | sub#1:fees
  =without → sub#0:left | sub#1:sum
  =won → result
  Longer than # → than
  Within # → than
  before() sort#0 → from
  before() → to | from
live/reading/holds.ts
  =all → value
  =daysIn → size | from
  apart() → value
live/reading/index.ts
  .all → open
  .atEntry → entryPrice
  .closed → closed
  .coins → value
  .fees → cost
  .habits → value
  .left → left
  .lying → value
  .made → value
  .mark → value
  .moving → cost
  .opening → value
  .price → price | triggerPrice
  .trades → value
  .untold → value
  .watch → add#0:onChange
  .weak → value
  .why → worth
  .words → funding
  =first → min#0:least | min#1:at
  =known → from
  =last → last
  =later → from
  =listed → data.value
  =mark → mark
  =movesIn → value
  =paid → funding
  =position → value
  =same → from | value
  =start → max#0:from | max#1:funding
  =sum → value
  =top → open
  beforeOf() → value.made | value
  bookedOf() sumOf#0 → closed | cost
  inPieces() work#0 → value
  lyingIn() resting#0 → value
  lyingIn() withWaits#2 → value
  lyingIn() withWaits#4 → mark | value
  pastOf() → value.from | value
live/reading/lately.ts
  .amount → amount
  .at → to
  .from → from
  .how → HOW.week
  .made → result
  .press → PRESS.fees
  .since → from
  .until → min#0:now | min#1:to
  =ended → to
  =paid → to
  =result → result
  =trades → to | from
  Before costs .amount → closed
  Fees .amount → fees
  Funding .amount → result | closed | fees
  It made .amount → result
live/reading/open.ts
  .away → sub#0:even | sub#1:entry
  .covered → covered
  .entry → entry
  .figures → coins | market | worst | fees | funding
  .move → move
  .open → bare | mark
  .press → stop | PRESS.price
  .price → price
  .size → size
  =all → told
  =alone → value
  =amount → add#0:sum | add#1:amount
  =change → change
  =covers → breakEven
  =from → sub#0:room | sub#1:LEEWAY
  =heldOf → amount
  =interrupts → told | room
  =lost → market | change
  =rest → fees | funding
  =room → room
  =small → value
  =stopped → stop | stop.covers
  =without → value | amount
  =worth → add#0:sum | add#1:value | value
  Liquidation .amount → liquidation
  Without an ## .amount → open
  Your ## .amount → price
  breakEven() dec#0 → entry
  ifItMoves() dec#0 → change
  ifItMoves() wayOf#0 → move
  late .how → HOW.limit
live/reading/words.ts
  # covers every cost, → covers
  # of it is → cost
  # of it was gone. → gone
  # of what you opened took → part
  #%, you’d lose → percent
  %, you’d lose #. → lost
  , # below now. → change
  , # of all you lost → part
  , funding brought # → funding
  , so they lost #. → left
  , your short costs # more than your → change
  , you’d lose # on it, even if your shor → change
  , you’d lose # on it, your short and it → change
  , you’d still lose # on it. Your short makes → change
  . By # → by
  . Everything else together lost #. → rest | without
  . Everything else together made #. → rest | without
  =addedWords → rest
  =bestWords → made
  =bookedHow → booked
  =both → funding
  =busyWords → rest
  =cost → fees | funding
  =fewWinsWords → many
  =heldWords → short | long
  =largestWords → rest
  =lastWords → result
  =partStopWords → size
  =rightAfterWords → rest
  =start → percent
  =whole → value
  Only # of → covered
  There the # for moving money is amon → moving
  They paid # in fees, and funding bro → cost
  Trades you closed within # lost → than
  Trades you held longer than # lost → than
  You paid # in fees this week. → fees
  You usually hold a losing trade for # and a winning one for → lost
  Your # largest losses cost → many
  Your # made → made
  Your best trade #: → month
  Your largest fifth of trades lost #. → lost
  about # → bare
  ades and still make money: a win brings # what a loss costs. → ratio
  and a losing one for #. → lost
  and your long cost # together. → change
  at # comes after its liquidat → price
  at its entry and you’d still be down #. → lost
  before fees, and lost # after them. → after
  came back, and together they still lost #. → result
  cost #, → lost
  cost you # over → lost
  costs #. → cost | change
  covers every cost, # from your entry. → away
  days you were # down and went on. What y → limit
  ent on. What you opened after that lost # more. → lost
  got # back → less
  in fees, and funding brought #. → funding
  is # from → room
  is # of the → lost
  is liquidated and you’d lose #. → change
  larger than after a win. Those trades #. → result
  largest losses cost #, more than your → lost
  largest losses cost #. Everything else togethe → lost
  lasting() max#0 → max#0:many
  le they were behind. Together they lost #. → result
  lost # → value | left
  lost #. → minus | long | short
  made # before costs. → made
  made # of the → made
  made # → value
  made #. Everything else togethe → won
  made #. Your → plus
  made you #. Everything else togethe → made
  minutes made # before fees, and lost → before
  minutes of a loss lost #. → lost
  of it, # → made
  of the # your trades lost. → whole
  of the # your trades made. → whole
  of your trades, but a loss costs # what a win brings. → ratio
  paid # → less
  s. At the size of your wins and losses, # would break even. → needs
  t was opened at the market’s price cost # in fees. → fees
  took # → cost
  trades you lost #. → lost
  your trades were up #. By → top
live/records.ts
  =found → value
  =listed → value
  =tradesByEnd → result
  =wholeIn → value
  value → value
live/remembered.ts
  .value → value
  =filled → value
  =value → value
live/replay-later.ts
  .ahead → ahead
  =begun → ahead
live/replay.ts
  .value → value
  .why → value
  =failed → value
  =sc → value
  =wait → min#1:POLL_MS
  takeOver() add#0 → add#0:onProgress
live/rest/fees.ts
  .amount → add#0:cents | add#1:over | cents | amount
  .fee → cost
  =exact → fee
  =fees → exact
  =over → sub#0:fees | sub#1:cents
  feeOfFill() add#0 → add#0:venue
  feeOfFill() add#1 → add#1:ours
  feeOfFill() dec#0 → price
live/rest/index.ts
  Are my positions protected? → to
  Where is my deposit? → marginUsed
live/rest/met.ts
  .dayLoss → loss
  .hour → hour
  .lost → loss | today.loss | today
  .most → limit
  .placed → hour
  .since → today
  .until → hour | today
live/rest/reads.ts
  =isBare → stop
  =valueOf → value
live/rest/rules.ts
  .limit → most
  .lost → today.lost | today | loss
  .most → dayLoss.most | most
  .perHour → hour
  .reached → today.lost | today
  .tomorrow → dayLoss.from
  .until → today
  .was → done | most
  =more → filled
  =rules → loss
  =same → limit | most
  =valueOf → value
live/rest/told.ts
  # #, ## open when last read still open .amount → profit
  # #, open# .amount → profit
  # away → room
  # can leave now → all
  # can leave your trading a → may
  # for $100 of Bitcoin → fee
  # has no → size
  #, at $## .bad → room
  #, at $## .part → min·1 | min#1:max·0 | max#1:room
  , at $# → liquidation
  .amount → mayLeave | amount | result
  =fired → stop
  =from → from
  =funding → amount
  =isIn → from | to
  =isUnknown → from
  =late → mayLeave
  =lines → mayLeave | stop
  =lost → result | ifStop
  =mine → from | to
  =missing → from | to
  =most → lost
  =named → size
  =near → room
  =price → order
  =priced → price | trigger
  =says → result
  =sum → result
  =unsure → stop
  =words → leverage
  =worst → profit
  Fee at the market price .amount → fee
  Fee when your order waits .amount → fee
  Price gap in the order book .amount → slippage
  at $# → one
  closed() → to
  example() → mark
  is nearest, # away → room
  laid() → min·0 | max·0
  leave() cent#0 → equity
  leave() scaled#0 → withdrawable
  leave() valueOf#0 → mayLeave
  told() costs#0 → reads
  told() costs#1 → topic
  told() costs#2 → kind
  told() costs#3 → inReach
live/rewind-belief.ts
  .cash → withdrawable
  .entry → entry
  .equity → equity
  .free → free
  .mark → mark
  .size → size
  .unrealisedPnl → profit
  =ask → ask
  =bid → bid
  =copyAt → value
  =mark → mark
  knownValue() → value
live/risk/bills.ts
  .amount → amount
  =amt → amount
  normalizeBills() add#0 → add#0:id
live/risk/dangers.ts
  #. #.## Its liquidation price isn’t known right now. .title → short | not.worth
  #: # short# .cost → shortfallAfter
  #: a large loss at its ###: what its # costs# .words → away
  ) is # short → shortVal
  .fell → by
  .lost → change
  .words → lost
  : # of → sub#0:size | sub#1:covered
  : # short → shortVal
  =at → price
  =away → sub#0:markPrice | sub#1:at | markPrice
  =blind → ran.unknown
  =covered → covers
  =end → liquidationPrice.value | liquidationPrice
  =exits → worth
  =far → sub#1:mark
  =left → size | sub#0:left | sub#1:part
  =loss → cost
  =mark → markPrice
  =near → add#0:mark
  =net → sub#0:most | sub#1:least
  =now → sub#0:mark | sub#1:entryPrice
  =own → margin
  =paid → max·1 | round#0:everyHours
  =rate → rate
  =sameLiq → value
  =shortVal → shortfallAfter
  =size → size
  =stopEntries → worth | by
  =stops → by | worth
  =unread → liquidationPrice
  =until → sub#0:reach | sub#1:HAIR
  =why → whole | not.worth | not.price
  =worth → size | markPrice
  =wrong → markPrice
  Everything 20% #: #.# lower higher what that costs can’t be  .cost → lost
  Everything 20% #: #.# lower higher what that costs can’t be  .weight → lost
  are # short together ( → shortVal
  can slip. 0.1% past # costs ≈ → at
  covers # of → covered
  covers only # of → covers
  dangersAfter() add#0 → add#0:symbol
  funding is ≈−# a day at this rate. → paid
  if it jumps # → GAP
  leftUntil() sub#0 → sub#0:mark | sub#0:at
  leftUntil() sub#1 → sub#1:at | sub#1:mark
  lost ≈# → whole
  made ≈# → whole
  of # has no → size
  of # → size
  of #. → size
  toStops() leaves#2 → sub#0:price
  ≈−# by its price, at worst → until
live/risk/draft-impact.ts
  .amount → amount
  .coarse → market.tickSize
  .cumulativeNeeded → cumulativeNeeded
  .draftFee → fee
  .draftLeverage → leverage
  .entryPrice → entryPrice
  .hasOpenSurviving → left
  .heldIsoLev → leverage
  .hourlyFundingRate → hourlyFundingRate
  .leverage → leverage | max·1
  .liqKnown → liquidationPrice.value | liquidationPrice
  .liqNone → liquidationPrice
  .lockedMargin → lockedMargin
  .makerFeeRate → makerFeeRate
  .mark → mark
  .minOrderNotional → minOrderNotional
  .origSize → remaining
  .price → order.price | price | mark
  .roomAfter → room
  .roomBefore → room
  .shortfallAfter → shortfall
  .shortfallBefore → shortfall
  .size → remaining | order.remaining
  .takerFeeRate → takerFeeRate
  .to → mark
  .triggerPrice → triggerPrice
  =aft → price
  =afterFromOutside → cumulativeNeeded | safeOutsideCash
  =afterOut → cumulativeNeeded | safeOutsideCash
  =against → left | buys
  =againstIso → left | buys
  =aggHold → openOrdersMarginHold
  =amt → amount
  =badDraftLev → leverage
  =badMarketSteps → tickSize | lotSize
  =baseEq → equity
  =baselineBillOutcomes → cumulativeNeeded | safeOutsideCash
  =baselineDailyCarryMain → mark | market.hourlyFundingRate
  =bef → price
  =belowMinOrder → minOrderNotional
  =calc → mark | market.tickSize
  =carryHelps → hourlyFundingRate
  =closesIso → size
  =cum → amount
  =curLev → leverage
  =d → maintenanceDeduction
  =dMark → mark
  =dailyCarry → left | to | market.hourlyFundingRate | hourlyFundingRate
  =ded → maintenanceDeduction
  =deduction → maintenanceDeduction
  =deltaEq → result | left | mark
  =den → rate
  =draftSize → size
  =dynamicDraftHoldReleased → lockedMargin | size
  =effDraftMark → mark
  =effLev → leverage
  =emptyDeltaOnly → shared
  =endDailyCarry → left | to | market.hourlyFundingRate
  =endHold → left | to | leverage | market.crossWithdrawalFloorRate
  =endPreExistingHoldReleased → lockedMargin
  =eq → result | left | mark | equity
  =eqBefore → equity
  =eqMain → equity
  =equity → isolatedEquity | result
  =evBuys → buys
  =evLocked → lockedMargin
  =evOrigSize → size
  =evPrice → price
  =evSize → size
  =fee → takerFeeRate
  =feeRate → takerFeeRate | makerFeeRate
  =feeVal → fee
  =fillFee → price
  =fillPrice → mark
  =flipIM → leverage
  =heldAbs → left
  =heldAbsIso → left
  =heldBefore → index
  =heldWasMissingData → mark
  =holdAfter → crossWithdrawalFloorRate
  =holdAtCrashEnd → left | to | leverage | market.crossWithdrawalFloorRate
  =holdBefore → leverage | crossWithdrawalFloorRate
  =holdEnd → crossWithdrawalFloorRate | leverage
  =horizonDays → max·0 | min#0:MAX_BILL_DAYS
  =im → max·1
  =imAdd → price | max·1 | max#1:leverage
  =invalidAfter → price
  =isoEqParsed → isolatedEquity
  =isoMM → mark
  =lev → max·1 | max#1:leverage | max#1:heldIsoLev | max#1:draftLeverage
  =leverage → max·1 | max#1:draftLeverage
  =liqAfter → mark | market.tickSize
  =liqBefore → index
  =liqBeforeByIndex → mark | market.tickSize | equity
  =lockLev → leverage
  =lockParsed → lockedMargin
  =lot → lotSize
  =lp → limitPrice
  =m → mark
  =marginParsed → margin
  =mark → mark
  =mm → left
  =mmSelf → mark
  =most → mark
  =newCarry → mark | hourlyFundingRate
  =newDraftMM → mark
  =noLock → lockedMargin
  =oldCarry → mark | hourlyFundingRate
  =oldDraftMM → mark
  =openNotional → price
  =opensIso → size
  =p → price
  =parsedSize → size
  =pnlToAt → mark
  =prevIsoEq → isolatedEquity
  =priceAtTau → mark | to
  =putInDanger → shortfall
  =px → limitPrice | mark
  =pxParsed → price
  =quoteSum → price
  =r → maintenanceRate | cashReserve
  =rate → rate | maintenanceRate
  =raw → makerFeeRate | takerFeeRate
  =rawFloor → crossWithdrawalFloorRate
  =rawLot → lotSize
  =rawMark → mark
  =rawPosMark → markPrice
  =rawTick → tickSize
  =recomputed → mark | market.hourlyFundingRate
  =rel → lockedMargin
  =remParsed → remaining
  =reqIso → size
  =reqSize → size
  =result → price | mark
  =s → size | safeOutsideCash
  =sp → triggerPrice | price
  =stopPx → stop
  =sumPosHoldBefore → mark | leverage | market.crossWithdrawalFloorRate
  =take → size
  =totalMM → mark
  =trigPx → price | triggerPrice
  =upnlParsed → unrealisedPnl
  =val → rate
  =validBefore → price
  =w0 → tradingWithdrawable
  =walked → shared | equity
  =wasIsoLiqBefore → index
  =wasNear → room
  =wasPoolLiqBefore → equity
  buildBaselineScenario() collectOrdersForPool#2 → shared
  buildStaticPoolCrashCache() → left | leverage | result
  evaluateAtSize() buildUnknownResult#7 → fee
  findSmallestCut() add#0 → add#0:flatSteps
  parsedOrdersOf() set#1 → lockedMargin
  prepareAccount() add#0 → add#0:poolKey
  walkPoolCrash() add#0 → add#0:symbol
  walkPoolCrash() → left | leverage | result
live/risk/impact-adapter.ts
  .amount → amount
  .availableAfter → availableAfter
  .cumulativeNeeded → cumulativeNeeded
  .entryPrice → entryPrice
  .fee → fee
  .id → price
  .isolatedEquity → isolatedEquity
  .leverage → max·1
  .limitPrice → price
  .liqAfter → liqAfter.price | liqAfter
  .liqBefore → liqBefore.price | liqBefore
  .lotSize → lotSize
  .makerFeeRate → makerFeeBps.value | makerFeeBps | makerFeeRate
  .margin → margin
  .mark → mark.value | mark
  .markPrice → markPrice
  .maxLeverage → max·1
  .minCutQuote → draftFillPrice
  .minOrderNotional → minOrderNotional
  .price → price | limitPrice
  .roomAfter → roomAfter
  .roomBefore → roomBefore
  .safeOutsideCash → safeOutsideCash
  .shortfallAfter → shortfallAfter
  .shortfallBefore → shortfallBefore
  .size → size
  .stop → stop
  .takerFeeRate → takerFeeBps.value | takerFeeBps | takerFeeRate
  .target → target
  .tickSize → tickSize
  .tradingWithdrawable → tradingWithdrawable
  .triggerPrice → price
  .unrealisedPnl → unrealisedPnl
  .value → liquidationPrice.value | liquidationPrice | liqAfter.price | liqAfter | value
  .withdrawableAfter → withdrawableAfter
  .withdrawableBefore → withdrawableBefore
  =aggHold → openOrdersMarginHold
  =at → remaining | price
  =avail → crossAvailable
  =availBefore → crossAvailable
  =cashReserve → extraCushion
  =crossAvailable → crossAvailable
  =ded → maintenanceDeduction
  =fee → fee
  =feeDec → fee
  =fillPx → price
  =free → tradingWithdrawable
  =held → leverage
  =impactAccount → waits
  =isoFeeFromMargin → fee | takerFeeRate
  =isoMargin → margin
  =leaves → mayLeave
  =leverage → max·1
  =mark → markPrice | mark
  =markPx → markPrice | mark.value | mark
  =mk → markPrice | mark
  =most → maxSafeSize
  =nextMaker → makerFeeRate
  =nextTaker → takerFeeRate
  =oldAbs → size
  =out → safeOutsideCash
  =platBps → platformFeeBps
  =posSizeBySymbol → size
  =priceScaled → price
  =rate → maintenanceRate
  =raw → marginTiers.value
  =rawLev → leverage
  =remaining → remaining
  =reserve → cashReserve
  =secs → round#0:intervalSeconds
  =size → size | maxSafeSize
  =sizeAdded → size
  =spotBuyFeeInBase → arrives
  =sz → size
  =total → add#0:total | add#1:usable | add#1:v
  =trig → trigger
  =trigPx → triggerPrice
  =v → value | mayLeave
  =valDec → value
  =whole → size
  =worstScaled → worst
  assessLiveDraft() unknownImpact#1 → tradingWithdrawable
  collateralOf() → marginAccount.value
  dexOf() → listedBy.value
  hourlyFundingOf() → funding.value | funding
  keepFor() delete#0 → value
  openOrdersMarginHoldOf() → amount
  projectCrossAfter() → result
  safe money .amount → extraCushion
  safeOutsideCashFromHave() add#1 → add#1:leaves | add#1:v
  safeOutsideCashFromHave() → value
  withWaitsAt() parseDec#0 → tradingWithdrawable | openOrdersMarginHold
live/risk/index.ts
  .account → value
  .atStop → stop.rest | stop | stop.result
  .closed → closed
  .equity → equity | add#0:all | add#1:is | sub#1:was
  .fills → value
  .funding → funding
  .goesWithout → value
  .value → value
  .watch → add#0:off
  =activeBills → value
  =adds → effect
  =aggOrderHold → value
  =base → value
  =from → value | price
  =fundingByMarket → funding
  =heldNow → value | size
  =made → value
  =next → value
  =sumsOnce → together.equity | equity
  =valueOf → value
  =walk → value
live/risk/margin.ts
  .left → size
  .mark → value | mark
  .size → size
  .to → mark
  =against → left
  =equity → add#0:equity | add#1:brings
  =fill → result | left
  =held → left
  =isOut → left | add#0:equity
  =kept → add#0:sum | add#1:left
  =keptAt → left
  =left → add#0:left
  =long → left
  =made → add#0:sum | add#0:result | add#1:left | sub#1:mark
  =mark → mark | mark.value
  =moving → to | mark
  =opens → sub#1:closes
  =priceAt → to | mark | add#0:mark | sub#0:to | sub#1:mark
  =result → sub#0:result | sub#0:price | sub#1:mark | result
  =rises → to | mark
  =said → equity
  =stays → sub#0:held | sub#1:closes
  =way → sub#0:price | sub#1:mark | sub#0:to
  aloneOnTheWay() dec#0 → mark.value | mark
  fillsOf() dec#0 → price | size
  walk() met#2 → leg.to | leg.mark
live/risk/most.ts
  mostOf() add#1 → add#1:OVER
live/risk/own.ts
  .asks → plain#0:value.asks | plain#0:value
  .bids → plain#0:value.bids | plain#0:value
  .crossEquity → add#0:cross | add#1:needs
  .index → index
  .markets → value
  .mode → value
  .orders → value
  .total → total | value
  .value → value
  =ample → size
  =books → value
  =checks → data.value
  =cross → crossAvailable.value | value.crossAvailable | value
  =inAll → add#0:sum
  =indexByMarket → index
  =last → price
  =lines → value
  =listedMarket → value
  =markStr → mark.value | mark | markPrice
  =needs → value
  =onePot → up
  =open → value | size
  =ownKeys → data.elsewhere
  =shares → value
  =valueOf → value
  =worth → value
  reading() untold#0 → up
  reading() untold#1 → value
live/risk/steps.ts
  .tickSize → tickSize
live/risk/suppose.ts
  .crossAvailable → crossAvailable
  .margin → add#0:margin | add#1:margin
  .orders → target
  =markPrice → markPrice | mark.value | mark
  =moved → sub#1:cost
  =stop → cover.stop | stop
  =total → add#0:before | add#1:size
  supposed() dec#0 → size | price | entryPrice
  supposed() → liquidation
live/risk/walk.ts
  .covered → covered
  .dollars → sub#0:dollars.total | sub#0:dollars | dollars
  .dollarsAtMs → dollars
  .forcedClose → liquidationPrice.value | liquidationPrice
  .funding → value.rate | value
  .loss → loss
  .margin → margin
  .mark → mark
  .price → price
  .share → share
  .size → size | remaining
  .sizeDecimals → lotSize
  .stop → price | stop
  .total → dollars.total | dollars
  .trigger → price
  .value → size | markPrice | value
  = → price
  =after → stop
  =at → stop
  =before → price
  =book → plain#0:bids | plain#0:asks
  =cap → value
  =closed → size
  =dollars → terms.dollars
  =each → each
  =equity → equity
  =fixLoss → tighten.loss | loss
  =fixLossCount → tighten.covered
  =full → value.size | value
  =keepSize → size
  =left → margin | unrealisedPnl
  =loss → size
  =mark → mark.value | mark | value | size | markPrice
  =move → size | sub#0:mark | sub#1:stop | sub#0:stop | sub#1:mark
  =ours → ours
  =own → marginAccount.value
  =price → price
  =profit → unrealisedPnl
  =ratioMargin → margin | size
  =ratioProfit → profit | size
  =realizedProfit → profit | size
  =size → size
  =stop → trigger
  =taker → takerFeeBps.value | takerFeeBps
  =tiers → marginTiers.value
  At worst you lose the $# set aside for it. → round·2·ceil
  fired, and # is still → left
  offeredBefore() away#0 → stop
  offeredBefore() → stop
live/risk/words.ts
  =pct → places
  =shareOf → value
  cash() num#1 → places
live/risk/worst-days.ts
  =move → move
  =raw → value
  =worstDaysOf → value
live/say/coming.ts
  .watch → add#0:own
live/say/numbers-spoken.ts
  .value → value
  =p → max#0:length | max#1:length
  =val → value
  compileSpokenNumbers() push#0 → value
live/say/on-every.ts
  =ASK → raw
  =AT → raw
  =AWAY → raw
  =EVERY → raw
  =FAR → raw
  =GROUP → raw
  =ON → raw
  =ONE → raw
  =ONE_THEN → raw
  =OPEN → raw
  =STOP → raw
  =THEN → raw
live/say/portfolio.ts
  =afterVerb → index
  =beforeAnd → index
  =beforeExcept → index
  =computedStop → mul#0:start | mul#1:dist
  =dist → abs#0:entry | abs#0:stop | div#1:entry
  =exceptSearchStart → index
  =isLosingSideStop → stop | entry
  =match → profit
  =pct → abs#0:entry | abs#0:stop | div#1:entry
  =pnlOk → profit
  =pool → profit
  =remainder → index
  =remaining → profit
  =sizeExpr → mul#0:size | mul#1:scale
  =start → ask | bid
  =sz → num·6 | mul#0:size | mul#1:scale | size
  You hold no # position, so nothing is → unknown
  exact coin or dollar size (for example “# → num·6 | mul#0:size
  posValue() mul#0 → mul#0:size
  posValue() mul#1 → mul#1:mark
  resolvePortfolioClose() add#0 → add#0:market | add#0:id
  shareWord() → num·2
  stop #% → num·2 | pct
live/say/reader.ts
  # is far from the price of → n
  # or → size
  # times the risk → n
  #× leverage → n
  , not #. → n
  , or # → many
  .amount → round·2 | mul#0:equity | mul#0:may
  .lev → lev
  .stop → mul#0:from | mul#1:away
  .w → n
  =about → low
  =aboutMargin → low
  =after → low
  =all → size | amount | mul#0:amount | equity | beside
  =allOneMarketOrders → low
  =amount → amount
  =amountNext → low
  =asked → amount
  =at → entry | stop | target | price·1 | mark | div#0:cost | div#1:size | stop.price
  =away → low
  =bare → size
  =bestPos → index
  =big → div#0:asked | div#1:start
  =bought → t.low
  =called → exact | plain#0:w
  =canonTokens → canonical
  =check → canonical
  =choices → canonical
  =closes → whole | t.low
  =coin → exact
  =coins → open | low
  =dollarsOrCoins → worth
  =eitherOr → low | target
  =exit → n
  =exitNext → low
  =exits → stop | target
  =fmt → amount
  =goes → t.low
  =gone → exact
  =have → size | amount
  =hits → exact
  =isName → low
  =lev → lev
  =limit → entry
  =m → low
  =many → exact
  =means → n
  =off → low
  =ok → below
  =one → n | round·0 | round#0:equity
  =orders → low
  =part → div#0:n | div#1:worth | min#0:ONE | min#1:div·ceil | div#1:have
  =partly → share | size
  =passed → ask | bid
  =pct → num·2
  =price → mul#0:from | mul#1:n
  =profit → low
  =res → canonical
  =risk → risk
  =said → t.low
  =selling → t.low
  =share → share
  =show → n
  =size → size
  =skip → low
  =skipItsDeed → low
  =smaller → t.low
  =st → stopAim | dir | mark | start
  =start → toStep#1:limit | ask | bid
  =stopAim → stop
  =t0 → size
  =targetAim → target
  =tg → targetAim | dir | mark | stop.price | stop | div#0:cost | div#1:size | at | start
  =to → stopAim | dir | mark
  =w → low
  =ways → cut#0:low | n | cut#0:gone
  =words → low
  =worth → mul#0:have | mul#1:mark | mul#0:n | mul#1:start
  =x → lev
  At # or at market? Keep one. → limit
  Close # or → share
  Dollars or coins? $#, or → many
  Limit # or → price
  Stop # or → stop
  Target # or → target
  You hold # → have
  You hold no #, so nothing is closed. → t.low
  at # → limit
  close # → big
  close #% → n
  exactly # → amount
  is far from the price of #. Check it. → mark
  is worth #, not → worth
  limit # → n
  o size, so this uses your last risk of $#. → num·2 | lastRisk
  or #? → size | price | stop | target | share
  price → entry
  read() add#0 → add#0:raw | add#0:sp | add#0:many | add#0:w
  read() add#1 → add#1:value
  sayCore() cut#0 → cut#0:gone
  sayCore() num#0 → from | n
  sayCore() toStep#1 → toStep#1:mark
  sayCore() → lev | target | stop | risk | share | size | entry
  stop # → n
  stop → stop
  target # times the risk → n
  target # → n
  target → target
live/say/restate.ts
  ### of → lever | price | stop | target
  .amount → amount
  .n → amount
  .unit → amount
  =a → amount
  =amount → amount
  =front → amount
  =loose → amount
  =n → amount
  =same → amount
  lever#x## ### price at .amount → amount
  pieceOf() → stop
  price → price
  restated() → amount
  stop → stop
  target → target
live/say/seen-now.ts
  .ask → ask
  .beside → amount
  .bid → bid
  .cost → entry
  .entry → entry
  .iso → margin
  .lev → leverage
  .mark → mark
  .size → size
  .stop → stop | said.stop
  .target → target
  =amount → amount
  =equity → equity
  =price → trigger
  =profit → profit
  =size → size
  =valueOf → value
live/say/seen.ts
  =price → mul#0:made | div#1:made
  =results → ownIfStop | ownIfTarget | ifStop | ifTarget
  =wanted → mul·ceil | mul#0:lost | mul#1:r
  num() round#0 → round#0:one
  num() round#1 → round#1:places
  usd() abs#0 → abs#0:round·2
  usd() round#0 → round#0:one
live/say/spoken.ts
  .words → ask
  =after → index
  =afterAbort → index
  =afterAll → index
  =afterHasMarketOrAll → exact
  =before → max·0 | index
  =choices → index
  =hasNamedMarket → exact
  =hasResolvedMarketOrAll → exact
  =hasTargetMarketRaw → exact
  =idx → index
  =isGroupFilterSlot → max·0
  =isResolvedMarketTok → exact
  =s → index
  =singleNamedBases → exact
  =withoutRamble → exact
  marketLookup() add#0 → add#0:b | add#0:nl | add#0:alias
  rewriteNaturalClauses() add#0 → add#0:b
live/services.ts
  .closed → value
  .is → value
  .read → value
  .up → value
  .value → data.value | value
  .watch → add#0:own | add#0:teardown | add#0:ownCb
  .why → value
  =lastAddress → value
  =made → data.value
  =one → data.value
  =own → value
  =restsUntil → min#0:REST_MS
  =tellingHeard → max·0
  read() add#0 → add#0:key
  tellLater() add#0 → add#0:tell
  tellTogether() add#0 → add#0:tell
live/shared.ts
  .amount → risk
  .draft → value
  .held → value | data.value
  .leverage → leverage
  .price → worst
  .stop → stop
  .take → value
  .target → target
  .value → value
  .worst → worst | limit
  =found → data.value
  =holds → size
  =market → value
  =now → stop
  =seen → elsewhere
  =takingOf → best
  their entry, #. → entry
live/standing.ts
  .watch → add#0:own
  =newest → value
live/store.ts
  .value → value
  .watch → add#0:own | from
  =at → min#0:at | min#1:at
  =next → value
  =owed → value
  =read → value
  =sources → from
  =stands → max·0 | max#1:left
  =stop → add#0:onChange
  all() push#0 → value
  perKeyLately() slice#1 → max·0
live/together.ts
  .answer → sent
  =leave → sent
  together() add#0 → add#0:name
live/trades-of.ts
  .amount → amount
  .made → made
  .openedAt → from | open
  .price → price
  .result → sub#0:closed | sub#1:fees | add#1:funding
  .side → open
  .size → peak
  =adds → after | before
  =after → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =amount → amount
  =at → after
  =closed → add#0:closed | add#1:made
  =ends → after
  =fee → add#0:venueFee | add#1:builderFee
  =fees → add#0:fees | sub#0:fee | sub#1:next
  =held → after
  =into → amount
  =next → amount
  =now → open | last
  =open → amount | made
  =out → amount
  =over → after
  =peak → after
  =price → price
  =sum → add#0:sum | add#1:amount
  =worth → amount | price
  fundingOf() add#0 → add#0:id
  fundingOf() add#1 → add#1:amount
  inOrder() get#0 → after
  inOrder() set#0 → after
  walked() size#0 → before
  walked() sub#0 → sub#0:amount | sub#0:fee
  walked() sub#1 → sub#1:over | sub#1:next
  walked() → peak | closed | fees
live/usual.ts
  .entry → price
live/waits/index.ts
  .price → price
  .targetPrice → price | targetPrice
  .words → price
  =answer → add#0:id | by
  =ask → value
  =out → by
  =valueOf → value
  =wait → ask
  =when → targetPrice
  Its time is over. From # to → unread.from
  to # nobody could read the pr → unread.to
live/waits/plan.ts
  .amount → risk | size | value
  .held → size
  .price → stop | price
  .risk → amount
  .share → percent | size
  .size → amount
  .stop → price | stop
  .target → target
  .value → amount
  =share → share | percent
  stillThere() dec#0 → size
live/waits/read.ts
  # is far from the price of → price
  , or by #? → price
  .leverage → lev
  =a → earns.amount
  =at → index | ownIfStop | ifStop
  =away → mul#0:mark | mul#1:price | price
  =by → far | price
  =done → price
  =i → long
  =length → other
  =loose → far
  =plain → a
  =price → toStep#1:price
  =what → size
  To #, or by → price
  at # comes first and closes i → x
  at # → price
  at #. → price
  condition() → price | far | done
  effectOf() abs#0 → abs#0:a
  effectOf() parse#0 → size
  is above # already. → price
  is below # already. → price
  is far from the price of #. Check it. → mark
  near() toStep#1 → toStep#1:raw
  or a candle of 1h, 4h or 1d, and not of #. → other
  stop → stop.price | stop
  target → target.price | target
live/waits/words.ts
  #% of → num·2 | mul#0:part
  =part → share
  =sizeWords → amount
  actWords() joined#0 → stop
  actWords() joined#1 → price | target
  actWords() joined#2 → price
  actWords() joined#3 → leverage | stop | targetTo
  actWords() joined#4 → stop | target
  actWords() joined#5 → target
  actWords() shown#0 → leverage
  actWords() sizeWords#0 → size
  at # → price
  came() shown#0 → price
  close # → share
  from # to → from
  risk # → amount
  stop # → stop
  stop to # → stop
  target # → target
  target to # → targetTo | target
  to # → to
  waitsFor() shown#0 → price
live/wallet-first.ts
  .words → value
  =next → value
  =words → value
live/wallet.ts
  =said → data.value
live/you/acts.ts
  .standing → value
  =said → value
  createActs() → behind
live/you/answers.ts
  .list → value
  .mark → value
  .unread → value
  =ours → value
  settled We marked your letter as settled We answered you .at → changed
  settled We marked your letter as settled We answered you .id → changed
  settled We marked your letter as settled We answered you .read → changed
live/you/closing.ts
  closingOf() add#1 → add#1:amount
live/you/inbox.ts
  % the exchange closes a trade. # more would have brought → asked
  %. # more would have brought → asked
  .fee → fee
  .price → price
  .result → result
  .unread → min#0:unread | min#1:length | max·0
  =even → price
  =exit → exit
  =extra → value
  =from → value
  =look → value | add#0:id
  =newest → max·0 | max#1:value
  Your trades held # of the → used
  of the # you had for trading then → value
live/you/index.ts
  .before → before
  .most → limit
  .proved → value
  .shown → value
  .trading → trading
  =open → value
live/you/later.ts
  .reach → reach
live/you/letters.ts
  .list → changed
live/you/orders.ts
  .end all keys → data.cap
  .prove email → ask
  .renew password → ask
  .tell me about → told
  .tell me by → told
  =now → value
  =opensAt → data.ask
  =s → max·1
live/you/telling.ts
  =readLocalPushBrave → value
  =readLocalPushEndpoint → value
  =serverEndpoint → to
live/you/told.ts
  =brave → value
  =endpoint → value
live/you/traders.ts
  .value → value | value.elsewhere
  =access → value
  =up → up
live/you/wallets.ts
  =it → value
ui/account-scope.ts
  =as → value
  =made → value.made | value
  =viewChanged → value
  =walletChanged → value
ui/app/coin.tsx
  Coin() add#0 → add#0:url
  onLoad=<img → add#0:url
ui/around/entrance.ts
  #px → toFixed·2 | toFixed·3
  .opacity → max·0.001
  .translate → toFixed·3
  0 #px → toFixed·2
  = → cut·0·255
  =X → left
  =a → abs#0:x | much | spread
  =above → cut·0 | cut#0:at | cut#2:STEPS
  =at → cut#0:l
  =away → max·0 | max#0:left
  =b → abs#0:y
  =b1 → cut·0·255
  =behind → behind
  =by → max·4 | min·0.05
  =coarse → max·4 | max#1:fine
  =dpr → min·2
  =draw → near | toFixed·3
  =edge → round#0:cut·3
  =field → max·0
  =filtered → cut·0·255
  =g1 → cut·0·255
  =height → max·1 | round#0:h
  =leaves → near
  =less → min#0:r | max#0:warm
  =lit → cut·0
  =low → max·0
  =moves → left | near
  =near → near
  =now → cut·0 | cut#2:LATE_MS
  =off → max#0:a | max#1:b
  =pane → behind
  =part → much
  =r → max·1
  =r1 → cut·0·255
  =rests → abs#0:near
  =s → max·0.32 | max#0:sigma | max·0
  =sharpness → max·0.001
  =softest → cut·0.85·2.4
  =t → abs#0:x
  =to → effect
  =width → max·1 | round#0:w
  blur(#px) → toFixed·2
  enters() softer#1 → behind
  enters() → behind
  grows() max#0 → max#0:W | max#0:H
  grows() max#1 → max#1:a | max#1:b
  inset(#px → toFixed·3
  px #px round 12px) → toFixed·2
  px #px → toFixed·2 | toFixed·3
  rgba(#, → toFixed·1
ui/around/film.ts
  fails() add#0 → add#0:src
ui/around/first.ts
  =button → target
  =largest → max#1:min·1
ui/around/fresh.ts
  =mark → mark | value
  =market → value
  fresh() add#1 → add#1:div·half-up
  fresh() div#0 → div#0:away
  fresh() mul#0 → mul#0:mark
  fresh() neg#0 → neg#0:away
  fresh() plain#0 → plain#0:toStep·half-up
  fresh() toStep#0 → toStep#0:mul·half-up
ui/around/grow.ts
  #px → toFixed·1
  ) scale(#) → toFixed·6
  .duration → min·820
  =n → toFixed·3
  =side → max·0
  =under → max·0
  =way → max#0:x | max#1:y
  linear(#) → toFixed·4
ui/around/held.ts
  .at → value
  .pasted → value
  .words → value
  holds() → value
ui/around/index.tsx
  .step → from
  =back → max·0
  =cut → min·1 | min#1:max·0 | max#1:v
  =hear → target
  =large → min#0:most | max#1:min·1
  =now → from
  Around() min#1 → min#1:length
  onClick=<button → from
  src=<img → last
  wanted=<Film → max·1 | max#0:at
  …Back Open my desk Continue Skip → after
ui/around/says.ts
  =since → value
  =was → value
ui/columns/SmallerLine.tsx
  # less is in trading. → less
  #, smaller size → next
  #, smaller size# → next
  =short → amount
  You took out #. → less
  Your usual → usual
ui/columns/again.ts
  .result → net
ui/columns/all-ends.tsx
  .share → share
  =figures → ahead
  =partial → share
  AllEnds() cash#0 → sum
  at #, # open#one ### #s# one stays# stay#at every ## .sum → add#0:a | add#1:b
  …watching Close all → sum
ui/columns/alone.ts
  =reading → value
  =short → value
  =source → safeMoney
  =trades → size | stop.trigger | stop | stop.covers
  =walk → value
ui/columns/below.tsx
  =all → max·4 | max#1:most
  =at → stop | trigger
  =brings → brings
  =list → value
  =sum → add#0:a | add#1:v
  =unread → stop | stop.trigger
  =x → brings
  a=<Row → at
  b=<Row → brings | cost | what | amount
  b=stopIf every # fires# If every target is reached → v
  className=<span → amount
  warn=<Row → needs
ui/columns/beside.tsx
  =own → amount
  =worth → add#0:a | add#1:b
  besideOf() cash#0 → worth
ui/columns/called.tsx
  onChange=<input → target.value | target
ui/columns/can.ts
  =amount → add#0:lacks | add#1:fee
  =isOut → from | to
  =isUnread → amount
  =lacks → sub#0:amount | sub#1:most
  =lies → from | to
  =out → from | to
  =payers → to | most | from
  =placesOf → from | to
  =sells → amount
  =sendable → to
  =stay → amount
  =ways → off.closed
  You can use # → free
  Your wallet needs # → lacks
  leads() some#0 → to | from
  unreadHere() unreadOf#0 → value
ui/columns/cents.ts
  .closed → closed
  .fees → fees
  .funding → funding
  .made → cents
  .sold → sold
  =afterwards → after
  =arrived → amount | money·
  =booked → of | plus | v | max·2
  =costs → noLess#0:of
  =digits → add#0:closed | add#1:funding | add#2:fees
  =digitsOf → cut#0:x | cut#1:n | cut#0:whole
  =each → round·2·half-up | round#0:x
  =exact → x | plus
  =gets → noBetter#0:of
  =left → sub#0:whole
  =listed → x | plus
  =makes → noBetter#0:of
  =rest → sub#0:whole
  =rounded → round·2·half-up | round#0:x
  =small → abs#0:x
  =sums → sum
  =target → add#0:left
  =v → cut#0:of | cut#1:least
  partsIn() booked#0 → x
  partsIn() booked#2 → digits
  partsIn() cash#0 → x
ui/columns/chart.tsx
  =Worth → last | v
  =current → left
  =d → toFixed·1
  =dollars → round#0:v
  =h → max#0:h | max#1:h
  =hi → max#0:hi | max#1:v
  =l → min#0:l | min#1:l
  =last → value
  =lineWidth → max·1
  =lo → min#0:lo | min#1:v
  =look → value
  =px → max·1
  =st → toFixed·10 | max·1e-9 | max#0:n
  =t → min·1
  =words1 → v
ui/columns/close-half.tsx
  Close half → amount
  aria-description=Close half → amount
ui/columns/coin.tsx
  # a day → carry
  # done → filled
  # left · Fill unknown → filled.remaining | filled
  # more, further away → left
  , # in all → size
  , # of it → size
  .a → price
  .at → price | trigger
  .price → entry | stop.trigger | stop | target.trigger | target | price
  .size → size
  .stop → stop
  =About → about
  =Line → at
  =brings → open
  =coinMark → stop.trigger | stop | stop.covers | size
  =marks → entry | stop.trigger | stop | stop.covers | stop.bare | size | target.trigger | target
  =sold → sold
  =stop → stop
  =waiting → price | size | filled
  =watching → price
  At a # day → pct·0 | on.level
  Auto-sell, # of it → size
  Bought at # → bought.price
  Its auto-sell at # was reached and didn’t s → coinIs | failed.stop
  Moves() max#1 → max#1:min·20
  Moves() one#1 → week | month | quarter
  Moves() slice#1 → max·12
  Size and worth → size
  Target# → target
  Yours() slice#1 → max·0
  a=# ## buy Buy Sell → price | trigger
  a=In ## → amount
  a=Target## known No target Target not read → target.trigger | target
  a=late → trigger | stop.trigger | stop | many·8 | x
  a=stopNo ## → coinIs | trigger | stop.trigger | stop
  at=Entry → entry
  at=Liquidation Liquidation, in all Liquidation, from entry → liquidation
  b=# a day# → neg#0:carry
  b=# ended, # won# → closed
  b=Best and worst → best
  b=Fees and funding so far → add#0:paid.fees | add#1:paid.funding
  b=Highest ever, # ## → top.price
  b=Liquidation Liquidation, in all Liquidation, from entry → makes
  b=Made you in 24h in ## Made you in 24h → day
  b=Next funding → carry.amount | carry
  b=Size and worth → value
  b=Target## known No target Target not read → target
  b=Traded in a day → volume
  b=What you sold, fees inside → sold
  b=long Long Short by hand unknown stop stop target target liqu → result
  b=stopNo ## → brings
  c=<Fact → v
  c=A usual day. #: #×# The last 24h A usual day → pct·1 | usual
  c=Best and worst → worst
  c=Highest ever, # ## → pct·0 | top.below
  c=In ## → change24h
  c=So far, from entry → pct·1 | share
  className=<span → change24h | share | carry.amount | carry | target | makes | sold | closed | best | worst | result | neg#0:carry
  name=# ## buy Buy Sell → size
  name=A usual day. #: #×# The last 24h A usual day → toFixed·1
  name=Your trade × → leverage
  name=long Long Short by hand unknown stop stop target target liqu → many·4 | size
  press=# more, further away# → open
  to=<Away → trigger | target.trigger | target | price
  to=<Left → carry
ui/columns/danger.tsx
  .amount → safeQuote | safeBase
  .availableAfter → freeAfter
  .exactAfterFree → after.free | after
  .price → price | worst
  .sizeStep → sizeStep
  .sized → size
  =counts → value
  =others → value
  =safe → safeMoney
  =target → value.target | value
  className=<span → mark
ui/columns/deal-words.ts
  # at → size
  # left → left
  # margin → neg#0:amount | amount
  .figure → brings
  .more → did | left
  .says → value | least
  .warn → by
  =all → asked.cutTo | asked.size | add#0:net | add#1:open
  =askedOf → size
  =at → v | many·8
  =before → add#0:left | add#1:size
  =beforeFunding → sub#0:made | sub#1:fees | add#1:settlementAdjustment
  =big → many·8 | size
  =by → by
  =cut → asked.cutTo
  =feeDigits → fee | fees
  =half → neg#0:off | sizeStep
  =least → cut#0:value | cut#1:n | cut#0:all
  =off → add#0:size | add#1:size | sub#1:before
  =out → amount
  =price → to | from
  =rest → asked.remaining | sub#0:all | sub#1:size
  =values → value
  Collateral adjustment .value → settlementAdjustment
  Fees .value → neg#0:fees
  Funding .value → funding
  Leverage #× → leverage
  What came out .value → net
  at # or better → price
  at # → price
  closed By its price Closed so far .value → made
  fee # → fee
  for # of it → covers
  from # → from
  sumOf() digitsOf#1 → net
  the exchange cut it to # → asked.cutTo
ui/columns/deal.tsx
  .figure → value | whole
  .value → stop
  =bare → bare | size
  =signed → v
  =sum → profit
  Leverage .value → leverage
  Target .value → target
ui/columns/guard.tsx
  () → last
ui/columns/half.ts
  .amount → many·64 | size
ui/columns/holds.tsx
  =now → value
ui/columns/home.tsx
  # ### stop stop part, # of it# .at → trigger
  # ### stop stop part, # of it# .near → trigger
  # you own, ## partial auto-sell auto-sell .at → stop.trigger | stop
  # you own, ## partial auto-sell auto-sell .near → stop.trigger | stop
  , # of it → size
  .bought → amount
  .came → arrives
  .coin → size
  .price → did.price | did
  .width → max·1 | max#1:b
  =at → price | trigger | toFixed·1 | most | sum
  =broughtWords → many·32 | v
  =carried → add#1:carry.amount | add#1:carry
  =cents → add#0:cents
  =coinAhead → change
  =dollars → amount | mul·half-up
  =moveLines → needs | arrives
  =paid → carry
  =parts → value
  =q → mark
  =rows → value
  =shares → value
  =size → did.size | did
  =sum → add#0:sum | add#1:value
  =total → everything
  =v → value | brings
  =value → add#0:value | add#1:value
  =whole → add#1:value
  Alert #: ##Tells you: ## .at → price
  Alert #: ##Tells you: ## .near → price
  Funding on ## 1 trade# trades# .until → min#0:carry
  Made() listed#0 → what
  Made() listed#1 → amount
  USDC Dollars .value → value
  deposit wallet Money arrives Money lands .brings → arrives
  shareText() tenthsText#2 → whole
  soon() sort#0 → near
  split() add#0 → add#0:asset
  split() → value | cents
  stop → stop
  swapped() cash#0 → usd
  target → target
  tradeAhead() → target.ahead | target | ahead
  useOtherLines() map#0 → price | stop.trigger | stop | stop.covers | failed.stop
  useShares() usePart#1 → everything
  useSoonLines() map#0 → size | filled | price | trigger | stop.trigger | stop | stop.covers | stop.bare | target.trigger | target | carry | fired.left
ui/columns/kept.ts
  .words → waits
ui/columns/kit.tsx
  .set → leverage
  =Moved → move
  =MovedIn → move | places
  =Price → p
  =amount → amount | value
  =c → round#0:mark
  =costOf → cost
  =far → mark
  =inCoin → many·5 | coin
  =keep → max·1
  =look → max·0
  =m → max·0
  =p → mark
  =pct → percent· | a
  =priced → p
  =quoteOf → value
  =rough → d
  =s → round·half-up | round#0:a | round#1:places
  =seen → toFixed·12
  =t → money· | a
  =usable → round·0·floor | round#0:of
  =waitsAt → p
  =way → mark
  =whole → cash·0 | of | plus
  You have # → amount
  many() abs#0 → abs#0:a
  marketsBy() → by
  onBlur=<input → left
  onChange=<input → target.value | target
  onFocus=<input → target
  value=<input → value
ui/columns/landed.ts
  deal .id → result
  dealOfPage() dealAfter#1 → out
ui/columns/last-home.ts
  =to → min#0:bottom | min#1:top
  stands() some#0 → value
ui/columns/last-trades.ts
  .all → value
ui/columns/late-here.tsx
  LateHere() plain#0 → plain#0:words
  …Got it → plain#0:words
ui/columns/later.tsx
  =press → target
  =watch → add#0:f
ui/columns/leaves.ts
  .amount → mayLeave
  .gaps → value
  .places → value
  =all → money.mayLeave
  =silent → amount
  Can leave now .amount → mayLeave
ui/columns/left.ts
  =unheard → whole
  =useLeft → add#0:f
ui/columns/lists.tsx
  # of → filled
  =at → price | trigger
  =away → daily.away
  =by → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =funded → carry | abs#0:carry
  =mark → mark
  =shown → max·40
  AwayIs() → moved | told
  Brought, all costs inside → result
  Fee Fee inside it → fee
  In at → entry
  Its # had promised# → said.amount
  LineIs() many#0 → n
  LineIs() plain#0 → plain#0:more
  Not known · # left → filled.remaining | filled
  Out at → exit
  Price → price | did.price | did
  Size → did.size | did
  Told() plain#0 → plain#0:words
  Worth → usd
  at # → p
  b=<Fact → brings
  b=<Row → carry.day | carry
  className=<b → result
  className=<span → sums.earned | brings | carry
  figure=<Head → what
  figure=Activity → sums.earned
  from=<SinceMoved → from
  long Long Short → size
  move .id → move
  name=# # ## buy Buy Sell → size
  name=<Head → plain#0:words
  of # → size
  of=<Did → effect
ui/columns/made.ts
  , this close alone # → alone
  .alone → brings
  .amount → brings
  =closed → did
  =ended → did
  =left → many·8 | open
  =main → asked.trigger
  =near → size
  =reads → whole
  =stands → size | open
  =tells → result
  =whole → whole
  =worthOf → mul·half-up | mul#0:price | mul#1:size
  The whole trade made # after fees and funding → amount
  This alone made # after its fees. → net
  This part made # after its fee. → amount
ui/columns/margin.ts
  .after → liquidation.after | liquidation
  .drag → change | amount
  .far → sub#0:div·half-up | div#0:at | div#1:mark
  .now → liquidation.before | liquidation
  .ready → after
  =ended → at
  =mark → mark
  =most → toStep·floor | toStep#0:most
  =there → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =to → amount
  Free to use → before.free | ownMargin.before | after.free | ownMargin.after
  In this trade now → margin
  In this trade → before.margin | ownMargin.before | after.margin | ownMargin.after
  Liquidation → liquidation.before | liquidation | liquidation.after
  add Margin added Margin taken out .words → amount
  useMarginForm() useState#0 → amount
ui/columns/mine.tsx
  =list → value
  a=<Row → price
  c=<Row → pct·1 | share
  className=<span → share | openProfit
  figure=Your trades → openProfit
  more=<Row → leverage
  to=<Away → price
ui/columns/money-asked.ts
  .amount → amount
  .arrives → arrives
ui/columns/money.tsx
  #|sum → v
  =END → to
  =START → from
  =all → ahead
  =coins → to | from | most
  =need → needs
  =s → v
  =tall → min·13 | min#1:max·8
  =today → value
  =trading → from | to
  =why → deposits | withdrawals | trading | funding | fees
  You can send up to # from your trading accoun → most
  You have now → now.all
  Your coins → ahead | ahead.change
  Your trades, exits inside → ahead
  a=USDC Dollars → amount
  b=<Fact → end | amount
  b=<Part → amount
  b=<Row → value | amount | result
  b=USDC Dollars → most
  c=USDC Dollars → change24h
  className=<span → change24h | result
  figure=<Head → value | figure
  figure=Everything → figure | everything
  height=<Worth → min·14 | min#1:max·8
  more=<Head → today
  more=<Row → free
  sure .draft → free
  title=<Fact → to
  wallet → from | to | value
ui/columns/nearest.ts
  =ids → value
  =near → mark
ui/columns/no-stop.ts
  =one → cost
  about # → cost
  all of # can go → value
  mostLost() max#0 → max#0:own
  you can lose all of it: #. → value
ui/columns/number.ts
  =el → target
  =v → el.value | value
ui/columns/one-line.ts
  =alreadyOffered → value
  =comes → value
  =current → value
  =pushHere → here
  =pushWay → value
  =soon → value
  pageForLine() → open
  useHomeOneLine() → value
ui/columns/outcome.ts
  # at most → amount
  , after the # fee → fee
  , including the # fee → fee
  =endWords → address
  =feeOf → fee | also.amount
  =from → from
  =got → arrives
  =left → amount
  =link → to
  =out → to
  =paid → to
  =paysNetwork → from
  =sumIn → x | many·8
  =to → to
  =whose → from
  Amount → amount
  Fee → also.amount
  Left Leaves → amount
  about # → amount | worth
  and a # fee → also.amount
  dueWords() plain#0 → plain#0:now.words
  moveAmounts() sumIn#1 → arrives
ui/columns/outside.ts
  =cameOrWent → amount
ui/columns/record.tsx
  # of → many·8 | sub#0:size | sub#1:size
  # to → from
  #, by → done
  =all → cutTo | asked.size
  =at → trigger
  =much → size
  =owned → arrives
  =price → price
  =quantity → money· | size
  =size → size | many·8 | x
  =stopSent → stop
  =worth → round·2·half-up | round#0:mul·half-up | mul#0:p | mul#1:size | size | price
  Fee → fee.amount | fee
  Protected now → stop
  Still open → remaining
  Target → target
  The other # → sub#0:all | sub#1:size
  This close alone → alone
  Worth → worth
  You got, after the fee You got → arrives
  You paid Worth → worth
  at # or better → price
  at # → trigger
  className=<span → amount
  figureOf() arrived#0 → arrives
  figureOf() cash#0 → amount | worth
  figureOf() quantity#0 → size
  figureOf() → arrives
  filledAt() money#0 → price
  filledAt() priced#1 → price
  filledAt() round#0 → round#0:price
  filledAt() round#1 → round#1:digits
  filledAt() worth#0 → round·half-up
  filledAt() → money·
  not read now, last at # → stop.trigger | stop
  of # → many·8 | size
  once it reaches # → trigger
  to # → cutTo
  …, at whatever price it gets → left
ui/columns/rest.tsx
  =coming → value
  =gaps → value
ui/columns/sell.tsx
  Dollars in your wallet → dollars
  Fee inside it → fee
  You got → gets
  You keep → left
  at → price
  figure=# sold# → gets
  …at → many·8 | amount
ui/columns/stands.ts
  =differs → left
  =filled → size | filled
  =t → max·0
ui/columns/state.tsx
  =Did → what | of
  =n → add#0:n | add#1:effect
  =usePastComes → made
  =whole → everything
ui/columns/sure.tsx
  # of → pct·2 | share
  .price → price
  .size → filled
  .stop → exits.stop
  =arrives → amount | many·8
  =current → effect
  =doneTitle → done
  =ends → x
  =every → share
  =filled → size
  =gone → max·0
  =held → stop
  =parts → result
  =red → stop
  =safeEnabled → safeMoney
  =safeLine → safeMoney
  =say → x
  =t → max·0 | max#1:asleepMs
  =was → before
  Bought # → many·8 | size
  Done() plain#0 → plain#0:words
  Fee → fee
  Free to use → free | freeAfter
  It brings → earns.amount
  It brought → earned
  Lost() plain#0 → plain#0:words
  Never worse than → worst
  Set aside → marginUsed | marginUsedAfter
  Size → many·8 | size
  Target at # → at
  Target at ## → makes
  The whole trade at its ###s# auto-exits → whole
  Worth → value
  You get → arrives
  Your # made, after fees# → result
  className=<b → earns.amount | earned | result
  className=<span → makes | stop | other.makes | other | reach.makes | reach | whole | limit.makes | limit | target | result
  closed open → left
  name=<Fact → at | other | other.price | reach | reach.price | limit.price | limit | plain#0:words
  name=<Row → left
  name=Target at ## → at
  open → plain#0:words | result
  read → price | makes | stop | other.makes | other | reach.makes | reach | limit.makes | limit | target
  rows=<BeforeAfter → equity | equityAfter
  sold .amount → amount
  sold .dollars → dollars.after | dollars
  sold .fee → fee
  sold .gets → gets
  sold .left → left
  sold .price → price
  sure .draft → left
  …USDC → plain#0:words
  …read → plain#0:no | plain#0:words | changed
ui/columns/taken.ts
  .leverage → min#1:FIRST_LEVER
  .moved → sub#0:div·half-up | div#0:mark | div#1:entry
  .stopAt → stop.price | stop
  =draft → shared
  =goal → trigger
  =link → shared
  =mark → mark
  =offOf → round·3·half-up | sub#0:div·half-up | div#0:price | div#1:entry
  =out → shared
  =read → shared
  =stop → stop.price | stop | trigger
  =target → target
  =url → shared
  =useCame → shared
  =waits → toStep#0:entry | toStep#1:entry
  takenIn() known#0 → shared
  useArrives() useEffect#0 → shared
  useTakenIn() useLive#0 → shared
ui/columns/times.tsx
  () Number#0 → profit | entry
  () add#0 → add#0:worth | add#0:f
  () add#1 → add#1:toFixed·12 | add#1:move
  () cash#0 → where
  () coinsThere#0 → now.each
  () coinsThere#1 → ahead
  () div#0 → div#0:value
  () div#1 → div#1:amount
  () many#0 → asset
  () moveWord#0 → move
  () mul#0 → mul#0:div·half-up
  () once#1 → max·0 | ahead
  () set#1 → many
  () toPixel#0 → mul·half-up | cash | size
  () → engine.added | engine.ahead | ahead.change | ahead | min·1 | worth | value | move
  .added → add#0:deposits | add#1:withdrawals
  .many → size
  .paid → abs#0:amount
  .v → amount
  =ahead → min·420 | min#1:max·210
  =bought → ahead
  =c → made
  =coinWas → v
  =coins → move
  =e → ahead
  =factor → add#1:toFixed·12
  =had → asset
  =lanes → max·0
  =left → sub#0:change | sub#1:cash
  =long → max·1
  =money → dollars·0 | v | plus
  =most → max#0:most | max#1:v
  =news → engine.added
  =now → amount
  =own → entry | size | leverage
  =part → value
  =put → max·0 | min#0:lanes | min#1:x
  =q → mark
  =s → dollars·0 | v
  =share → n
  =spot → left
  =sum → where
  =then → max·1
  =there → move
  =total → value
  =tradeMade → made
  =tradeShare → pct·1 | share
  =v → value | where
  =value → mul·half-up | mul#0:value | mul#1:factor | add#0:value | add#1:more | value
  =was → many | worth
  Not known → dollars·0 | c | pct·1
  Stretch() size#0 → current
  leftFor() max#1 → max#1:left
  leftFor() → max·0
  onPointerMove=The time, or a move of every price → moved
ui/columns/today-scale.ts
  =down → max·0
  =isCut → abs#0:by
  =up → max·0
  scaleOf() min#0 → min#0:MOST_CUT
ui/columns/today.tsx
  =Cut → day
  =at → max·0 | min#1:left
  =bars → by
  =far → abs#0:by | min#1:most
  =fell → by
  =scale → by
  Markets today rose , fell in the last 24 hours → day
  closed=<NyMark → closed
  rose , fell → day
ui/columns/trade-amount.ts
  =mine → value
  =price → mark
  =share → div·ceil | div#0:size | div#1:size
  =size → toStep·floor | toStep#0:div·floor | div#0:amount | div#1:price | toStep#1:step
  =worth → mul·floor | mul#0:size | mul#1:limit | value
ui/columns/trade-line.ts
  =brought → effect | amount
  =onlyPaid → effect | fee | neg#0:fee
ui/columns/trail.ts
  .act → part
  .cost → cost
  =known → value
  =money → needs
  =none → part
  =own → value
  =what → needs
  coin .id → part
  deal .id → part
  exit .at → stop
  pageAt() → part
ui/columns/waiting.ts
  =at → price | trigger
  Cancel the # order#Cancel these # orders# .words → many·8
  at # → at
ui/desk/Answer.tsx
  =asksOneCoin → rest
  =left → daily.away
  =told → rest | told
  Answer() useFeed#0 → rest
  Answer() → money.mayLeave
  Mine() → before
  Missed() map#0 → figure
  Safe() → safeMoney
  className=<span → amount | figure.sign | figure
  name=<Pair → words
  of=<Unread → money.mayLeave
  …From your own account, as it is now. → title | amount
ui/desk/ChartPreview.tsx
  =left → left
  =tall → max#0:offsetHeight | max#1:min·500
  =top → max·8 | min#0:top
  =width → min·710 | max#0:right | max#1:left | style.left
  place() → style.left
ui/desk/CommandRow.tsx
  =Money → value
  =mark → mark
  =said → words
  Own() slice#0 → index
  Own() slice#1 → index
  Price() dayOf#0 → value
  Price() percent#0 → change
  Price() price#0 → p
  data-tone=<span → round·2·half-up | round#0:value | round·4·half-up | round#0:change
  value=<Money → trade.result | value
  …line → soundAlike.label
ui/desk/Commands.tsx
  .far → pct·1 | of
  .open → open
  .price → of
  .title → short
  .visit → room | part
  =a → state.ask
  =next → value
  =whole → value
  Add .go → add#0:kind
  At the #, #about# auto-exit from now → makes
  Available after → freeAfter
  Back Esc → ask
  Commands() useLayoutEffect#1 → open
  Effect() → size
  Fee → fee
  Size → size
  Take off Add · .also → short
  Whole position → whole
  className=<span → makes | near | reach.makes | reach | whole
  market → makes | since | near | reach | reach.makes | whole | fee | words | title | note
  name=<Pair → price | reach | reach.price
  name=At the #, #about# auto-exit from now → at
  …Back Esc Continue → ask.title | ask | x | wrong.words
  …perp Perpetual Spot · → mark | move
ui/desk/FirstTrade.tsx
  .by → move
  .chosen → stop
  .left → max·0 | max#1:min·100
  .loss → ifStop
  .v → mark
  .width → abs#0:loss
  =amount → min#1:round·2·floor | round#0:div·floor | div#0:mul·floor | mul#0:money
  =byMove → abs#0:by
  =distance → div·half-up | sub#0:price | sub#1:mark | div#1:mark
  =ids → up | down
  =leaders → open | volume24h
  =lev → leverage
  =leverage → leverage
  =liq → liquidation | liquidation.after
  =list → open
  =mark → mark
  =money → free
  =note → leverage | sizeStep
  =problem → why
  =quantity → size
  =room → room | div·half-up | sub#0:mark | sub#1:liq | sub#0:liq | sub#1:mark | div#1:mark
  =scale → max·1e-8 | abs#0:loss
  =stop → price | sub#1:distance | add#1:distance | mark
  =waits → size
  BuyingPower() useFeed#0 → rest
  Distance → fits
  FitRow() price#0 → mark
  Median daily move, before fees → usualDay.amount | pct·1 | usualDay.share
  None at size → pct·1 | room
  None → fits
  Period Low Distance High Distance → l | h
  Unknown → stop | ifStop
  Use high as limit → high
  Use low as limit → low
  What fits · → money
  aria-label=Use stop → stop
  className=<td → loss | ifStop
  key=<tr → distance
  onClick=Use stop → stop
  title=Size step → sizeStep
  …Chosen Use stop → pct·1 | distance | stop | loss
  …None at size → mark | size | value | margin
  …None → liq
  …Not enough history → mark | move
  …Too little for an order Add money → bare
  …· 2% stop → amount
ui/desk/Guards.tsx
  # # set## of # # set# → words
  Guards() cash#0 → makes
  className=<span → makes
  name=<Pair → was | stop
  …· Set → stop
ui/desk/Laddered.tsx
   open ordersAn # or a target is missing · Check open orders# → words
   placed is at the exchange. Nothing else goes out by itself. → stop
  .amount → add#0:size
  =alike → price | size
  =amounts → add#0:value | price | size | sub#0:size | sub#1:step
  =enough → mul·ceil | mul#0:mul·ceil | mul#0:at | mul#1:coins | mul#1:all
  =quiet → filled
  =stopOf → stop | cover.stop
  Average if all fill → average
  …· With each order Not with every order · Check open ordersAn → words
ui/desk/LateNews.tsx
  LateNews() dollars#0 → words
ui/desk/Link.tsx
  .watch → add#0:f
ui/desk/Moved.tsx
  =left → sub#0:most | sub#1:lost
  =rules → rest
  Day limit # from → to.most | to
  LeftToday() cash#0 → left
  buy Buy Sell → from | to
  name=buy Buy Sell → size
  order moved orders moved of moved → words
ui/desk/PriceFrom.tsx
  # at risk → size
  # now# → mark
  #% of free money → size
  =at → v
  Limit → price
  at → price
  close #% → size
  limit # → limit
  sizeWords() cash#0 → size
  sizeWords() units#0 → size
  sizeWords() → size
  stop # → stop
  target # → target
ui/desk/Review.tsx
   Unconfirmed Checking · Active · Active Checking Unconfirmed → uncovered
  , that loses about #, before fees. Sign in to → risk
  .amount → size
  .filled → size
  .price → price
  .result → result
  .size → size
  .stop → price | stop
  .until → min#0:until
  =adds → ownIfStop
  =after → after
  =asked → stop | cover.stop | exits.stop
  =at → to | stop
  =bare → value | bare
  =changed → trigger
  =changedPosition → size
  =checking → trigger
  =chip → pick
  =current → value
  =danger → stop
  =earned → earned | add#0:result
  =eligible → share
  =far → mark | mul·half-up | mul#0:mark
  =fee → fee
  =filled → filled
  =final → result
  =flat → value
  =guardsMissing → value | stop
  =held → min·50 | value
  =late → result
  =live → value.mark | value
  =maxText → round·2·floor | round#0:most
  =mine → value
  =missing → preview.effect
  =naked → stop | effect
  =newPrice → trigger | price
  =newSize → size
  =part → pct·2 | share
  =partial → filled
  =pos → value
  =quick → round·2·floor | min#0:most | min#1:value
  =reached → mark
  =remaining → max·1
  =requested → preview.size
  =rest → value
  =run → abs#0:mark
  =spot → value
  =stands → stop.trigger | stop
  =step → sizeStep
  =stop → trigger | stop
  =t → max·0
  =there → ifStop
  =title → size
  =usual → price
  =waitingStop → value
  =wider → stop | ifStop
  About # → size
  Amount → amount
  Attached stop → stop
  Attached target → target
  Available → before.free | before | freeAfter | free
  Average if all fill → average
  Checking → room
  Confirm() cash#0 → less
  Confirm() dollars#0 → change | words | no
  Confirm() tooLate#1 → stop
  Confirm() units#0 → adds
  Confirm() valid#0 → stop
  Confirm() → changed | to | effect
  EditOrder() useState#0 → trigger | price | size
  EditPosition() stopPrice#1 → mark
  EditPosition() useState#0 → leverage | trigger
  Entry → entry
  Exchange fee → feeParts.venue
  For # · → amount
  From entry → made
  If filled at → there
  It made, → amount
  Last close · → result
  Leave the added # without an → adds
  Limit orders → leverage
  Limit → price
  Liquidation at comes before this . → trigger
  Liquidation at → liquidation
  Liquidation → liquidation.before | liquidation | liquidation.after
  Margin and leverage · → leverage
  Margin change → margin | add#0:margin | add#1:waits
  Margin → before.margin | before | margin
  None at size → liquidation.after | liquidation
  NotYet() → waits
  Open position → size
  Order value → value
  Our fee → add#0:feeParts.venue | add#1:feeParts.platform | noLess#0:feeParts.venue
  Price → price
  Receipt() useState#0 → result
  Set aside → marginUsed | before | marginUsedAfter
  Show position refused Check position gone Closed Unconfirmed → words
  Size → size
  Still Still open → size
  Stop on remainder → stopTo
  Target on remainder → targetTo
  The rest is still open. Remainder unconfirmed. → preview.effect
  This exit waits for an entry fill. → stop | target | size
  This position will have no . → less
  To liquidation → pct·1 | room
  Trigger → when
  Waiting exits Waiting exit → trigger | price
  What was sent → words
  Worst price · Est. fee Est. fee → worst
  Your has no → filled
  at → price | trigger
  buy Buy Sell at ( ) → value
  buy Buy Sell → size
  cancel open What was sent flip → share
  change order → liquidation.after | liquidation
  className=<b → result
  className=<span → makes | limit.makes | limit | amount | result
  close entry Break-even → targetTo
  close limit → fee | free | before | freeAfter
  closed → result
  disabled=<button → leverage | size
  ends() price#0 → trigger
  filled=<Bare → filled | price
  flip long Sold Bought back of at → stop
  flip → room
  headline() pct#0 → share
  headline() → pct·2
  instead() → size
  ladder × maker only Post only Until cancelled → price | size
  ladder → equity | before | equityAfter | after
  left=<Rest → left
  limit Limit Market → price | leverage
  liquidation Liquidated · Liquidation can’t be ruled out · → liquidation
  long Sold Bought back → filled
  name=#s## ## · what it covers → stays
  name=<Pair → price | limit.price | limit
  name=If filled at → stop
  name=Target → target
  name=close#s## ## → stop
  name=none Target Target → target
  name=none entry Break-even# ## , about → at
  none Target Target → makes
  none entry Break-even# ## , about → stopResult
  of # → size
  of → price
  onChange=<input → target
  onChange=Margin mode → target.value | target
  onClick=<button → breakEven | entry
  one protect none Remove open Unknown until fill Unknown none → stop | target
  out=<Receipt → out
  partial=<Cleared → share
  protect all → stop | makes | target | limit | limit.makes
  step=<Field → mark
  step=Price → price | trigger
  step=Size → sizeStep
  step=Take profit → mark
  stop Stop Target · Active Waiting Sent Missing → covers
  stop=<Bare → stop
  tive · Active Checking Unconfirmed uncovered flip flip known → words
  to your stop at #, that loses about → stop
  …, all of it → trigger
  …You have no position and no order in . → words
  …again → stop
  …close closes to check No open positions or orders position r → earned
  …days → after
  …of → covers
  …unanswered Check Positions and Open orders. Your order is st → words
  …uncovered → uncovered
  …· Active → trigger
  …→ → None at size → None at size → pct·0 | share | mul·floor | mul#0:most | mul#1:share | most
ui/desk/Settings.tsx
  .kind → target.value | target
  .sizes → target.value | target
  =same → leverage
  value=Default leverage → leverage
ui/desk/Workspace.tsx
  .stop → breakEven
  =row → chord
  editing() → target
ui/desk/after/Away.tsx
  .funding → sums.funding
  =away → daily.away
  Account → made | figure
  className=<b → figure.sign | figure
ui/desk/after/Holding.tsx
  24h at this rate → carry.day | carry
  =carry → carry
  =funding → funding
  =least → amount
  =left → max·4
  =pays → neg#0:amount
  =s → max·0
  Funding · → carry.amount | carry
  Funding, past 7 days → week
  HoldingCost() → carry
  Shorts pay longs Longs pay shorts → pct·4 | rate
  at=<Until → carry
  className=<b → amount
  className=<span → carry.amount | carry
  face=<Behind → amount | pct·4 | rate
  onClick=<button → style.left
  useWeek() → sums.funding
ui/desk/after/Line.tsx
  =bare → bare
  =open → add#0:what
  =pos → value
  Set → stop
  from=<Gone → from
  key=<Gone → to
  onClick=<button → bare
  to=<Gone → to
  useBare() useEffect#0 → bare
ui/desk/after/Picture.tsx
  onFocus=Picture Trade picture , → near
  onPointerEnter=Picture Trade picture , → near
ui/desk/after/SaidWas.tsx
  =all → abs#0:amount
  =amount → add#0:amount | sub#0:whole
  =cent → round·2·half-up | round#0:x
  =whole → sub#0:result | sub#1:amount
  Said → said.amount
  SaidWas() cash#0 → result
  Was → result
  Why() cash#0 → amount
  className=<b → result
  funding .amount → funding
  parts() isZero#0 → amount
  parts() → amount
  slippage .amount → add#0:slippage | add#1:fees | slippage
  target target liquidation liquidation exit .amount → add#0:price | add#1:fees
ui/desk/after/fresh.ts
  =current → value
  =news → value
ui/desk/after/memory.ts
  .forget → to
  .from → min#0:from | min#1:from | from
  .made → made
  .value → value
  .watch → add#0:run
  =daily → daily.away
  =kept → value
  =now → value
  =once → value
ui/desk/after/missed.ts
  .sign → result | funding
  .text → result | pct·1 | change | funding
  .words → price | pct·1 | room
  =move → away.moved | away
  =within → from | to
  missed() → away.told | away
ui/desk/after/receipt.ts
  =gone → preview.effect | value
  =isTrade → filled
  =size → filled | price
  =words → out
ui/desk/asked.ts
  =future → open
ui/desk/boxes/BoxMenu.tsx
  =list → id
  =open → open
  =size → volume24h
  MarketRow() pct#0 → move
  MarketRow() price#0 → mark
  onChange=Find market → target.value | target
  onClick=<button → add#0:kind | add#2:undefined | add#3:id
ui/desk/boxes/Boxes.tsx
  () → last
  .h → max·200
  .w → max·300
  =b → away
  =eye → add#0:item
  =held → value
  =item → target
  =keyOf → away
  =marked → away
  =t → target
  =traded → open | volume24h
  Count() → value
  Desk() go#1 → away
  Desk() keys#0 → away
  Desk() useEffect#0 → away
  Desk() useEffect#1 → away
  h=<View → max·0
ui/desk/boxes/DeskBar.tsx
  =cols → min·4 | min#1:n
  =id → add#0:kind
  =own → made
  Row() → made
  SetUps() find#0 → made
  onChange=Name for this desk → target.value | target
  onChange=Name → target.value | target
  onFocus=Name → target
ui/desk/boxes/Glimpse.tsx
  =Mark → mark
  =Money → all
  =Open → openProfit
  =Rate → pct·4 | funding.rate | funding
  =h → max·1 | max#1:length
  =most → max·1e-9
  =w → max·1 | abs#0:v
  className=<b → openProfit
  height=<rect → max·1
  of=<Bars → size | move
ui/desk/boxes/Pop.tsx
  =left → max·4 | min#0:left
  =top → max·4
  Pop() useLayoutEffect#0 → style.left
ui/desk/boxes/Rooms.tsx
  =room → bench.room | room
  =win → min·1440 | min#1:availWidth | min·900 | min#1:availHeight
  Rooms() useLayoutEffect#0 → room
ui/desk/boxes/desks.ts
  .at → plain#0:x
  .before → before
  .desk → plain#0:desk
  .least → least
  .w → min#0:SMALL | min#1:least.w | min#1:least
  =all → before
  =as → made
  =before → before
  =clamp → min#0:high | max#0:low | max#1:x
  =other → before
  =rail → min·292 | min#1:rail
  =small → min#0:min·1
  =touched → made
  =work → made
  filled() add#0 → add#0:own
  pinned() filter#0 → made
  pinned() workspace#0 → made
  readNode() add#0 → add#0:t | add#0:g
ui/desk/boxes/glide.ts
  () between#0 → way.from
  () → was | left | waits
  =behind → was
  =held → waits
  =id → target
  =k → effect
  =value → value
  =was → was
  picture() forEach#0 → value
ui/desk/boxes/hand.ts
  () → stop
  =end → stop
  =id → away
  =start → target
  =tree → add#0:tree | add#1:id | add#2:spot | add#3:r | add#4:sees
  =up → add#0:kind | add#2:spot
  =x → left
ui/desk/boxes/keys.ts
  =down → target
  =run → add#0:kind | add#2:undefined | add#3:id
ui/desk/boxes/layout.ts
  .on → max·0
  = → max·1 | low
  =back → max·0 | min#0:a
  =d → min#0:on | min#1:by
  =gone → part
  =got → size | low
  =grows → high
  =left → max·1
  =low → low
  =need → low
  =on → max·0 | min#0:b
  =out → min#0:high | max#0:low | max#1:size
  =over → max#0:y | max#1:y | max#0:x | max#1:x
  =rect → by
  =room → max·1
  =sizeFor → max#0:low
  =sizes → round#0:s
  =slack → low
  =sum → max·1
  =target → by
  =to → by
  =v → max·1
  least() map#0 → max#0:least
  put() cut#0 → cut#0:dir
  put() cut#1 → cut#1:x | cut#1:n
  put() swapIn#1 → by
  shares() map#0 → max·0
  shares() max#1 → max#1:room
  shares() whole#1 → max·0
ui/desk/boxes/place.ts
  place() → style.left
ui/desk/boxes/say.ts
  .h → max·150 | max#1:least.h | max#1:least
  .least → least
  .sizes → max·1
  =one → size
  =score → min#0:min·1
  say() add#0 → add#0:kind
  there, so # → left
ui/desk/boxes/store.ts
  () add#0 → add#0:f
  () watch#0 → left
  () → left | charts.left | from | now.away
  .away → now.away
  .desk → made
  .on → left
  =as → made
  =b → now.away
  =boxOf → away
  =id → now.away
  =kept → before
  =left → left
  =since → left
  =t → add#0:tree | add#1:id | add#3:r | add#4:know
  =tree → add#0:tree | add#1:id | add#2:spot | add#3:r | add#4:know | now.away | before
  =val → value
  suited() add#0 → add#0:tree
  suited() add#1 → add#1:id
  suited() add#3 → add#3:r
  suited() add#4 → add#4:know
ui/desk/boxes/window.ts
  =win → max·420 | max·320
  openRoom() add#0 → add#0:win
ui/desk/boxes/words.ts
  =by → by
  =open → open | id
  =size → volume24h
ui/desk/chart/Chart.tsx
  .do → add#0:s
  .entry → entry
  .hi → up
  .id → price
  .left → max·4
  .lo → down
  .p → price | entry | exit
  .volume → volume
  =at → min#0:lit
  =away → away | div·half-up | sub#0:price | sub#1:now | div#1:now | sub#1:mark | div#1:mark
  =before → stop
  =change → change
  =drafted → mark
  =draw → stop.trigger | stop | target.trigger | target | liquidation | add#0:v
  =e → equity
  =far → abs#0:price
  =fills → price
  =from → mark
  =fromNow → ahead
  =gone → draft.stop
  =id → picked
  =left → max·4 | min#0:x
  =liquidation → liquidation.after | preview.liquidation
  =list → short
  =lose → stop
  =mark → mark
  =more → sub#0:before | sub#1:result
  =move → entry
  =name → mark
  =nextMax → max·0 | max#1:space
  =now → mark
  =own → equity
  =path → toFixed·1
  =proposed → price
  =q → mark
  =refused → no
  =result → preview.ifStop
  =room → div·half-up | sub#0:price | sub#1:liquidation | div#1:price
  =set → price
  =setup → volume
  =signed → v
  =size → preview.size
  =space → max#0:left | max#1:right
  =stands → stop | target
  =step → min·1
  =top → min#0:y
  =transform → round#0:x | round#0:max·4 | min#1:y
  =v → target.value | target | s
  =volume → toFixed·4
  =waits → waits
  =win → target
  Against now → more | abs#0:more
  Alert at # is set → price
  Alert at # → price
  Alert me here → pct·1 | away | waits
  AtPrice() useLayoutEffect#0 → style.left
  Copy price → value
  From the price now → away
  Reward/risk → toFixed·2
  To liquidation → pct·1 | room
  Today() price#0 → low24h | high24h
  Trade played back → size | result | move
  Untaken() price#0 → liquidation
  aria-label=, not placed yet . Arrows move it, Enter reviews. → value
  aria-label=At → p
  at risk less at risk price ladder Value of all Order value . → mark
  at → p
  at=<Curve → price
  at=<Untaken → price
  buy Bought Sold → size | price
  className=<b → result
  className=<small → result
  equity=<Curve → equity
  face=<Drop → value | toFixed·0 | round#0:value
  ladder Value of all Order value → value
  long Long Short → size | result
  onChange=<input → target.value | target
  onChange=Find an indicator or a market → target.value | target
  onChange=Moment → target.value | target
  onChange=Words on the chart → target.value | target
  onChange=Your own interval → target.value | target
  onClick=<button → style.left | add#0:s | p
  onKeyDown=<input → toFixed·3
  price On the price Below the chart → short
  price=<PointActions → price
  px,#px) → round#0:max·4 | min#1:y
  translate(#px, → round#0:max·4 | max#1:x
  width=<rect → max·1 | abs#0:mark
  x=<rect → min#0:x | min#1:mark
  …Unknown To liquidation liquidation Liquidated on the way, at → price | away
  …known → equity | change | worth | price | liquidation | worst | stop.trigger | stop | target.trigger | target
  …old known → toFixed·2 | abs#0:share
  …or more, liquidated at at its before fees → result
  …stop Drag to move it: it takes the place of the others Not p → value
  …stop kept at least stop lost won at both all s if it fires , → price | result
ui/desk/chart/Lines.tsx
  =observer → round#0:width | round#0:height
  =path → toFixed·3 | max·1 | toFixed·2
ui/desk/chart/PointActions.tsx
  =action → value
  =at → value.mark | value
  Est. after fees → all.makes
  Your waiting long buys sells add → half.makes
  add → more
ui/desk/chart/drawings.ts
  () → ahead
  .p → max#0:entry | max#1:p | min#0:entry | min#1:p
  =inside → min#0:x0 | min#1:x1 | max#0:x0 | max#1:x1 | min#0:y0 | min#1:y1 | max#0:y0 | max#1:y1
  =k → max·0 | max#1:min·1 | min#1:k
  =to → ahead
  =x → max#0:right | min#0:left
ui/desk/chart/feed.ts
  () → stop | whole | raw
  =old → raw
  =whole → value
ui/desk/chart/loop.ts
  () add#0 → add#0:hear
  () → value
  =draw → add#0:one
  wake() add#0 → add#0:one
ui/desk/chart/marks.ts
  # ## long Buy Sell .value → price
  .extra → size | div·floor | div#0:covers | div#1:size | covers | preview.size
  .value → trigger | when.price | price
  =alike → trigger
  =along → add#1:div·half-up | div#0:mul·half-up
  =covers → add#0:covers
  =first → stop | target
  =price → draft.price
  =stands → trigger
  =timesRisk → div·half-up | div#0:result
  =value → price | trigger
  =waits → trigger
  =whole → size
  Entry .value → entry
  Liq. .value → liquidation
  Stop .value → draft.stop
  Target .value → draft.target
  buy Buy Sell if .extra → left
  marksOf() add#0 → add#0:orderId
  marksOf() cmp#0 → value
  marksOf() cmp#1 → value
  marksOf() → waits
  rang Alert rang watching Alert Alert off .value → price
  saving Saving leaving Going Not sure .value → price
  stop Stop Target ? .value → trigger
ui/desk/chart/noise.ts
  =finished → last
ui/desk/chart/point.ts
  =changes → trigger
  =net → fromEntry
  =onTheWay → price
  =split → fromEntry
  =targetFirst → trigger
ui/desk/chart/scale.ts
  .from → from
  .hi → abs#0:hi
  .lo → abs#0:lo
  .want → min#0:bottom | max#0:top | max#1:y
  =bend → max·1e-12 | max#0:v
  =date → month
  =hi → max#0:hi | max#1:price
  =lo → min#0:lo | min#1:price
  =room → min#0:gap | min#1:max·1
  =step → max#1:finest
  fullTime() → month
  piece() floor#0 → month
  place() max#0 → max#0:top
  readable() max#0 → max#0:from
  readable() max#1 → max#1:most
  stack() → from
  timeLabel() → month
ui/desk/chart/shapes.ts
  .x → max#0:x0 | max#1:left
  =at → min#1:x
  =entry → p
  =fillStyle → fall
  =from → p
  =ink2 → up | down
  =m → abs#0:ms
  =r → div·half-up | div#0:won | div#1:risk
  =risk → sub#0:entry | sub#1:stop
  =share → div·half-up | sub#0:b | sub#1:a | div#1:a
  =stop → p
  =strokeStyle → last
  =target → p
  =to → p
  =won → sub#0:target | sub#1:entry
  =y → max·16
  drawShape() flag#0 → toFixed·2
  drawShape() flag#3 → up | down | last
  drawShape() thin#0 → last | up | down
ui/desk/chart/snap.ts
  =snapped → toFixed·10
ui/desk/chart/stage.ts
  # more# .value → value
  () add#0 → add#0:id
  () arc#2 → min·1.7
  () cross#4 → price
  () exact#0 → value
  () fillRect#2 → max·1
  () fillRect#3 → max·1
  () fillText#1 → left
  () floor#0 → min·104
  () lineTo#0 → left
  () max#0 → max#0:THIN | max#0:one | max#0:places | max#0:hair
  () max#1 → max#1:min·10 | max#1:min·140
  () menu#2 → value
  () min#0 → min#0:WIDE | min#0:to | min#0:at | min#0:GAP | min#0:from | min#0:x
  () min#1 → min#1:y | min#1:ahead | min#1:zero | min#1:max·1 | min#1:dy | min#1:X
  () min#2 → min#2:max·44
  () moveTo#0 → left
  () press#1 → value
  () priceStep#0 → toFixed·12
  () pull#0 → drag.mark | mark
  () pull#1 → from
  () read#0 → max·0
  () round#0 → round#0:dpr
  () roundRect#0 → left
  () settle#0 → mark
  () settle#1 → to
  () short#0 → toFixed·0
  () show#0 → from
  () show#1 → to
  () thin#0 → last
  () toFixed#0 → max·1 | max·0
  () toPixel#0 → price
  () → hold | anchor | pickedStop | max·18 | ahead | max·0.6 | filled | last | price | away | feed.waits | quote.last | max·1 | money· | was | left | fall | picked | moved | free | drag.moved | drag.to | plug.waits
  .as → quote.mark
  .at → min#0:bottom | max#0:top | max#1:y | max·6 | v
  .cash → v
  .draft → drag.to
  .exact → p
  .from → value | from
  .h → max#0:h | max#1:p
  .l → min#0:l | min#1:p
  .move → held.move | move
  .p → price
  .picked → picked
  .price → price | drag.to | value
  .share → percent·0 | v
  .step → toStep·half-up | toStep#0:v
  .text → was
  .to → value
  .v → value
  .x → left
  .y → price
  =a → max·0 | max#1:from
  =as → drag.to | quote.mark | mark
  =at → min#1:x
  =away → toFixed·1 | abs#0:value
  =bar → min·7 | min#0:bar | max#0:THIN | min#0:WIDE
  =barTo → min·18 | max#0:THIN | min#0:WIDE | min#1:max·20 | max#1:apart
  =base → max·0
  =busy → moved
  =by → max#0:step
  =color → fall | up
  =count → max·24
  =draft → quote.mark
  =dx → round#0:left | left
  =e → position.entry
  =end → min#0:until | min#1:to
  =ends → position.liquidation
  =far → max·0
  =figures → value
  =fillStyle → last | fall | up | down
  =finest → hi
  =first → max·0
  =from → max·0 | price | max#0:PAD | to | value
  =gutter → max·131 | max#1:min·172
  =h → hold
  =hi → max#0:hi | max#1:p | max·0 | quote.high24h
  =hot → drag.mark
  =i → round#0:place
  =jump → abs#0:far
  =k → max·0
  =key → feed.whole
  =kind → drag.to
  =lo → min#0:lo | min#1:p | min·0 | quote.low24h
  =loose → drag.mark
  =m → drag.mark | mark
  =manual → max#1:min·120 | min#1:dy
  =most → max·2 | max·4 | max#0:most | max#1:size
  =name → market.sizeStep
  =now → quote.mark | drag.to | pencil.from | v
  =off → abs#0:value
  =other → to
  =ox → left
  =p → price
  =passed → max·1 | max#1:min·64 | min#1:last
  =pinch → abs#0:dy
  =place → max·0 | min#1:i
  =places → min·8
  =price → price
  =put → max#0:most | max#1:finer.at
  =right → anchor
  =room → min·34
  =seen → feed.whole | price
  =share → size
  =size → abs#0:v
  =step → p
  =strokeStyle → last | up | down
  =t → max·0 | max#1:min·1
  =tall → max#0:one | max·1 | max#1:min·7
  =text → toFixed·12 | value
  =thick → max·1 | round#0:dpr
  =throwing → max#1:min·4 | min#1:speed
  =to → min#0:X | min#1:ahead | max#0:top | min#0:bottom | min#1:y | drag.from
  =top → min#0:yo | min#1:yc
  =v → max·1e-9 | max#0:value | from
  =val → value
  =value → drag.to | value
  =w → max·1
  =want → max#1:finest
  =x0 → max#0:PAD
  =y → drag.to | value | price
  =zero → entry
  Last .at → last | c
  Mark .at → mark
  Stop · if hit .value → pickedStop
  stop New stop New target . → drag.mark
  stop New stop New target .value → drag.to
  stop New stop New target .y → drag.to
ui/desk/chart/steps.ts
  .h → max#0:h | max#1:open | max#2:close
  .l → min#0:l | min#1:open | min#2:close
  =h → max#0:h | max#1:h
  =l → min#0:l | min#1:l
ui/desk/chart/studies.ts
  = → max·0 | max#1:up | max#1:down
  =down → max·0
  =half → max·1
  =inside → min#0:max | max#0:min | max#1:v
  =k → min#0:most
  =nameOf → short
  =s → min#0:s | max#0:s
  =up → max·0 | max#0:v
  fit() round#0 → round#0:inside
  hma() wma#1 → max·1
ui/desk/core.tsx
  .cents → sub#0:round·2·half-up | round#0:sum | sub#1:before
  .value → value
  .watch → add#0:f | add#0:run
  =Cash → of | says
  =all → equity | inTrading
  =before → round·2·half-up | round#0:sum
  =c → value
  =cash → v
  =compact → v
  =costs → noLess#0:v
  =d → max·0
  =dollars → forCoins
  =futures → together.equity | add#0:equity | add#1:separateDollars
  =gets → noBetter#0:v
  =made → made
  =makes → noBetter#0:v
  =pct → percent· | v
  =places → min#0:max | max#0:min
  =sorted → open | volume24h
  =sum → add#0:sum | add#1:of
  =val → value
  =wallet → made
  Coins → sub#0:all | sub#1:futures | sub#1:dollars
  number() money#0 → v
  number() → money·
ui/desk/drafts.ts
  .watch → add#0:run
  =copied → made
ui/desk/index.tsx
  .--one → max·1 | round#0:sharp
  .before → before
  .r → margin
  .row → share
  .stop → stop
  .text → value
  =focused → target
  =positions → value
  =prefix → value
  =recompare → before
  =stop → stop
  =told → whole
  =watch → target
  Available → free
  Margin used → marginUsed
  Open P&L → openProfit
  SearchModal() useLayoutEffect#0 → value
  Trading account → all
  Withdrawable → withdrawable
  ahead=<Times → ahead
  from=<PriceFrom → from
  hold=<ReviewModal → hold
  onChange=Public address → target.value | target
  onChange=Search, trade or do anything → target.value | target
  take=<PriceFrom → pressed.price
  title=<span → words
  …signIn Sign in from the app. You can keep looking around her → words
ui/desk/last-picture.ts
  =bottom → min#0:bottom | min#1:bottom
  =left → max#0:left | max#1:left
  =right → min#0:right | min#1:right
  =top → max#0:top | max#1:top
ui/desk/look-up.ts
  look() go#0 → room
  look() go#2 → part
ui/desk/look/Field.tsx
  =label → target
  =moved → max#0:to
  =next → max·0
  onChange=<input → target.value | target
  onChange=<select → target.value | target
  onPointerMove=Drag the label or use ↑ ↓. Shift moves ten steps. → value
  onPointerMove=Drag to adjust leverage → index
ui/desk/look/chart.ts
  =alpha → min#0:limit | round#0:max·0 | max#1:share
ui/desk/look/finish.ts
  .rows → max·1
  .watch → add#0:f
  =near → max·1
ui/desk/look/index.tsx
  .--x → left
  Named() → mark
  isBeside() → left
  onChange=<input → target
ui/desk/look/number.ts
  =changed → add#1:mul·half-up | mul#0:step
  =value → mul·floor | mul#0:value | mul#1:right | div·floor | div#0:value | div#1:right | add#0:value | add#1:right | sub#0:value | sub#1:right
  atom() mul#0 → mul#0:raw
  atom() → mul·floor
  nudge() max#1 → max#1:changed
  readSize() toStep#0 → toStep#0:value
  readSize() toStep#1 → toStep#1:step
  readSize() → toStep·floor
ui/desk/look/walk.ts
  =at → target
ui/desk/margins.ts
  =one → value
ui/desk/one-line.tsx
  .stop → stop
  readDeskTicketClaim() → best
  recompute() → best
  runDeskLinePress() go#2 → amount | part
  runDeskLinePress() → open
  safe:#: → to
  useDeskTicketClaimRank() add#0 → add#0:onStoreChange
ui/desk/overdue.ts
  =timer → max·0
ui/desk/parts.ts
  =entryOf → average | price
  =madeAt → add#0:size | add#0:price | size
ui/desk/parts/ActivityNotice.tsx
  =failed → value
  =now → value
  ActivityNotice() add#0 → add#0:id
  ActivityNotice() price#0 → price
  ActivityNotice() useEffect#0 → value
ui/desk/parts/Book.tsx
  .width → min·100 | min#1:total | min#1:max·1e-12 | max#0:max
  =L → level
  =a → total
  =all → total
  =at → value
  =b → total
  =before → value
  =cap → max#0:limit
  =count → min#0:rows | max#0:na | max#1:nb
  =fine → sizeStep
  =level → max#1:max·1 | max#1:lines
  =long → mark
  =max → max#0:a | max#1:b
  =rows → max·1 | max#1:min·20
  =saved → value
  =shown → price | size | sizeStep
  =sized → price | size
  =sizes → size
  =spare → max·0
  =spread → sub#0:price | sub#1:price
  =sum → add#0:sum | add#1:size
  =summary → min·200
  =tick → mark
  =tight → price
  =way → last
  =whole → size | sizeStep
  =xy → total
  Asks → pct·0
  High → high24h
  Hourly · bars → move | low24h | high24h
  Low → low24h
  Price grouping → mul·half-up | mul#0:tick
  buy ▲ ▼ → price
  data-price=View only Set limit · # ## → price
  data-price=watching View only Your order · Ask Bid · Limit at · # ## → price
  decimals() min#0 → min#0:most
  decimals() min#1 → min#1:max·0
  heavy=<Trade → size
  inset(0 0 #px) → max·0
  key=watching View only Your order · Ask Bid · Limit at · # ## → price
  limitPrices() add#0 → add#0:price
  limitPrices() set#1 → price
  onChange=Price grouping → target.value | target
  onClick=View only Set limit · # ## → price
  onClick=watching View only Your order · Ask Bid · Limit at · # ## → price
  onScroll=<div → min#0:length
  sizeIn() short#0 → size
  sumOf() short#0 → all
  title=watching View only Your order · Ask Bid · Limit at · # ## → price | size
  useWay() → last
  value=<option → mul·half-up | mul#0:tick
  watching View only Your order · Ask Bid · Limit at · # ## → price | total | min·3 | min#1:fine
  …old old Paused known No asks No bids Grouped Spread → last | mark
  ▲ Bids → pct·0 | share
ui/desk/parts/ContextPanels.tsx
  .width → abs#0:value
  =bars → value
  =changeScale → change
  =extent → max·0.0001 | abs#0:v
  =group → value
  =max → max·0
  =result → value
  =y → high | low
  Reading() pct#0 → value
  Reading() → pct·2
  h · Closed hours → change | high | low | from | to
  title=Center 0% · Full bar in this row → pct·2 | scale
  value=<Reading → change
  …h · Closed hours → to | from
ui/desk/parts/DepthCost.tsx
  =current → max·0
  =worth → add#1:mul·floor | mul#0:price | mul#1:size
  bps() div#0 → div#0:slippage
  bps() div#1 → div#1:value
  bps() mul#0 → mul#0:div·half-up
  bps() → mul·half-up
  ladder() cmp#0 → mul·floor
ui/desk/parts/Equity.tsx
  =line → toFixed·3 | toFixed·2
  =span → max·0.01
  aria-label=Equity over 24 hours, low , high , change → low | high | change
ui/desk/parts/Exposure.tsx
  =exchange → open
  =more → exits.stop
  =pending → value
  =row → value
  =total → add#0:amount | add#1:size | add#2:size
  …more → more
ui/desk/parts/FlowTools.tsx
  # to → total
  , asks # → total
  .width → div·half-up | div#0:mul·half-up | mul#0:v | div#1:peak
  : bids #, asks → total
  =at → toFixed·1
  =bands → price
  =bought → add#0:buy
  =half → max·1
  =look → min·1 | abs#0:left
  =mostBought → max·0 | max#1:buy
  =mostSold → max·0 | max#1:sell
  =peak → worth | total
  =range → low | high
  =reach → reach
  =room → max·1
  =rows → min·30 | min#1:max·3
  =said → abs#0:v
  =scale → max·0
  =slot → min#0:WIDEST | min#1:max·1 | max#1:length
  =sold → add#0:sell
  =stairs → total
  =tall → max·1
  =thick → max·2
  =total → add#0:total
  =x → away
  Bought above the line and sold below it, one bar for each ## → buy | sell
  Halfway between the best bid and the best ask → mid
  Largest # at → worth
  Largest → largest.worth
  Net → net
  Price meanwhile → pct·3 | move
  Sell → unknown
  Spread → spread | price | mid
  Stairs() said#0 → bid | ask
  Tides() → min·0 | max·0
  Total · → unknown | add#0:unknown
  Waiting around #: bids → mid
  Within → pct·3 | div·half-up | div#0:reach | div#1:mid
  ask .seen → ask
  at # → price
  at → largest.price
  bid .seen → bid
  className=<b → move
  cy=<circle → total
  d=<path → total
  from=<Tides → from
  height=<rect → buy | sell
  key=· Buy · Sell · Unknown → low
  share=Asks → shares
  share=Bids → shares
  share=Buys → shares
  share=Sells → shares
  shares=<Sides → shares
  style=<i → worth | buy | sell | unknown
  sum=Asks → total
  sum=Bids → total
  sum=Buys → buys
  sum=Sells → sells
  title=<div → size | worth
  title=· Buy · Sell · Unknown → buy | sell | unknown
  to # → price
  to=<Tides → to
  trade trades → to | from
  y=<rect → buy
  · Buy · Sell · Unknown → total
  – buy Buy Sell → price | size | worth
  …away → pct·3 | mid
ui/desk/parts/Glance.tsx
  Account → words
ui/desk/parts/History.tsx
  .value → value.closed | value
  =f → funding
  =feeOf → fees
  =fundingOf → funding
  =made → profit
  =shown → effect | amount
  =small → abs#0:value
  Day() compact#0 → volume24h | openInterest
  Day() end#0 → low24h | high24h
  No stop → result
  buy ▲ Buy ▼ Sell · Liquidation → size | price | fee
  className=<span → settlementAdjustment | brings
  className=<td → amount | profit | result
  done → amount
  formatFee() neg#0 → neg#0:value
  formatFunding() booked#0 → value
  formatFunding() cash#0 → value
  liquidation → trigger | price
  market Market → filled
  of=<BorrowedPast → borrowed.before
  onScroll=<div → min#0:total
  row=<Table → result | said.amount | words | shown | what
  since # → from
  string Unknown → size
  · Collateral adjustment → settlementAdjustment
  · Net fill → brings
  …No stop → size | entry | exit
  …known → pct·4 | rate
ui/desk/parts/IfItMoves.tsx
  rises falls → abs#0:change
  value=Price change in percent → abs#0:distance
ui/desk/parts/Keep.tsx
  .raw → target.value | target
  =all → left
  =close → toStep·floor | toStep#0:mul·floor | mul#0:size | mul#1:div·floor | sub#1:n | toStep#1:step
  =error → size
  =gross → add#0:gross | add#1:value
  =left → raw | size
  =ratio → round·2·half-up | round#0:div·half-up | div#0:value | div#1:equity
  =remaining → add#0:remaining | add#1:mul·half-up | mul#0:size | mul#1:mark
  =results → filled | price
  =same → size | entry
  =share → div·ceil | sub#0:size | sub#1:left | div#1:size
  =size → size
  =step → sizeStep | value
  Close · Est. fee → preview.size | preview.fee
  Result → earns.amount
  Worst price → preview.worst
  amount() sub#0 → sub#0:size
  amount() sub#1 → sub#1:close
  className=<b → earns.amount
  g also cancels its waiting orders. Waiting orders stay open. → size | preview.worst | changed | x
  onFocus=Keep → target
  useKeep() add#0 → add#0:market
  useKeep() → value
  value=Keep → raw | size
ui/desk/parts/Ladder.tsx
  .length → most
  =long → max#0:from.length | max#0:from | max#1:to.length | max#1:to
  =step → quote.mark
  Rungs() price#0 → price
  Rungs() units#0 → size
  disabled=One order more → most
  onChange=Orders → target.value | target
  step=From → from
  step=To → to
  value=From → from
  value=To → to
ui/desk/parts/LastVisit.tsx
  # left → filled.remaining | filled
  entry stop Entry trigger · Waiting → trigger | price | size
  long ▲ Long ▼ Short × → size | value | entry | mark | pct·1 | share
  long ▲ Long ▼ Short → leverage
  string# left# → filled
ui/desk/parts/Ledger.tsx
  # left → filled.remaining | filled
  =behind → behind
  =filled → filled
  =margin → value | margin
  =partial → size
  =pnl → openProfit
  =usual → entry
  Add or remove margin → margin
  After liquidation Late / No target None → against
  After liquidation Late → trigger
  Change order → trigger | price
  Cover all of it at → at
  Edit exits · # to move stop → key
  If #% against it → percent
  None at size Unknown → room | pct·1
  None at size Unknown ⚠ → margin
  Not checked After liquidation Liquidation comes before this  → trigger
  Positions Move stop → pnl
  Positions Open P&amp;L known Close all → waits
  Positions known known → from | stop | target
  Unknown → size
  aria-label=Select → trigger | price
  aria-label=of filled → size
  entry stop Entry trigger · Waiting → size
  long ▲ Long ▼ Short × → value | entry | mark | pct·1 | share | liquidation
  long ▲ Long ▼ Short → leverage
  marketsComing() add#0 → add#0:id
  onScroll=<div → max#0:n
  rows=<LastOrders → value
  rows=<LastPositions → value
  table=<LastVisit → value
  value=<data → entry
  …Move stop → key
  …has no → bare
ui/desk/parts/Levels.tsx
  .--visible-levels → min·5 | min#1:length
  .amount → preview.size
  .ifStop → ifStop
  .moveOnly → whole
  .profit → profit
  =checkpoints → trigger | pos.liquidation | profit
  =draftKey → preview.price | preview.size | preview.effect | ifStop | ifTarget
  =exit → draft.stop | draft.target
  =first → profit
  =level → toFixed·3
  =location → max·3 | max#1:min·257
  =loss → preview.price
  =mark → quote.mark
  =marketOrdersKey → price | size
  =own → draft.stop | draft.target
  =past → preview.price
  =position → round#0:left
  =quoteKey → quote.mark | quote.last | quote.index | quote.high24h | quote.low24h | quote.ask | quote.bid
  =range → max·0.001
  =rows → value
  =select → max#1:min·50 | min#1:n
  =was → profit
  AtLevels() nearestOf#1 → quote.mark
  AtLevels() point#1 → trigger | entry | breakEven | quote.high24h | quote.low24h | liquidation | stop | target | preview.average | quote.mark | quote.last | quote.index | quote.ask | quote.bid
  AtLevels() point#2 → ifStop | ifTarget
  Break-even Costs covered → value | profit
  Price change → abs#0:step
  Return to mark → level
  aria-valuetext=Price change → level
  className=<span → profit
  data-price=Break-even Open profit here covers fees, funding and prior f → value
  onClick=Break-even Open profit here covers fees, funding and prior f → value
  studyExits() → filled
  title=Break-even Open profit here covers fees, funding and prior f → result
ui/desk/parts/Lists.tsx
  onChange=<input → target | target.value
  onChange=Edit watchlist → target.value | target
  onChange=List name → target.value | target
ui/desk/parts/Margin.tsx
  .leverage → leverage
  =changed → leverage
  =shown → lev
  face=Margin mode and leverage → lev
ui/desk/parts/MarketPeek.tsx
  .x → max·4 | max#1:left
  .y → max·8
  24h range → low24h | high24h
  24h volume → volume24h
  MarketPeek() createPortal#0 → low24h | high24h
  MarketPeek() pct#0 → move
  MarketPeek() price#0 → mark
  more() add#0 → add#0:id
ui/desk/parts/Markets.tsx
  .value → value
  24h change → move
  24h volume → volume24h
  =WatchRow → mark | move
  =coins → equity
  =extra → max·12
  =seats → max·1
  Index → index
  Liq. → pct·1 | room
  Margin used → pct·1 | div·half-up | div#0:marginUsed | div#1:equity | marginUsed
  Mark → mark
  Open P&L → openProfit
  Open interest → openInterest
  Position → size | leverage | room
  WatchPanel() useState#0 → max·24
  Withdrawable → withdrawable
  equity=<EquityCurve → equity
  inset(0 0 #px) → max·0
  mark=<RowTrend → mark
  of=<Cash → free
  onChange=Public address → target.value | target
  onChange=Watchlist view → target.value | target
  says=<Cash → free
  value=<Tick → last | mark
  …old → from | made
ui/desk/parts/PortfolioRisk.tsx
  # covered → size
  # of → bare
  , short # → short
  .down → low
  .inlineSize → room
  .orders → value
  .owned → value
  .up → high
  =TRACK → div·half-up
  =Waiting → value
  =a → value
  =amount → change
  =at → div·half-up | min#0:TRACK | max#1:x | div#1:TRACK
  =behind → behind
  =close → room
  =days → days.value
  =mark → mark
  =markets → markets.value
  =names → apart
  =quotes → quotes.value
  =resting → value
  =rows → min·36
  =share → abs#0:value
  =times → round·2·ceil | round#0:div·ceil | div#0:of | div#1:equity
  =way → net
  =whole → equity
  Available → free
  Gross → gross
  If every stop fillsIf # ## stop fills stops fill → atStops.ahead
  Late # → at
  Long #, short → long
  Margin used → pct·1 | div·half-up | div#0:marginUsed | div#1:equity
  Market Mark 24h change To low 24h range To high → mark | change24h | down | up
  Nearest liquidation → pct·1 | room
  Net long Net short Net → abs#0:net
  Then() pct#0 → move
  Then() → pct·0
  Unknown Even## ## ▲ ▼ Long Short → net | abs#0:net
  Unknown → equity | marginUsed | apart
  at → pct·1 | move
  className=<span → atStops.ahead | ahead | carry
  className=<td → change24h
  equity=<Line → equity
  heldThe # covers all of it#Whether this # holds isn’t checke .words → at | pct·1 | toStop
  in → bare
  isolated Isolated Cross → carry.day | carry
  key=<Then → move
  least long ▲ ▼ long ▲ Long ▼ Short × → size | value
  least long ▲ ▼ long ▲ Long ▼ Short → leverage
  least none None at size ⚠ price Unknown → price
  least → pct·1 | room | price
  of # → size
  price none None Unknown → ahead | move
  title=<span → pct·0 | move
  title=of the 24h range → pct·0 | at
  usual → mark
  …in of ## → bare.value | bare
  …isolated Isolated Cross → margin
ui/desk/parts/Preferences.tsx
  chime() → frequency.value | gain
ui/desk/parts/PriceStudy.tsx
  .id → price
  =detail → pct·2 | distance
  =distance → div·half-up | sub#0:anchor | sub#1:stop | div#1:anchor
  =el → target
  =price → dataset.price
  =x → left
  =y → min#1:max·8
  Available → free
  Equity → equity
  Open P&L → openProfit
  at least → pct·1 | distance
  at → price
  className=<span → openProfit
ui/desk/parts/RowExit.tsx
  down() addEventListener#1 → target
ui/desk/parts/ScanMenu.tsx
  .floor → target.value | target
  .than → than
  =than → target.value | target
  =way → target.value | target
  count=<Ask → each
  onChange=#, ## $M millions of dollars × times its usual hour percent → target.value | target
  onChange=Name of this scan → target.value | target
  value=#, ## $M millions of dollars × times its usual hour percent → than
  · # unknown → unknown
ui/desk/parts/Scanner.tsx
  # every → pct·4 | rate
  # since → interestPrice
  . It moved # itself. → move
  .floor → target.value | target
  .since → interest
  .which → target.value | target
  .width → least
  : #. The price went → interest
  =Line → basis.from
  =noted → interest
  =pool → volume
  =room → least
  =times → toFixed·0 | toFixed·1
  Among the most extreme here. → v | digits
  BTC → btc
  Nothing matches so far. # can’t be checked yet → unknown
  Watchlist → size
  cellOf() compact#0 → volume | open
  cellOf() price#0 → mark
  columnsFor() add#0 → add#0:id
  in that time: #. → interestPrice
  match → unknown
  of its 24h range, # to → low
  onFocus=<div → target
  onPointerOver=<div → target
  onScroll=<div → min#0:length
  t be checked yet#None of # markets matches # now# thisall ## → each
  title=# # bitcoin #. It moved # itself.# behind ahead of → pct·2 | abs#0:strength
  to # → high
  v=# # every #. A year at this rate, not compounded.# Shorts pa → funding
  v=Contracts open since #: #. The price went # in that time: #. → interest
  · # unknown → unknown
  …of match · # unknown# → sign
ui/desk/parts/Shared.tsx
  # # at # → entry
  .leverage → leverage | min·3
  =blocked → size
  =change → div·half-up | sub#0:now | sub#1:entry | sub#0:entry | sub#1:now | div#1:entry
  =equity → equity
  =loss → ownIfStop | ifStop
  =now → mark
  =risk → round·0·floor | round#0:div·floor | div#0:equity
  =step → mark
  At # · after fees# → ifStop | loss
  Closed → exit
  Entry → size
  Mark at share → mark
  None shown → target
  None → target
  Now · trade since entry → now | change
  Order size → size
  Since → since.added
  Stop / target → stop.price | stop
  Take() useState#0 → stop | target
  TakeTheirs() dollars#0 → words
  TakeTheirs() → stop.part | stop
  Whole position at ## → ifStop
  Your trade → worst | size
  added → since.closed
  at → entry | result
  className=<span → result | ifStop
  covers only → part.covers | stop.part | stop
  disabled=<button → size
  of → stop.part | stop
  onFocus=Trade link → target
  record() → size | entry | trigger | mark
  step=<Field → entry
  …turns This reverses your position. → ownIfStop
ui/desk/parts/Snapshot.tsx
  24h change → change24h
  24h volume → volume24h
  =hours → min·168
  =to → min#1:end
  Bid / ask → bid | ask
  Index → index
  Open interest → openInterest
  className=<span → change24h
  vs # NY# → move
ui/desk/parts/StopKeys.tsx
  .stop → price
  =at → toStep#0:breakEven | toStep#1:breakEven
  =current → size | row.size
  =el → target
  =from → mark
  =more → price | ifStop
  =next → toStep·half-up | toStep#0:raw
  =onSide → mark
  =raw → price
  =status → problem | breakEven | less
  If hit , from now → stop | after
  Stop → price
  useStopKeys() add#0 → add#0:one
ui/desk/parts/TakeOver.tsx
  .c → closePrice
  .h → highPrice
  .l → lowPrice
  .o → openPrice
  .value → markPrice
  =Hour → value
  =at → max#0:at
  =body → max·1
  =levels → entryPrice
  =liq → liquidationPrice
  =mark → markPrice
  =room → div·half-up | sub#0:markPrice | sub#1:liq | div#1:markPrice
  Entry .value → entryPrice
  Entry → entryPrice
  Liq. .value → liq
  Liquidation → liq | pct·1 | room
  Open P&amp;L → openProfit
  Price → markPrice
  className=<dd → openProfit
  height=<rect → max·1
  x1=<line → round#0:now
  x2=<line → round#0:now
  y=<rect → max#0:o | max#1:c
ui/desk/parts/Ticket.tsx
  . at this size Equity Est. after fees of opened at opened at → value
  .availableAfter → freeAfter
  .exactAfterFree → after.free | after
  .leverage → leverage
  .sizeStep → sizeStep
  .sized → size
  .width → max·0 | max#1:min·100 | min#1:freeAfter | min#1:max·0.00001 | max#1:before.equity | max#1:before
  =at → last | mark
  =booked → heard.limit
  =carryOut → amount | stop | div·half-up
  =does → words
  =fresh → after
  =ifStop → ownIfStop
  =ifTarget → makes
  =linkKey → size | price | worst | ifStop | ifTarget | ownIfStop | ownIfTarget | aheadIfStop | aheadIfTarget | liquidation | effect | average
  =loss → filled.ifStop | filled | ifStop | ownIfStop
  =none → stop
  =of → round·2·floor | round#0:mul·floor | mul#0:equity | mul#1:share
  =own → ownIfStop
  =safeOn → p.safeMoney
  =safeOrBillsUnread → p.safeMoney
  =safeSetting → p.safeMoney
  =safeTargetVal → target
  =sizingPx → draft.price | worst | price | mark
  =smaller → size | value | round·2·half-up | round#0:size.amount | round#0:size | round#0:value
  =step → mark
  =ticketLineRank → forced
  =usual → price
  Added risk · after fees → ownIfStop
  After reserve → after.free | after
  Available after → freeAfter
  Available → free
  Distance → pct·1 | room
  Entry → entry
  Est. round trip → cost
  Kept for waiting long sales purchases already → shares
  Liquidation · → pct·1 | room | liquidation
  Liquidation → liquidation
  Margin · fee on fill Margin + fee Est. fee → margin
  Margin → margin
  Mark → mark
  None at size → room | trigger
  Now → before.free | before | liquidation.after | liquidation | equityAfter
  Target .set → targetTo
  Target → trigger
  Use → fits
  Waiting orders at × → waits
  Worst price → worst
  anchor=<StopHistory → price
  aria-label=Available now → before.free | before
  at → price | trigger
  at=<LossLine → stopValue
  buy Buy Sell → size
  change=Target price → targetTo
  className=<span → ownIfStop
  cost=<LossLine → round·2·ceil | abs#0:loss
  er a size to review. limit# waits for a fill#With an ## perp → fits
  known known → open
  long Long Short × → size
  long Long Short → leverage
  name=<Pair → size
  name=Waiting orders at × → leverage
  of=<Cash → fee
  onChange=<input → target.value | target
  onChange=<select → target.value | target
  onClick=<button → div·half-up | safeBase | fits
  only perp perp − Target + Target Post only − Ladder + Ladder → value
  opened at → makes | price | limit | limit.makes | limit.price
  orders · average → average
  says=<Cash → fee
  size=<LossLine → size
  step=Close Risk $ Size → sizeStep
  takeUsual() stopTo#0 → price
  title=Sized at the worst price this order may get, so it never cos → sizeStep
  title=Spread · Slippage · Both fees This size at market, including → inAndOut.spread | inAndOut.slippage | inAndOut.fees
  …Now Liq. No liq. at this size Equity → value | ownIfStop | margin | shares | waits | worst | freeAfter | before.equity | before
  …Use → issue | warning | safeBase
  …of → covers
  …opened at → ifStop | near | price | ifTarget
ui/desk/parts/UnitPick.tsx
  =el → target
  keys() min#0 → min#0:last
  keys() move#0 → max·0
ui/desk/parts/UsualStop.tsx
  , your usual → pct·1 | away
  .ahead → ownIfStop
  =loses → ownIfStop
  =onItsWay → filled
  lose keep → noBetter#0:loses
  …, your usual → price
ui/desk/parts/Views.tsx
  rows=<Activity → min·48 | min#1:max·12
ui/desk/parts/busiest.ts
  useBusiest() Number#0 → volume24h
  useBusiest() filter#0 → open | volume24h
ui/desk/parts/cost.ts
  .amount → size
  =complete → size | price | value | fee | sub#0:mul·half-up | mul#0:price | mul#1:size | sub#1:value
  =spread → sub#0:value | sub#1:value
  inAndOut() add#0 → add#0:spread | add#0:fee
  inAndOut() add#1 → add#1:fee
  inAndOut() → inAndOut.total
ui/desk/parts/flow-tools.ts
  .high → price
  .length → each
  .low → price
  .move → div·half-up | sub#0:price | sub#1:price | div#1:price
  .net → sub#0:buys | sub#1:sells
  .spread → sub#0:ask | sub#1:bid
  .top → max#0:allBids | max#1:allAsks
  .worth → mul·half-up | mul#0:price | mul#1:size
  = → worth | add#1:size
  =ask → price
  =awayFrom → sub#0:mid | sub#1:price | sub#0:price | sub#1:mid
  =bid → price
  =buys → add#1:worth
  =each → one
  =high → price | max#0:high | max#1:price
  =low → price | min#0:low | min#1:price
  =mid → mul·half-up | add#0:bid | add#1:ask | mul#1:HALF
  =reach → min#0:price | min#1:price
  =s → max·0
  =sells → add#1:worth
  =start → add#0:low | add#1:toStep·floor | sub#0:price | sub#1:low | toStep#1:width
  =sum → buy | sell
  =total → add#0:total | add#1:worth | add#1:size
  =width → toStep·ceil | toStep#0:div·ceil | sub#0:high | sub#1:low | add#1:tick | toStep#1:tick
  =worth → mul·half-up | mul#0:price | mul#1:size
  barsOf() many#0 → each
  barsOf() max#1 → max#1:room
  barsOf() → max·1
  curveOf() → total
  grow() max#0 → max#0:MOST
  grow() max#1 → max#1:length
  largestOf() cmp#0 → worth
  largestOf() cmp#1 → worth
  lasting() → max·1
  volumeAtPrice() cmp#0 → high
  volumeAtPrice() cmp#1 → high
  volumeAtPrice() → low | high | total
ui/desk/parts/plan.ts
  .amount → max#1:minValue | div·floor | div#0:sizeValue
  .countTo → max#0:fewest | min#0:most | min#1:n
  .keptMore → stop | target
  .limit → limit
  .set → leverage
  .share → div·half-up | div#0:sizeValue
  =at → mark
  =bandWaits → from
  =beginFrom → from
  =beginTo → to
  =best → bid | ask
  =blocked → closed
  =current → limit
  =fits → fits
  =from → from
  =held → beside
  =invalid → sizeStep
  =mark → mark
  =meets → ask | bid
  =most → value
  =oldStop → trigger | stop.trigger | stop
  =other → ask | bid
  =past → mark
  =reducing → beside
  =ref → near | price
  =reference → far
  =sentWith → mul·floor | mul#0:size.amount | mul#0:size | mul#1:mark
  =setPct → round·2·floor | round#0:most
  =setting → value
  =shifted → toStep·half-up | toStep#0:v
  =sizeStep → sizeStep
  =start → toStep#0:best
  =takeOver → limit.price | limit
  =taken → heard.limit
  =targetValue → trigger
  =times → mul·half-up | mul#0:a | mul#1:b
  =to → to
  =usual → equity
  =waits0 → buy | price
  suggested() max#0 → max#0:least
  suggested() min#0 → min#0:round·2·floor
  suggested() min#1 → min#1:round·0·floor
  typeSize() mul#0 → mul#0:equity
  typeSize() mul#1 → mul#1:div·floor
  typeSize() round#0 → round#0:mul·floor
  typeSize() sizeTo#0 → round·2·floor
  usePlan() ticketTerms#3 → leverage
  usePlan() useFeed#0 → rest
  usePlan() useLayoutEffect#1 → limit
  usePlan() useState#0 → size | limit | stop | target | from | to
ui/desk/parts/portfolio-risk-sums.ts
  .ahead → ahead | neg#0:cost
  .amount → size
  .bare → mul·ceil | mul#0:bare | mul#1:mark | mul#0:fired.left | abs#0:value
  .change → change | worst
  .count → bare
  .gross → add#0:long | add#1:short
  .move → move
  .net → sub#0:long | sub#1:short
  .toStop → abs#0:away
  .uncounted → profit
  .value → value
  .worst → worst
  =ahead → add#0:ahead | add#1:ahead
  =at → price | trigger
  =away → div·half-up | sub#0:at | sub#1:mark | div#1:mark
  =bare → add#0:bare | add#1:bare
  =case_ → value
  =long → add#0:long | add#1:value
  =markOf → mark
  =priced → mark
  =rate → rate
  =short → add#0:short | add#1:value
  =value → abs#0:value | add#0:value | add#1:mul·half-up | mul#0:left | mul#1:at
  byDanger() abs#0 → abs#0:p.value
  byDanger() cmp#0 → p.room
  byDanger() cmp#1 → p.room
  inDollars() mul#0 → mul#0:amount
  inDollars() mul#1 → mul#1:rate
  inDollars() → mul·half-up
ui/desk/parts/scanner-feed.ts
  .watch → add#0:f
  =tick → quotes.value
  alike() every#0 → value
  alike() → value
ui/desk/parts/scanner-rules.ts
  () set#1 → places.size
  () → mark
  .busy → volume
  .day → change24h
  .high → high
  .interestPrice → price
  .low → low
  .mark → mark
  .open → openInterest
  .price → mark
  .rate → funding.rate | funding
  .turnoverHour → hour
  .volume → volume24h
  = → mark
  =every → funding
  =far → max·0
  =from → max#0:t
  =held → places.size
  =high → high24h | max#0:high | max#1:mark
  =hour → min#0:last
  =low → low24h | min#0:low | min#1:mark
  =mark → mark | places.size
  =n → v
  =rate → funding.rate | funding
  =stands → out
  =told → openInterest
  =valueOf → v
  =volume → volume24h
  coversOf() → max·1
  moveOf() num#0 → change24h
  moveOf() positive#0 → mark
ui/desk/parts/scans.ts
  .edit → add#0:p
  .meets → than
  .read → day
  .show → day
  =share → round#1:digits
  =v → open
  Funding/yr .read → funding
  Funding/yr .show → pct·1 | funding
  Open interest .read → round·2
  Open interest .show → open
  Vol 1h .read → round·1 | round#0:turnover
  Vol 1h .show → toFixed·1
  vs BTC #h# .show → strength
ui/desk/parts/shared-link.ts
  =recordOf → shared
ui/desk/protection.ts
  .full → size
  .less → sub#0:was | sub#1:result | sub#0:previous | sub#0:makes
  .status → sub#0:size | sub#1:size
  .trigger → trigger
  .uncovered → size | sub#0:size | sub#1:covers
  =active → near
  =covers → add#0:covers
  =lost → mul·half-up | sub#0:stop | sub#1:price | sub#0:price | sub#1:stop
  =near → room
  =previous → stop.result | stop
  =sum → add#0:sum | add#1:lost
  =tooLate → liquidation
  =trigger → trigger
  =was → stop.result | stop
  =whole → add#0:trigger | add#0:covers | size
  =working → trigger
  movable() → trigger | stop.trigger | stop
  of # → size
  sameReduction() cmp#0 → size
  sameReduction() cmp#1 → size | mul·floor
  sameReduction() mul#0 → mul#0:size
  sameReduction() → effect
ui/desk/waits/index.tsx
  =all → waits
  =drop → waits
  =foot → min#0:o | min#1:c
  =hi0 → max#0:line
  =line → price
  =lo0 → min#0:line
  =now → mark
  =out → effect | does.effect
  =top → max#0:o | max#1:c
  =unread → does.effect
  =waitSide → ask
  Change its price → when.price
  Closes Size → size
  Does() → size | value | fee
  Fee → fee
  Not answered yet, your account is still being read. → share | fixLoss
  Now it brings → earns.amount
  Ready → happened.price | does.size
  Result → earns.amount
  Tell me → earns.amount
  Value → value
  className=<b → earns.amount
  className=<span → earns.amount
  close → mark | price
  height=<rect → max·1
  name=At # # · est. · from nowAt ## → exits.stop
  name=At target · est. · from now At target → exits.target
  with a line at # → price
  …At the trigger → price | undefined | effect
ui/door/about.tsx
  =was → about
  About() useEffect#0 → about
  About() useState#0 → here
  onChange=<select → currentTarget.value
  onChange=legal name → currentTarget.value
ui/door/back-in.tsx
  We mailed → told
  after # → waits
  onChange=<input → currentTarget.value
  onChange=<textarea → currentTarget.value
ui/door/digits.tsx
  =next → currentTarget.value
ui/door/parts.tsx
  .give → result
  onChange=password → currentTarget.value
ui/door/steps.tsx
  You are in, with a limit → out
  onChange=<input → currentTarget.value
  onChange=username → currentTarget.value
ui/door/typed.ts
  forgetTyped() → about
ui/first/before.tsx
  =marginOf → add#0:margin
  =valueOf → abs#0:value
  =wide → dollars·0 | everything
  Free margin .value → free
  Position size · Open P&L Trading account → value
  Row() cash#0 → result
  Total → marginUsed | openProfit
  Trading equity .value → equity
  about=<Row → leverage
  className=<span → openProfit
  free → result
ui/first/book.tsx
  # · before fees# From now · before fees → price
  .asked → value | move
  .top → change
  =amount → change
  =answer → result
  =bare → stop | value
  =began → value
  =calc → mul·half-up
  =copied → made
  =detail → opens.to
  =different → there | here
  =dust → everything
  =line → traderChangeBeforeFunding
  =list → left | elsewhere
  =made → made
  =mark → mark | abs#0:n
  =move → toFixed·10 | move
  =none → value
  =own → mark
  =peak → max·1
  =points → change
  =project → change
  =put → value
  =row → result
  =slide → max#1:min·20 | round#0:left
  =then → add#0:total | add#1:change
  =there → value
  =total → everything
  =urgent → room
  About → elsewhere
  Closing half would leave you → many·32 | sub#0:size | sub#1:size
  Finding() abs#0 → abs#0:parts.coins | abs#0:result
  Finding() priced#1 → price | mark
  Finding() → leverage
  Liquidation is about → pct·1 | room
  Only # of → covered
  P&amp;L at that price → profit
  ReadLine() cash#0 → then
  When it was read: → there
  className=<b → change | profit | result
  className=<span → change
  from now → abs#0:change
  held in coins, the account changes by → change
  ld have Value of your copy Account value Everything you have → change | total
  on Hyperliquid · → here
  onKeyDown=Move every price Move → min·20
  rises falls → abs#0:amount
  trades → made
  value=Price change in percent → abs#0:distance
  …About in vaults and staking stays on Hyperliquid. → left
  …Can I walk away? Open the chart Open the desk on ↗ → entry | profit
  …If every price If it → size | at
ui/first/entry.ts
  .k → room
  =account → everything | inTrading
  =amount → value.everything | value
  =copied → value
  =leave → made
  =newAccount → value
  =proposed → mul·floor | mul#0:total
  =ready → value
  =returning → made
  =stamp → made
  riskDollars() round#0 → round#0:proposed
  riskDollars() → round·2·floor | round·0·half-up
  useExample() riskDollars#0 → everything
ui/first/history.tsx
  .path → toFixed·2
  =index → high | min#1:selected
  =instant → left | max·1 | max#1:width
  =lo → min#0:lo | min#1:v
  =number → dollars·2 | v
  =x → max·1
  onKeyDown=Account value on Hyperliquid. → max·0
  …Peak → dollars·0 | hi | lo
ui/first/parts.ts
  .remainder → sub#0:v
  =change → round·2·half-up | add#0:trades | add#1:coins
  =extra → sub#0:sum | sub#0:extra
  =parts → round·2·floor | round#0:v
  centsOf() → round·2·half-up
ui/first/percent.tsx
  .width → max·1 | max#1:length
  =text → target.value | target
  onFocus=<input → target
  onPointerMove=Drag sideways or type a percentage → value
  put() max#0 → max#0:min
  put() min#0 → min#0:max
ui/first/reading.tsx
  =stamp → made
  useCopiedAt() → made
ui/first/risk.tsx
  .price → entry
  =before → liquidation
  =can → size | stop
  =fraction → mul·half-up
  =level → mul·half-up | mul#0:mark | sub#1:fraction | add#1:fraction | toStep·half-up | toStep#0:v
  =mark → value.mark | value | mark
  =move → max·0.2 | max#1:min·7
  =shown → round·1·half-up | round#0:div·half-up | div#0:mul·half-up | sub#0:exact | sub#1:mark | div#1:mark
  =start → value.everything | value
  =stop → stop | toStep·half-up | toStep#0:level
  Drag the → stop
  Fee → fee
  From entry · before fees → profit
  From the last price · before fees From now · before fees → change
  Mark → mark
  Size → many·9 | size
  className=<b → change
  className=<span → value.change24h | value
  height=<rect → max·0.85
  onChange=Risk in dollars → target.value | target
  says=<Finger → change
  …Drag the line → stop
  …Mark → many·10 | size
  …Reading prices… → value.change24h | value
  …known → mark
ui/first/scenario.tsx
  .amount → add#0:amount | add#1:left | add#1:amount
  .change → add#0:change | add#1:change
  .move → move
  .price → mark | mul·half-up | mul#0:price | add#1:factor | price
  .profit → profit
  .value → add#0:value | add#1:change | sub#1:cash | add#0:held | add#1:coins | sub#1:got | cents | value
  =change → change | mul·half-up | mul#0:value | mul#1:factor
  =deltas → sub#0:profit
  =factor → toFixed·12
  =got → add#0:held | add#1:coins | cash
  =had → profit
  =held → cents
  =move → move
  =none → amount
  =ofOrders → add#1:change
  =places → each | value
  =proceeds → add#0:trades | add#1:cash
  =profit → add#0:value.openProfit | add#0:value | add#1:trades | sub#1:ofOrders
  =profits → profit
  =rounded → add#1:c
  =roundedCoins → change
  =shown → round·2·half-up | round#0:amount
  =there → value.everything | value | each
  =total → add#0:value.everything | add#0:value | add#1:change
  =values → value | add#0:value | add#1:proceeds
  =way → toFixed·10
  At worst → answer.worst
  Coins → parts.coins
  Opened() cash#0 → change
  PriceTotal() cash#0 → total
  Projected account value → parts.change
  Trades → parts.trades
  at # → price
  cashThere() cash#0 → result.dollars | result
  className=<b → change | answer.worst
  className=<span → parts.change
  forecast() add#1 → add#1:trades
  forecast() add#2 → add#2:got
  forecast() forEach#0 → change | value
ui/first/trade-risks.tsx
  %, you lose → abs#0:change
  .change → change
  =above → there
  =calm → size | value
  =forecast → result
  =unsure → size
  Change from now If long falls rises % · → change
  Comparison() cash#0 → answer.worst
  Unknown long − + % → change
  Updating risk… things need you One thing needs you Open risk → parts.trades
  covers # → size
  order that waits Not counted Fills → change
  percent=<Comparison → percent
  reasons() pct#0 → room
  reasons() push#0 → pct·1
  …% against each trade → size
ui/first/welcome.tsx
  =paste → current.value
  =said → ahead
  =v → current.value | target.value | target
  Your money → everything
  onClick=<button → open
ui/glass/activity-best.tsx
  .--fig → max·0 | max#1:x
  .--zero → toFixed·1
  .all → made
  .made → booked | add#1:made | result
  .width → max·0.8 | abs#0:v
  =X → max·1
  =all → result
  =busy → booked
  =d → toFixed·1
  =exact → add#0:n | add#1:booked
  =find → max·0 | min#1:n
  =fits → max·1
  =groups → sum
  =hi → max·0
  =keys → max·0 | min#0:last | min#1:to
  =lo → min·0
  =lost → max·0 | result
  =more → add#1:made
  =n → max·1
  =one → min·132
  =own → min#0:length
  =picked → span.from | span.to
  =sales → sold
  =sold → made
  =start → soFar | booked
  =sums → sum
  =top → max·1 | abs#0:result
  =v → sum | result
  =vs → soFar | made | sum
  =won → max·0 | result
  =zero → max·0
  Day by day. Enter shows what happened on it → cents
  Lead() cash#0 → made
  One() cash#0 → result
  Outcomes() map#0 → made | add#1:booked
  Outcomes() withRest#1 → made
  Sources() groupedCents#1 → made
  The rest : → rest
  and # more## , fees open trades, fees → more
  aria-valuetext=Day by day. Enter shows what happened on it → cents
  className=<b → cents
  className=<span → closed | funding | fees | result
  className=<strong → made
  k=<Few → max#0:won | max#1:lost
  sold, # → made
ui/glass/activity-clock.ts
  .height → max·2
  .width → max·3
  .y → max·0 | min#1:y
  = → max#1:height
  =a → abs#0:v
  =beside → up | down
  =byTime → mid
  =c → min#0:max·12 | max#0:won | max#1:lost | min#0:c
  =left → max·0
  =most → max#0:max·0
  =onClock → max#0:width | max#0:result | max#1:COIN
  =side → up | down
  =size → result
  =step → min#0:STEP | min#1:max·1
  =thin → min·1
  =vs → result
  =width → max#0:LEAST
  =won → result
  =x → left | max·0 | min#1:mid
  coinsOn() → left
  scaleOf() push#0 → lost
ui/glass/activity-days.tsx
  ### more .made → made
  ### more .press → max·1 | max#1:shown.length
  .--zero → toFixed·1
  .left → left
  : # so far. Show them → made
  =across → max·1
  =aside → max·0 | max#1:left | max#2:left
  =at → target
  =color → min·255
  =down → max#0:down | max#1:height
  =edge → room
  =fits → max·1
  =from → left | min#0:left
  =full → of
  =k → min#0:scale | min#1:max·4 | min#1:max·0.01 | abs#0:v
  =left → round#0:from | min·1
  =line → max#1:up
  =list → profit
  =lost → max·1
  =mon → from
  =most → max·1 | abs#0:booked
  =on → span.from | span.to
  =right → round#0:to
  =s → round#0:min·1 | abs#0:v | result
  =said → result
  =sum → openProfit
  =t → from | to | left
  =thin → min·1
  =up → max#0:up | max#1:height
  =v → result | booked | made | profit
  =vs → result
  =wide → max#0:wide
  =won → max·1
  =x → max#0:edge | max#1:x | max·0 | min#0:x | min#1:room
  Few() inRoom#0 → made
  Still open, counts on the day it ends Still open → sum
  a-fig # → cents
  aria-label=<button → cents
  className=<small → made
  className=<strong → cents
  inRoom() cash#0 → round·half-up
  inRoom() cash#2 → places
  inRoom() mul#0 → mul#0:of
  inRoom() round#0 → round#0:mul·half-up
  inRoom() round#1 → round#1:places
  nearly() cash#0 → round·0·half-up
  nearly() mul#0 → mul#0:of
  nearly() round#0 → round#0:of | round#0:mul·half-up
  of=<Amount → cents
  of=<Fits → of
  w=<Few → min#0:length | min#1:fits
ui/glass/activity-ink.ts
  =by → max#0:w | max#1:h
  =dots → round#0:n
  whenCoinsCome() add#0 → add#0:f
ui/glass/activity-list.tsx
  # at → a
  # fee → fee
  .from → span.from
  .text → target.value | target
  .to → span.to
  =a → value
  =daysOf → cents
  =dollars → usd | what | sum
  =down → max#0:opens
  =from → max·0 | max#0:first | max#1:from
  =line → target
  =lineAt → min#1:max·0 | max·0
  =made → earned | made
  =open → open
  =out → from | to
  =tall → max·0
  =to → min#0:end | min#1:to
  =wordsOf → size | plain#0:words | plain#0:more
  Show all → in | out | net | made
  className=<span → cents
ui/glass/activity-look.ts
  .watch → add#0:onChange
  =beganAt → min#0:first | min#1:closedAt
  =together → add#1:result
ui/glass/activity-story.tsx
  # at → many·8 | size
  # because it ended → price
  # because the price slippe → slippage
  # funding → funding
  # other fees → fees
  , worth → value
  .effect → neg#0:fee | brings | effect
  .end → did
  .entry → entry
  .exit → exit | mark
  .left → max·0 | max#1:left | from
  .right → max·0
  .stop → stop | stop.trigger
  .t → from | to
  =E → entry
  =O → exit
  =P → toFixed·1
  =S → stop
  =end → to
  =entry → did
  =hi → max#0:hi0 | max#1:S
  =id → from
  =inside → min#1:top | plain#0:now.words | plain#0:more
  =left → from
  =lo → min#0:lo0 | min#1:S
  =mid → from | to
  =pad → to | from
  =path → from | to
  =stop → max·0 | max#1:left
  =t0 → from
  =t1 → max#0:to | max#1:to
  =word → plain#0:words
  In at → entry
  Now Out at → exit
  Path() max#0 → max#0:y
  Path() min#0 → min#0:y
  Stop → stop
  Story() useMove#0 → move
  at # → price
  at → stop
  cost kept → amount
  cx=<circle → from | to
  d=<path → from | to
  height=<rect → max·0 | max#1:y
  n=<Fact → plain#0:words
  of=<Did → effect | funding
  sum=<Steps → result | profit
  usePath() useState#0 → max·0
  v=<Fact → sum | what | amount | neg#0:fee | effect | proof.value
ui/glass/activity.tsx
  =days → value
  =fresh → booked
  =left → from | to
  =rows → max·3 | min#0:WEEKS | min#1:weeks
  ActivityRoom() → value
  Trading made, # to today → from
ui/glass/apart.ts
  =freeSpot → from | to
ui/glass/asked.tsx
  #:# You own → many·5 | add#0:n | add#1:amount
  .exact → exact
  .far → pct·1 | v
  .foot → before
  .left → min#0:part
  .price → v
  .text → about | v | pct·2
  .title → made
  =all → amount
  =before → everything
  =days → amount
  =easy → plain#0:w
  =endsHere → to
  =far → max·1e-9 | abs#0:amount
  =h → abs#0:v
  =here → rest
  =inkOf → amount
  =leaves → rest
  =may → money.mayLeave
  =paid → fees
  =paidFor → rest
  =pays → rest
  =pool → abs#0:v
  =safe → safeMoney
  =v → amount
  =waits → rest
  =when → closed
  =x → rest
  Lines() gets#0 → amount
  You made and lost # ## nothing less than a centYou are # # # .lines → each | made | rest
  asked() → exact
  max(2px,#%) → abs#0:part
  shortly() → told
  title=<span → amount
ui/glass/below.tsx
  .hidden → from
  =below → to
  =made → add#0:a | add#1:b
  more → made
ui/glass/came.ts
  =clear → to
  =fits → from
  =free → to | from
  =said → amount
  =size → neg#0:all
  =sum → all
  cameSaid() → dollars·0
ui/glass/candles.tsx
  .d → abs#0:price
  .v → price
  .x → left
  =L → max·0
  =a → max·0 | min#0:bottom | min#1:from | max#0:o | max#1:c
  =at → max·0
  =big → toFixed·2 | toFixed·1 | toFixed·0
  =body → max#0:dot
  =by → max·1
  =count → min#0:want | min#1:length
  =current → min#0:now | max#0:now | price | min#0:a | min#1:z | max#0:px | min·1.5 | round·3 | round·4 | toFixed·2 | abs#0:move | mark
  =ends → min#0:ends
  =f → min·50
  =free → last
  =full → max·2
  =high → min·64
  =last → toFixed·8
  =leads → open | abs#0:price
  =marks → max·3
  =more → out
  =most → max·1e-9
  =move → last
  =near → abs#0:toHi | out
  =pill → round·4
  =px → max·1
  =s → out
  =said → toFixed·2 | abs#0:far
  =touch → toFixed·8
  =v → mark
  =wide → max#0:count
  =z → max·0 | min#0:bottom | min#1:to | max#0:px | min#0:o | min#1:c
  High → max#0:h | max#1:c
  Low → min#0:l | min#1:c
  onPointerDown=<canvas → current.moved
  onPointerMove=<canvas → moved
ui/glass/deal-chart.tsx
  .price → to
  .v → price | entry | exit
  .x → left
  =A → max·0 | max#1:from
  =L → max·0
  =R → min#0:plot | min#1:X
  =X → max·4 | min#1:last
  =Y → price
  =Z → min#0:plot | min#1:to
  =body → max·1.5 | max#1:min·12
  =current → price | max#0:px | min·1.5 | max#1:Z | max·3 | max·0 | round·4 | value
  =h → min#0:o | min#1:c
  =held → max·0
  =last → price | to
  =px → max·1
  =s → out
  =seen → entry
  =t → max#0:o | max#1:c
  =to → min#0:at | min#1:end
  =v → mark
  =was → price | from | to
  =z0 → min#0:plot
  partsOf() → to
ui/glass/door-face.tsx
  .gap → max·1 | round#0:d
ui/glass/door.tsx
  =made → openProfit
  =sorted → open | volume24h
  trade trades → made
ui/glass/found.tsx
  # ###:# You own → add#0:n
  # #, closed# .end → trade.result
  .note → leverage | plain#0:why | position.leverage | position.value | plain#0:note
  .title → plain#0:title
  =answer → open | sum
  =at → trigger | price | max·0 | min#1:i
  =disambig → thing.ask
  =disambigTitle → thing.ask
  =entries → open
  =lists → open
  =past → left
  =press → max·0 | max·1 | max#1:length
  =tradeChoice → thing.ask
  =trades → value
  =x → rest
  All of this trade deal → stop | position.stop
  Answers() useOnLayout#0 → open
  Fee → fee
  It brings → earns.amount
  Month → month
  Price now → price
  Size → many·6 | size
  Target at # → at
  The whole trade at its ## short auto-closes auto-sells auto- → whole
  Usual day → pct·1 | usual
  Week → week
  Worth → value
  at # → at
  bare=<Makes → bare.stop | bare | bare.target
  className=<span → trade.result
  found() add#0 → add#0:id
  long Long Short → leverage
  name=# ###:# You own → many·4 | add#0:n | add#1:amount
  name=<Pair → at | price | reach | reach.price | limit.price | limit
  name=Target at ## → at
  of=<Makes → makes
  of=<Sign → sign
  sign=<Plain → sign
  starts() Number#0 → value
  t=<Pair → makes | bare.stop | bare | near | reach.makes | reach | limit.makes | limit
  t=It brings → earns.amount
  t=Month → month
  t=Target at ## → makes | bare.target | bare
  t=The whole trade at its ## short auto-closes auto-sells auto- → whole
  t=Week → week
  title=<DraftLook → plain#0:title
  title=<Plain → plain#0:title
  words=<Plain → plain#0:note
  …Nothing is sent yet. You see the review first. → plain#0:words | near | reach.makes | reach | limit.makes | limit
  …confirm-download Try again Download Not now → plain#0:title | plain#0:x | sum
ui/glass/gains.ts
  .move → move | change
  =add → part
  gainsIn() add#0 → add#0:change
  gainsIn() add#1 → add#1:a | add#1:zero
  gainsIn() add#2 → add#2:zero | add#2:b
ui/glass/ghost.ts
  () → room | last
  =B → max#0:h | max#1:marksH
  =capH → max#0:h | max#1:min·640
  =inside → left
  =root → room
ui/glass/held-line.ts
  () add#0 → add#0:f
ui/glass/hero-ink.ts
  .amount → amount
  =X → max·0
  =at → min#1:below
  =b → move
  =dotted → min#0:s
  =far → max·1 | abs#0:change
  =first → max#0:TOP
  =grid → max·2
  =gutOf → most
  =least → max·1
  =mid → mid
  =ms → from
  =none → abs#0:v | far
  =run → move | change
  =s → max·1 | round#0:k
  =under → abs#0:move | change
  =word → dollars·0 | v | change
  =y → change | move
  besideOf() min#0 → min#0:right
  besideOf() → max·0
  drawLeft() abs#0 → abs#0:v
  drawLeft() dollars#0 → v
  drawRight() X#0 → move
  drawRight() dollars#0 → v
  drawRight() fillText#0 → dollars·0
  drawRight() steps#0 → far
  drawRight() steps#1 → far
  drawRight() steps#2 → max·2
  drawRight() y#0 → move
ui/glass/hero.tsx
   your trading account Value of your copy Everything you have → figure
  # fills~~~ → price
  .amount → abs#0:amount | amount
  .change → change | move
  .move → min#0:REACH | price | move
  .v → result
  =at → move | abs#0:v
  =at_ → stop.trigger | stop | target.trigger | target | price
  =bareRows → move | abs#0:move
  =coins → amount
  =current → max·0.01 | max#1:max·1
  =dotY → answer.change | result | ahead.change | ahead | move
  =far → abs#0:mark | abs#0:move
  =has → value
  =i → ahead
  =leaning → abs#0:change
  =leans → min·40
  =lie → amount
  =line → v
  =marks → value
  =met → buys | abs#0:move
  =most → max#0:x | max#1:v
  =now → price
  =own → size | stop.trigger | stop | target.trigger | target
  =points → value
  =put → left
  =right → value
  =s → dollars·0 | whole | to | share | deposits | withdrawals | result | pct·1 | toFixed·4 | move | change | at_ | price | profit
  =stops → stop | target
  =t → max·0
  =then → total
  =total → value
  =v → trigger | mark | stop.trigger | stop | target.trigger | target | liquidation
  =waits → waits
  =whole_ → everything
  =xOf → max·0 | move
  At worst → dollars·0 | worst
  Fees → fees
  Funding → funding
  Gain() cash#0 → did
  Gain() pct#0 → share
  Line() fillText#2 → mid
  Total() add#0 → add#0:has
  Total() add#1 → add#1:then
  Trades → trading
  near=<Told → max·1
  now → has
  value → value
ui/glass/hold.tsx
  =holdMs → max#0:HOLD | round#0:duration
ui/glass/home.tsx
  .flexGrow → max·0.0001
  .on → open
  =Have → many·5 | amount | price | day | v | change24h | change | value
  =Trade → leverage | value | pct·1 | share
  =a → openProfit
  =amount → add#0:account.openProfit
  =at → result
  =fit → max·3
  =gone → size
  =has → value
  =lengthOf → leverage | value
  =lines → amount
  =list → volume | abs#0:move
  =made → value
  =projected → result
  =said → value
  =sum → v
  =summed → add#0:a | add#1:b
  =then → cash
  =trades → value
  =v → made
  =worth → value
  By you → price
  Cash() add#0 → add#0:has
  Cash() add#1 → add#1:then
  Cash() cash#0 → has
  Offers() slice#1 → max·3
  Since you left, # ago# In the last 24 hours → each | made | pct·1 | share | rest | plain#0:words
  Sum() cash#0 → result.profit | result | amount | made
  Traded most Moving most → volume | toFixed·1
  className=<span → result.profit | result | profit | share | brings | change
  closed → brings
  from=<Coming → from
  lever=<Then → leverage
  long Long Short ×, → pct·1 | share
  long Long Short → leverage | value
  more=<Title → from | made
  of=<At → where
  onChange=6-digit verification code → target.value | target
  projected=<Track → price
  shareAt() → toFixed·1 | sum
  was=<Then → value
  …Unknown projected → profit
  …worth then → value
ui/glass/if-asked.ts
  useAskedMove() → current.ask
ui/glass/index.tsx
  =gated → value
  =who → value
  leave=<ReplayRoom → room
ui/glass/lean.ts
  =e → min·1
  =lean → from | to
ui/glass/line-reader.ts
  =watch → add#0:f
ui/glass/liquid.ts
  () addEventListener#1 → here
  () drawArraysInstanced#3 → many
  () fit#1 → max·2
  () fit#2 → max·2
  () flow#1 → from
  () packTint#1 → to
  () removeEventListener#1 → here
  () set#0 → to
  () uniform1f#1 → max·1
  () → high | closed | told | last | many | from | ahead | after | open
  .elapsed → last
  =H → round#0:high
  =baseK → min#0:FINE | min#1:devicePixelRatio
  =busy → max#0:busy
  =data → panes.size
  =dt → min·100 | min#1:told
  =f → min·60 | min#1:ms | last
  =far → max#0:far | max·0 | max#1:min·1 | min#1:from
  =h → max·2
  =k → min#0:baseK | min#1:high
  =late → from
  =px → min·1
  =speed → max·0 | max#1:min·1
  =turns → to | last
  =w → max·2
  =was → to
  =x → min#0:i
  sleepFor() max#1 → max#1:min·1000
  sleepFor() → max·1 | max·0
ui/glass/markets-beside.tsx
  =X → min·1 | min#1:max·0 | max#1:t
  =far → max·0.0005
  =hi → max·0.0005
  =lines → last
  =near → far
  =say → max#0:say | min#0:say | min#1:under
  =to → toFixed·1
  =x → left
  className=<g → last
  …now → places
ui/glass/markets-field.tsx
  # times as far as on a usu → toFixed·1
  .end → from | to
  .volume → volume
  =Field → pct·1
  =X → abs#0:v
  =all → volume
  =big → min·1.25 | min#1:max·0.86
  =boxes → to | from
  =far → max·0.08 | abs#0:day
  =free → min#0:x | min#0:y
  =left → max·4
  =most → max·1 | max#1:volume
  =r → volume
  =top → max·3.2 | max·4 | min#1:at
  =x → min#1:x
  =y → max#0:high | min#0:low | min#1:y
  aria-label=<button → closed
  closed=<NyMark → d.closed
  mes as far as on a usual day# No further than on a usual day → pct·1 | usual
  px,#px) → toFixed·1 | toFixed·0
  translate(#px, → toFixed·1 | toFixed·0
ui/glass/markets.tsx
   as usual#A calm day: none of # moves twice as far as usual# → pct·1 | middle
  # to → range.low
  .height → rest
  .left → toFixed·1
  .rest → rest
  .up → up
  .usual → usual
  .volume → volume
  .watch → add#0:fn
  =at → max·0 | max#1:min·1
  =cell → toFixed·1 | pct·1 | pct·0 | top.below | usual | round#0:like | neg#0:carry | interest | volume
  =clampedTopRow → min#0:topRow | min#1:maxTopRow
  =few → rest
  =fits → add#0:k
  =groups → size
  =hi → range.high
  =lo → range.low
  =maxTopRow → max·0 | max#1:rest
  =restEnd → min#0:rest.length | min#0:rest
  =restStart → min#0:rest.length | min#0:rest | min#1:max·0 | max#1:max·0
  =scrollTop → max·0
  =t → target
  =to → max·0
  =traded → traded | volume
  =viewH → max·300
  =walkable → rest
  Markets → rest
  Overview() pick#0 → open
  carry .of → carry
  className=<span → neg#0:carry
  day .of → move
  interest .of → interest
  like .of → like
  mark=<Row → mark
  month .of → month
  quarter .of → quarter
  times .of → times
  to # → range.high
  tone=<Small → move
  top .of → top.below
  usual .of → usual
  volume .of → volume
  week .of → week
ui/glass/money-bills.tsx
  # arrives ( → moveOffer.arrives
  =allShortfallInTrading → covered | outsideSafe | shortfall
  =bills → value
  =configured → target
  =inTransitPos → inTransitToSafe
  =openSafeEdit → target | suggestedFromBills
  =safeEnabled → safeMoney
  =safeLine → safeMoney
  =safeStatus → value
  =safeStatusState → safeMoney
  =saveError → safeMoney
  =saveSafe → safeMoney
  =saved → value
  =showTradingNote → covered | outsideSafe
  =tradingDollars → inTrading | equity
  =whole → round·0·floor | round#0:amount | round·0·ceil
  BillAmount() cash#0 → amount
  Move → moveOffer.amount
  amount=<BillAmount → amount
  amount=<SafeFigure → target | shortfall | outsideSafe | inTransitToSafe
  arrives (# USDC fee). → moveOffer.fee
  onChange=<input → target.value | target
  onClick=<button → safeMoney
ui/glass/money-form.tsx
   to ## this address wallet Withdraw to your walletMove to ## → plain#0:words | changed | to
  # can go → most
  # liquidation moves to# → risk.before | risk | risk.after
  # minutes → round#0:takes
  # seconds → takes
  #ch → max·1 | max#1:value
  , after the # fee → fee
  .address → to
  .from → from | to
  .lands → arrives
  .leaves → amount
  .note → target.value | target
  .text → amount
  .to → to | from
  .words → amount
  =Trouble → plain#0:children
  =after → sub#0:before | sub#1:moved | add#0:before | add#1:moved
  =before → add#0:a | add#1:amount
  =brings → move
  =cents → toStep·floor | toStep#0:x
  =exp → max#0:floorExp | max#1:exp
  =fee → fee
  =go → safeMoney | move
  =k → toFixed·6 | max·0 | max#1:min·1 | min#1:share
  =m → risk
  =money → asset
  =most → most
  =moved → amount | arrives
  =need → needs
  =other → to | from
  =out → min#0:toStep·floor | toStep#0:mul·floor | mul#0:most | mul#1:k | min#1:cap
  =own → from | to
  =part → div·floor | div#0:most
  =ratio → min#0:div·half-up | div#0:current | div#1:most
  =raw → target.value | target
  =safeDip → safeMoney
  =safeOn → safeMoney
  =sixth → div·floor | div#0:most
  =sumOf → x | many·8
  =way → from | to | asset
  =ways → to | most | from
  =who → to
  All → most
  Arrives → arrives
  Asks you for → needs
  From → from
  Half → most
  Hold to send # → amount
  Lands() line#0 → from | to
  Leaves → amount
  Move # from trading first → amount
  Move to # → to
  MoveForm() useKnown#0 → safeMoney
  Quarter → most
  Send # to → amount
  Takes about → takes
  To → to
  Transfer() useKnown#0 → safeMoney
  You have it already? Move it from your wallet to trading → most
  Your trading account → before | after
  from From To → value
  isEmpty() isZero#0 → value
  most=<Amount → most
  move .from → from
  move .id → move
  move .to → to
  onBlur=<input → left
  onChange=<input → target.value | target
  onChange=The six digits from your authenticator → target.value | target
  onFocus=<input → target
  onKeyDown=How much of it → add#0:ratio | add#1:s
  read Cancel move → amount
  read → plain#0:x
  sendSend # to ### ## Withdraw Move . → move
  shift .from → from
  shift .to → to
  to # → to
  to → to
  value=<input → value
  …Step by step → plain#0:now.words
  …arrived moving → figure
  …new address → who.address
  …new once# times# → address
ui/glass/money-lately.tsx
  # came in → in
  # in fees → neg#0:fees
  # went out → neg#0:out
  .at → price
  .width → max·0.6
  =all → to | from
  =avail → max·0
  =brief → plain#0:words
  =cols → min#1:max·1
  =fees → money.fees
  =fit → max·3
  =rate → pct·3 | add#0:exchange | add#1:ours
  =rows → max·3 | min#0:fit | min#1:max·5
  =twice → from | to
  =whose → trading
  Coins you sold → sold
  Correction → corrected
  Fees → fees
  For your taxes → v
  From $# → next.volume
  Funding → funding
  Futures, from # → next.volume
  It began with → from | start | v
  Not counted here → apart
  So far Together → booked
  Traded in 14 days → volume | next.waits
  Trades → sub#0:closed | sub#1:sold
  Went out → out
  What moved lately → many·5 | size | plain#0:more
  You have now It ended with → to | end
  Your trades → trading
  bought Bought Sold at on its way on its way → usd | what | amount
  move .id → move
  not known network’s free → takes
  of=The fees → money.fees
  to on → fee
  to → to
  waits=<Rate → waits
  …Coins you kept and trades still open aren’t in it. → v
  …Traded in 14 days → trading
  …to → from
ui/glass/money-lines.ts
  .w → max·0
  =along → min#0:n | min#1:max·0
  =wide → max·1
ui/glass/money-picture.tsx
  .--size → amount
  .from → from
  =Coin → many·5 | amount | price | did | v | change24h
  =can → from | to
  =cols → max·3
  =el → target
  =full → from | to | most
  =good → from
  =held → abs#0:amount
  =k → value
  =most → max·1e-9 | max#1:amount
  =out → leaves
  =own → value
  =road → from | to
  =said → value
  =stays → amount
  =summed → add#0:a | add#1:b
  =today → value
  =whose → target
  From # to… → from
  Held() cash#0 → amount
  Held() map#0 → many·5
  Move $# from your wallet to spending# → x
  One coin# coins# . Only dollars can leave → amount
  Send to # → address
  Vessel() cash#0 → value
  amount=<Held → amount
  aside=<Vessel → amount
  size=<Coin → size
  …in 24h → made
  …nothing yet once# times# , ## → address
  …on → address
  …unknown What lies here can’t be read right now. It is still  → amount
ui/glass/money-routes.tsx
  # to → from
  =aimed → from | to
  =at → min·12 | max·8
  =costs → fee
  =d → toFixed·2
  =done → max·0 | max#1:min·1 | min#1:max·1
  =el → target
  =every → min·1000 | min#1:max·33 | max#1:max·1
  =half → from
  =id → to
  =next → min#0:n
  =on → from | to | needs
  =one → to
  =picked → from | to
  =put → max·0 | cut#0:p
  =roads → from | to
  =runs → from | to
  =shut → most
  =state → needs
  =steps → max·1
  =t → from | to
  =takes → takes
  =there → move
  =to → to
  =waits → needs
  Sending from # → from
  Words() costs#0 → road
  Words() secs#0 → takes
  costs # → fee
  d=<path → to
  move=<Says → move
  onClick=<path → from | to
  picked=<Words → from | to
  press=<Words → from | to
  runs=<Words → from | to
  takes=<Line → takes
  to # → to
ui/glass/money.tsx
  # of it can leave now → amount
  .amount → mayLeave | amount
  .flexGrow → amount
  =m → to
  =share → amount
  =tenths → amount
  =total → add#0:n | add#1:amount
  =waits → needs
  All your money → amount
  Total() cash#0 → everything
  onClick=<button → to
  useSlices() filter#0 → value
  useSlices() toPixel#0 → amount
  …not counted , → amount
ui/glass/palette.tsx
  .open → open
  .visit → part | room
  =end → value
  =found → open
  Palette() setSelectionRange#0 → value
  Palette() setSelectionRange#1 → value
  Palette() useLayoutEffect#0 → value
  Palette() useLayoutEffect#1 → open
  Palette() useOnLayout#1 → value
  onChange=Search or say what to do → target.value | target
ui/glass/parts.tsx
  #, not checked → stop
  .left → min#0:x | min#1:xe
  =at → max·0 | max#1:min·100
  =fresh → mark
  =next → entry | mark | stop.trigger | stop | target.trigger | target | size
  =now_ → value
  =px → value
  =s → stop | target | size
  =sharedFitsObserver → target
  =then → made
  In at # → entry
  In at ## → stop | target
  part # → size
ui/glass/pool.tsx
  .h → max·0
  =current → max#0:current
  =foot → min#0:foot | min#1:bottom
  =own → needs
  =scroll → cut#0:target
  =top → max#0:top | max#1:top
  =watchStanding → add#0:f
  Ground() add#0 → add#0:paint
  Ground() useLayoutEffect#0 → after
  Pane() add#0 → add#0:current
ui/glass/reach.ts
  .checking → value | from
  .late → value
  =fits → max·3600000 | max#1:age
  =total → everything
ui/glass/read-told.tsx
  =all → stop | stop.trigger
  =best → best
  =lines → best
  =plural → many·0 | n
  =price → amount
  =size → result
  =top → b | a
  Amount() cash#0 → amount
  Amount() pct#0 → amount
  Amount() plural#0 → amount
  Amount() priced#1 → amount
  Amount() toPixel#0 → amount
  The largest of # trades → many·0
  The largest of # trades# Its trades → result | opens.to
  className=<strong → amount | result
  pageOf() → to
ui/glass/since.ts
  # more coin## s Your coinAll # coins together# Your coins .rest → sub#0:coins | sub#1:made
  ### , part sold .made → made
  ### , part sold .share → exact
  .put → add#0:deposits | add#1:withdrawals
  .trades → sub#0:made | sub#1:coins
  .unread → value
  =away → daily.away
  =cents → round·2·half-up | round#0:v
  =checking → everything
  =coins → made
  =each → abs#0:made | each
  =had → had
  =is → value
  =isBlank → from | value
  =own → value | each
  =sum → add#0:a | add#1:b
  becameOf() → by
  isChecked() isBefore#1 → everything
ui/glass/small-ink.ts
  .h → max#0:had | max#1:v
  .l → min#0:had | min#1:v
  .x → min·1 | min#1:max·0 | max#1:t
  =a1 → max#0:cap | min#1:high
  =dash → max·1 | round#0:k
  =dot → max·1
  =down → min#0:v
  =h → max#0:h
  =key → out
  =l → min#0:l
  =lineWidth → max·1
  =pitch → max·2
  =up → max#0:v
  =w → waits | round#0:x
  =x → round#0:x
  =z → min#0:H | min#1:low
  ink() fillText#0 → high | low
  ink() min#0 → min#0:dash | min#0:o
  ink() min#1 → min#1:c
  ink() rect#3 → max·1
  ink() round#0 → round#0:x
  ink() → waits
  lay() round#0 → round#0:x
ui/glass/small.tsx
  .change → toFixed·8
  .price → m
  .waits → waits
  .write → m
  =book → add#0:c
  =c → target
  =dots → round#0:n
  =mid → left
  =r → target
  =sight → near
  =size → near
  =textContent → price | change
  =x → left
  tell() → price | change
  translate(#px, → round#0:max·6
ui/glass/stage-ask.ts
  # ## long Long Short → amount
  , first at #. → trigger
  .left → index
  .lever → leverage
  .target → target
  .whole → names.whole
  =NAMED → raw
  =amount → size.amount | size | value | mul·floor | mul#0:lies | mul#1:part
  =at → price
  =cleanLeft → left
  =exactWords → x
  =has → add#0:n | add#1:amount
  =holdings → amount
  =i → max·1 | max#1:n
  =inSum → much
  =lies → add#0:all | add#1:amount
  =mark → mark
  =n → min·4
  =positions → profit | value
  =score → volume
  =secondPrice → left
  =stands → leverage | value
  =stop → stop
  It is worth #, and it makes → value
  It stands at # → trigger
  can’t be read right now. Last at #. → trigger
  for # of it → size
  opens() Number#0 → value
  quote → leverage
  to # → address
ui/glass/stage-deal.tsx
  # whole → value
  =Lead → figure.value | figure
  =StepIs → figure
  =line → sum
  Fees → neg#0:fees
  Funding → funding
  In at → entry
  Open now → many·8 | open
  What it made → sum
  What you asked for → value
  What you can do → stop
  Without an ## → many·8 | bare
  className=<em → figure
  className=<strong → figure.value | figure
  liquidation=<DealChart → liquidation
  more=Now → many·8 | size | value
  not known → funding
  of=<Sign → sign
  open Out so far at Out at → exit
  short Sold for it Bought for it → many·8 | size
ui/glass/stage-forms.tsx
   You set aside. Only your own money# times your own money# . → liq
  # away → pct·1 | way | far
  # for one, or press on the → mark
  # from here → pct·1 | away
  # left · Fill unknown → filled.remaining | filled
  # of → filled
  # times a usual day’s move → toFixed·1 | round#0:days
  .amount → div·floor | div#0:n | div#1:price
  .availableAfter → freeAfter
  .equity → equity
  .exactAfterFree → after.free | after
  .price → price
  .room → room
  .sizeStep → sizeStep
  .sized → size
  .stop → stop
  .value → add#0:value | add#1:amount | value
  .word → brings
  =aside → sub#0:after.marginUsed | sub#0:after | sub#1:before.marginUsed | sub#1:before
  =at → toStep·half-up | toStep#0:mul·half-up | mul#0:from | price | trigger
  =bills → value
  =by → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =from → trigger
  =hasSafeTarget → target
  =head → leverage
  =lever → min#0:most | min#1:leverage
  =liq → liquidation.after | liquidation
  =mark → mark
  =mine → amount
  =mineAt → price
  =name → size
  =near → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =other → gets | gives
  =price → price
  =safeOn → safeMoney
  =safeOrBillsUnread → safeMoney
  =safeSetting → value
  =safeSettingFeed → safeMoney
  =share → sub#0:div·half-up | div#0:price | div#1:mark
  =sizingPx → worst | price
  =start → mul·half-up | mul#0:mark
  =stepped → toStep·half-up | toStep#0:p
  =stopAt → stop.trigger | stop
  =sum → amount | many·8
  =swapSizingPx → worst | price | mark
  =targetAt → target.trigger | target
  =then → after
  =toCent → toStep#0:x | toStep#2:way
  =usual → usual
  =way → sub#0:div·half-up | div#0:p | div#1:from
  Behind() plain#0 → plain#0:words
  Exchange() plain#0 → plain#0:words
  Fee → fee
  Free to use → free | after | before
  From now: → mul·half-up | mul#1:size
  In this trade → margin | after | before
  It cost you # each. → entry
  Liquidation then # → after
  Now # has no → size
  One() plain#0 → plain#0:words
  Target # → wins
  The exchange wants kept → keeps
  The first is from your entry, #. → entry
  This # can’t be read as a price.# → plain#0:words
  TradeForm() useTradeAmount#4 → sizeStep
  Until now # → now
  Until now #, → now.at
  Worth now → value
  You get about → arrives.amount | arrives
  You have → have
  You keep → left
  fired, and #. A new → many·8 | x
  hen closes it by force at The exchange closes it by force at → at | after
  more=<Head → size | leverage
  name=move A big day funding Dear to hold Near liquidation → k | price
  of # filled → size
  of=How far away → x
  of=How much → mul·floor | mul#0:here | mul#1:k | mul#0:have
  onClick=<button → safeQuote | safeBase
  picks=Stop → x
  placeholder=At or below At or above → mark
  stops If it fires, # makes#If it gets there, # makes# – → entry | past
  taking # away# .still → price
  to #. → price
  to=<Away → price
  under=<Big → pct·1 | share
  under=Put into this trade Take out of this trade → most
  under=Worth → size
  under=You sell → gets
  value=Worth → value
  was=Free to use → before.free | before
  was=In this trade → before.margin | before
  worth → worth
  worth=<Could → gives.amount | gives | value
  …No price liquidates it. It is liquidated at . → aside
  …The price is there already, so this goes out at once. → mark
  …You get about , after fees. → brings
  …at → brings
ui/glass/stage-keys.ts
  =brief → toFixed·2 | toFixed·0
ui/glass/stage-lines.ts
  .price → price
  =key → price
ui/glass/stage-lists.tsx
  .d → toFixed·1
  .width → max·0.8
  =OwnDay → v
  =away → exit | entry | daily.away
  =c → everything
  =funded → carry | abs#0:carry
  =list → volume
  =mine → value
  =most → max·1
  =others → from | to
  =sum → v
  =today → value
  =v → value
  =wide → abs#0:n
  At # → did.price | did
  At ## → did.size | did
  AwayIs() cash#0 → put
  Everything() cash#0 → everything | made
  Fee Fee inside it → fee
  Fees → fees
  Funding → funding
  In at → entry | pct·1
  It didn’t happen → plain#0:words
  Its # had promised# → said.amount
  Out at → exit
  Past() cash#0 → toFixed·2
  Price → price
  What it is made of → cents | each
  What we told you → told
  Why() cash#0 → v
  Worth → usd
  You added → deposits
  You can use # → can
  You took out → withdrawals
  Your trades → trading
  a=<Line → value | amount | result | carry.day | carry | made | rest
  b=<Line → pct·1 | share
  className=<span → result | carry | share
  className=<strong → result | made
  d=<path → from
  in 24h, → amount
  more=<Group → amount
  more=<Line → free
  more=Dollars → amount
  move .id → move
  name=<Line → plain#0:words
  of=<Did → effect
  onChange=<input → target.value | target
  onPointerMove=<div → max·0 | max#1:min·1 | min#1:left
  sure .draft → free
  title=<OrderSlip → plain#0:words
  title=<Slip → plain#0:words
  …all costs inside → result
  …in 24h, unknown It is still yours → value
  …not known → plain#0:words | what | plain#0:more
  …unknown It is still yours → today
  …you took out added isn’t in it in all → made
ui/glass/stage-own.tsx
  # days# → pct·1 | v
  # done → filled
  # left · Fill unknown → filled.remaining | filled
  #, not checked → trigger
  .at → price
  .hi → neg#0:lo
  .width → max·0
  8 of 10 ended between # and → pct·1 | low
  : # times a usual day → toFixed·1
  =Together → of
  =at → price | trigger
  =brings → open
  =h → max·6 | abs#0:v
  =hi → high | mul·half-up | mul#0:worth | mul#1:high
  =lies → amount
  =lo → low | mul·half-up | mul#0:worth | mul#1:low
  =most → max·1e-9 | max·1 | abs#0:result
  =now → week | month
  =part → size
  =reach → abs#0:lo | abs#0:hi
  =share → bought.gain
  =sold → sold
  =sum → add#0:x | add#1:y
  =told → usual
  =v → result
  =what → many·4 | size
  =worst → neg#0:hi
  =worth → value
  At a # day → pct·0 | on.level
  Best day, to its high → pct·1 | best.change | best
  Close Share → entry | liquidation | carry.amount | carry | add#0:paid.fees | add#1:paid.funding
  Highest ever → top.price
  How it moves → usual
  In # days# → lo | hi
  Its past → neg#0:carry
  Own() usePart#1 → size
  What # could do → toStep·half-up | toStep#0:worth
  What it is → about
  Worst day, to its low → pct·1 | worst.change | worst
  Your auto-sell at # was reached and it didn’ → failed.stop
  a=# ## buy Buy Sell → at
  a=Its own margin → margin
  a=moveAt a # day# funding When holding gets dear Near liquidat → price
  and # → pct·1 | high
  best worst → result
  best → worst
  bought at → bought.price
  className=<b → share | best | worst
  className=<span → carry.amount | carry | result | neg#0:carry
  className=<strong → closed
  first at # → trigger
  margin=<OwnMargin → margin
  more=Account · Your × → size | value
  name=# ## buy Buy Sell → size
  name=<Tell → carry
  name=Account · Your × → leverage
  of=<Together → sub#0:closed | add#1:result
  stop Target → trigger | brings
  title=# #, #: ## long Long Short → many·4 | size | result
  to=<Away → price
  to=<Left → carry
  to=<Off → trigger
  was reached and it didn’t sell. # → plain#0:failed.words
  was=Best day, to its high → best
  was=Worst day, to its low → worst
  …Close Share → pct·1 | share
  …Leave it Leave these → amount
  …best worst → closed
  …bought at , → amount
  …close Close Make it smaller protect Cover all of it Repair i → plain#0:words
  …on the # you sold, fees inside#for the # you sold: some of i → sold
  …since you bought in 24h → made | share
  …worst → best
ui/glass/stage-parts.tsx
  .onChange → target.value | target
  .onFocus → target
  .value → value
  =at → max·1 | max#1:v
  =end → max·2 | max#1:most
  =step → max·1 | min#0:most
  =take → max·1 | min#0:most | round#0:max·0 | max#1:min·1 | min#1:left
ui/glass/stage-sure.tsx
  #, at ### from now estimated for this order → stop | price | near | reach | reach.price | reach.makes
  #at ## from now, → limit.price | limit | limit.makes | target
  , at # → s
  .price → price
  .size → filled
  .word → makes
  =Later → plain#0:words
  =ends → x
  =figure → earns.amount | set | value
  =filled → size
  =parts → result
  =red → stop
  =set → exits.stop | exits.target | stop | target
  =waiting → left
  =was → before
  =worth → size | price
  At → price
  Dollars in your wallet → dollars
  Dollars → dollars.after | dollars
  Fee inside it → fee
  Fee → fee
  Free to use → free | freeAfter
  Hold to sell # → many·8 | amount
  It sells → many·8 | size
  Lead() plain#0 → plain#0:no | plain#0:x
  Leaves your wallet → many·8 | amount
  Lost() plain#0 → plain#0:words
  Never worse than → worst
  Nothing changed → plain#0:words
  Price you get → price
  Set aside → marginUsed | marginUsedAfter
  Size → many·8 | size
  The whole trade → whole
  Worth → value
  You get about You get → arrives
  You keep → left
  You sold → many·8 | amount
  Your # made, after fees# → result
  Your wallet now after → many·8 | left
  at # → t
  b=<Line → cost
  changed=<Lead → changed
  changed=Sell ## → changed
  className=<span → earns.amount | earned | result
  className=<strong → makes
  coin → plain#0:words
  figure=# sold# → gets
  figure=<Slip → earned | many·8 | size | worth | trigger
  figure=Sell ## → gets
  keep Stop → makes
  keep Target → makes
  name=<Tell → plain#0:words
  open → plain#0:words | result
  protect → equity | equityAfter
  was=<Tell → a | many·8 | have
  was=Dollars → dollars.before | dollars
  words=<Lead → plain#0:words
  words=Sell ## → plain#0:words
  …open → plain#0:words
  …protect → price
ui/glass/stage-taken.tsx
  .from → entry
  .lines → entry | makes | put | target
  .press → put
  .to → target
  =SHARES → pct·1 | x
  =free → needs
  =off → pct·1 | entry
  At the target → makes
  Closed ## → pct·1 | result
  If the # at # fires#If the # fires# → makes
  Share your in → stop
  So your size is # → size
  Target # → makes
  Target → target
  Their #, ##Their ## → stop.price | stop
  Their target, # → target
  Their target, ## Their target → target
  They got in at → entry
  They would be liquidated before that . → plain#0:trouble | plain#0:note
  Wait for # → own.waits
  You got in at → entry
  at # fires → at
  className=<span → result | makes
  is for → part.covers | stop.part | stop
  name=Their #, ##Their ## → stop.price | stop
  of their → part.of | stop.part | stop
  off=<Press → size
  on=How much of what you trade with → share
  onFocus=<input → target
  set=<Small → put
  under=Loss at the ## → value
  value=<Small → stop
  value=Loss at the ## → risk
  …since → pct·1 | moved
ui/glass/stage-told.ts
  # and → pct·1 | low
  # at → size
  # away → pct·1 | room
  # counted → coins
  # has no → size
  # since → abs#0:total
  # times as far → toFixed·1
  #, since → amount
  #×, at → leverage
  #×, worth → leverage
  , # together → v
  , worth # → value
  .amount → add#0:n | add#1:amount | cents
  .booked → booked
  .c → carry
  .change → sub#0:open | sub#1:profit | mul·half-up | sub#0:trigger | sub#1:mark | mul#1:size | neg#0:size
  .fee → fee
  .lines → plug | a | week | month
  =all → amount | value | max#0:from | max#1:from | to | result | change | add#0:trade | add#1:coins
  =at → mul·half-up | mul#0:mark | add#1:move
  =away → daily.away
  =booked → booked
  =both → pct·1 | x | y
  =bought → makes
  =buy → fee
  =closed → sub#0:closed | sub#1:sold | closed
  =costs → plain#0:words
  =da → move
  =dark → value | booked
  =day24 → change24h
  =db → move
  =each → round·6·half-up | round#0:price
  =endedAs → result
  =f → booked
  =far → waits
  =fees → paid.fees
  =funded → paid.funding
  =gain → v
  =has → min·1 | min#0:n
  =last → value.everything | value | coins
  =lines → many·5 | amount | leverage
  =linesOf → funding | fees
  =lose → change
  =lost → change
  =lying → value | amount
  =made → v | digits | abs#0:v
  =mark → mark
  =missing → value
  =move → sub#0:div·half-up | div#0:target | div#1:mark | mul·half-up | mul#0:div·half-up
  =n → lost
  =near → room | liquidation
  =now → safeMoney | plug | a
  =of → profit | from | to | booked
  =open → profit
  =other → plain#0:words | fee
  =out → value | from | to
  =own → sub#0:coins | sub#1:bought
  =paid → fees
  =partial → value
  =past → from | to
  =price → mark
  =rawMark → mark
  =reads → value
  =result → ahead
  =said → value | price
  =same → closed
  =share → v
  =short → from
  =sold → sold
  =span → closed
  =stop → stop
  =sum → amount
  =target → mul·half-up
  =tot → add#0:n | add#1:v
  =total → everything
  =trade → fee
  =u → usual
  =usd → toFixed·2 | plus
  =v → add#0:fees | add#1:funded | value | cents | c.amount | change | move
  =w → round·12·half-up | round#0:move
  =waiting → figure
  =way → abs#0:move | pct·2 | v
  =yours → amount | many·5
  If your buy of # → many·5 | size
  You can use # in trading → free
  You have # in trading. The rest isn → equity
  You own # → many·5 | amount
  Your # → many·5 | amount
  Your trades are worth # times what lies in tradi → round·1·half-up | round#0:div·half-up | div#0:v | div#1:held
  and # → pct·1 | high
  at # → price | trigger | bought.price | k | at
  can lose about # at → abs#0:lost | abs#0:v
  changed() find#0 → move
  comes() many#0 → amount
  comes() pct#0 → top.below
  comes() says#1 → many·5 | pct·0
  comes() usd#0 → value
  couldLose() gain#1 → change
  couldLose() map#0 → change
  days() abs#0 → abs#0:v
  days() usd#0 → cents
  dealIn() plain#0 → plain#0:words
  everMade() endedOf#0 → lost
  everMade() endedOf#2 → closed
  everMade() gain#1 → funding | fees
  everMade() sub#0 → sub#0:openNow
  everMade() sub#1 → sub#1:openBefore
  fired, # → goes
  funding() gain#1 → c.amount
  funding() map#0 → c.amount
  funding() usd#0 → v
  howIs() priced#1 → top.price
  iHave() many#0 → amount
  iHave() price#0 → plug
  iHave() price#1 → a
  iHave() say#0 → many·5
  iHave() says#1 → many·5
  iHave() usd#0 → value | amount | total | last
  in at # → entry
  lastIn() gain#1 → result
  liquidation() pct#0 → room
  liquidation() say#0 → pct·1
  lists() add#1 → add#1:booked
  lists() cmp#0 → leverage
  lists() cmp#1 → leverage
  lists() gain#0 → leverage
  lists() gain#1 → result
  lists() map#0 → value
  lists() priced#1 → price
  lists() says#1 → leverage
  lists() usd#0 → result | value
  market() share#1 → middle
  missed() cash#0 → made
  missed() gain#1 → made | rest
  missed() say#1 → each
  onOne() gain#1 → booked
  onOne() map#0 → booked | carry
  onOne() neg#0 → neg#0:fees | neg#0:funded
  sells # → many·5 | size
  stands # under its highest price → pct·0 | top.below
  toldOf() costs#0 → plug
  toldOf() costs#1 → t
  trades # → booked
  up to # → value
  versus() both#1 → week | month | quarter
  versus() both#2 → week | month | quarter
  versus() pct#0 → usual
  versus() says#1 → pct·1
  whatNeeds() five#1 → short
  whatNeeds() five#2 → short
  whatNext() broughtWords#0 → brings
  whatWould() abs#0 → abs#0:change | abs#0:all
  whatWould() cmp#0 → amount
  whatWould() filter#0 → value
  whatWould() gain#0 → leverage
  whatWould() gain#1 → makes
  whatWould() out#2 → worst
  whatWould() says#0 → leverage
  whyOne() pct#0 → v
  whyOne() say#0 → pct·2
  you # a day, at the rate of no → abs#0:v
  you # so far → abs#0:v
  ×, at # → liquidation
  ×, worth # → value
ui/glass/stage.tsx
  .price → price
  24 hours → lo | hi
  3 months → pct·1 | quarter
  =hi → high24h
  =lo → low24h
  From its top → pct·0 | top.below
  Month → pct·1 | month
  Traded in 24h → volume
  Usual day → pct·1 | usual
  Week → pct·1 | week
  ask=<ReviewSale → ask
  coinIn() asset#0 → ask
ui/glass/sums.tsx
  # before fees → bare
  # min → round#0:takes
  # then# → after
  =Makes → of
  =after → sub#0:before | neg#0:by | add#0:before | add#1:by
  =all → round·0·half-up | round#0:change
  =at → price
  =bare → value
  =before → add#0:n | add#1:amount
  =coins → sub#0:all | sub#1:trades
  =leverage → leverage
  =rest → from | neg#0:amount
  =sum → x | many·5 | cash·0 | v
  =trades → round·0·half-up | round#0:trades
  =unread → change
  =x → ask
  Arrives → arrives
  At worst → worst
  DraftSum() plain#0 → plain#0:words
  Fee → fee
  It brings → earns.amount
  Leaves → amount
  MoneySum() plain#0 → plain#0:problem | plain#0:words
  Price now → many·6 | price
  Size → many·5 | size
  Takes about → takes
  Target # → at
  Whole trade, stopped → whole
  Worth → value
  You get → arrives | gets
  You keep → many·5 | left
  You sell → many·5 | amount
  at # → price
  bare=<Makes → bare.stop | bare | bare.target
  kind limit Your price Price now → price
  moveOf() abs#0 → abs#0:n
  name=<Pair → at | price | reach | reach.price | limit.price | limit
  name=Target ## → at
  of=<Makes → makes
  protect → near | reach.makes | reach | limit.makes | limit
  t=<Pair → makes | bare.stop | bare | near | reach.makes | reach | limit.makes | limit
  t=It brings → earns.amount
  t=Target ## → makes | bare.target | bare
  t=Whole trade, stopped → whole
ui/glass/tiles.tsx
  .at → price
  =at → trigger | price
  =far → abs#0:mark
  =grown → value
  =k → toFixed·1 | toFixed·2
  =key → value
  =listed → value
  =own → max·2
  =t → value
  =v → value
  =w → week
  Chart unavailable Waiting for history → price
  Ten() cash#0 → v
  choose() toPixel#0 → volume
  many=<Waits → many
  …Chart unavailable Waiting for history → change
ui/glass/tone.ts
  () plain#0 → plain#0:now
  .hear → plain#0:now
  .of → plain#0:now
  .plain → plain#0:now
  .set → plain#0:now
  .watch → add#0:f
  =clamp → min#0:b | max#0:a | max#1:v
  =needs → min·1 | min#1:d | max·0.6 | max·0.5 | max#1:lean
  =shadeOf → usd
  =top → round#0:y
  deg) saturate(#) → toFixed·2 | min·1.3 | min#1:lean
  leadPlate() roundRect#4 → round·4
ui/glass/tuner-state.ts
  =watch → add#0:f
ui/glass/tuner.tsx
  =a → min·1
  =at → min#0:i
  =h → max#0:LOW | min#0:HIGH | min#1:of.h
  onChange=<input → target.value | target
  rgba(#, → round#0:min·1 | min#1:v
ui/glass/wake.ts
  =button → target
  =part → round#0:max·0 | max#1:min·1
  =side → left
ui/glass/way-back.ts
  .room → room | s.room
  =back → before
  useGlassStand() go#0 → room
  useGlassStand() useState#0 → room
  useWayBack() useOn#1 → s.room | room
ui/glass/would.ts
  () add#0 → add#0:f
  .bend → mul·half-up | mul#0:total | mul#1:toFixed·12 | mul#0:sold
  .brings → brings | earns.amount
  .leverage → leverage
  .size → size
  .stop → stop.trigger | stop | exits.stop
  .target → target.trigger | target | exits.target
  .total → neg#0:fee
  .value → value | mul·half-up | mul#0:size | mul#1:mark | mul#0:amount | mul#1:price
  =all → value
  =amount → add#0:held | add#1:received | size | add#1:amount | amount
  =by → toFixed·12
  =changed → sub#0:value | sub#1:was
  =gone → amount | fee
  =has → value
  =held → add#1:amount
  =makes → mul·half-up | mul#0:size | sub#0:p | sub#1:mark | sub#0:mark | sub#1:p
  =moved → sub#0:after.equity | sub#0:after | sub#1:before.equity | sub#1:before
  =p → mul·half-up | mul#0:mark | add#1:move
  =price → price | from
  =put → mark
  =received → arrives.amount | arrives | size | value | fee
  =size → add#0:size | add#1:size | sub#0:size | sub#1:size | size
  =sold → neg#0:value
  =total → neg#0:mul·half-up | mul#0:gone | mul#1:price
  =turns → effect
  =value → add#0:was | add#1:mul·half-up | mul#0:received | mul#1:price | mul·half-up | mul#0:size
  =was → add#0:was | add#1:value
  =x → sub#0:a | sub#1:b | mul·half-up | mul#0:changed | mul#1:by | add#0:x | add#1:side | add#1:size | add#1:mark | add#1:stop | add#1:target | add#1:by | sub#0:x | sub#1:side | sub#1:size | sub#1:mark | sub#1:stop.trigger | sub#1:stop | sub#1:target.trigger | sub#1:target | sub#1:by | ask
  ofDraft() neg#0 → neg#0:value
  ofDraft() set#1 → price
  ofDraft() sub#0 → sub#0:after.free | sub#0:after
  ofDraft() sub#1 → sub#1:before.free | sub#1:before
  ofMoney() neg#0 → neg#0:amount
  ofMoney() set#0 → from | to
  ofMoney() set#1 → arrives
  useFreshLeverage() → leverage
  wallet → sub#0:dollars.after | sub#0:dollars | sub#1:dollars.before | sub#1:dollars
ui/night/art.tsx
  onCoins() add#0 → add#0:ear
ui/night/asset.tsx
  =far → far
  Entry → entry
  Forced close · away → forced
  Forced close → room
  Funding until you’re back → hold
  Open P&amp;L → gain
  Open value → value
  Size → size
  Suggested → repair
  check small stop covered → stop
  check → covers
  className=<b → gain | hold
  className=<span → change24h
  long Long Short × → mark | change24h
  long Long Short → leverage
  mark=<Prices → mark
  · away → stop
  …away → toStop
ui/night/before.tsx
  …Checking … → value
  …Last close → last
ui/night/index.tsx
  =level → price
  later=<Picture → from
ui/night/missing.tsx
  Each order closes → each | price
  Repair() → each
  key=<CopyPrice → price
  onFocus=Exit price → target
  price=<CopyPrice → price
ui/night/picture.tsx
  # of → read.have
  , from → from
  =value → end
  =words → price
  Deepest · → low.hour | low | low.value
  Deepest → low.value | low
  Previous Next → hour
  to → from
  …with a forced close → forced
ui/night/prices.tsx
  .at → stop | forced
  .distance → toStop | room
  .x → distance
  =mark → mark
  =place → max·0 | max#1:min·100
  title=<span → at
ui/night/rows.tsx
  , 24 hours #, → change24h
  , distance #, forced close → toStop
  , distance #, hits → room
  , forced close #, distance → forced
  , worth #, open profit or loss → value
  =gain → gain
  =side → leverage
  =stop → stop
  Forced close Not quoted → hold
  Forced close → forced
  Last reading Reading past prices… → mark | change24h | stop | toStop
  Not quoted → room
  Price → price
  Size → size
  className=<span → gain | change24h | hold
  long ↗ ↘ → size | value | entry
  mark=<Prices → mark
  price #, 24 hours → mark
ui/night/say.ts
  =digits → abs#0:amount
  =quantity → num·18
  =size → abs#0:a
  fixed() num#0 → a
  fixed() num#1 → places
  price() min#1 → min#1:max·0
  price() num#0 → amount
  price() num#1 → min·18
  way() pct#0 → a
ui/night/tools.tsx
  onChange=Back at, the time on this computer → target.value | target
  onFocus=Back at, the time on this computer → target
ui/night/verdict.tsx
  =age → max·0
  Open value → all
  Uncovered → bare
  hits → hit
ui/phone-around/arrives.ts
  translate(#px, → left
ui/phone-around/figures.ts
  .result → round#0:open | round#0:lost
  =a → abs#0:cents
  =at → min·1 | min#1:max·0 | max#1:then
  =began → entry | stop | target
  =open → result
  =trades → open
  =way → stop | target
ui/phone-around/guide.ts
  #px → left
  =back → max·0
  =button → target
  =draw → long
  =inert → min·1 | min#1:at
  =kept → min#0:length | min#1:max·0
  =leaves → long
  =over → long
  =quick → abs#0:x | max·1
  =t → min#0:long | min#0:LATE_MS | long
  =turnTo → min·1 | min#1:to
  =wait → long
  Watch the tour<small>#s</small></button></foote → long
  guide() addEventListener#1 → was | target
  guide() reads#0 → today
  translateX(calc(# * (100% + 14px) + → max·1 | max#1:at
ui/phone-around/live.ts
  $# traded → moved.traded | moved
  . That’s # times its usual day. → toFixed·1
  .fell → moved
  .move → move
  .price → mark
  .rose → moved
  =every → max·1
  =four → mark
  =fromNewYork → closed
  =move → pct·2
  =tells → mark
  =traded → volume
ui/phone-around/parts.ts
  "/></svg><i style="top:#%"></i></span> → toFixed·1
  ">#</small></div></div> → move
  ">#</small></p></div> → move
  </b></p><span class="mid">#</span><p class="foot end → up
  </small></div><span class="mid">#</span><div class="end">< → up
  </span><div class="end"><b>#</b><small class=" → price
  </span><p class="foot end"><b>#</b><small class=" → price
  <b>#</b></p><span class="mid" → plain#0:name
  <div class="pa-row" data-id="#"> → plain#0:id
  <div class="tile" data-id="#"><p> → plain#0:id
  <div><b>#</b><small> → plain#0:name
  <img src="#" alt="" draggable="false → plain#0:url
  =way → toFixed·2
ui/phone-around/scenes.ts
  " style="top:#%"><i></i><span> → toFixed·2
  " width="3.300" height="#" rx=".4"/><rect stroke=" → toFixed·2 | max·0.6
  " width="3.300" height="#"/></g> → toFixed·2
  " y="#" width="3.300" height=" → toFixed·2
  "/></svg><i style="top:#%"></i></div><div class=" → toFixed·1
  #×</small></div><div class → lever
  %"><i></i><u>#</u></div> → price·1 | STOP_FIRST
  </span><span>#</span></small></div><div → target | digits
  <div class="level was" style="top:#%"><i></i><u> → toFixed·2
  <u>#</u></b></div> → price·1 | at
  =answers → toFixed·2
  =candles → max#0:open | max#1:close | min#0:open | min#1:close | toFixed·2
  =cut → min·1 | min#1:max·0 | max#1:v
  =lines → price | move
  =worth → worth
  ></i><em></em><u></u></div><small><span>#</span><span> → stop | digits
  Ask about your whole account .begins → all | trades | coins | style.left | open | toFixed·2 | makes
  Decide what you can lose .begins → toFixed·2 | price·1 | pulled | size | loss | gain
  V#"/><rect stroke="none" x= → toFixed·2
  s"><span>Loss at the auto-sell</span><b>#</b></div><div><span>Size → dollars·10000
  s="scale"><div class="track" style="--a:#%"><i></i><em></em><u></u → toFixed·2
  sum # → open
  translateY(#%) → toFixed·2
ui/phone/add.tsx
  =own → from | to
  =ways → from
  Takes about → takes
  b=From your wallet to trading → most
  warn=<Row → needs
ui/phone/came.ts
  =at → from | to
  =from → max#0:EDGE
  =said → amount
ui/phone/candles.tsx
  .v → price
  .x → left
  =a → max#0:o | max#1:c
  =body → max·2 | max#1:min·11
  =by → max·1
  =count → min#0:want | min#1:length
  =current → min#0:now | max#0:now | price | max·3 | max#0:px | min·1.5 | round·4 | grip.left | round·5
  =i → max·0
  =lines → out
  =low → min·26
  =most → max·1e-9
  =move → toFixed·8
  =off → min·0.99
  =pitch → max#0:count
  =px → max·1
  =s → out
  =tall → min·21 | min#1:max·1
  =v → min·64 | mark
  =z → min#0:o | min#1:c
ui/phone/coin.tsx
  # a day → neg#0:carry
  # a day# – → neg#0:carry
  #, not checked → trigger
  #× usual → toFixed·1
  3 months → pct·1 | quarter
  =HIGH → round#0:max·220 | max#1:min·300
  =at → round#0:max·0 | max#1:min·1 | min#1:mark
  =coinOf → stop.trigger | stop
  =day → change24h
  =end → trigger
  =hi → high24h
  =inTrading → amount
  =lo → low24h
  =mine → stop.trigger | stop | size
  =part → size
  =wallet → amount
  From its top → pct·0 | top.below
  Month → pct·1 | month
  PhoneCoin() usePart#1 → week | month | quarter | closed | volume | usual | range.low | range.high
  Traded → volume
  Usual day → pct·1 | usual
  Week → pct·1 | week
  className=<small → share
  first at # → trigger
  long Long Short × → pct·1 | share | stop | target
  long Long Short → leverage
  unknown No price right now → lo | hi
  …Leave it Leave these → amount
  …close Close Make it smaller protect Cover it Repair it → plain#0:words
ui/phone/deal.tsx
  =HIGH → round#0:max·210 | max#1:min·290
  Cover it sure main → stop
  This trade → figure.value | figure | sum | value
  Without an ## → many·8 | bare
  b=Now → many·8 | size
  className=<b → figure.value | figure | value
  liquidation=<DealChart → liquidation
ui/phone/dock-first.tsx
  =ask → rest
  =coin → value
  =quote → mark
  =trade → value
ui/phone/dock-line.ts
  .opened → open
  .watch → add#0:f
ui/phone/dock.tsx
  =t → near
  Dock() addEventListener#1 → near
  Dock() removeEventListener#1 → near
  onChange=Search or say what to do → target.value | target
  onPointerDown=<label → near
ui/phone/finds.tsx
  .asks → open
  .k → room
  .open → open
  =at → max·0 | max#1:first
  =form → open
  =id → value
  =waits → late.waits
  =watch → add#0:f
  =words → open
  Finds() plain#0 → plain#0:x
  move=<WhatSum → move
  of=<Face → ask
  title=<Answer → plain#0:title
  …market → plain#0:title
ui/phone/finger.tsx
  # since → pct·1 | by
  =at → left
  =held → left
  =i → max·0
  =mine → price
  =price → price
  =pull → toFixed·8
  =run → max·0
  =v → price
  USDC $ → price
  px,#px,0) → max·14
  translate(#px, → max·0
  translate3d(#px, → max·10
ui/phone/forms.tsx
  # USDC available in → most
  # USDC → most
  # away → pct·1 | far
  # fired# → many·8 | x
  # liquidation moves to# → risk.before | risk | risk.after
  # minutes → round#0:takes
  # of → many·8 | size
  # or more at its liquidati → end
  # or more → end
  # seconds → takes
  # until now# → size
  # → # No price → at
  .availableAfter → freeAfter
  .equity → equity
  .exactAfterFree → after.free | after
  .room → room
  .shares → pct·1 | x
  .sizeStep → sizeStep
  .sized → size
  .stop → stop
  .value → add#0:value | add#1:adds | value
  =Say → plain#0:words
  =adds → mul·floor | mul#0:mul·floor | mul#0:free | mul#1:share | mul#1:lever
  =all → value
  =amount → cut#0:mul·floor | mul#0:have | mul#1:share | round·2·floor | round#0:mul·floor | mul#0:most
  =amountIs → round·2·floor | round#0:mul·floor | mul#0:most | mul#1:share | mul·floor
  =automatic → value
  =away → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =bills → value
  =far → pct·1 | sub#0:div·half-up | div#0:price | div#1:mark
  =froms → from
  =give → round·2·floor | round#0:mul·floor | mul#0:base | mul#1:share | mul·floor
  =hasSafeTarget → target
  =lever → leverage
  =loss → filled.ifStop | filled | ifStop | ownIfStop
  =m → risk
  =mark → mark
  =mine → amount
  =nextVal → safeQuote | safeBase
  =part → min#0:div·ceil | div#0:typed | div#1:size
  =picked → value
  =safeDip → safeMoney
  =safeOn → safeMoney
  =safeOrBillsUnread → safeMoney
  =safeSetting → value
  =safeSettingFeed → safeMoney
  =sizingPx → worst | price
  =stop → stop
  =stopAt → stop.trigger | stop
  =stuck → plain#0:words
  =sub → leverage
  =sum → amount | many·8 | x
  =swapSizingPx → worst | price
  =t → target.value | target
  =targetAt → target.trigger | target
  =terms → value.leverage | value
  =then → after
  =usual → equity
  =value → trigger
  =way → from | to
  =ways → to | most
  All it costs, fees included → cost
  Arrives → arrives
  At #. It is being saved and d → price
  At the target, ## Target → t
  Dollars in your wallet → dollars.before | dollars | dollars.after
  Fee → fee
  Free to use after → after.free | after
  Free to use → before.free | before | after.free | after
  If it fires, # makes# If it gets there, you make → brings
  In this trade → before.margin | before | after.margin | after
  It brings, fees included → earns.amount
  Liquidation of all of it Liquidation → liquidation.after | liquidation
  Liquidation then Liquidation → now.at
  On a day of # → pct·0 | on.level
  Price of one Price of one, on average → price
  Price of one → price
  Price you get → price
  ShiftForm() useKnown#0 → safeMoney
  Size → size | value
  The exchange wants kept → keeps
  TradeForm() String#0 → lever
  TradeForm() useState#0 → stop | target
  TradeForm() useTradeAmount#2 → amount
  TradeForm() useTradeAmount#4 → sizeStep
  TradeForm() useTradeAmount#5 → risk
  What is left, at its stop # → exits.stop
  Worth → value
  You get You get about → gets
  You get about → gets
  You get about, after fees → arrives.amount | arrives
  You keep → many·8 | left | have
  You pay at most You get at least → worst
  Your # until now# Your target until now → now
  all # → many·8 | size
  all of # can go → all
  answer=<GoBar → earns.amount | s | t | plain#0:words | gets | plain#0:problem | brings | after | arrives | many·8
  at=<LossLine → stopAt
  className=<i → earns.amount
  className=<span → earns.amount
  cost=<LossLine → round·2·ceil | abs#0:loss
  have=Amount → most
  have=Close → size
  have=You sell → have
  means=Amount → amount
  means=Close → size
  means=Loss at the ## Worth → risk | value
  means=You pay You sell → gives
  means=You sell → many·8 | amount
  never once# times# → price
  noneIf the # fires, ##Without an #, at its liquidation#Witho → s
  note=<GoBar → many·8 | have | most
  of # → many·8 | size
  of=<Chips → x | abs#0:x
  onBlur=<input → left
  onChange=<input → target.value | target
  onClick=<button → safeQuote
  open, #× → leverage
  says=<Finger → many·5 | size | s | t | brings
  size=<LossLine → many·8 | size
  stops – → past
  sub=#: # fired# known## has no ## Your # of ## Move the target k → many·6 | size | leverage
  sub=Close # ## → size
  to #. → price
  to=<Away → price
  value=<input → value
  worth → worth
  wrong=Amount → plain#0:words
  wrong=Close → plain#0:words
  wrong=Loss at the ## Worth → plain#0:words
  wrong=Put into this trade Take out of this trade → plain#0:words
  wrong=You pay You sell → plain#0:words
  wrong=You sell → plain#0:problem
  …# seconds## minutes# → neg#0:amount | arrives | before | after
ui/phone/home.tsx
  .b → worth
  .d → did
  .on → open
  =a → openProfit
  =all → amount | day | change24h
  =amount → add#0:account.openProfit
  =answer → rest
  =before → rest
  =coins → amount
  =confirmMost → most
  =day → add#0:a | add#1:b
  =gone → size
  =had → amount | add#0:a | add#1:b
  =ids → size | percent
  =made → add#0:a | add#1:b
  =may → target
  =mine → day
  =more → cash
  =p → leverage | size | value | pct·1 | share | stop.trigger | stop | stop.covers
  =projected → result
  =rest → needs
  =start → volume
  =sum → add#0:a | add#1:b | v
  =trades → size | value
  =trim → v | plus
  =useLines → amount
  =v → made
  =wideOf → min·124 | min#1:max·64 | max#0:value | max#1:leverage
  =worth → add#0:a | add#1:b
  =worthOf → value
  =worthSaid → v
  OneLinePhoneNeed() → takes
  Since you left, # ago# In the last 24 hours → each
  Sum() cash#0 → result.profit | result | amount | openProfit
  b=<Line → value | worth | add#0:worth | add#1:more | profit | pct·1 | share
  className=<span → change | change24h | result.profit | result | openProfit | share | profit | brings
  d=<Line → change | change24h | pct·1 | share | brings
  lever=<Then → leverage
  mid=<Line → price | made
  mid=All your coins Other coins → rest
  more=<Title → from | made
  name=<Line → leverage | plain#0:words
  of=<At → where
  onChange=6-digit verification code → target.value | target
  out=<Me → out
  projected=<Track → price
  sub=<Line → many·5 | amount | had | value | price
  tone=<Small → change24h
  translate3d(#px,0,0) → min·0 | min#1:to
  was=<Then → value
  …day → far
ui/phone/index.tsx
  .have → have
  .part → part
  .room → room
  =at → out
  =current → part
  =even → have
  =gone → out
  =keep → out | max·0
  =live → out
  =low → out
  =pop → have | part | room
  =room → room
  =s → out
  =who → value
  =y → max·0 | min#0:most | min#1:top
  Phone() filter#0 → out
  Phone() useEffect#0 → have
  Phone() useState#0 → room | part
  top=<SheetIs → out
ui/phone/lens.tsx
  () addEventListener#1 → lost
  =draw → min#0:edge
  =height → max#0:height | max#1:H
  =oldest → value
  =th → max·8
  =tw → max·8
  =until → max#0:until
  =up → max·0 | max#1:min·1
  =width → max#0:width | max#1:W
  Lens() add#0 → add#0:told
ui/phone/liquid.ts
  #px → high
  () packTint#1 → to
  () set#0 → to
  () uniform1f#1 → max·1
  () uniform3f#2 → high
  () uniform3f#3 → long
  () uniform4f#4 → high
  () → lost | last | high | long
  =H → round#0:high
  =dt → max·0 | max#1:min·80 | min#1:gap
  =gap → last
  =h → max·2
  =k → min#0:FINE
  =list → high
  =moved → high
  =near → min#0:room
  =px → min·1
  =sh → max·2
  =sw → max·2
  =top → min#0:end
  =turns → to
  =w → max·2
ui/phone/often.ts
  # or more → pct·1 | sub#0:div·half-up | div#0:stop | div#1:from
ui/phone/opens.ts
  .see → round#0:seen
  =by → max·0 | min#0:over | round#0:pan
  =down → max·0
  =fills → amount
  =from → min#0:at
  =keep → out
  =limit → max·0 | min#0:length
  =onOpen → add#0:f
  =refused → out.result | out
  =tallest → max#0:tallest | max#1:full
  =unsettled → out.result | out
  =watch → add#0:f
  inSight() max#0 → max#0:offsetTop
  sale:# → ask
ui/phone/pin.tsx
  =all → everything
  Back to the top → share
ui/phone/place.ts
  twice() add#0 → add#0:name
ui/phone/pool.tsx
  =R → min#0:r
  =current → max#0:current
  =of → effect
  =own → needs
  =spot → left
  Pane() add#0 → add#0:current
  movers() add#0 → add#0:target
ui/phone/roll.tsx
  =k → mark
  =p → value
  text=### USDC $ … → p
ui/phone/room-activity.tsx
  # fee → fee
  =all → made
  =best → booked
  =figure → cents
  =flat → result
  =h → abs#0:v
  =kept → value
  =lost → lost
  =low → min·0 | min#0:booked
  =read → max·0 | min#1:left
  =sub → many·5
  =sum → cents
  =top → max·0 | max#0:booked
  =v → booked
  =worst → booked
  What each day brought → cents
  amount=<Made → amount
  figure=Made by your trades since ###, until ## Made by your trades → figure
  more=<Title → sum
ui/phone/room-markets.tsx
  =change → move
  =choices → volume
  =today → move
  Median move → pct·1 | middle
  d=<Line → far
  …traded → traded
ui/phone/room-money.tsx
  # arrives ( → moveOffer.arrives
  .amount → amount
  =allShortfallInTrading → covered | outsideSafe | shortfall
  =bills → value
  =blank → size | value | amount
  =configured → target
  =going → needs
  =held → amount
  =inTransitPos → inTransitToSafe
  =openSafeEdit → target | suggestedFromBills
  =ready → amount
  =safeEnabled → safeMoney
  =safeLine → safeMoney
  =safeStatus → value
  =safeStatusState → safeMoney
  =saveError → safeMoney
  =saveSafe → safeMoney
  =showTradingNote → covered | outsideSafe
  =tradingDollars → inTrading | equity
  =unsaid → amount
  =waits → needs
  =whole → round·0·floor | round#0:amount | round·0·ceil
  Can leave now → v | amount
  MoneyRoom() cash#0 → amount
  Move → moveOffer.amount
  PhoneBillAmount() cash#0 → amount
  amount=<PhoneBillAmount → amount
  amount=<PhoneSafeFigure → target | shortfall | outsideSafe | inTransitToSafe
  arrives (# USDC fee). → moveOffer.fee
  b=<Line → value
  onChange=<input → target.value | target
  onClick=<button → safeMoney
  repeat(#,minmax(0,1fr)) → max·4 | max#1:min·4 | min#1:length
ui/phone/scrub.tsx
  , and # added → added
  .amount → amount
  .change → change
  .move → min#0:REACH
  .t → max·0 | max#1:x
  .width → max·0 | max#1:ahead
  =L → max·0
  =X → max·0
  =a → change
  =asked → total
  =at → move | change
  =b → change
  =change → change | move
  =coins → amount
  =cur → move
  =dotY → answer.change | result | move
  =ends → move
  =far → max·1 | abs#0:change
  =figure → add#0:all | add#1:would | all | dollars·0 | was
  =flat → change
  =labelOf → move
  =leans → abs#0:change
  =least → max·1
  =m_ → left
  =mid_ → max#1:X
  =more → toFixed·1 | did
  =part → everything
  =said → dollars·0 | v
  =seeing → max·1
  =t → did
  =under → move
  =unsaid → profit
  =v → change | trigger | mark
  =would → total
  =xOf → max·0 | move
  Gains() cash#0 → t
  Gains() pct#0 → share
  Scrub() dollars#0 → v
  Scrub() fillText#0 → dollars·0
  Scrub() min#1 → min#1:mid_
  Scrub() useOn#1 → stop | target
  Words() useAt#0 → made | added
  className=<b → share
  if# → round#0:move
  now → all
ui/phone/sheet.tsx
  .amount → amount
  .left → left
  .nx → left | t.left
  .opacity → toFixed·3
  .out → out
  .p → max·0
  .share → share
  .x → left
  =current → out
  =fly → max·0 | max#0:v
  =glass → toFixed·3 | min·1
  =on → out
  =out → current.out | min·340
  =place → max·0 | max#1:min·1
  =pushed → abs#0:dy
  =rest_ → toFixed·3
  =seen → max·0 | max#1:min·1 | max#1:k
  =target → target
  =was → out
  =x0 → min·8 | abs#0:dx
  =y0 → min·8 | abs#0:dy
  SheetIs() fly#0 → current.out | out
  SheetIs() useLayoutEffect#1 → out
  ask=<PhoneSureSell → ask
  beside=<PhoneSure → beside
  from=<ShiftForm → from
  px) scale(#) → toFixed·4
  px,#px) scale( → toFixed·2
  px,0) scale(#) → toFixed·4
  to=<SendForm → to
  to=<ShiftForm → to
  translate(#px, → toFixed·2
  translate(#px,0) scale( → toFixed·2
  translate3d(#px,0,0) → toFixed·2
  translate3d(0,#px,0) → toFixed·2
ui/phone/slide.ts
  0 #px → toFixed·2
  =f → max·0 | max#1:min·1
  =give → abs#0:x
  =k → max·120
  =t → max·0 | max#1:min·1 | min#1:x | min#0:ms
  =v_ → max#0:v | min#0:v
ui/phone/sure.tsx
  # minutes → round#0:takes
  # seconds → takes
  =ends → x
  =go → preview.value | safeMoney | move
  =m → risk
  =pairs → from | neg#0:amount | to | arrives
  =red → stop
  =safeDip → safeMoney
  =safeOn → safeMoney
  =sum → x | many·8
  =typed → x
  =was → before
  =who → to
  BeforeAfter() cash#0 → a
  Free to use → free | freeAfter
  Hold to sell # → many·8 | amount
  Hold to send # → amount
  Move from trading first → amount
  Move → amount
  Reading the price… → changed
  Set aside → marginUsed | marginUsedAfter
  Target at # → at
  Transfer() useKnown#0 → safeMoney
  What happens then → plain#0:x
  Your wallet now after → dollars.before | dollars | dollars.after | many·8 | have | left
  cancel protect spot → value
  cancel spot → stop | other | other.price | other.makes | reach | reach.price | reach.makes | whole | at | makes | limit.price | limit | limit.makes | target | equity | equityAfter
  className=<span → earns.amount | makes | stop | other.makes | other | reach.makes | reach | whole | limit.makes | limit | target
  its way, no second press needed Look once, then hold to sell → plain#0:bad | plain#0:no | plain#0:words
  its way, no second press needed Look once, then hold to send → plain#0:words | to | changed | amount
  move .id → move
  onChange=<input → target.value | target
  onClick=<button → move
  protect cancel → price
  protect change order → worst
  protect → earns.amount | fee | arrives | at | makes
  read#Look once, then hold to send# Not set yet. → plain#0:no | plain#0:words | changed
  send → to
  …Your wallet now after → many·8 | amount | price | value | fee | gets
  …protect cancel → many·8 | size
  …send → amount | arrives | before | after | risk.before | risk | risk.after
ui/phone/taken.tsx
  .price → entry | target
  =SHARES → pct·1 | x
  =off → pct·1 | entry
  =often → mark
  =way → share
  At the target → makes
  Closed ## → pct·1 | result
  If the # at # fires#If the # fires# → makes
  So your size is → size | value
  Target → target
  Their #, ##Their ## → stop.price | stop
  Their target, # → target
  Their target, ## Their target → target
  They got in at → entry
  They would be liquidated before that . → plain#0:trouble | plain#0:note
  Wait for # → own.waits
  You got in at → entry
  answer=<GoBar → plain#0:trouble | size | value
  at # fires → at
  className=<span → result | makes
  is for → part.covers | stop.part | stop
  mark=<End → mark
  means=Loss at the ## → risk
  name=Their #, ##Their ## → stop.price | stop
  of their → part.of | stop.part | stop
  off=<GoBar → size
  share=Loss at the ## → share
  text=<End → stop
  value=<End → stop
  …Not how much, not what it made, and not who you are. Whoever → stop
  …since → pct·1 | moved
ui/phone/ten/ask.tsx
  # at ## the market → earns.amount
  # at ### at a price# → ifStop
  =at → sub#0:mark | sub#1:far | add#0:mark | add#1:far
  =end → liquidation
  =even → toStep#0:at | toStep#1:nudge | toStep#2:way
  =far → max#0:mul·ceil | sub#0:top | sub#1:low | max#1:mul·ceil | mul#0:mark | add#0:edge | add#1:step | sub#0:edge | sub#1:step | toStep#1:step
  =finest → mark
  =low → min#0:v | min#1:lowPrice
  =m → value
  =mark → markPrice
  =move → min#0:to | max#0:from | max#1:to | min#0:from | min#1:to
  =near → sub#0:mark | sub#1:step | add#0:mark | add#1:step | toStep#1:step
  =nudge → div·ceil | div#0:room
  =r → value
  =room → max#0:mark | max#1:edge | min#0:mark | min#1:edge
  =size → size
  =step → div·ceil | div#0:room
  =to → sub#0:at | sub#1:nudge | add#0:at | add#1:nudge
  =top → max#0:v | max#1:highPrice
  Entry → entryPrice
  Liquidation → pct·1 | room
  Open P&amp;L → profit
  Then # ## short long → fee
  Then # → size
  Where does the stop stand? → ifStop
  at # → price
  className=<b → ifStop
  className=<dd → profit
  className=<em → earns.amount | ifStop
ui/phone/ten/carry.ts
  =by → max#1:min·500
  translateY(#px) → toFixed·1
ui/phone/ten/hour.tsx
  .c → closePrice
  .h → highPrice | max#0:o | max#1:at
  .l → lowPrice | min#0:o | min#1:at
  .o → openPrice
  .says → entryPrice | liquidationPrice
  =all → to
  =at → mark | max#0:at
  =body → max·2
  =clash → abs#0:price
  =end → liquidationPrice
  =entry → entryPrice
  =foot → min#0:o | min#1:c
  =high → max#0:o | max#1:c
  =moved → price
  =next → min#0:to | max#0:from | max#1:to | min#0:from | min#1:to | add#0:at | add#1:step | sub#0:at | sub#1:step
  =now → min#0:right
  =price → mark | markPrice
  Entry → price
  aria-valuemax=Stop price → max#0:from | max#1:to
  aria-valuemin=Stop price → min#0:from | min#1:to
  height=<rect → max·1 | max·1.5
  translateY(#px) → toFixed·1
  y1=<line → price
  y2=<line → price
  y=<text → price
ui/phone/ten/offer.tsx
  =hour → value
  Open P&amp;L → hour.openProfit | hour
  className=<b → hour.openProfit | hour
  of=<Hour → hour
  onClick=<button → hour
  press=<Pane → hour
  · Recorded prices → hour
  …, no → position.size
  …again → hour
  …· Recorded prices → hour
ui/phone/ten/outcome.tsx
  Both outcomes → holds | made
  className=<small → made
ui/phone/ten/room.tsx
  .result → value
  =gaps → it.result
  =hour → value
  result=<OutcomeView → it.result
ui/phone/there.tsx
  , at worst # → worst
  .leverage → min#1:FIRST_LEVER
  .says → all.makes | half.makes | many·5 | fresh.size | risk | mul·half-up | mul#0:risk | price
  .watch → add#0:f
  .worth → add#0:all | add#1:change
  =all → everything
  =coins → amount | waits | price
  =has → add#0:n | add#1:amount
  =held → value
  =mark → mark
  =move → sub#0:div·half-up | div#0:price | div#1:mark
  =room → div·half-up | sub#0:at | sub#1:liquidation | div#1:at
  =stop → toStep·half-up | toStep#0:price
  At → main | at | move
  Everything you’d have – → change
  Everything you’d have → worth
  If you’re wrong there, of what you trade with → risk | mul·half-up | mul#0:risk
  If you’re wrong there, → pct·0 | FIRST_RISK
  Liquidated on the way, at #. This is the least it co → price | liquidation
  Says() cash#0 → there.change | there | worth
  Says() many#0 → fresh.size
  Says() pct#0 → move
  Says() → many·5 | pct·1
  So your is → many·6 | fresh.size | fresh.value
  To liquidation from there → pct·1 | room
  With a stop there, your waiting long buys sells add . → plain#0:words
  Your # #, from now#The # you’d buy on the way# → coins
  Your # → many·5 | has
  Your , since you got in → own
  Your buy of # → many·5 | size
  add → does.more
  and the exchange closes it by force at #. This is the least it co → price
  at # fills on the way. → price | main
  at # sells → main | price
  className=<b → there.change | there | change
  className=<i → move | all.makes | half.makes
  closes it on the way, at #. → stop.trigger | stop | target.trigger | target
  key=<p → price
  sells # → many·5 | size
  trade .stop → stop
ui/phone/touch.ts
  =b → target
ui/phone/unusual.ts
  #× a usual day → toFixed·1
  =dayMove → move
  =saysOf → volume | toFixed·1
ui/replay/charts.tsx
  .y → equity
  =abs → abs#0:v
  =allVals → equity
  =areaD → toFixed·1 | equity
  =bot → min#0:o | min#1:cl
  =bw → max·3.5 | max·3
  =cl → closePrice
  =clamped → max·0 | min#0:stepIndex | min#1:max·0
  =clearOf → max·9
  =count → min#0:length | min#1:length
  =diff → equity
  =h → max#0:least | round#0:height
  =hi → openPrice
  =hiP → highPrice
  =labelYA → max#0:minLabelY | min#0:maxLabelY | min#1:labelYA
  =labelYB → max#0:minLabelY | min#0:maxLabelY | min#1:labelYB
  =lo → max#0:padVal | max#1:max·12 | openPrice
  =loP → lowPrice
  =markNum → closePrice
  =o → openPrice
  =padP → max#1:max·0.0001
  =padVal → max#1:max·5 | abs#0:startEq
  =pathA → toFixed·1 | equity
  =pathB → toFixed·1 | equity
  =ph → max·50
  =pw → max·60
  =rough → max·1
  =slotW → max·1 | max#1:totalSlots | max#1:length
  =span → max·0.000001
  =spanMs → max·1
  =startEq → equity
  =there → equity
  =top → max#0:o | max#1:cl
  =totalSlots → max·10 | max#1:length
  =w → max·120 | round#0:width
  =xOf → max·0 | max#1:min·1
  =yA → equity
  =yB → equity
  DualRaceChart() max#0 → max#0:labelYA
  DualRaceChart() max#1 → max#1:labelYB
  DualRaceChart() min#0 → min#0:labelYA
  DualRaceChart() min#1 → min#1:labelYB
  Equity comparison across ten minutes → equity
  Est. liq # · → liquidationPrice
  MiniCandleChart() toPixel#0 → highPrice | lowPrice
  T0CandleChart() toPixel#0 → highPrice | lowPrice
  compactAxisUsd() round#0 → round#0:abs
  compactAxisUsd() → toFixed·2 | toFixed·1
  compactPrice() round#0 → round#0:v
  compactPrice() → toFixed·2 | toFixed·3 | toFixed·5
  height=<rect → max·2
  transform=<g → toFixed·1
  translate(#, → toFixed·1
  width=<rect → max·0
  y1=<line → min#0:yA | min#1:yB | highPrice
  y2=<line → max#0:yA | max#1:yB | lowPrice
ui/replay/format.ts
  # of → amount
  =mag → abs#0:r
  =r → round·half-up | round#0:value | round#1:decimals | round·2·half-up
  =within → max#0:top | min#0:to | min#1:y
  at # → price | stopPrice | targetPrice
  compactSignedUsd() div#0 → div#0:mag
  compactSignedUsd() fixedDec#0 → div·half-up
  decisionGerund() quantity#0 → size
  decisionLabel() quantity#0 → size
  decisionLabel() usd#0 → amount
  decisionLabel() → leverage
  stop at # → stopPrice
  target at # → targetPrice
  to #× → leverage
ui/replay/happened.tsx
  # # # at ## .fee → fee
  .fee → fee
  .price → price
  .size → size
  .words → size
  =both → changed
  =equity → equity | min#0:step | startEquity
  =fee → add#0:fee | add#1:fee
  =left → min#0:step | size
  =made → sub#1:startEquity
  =size → add#0:size | add#1:size
  What happened Estimated fills → fee | equity
  at # → price
  did() → size | fee
  holds() quantity#0 → size
ui/replay/index.tsx
  .address → from | made
  .book → from
  .copiedAt → made
  .endMs → value
  .startMs → value
  .traderChangeBeforeFunding → value.traderChangeBeforeFunding | value
  =accountTarget → unknown
  =activeStop → triggerPrice
  =it → value
  =loadFromAddress → value
  =loadScenario → value
  =now → value
  =ownOwner → value
  =run → value
  =runDecision → value
  =v → target.value | target
  =waitingForOwn → unknown
  =walletUsed → value
  Entry / Mark → entryPrice | markPrice
  Open P&amp;L → unrealisedPnl
  Open positions → unrealisedPnl
  ReplayRoom() rememberReplay#0 → value
  ReplayRoom() rememberReplay#1 → value
  ReplayRoom() setError#0 → value
  ReplayRoom() setOwnAccount#0 → value
  ReplayRoom() setResult#0 → result
  ReplayRoom() setScenario#0 → value
  ReplayRoom() setSelectedSymbol#0 → value
  ReplayRoom() setSummaries#0 → value
  ReplayRoom() useState#0 → result
  Stop → triggerPrice
  className=<span → unrealisedPnl
  long Long Short → size | leverage
  markPrice=<T0CandleChart → markPrice
  rp-pair-val # → unrealisedPnl
ui/replay/mobile-ticket.tsx
  =accepted → toStep#0:cleaned | toStep#1:step
  =existingStops → triggerPrice
  =fee → div·ceil | div#0:mul·ceil | mul#0:notional | add#0:takerFeeBps | add#1:platformFeeBps
  =lev → min·10 | min#1:maxLeverage
  =needed → add#0:div·ceil | div#0:notional | add#1:fee
  =notional → mul·ceil | mul#0:sz | mul#1:quote
  =quote → ask | bid
  =size → size | toStep·floor | toStep#0:mul·floor | mul#0:size | toStep#1:lotSize
  =sz → toStep·floor | toStep#0:div·floor | div#0:cleaned | div#1:quote | toStep#1:lotSize
  =wrongSide → markPrice
  Add # margin to → cleaned
  Add margin in dollars (free: → free
  Adds cash from the # available and keeps the → free
  Close → size
  Closes # → size
  MobileTicket() div#0 → div#0:free
  MobileTicket() mul#0 → mul#0:free
  MobileTicket() toStep#0 → toStep#0:div·floor | toStep#0:mul·floor
  MobileTicket() useState#0 → toStep·floor
  Moves the standing # stop on the → triggerPrice | tickSize
  Needs # free cash (margin + fee) → needed
  Only # is free to add at this m → free
  Opens a # → notional
  Order value in dollars (free cash: → free
  Protects the # → size
  Removes the standing # stop on your → triggerPrice | tickSize
  Standing stop at this minute: → triggerPrice | tickSize
  Standing stops at this minute: → triggerPrice | tickSize
  Stop must be above #. → markPrice | tickSize
  Stop must be below #. → markPrice | tickSize
  at #. → bid | ask | tickSize
  available and keeps the full # → size
  free cash (margin + fee); # is free at this minute. → free
  long below above → markPrice | tickSize
  of # while the other version → tickSize | bid | ask
  onChange=<input → target.value | target
  standing stops on the # → size
  standing stops on your # → size
  stop at # → triggerPrice | tickSize
  stop on the # → size
  stop on your # → size
ui/replay/outcome.tsx
  # vs → changed.endEquity | changed
  , # away. → abs#0:distance
  .a → add#1:a | equityA
  .b → add#1:b | equityB
  .cents → add#0:cents | add#1:cents
  .holds → baseline.endEquity | equityA | changed.endEquity | changed | equityB
  .label → price
  .made → startEquity | changeA | changeB
  .pnl → realisedPnl
  .price → price
  .size → size
  .word → price
  .words → size
  =at → toFixed·2
  =c → round·2·half-up | round#0:difference | round#0:made
  =changedGerund → changed
  =changedName → changed
  =distance → sub#0:extreme | sub#1:stopPrice
  =dt → max·0
  =ends → liquidationPrice
  =extreme → markPrice
  =fees → add#0:sum | add#1:fee
  =fill → price
  =gross → add#0:sum | add#1:realisedPnl
  =heroSplit → heroDiff
  =heroTone → heroDiff
  =line → changed
  =made → sub#1:difference
  =mag → abs#0:difference
  =markNext → markPrice
  =markNow → markPrice
  =minuteNum → min·10
  =minutes → markPrice
  =next → min#0:DURATION_MS
  =nonZeroDiff → diff
  =phoneRaceMarkets → diff
  =pnl → add#0:pnl | add#1:realisedPnl | realisedPnl
  =price → markPrice
  =progress → min·1
  =racing → heroDiff
  =referenceLine → changed
  =scrub → toFixed·1
  =size → add#0:size | add#1:size
  =sum → abs#0:made
  =totalSteps → max·1 | min#0:frames.length | min#1:frames.length | min#1:changed
  =toward → round·half-up | add#0:from | add#1:mul·half-up | sub#0:to | sub#1:from | mul#1:toFixed·4 | round#1:figures
  Decided() → cents
  Difference → cents
  Fees .value → feesDiff
  Funding .value → fundingDiff
  Liquidation .value → liquidationDiff
  Market rounding: → diff
  Markets moving → diff
  Markets that mattered → diff
  Realized · Rebate Fees · Rounding ## · After fees → realisedPnl
  Realized → gross
  Rebate Fees → sub#1:paid
  Rounding .value → rounding
  Rounding Each market rounds to the cent → diff
  Started at → startEquity | baseline.endEquity | changed.endEquity | changed
  Stop # → stopPrice
  Stop ## .price → stopPrice
  The simulation declined this decision at the start. → changed | baseline.endEquity | changed.endEquity
  Total vs → difference
  Total → difference
  Trader’s estimated 10-minute change before funding · → gross | sub#1:paid | net
  Trader’s estimated 10m change # → traderChangeBeforeFunding
  VerdictSentence() → cents
  Where every dollar came from – → diff
  You started with Started at → startEquity
  Your stop at # → stopPrice
  at # → price
  changedFrames=<DualRaceChart → changed
  className=<b → value
  className=<span → diff | realisedPnl | changeB | changeA
  did nothing. Closing would have changed# vs ## · · of 10 min → cents | equityB | changeB | equityA | changeA
  difference=<VerdictSentence → difference
  drove # of the gap across → abs#0:diff
  fillsFor() → changed
  groupActualFills() → size
  head=You started with Started at . Doing nothing ends in liquidat → cents
  liveMark=<MiniCandleChart → markPrice
  long Long Short × → markPrice | diff
  long Long Short → leverage
  more market markets → hiddenDiff | value
  ore funding · Realized · Rebate Fees · Rounding · After fees → realisedPnl
  priceAll # markets · price movement# → cents
  referencePrice=<MiniCandleChart → price
  rp-m-delta n # → diff | hiddenDiff
  rp-mkt-diff n # → diff
  rp-ph-line-val # → diff | cents | difference
  rp-sm # → changeA | changeB
  rp-tbl-val n # → cents | difference
  stop at # was never reached. The → stopPrice
  vs # → baseline.endEquity
  vs → equityA | changeA | equityB | changeB | baseline.endEquity
  · 1m · # ## long Long Short → value
  · After fees → net
  · · of 10 min vs Pause Resume × Skip to receipt → size
  · · of 10 min → cents
  …Markets moving By impact so far more market markets → size
  …Realized · Rebate Fees · Rounding · After fees → traderChangeBeforeFunding
  …Rounding Each market rounds to the cent → diff
  …more → cents
  …s of 10s → toFixed·1
  …vs → changed.endEquity | changed
  …· # ## long Long Short → markPrice
ui/replay/prices.ts
  .tickSize → tickSize
  =chosen → max#0:mid | max#1:tight | min#0:mid | min#1:tight
  =liq → liquidationPrice
  =mid → div·half-up | add#0:markPrice | add#1:liquidationPrice
  =offset → mul·half-up | mul#0:markPrice
  =tight → sub#0:markPrice | sub#1:offset | add#0:markPrice | add#1:offset
  suggestedStop() toStep#0 → toStep#0:chosen
ui/replay/receipt.ts
  .adjustment → sub#0:net
  .changeA → equity | startEquity
  .changeB → equity | startEquity
  .diff → sub#0:b | sub#1:a | sub#0:bCents | sub#1:aCents
  .equityA → equity
  .equityB → equity
  .remainingSize → size
  .remainingUnrealised → unrealisedPnl
  .rounding → sub#0:total | add#0:price | add#1:liquidation | add#2:fees | add#3:funding
  =a → sub#0:breakdown.pricePnl | startEquity
  =addMove → add#1:delta
  =b → sub#0:breakdown.pricePnl | sub#0:changed | changed | startEquity
  =cents → round·2·half-up | round#0:value
  =clamped → max·0 | min#0:stepIndex
  =closedQty → min#0:remainingSize | min#1:size
  =difference → sub#0:totalB | sub#1:totalA
  =equity → equity
  =fees → sub#0:fees | sub#1:fee
  =feesDiff → sub#0:fees | sub#1:fees
  =funding → add#0:funding | add#1:realisedPnl
  =fundingDiff → sub#0:funding | sub#1:funding
  =heroDiff → equity
  =hiddenDiff → add#0:sum | add#1:diff
  =idx → max·0 | min#0:stepIndex
  =keep → max·1
  =liquidation → sub#0:totalChange | add#0:priceTotal | add#1:fees | add#2:funding
  =liquidationDiff → sub#0:liquidation | sub#1:liquidation
  =markets → abs#0:diff | abs#0:a
  =marketsSum → add#0:sum | add#1:diff
  =net → sub#0:gross | sub#1:fee
  =preT0Part → remainingUnrealised | div·half-up | div#0:mul·half-up | mul#0:remainingUnrealised | mul#1:closedQty | div#1:remainingSize
  =priceTotal → add#0:priceTotal | add#1:v
  =reducesInit → remainingSize | size
  =remainingSize → sub#0:remainingSize | sub#1:closedQty
  =remainingUnrealised → sub#0:remainingUnrealised | sub#1:preT0Part
  =rounding → sub#0:heroDiff | add#0:marketsSum | add#1:feesDiff | add#2:liquidationDiff | add#3:fundingDiff
  =rows → abs#0:diff | abs#0:a | add#0:key
  =settled → realisedPnl
  =sum → add#0:s | add#0:acc
  =sumRaw → add#0:s
  =total → endEquity | startEquity
  =totalA → baseline.endEquity | startEquity
  =totalB → changed.endEquity | changed | startEquity
  =totalChange → sub#0:equity | sub#1:startEquity
  =totalSteps → max·1 | min#0:frames.length | min#1:frames.length | min#1:changed
  =verified → differenceCents | baseline.startEquity | startEquity | changed.startEquity | changed | size | breakdown.pricePnl
  futureStepComponents() addMove#1 → unrealisedPnl
  futureStepComponents() sub#1 → sub#1:unrealisedPnl
  futureStepComponents() → remainingSize | remainingUnrealised
  stepBreakdown() set#1 → markPrice
ui/replay/recent.ts
  .traderChangeBeforeFunding → traderChangeBeforeFunding
  watchRecentReplay() add#0 → add#0:fn
ui/replay/replay-plug.ts
  $# margin on → amount
  . The existing # → size
  .after → liquidationPrice
  .ahead → sub#0:aheadRaw | sub#1:fee
  .aheadIfStop → ahead
  .aheadIfTarget → ahead
  .amount → amount
  .ask → ask
  .before → liquidationPrice
  .bid → bid
  .brings → sub#0:rawPnl | sub#1:fee
  .budget → free
  .c → closePrice
  .change → sub#0:nextEquity | sub#1:startEquity
  .covers → div·floor | div#0:covered | div#1:size | size
  .entry → entryPrice
  .equity → startEquity
  .filled → preview.size
  .free → free | sub#0:free | sub#1:margin
  .h → highPrice
  .ifStop → result
  .ifTarget → result
  .inTrading → startEquity
  .l → lowPrice
  .last → markPrice
  .leverage → leverage
  .liquidation → liquidationPrice
  .margin → margin
  .marginUsed → marginUsed | add#0:marginUsed | add#1:margin
  .mark → markPrice
  .most → free
  .o → openPrice
  .of → add#0:size | add#1:size
  .openProfit → openProfit
  .platform → platformFeeBps | platform
  .price → price | markPrice | preview.price
  .profit → unrealisedPnl
  .review → stopPrice | targetPrice | price
  .share → share | div·half-up | div#0:unrealisedPnl | div#1:margin
  .size → size
  .sizeStep → lotSize
  .stop → stop
  .stopPrice → stop
  .target → target
  .targetPrice → target | targetTo
  .trigger → triggerPrice
  .v → baseVolume
  .value → mul·half-up | mul#0:size | mul#1:markPrice
  .venue → makerFeeBps | takerFeeBps
  .watch → add#0:cb
  .whole → share
  =accepted → toStep·half-up | toStep#0:price | toStep#1:step
  =aheadRaw → mul·half-up | mul#0:size | sub#0:trigger | sub#1:markPrice | sub#0:markPrice | sub#1:trigger | add#0:sum | add#1:size | add#1:markPrice | add#1:trigger
  =amt → amount
  =bothFees → add#0:fee | add#1:mul·half-up | mul#0:size | mul#1:exit
  =bps → add#0:venue | add#1:platform
  =budget → mul·floor | mul#0:free | mul#1:size.amount | mul#1:size
  =c → closePrice
  =capLoss → sub#1:margin
  =closingTriggerCover → min#0:size | min#1:total
  =covered → sub#0:size | sub#1:remaining
  =dangers → stop
  =dist → sub#0:refPrice | sub#1:stop
  =equityDelta → add#0:equityDelta | add#1:posDelta
  =excess → add#0:margin | add#1:unrealisedPnl | sub#1:keeps
  =fee → div·half-up | div#0:mul·half-up | mul#0:value | mul#1:bps | mul·half-up | mul#0:size | mul#1:trigger | add#0:sum | add#1:mul·half-up | add#1:rate
  =fits → add#0:mul·floor | mul#0:fitsBase | mul#1:px | add#1:mul·floor | mul#0:size
  =fitsBase → toStep·floor | toStep#0:div·floor | div#0:fitsNotional | div#1:px | toStep#1:lot
  =freeDelta → add#0:freeDelta | add#1:posDelta
  =h → highPrice | max#0:h | max#1:h
  =ifStop → sub#0:mul·half-up | mul#0:size | sub#0:stop | sub#1:px | sub#0:px | sub#1:stop
  =ifTarget → sub#0:mul·half-up | mul#0:size | sub#0:target | sub#1:px | sub#0:px | sub#1:target
  =initial → div·ceil | div#0:value | div#1:leverage
  =isClosingTrigger → triggerPrice
  =keeps → max#0:initial | max#1:mul·ceil | mul#0:value
  =l → lowPrice | min#0:l | min#1:l
  =lev → round#0:leverage | leverage | min·10 | min#1:maxLeverage
  =liq → liquidationPrice
  =lot → lotSize
  =margin → div·ceil | div#0:openingValue | div#1:lev
  =net → sub#0:raw | sub#1:fee | add#0:unrealisedPnl | add#1:aheadRaw | sub#0:rawPnl
  =newFree → sub#0:free | sub#1:amt | add#0:free | add#1:amt
  =newMargin → add#0:margin | add#1:amt | sub#0:margin | sub#1:amt
  =nextEquity → add#0:startEquity | add#1:equityDelta
  =nextFree → add#0:free | add#1:freeDelta
  =o → openPrice
  =openProfit → add#0:openProfit | add#1:rawPnlAt
  =openingSize → sub#0:size | sub#1:size
  =openingValue → mul·ceil | mul#0:openingSize | mul#1:px
  =part → toStep#0:fee
  =platform → platformFeeBps
  =posDelta → sub#0:effectivePnl | sub#1:unrealisedPnl | sub#0:rawPnlAt
  =positions → mul·half-up | mul#0:size | mul#1:markPrice
  =profitAt → add#0:unrealisedPnl | add#1:size | add#1:markPrice
  =px → price | bid | ask | markPrice
  =rate → add#0:div·ceil | div#1:lev | add#1:div·ceil | div#0:bps
  =raw → margin
  =rawPnl → div·half-up | div#0:mul·half-up | mul#0:gross | mul#1:sz | div#1:size
  =remaining → size | sub#0:remaining | sub#1:take
  =removable → toStep·floor | toStep#0:raw
  =room → div·half-up | sub#0:markPrice | sub#1:liquidationPrice | div#1:markPrice
  =size → size
  =stopPx → entryPrice | stop
  =sz → size | max#0:lotSize | max#1:toStep·floor | toStep#0:mul·floor | mul#0:size | mul#1:share | toStep#1:lotSize | mul·floor
  =ta → triggerPrice
  =take → min#0:remaining | min#1:size
  =targetPx → target
  =tb → triggerPrice
  =total → add#0:sum | add#1:size
  =totalFee → add#0:totalFee | add#1:fee
  =v → baseVolume
  =val → mul·half-up | mul#0:sz | mul#1:px | mul#0:size
  =value → abs#0:mul·half-up | mul#0:size | mul#1:markPrice | mul·half-up | mul#1:px
  =wrongSide → markPrice
  At most # can be removed while kee → removable
  Close # of → mul·half-up | mul#0:share
  Dollars .amount → startEquity
  Dollars .value → startEquity
  Needs # free margin; → add#0:margin | add#1:fee
  Only # is free to add at this m → free
  Stop must sit above # for a short. → markPrice
  Stop must sit below # for a long. → markPrice
  Target must sit above # for a long. → markPrice
  Target must sit below # for a short. → markPrice
  free margin; # is free at this minute. → free
  maxNotionalForFree() div#0 → div#0:budget
  maxNotionalForFree() div#1 → div#1:rate
  maxNotionalForFree() → div·floor
  resolveSize() div#0 → div#0:size.amount | div#0:size | div#0:notional
  resolveSize() div#1 → div#1:refPrice | div#1:dist
  resolveSize() toStep#0 → toStep#0:size.amount | toStep#0:size | toStep#0:div·floor
  resolveSize() toStep#1 → toStep#1:lot
  resolveSize() → toStep·floor
  summaryFor() → size
  to #× → leverage
ui/room-command.ts
  =reads → ask
  =x → rest
ui/safe/picture.tsx
  .insetInlineStart → from
  .price → market | price
  .wide → abs#0:makes | makes
  =from → add#0:edge | add#1:makes
  =goes → goes
  =good → makes
  =lost → makes
  =most → max·0.02
  =near → goes | away | move
  =of → min·1 | min#1:max·0 | max#1:div·half-up | div#0:a | div#1:whole
  =on → min·1
  =room → room
  =rooms → min·0.5 | min#1:room
  =share → div·half-up | abs#0:change | div#1:now
  =stands → abs#0:div·half-up | sub#0:there | sub#1:now | div#1:now
  =stop → away
  =then → after
  =top → add#0:top | add#1:makes
  =up → change
  =whole → max#0:now | add#0:now | add#2:makes
  =won → makes
  =worst → move
  =written → of
  Account now → now
  Lines() map#0 → price
  Stop() far#0 → away
  Stop() price#0 → market
  Stop() price#1 → stop
  data-open=<div → change
  long Long Short × → market | now | there | liquidation | room
  long Long Short → leverage
  marksOf() add#2 → add#2:stop | add#2:there | add#2:liquidation
  marksOf() div#1 → div#1:now
  marksOf() pixel#0 → add#1:away | add#1:move | add#1:room
  marksOf() sub#0 → sub#0:there
  marksOf() sub#1 → sub#1:now
  marksOf() toPixel#0 → abs#0:div·half-up
  of the account before fees → makes | left
  stop worst dayworst day## ### 10%# long falls rises → makes
  worst day# → move
  …of the account → change
ui/sheet/draw.ts
  =H → max·1
  =W → max·1
  =at → from | to
  =by → max·0 | min#0:h
  =color → up
  =far → max#0:last | max#1:last | max#2:last
  =first → from
  =hair → max·1
  =hi → last
  =i → max·0
  =level → round#0:y
  =lineWidth → max·1
  =lo → last
  =upright → round#0:x
  dotted() round#0 → round#0:x | round#0:y
  past() at#0 → max#1:to
  past() push#0 → max·0 | last
ui/sheet/engine.ts
  #px → min#0:x | min#1:mid
  () dollars#0 → whole
  () level#4 → level
  () max#0 → max#0:one
  () push#0 → change
  () put#1 → dollars·0
  () round#0 → round#0:y
  () → closed | ahead | style.left | value | added | stop | target | up
  .v → arrives | amount
  =a → dollars·0
  =at → trigger | mark | from | to
  =b → dollars·0
  =bare → move
  =f → min·1 | min#1:max·0
  =fillStyle → up
  =first → from
  =i → move
  =idle → drawn.size
  =lineWidth → max·1
  =list → max·0
  =long → dollars·0 | v
  =most → max·1
  =s → dollars·0 | c | v | pct·0 | mv
  =says → move
  =seen → from
  =strokeStyle → up
  =v → dollars·0 | by
  =whole → change
  =x → from | to | move
  =y → min#1:v
ui/sheet/figures.ts
  =a → abs#0:n
  =all → max·0
  =gained → n
  =held → value
  =point → max·1 | max#1:at
  =s → plain#0:n | plain#1:places | mul·half-up | mul#0:a
  brief() div#0 → div#0:x
  brief() fixed#2 → div·floor
  dollars() money#0 → n
  dollars() → money·
  fixed() abs#0 → abs#0:n
  fixed() round#1 → round#1:places
  fixed() → round·half-up
  fromNumber() abs#0 → abs#0:n
ui/sheet/histories.ts
  () ask#1 → from
  () → changed
  .h → max#0:h | max#1:mark | max#0:c
  .l → min#0:l | min#1:mark | min#0:c
  =list → value
  =look → whole
ui/sheet/moment.ts
  () add#0 → add#0:f
  .move → min#0:REACH | max#1:move
  .t → max·0 | max#1:x | max#1:t
  =move → round#0:move
  =placeOf → min#0:REACH | min#1:move
ui/sheet/rows.ts
  .amount → add#0:amount | add#1:amount | amount
  .cents → cents
  .change → change
  .lying → mark
  .mark → mark
  .value → value
  .worst → worst
  =madeOf → value
  =markOf → mark
  =sumKnown → add#0:a | add#1:b
  projector() at#0 → toFixed·12
ui/wallet/index.tsx
  .good → result
  .key → result
  =busy → waits
  =top → ours
  aria-busy=<button → waits
  off=<Line → waits
  second=<Ours → here | ours
  waits=<Ours → waits
ui/you/begin-way.ts
  Get # or more from us → least
ui/you/begin.tsx
  # to → least
  =holdsOf → worth
  =madeOf → made
  Began with # on → start
  Dollars not known now → size
  Runs() fits#0 → least
  Runs() fits#1 → most
  Runs() useState#0 → least
  Whole dollars, from → least
  got # more → added
  onChange=<input → target.value | target
  press=<Press → add#0:dollars
  to # → most
  to → most
ui/you/closing.tsx
  .end → to
  =kept → made
  =made → made
  =press → to
  ing comes first.# things come first.# Then it can be closed. → amount
ui/you/form.tsx
  =heard → ask
  =leaves → leaves
  =read → value
  =value → value
  Never → range.from | range.to
  Prove() useOn#1 → value
  press=<Press → next.to | to
  …set idle sign-out Take a new password Try again One moment…  → takes
ui/you/letters.tsx
  =words → current.value
  =write → current.value
  className=<li → by
  press=<Press → current.value
ui/you/new-mark.tsx
  NewIn() → value
ui/you/news.tsx
  =list → about
  =look → add#0:id
  =standsNow → add#0:market
  News() add#0 → add#0:id
  at → many·10 | price | many·8 | left
  of=<Mark → about
  …at → many·8 | size
ui/you/parts.tsx
  , since # → added
  =address → made
  =all → reach
  =can → gets
  =far → gets
  =list → here
  =n → here
  =one → here
  end=<Row → done
  never used, made # → made
  press=<Press → act.to
  since #. → added
ui/you/qr.ts
  =d → abs#0:x | abs#0:y
  squareCode() abs#0 → abs#0:x | abs#0:y
  squareCode() put#1 → min·4
ui/you/telling.tsx
  =pushHere → here
  Nothing comes #. → off
  On this device asked Confirming… Confirm this device → about
  onChange=6-digit verification code → target.value | target
  tands in What happened, and reaches you # too. → on
ui/you/words.ts
  =here → here
  =midway → done
  =next → open
  =todo → done
`;
/** How often each file asks whether something is read, and how often it says that it isn't. */
const READING = `
live/access.ts → 9 | 9
live/account.ts → 23 | 7
live/act.ts → 5 | 2
live/alert-refresh.ts → 2 | 0
live/alerts.ts → 9 | 21
live/around-later.ts → 0 | 2
live/cell.ts → 0 | 1
live/copy/before.ts → 0 | 4
live/copy/index.ts → 2 | 21
live/copy/line.ts → 0 | 2
live/copy/look-only.ts → 2 | 8
live/copy/runs.ts → 0 | 7
live/copy/shared-account.ts → 2 | 3
live/copy/visitor.ts → 3 | 16
live/copy/words.ts → 0 | 18
live/deal/index.ts → 13 | 8
live/deal/tell.ts → 8 | 4
live/door/back-in.ts → 1 | 0
live/door/from-mail.ts → 1 | 0
live/door/index.ts → 3 | 5
live/door/mail-links.ts → 4 | 1
live/door/words.ts → 0 | 16
live/from-wallet/index.ts → 38 | 14
live/from-wallet/items.ts → 5 | 1
live/from-wallet/later.ts → 0 | 2
live/from-wallet/notes.ts → 0 | 2
live/from-wallet/words.ts → 0 | 12
live/index.ts → 15 | 19
live/lab-later.ts → 0 | 1
live/lab/index.ts → 6 | 1
live/lab/numbers.ts → 5 | 0
live/lab/said.ts → 0 | 13
live/lab/shape.ts → 0 | 3
live/last-picture.ts → 8 | 0
live/lasts.ts → 5 | 0
live/lines/day.ts → 6 | 3
live/lines/leave.ts → 27 | 10
live/lines/live.ts → 13 | 2
live/lines/of-now.ts → 3 | 2
live/lines/safe/adapter.ts → 45 | 26
live/lines/safe/engine.ts → 23 | 26
live/lines/safe/math.ts → 6 | 31
live/lines/safe/remote.ts → 12 | 8
live/lines/safe/spare.ts → 2 | 0
live/lines/safe/store.ts → 4 | 0
live/lines/said.ts → 0 | 1
live/lines/sold.ts → 7 | 7
live/lines/urgent-notice.ts → 2 | 1
live/lists-kept.ts → 1 | 0
live/lists.ts → 4 | 5
live/market.ts → 42 | 10
live/markets/assets.ts → 2 | 0
live/markets/away.ts → 7 | 0
live/markets/day.ts → 2 | 0
live/markets/did.ts → 3 | 0
live/markets/index.ts → 18 | 5
live/markets/pasts.ts → 1 | 2
live/markets/todo.ts → 10 | 4
live/money/activity.ts → 12 | 10
live/money/between.ts → 3 | 0
live/money/cents.ts → 1 | 0
live/money/coins.ts → 2 | 0
live/money/copied.ts → 5 | 4
live/money/have.ts → 20 | 22
live/money/index.ts → 62 | 10
live/money/lists.ts → 18 | 6
live/money/months-kept.ts → 1 | 4
live/money/months.ts → 1 | 2
live/money/moved.ts → 15 | 0
live/money/moves.ts → 7 | 7
live/money/named.ts → 1 | 2
live/money/names.ts → 2 | 3
live/money/once.ts → 9 | 0
live/money/past.ts → 5 | 4
live/money/reads.ts → 28 | 14
live/money/recalled.ts → 1 | 0
live/money/rooms.ts → 41 | 22
live/money/settled.ts → 4 | 1
live/money/stands.ts → 10 | 1
live/money/then.ts → 101 | 34
live/money/unlisted.ts → 13 | 1
live/money/ways.ts → 9 | 8
live/moves/coin-ask.ts → 3 | 4
live/moves/coin-figures.ts → 0 | 4
live/moves/coin-stops.ts → 3 | 5
live/moves/coins.ts → 9 | 13
live/moves/index.ts → 6 | 6
live/moves/left-behind.ts → 0 | 1
live/moves/listed.ts → 9 | 1
live/moves/owned.ts → 8 | 6
live/moves/rule-engine.ts → 1 | 0
live/moves/sending/book.ts → 5 | 1
live/moves/sending/index.ts → 24 | 6
live/moves/sending/own.ts → 2 | 0
live/moves/sending/pace.ts → 1 | 0
live/moves/sending/pay.ts → 0 | 4
live/moves/sending/person.ts → 0 | 4
live/moves/sending/rows.ts → 31 | 1
live/moves/sending/send.ts → 49 | 17
live/moves/sending/ways.ts → 1 | 4
live/next-door.ts → 0 | 1
live/orders/as-it-stands.ts → 7 | 1
live/orders/coin.ts → 0 | 7
live/orders/end.ts → 0 | 4
live/orders/engine.ts → 70 | 28
live/orders/holds.ts → 19 | 2
live/orders/keep.ts → 0 | 1
live/orders/ladder.ts → 2 | 2
live/orders/margin.ts → 0 | 7
live/orders/moved.ts → 2 | 0
live/orders/plan.ts → 3 | 3
live/orders/plans.ts → 0 | 3
live/orders/record.ts → 1 | 0
live/orders/rules.ts → 4 | 9
live/orders/words.ts → 0 | 4
live/pay/index.ts → 8 | 8
live/pay/items.ts → 3 | 0
live/pay/later.ts → 0 | 2
live/pay/words.ts → 0 | 8
live/reading/choose.ts → 1 | 0
live/reading/habits.ts → 4 | 0
live/reading/index.ts → 26 | 17
live/reading/lately.ts → 0 | 1
live/reading/open.ts → 2 | 0
live/reading/words.ts → 0 | 4
live/records.ts → 3 | 2
live/remembered.ts → 5 | 1
live/replay-later.ts → 0 | 1
live/replay.ts → 1 | 7
live/rest/help.ts → 1 | 1
live/rest/kept-rules.ts → 5 | 4
live/rest/reads.ts → 4 | 1
live/rest/rules.ts → 0 | 4
live/rest/told.ts → 3 | 14
live/rest/when.ts → 0 | 3
live/rewind-belief.ts → 5 | 1
live/risk/bills.ts → 1 | 0
live/risk/dangers.ts → 8 | 12
live/risk/draft-impact.ts → 31 | 60
live/risk/impact-adapter.ts → 16 | 9
live/risk/index.ts → 18 | 4
live/risk/margin.ts → 2 | 2
live/risk/own.ts → 27 | 1
live/risk/walk-away.ts → 1 | 0
live/risk/walk.ts → 10 | 5
live/risk/worst-days.ts → 2 | 1
live/say/coming.ts → 3 | 6
live/say/index.ts → 0 | 1
live/say/numbers-spoken.ts → 2 | 0
live/say/portfolio.ts → 12 | 7
live/say/reader.ts → 20 | 7
live/say/seen-now.ts → 12 | 3
live/say/seen.ts → 1 | 0
live/say/spoken.ts → 47 | 4
live/say/whole.ts → 0 | 1
live/services.ts → 7 | 6
live/shared-link.ts → 0 | 2
live/shared.ts → 23 | 11
live/standing.ts → 1 | 0
live/store.ts → 11 | 9
live/trades-of.ts → 1 | 2
live/waits/happens.ts → 1 | 0
live/waits/index.ts → 16 | 17
live/waits/plan.ts → 2 | 2
live/waits/read.ts → 1 | 0
live/waits/words.ts → 2 | 0
live/wallet.ts → 5 | 3
live/you/acts.ts → 1 | 0
live/you/answers.ts → 5 | 0
live/you/can.ts → 2 | 0
live/you/closing.ts → 0 | 2
live/you/facts.ts → 0 | 1
live/you/inbox.ts → 16 | 1
live/you/index.ts → 2 | 0
live/you/later.ts → 0 | 2
live/you/letters.ts → 0 | 6
live/you/lock.ts → 2 | 3
live/you/orders.ts → 10 | 12
live/you/parts.ts → 0 | 16
live/you/reads.ts → 0 | 1
live/you/telling.ts → 1 | 5
live/you/told.ts → 0 | 1
live/you/traders.ts → 6 | 6
live/you/wallets.ts → 0 | 11
ui/account-scope.ts → 5 | 0
ui/app/coin.tsx → 1 | 0
ui/around/film.ts → 1 | 0
ui/around/first.ts → 2 | 0
ui/around/fresh.ts → 2 | 0
ui/around/held.ts → 1 | 0
ui/around/index.tsx → 3 | 0
ui/around/says.ts → 1 | 0
ui/columns/again.ts → 1 | 0
ui/columns/all-ends.tsx → 1 | 2
ui/columns/alone.ts → 7 | 3
ui/columns/asks-trading.tsx → 0 | 1
ui/columns/below.tsx → 4 | 2
ui/columns/can.ts → 0 | 5
ui/columns/chart.tsx → 2 | 2
ui/columns/close-half.tsx → 0 | 3
ui/columns/coin.tsx → 28 | 13
ui/columns/danger.tsx → 6 | 3
ui/columns/deal-words.ts → 7 | 4
ui/columns/deal.tsx → 3 | 3
ui/columns/fresh.tsx → 1 | 0
ui/columns/holds.tsx → 2 | 1
ui/columns/home.tsx → 24 | 4
ui/columns/kept.ts → 0 | 4
ui/columns/kit.tsx → 13 | 20
ui/columns/landed.ts → 2 | 0
ui/columns/last-home.ts → 0 | 1
ui/columns/last-trades.ts → 1 | 2
ui/columns/leaves.ts → 1 | 3
ui/columns/lists.tsx → 0 | 6
ui/columns/made.ts → 2 | 0
ui/columns/margin.ts → 0 | 1
ui/columns/mine.tsx → 3 | 1
ui/columns/money-asked.ts → 0 | 2
ui/columns/money.tsx → 5 | 12
ui/columns/nearest.ts → 1 | 0
ui/columns/no-stop.ts → 0 | 2
ui/columns/one-line.ts → 4 | 3
ui/columns/outcome.ts → 1 | 8
ui/columns/record.tsx → 5 | 6
ui/columns/rest.tsx → 1 | 3
ui/columns/stands.ts → 3 | 1
ui/columns/state.tsx → 17 | 28
ui/columns/sure.tsx → 0 | 8
ui/columns/taken.ts → 6 | 8
ui/columns/times.tsx → 32 | 3
ui/columns/trade-amount.ts → 1 | 2
ui/columns/trail.ts → 1 | 3
ui/columns/waiting.ts → 1 | 0
ui/columns/with-kept.ts → 1 | 0
ui/desk/Answer.tsx → 8 | 15
ui/desk/CommandRow.tsx → 12 | 0
ui/desk/Commands.tsx → 8 | 10
ui/desk/FirstTrade.tsx → 4 | 3
ui/desk/Guards.tsx → 0 | 1
ui/desk/Moved.tsx → 0 | 2
ui/desk/Review.tsx → 35 | 37
ui/desk/after/Holding.tsx → 1 | 0
ui/desk/after/Line.tsx → 2 | 2
ui/desk/after/PicturePanel.tsx → 2 | 0
ui/desk/after/SaidWas.tsx → 0 | 1
ui/desk/after/fresh.ts → 2 | 0
ui/desk/after/memory.ts → 5 | 2
ui/desk/after/missed.ts → 1 | 0
ui/desk/after/receipt.ts → 1 | 0
ui/desk/asked.ts → 2 | 0
ui/desk/boxes/Boxes.tsx → 1 | 1
ui/desk/boxes/desks.ts → 12 | 0
ui/desk/boxes/glide.ts → 3 | 0
ui/desk/boxes/kinds.ts → 1 | 0
ui/desk/boxes/layout.ts → 1 | 0
ui/desk/boxes/say.ts → 8 | 0
ui/desk/chart/Chart.tsx → 17 | 11
ui/desk/chart/Lines.tsx → 0 | 1
ui/desk/chart/PointActions.tsx → 1 | 0
ui/desk/chart/feed.ts → 3 | 2
ui/desk/chart/marks.ts → 7 | 1
ui/desk/chart/point.ts → 2 | 0
ui/desk/chart/stage.ts → 21 | 6
ui/desk/core.tsx → 21 | 16
ui/desk/drafts.ts → 2 | 0
ui/desk/index.tsx → 13 | 6
ui/desk/last-picture.ts → 0 | 1
ui/desk/look-up.ts → 0 | 1
ui/desk/look/Field.tsx → 0 | 1
ui/desk/margins.ts → 1 | 0
ui/desk/parts/ActivityNotice.tsx → 6 | 0
ui/desk/parts/Book.tsx → 17 | 5
ui/desk/parts/ContextPanels.tsx → 8 | 4
ui/desk/parts/DepthCost.tsx → 4 | 2
ui/desk/parts/Exposure.tsx → 4 | 1
ui/desk/parts/FlowTools.tsx → 4 | 7
ui/desk/parts/Glance.tsx → 0 | 1
ui/desk/parts/History.tsx → 7 | 7
ui/desk/parts/IfItMoves.tsx → 0 | 1
ui/desk/parts/Keep.tsx → 6 | 6
ui/desk/parts/LastVisit.tsx → 1 | 3
ui/desk/parts/Ledger.tsx → 22 | 8
ui/desk/parts/Levels.tsx → 3 | 2
ui/desk/parts/Lists.tsx → 0 | 1
ui/desk/parts/LookOnly.tsx → 3 | 3
ui/desk/parts/Margin.tsx → 1 | 1
ui/desk/parts/MarketPeek.tsx → 4 | 1
ui/desk/parts/Markets.tsx → 18 | 9
ui/desk/parts/PortfolioRisk.tsx → 18 | 25
ui/desk/parts/PriceStudy.tsx → 5 | 2
ui/desk/parts/ScanMenu.tsx → 0 | 4
ui/desk/parts/Scanner.tsx → 9 | 17
ui/desk/parts/Shared.tsx → 11 | 14
ui/desk/parts/Snapshot.tsx → 0 | 2
ui/desk/parts/StopKeys.tsx → 2 | 3
ui/desk/parts/TakeOver.tsx → 1 | 2
ui/desk/parts/Ticket.tsx → 12 | 3
ui/desk/parts/Views.tsx → 1 | 1
ui/desk/parts/flow-tools.ts → 2 | 1
ui/desk/parts/plan.ts → 10 | 6
ui/desk/parts/portfolio-risk-sums.ts → 20 | 3
ui/desk/parts/scanner-feed.ts → 1 | 0
ui/desk/parts/scanner-rules.ts → 2 | 0
ui/desk/parts/scans.ts → 7 | 9
ui/desk/protection.ts → 5 | 2
ui/desk/shortcuts.ts → 1 | 0
ui/desk/waits/index.tsx → 11 | 7
ui/door/back-in.tsx → 1 | 1
ui/door/steps.tsx → 0 | 5
ui/first/book.tsx → 19 | 29
ui/first/entry.ts → 21 | 9
ui/first/own.ts → 3 | 1
ui/first/reading.tsx → 0 | 4
ui/first/risk.tsx → 3 | 8
ui/first/scenario.tsx → 6 | 3
ui/first/trade-risks.tsx → 21 | 11
ui/first/welcome.tsx → 1 | 12
ui/glass/activity-best.tsx → 0 | 5
ui/glass/activity-clock.ts → 1 | 0
ui/glass/activity-days.tsx → 9 | 3
ui/glass/activity-list.tsx → 2 | 4
ui/glass/activity-look.ts → 0 | 1
ui/glass/activity-story.tsx → 0 | 4
ui/glass/activity.tsx → 1 | 1
ui/glass/asked.tsx → 9 | 13
ui/glass/candles.tsx → 3 | 1
ui/glass/cost-rows.ts → 3 | 0
ui/glass/deal-chart.tsx → 1 | 3
ui/glass/door.tsx → 1 | 1
ui/glass/found.tsx → 24 | 5
ui/glass/hero-ink.ts → 2 | 0
ui/glass/hero.tsx → 14 | 6
ui/glass/home-detail.tsx → 0 | 1
ui/glass/home.tsx → 8 | 20
ui/glass/index.tsx → 3 | 0
ui/glass/liquid.ts → 2 | 0
ui/glass/markets.tsx → 10 | 14
ui/glass/money-bills.tsx → 12 | 12
ui/glass/money-form.tsx → 2 | 18
ui/glass/money-lately.tsx → 0 | 5
ui/glass/money-picture.tsx → 0 | 9
ui/glass/money-routes.tsx → 4 | 1
ui/glass/money.tsx → 15 | 4
ui/glass/palette.tsx → 0 | 8
ui/glass/parts.tsx → 4 | 5
ui/glass/reach.ts → 1 | 4
ui/glass/read-told.tsx → 0 | 4
ui/glass/since.ts → 17 | 4
ui/glass/stage-ask.ts → 27 | 13
ui/glass/stage-deal.tsx → 1 | 3
ui/glass/stage-forms.tsx → 17 | 13
ui/glass/stage-lists.tsx → 3 | 19
ui/glass/stage-money.tsx → 2 | 0
ui/glass/stage-own.tsx → 16 | 10
ui/glass/stage-sure.tsx → 0 | 21
ui/glass/stage-taken.tsx → 1 | 6
ui/glass/stage-told.ts → 75 | 95
ui/glass/stage.tsx → 1 | 3
ui/glass/sums.tsx → 5 | 5
ui/glass/tiles.tsx → 11 | 9
ui/glass/way-back.ts → 5 | 0
ui/glass/would.ts → 4 | 0
ui/night/art.tsx → 1 | 0
ui/night/before.tsx → 0 | 9
ui/night/index.tsx → 2 | 4
ui/night/missing.tsx → 0 | 4
ui/night/picture.tsx → 0 | 2
ui/night/rows.tsx → 0 | 6
ui/night/verdict.tsx → 2 | 3
ui/phone-around/arrives.ts → 1 | 0
ui/phone-around/guide.ts → 1 | 0
ui/phone-around/live.ts → 0 | 4
ui/phone-around/scenes.ts → 1 | 0
ui/phone/candles.tsx → 1 | 3
ui/phone/coin.tsx → 19 | 18
ui/phone/compared.ts → 1 | 0
ui/phone/dock.tsx → 2 | 4
ui/phone/finds.tsx → 8 | 1
ui/phone/forms.tsx → 25 | 42
ui/phone/home.tsx → 15 | 21
ui/phone/index.tsx → 4 | 0
ui/phone/opens.ts → 10 | 0
ui/phone/pin.tsx → 3 | 1
ui/phone/place.ts → 2 | 1
ui/phone/roll.tsx → 0 | 1
ui/phone/room-activity.tsx → 1 | 2
ui/phone/room-markets.tsx → 0 | 2
ui/phone/room-money.tsx → 20 | 24
ui/phone/scrub.tsx → 32 | 8
ui/phone/sheet.tsx → 2 | 0
ui/phone/sure.tsx → 1 | 28
ui/phone/taken.tsx → 3 | 7
ui/phone/ten/ask.tsx → 2 | 0
ui/phone/ten/offer.tsx → 1 | 2
ui/phone/ten/room.tsx → 1 | 4
ui/phone/there.tsx → 6 | 4
ui/replay/estimated.tsx → 0 | 1
ui/replay/index.tsx → 2 | 11
ui/replay/mobile-ticket.tsx → 0 | 2
ui/replay/outcome.tsx → 0 | 2
ui/replay/own-trades.ts → 2 | 1
ui/replay/receipt.ts → 1 | 0
ui/replay/replay-plug.ts → 1 | 4
ui/room-command.ts → 7 | 0
ui/safe/picture.tsx → 1 | 7
ui/sheet/engine.ts → 21 | 7
ui/sheet/figures.ts → 0 | 1
ui/sheet/histories.ts → 7 | 2
ui/sheet/moment.ts → 8 | 0
ui/sheet/rows.ts → 7 | 10
ui/wallet/index.tsx → 2 | 1
ui/you/begin.tsx → 0 | 2
ui/you/closing.tsx → 0 | 2
ui/you/form.tsx → 1 | 3
ui/you/letters.tsx → 4 | 2
ui/you/new-mark.tsx → 1 | 0
ui/you/news.tsx → 9 | 3
ui/you/parts.tsx → 8 | 7
ui/you/telling.tsx → 0 | 3
ui/you/words.ts → 6 | 1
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
  // A real fault, found by this law: #20329. Whoever repairs it takes this line out.
  "ui/pay/form.ts short(shares?.each.get(keyOf(to!)) ?? '0')",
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
      told.size ? [file, ...[...told].map(([words, figures]) => `  ${words} → ${[...figures].map(([figure, { times }]) => figure + (times > 1 ? ` ×${times}` : '')).join(' | ')}`).sort()] : [],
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
      if (!here) continue;
      const before = new Map(right.map((cell) => [cell.replace(/ ×\d+$/, ''), Number(/ ×(\d+)$/.exec(cell)?.[1] ?? 1)]));
      // One that stands there once more is free, unless another left in the same go: then it took the other's place.
      const left = [...before].some(([figure, times]) => (here.get(figure)?.times ?? 0) < times);
      for (const [figure, { start, times }] of here)
        if (!before.has(figure) || (left && times > before.get(figure)!))
          other.push(`${file}:${lineAt(texts.get(file)!, start)} “${words}” tells ${figure}; it told ${right.join(' | ')}`);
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
    // Where there are fewer words than before, a part of the page went, and its questions with it.
    if (!now || now.told.size < (list.get(name)?.length ?? 0)) continue;
    if (now.asks < Number(asked)) silent.push(`${name} asks ${now.asks} times whether something is read; it asked ${asked} times`);
    if (now.says < Number(said)) silent.push(`${name} says ${now.says} times that something isn’t read; it said so ${said} times`);
  }
  expect(silent, HOW).toEqual([]);
});
