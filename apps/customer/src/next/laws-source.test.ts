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
const RECKONS = new Set('neg abs round add sub min max cut plain toStep mul div noBetter noLess nearest hundredths percentOf'.split(' '));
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
 * `pnpm check` renews the lines of the files you changed by itself: new words, words that went, a figure more under a name of the code's own. It never writes
 * down what breaks a law below, so another figure under the same words stays red. Is that one right? Then write both lists again with
 * `TOLD=write node_modules/.bin/vitest run src/next/laws-source.test.ts`, and read each line that changed: a wrong figure is written down as gladly as a
 * right one. That run still judges by the old lists; the next one by the new.
 */
const TOLD = `
live/access.ts
  .data → data.value ×2
  =answered → add#0:go
  =feeAgreed → has.fee
  =feeMost → most
  =mayCancelAway → value
  =most → data.value
  =now → has.trading
  =others → data.others
  =over → elsewhere | others
  =status → value
  allowed() dec#0 → data.value
  allowed() others#2 → data.elsewhere
  allowed() → others | makesRoom.trading | most | makesRoom.stops
  onTurn() → most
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
  .free → free ×3
  .freeIsolated → freeIsolated
  .funding → funding
  .heldMore → heldMore
  .limit → price
  .margin → margin
  .mark → markPrice
  .openedAt → from
  .price → price ×2
  .profit → unrealisedPnl | realisedPnl
  .size → size | amount ×2
  .takerFeeBps → makerFeeBps
  .to → max·0
  .trigger → trigger.price ×2 | trigger ×2
  .v → value
  .value → data.value ×2
  =adjustment → settlementAdjustment
  =at → min#0:at | min#1:at | triggerPrice
  =by → value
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
  =ours → value
  =own → free
  =ownListing → value
  =positions → value | profit ×2
  =profit → unrealisedPnl ×2
  =rates → value
  =reachedAt → trigger ×2 | trigger.price
  =role → trigger
  =size → size
  =soFars → value
  =standing → size
  =status → up
  =summary → by
  =told → value
  =value → data.value
  =waits → value | trigger
  =worthNow → value
  deposit transfer .amount → amount
  deposit transfer .words → amount
  funding .amount → amount
  guardsOf() sort#0 → nearest#0:role
  withdrawable() askable#1 → fee.value | value.fee | value
  withdrawable() venueFigures#0 → value
  withdrawable() → withdrawable
  withdrawal .amount → amount
  withdrawal .words → amount
live/act.ts
  .covers → size
  .entry → entryPrice
  .entryPrice → entry
  .equity → equity ×3 | together.equity
  .free → free ×3
  .kind → by
  .liquidation → liquidationPrice.value | liquidationPrice
  .mark → markPrice ×2
  .price → mark | price
  .profit → unrealisedPnl | add#0:profit | profit ×2
  .size → size ×2
  .to → price
  .trigger → price
  .worst → sub#0:change
  =apart → part
  =change → sub#0:there.profit | sub#0:there | sub#1:profit
  =gap → price ×2
  =net → net
  =ofOpened → profit
  =openProfit → there.profit | there
  =same → size ×2 | entry ×2
  =still → mark
  =stops → trigger | stop.trigger | stop
  =valueOf → value
  =whole → price | add#0:net | add#1:net
  whatIf() map#0 → add#0:was | add#1:change
  whatIf() → equity | free
live/alert-refresh.ts
  =from → mark | value
  =level → targetPrice
  =rows → value
  =to → mark | value
live/alerts.ts
  .open → open ×3
  .price → targetPrice | markPrice | price
  .room → max·0 | max#1:used
  .says → says
  .targetPrice → targetPrice
  .watch → add#0:tell
  =going → on.says
  =mark → value.mark | value
  =open → open ×5
  =price → mark
  =same → targetPrice ×3
  =targetPrice → price
  =valueOf → value
  =wanted → price
  createAlerts() watch#0 → open
  editOf() → targetPrice
  lookAt() → sub#1:mark
live/alone/accounts.ts
  .value → data.value
live/alone/index.ts
  .fee → fee
  .free → value
  .maxOpen → limits.open
  .maxOrder → each
  .next → add#0:actionKey
  .orderValue → each ×2
  .runs → began ×2
  .says → says
  .sign → sign
  .stopPercent → stop
  .totalLoss → limits.total
  .value → value ×2
  =asks → value
  =besideOf → beside ×2
  =by → typedData | allowed
  =does → elsewhere
  =ended → size
  =of → open
  clearEnded() → add#0:id
live/alone/later.ts
  .free → free
live/alone/may-sign.ts
  .nonce → min·1
  .venue → min·1
  movesInto() → data.amount
  wrongWith() → fee
live/alone/run.ts
  .size → size
  .stop → stop
  .today → today
  =holdsOf → open ×2
  =isLeaving → left
live/alone/shape.ts
  .amount → amount ×2
  .arrives → left.arrives | left
  .ask → quote.ask
  .bid → quote.bid
  .elsewhere → elsewhere
  .from → from ×2
  .here → wallet
  .lost → lost
  .net → net
  .off → size
  .percent → net | size | openPrice
  .permission → left
  .settled → settled
  .to → to ×2
  .unexplained → unexplained
  .until → to
  .wallet → wallet ×4
  .wants → target
  =count → elsewhere
  =ideaOf → left
  Your wallet # → wallet
  nowOf() push#0 → stays
  nowOf() → add#0:ours ×2 | others | add#0:wallets | elsewhere | stays
live/alone/signing.ts
  .builder → fee.to | fee
  .mostBps → fee.mostBps | fee
  =allowed → fee
  =by → typedData | allowed
  =signedBy → by
live/also.ts
  .value → value
  =pays → here
  =wallet → here
  =withAlso → value
live/around-later.ts
  .away → daily.away
live/around.ts
  .daily → part
live/big-dates.ts
  .was → was
live/candles-kept.ts
  =goodFor → min#0:DAY
live/cell.ts
  .watch → add#0:onChange
live/copy/index.ts
  .account → stands
  .ahead → ahead
  .clear → stands
  .copy → stands
  .dollars → dollars
  .elsewhere → elsewhere
  .here → here
  .left → left
  .others → others ×2
  .there → there
  =again → min#1:UNAVAILABLE_MS
  =deposited → data.stands | stands
  =isFirst → value
  =show → stands
  =waitingForDeposit → stands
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
  .borrowed → borrowed
  .rates → value
  .value → value
  =all → value
  =coming → value
  =near → room | abs#0:room
  =theirs → value
  =walk → value
  =worstDay → value
live/copy/read-book.ts
  .account → theirs ×2
  .equity → account.equity
  .marginUsed → account.marginUsed
live/copy/real-later.ts
  .last → last
live/copy/real-trades.ts
  .olderUnread → value ×2
  .past → value
  .result → add#0:made | neg#0:fees | add#2:funding
  =from → from
  no_answer .others → others
live/copy/runs-later.ts
  .add → add#0:dollars
live/copy/runs.ts
  .least → least
  .most → most
  .worth → worth
  =runOf → whole
  =show → stands
  press() → done
live/copy/shared-account.ts
  .amount → size ×2
  .entry → entry
  .entryPrice → entry
  .equity → account.equity
  .free → sub#0:equity | sub#1:marginUsed
  .leverage → leverage
  .leverageBps → leverage
  .margin → margin ×2 | div·ceil | div#0:value | div#1:leverage
  .marginUsed → account.marginUsed
  .mark → markPrice
  .markPrice → div·half-up | div#0:value | div#1:size
  .price → price | trigger ×2 | div·half-up | div#0:worth | div#1:size
  .remaining → size
  .room → div·half-up | sub#0:markPrice | sub#1:end | div#1:markPrice
  .share → div·half-up | div#0:mul·half-up | mul#0:profit | mul#1:leverage | div#1:opened
  .size → size ×2
  .value → value
  .whatIf → value
  =at → add#0:spare
  =coinsMoved → add#0:coinsMoved | sub#0:value | sub#1:worth
  =crossProfit → unrealisedPnl
  =end → liquidation
  =equity → add#0:dollars | add#1:openProfit | add#0:then
  =everything → add#0:here | sub#0:openProfit | sub#1:openThen | add#2:coinsMoved
  =guardsUnknown → left
  =keeps → value ×2
  =kept → mul·half-up | mul#0:size | mul#1:markPrice
  =lacks → mark | value
  =marginUsed → margin
  =moved → sub#0:value | sub#1:value
  =openProfit → profit
  =openThen → result
  =opened → sub#0:value | sub#1:result | add#0:value | add#1:result
  =ordersUnknown → trigger | price | left
  =own → margin
  =pool → shared ×2
  =profit → add#0:result | add#1:moved | sub#0:result | sub#1:moved
  =sharedThen → equity
  =spare → add#0:dollars | add#0:own | sub#0:equity
  =value → value ×2 | mul·half-up ×2 | mul#0:size ×2 | mul#1:mark | worth | mul#1:price | mark
  ordersOf() filter#0 → behind | price | trigger
live/copy/standing.ts
  .made → made
live/copy/visitor.ts
  .ahead → ahead
  .from → from
  .others → others
  =all → value
  =answer → from ×2
  =empty → min#0:empty
  =from → from
  =settled → value
  =shown → value
  =shows → value ×2
  =stands → from
  =then → from
  follow() ask#0 → from
live/copy/words.ts
  .left → left
  trade .worth → worth
live/deal/index.ts
  .now → max#0:at | max#1:at ×2 | max#0:now
  .rows → value ×2
  .signed → value
  =cut → value ×2
  =from → min#0:sent | min#1:start
  =long → value ×2 | value.funding
  =now → value ×2 | value.funding
  =opened → value
  =pos → value
  =position → value
  =silent → value
  =valueOf → value
live/deal/tell.ts
  .adds → adds
  .covers → size
  .cutTo → size | cutTo ×2
  .entry → entry | position.entry
  .exit → exit
  .fees → fees
  .from → price ×3 | from
  .funding → funding
  .leverage → leverage
  .made → sub#0:closed | sub#1:adjustment
  .net → sub#0:closed | sub#1:fees | add#1:funding
  .price → price ×7 | trigger.price | trigger ×2 | did.price | did
  .remaining → remaining
  .replaces → did
  .role → trigger
  .size → amount ×4 | sent | size ×4
  .to → exit.price | exit | did.price | did
  .what → exit
  =adjustment → fill.settlementAdjustment
  =at → max#0:at | max#1:at
  =average → amount ×2 | price
  =closing → adds
  =confirmed → amount | size
  =exit → trigger
  =fee → fee
  =from → min#1:at | max#1:after
  =idle → exit
  =isOrder → did
  =made → made
  =newest → exit
  =of → exit.price | exit ×2
  =openAt → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =others → filled
  =own → did | order.filled
  =part → size ×2
  =price → exit
  =priced → fee
  =sets → exit
  =size → amount
  =whole → cutTo | size
  =within → from ×2 | to ×2
  exitsOf() filter#0 → to
  exitsOf() → did
  margin .amount → amount ×2
  ofRun() filter#0 → adds ×2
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
  .from → from ×3
  =here → value
  give() sendCode#0 → to
live/door/kept.ts
  .name → max·320 | min·1
live/door/mail-links.ts
  Freeze your account .press → to
live/door/own-wallet.ts
  =wallet → wallet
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
  .size → remaining
  .trigger → trigger.price | trigger
  =all → add#0:got | add#1:last
  =amount → size ×2
  =at → price
  =best → price
  =end → liquidationPrice.value ×2 | liquidationPrice ×2
  =entry → entry | entryPrice
  =exits → trigger | covers | stop.trigger | stop ×2 | target.trigger | target ×2
  =got → add#0:got | add#1:amount
  =left → sub#0:left ×2 | sub#1:here | sub#1:gone
  =made → sub#0:price | sub#1:entry ×2 | sub#0:mark | sub#0:entry | sub#1:mark | size
  =makes → size
  =mark → markPrice
  =met → liquidation
  =move → sub#0:to | sub#1:from
  =moved → sub#1:entry | size
  =off → sub#0:paid | sub#1:best
  =open → open
  =part → covers
  =price → price ×2
  =profit → add#0:profit | net
  =same → price
  =size → size ×2
  coinPrice() times#0 → add#0:low | add#1:high
  dayMove() dec#0 → open
  dayMove() → changePct
  dayRange() dec#0 → highPrice | lowPrice
  dayRange() → result
  joined() dec#0 → price ×2
  standsAt() → add#0:there
  stop target .price → trigger.price | trigger | price
live/fill-result.ts
  =adjustment → settlementAdjustment
  =gross → realisedPnl
  settledOf() → add#0:gross | add#1:amount
live/follow/copies.ts
  .amount → amount
  .did → did
  .says → says
  .sign → sign
  .upTo → sees.upTo
  .value → began ×2
  =all → value ×2
  =begun → value
  =end → alone ×3
  =isSame → size ×2 | stop ×4 | mostLoss | answer.mostLoss
  =one → open ×2
live/follow/index.ts
  =came → value
live/follow/shape.ts
  .anyway → soFar ×2
  .at → progress.percent
  .before → progress.before
  .began → began
  .between → short
  .bitcoin → bitcoin
  .cannot → short
  .dollars → dollars
  .elsewhere → elsewhere
  .enough → enough
  .few → unknown | short
  .from → from ×4
  .funding → paid.funding
  .gain → gain
  .inBitcoin → inBitcoin
  .least → least
  .left → left ×2
  .part → sharpest.part
  .percent → progress.percent ×2
  .says → says
  .short → short
  .soFar → soFar ×2
  .unknown → unknown
  .verdict → short
  .worth → worth
live/from-wallet/home.ts
  =units → decimals
  Address: # → to ×2
  First text: # → before
  Last text: # → after
  is 1 with # zeros) → decimals
live/from-wallet/index.ts
  .about → about | buy
  .after → max#0:number | max#1:wallet
  .all → ask
  .amount → amount | sell | buy
  .appData → desk.fee
  .ask → ask
  .atLeast → buy
  .buyToken → buy ×3
  .calls → value
  .chainId → value
  .coin → ask
  .coins → value
  .desk → value
  .do → ask
  .earlier → before
  .fee → fee.bps | value.fee | value | desk.fee ×2
  .from → wallet
  .fuel → fuel ×2
  .gift → practice.gives | value ×2
  .gives → gives ×2 | ask.give | ask | give
  .is → done
  .least → least ×3 | buy ×2
  .network → value
  .price → ask.price | ask | amount ×4 | price
  .receiver → wallet
  .repeats → value
  .sellAmount → give ×4
  .sellPerPart → give
  .sellToken → sell ×3
  .side → ask
  .takes → takes
  .times → min#0:MOST_TIMES | min#1:limits.maxParts | min#1:value
  .to → to ×3
  .trigger → price
  .validForSeconds → max·1
  .view → view.value | value
  .wallet → value | wallet ×8
  .watch → add#0:tell
  /v1/wallets/#/acting/end → wallet
  /v1/wallets/#/approval → wallet ×2
  /v1/wallets/#/begun → wallet
  /v1/wallets/#/practice-money → wallet
  /v1/wallets/#/withdrawal → wallet
  = → wallet
  =about → about | buy
  =asked → wallet
  =at → price ×3
  =came → ask ×2
  =changed → wallet
  =cut → most | others.cut | others
  =d → stop | wallet ×4
  =did → max#0:block
  =fits → give
  =free → sub#1:needed
  =fromView → value
  =fuelShort → fuel ×3 | fuel.amount ×2 | takes ×2 | takes.amount
  =give → give ×2
  =have → have
  =it → done ×2
  =itemOfGoing → done
  =known → wallet
  =least → least | buy ×3
  =leastPerPart → buy
  =left → value ×3
  =listed → value ×2
  =mark → coin
  =missing → value
  =newest → wallet
  =node → wallet ×6 | reach
  =nothing → wallet
  =now → value
  =open → min#0:REPEAT_OPEN
  =other → before
  =out → wallet | done
  =own → value
  =pair → ask
  =plans → elsewhere
  =q → sell ×2 | buy ×2
  =raise → raise ×2 | raise.to
  =said → away
  =sent → before | wallet
  =signature → order.typed | desk.chainId ×2 | back | typedData ×2 | value.chainId | value
  =stays → before
  =token → gives
  =trades → value
  =units → give | sell
  =unnamed → wallet ×2
  =v → wallet ×3 | value ×3 | view.value
  =valueOf → value
  =view → wallet
  =wallet → wallet
  =warns → value ×2
  =within → min#0:REPEAT_BPS
  =works → add#0:id
  =wrong → sell
  Your wallet has too little # to pay the network for → fuel
  alike() equal#0 → price | trigger
  alike() equal#1 → give ×2 | price ×2
  alike() filter#0 → from ×2
  alike() same#1 → sell ×2 | buy ×2
  costOf() node#1 → wallet
  go() no#1 → stop
  go() → add#0:id
  goneOnElsewhere() map#0 → add#0:id
  isAllowed() dec#0 → sub#0:most | sub#1:needed
  mayArrive() fateOf#1 → wallet
  readyNow() away#0 → value
  stillRight() → result
  through() quiet#0 → wallet
live/from-wallet/items.ts
  .at → from
  .list → sold
  .next → from
  .price → trigger | price ×3
  =asideOf → free
  =ends → decimals
  =final → fill.settled
  =got → add#0:n
  =settled → settled
  Expired. In about 15 minutes it is certain that it didn’t fi .price → amount ×4
live/from-wallet/later.ts
  .cut → cut#0:permit | cut#1:to
  =runs → here
live/from-wallet/notes.ts
  # orders → elsewhere
  .account → sub#1:free
  =lack → wallet ×2
  =shared → wallet
  in total. Your wallet holds #. The first to fill uses → wallet
live/from-wallet/steps.ts
  .most → decimals
  .wallet → wallet
  =agrees → plain#0:asked | plain#0:ours
  =lowering → onlyIf.result ×2
live/index.ts
  .again → behind
  .amount → amount ×2
  .became → data.value
  .began → began
  .best → best
  .borrowed → value
  .brought → wallet
  .chainId → value ×2
  .change → change
  .checkMove → safeMoney
  .coin → value ×3
  .copyAccount → value
  .count → value
  .crossAvailable → crossAvailable.value | crossAvailable
  .decimals → value ×2
  .everything → everything
  .fees → fees
  .gaps → value
  .goes → goes
  .have → have ×3
  .hidden → value
  .home → wallet
  .lastPicture → keep
  .lastRisk → value
  .lends → owed
  .line → safeMoney
  .loss → loss | value
  .made → wallet
  .mayLeave → free
  .other → other
  .owes → owed
  .ownRule → value
  .pause → value
  .platformFeeBps → up ×2
  .price → mark ×2 | value ×4
  .rules → loss
  .safeMoneyTarget → value.target | value
  .safePots → value
  .sale → sale
  .send → sale | size.amount | size
  .signs → here
  .soFar → value
  .spare → safeMoney
  .status → safeMoney
  .toAsk → keep
  .token → value ×2
  .told → told
  .tradingStays → up
  .usual → value ×2 | value.leverage
  .value → value ×7 | up ×2
  .venue → up ×2
  .venueId → up
  .visits → value
  .waits → waits ×2
  .wallets → value
  .who → value
  .whole → whole
  =all → have ×3
  =asked → value
  =fees → data.value
  =hasSafeTarget → value.target ×2 | value ×2
  =isUndecided → value
  =lacks → value.wallet | value ×2
  =leaving → leaving
  =made → value.made | value
  =names → value
  =one → value
  =openTrades → value | room
  =own → value
  =plugMoney → trading
  =previewChanges → have
  =protectedPaying → paying
  =push → value
  =pushWay → value
  =room → value
  =roomOf → value | used
  =runsNow → value
  =saysFrozen → value
  =share → mul·floor | mul#0:bps
  =startAt → room
  =turnedDown → value
  =undoable → value
  =up → up
  =venues → takerFeeBps
  =waiting → value
  =waitsNow → value
  =what → value
  =who → value
  =withoutAccount → value
  =withoutTrading → value
  allow() set#0 → value.wallet | value
  dollarsAt() → value
  newcomersFee() sumDecimals#0 → value | ours
  slipsNow() slipsIn#0 → value
live/kept.ts
  =next → value
  =was → value
live/lab-later.ts
  .goes → goes
  .ideas → ideas
  .waits → waits
live/lab/index.ts
  .again → value ×2
  .also → data.ideas
  .confirm → value
  .days → data.ideas
  .delayMs → costs
  .elsewhere → value
  .final → value
  .ideas → ideas
  .mine → data.ideas ×2
  .says → data.says
  .slippageBps → costs
  .spreadBps → costs
  .strategy → value
  .tests → value
  .value → value ×5
  .venueFeeBps → costs
  .watch → add#0:tell ×4
  =allGoing → value
  =before → had
  =came → value
  =coinOf → value.ideas | value
  =idea → data.ideas | test.from | from | heldBack.to | to
  =isLeft → value.ideas | value
  =isNothing → sent
  =its → data.ideas
  =of → value
  =out → stop
  =t → value
  =yes → value
  alone() → add#0:strategy
  goOn() → add#0:strategy
  takesOver() → add#0:strategy
live/lab/numbers.ts
  .value → value ×2
  =averages → value ×2
  =back → value
  Per trade .value → size.usd | size ×2
  apart() filter#0 → value ×2
live/lab/shape.ts
  .app → costs
  .coinPercent → coinPercent
  .day → worst
  .down → down
  .each → oneTrade.usd | loss
  .elsewhere → tries.elsewhere
  .ended → exit
  .entry → openPrice
  .exit → closePrice
  .fall → deepestFall.usd | loss
  .fee → costs
  .from → test.from ×2 | from ×2 | heldBack.from
  .funding → funding
  .gross → gross
  .held → coinPercent
  .hurts → loss
  .jump → loss ×2 | atFiveTimes.usd
  .lateMs → costs
  .net → net ×2
  .netPercent → netPercent ×3
  .part → strategy.size
  .percent → net | size | openPrice | oneIn20.percent | loss | percent | worst.percent | worst
  .percentOfMoney → part
  .says → trust.says | says
  .shuffled → loss
  .slippageBps → slips
  .slips → slippage | costs
  .spread → spread | costs
  .spreadBps → spread
  .stillUnder → loss
  .stop → loss ×2 | atStop.usd
  .stopPercent → stop
  .takeProfitPercent → target
  .to → heldBack.to
  .underMs → loss
  .until → to ×2 | test.to | heldBack.to
  .up → up
  .usd → usd ×2 | oneIn20.usd | loss
  .venueFeeBps → fee
  .worst → worst
  =each → usd
  =on → says
  =row → loss
  =starts → loss
  =twinsOf → from | heldBack.to | to | heldBack.from
  =worst → loss
  brokeIn() filter#0 → exit
live/last-picture.ts
  .fills → value
  .holdings → value | amount
  .orders → value | size | filled | price | trigger
  .positions → value | size | entry
  =was → stands
  ofNow() totalOf#0 → value
live/lasts.ts
  .remaining → size
  =along → stop
  =answer → crossAvailable
  =stop → stop ×2
  count() → done | stop
live/left-behind.ts
  =later → min#1:NEEDED_MS
  =next → min#0:next | min#1:since
live/lines/day.ts
  # with no daily limit. → today
  , past the # limit you set. Closing s → most
  , past the # limit you set. No new tr → most
  =billsSum → add#0:billsSum | add#1:amount
  =cents → abs#0:lost
  =had → add#0:worth | add#1:lostToday
  =lost → today.lost | today
  =lostToday → today.lost | today
  =reachedByLoss → most
  =shownLoss → most
  =smallThreshold → div·ceil | div#0:equity | div#1:TWENTIETH
  =standardThreshold → div·ceil | div#0:equity | div#1:FIFTIETH
  =until → today ×2
  =usd → abs#0:amount
  =val → value
  =when → today
  =worth → equity
  Reached the # limit you set today. No → most
  Set # limit → suggested
  Today’s loss can’t be read right now, so your # limit holds  .stake → most
  day_limit .amount → most ×2
  s loss can’t be read right now, so your # limit holds until it can → most
  safeMoneyOf() → bills.value | safeMoney
live/lines/held-back.ts
  .size → size
  .value → value.mark | value
  =asked → price | size
  =by → sub#0:now | sub#1:from | sub#0:from | sub#1:now
  =from → value.mark | value
  =isPlain → spread
  =market → value
  =one → value
  =size → size
  The price is now $#: the same size → mark
  at $# → then
  costs # less → by
  sells for # more → by
live/lines/leave.ts
  .amount → cost
  .coveredShare → size
  .liquidation → liquidation ×2
  .mark → mark ×6
  .room → room ×4
  .stake → cost ×3
  .tested → stop
  .value → value ×2
  =all → add#0:sum | add#1:value
  =bareSize → bare | size
  =button → share | fixLoss | max#1:length
  =jointStop → stops ×2
  =judged → leaving
  =leavingFix → leaving
  =left → cost | mul·ceil | mul#0:leftSize | mul#1:mark | value
  =leftSize → fired.left | size
  =liqCap → cost
  =notional → mul·ceil | mul#0:rem | mul#1:px
  =px → price | trigger | mark
  =stake → value ×3 | fixLoss
  =stop → mark
  =tick → mark ×2
  =total → round·8·ceil | sub#0:total
  =usd → abs#0:amount
  =val → value
  =value → value
  =walk → leaving | other
  =worstDayMove → down | up
  =wrongSide → mark ×2
  Orders waiting on your account put # at stake while you’re aw → stake
  fired with # still open. No price is → cost
  leaveComes() isDec#0 → size
  leaveComes() sign#0 → size
  liquidation_cost .amount → cost
  positionCandidate() → add#0:market ×5
  stopIsSafe() behindEnd#2 → liquidation
  stopIsSafe() isDec#0 → liquidation
  stopIsSafe() sign#0 → liquidation
  stopIsSafe() → liquidation
  toldOf() cmp#0 → stake
  toldOf() cmp#1 → stake
live/lines/live.ts
  .leaving → leaving
  .stops → stops ×2
  =dayLimitOffered → value
  =deferKeyOf → value
  =next → near | value ×3
  =open → value
  =pos → value
  =readVal → value
  =roomOf → room | value
  =urgent → value
  sameLine() → stake ×2
live/lines/loan.ts
  =line → value
live/lines/of-now.ts
  =at → leaving
  =limit → rules.value
  =listed → markets.value
  Reached the # limit you set today. ##No new trades until #.# .stake → most
  Reached the # limit you set today. → most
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
  =haveFresh → value.stands | value
  =haveKnown → have
  =haveNow → have ×3
  =haveVal → value
  =isPerson → value
  =mk → markPrice | mark
  =rate → maintenanceRate
  =rawTiers → marginTiers.value
  =read → stands
  =recentTrades → value
  =resolvedAmount → amount ×2
  =set → target ×2
  =setting → value
  =silence → value
  =sz → size
  =toSpending → from | to
  =toWallet → from | to
  =trig → trigger
  =valueOf → value
  hourlyFundingOf() BigInt#0 → round#0:intervalSeconds
  hourlyFundingOf() → funding.value | funding
live/lines/safe/engine.ts
  .amount → moneyPreview.amount | amount
  .billsTotal → billsTotal
  .explicitTarget → explicitTarget ×2 | safeMoney
  .extraCushion → extraCushion
  .from → from
  .inTradingValue → inTrading | equity
  .inTransitToSafe → inTransitToSafe ×2
  .margin → margin
  .markPrice → mark
  .outsideCents → cents
  .price → price | trigger
  .remaining → size | filled.remaining | filled
  .size → size
  .suggestedFromBills → suggestedFromBills
  .to → withdrawWay.to ×2 | to
  .tradingWithdrawable → withdrawable
  .unrealisedPnl → profit
  .value → liquidation
  =account → account.value
  =allOutsideEmpty → value
  =bills → bills.value
  =fee → withdrawWay.fee ×2
  =gaps → gaps.value
  =inTrading → inTradingValue
  =inTransit → inTransitToSafe
  =least → withdrawWay.least ×2
  =offerAmt → amount
  =orders → orders.value
  =outside → outsideSafe
  =outsideBefore → amount
  =outsideSafe → amount
  =parsedLev → leverage
  =places → places.value
  =positions → positions.value
  =remainingShortfall → inTransitToSafe
  =res → result ×2
  =shortfall → shortfall
  =target → target
  =targetRes → explicitTarget ×3
  =trades → trades.value
  =windowStart → max#0:dayStart
  arrives .amount → arrives
  fee .amount → fee
  move .amount → amount
live/lines/safe/math.ts
  .leverage → leverage
  =absSize → size
  =after → mark | tickSize
  =before → mark | tickSize
  =d → maintenanceDeduction
  =feeRate → makerFeeRate | takerFeeRate
  =hourlyFunding → hourlyFundingRate ×2
  =im → leverage
  =leaves → mayLeave
  =locked → lockedMargin
  =mark → markPrice ×3 | mark ×3
  =ntl → mark
  =poolEq → mainCrossPoolEquity ×2
  =px → price
  =r → maintenanceRate ×2
  =rem → remaining
  =step → max·0 | max#1:min·18 | min#1:decimals
  =sz → size ×3
  =tick → tickSize
  =tickSize → tickSize
  =totalFundingReserve → hourlyFundingRate
  =val → value
  =wayFee → fee
  =wayMost → most
  =withdrawable → tradingWithdrawable
  computeSafeOutsideCash() parseExactDec#0 → cents
live/lines/safe/move.ts
  =amount → amount
live/lines/safe/remote.ts
  .amount → amount ×2
  .dueAt → max·0
  .target → target
  .updatedAt → max·0 | max#1:ts
  .value → value ×2
  .version → value
  .watch → add#0:onChange
  .winHandledAt → max#0:winHandledAt | max#1:at
  = → max#1:ts ×2 | min·1000000 ×2
  =activeWatchers → max·0
  =at → max·0 ×3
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
  applySafeMoneyOp() withPots#0 → target ×2
  applySafeMoneyOp() withTarget#0 → target
  isEmptyPreference() → target
  maybeMigrate() → add#0:user
  record() maybeMigrate#1 → value
  record() maybeMigrate#2 → value.value | value
  sameBillFields() → amount ×2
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
  =nextAt → max#0:winHandledAt ×2 | max#1:at | max#1:now
  =parsed → target
  =readSetting → value
live/lines/safe/target.ts
  =amt → amount
live/lines/said.ts
  =short → value
live/lines/sold.ts
  .amount → amount
  .average → price ×2 | average
  .before → sub#0:ZERO | sub#1:before
  .by → stake
  .now → mark
  .places → size
  .price → price ×3
  .size → money· | size
  .value → value.mark | value
  =mark → value.mark | value
  =market → value ×2
  =other → value
  =size → amount
  =sold → value ×2
  =worth → amount | price
  The price is now $#: → mark
  bought back at sold at .amount → price
  costs # more → by
  goneOn() dec#0 → size | worth
  goneOn() → sub#0:worthNow | sub#1:worth | sub#0:worth | sub#1:worthNow
  is worth # less → by
  size .amount → size
live/lines/urgent-notice.ts
  .sent → sent ×2
live/lists-kept.ts
  .value → value ×3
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
  .apply → value ×2
  .ask → ask | value.ask | value
  .asks → plain#0:value.asks ×2 | plain#0:value ×2
  .bid → bid | value.bid | value
  .bids → plain#0:value.bids ×2 | plain#0:value ×2
  .c → closePrice
  .from → from
  .h → max#0:h | max#1:c | highPrice
  .high24h → high ×2
  .index → index
  .l → min#0:l | min#1:c | lowPrice
  .last → last | price | value
  .low24h → low ×2
  .minValue → minOrderNotional
  .o → openPrice
  .openInterest → openInterest
  .price → price ×2
  .rate → rate
  .size → amount ×2
  .sizeStep → lotSize
  .tickSize → tickSize
  .v → baseVolume
  .value → value ×2
  .watch → add#0:onChange
  = → value
  =bookOf → plain#0:bids | plain#0:asks
  =comingFunding → funding
  =dayRows → value.value | value
  =facts → value.value | value
  =figures → price ×2
  =finalValue → value
  =funding → funding.value | funding
  =held → value.size | openInterest.value | openInterest
  =inFront → value
  =last → feed.value ×2
  =markets → value
  =mine → value ×2
  =move → sub#0:now | sub#1:then
  =next → value
  =now → value.last | value ×2 | value.mark
  =oldest → value
  =one → value
  =publicSlippage → value.value | value
  =publicState → value.value | value
  =published → mark.value | mark ×2
  =range → value
  =row → value
  =rows → data.value
  =sameListed → minOrderNotional ×2
  =since → value.value | value ×2
  homeOf() → value
  sinceCloseOf() dec#0 → sinceClose.price
live/markets/assets.ts
  .future → open
  =apart → sub#0:x | sub#1:y
  =spot → open ×2
  =volumeOf → volume24h
  =whole → plain#0:text
  assetsOf() → add#0:id
  near() dec#0 → mark ×2
live/markets/away.ts
  .change → change
  .moved → change ×2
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
  .at → min#1:read ×2 | up | down
  .below → price
  .change → up.move | up | neg#0:down.move | neg#0:down
  .day → change24h
  .interest → openInterest
  .like → toFixed·3 | toFixed·2
  .price → price
  .times → abs#0:shown
  .volume → volume24h | volume
  = → whole ×2
  =all → change
  =at → toFixed·5
  =countsChange → change
  =fastFirst → change24h
  =from → max·0 | round#0:from
  =funding → funding
  =high → high
  =long → min#0:least
  =low → low
  =mark → mark ×2
  =move → sub#0:to | sub#1:from
  =out → high | low | volume | min#1:read
  =price → high
  =shift → round#0:from ×2
  =shownMove → move
  =slices → from
  =volume → add#0:volume | add#1:volume24h
  =volume24h → volume24h ×2
  =was → whole ×2
  boardOf() → volume
  carryOf() dec#0 → rate
  firstOf() Number#0 → change24h
  pathsOf() → whole ×2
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
  .one → value
  .slices → value
  .value → value
  =assets → value
  =did → value
  =facts → value
  =kept → value ×2
  =mVal → value
  =mine → sold
  =one → value ×2
  =own → value
  =year → value
  =yearRows → value
  paced() → value ×2
live/markets/moved.ts
  .busy → volume ×2
  .fell → change
  .rose → change
  .shown → move | change
  .traded → add#0:sum | add#1:volume
  =apart → sub#0:mark | sub#1:index
  counted() dec#0 → change24h | volume24h | mark | index
live/markets/pasts.ts
  .value → value ×2
  .weekAgo → weekAgo.price
  =close → round#0:from
  =moves → sub#0:now | sub#1:before
  =top → top.price
live/markets/todo.ts
  .value → value
  =money → equity | amount
  =urgent → value ×2
  =yes → value
  createTodo() get#0 → waits | bare
live/measured.ts
  =first → value
  =of → value
  =same → risk ×2 | against ×2 | favour ×2
  =share → div·half-up | div#0:pct
live/money/activity.ts
  .amount → amount ×2 | arrives.amount | arrives
  .asset → arrives
  .closed → sub#0:closedAll | sub#1:soldAll | closed ×3
  .effect → effect
  .fee → fees | fee
  .fees → fees ×3
  .funding → funding ×3
  .ideas → closed
  .lost → lost ×2
  .openBefore → add#0:closed | add#1:openNow | sub#1:trading
  .openNow → open
  .other → other
  .sold → sold
  .total → trading | funding | fees
  = → add#0:ever | add#0:soFar
  =amount → usd
  =amountsOnScreen → cents | cut·2 | cut#0:fee | amount
  =apart → apart ×2
  =booked → closed | cost
  =bookedOf → cost
  =closed → add#0:ended | closed ×2
  =closedAll → closed
  =coin → fee | amount
  =cost → fees
  =dayTotals → closed | cost
  =ended → trading
  =endedOn → closed | cost
  =ever → closed | cost
  =fees → cost ×2
  =feesAll → cost
  =heldOver → max#0:from | min#0:to | min#1:closedAt
  =into → put
  =isPaidBuy → cost
  =isSale → sold
  =made → add#0:made
  =maxTo → min#0:to | min#1:to
  =minFrom → max#0:from | max#1:from
  =moved → open
  =out → put
  =paid → funding
  =parts → amount | effect
  =price → size | price
  =profit → profit
  =put → add#0:deposits | add#1:withdrawals
  =says → amount | proof.value | other
  =size → size
  =sold → made | sold
  =soldAll → sold
  =total → closed | open | funding | fees
  =won → result
  =year → min#0:a | min#1:b
  daysOf() map#0 → booked | made | sold
  daysOf() → lost
  matchesAmount() fits#0 → amount | effect
  matchesWord() → other | proof.value
  resultsBaseOf() → closed | funding | fees
  resultsFromBase() → open
  rowsOf() map#0 → arrives | savings | liquidation | move
  tally() → add#0:blind
  whole() total#0 → arrives.amount | arrives
  whole() → arrives
live/money/behind.ts
  .at → max#0:layAt | max#1:since
  .until → max#0:last | max#1:at
  .was → was
  =isSamePriced → a | b
  =isWhole → was ×2
  =known → rest
  =totals → add#1:amount
  =was → rest
  =without → sub#1:amount
live/money/between.ts
  .at → min#0:at | min#1:at
  .sum → sum | size
  =delta → sub#0:all | sub#1:drift
  =fits → most
  =isBeside → min#0:record | min#1:at | max#0:record | max#1:at
  =later → amount
  =left → sum | size
  =looked → price
  =most → price
  =now → size
  =sameWalkKey → made ×2 | moved ×2
  =tradedOf → before
  =tradingOf → traded | funding
  =worth → price
  stands() set#1 → sub#0:end ×2 | sub#1:until | sub#1:made
  stands() → made ×3
live/money/cash-day.ts
  .at → min#0:at | min#1:at | min#2:at
  =missing → value
  =passage → value
  =result → value ×3 | value.moved
live/money/cash-record.ts
  .amount → amount ×3
  .earned → earned
  =cents → amount
  =change → amount
  =changes → amount
  =cost → amount
  =earned → earned
  =n → amount
  =oldSavings → worth
  =oldWallet → wallet
  =receipt → proof.value
  =ref → proof.value
  =savings → closes.worth
  =wallet → closes.wallet
  cashRecord() → add#0:id ×3
live/money/cents.ts
  .cents → value
  .of → value ×3 | amount ×2
  =around → sub#0:whole | sub#1:coins
  =isPar → price
  =leaves → mayLeave
  =lying → onItsWay | value
  =may → sub#0:down | sub#1:over
  =others → sub#0:around | sub#1:down
  =over → add#0:down | sub#1:around
  =owes → value
  =own → amount ×2
  =rest → sub#0:total | sub#0:whole | sub#0:value | sub#1:amount
  =said → amount
  =savings → value
  =says → amount
  =takes → amount
  =under → sub#0:total
  =whole → value ×2 | amount
  =written → value | sub#0:whole | sub#1:coins
  writtenOf() filter#0 → onItsWay | value
live/money/closes.ts
  .price → open ×2
  .rows → openPrice | closePrice | highPrice | lowPrice
  =end → max#0:until
  =from → from
  =lists → open | high | low
  =ms → min#0:least
  =rows → open | high | low
live/money/coins.ts
  .amount → sub#0:amount | sub#1:old
  .bare → sub#1:fee | add#0:bare | add#1:bare | bare
  .cost → add#0:cost | add#1:paid | cost
  .fee → each.price | each
  .gain → sub#0:value | sub#1:cost
  .made → sub#0:fee | sub#1:bare | sub#1:share
  .many → add#0:many ×3 | add#1:many ×3
  .size → add#0:many | add#1:fee | add#0:size | add#1:size | size
  .value → add#0:value ×2 | add#1:value ×2 | sub#0:worth | sub#1:still
  = → sub#0:cost | sub#1:share
  =bare → sub#0:bare | sub#1:fee
  =cost → add#0:cost ×2 | add#1:paid | add#1:bare | cost
  =dollars → add#0:sum | add#1:amount
  =fees → add#0:fees | sub#0:paid | sub#1:bare | sub#0:fees | sub#1:buying
  =held → sub#0:sum | sub#1:many | add#0:held | add#1:many
  =left → add#0:held ×2 | add#1:many ×3 | add#0:many
  =many → add#0:sum | add#1:amount
  =now → add#1:many
  =off → sub#0:many | sub#1:amount
  =price → bare | size
  =put → add#1:amount
  =shareOf → many
  =soldInADay → traded | many
  =stays → many
  =steps → add#1:amount
  =was → add#0:ONE | add#1:change
  =worth → value
  boughtOf() dec#0 → value | amount
  cameBefore() compare#0 → many
  cameBefore() compare#1 → many
  countsAs() dec#0 → amount
  countsAs() → many | value
  dayOf() dec#0 → value | price | change24h | amount
  dayOf() str#0 → sub#0:value | sub#1:cost
  readSteps() → add#0:key | fee ×2 | fee.amount | add#0:steps
  unexplained() dec#0 → amount
  unexplained() put#1 → amount
  unlistedIn() dec#0 → amount | value
  unseenOf() dec#0 → amount
live/money/comes-to.ts
  =did → closed | cost
  =i → from
  =inside → from ×3
  =made → result
  =moved → amount | put | apart | cost
  =results → size | closed
  comesTo() → add#0:id
live/money/copied.ts
  .value → value
  =names → value
  copyReadAt() → value
  isUnconnected() → value
  mayHaveOthers() → value
  ofAnother() → value
live/money/crossing.ts
  .amount → amount ×4
  .going → value
  .takes → amount
  .unknown → unknown
  =all → value ×2
  =at → amount ×2
  =credited → value
  =crossingFrom → add#0:hash | value
  =held → amount
  =isSeen → one
  =till → value
  =where → one | amount
  =worth → asset
live/money/files.ts
  =inPercent → mul·half-up | mul#0:share
  =partial → fee | effect
  Correction of the time before → corrected
  Fees → fees
  From (UTC) → from
  Funding → funding
  Known amounts only → fee | effect
  Not listed yet → unlisted
  Opened (UTC) Closed (UTC) Market Side Size Entry Exit Net re → size | entry | exit | result | risk | against | favour
  Rounding → rounding
  Savings → savings
  Sent → out
  Time (UTC) What Detail Market Asset Amount Fee, USD Changed  → amount | fee
  To (UTC) → to
  Total → fee | total
  Trading → trading
  Transfers to and from sub-accounts, vaults, staking and loan → apart
  not known → effect | net
live/money/have.ts
  # keeps it back# .amount → sub#0:value | sub#1:leaves
  , due # → due
  .amount → add#0:amount | amount | sub#0:ZERO ×2 | sub#1:owed | sub#1:amount | worth ×2
  .cents → sub#0:ZERO ×2 | sub#1:owed
  .dollars → amount
  .free → free
  .interest → value.interest | trading.value | trading
  .value → amount
  =apart → asset | amount
  =aside → forCoins
  =at → onItsWay
  =beside → sub#0:lent | sub#1:owed
  =coins → value | coins.value
  =debt → sub#0:value | sub#1:owed
  =dollars → sub#0:asset | add#0:apart | add#1:lent | add#1:owed
  =due → due
  =free → free ×2
  =held → amount
  =incomplete → asset
  =keeper → exchange
  =leaves → leaves ×3 | value
  =left → sub#0:left ×2 | sub#1:own | sub#0:dollars | sub#1:amount
  =lent → asset | amount
  =lying → coins.value
  =mayLeave → sub#0:value | sub#1:held
  =others → asset
  =owed → owed
  =price → asset | where
  =read → wallet
  =refill → between.value
  =shown → amount
  =silent → wallet
  =stays → amount
  =sum → amount | value
  =total → value
  =unnamed → amount | sub#0:unnamed | sub#1:amount
  =value → value
  haveOf() filter#0 → to
  haveOf() lies#1 → between.value
  haveOf() noneBefore#0 → ideas
  haveOf() place#7 → wallet
  haveOf() setAside#2 → value
  haveOf() → trading | apart | wallet | savings | ideas | between.unknown
  parts() compare#0 → value
  parts() compare#1 → value
  together() filter#0 → amount
live/money/ideas-moves.ts
  .takes → amount
live/money/ideas.ts
  .made → value ×2
  .net → net
  .value → value
  .watch → add#0:tell
  =asksItsTrades → made
  =isMissing → value ×2
  =left → sub#0:total | sub#1:net
  =madeInAll → made.total | made | net
  =midnight → max#0:began
  =readsIdeas → value
  =today → made.today | made
  =worthOf → made.worth | made | worth
  =worths → value
  madeBy() dec#0 → net
  madeBy() row#2 → sub#0:total | sub#1:today
  madeBy() row#3 → fees
live/money/index.ts
  .all → total
  .amount → total | amount ×6 | sub#0:amount | sub#1:fee | worth ×2
  .apart → value | amount
  .buysCoins → free | value ×2
  .change → change24h
  .copied → value
  .dollars → total
  .each → mark
  .free → free ×2
  .in → value ×2
  .of → add#1:value
  .orders → value
  .out → value
  .price → mark
  .read → value ×2
  .separateDollars → amount
  .stays → up | value
  .takes → add#0:asked | add#1:fee.value | add#1:fee | amount ×5
  .value → value ×3
  .wallet → add#0:wallet | add#1:held
  .words → symbol ×2 | remaining
  =amount → amount | add#0:amount | add#1:amount
  =behind → asset | value
  =blocks → to
  =coinsBehind → value.moved | value | one ×2
  =counted → value
  =debit → add#0:id
  =everything → value.everything ×2 | value ×2 | everything
  =extra → value | equity
  =freeOf → free
  =heardAt → min#0:at
  =interest → interest
  =isTold → value
  =known → value
  =lands → sub#0:asked | sub#1:networkFee.value
  =last → value.stands | value
  =left → value.moved | value
  =lends → value ×2 | owed
  =lying → value ×2 | onItsWay
  =margins → value | margin
  =match → value | amount
  =mayLeave → value
  =mayLend → value
  =other → value ×2
  =owed → amount | owed
  =own → value
  =ownAccount → value
  =priced → value ×2
  =rows → value
  =separate → value
  =silent → value
  =sum → mayLeave
  =there → value ×2
  =till → value
  =total → add#0:sum | add#1:amount
  =unsaid → value
  =value → value ×2
  =waits → value
  =ways → amount | add#0:credit
  =whole → value.moved | value
  =worth → dollars | value ×2
  at # → price
  loadsLong() reached#0 → one
  loadsLong() → one ×2
  seenNow() → one ×4
  seenOf() or#0 → behind | ideas | savings
live/money/lists.ts
  .amount → fee | amount ×2 | row.amount
  .by → from
  .costs → costs
  .credits → value
  .fresh → value ×2
  .note → value
  .ordered → value
  .unread → value
  .with → from ×2 | to ×2
  = → min#0:at | min#1:at
  =all → value ×2
  =asked → value.from | now.value
  =came → value
  =door → value
  =found → proof.value | value
  =home → value
  =isListed → value
  =leftWallet → value
  =lies → value
  =newer → value ×2
  =passed → value
  =rows → value
  =sum → amount
  =take → value
  =up → value ×3
  =value → value
  =wholeOf → value
  leavesSpending() → value
live/money/loan-sold.ts
  .value → value ×2
live/money/lots.ts
  .cost → sub#0:bare | sub#1:fee | cost ×3 | add#0:own.cost | add#1:cost | own.cost | sub#0:own.cost | sub#1:own.cost
  .fee → add#0:fee ×3 | sub#0:paid ×2 | sub#1:bare ×2 | fee ×5 | add#1:fee ×2 | add#0:own.fee | own.fee | sub#0:fee | sub#1:fee | sub#0:own.fee | sub#1:own.fee
  .many → many ×3 | add#0:many | add#1:many | sub#0:many | sub#1:many
  .proceeds → sub#0:fee | sub#1:bare
  =both → add#0:a
  =cost → sub#0:proceeds | sub#1:gain
  =gain → made
  =held → add#0:held ×3 | add#1:many ×3 | sub#0:held | sub#1:wants
  =left → add#0:held | add#1:many
  =less → sub#0:value | sub#1:part
  =many → many
  =part → many ×2
  =steps → many ×2
  =unseen → sub#0:unseen | sub#1:held
  =wants → many | sub#0:wants | sub#1:many
  =whole → many
  atAverage() worth#1 → cost | fee
  firstInFirstOut() part#0 → cost | fee
  firstInFirstOut() → many
live/money/months-again.ts
  =apart → sub#0:sum
  =sums → sub#0:value
  =words → made | opening
  =worthOf → add#0:sum
  partsOf() many#0 → one
  partsOf() push#0 → from | to | made
live/money/months-kept.ts
  .months → value
live/money/months-savings.ts
  =from → to
  =point → value
  madeWithout() dec#0 → savings
live/money/months-shared.ts
  .at → to
  .until → sub#0:end | sub#1:was
  =at → to
  =pinsOf → made
live/money/months-spending.ts
  .fees → sub#0:fees | sub#1:fees | fees
  .in → add#0:net | add#1:gone
  .moved → moved
  .out → sub#0:out | sub#1:wentOut | sub#1:gone | out
  =all → from | add#1:start | add#1:end
  =apart → sub#0:apart | sub#1:seen | add#0:apart | add#1:apart
  =came → add#0:came
  =cameIn → add#0:cameIn | add#1:seen
  =endOf → to
  =fee → fee.amount | fee
  =fees → add#0:fees | add#1:fee
  =into → add#0:into | add#1:moves
  =lay → sub#0:came | sub#1:left
  =left → add#0:left | add#1:left | sub#0:left | sub#1:left
  =legs → moved | from | amount
  =lies → sub#0:now | sub#0:came | sub#1:left
  =momentsOf → from
  =moves → amount
  =net → sub#0:end | sub#1:start | sub#0:into | sub#1:out
  =out → sub#0:out | sub#1:moves
  =over → sub#0:ends | add#0:begins
  =own → from | to
  =paid → sub#0:left | sub#1:left | sub#1:out
  =rounding → add#0:rounding | add#1:over
  =seen → add#0:moves | add#1:fee
  =there → amount
  =wentOut → add#0:wentOut | add#1:seen
  inSpendingNow() dec#0 → value
  untoldIn() get#0 → from
live/money/months-unseen.ts
  .each → value | many
  .price → price | each
  =counted → each
  =each → asset | t | each
  =now → add#0:price | sub#0:many | sub#1:same | add#1:each
  =same → amount
  =worth → worth | add#0:worth | sub#0:now | sub#1:value
live/money/months.ts
  .amount → many
  .apart → apart
  .at → to
  .coins → sub#1:savings | add#0:coins | add#1:rounding
  .deposits → add#0:deposits
  .fees → fees
  .funding → funding
  .out → out
  .prices → costs
  .savings → savings
  .trading → trading
  .value → worth
  .worth → sub#0:worth ×2 | sub#1:since | sub#1:told
  = → add#1:over
  =before → amount
  =corrected → sub#0:worth ×2 | sub#1:start ×2 | sub#1:told
  =countedWith → unlisted
  =end → worth
  =fresh → unlisted
  =madeAt → made
  =many → sub#0:many | sub#1:before
  =over → sub#0:end | sub#1:corrected
  =price → costs | asset | t
  =savings → sub#0:savings | sub#1:savings
  =since → sub#0:now
  =start → value
  =then → asset | at
  =told → price
  =worth → one
  Activity since # is unknown right now. → to
  edgesSince() → add#0:begins
live/money/moved.ts
  # at → amount
  .amount → amount ×5 | sub#0:came | sub#1:cost | gross | fee.beside | fee | add#0:did | add#1:owes | sub#0:amount | sub#1:paid
  .asset → fee ×2
  .beside → fee | sub#0:paid | sub#1:inside
  .cost → add#0:amount | add#1:fee | add#0:lands | add#1:inside
  .crosses → amount
  .gets → gets
  .gross → amount | add#0:lands | add#1:inside
  .lands → sub#0:amount ×2 | amount | sub#1:networkFee.value
  =aloneIn → fee
  =amount → amount ×3
  =behind → to
  =both → left | amount
  =by → proof.value
  =diff → sub#0:lands | sub#1:amount
  =each → price
  =eligible → to ×2
  =elsewhere → elsewhere
  =fromAnother → others
  =i → amount
  =ideaOf → net | fee
  =interest → interest
  =into → wallet
  =isLinks → other ×3
  =isSavings → savings
  =kept → sub#0:amount | sub#1:amount
  =known → value
  =lands → gross ×2 | amount
  =legs → amount
  =less → sub#0:amount | sub#1:amount | fee
  =links → other
  =list → value
  =name → other
  =out → funding | ideas.made | ideas
  =own → to
  =paid → add#0:fee.inside | add#0:fee | add#1:fee.beside | add#1:fee | sub#0:gross | sub#1:amount
  =signed → left
  =spent → to
  =swap → size ×2
  =toWallet → to
  =whose → theirs ×3 | to | from
  To # → to ×2
  at # → price
  fee .amount → amount
  funding .amount → amount
  funding .funding → amount
  handedIn() of#0 → amount
  handedIn() → add#0:by
  moved to # → ideas
  movedOf() isProtected#0 → to
  movedOf() of#0 → amount ×6
  movedOf() set#0 → value
  movedOf() → add#0:hash | add#0:id ×3 | add#0:line.id | apart | costs
  trade .amount → realisedPnl ×2 | add#0:net | add#1:cost
  trade .closed → add#0:net | add#1:cost
  transfer .amount → sub#0:amount | sub#1:paid
  transfer .more → place
  transfer deposit .amount → amount ×2
  transfer deposit .at → min#0:at ×2
  transfer deposit withdrawal .more → with
  transfer deposit withdrawal .other → from
  transfer deposit withdrawal .words → amount
  transfer withdrawal .amount → cost
  transfer withdrawal .other → to ×2
  transfer withdrawal .words → gross
  your wallet # → address
live/money/moves.ts
  .address → other ×4
  .amount → amount
  .arrives → sub#0:gross | sub#1:inside
  .bankDelivery → gets
  .id → other
  .lastSent → max#1:at
  .left → add#0:gross | add#1:amount
  .name → other
  .where → to
  =beside → fee
  =comesOff → fee ×3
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
  .sentAt → from
  =asksFrom → max#0:last | max#1:one
  =asksNext → max#1:ASKS_SOONEST_MS | min#1:ASKS_EVERY_MS
  =before → max#0:before | max#1:block
  =by → sub#0:worth ×2 | sub#1:worth ×2
  =changes → up | rest ×4
  =counted → left ×5 | whole
  =had → amount
  =holds → amount
  =isBy → add#0:step | add#1:step
  =landed → way.to | way.amount | left
  =landedBy → min#0:landedBy | min#1:block
  =late → left
  =mayBeProtected → up ×2 | wallet | rest
  =mayBeTheirs → up | savings | rest ×2
  =off → sub#0:amount | sub#1:step | sub#0:step | sub#1:amount
  =rest → sub#0:rest | sub#1:amount
  =whole → whole ×4 | departs.whole
  =worth → worth
  byBlock() → left
  createOnce() → value | add#0:id | left
  explains() dec#0 → way.amount
  explains() → add#0:key
  heardAt() → before ×2
  isApart() compare#0 → add#0:by | add#1:by
  isApart() → worth ×2 | left | whole ×3
  moved() → rest
live/money/orders-wallet.ts
  .amount → add#0:amount
  .asset → gives | got ×2
  =lineOf → gives.amount | gives | got.amount | got
  inOrders() lies#1 → value
  inOrders() → value ×2
  ordersTraded() → value
live/money/over-circle.ts
  .amount → amount
  .fee → fee
  =it → sub#1:amount
live/money/past.ts
  .apart → add#0:apart | add#1:apart
  .crossed → add#0:crossed | add#1:crossed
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
  .worth → add#0:worth | add#1:value | sub#0:worth | sub#0:rest | sub#1:result | add#1:dollars | sub#1:priced | worth
  =all → sub#0:deposits | sub#0:withdrawals | sub#0:apart | sub#0:fees
  =alone → min#0:beside
  =both → value
  =by → add#0:coins | add#1:made
  =byPrice → add#0:SMALL
  =coins → sub#0:worth | sub#1:worth | sub#1:rest
  =dollars → amount ×2
  =each → asset ×2 | at ×2 | each.price | each
  =end → value
  =fee → fee
  =fees → sub#0:fees | sub#1:cost
  =firstKept → min#0:Infinity
  =from → max#1:from
  =futures → sub#0:futures | sub#1:fees | add#0:futures | add#1:amount
  =gone → worth
  =halves → proof.value
  =inCoins → value
  =inTrading → amount
  =inWallet → amount
  =isPlain → amount
  =isSame → moved ×2 | price ×2 | told ×2 | amount ×2 | from ×2
  =last → value
  =lay → add#0:then | add#1:by
  =left → sub#0:left | sub#1:own | sub#0:dollars | sub#1:worth | sub#1:made
  =made → sub#0:worth | sub#1:worth
  =more → add#0:until | add#1:drift | sub#1:wrote
  =names → each ×2
  =others → sub#0:sum | sub#1:coins | add#1:fees
  =own → worth
  =priced → sub#0:more | sub#1:off
  =put → add#0:put | add#1:value
  =rest → sub#0:all | sub#1:dollars | add#0:rest | add#1:value
  =result → add#0:until | add#1:drift
  =rows → each ×2
  =sum → add#0:sum | add#1:amount
  =takes → max·0 | max#1:amount
  =there → worth
  =times → sub#1:value | sub#0:end | sub#1:last
  =told → value
  =touches → fee
  =unsaid → add#0:inWallet | add#1:wallet
  =value → value
  =waits → amount
  =whole → cents
  =worth → value
  =worthIn → each.price | each | asset | at
  coinsOf() forEach#0 → cents
  coinsOf() str#0 → made
  feeOf() #0 → fee
  feeOf() → fee.amount | fee
  feesBefore() → moved
  madeOf() set#1 → sub#0:end
  pastOf() heldBy#1 → last
  pastOf() → last
  putInto() map#0 → add#1:rest
  sinceRange() slice#0 → max·0
  wayBack() set#1 → add#1:value
  worthAt() times#0 → amount
  worthAt() → amount
live/money/place-dollars.ts
  placeDollars() flatMap#0 → dollars
live/money/protected.ts
  .amount → amount
  .at → value ×2
  .block → min#0:block | min#1:block
  .keys → value
  .paid → value
  .to → to
  .unproven → value
  .value → value ×2
  =all → value ×2
  =came → from | amount
  =clock → value
  =coins → value
  =inWallet → value | amount
  =lands → sub#0:amount | sub#1:networkFee.value
  =said → to
  landedInProtected() → add#0:came
  outOfProtected() get#0 → paying
  protectedReads() → value
live/money/reads.ts
  .amount → withdrawable
  .at → value
  .data → value
  .into → value
  .leaves → value ×2
  .unread → value
  .value → value ×3
  =aside → value
  =block → value
  =blocked → value
  =byUs → value
  =coins → value
  =day → value
  =held → value
  =home → value.wallet | value
  =homeNow → value.wallet | data.value
  =known → value
  =late → value
  =made → min#0:everyMs | min#1:FAILED_MS
  =of → min#0:everyMs | min#1:FAILED_MS
  =up → value
  mayLeaveOf() → withdrawable
  nodeOf() → value
  spending() → value
  staysHome() → value
  theirWallets() → data.value | value | wallet
live/money/recalled.ts
  createRecall() → one ×2
live/money/rooms.ts
  .because → value
  .dollar → value
  .gaps → value
  .into → value ×2
  .label → value
  .leaves → value ×2 | value.leaves
  .leaving → add#0:networkFee | add#1:beside
  .move → move
  .moved → moved
  .movedByUs → value
  .openedAt → from
  .ownFee → value
  .profit → unrealisedPnl
  .sentByUs → value
  .since → value
  .watch → add#0:onChange
  = → min#0:at | min#1:at
  =all → value
  =coming → value ×2
  =crossed → from | to
  =daysFor → value ×2
  =drawn → value
  =gaps → value
  =isCopied → value
  =main → up
  =moved → open
  =ours → value
  =out → value ×5
  =price → value.moved | value
  =ready → value
  =said → value
  =since → min#0:first | min#1:first.t | min#1:value
  =terms → value
  =text → value
  =told → value ×2
  =toldAll → value
  =value → value
  =volume → volume.value | account.volume
  =years → value
  file() → value
  nextTier() said#0 → perpetual.takerFeeBps | perpetual.makerFeeBps
  ratesOf() mine#0 → takerFeeBps | makerFeeBps
  ratesOf() mine#1 → takerFeeBps | makerFeeBps
live/money/savings.ts
  .value → value
  .watch → add#0:tell
  .worth → worth
  =away → away
  =due → value
  =dueFrom → from
  =isIn → worth
  =passed → value
  =read → value
  =reading → value
  =savingsAt → value
  =waysOfSavings → value
  inSavings() → value
live/money/settled.ts
  .watch → add#0:onChange
  =more → from ×2
  =onPage → from
live/money/spans-sum.ts
  .apart → sub#1:crossed
  .fees → add#0:fees | add#1:fees
  .into → add#0:into | add#1:into
  .last → last
  .put → add#0:put | add#1:put
  .t → max#0:last
  .worth → add#0:worth | add#1:worth
  =from → from
  =isAbout → sub#0:a | sub#1:b
  =most → add#0:CENT
  =worth → add#0:worth | add#1:crossed
  worthThen() BigInt#0 → add#1:max·1
  worthThen() → add#0:from | sub#0:to | sub#1:from
live/money/spared.ts
  .amount → amount
  .value → value ×2 | sub#0:value ×2 | sub#1:value
  =isOwn → value
  =isSmall → value
  =leaves → mayLeave
  =may → most
  =mayLeave → mayLeave
  =more → sub#0:leaves | sub#1:may
  =of → mayLeave
  mostOf() → value.most | value
live/money/spent.ts
  .back → cents | waits
  .fee → waits
  .sum → cents
  .taken → add#1:waits
  .waits → waits
  =amount → cents
  =left → sub#0:ZERO
  deposit withdrawal .amount → sub#0:ZERO | sub#1:taken
  moreOf() → sale
live/money/stands.ts
  .everything → everything ×2
  .exchange → seen.exchange
  =all → value.trading | value
  =before → wallet
  =ideas → ideas ×3
  =lost → value
  =passed → value | savings
  =said → value ×2
  =same → trading | ideas | savings | wallet ×2
  =savings → savings ×3
  =silent → wallet
  =trading → trading ×2
  =wallet → wallet
  createStands() → value
  filled() filter#0 → wallet
live/money/statements.ts
  .apart → apart
  .at → min#0:at
  .corrected → corrected
  .fees → fees
  .flying → value.worth | value
  .from → min#0:from
  .funding → funding
  .holdings → value
  .in → add#0:in | add#1:brought
  .months → value ×2
  .moved → value.moved ×2 | value ×2
  .opening → value
  .out → out
  .past → value
  .rounding → rounding
  .said → value
  .savings → savings
  .start → add#0:idle | sub#0:start | sub#1:brought
  .to → max#0:to
  .trading → trading
  .unlisted → unlisted
  .why → value ×3
  = → min#0:at | min#1:at
  =apart → add#0:apart | add#1:goes
  =brought → start
  =came → start
  =counted → value
  =end → add#0:idle | add#1:end | add#0:end ×2 | add#1:goes | add#1:left
  =everything → value.everything | value
  =gaps → value
  =idle → end
  =isUsed → one
  =last → one ×2
  =left → sub#1:end
  =lies → value ×2 | worth
  =months → apart | rounding | unlisted
  =ofOne → value
  =paper → value ×2
  =rounding → add#0:rounding | add#1:left
  =unlisted → sub#0:end | add#0:unlisted | add#1:left
  =waits → corrected
  =whose → value
  standingNow() → one ×2 | one.value
  toldNow() → one ×2 | one.value
  “Came in” has the # that lay in → start
live/money/tax-file.ts
  .cost → own.cost
  .fees → own.fee
  .net → fee | cost | fees ×2 | closed | funding
  =gain → cost
  =halves → funding
  =left → sub#0:left | sub#1:share
  =many → took | many
  =older → fee
  =parts → fee | took
  =plus → add#0:sum | add#1:value
  =rated → rate
  =unknownFee → took.fee | took | fee
  =unknownNet → net | funding
  =worth → rate
  Amount → many
  Coins you sold, before fees → gain
  Days held Last bought → took.cost | took ×2 | gain | took.fee | fee | net
  Days held → took | sale
  Ended → closed ×2 | funding ×2 | fees ×2
  Entry → entry
  Exit → exit
  Fees → took.fee | took | fee | fees ×2
  Funding → funding ×2
  Futures, before funding and fees → closed
  Net result → sub#0:app | sub#1:listed
  Rate of → took | own.cost | own.fees ×2 | own.net ×2 | own.closed | own.funding
  Size → size
  Together, USD In the lists above Not in them In the app What → sub#0:all | sub#1:here
  When bought: ## → took
  ratesOf() dec#0 → usd
  ratesSince() reduce#0 → min#0:first
  yearFile() dec#0 → sold | sub#0:closed | sub#1:sold | booked
live/money/then.ts
  .asset → value
  .at → value | min#0:at | min#1:at | min#2:at | min#3:at
  .day → made
  .dayExact → exact
  .end → value ×2 | pnl.value
  .first → min#0:at | min#1:first
  .from → from
  .interest → value.interest ×2 | value ×2
  .keptAt → made
  .last → max#0:at | max#1:last | last | value
  .legs → fee
  .lies → in.worth | value ×2
  .lists → value
  .made → sub#0:last | sub#1:first
  .mark → markPrice
  .moved → value.moved | value | moved ×4
  .note → value ×3
  .one → value.whole | value
  .open → value
  .paid → moved
  .passages → value
  .past → value
  .size → size
  .together → value
  .v → worth
  .value → value ×10 | value.fees | max#0:first | max#1:value | max#2:from
  .whole → value
  .worth → value ×2 | sub#1:aside
  =aside → value
  =assetsIn → fee
  =away → value
  =began → accountValue.value | value
  =begin → value ×2
  =behind → value ×3
  =by → value ×2 | by
  =counts → value
  =dark → value
  =dayAgo → mark | change24h | add#0:ONE | add#1:change
  =dollars → onItsWay | amount
  =drift → value ×2
  =early → made.size | made
  =empty → value
  =ends → value
  =equity → add#0:gross | add#1:value.beside | add#1:value
  =estimated → moved
  =explained → value.moved | value ×4
  =fees → value
  =first → value ×2
  =firstInWallet → min#0:least | min#1:at
  =firstMove → min#0:least | min#1:at
  =gap → value
  =gross → value
  =grown → value.grown | value
  =held → moved | value
  =here → onItsWay
  =hidden → value
  =hiddenIn → amount
  =holdings → value
  =holdsOn → coins.value | amount
  =inSpending → value
  =isAfter → moved
  =isLate → value
  =isOlderInOrders → amount | value
  =isOneSided → value ×2
  =isOver → price
  =isSame → size ×4
  =isSilent → value
  =isUnknown → value ×2
  =joined → value.whole | value
  =known → value ×5
  =last → value
  =lastDay → value
  =lastPrice → price
  =left → value
  =lie → value
  =lies → value ×4 | onItsWay
  =missed → value
  =moved → value ×2 | in.moved
  =older → moved
  =open → each | add#1:traded | value
  =openIn → size | markPrice
  =paid → moved
  =passed → moved
  =pastFor → value
  =pnlOf → value
  =priceOf → price
  =priceThen → asset ×2 | at ×2
  =recorded → value
  =records → value
  =rows → value ×2
  =said → value
  =sameAgos → size ×2
  =seenPrice → one
  =shared → moved
  =silent → value
  =spent → onItsWay | value
  =steadyEndsPrice → price
  =told → sub#0:dollars | sub#1:unpaid
  =traded → value ×2
  =trades → value ×2 | in.moved
  =unpriced → fee | each | value
  =unseen → value
  =until → pnl.value | value
  =value → value
  =was → one | before
  =why → value ×2
  =worth → amount | price | accountValue.value | value
  aheadOf() dec#0 → value ×2
  aheadOf() → accountValue.value ×2 | sub#0:is | sub#1:was
  closesBy() set#1 → value
  driftNow() dec#0 → value ×2
  driftNow() → add#0:drift | add#1:unpaid
  groundFor() derive#0 → one
  groundNow() derive#0 → value ×2
  missedOf() set#1 → add#0:was | add#1:size
  seenBy() seenAt#0 → value
  sharedCloses() → value ×2
  steadyCloses() → one ×2
  steadyPrice() → one ×2 | one.price
live/money/together-sums.ts
  .at → min#0:at
  .coins → wallet | trading
  .is → value ×3
  .moments → value
  .on → add#0:on | add#1:rest
  .others → value
  .ours → ours
  .stopped → value
  .unknown → unknown
  .worth → worth
  = → min#0:at | min#1:at
  =before → one
  =began → value
  =by → sub#0:lies | sub#1:last.worth | sub#1:last
  =exact → everything
  =fees → value
  =fly → value.worth ×2 | value ×2
  =flying → add#1:worth
  =is → began
  =isApart → value.apart ×2 | value ×2
  =isLong → one ×2
  =isPart → value.unknown | value ×3 | stands.part | value.stands
  =lacksOne → stands.everything | stands
  =lists → value.moved | value
  =loose → value
  =missing → sub#0:ZERO
  =near → sub#0:rest
  =open → open
  =own → value.everything | value
  =rest → sub#0:everything | sub#1:own
  =rows → open | value
  =said → value
  =silent → stands
  =stands → sum | stands.everything | stands | everything
  =total → value ×2 | value.unknown | one ×3
  =unsaid → value
  isNothing() dec#0 → value.everything | value
  isNothing() → value.everything | value ×2 | value.moved
live/money/together.ts
  .at → value
  .everything → everything | value.everything | value
  .here → value.everything | value
  =began → began ×2
  =drawnTogether → open
  =elsewhere → others
  =isAlone → value
  =isCopy → value
  =isKnown → value ×2 | value.everything
  =isWhole → everything
  =known → value
  =main → value
  =mine → value ×2
  =more → value
  =own → have
  =theirs → value
  =total → total
  =unread → value
  =unreadOf → value
  =value → value
  =withAll → value
  =withTotal → value
  changeUntil() → value
  overAll() sum#0 → value
  toldOnce() map#0 → add#0:crosses
live/money/told.ts
  .costs → costs
  .from → min#0:from | min#1:from
  =costs → costs
  =from → from
  =newest → max#0:last | max#1:at
  =paid → costs
live/money/unlisted.ts
  .lay → max#0:at | max#1:at
  .left → sub#0:dollars | sub#0:amount
  .made → sub#0:last | sub#1:made
  .most → most | left
  .next-funding → funding
  .next-withdrawals → withdrawals
  .worth → value
  =amount → amount
  =dollars → sub#0:amount | sub#1:value.interest | sub#1:value
  =each → value | amount
  =here → value | onItsWay
  =inOpen → value | unrealisedPnl
  =inWallet → add#1:amount
  =isMore → each ×2 | left
  =isOld → value ×2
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
  .fee → circle.fee
  .feeWords → circle.fee
  .most → amount ×2
  .off → coin | most ×2 | asset
  .takes → into.takes
  =door → value
  =fee → add#0:cost | add#1:kept
  =holds → value | amount
  =least → add#1:CENT ×2 | add#0:fee
  =most → amount ×2
  =why → asset | amount | least
  =words → dollar | may | least
  costOf() of#0 → add#0:networkFee.value | add#1:fee.value | add#1:fee
  to # and → exchange
  to # → exchange ×2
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
  =size → lotSize ×6 | mul·floor | mul#0:coin | mul#1:share | div·floor | div#0:mul·floor | mul#0:dollars | mul#1:amount | div#1:limit
  =sizeWithin → div·floor | div#0:spend | div#1:limit
  =smallest → mul·ceil | mul#0:least
  =typed → give ×2
  =wants → div·ceil ×2 | div#0:amount ×2 | div#1:mul·floor ×2 | mul#0:at | sub#0:ONE | sub#1:div·ceil | div#0:bps | mul#0:best | mul#1:kept
  =worth → mul·ceil | mul#0:size | mul#1:limit
  Below the smallest increment of # → lotSize ×2
  buy() → have
  now, about # → mul·ceil | mul#0:least | mul#1:best
  sell() → have
  sizeOf() dec#0 → ask | bid | limit
  swapOf() dec#0 → ask | bid | limit
  told() dec#0 → bid | ask
  tooSmallToBuy() dec#0 → minOrderNotional
  trades in increments of #. Enter → lotSize ×2
  waitingFor() → have
live/moves/coin-figures.ts
  , at least # → worst
  , at most # → worst
  . You receive # → gets
  .gets → sub#0:size | sub#1:fee | sub#0:gross | sub#1:both
  .gives → add#0:gross | add#1:extra
  .gross → mul·floor | mul#0:size | mul#1:average
  .slippage → mul·half-up | mul#0:size | mul#1:best
  .value → value ×2
  .venue → mul·ceil ×2 | mul#0:fee ×2 | mul#1:average ×2
  .worst → mul·ceil | mul#0:size | mul#1:limit | add#0:most | add#1:extra
  =apart → sub#0:a | sub#1:b | sub#0:b | sub#1:a
  =average → average
  =both → add#0:venue | add#1:own
  =gets → sub#0:size | sub#1:fee
  =gross → mul#0:size ×2 | mul#1:best | mul·ceil | mul#1:average
  =left → sub#0:free | sub#1:size
  =own → amount.value | builderFee.amount
  =sellsAll → add#0:coin | add#1:kept
  =shareOf → div·ceil | div#0:mul·ceil | mul#0:value | mul#1:bps | div#1:BPS
  =slippage → mul·half-up ×2 | mul#0:size ×2 | mul#1:best ×2
  =upTo → add#0:down
  =worst → sub#0:mul·floor | mul#0:size | mul#1:limit | sub#1:both
  at market for about # → gives | gets
  estimate() dec#0 → ask | bid | limit
  fixed() dec#0 → size | limitPrice | bestPrice.price | venueFee.amount | fill.amount
  ownRate() dec#0 → value ×2
  wordsOf() paysCents#0 → add#0:fees.venue | add#0:fees | add#1:fees.own | add#1:fees
  wordsOf() str#0 → size | limit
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
  =size → lot
  =stands → triggerPrice
  =sum → add#0:all
  =was → triggerPrice
  Your stop loss at # is unchanged. → triggerPrice
  after fees of about # → fee
  all of it is worth less than # → least
  is below the smallest increment of #. → lot
  sameStops() some#0 → triggerPrice ×2
  stop loss at # has already triggered. C → triggerPrice
  stop loss at # → triggerPrice
live/moves/coins.ts
  .amount → size | gets
  .ask → ask
  .bid → bid
  .fee → add#0:fees.venue | add#0:fees | add#1:fees.own | add#1:fees
  .filled → filled
  .marginUsed → marginUsed
  .platform → fees
  .preview → slip
  .price → limitPrice | average
  .problems → size | lotSize
  .size → size
  .slippage → slippage
  .until → min#0:lives | min#1:REVIEW_MS
  .value → gross
  .venue → fees
  .words → left ×2
  .worst → amount | limit
  =after → add#0:before | add#1:gives | add#1:gets
  =answers → from | to | spend ×2
  =apart → sub#0:after | sub#1:before | sub#0:before | sub#1:after
  =asPreview → size | lotSize
  =asks → builderFee.bps
  =before → dollars
  =bounds → add#0:best | add#1:run | sub#0:best | sub#1:run
  =fits → size
  =follows → size
  =limit → tickSize | limit | limitPrice
  =limited → from | to
  =most → value
  =now → size
  =onSigned → left
  =own → slip
  =price → owner | up | pair | sized | around
  =run → mul·floor | mul#0:best | mul#1:slip
  =short → limit
  =spend → mul·ceil | mul#0:size
  =upTo → data.value
  =way → from | to
  =why → worst
  Amount changed from # to → size
  Only # of → filled
  Price changed from # to → average
  This needs up to # → worst
  ce can move before it fills. Available: # → dollars
  changed() → sub#0:limit | sub#1:average ×3 | sub#0:average ×3 | sub#1:limit | add#0:fees.venue ×2 | add#0:fees ×2 | add#1:fees.own ×2 | add#1:fees ×2
  outcomeOf() dec#0 → filled
  outcomeOf() → figures.size
  preview() asPreview#3 → slip
  priced() runsTooFar#0 → limitPrice
  sendInTurn() over#0 → result | left
  shownAs() → data.value
  to # → size | average
  tooFar() dec#0 → bestPrice.price | price | slip
live/moves/index.ts
  # The same step accepts ou → stops
  .agreed → data.value
  .ask → value.ask | value
  .bid → value.bid ×3 | value | data.value ×2
  .feeAgreed → data.value
  .glance → up
  .has → data.value ×2
  .have → data.value ×2 | balances.value | mode.value
  .limit → value | tickSize
  .lotSize → lotSize
  .minOrderNotional → minOrderNotional
  .orders → data.value
  .pairs → data.value
  .pricesAway → feed.value
  .tickSize → tickSize
  =listed → data.value
  =mine → value
  =most → slippageCapBps.value
  =permissions → value
  =row → data.value ×3
  =words → stops
live/moves/left-behind.ts
  =pair → to ×2 | from ×2
live/moves/listed.ts
  # · # fee# .amount → arrives
  =crossed → value
  =mine → value
  =one → value
  =receipts → value | elsewhere | proof.value
  =tx → proof.value
  =ways → value
  movesOf() together#1 → value
  · # fee → amount | asset
live/moves/owned.ts
  .agreed → agreed
  .bid → bid
  .cost → cost ×3
  .covers → div·floor | div#0:sold | div#1:size
  .has → value ×2
  .least → minOrderNotional
  .lot → lotSize
  .price → triggerPrice
  .size → amount
  .stop → triggerPrice ×2 | bps
  .stops → stops
  .takerFeeBps → makerFeeBps
  .target → price
  .up → up
  .value → fee | value ×2
  =costOf → bought.cost | amount | div·ceil | div#0:cost | div#1:amount
  =held → add#0:sum | add#1:remaining
  =last → stops | triggerPrice
  =live → stops | triggerPrice ×2
  =mine → value
  =own → spot.takerFeeBps | value
  =rate → takerFeeBps
  =rest → mul·ceil | mul#0:whole | mul#1:triggerPrice | least
  =row → data.value
  =salesIn → trigger | price ×2
  =size → amount
  =sold → stops
  =target → price
  =totalOf → total
  =whole → lot
  =withFailed → value
  at # triggered and didn’t sel → stop
  coinFee() → value
  createOwned() live#1 → data.value
live/moves/rule-engine.ts
  =changed → stop
live/moves/sending/book.ts
  .id → min·1
  .key → min·1
  .owner → min·1
  .watch → add#0:onChange
live/moves/sending/by-us.ts
  .pays → add#0:id
  =fate → by
live/moves/sending/hands-in.ts
  .value → value
  =isPlay → value ×3
  =madeNow → data.value
  =ours → wallet | first.wallet
  =own → wallet
  goesThroughUs() → value ×3
live/moves/sending/index.ts
  .amount → amount
  .byUs → value
  .fee → fee ×2
  .flying → to
  .frozen → value
  .has → amount ×2
  .landed → to
  .may → sub#0:may
  .ownFee → value
  .places → value
  .price → mark
  .staysTheirs → data.stays
  .value → value | data.value | by
  .verified → value
  .watch → add#0:onChange
  =behind → to ×2
  =door → up
  =facts → value ×2
  =handedIn → value
  =holds → amount | coins.value
  =look → value
  =match → value
  =nobodysNow → value
  =othersGlance → value
  =outNow → value
  =outOf → value
  =people → value
  =priced → value
  =pursesGlance → up
  =route → value
  =tillGlance → value ×2
  =trades → value
  =value → to
  =waits → value
  =whole → from
  passedOn() one#0 → to ×2
  passedOn() one#2 → amount ×2
live/moves/sending/own-fee.ts
  .value → amount
live/moves/sending/pace.ts
  =one → value
live/moves/sending/pay.ts
  .ceiling → ceiling
  =at → waits
  =ours → wallet
  =pay → waits
  =wallet → wallet
live/moves/sending/person.ts
  =alike → to
  =before → to
  This is not #, which you sent to befor → alike
live/moves/sending/raise.ts
  =inWei → decimals
  =never → decimals
  =step → max·0
  =wants → amount
  =was → most
  The fee is now at most # → most
live/moves/sending/rows.ts
  # to → coin
  .amount → amount ×2
  .expected → takes
  .fee → fee
  .most → raise.most | raise
  =amount → amount
  =arrived → out
  =arrives → sub#0:amount | sub#1:fee
  =atMost → fee
  =isSame → move
  =late → takes
  =matches → value
  =one → value
  =them → to
  =there → to
  =to → to
  =tx → out
  =unread → takes
  =what → amount | coin
  You raised the network fee to at most # → gas.most | gas.coin
  at # → to
  · # fee → fee | coin
live/moves/sending/send.ts
  # arrives → arrives | coin
  . # arrives there → arrives | coin
  . # charges → exchange
  .amount → amount ×8
  .ceiling → most
  .fee → fee
  .gas → amount
  .has → gas.amount
  .may → sub#0:may | sub#1:waits | sub#0:has
  .onSigned → add#0:id
  .ours → ours ×2
  .signed → amount | arrives
  .stays → stays
  .takes → takes
  .terms → data.value
  .to → to
  .words → takes ×3
  : # before, → was | coin
  =coming → by
  =facts → data.value ×2
  =fits → to
  =gas → amount ×3
  =goal → to
  =here → to
  =left → entry.to | entry
  =list → data.value
  =may → withdrawable | sub#0:token.amount | sub#1:waits
  =other → amount ×2
  =paid → owner
  =payday → payday
  =price → asset
  =purse → amount ×2
  =safe → to | payday | amount
  =sameWay → amount ×2
  =shares → size
  =signed → sub#0:amount | sub#1:beside
  =to → to ×2
  =trades → data.value
  =turn → raise
  =units → amount ×4
  =what → amount | coin
  Circle keeps # now. → circle.fee | coin
  Circle transfers it for a fee of # → fee | coin
  It arrives at # once the network confirm → to
  Move # from trading to Spending → amount | coin
  Move # from your wallet to Spen → amount | coin
  Move # from your wallet to trad → amount | coin
  Once more: # → amount | coin
  Send # from trading to → amount | coin
  Send # from your wallet to → arrives | coin
  Take # out of trading. → amount | coin
  The fee is # now, and you saw → coin
  The network’s fee went up to about # → amount
  You sent # this way at → amount | coin
  Your wallet allows Circle to take #, once → amount | coin
  Your wallet signs for #. → signed | coin
  at # → to
  before, # now → is | coin
  can be spent#. → takes
  charges # on top → coin
  deposit() no#1 → stop
  from Spending to your wallet. # arrives there on → arrives | coin
  from trading to Spending. # can be spent → arrives | coin
  goes() → add#0:id
  gone() dec#0 → amount | add#0:amount | add#1:fee.value | add#1:fee
  leave() → done
  listed() → data.value
  lookNow() findDeposit#2 → data.value
  lookNow() mined#2 → data.value
  moreNow() dec#0 → add#1:beside
  moreNow() → add#0:networkFee | add#1:beside
  next.# → stop ×2
  now, and you saw #. → coin
  out of trading. # arrives in your wallet → arrives | coin
  outNow() listed#0 → owner
  outNow() → data.value
  payout() → add#0:id
  rememberPayday() recorded#2 → amount
  rememberPayday() → payday
  replied() → done
  reviewFill() limit#1 → amount
  reviewIn() no#1 → stop
  reviewTo() limitTo#2 → arrives
  trading through your wallet. It arrives#. → takes
  wroteArrival() → add#0:id
  your wallet to Spending. It can be spent#. → takes
live/moves/sending/ways.ts
  # to Circle for the transf → circle.fee | coin
  # to → fee | coin
  .fee → circle.fee ×2 | fee
  .from → from
  .least → add#0:networkFee | add#1:beside | add#1:CENT ×2
  .most → cut#0:may ×4 | cut#1:decimals
  .takes → takes ×4
  .to → to
  =after → add#0:before | add#1:by
  =asked → most | amount
  =before → value
  =cut → min·18 | min#1:places
  =fee → add#0:networkFee | add#1:beside | add#0:fee | add#1:fee
  =lands → sub#0:amount | sub#1:fee
  Available in # now: → from
  Enter more than the fee of #. → asset
  Minimum #. Less is not credited an → asset
  Nothing available in # right now. → from
  and #. → to
  can be sent from #. → from
  can move between # and → from
  costOf() dec#0 → networkFee.value | fee.value | fee
  doesn’t credit or return deposits below #. → least | coin
  now: #. → asset
  previewOf() dec#0 → most | fee | least
live/next-door.ts
  =awayNextDoor → value | away ×2
live/notes.ts
  .now → began
  .watch → add#0:onChange
  =noted → value
live/orders/as-it-stands.ts
  =beyond → value ×2
  =ended → value
  =open → open
  =rests → value
  =value → value
live/orders/aside.ts
  .equity → equity ×2
  .free → free
  .price → price
  .sent → amount
  =closes → add#0:sum | size
  =counts → part ×2
  =free → free | withdrawable
  =here → trigger
  =inFull → price
  =liesApart → whole
  =list → part
  =more → heldMore
  =mostAside → sub#0:worth
  =needs → add#0:margin | add#1:own
  =oneBalance → whole
  =opens → trigger
  =own → value | unrealisedPnl
  =reckoned → remaining | amount
  =results → add#0:sum | add#1:unrealisedPnl
  =said → sub#0:worth | sub#1:free
  asideShown() str#0 → add#0:margin | add#1:futures | add#1:coins
  bareMargin() dec#0 → margin | unrealisedPnl | summary.equity | summary.free
  behindTrade() dec#0 → margin | unrealisedPnl
  behindTrade() → add#0:margin | add#1:result
  belowZero() dec#0 → equity
  besideMargin() dec#0 → margin
  besideMargin() map#0 → sub#0:all
  exitsHold() dec#0 → size | markPrice | margin
  exitsHold() larger#0 → sub#1:more
  freed() map#0 → sub#0:now | sub#1:then
  keptIn() → add#0:least | add#1:closing
  needed() → add#0:margin | add#1:waits | add#1:beside
  setAside() dec#0 → summary.equity | summary.free
live/orders/at-once.ts
  =mostOf → noBetter#0:div·floor | div#0:most | div#1:rate | min#1:AT_ONCE_MOST
live/orders/change.ts
  # of it has filled already → filled ×2
  .after → after
  .at → trigger.price | trigger
  .coin → add#0:coin | add#1:locked
  .dollars → add#0:dollars | add#1:locked
  .entryAt → price
  .free → sub#0:is | sub#1:was | sub#0:free | sub#1:locked
  .marginUsed → add#0:others | add#1:keeps | add#0:aside | add#1:locked
  .price → add#0:price | add#1:moved
  .share → amount ×2
  .trigger → trigger
  .words → remaining
  =at → trigger.price | trigger | triggerPrice
  =before → before ×2
  =exits → owed ×2
  =fired → trigger ×2
  =had → sub#0:free | sub#1:keeps
  =kind → trigger
  =left → remaining | sub#0:size | sub#1:filled
  =legOf → trigger
  =lessKept → sub#0:kept | sub#1:locked
  =mine → trigger ×2
  =moved → price ×2 | amount
  =next → mark.value | market.mark
  =part → remaining | size
  =price → price ×2
  =samePrice → price
  =size → size
  =stopAt → ownAt.stop | exits.stop
  =targets → trigger
  =to → price
  =was → trigger.price | trigger | before
  =withDollars → before.free | before | after.free | after
  The old order at # is cancelled. → price
  You have # → size
  from # to → price | amount ×2
  judge() dec#0 → before.free | before ×2 | before.marginUsed
  judgeOwned() dec#0 → before.free | before ×2 | before.marginUsed
  moveEntry() canonical#0 → price | size | amount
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
  =figures → lotSize
  =fills → ask | bid
  =first → fee
  =free → sub#0:dollars | sub#1:holds | dollars | add#0:dollars | add#1:gets
  =gets → sub#0:many | sub#1:venue ×2 | sub#0:gross | sub#1:own | arrives.amount | arrives
  =gross → mul#0:many | mul#1:fills
  =holds → mul·ceil | mul#0:many | mul#1:at
  =meets → ask ×2 | bid ×2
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
  =worst → tickSize
  =worthAt → ask
  At # it would trade at once, → price
  judgeCoin() dec#0 → value
  judgeCoin() unsoldStep#3 → lotSize
  namedBy() dec#0 → value.amount | builderFee.value
  namedBy() → venueFee.value
  sameCoinTerms() dec#0 → arrives.amount ×4 | arrives ×4
  sameCoinTerms() sameCost#0 → feeParts.platform
  sameCoinTerms() sameCost#1 → feeParts.platform
  sizeOf() canonical#0 → size
  sizeOf() downTo#0 → mul·floor | mul#0:coin | mul#1:share | div·floor | div#0:mul·floor | mul#0:dollars | mul#1:amount
live/orders/cost.ts
  .total → add#0:spread | add#1:slippage | add#1:fees
  =fees → add#0:paid | add#1:paid
  =left → sub#0:left | sub#1:take
  =off → sub#0:paid
  =paid → add#0:paid
  =slippage → sub#0:paid | sub#1:paid | sub#1:spread
  inAndOut() dec#0 → price ×2
  taken() dec#0 → price
  walk() dec#0 → price | size
live/orders/end.ts
  .at → value
  .step → tickSize
  =all → size ×2
  =behindAt → sub#1:worth
  =end → liquidationPrice
  =left → sub#0:all | sub#1:closed
  =long → size
  =size → size
  =then → sub#0:cash | sub#1:paid ×2 | add#0:cash
live/orders/ends.ts
  .liquidation → value
  .words → value
  =end → perpetual.liquidationPrice ×2
  =said → its
  =stop → trigger
  asExchange() ending#0 → value
live/orders/engine.ts
  # of it filled at once. → filled ×2
  .again → before
  .amount → preview.size
  .at → trigger
  .by → by
  .covers → size
  .each → made
  .filled → filled ×5 | add#0:filled | add#1:filled | add#0:had | add#1:has
  .id → made
  .left → hour
  .leverage → leverage
  .leverageBps → leverage
  .listed → data.value
  .made → made ×2
  .makerFeeBps → market.makerFeeBps ×2
  .now → data.value
  .order → entry
  .orders → data.value
  .positions → data.value
  .preview → difference
  .price → price ×4
  .quantity → size
  .rows → spread
  .sent → sent
  .size → size ×5 | lot
  .sum → sum
  .takerFeeBps → market.takerFeeBps ×2
  .terms → leverage ×2
  .value → value
  .words → left
  =alone → preview.effect
  =apart → apart
  =away → from
  =back → entry
  =before → sent
  =by → data.value
  =covers → remaining
  =created → trail.away
  =early → data.value ×2
  =filled → result | filled
  =follows → trigger ×2
  =found → data.value ×2
  =from → from
  =had → filled
  =has → filled
  =left → max·0 | max#1:left | beside
  =less → filled | amount
  =marginIn → intent.amount
  =market → data.value
  =more → filled | sub#0:filled | sub#1:filled
  =name → made
  =next → data.value | seen
  =noted → left
  =open → open | size
  =order → data.value ×3
  =own → sent ×2
  =partial → draft.share ×2
  =rates → data.value
  =said → data.value | made
  =short → left ×2
  =size → filled
  =sized → size | filled
  =spread → sent | by
  =sum → sum
  =takesExit → trigger
  =tellHolds → add#0:review
  =those → trigger
  =v → data.value
  =value → owed
  =waits → waits
  =words → to
  About # → sub#0:after | sub#1:before
  Only # of → filled
  The price moved, so at # it would have traded at → price
  at # was set on its own. → trigger
  at # → trigger ×2
  inTime() → stop ×2
  of # → amount
  prepare() → before.free | preview.before | after.free | preview.after
  review() seal#2 → made
  reviewWide() seal#2 → made
  sendInTurn() → add#0:terms
  sendOrder() sendSpread#0 → spread
  stillBeside() find#0 → trigger
  withUsual() usual#1 → leverage
live/orders/facts.ts
  .best → data.value
  .capBps → slippageCapBps.value
  .coins → data.value ×2
  .free → free ×2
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
  =found → data.value ×2
  =free → free
  =from → was
  =kept → add#1:by
  =last → data.value | max#0:latest
  =more → add#0:from | add#1:by
  =said → coins.dollars
  =size → size
  =sure → size
  =then → add#0:from | add#1:by
  =trades → data.value ×2
  =valueOf → data.value
  modeOf() modeIn#2 → leverage
  openAfter() dec#0 → filled
  readResults() set#1 → result
  waitingAt() → leverage
live/orders/fired-of.ts
  .done → filled
  =all → trigger ×2
  =asks → remaining
  =prices → trigger.price | trigger
  =size → size
  =sum → add#0:n
live/orders/guards.ts
  .covers → remaining | covers
  .remaining → remaining
  .size → remaining
  .trigger → trigger.price | trigger ×2 | triggerPrice
  =at → trigger.price | trigger
  =attachedExits → trigger
  =isExit → trigger
  =kind → trigger
  =orderFill → filled
  =unanswered → trigger ×2
  =waitsToEnter → trigger
live/orders/holds.ts
  .price → price
  .trigger → trigger
  =closesAll → share
  =filledWords → filled
  =first → sent
  =nothingLeft → after
  =places → max·0
  =role → order.trigger
  =says → amount ×2
  The # in → trigger
  The old # at → trigger
  at # did reach the exchange → trigger.price | trigger
  at # is still open too. Cance → trigger.price | trigger
  at # → price
  at #. → price
  averaged() shown#0 → round·half-up | round#0:price | round#1:places
  to # did reach the exchange → trigger.price | trigger
live/orders/in-dollars.ts
  .after → after
  .aheadIfStop → aheadIfStop
  .aheadIfTarget → aheadIfTarget
  .amount → round·floor | round#0:div·floor | div#0:amount ×2 | div#1:rate ×2 | round#1:MARGIN_PLACES | div·floor | amount
  .before → before ×2
  .by → by
  .carriedByRest → carriedByRest
  .equity → equity
  .fee → fee
  .fees → fees
  .free → free ×3
  .fromEntry → fromEntry
  .ifStop → ifStop ×2
  .ifStopNow → ifStopNow
  .ifTarget → ifTarget ×2
  .keeps → keeps
  .makes → makes ×3
  .margin → margin ×4
  .marginUsed → marginUsed
  .most → most
  .ownIfStop → ownIfStop
  .ownIfTarget → ownIfTarget
  .platform → platform
  .restIfStop → restIfStop
  .restIfTarget → restIfTarget
  .shares → shares
  .slippage → slippage ×2
  .spread → spread
  .stop → stop
  .target → target
  .total → total
  .value → value ×2
  .waits → waits
  .was → was
  =coin → value
  =dearer → mul·floor | mul#0:was | mul#1:DRIFT
  =marginInDollars → round·floor | round#0:mul·floor | mul#0:coin | mul#1:rate | round#1:MARGIN_PLACES
live/orders/keep.ts
  # covers #.#the # you keep#its ## .entryAt → price
  , # filled: → filled
  .at → trigger.price | trigger
  .open → sub#0:open | sub#1:stands
  .share → amount ×2
  .size → sub#0:open | sub#1:there
  =all → trigger.price | trigger
  =at → trigger.price | trigger
  =bare → sub#0:bare
  =came → trigger
  =exits → add#1:back
  =filled → filled
  =filledOf → filled
  =lacks → sub#0:part
  =open → part
  =owedAt → owed | triggerPrice
  =partly → amount ×2
  =parts → market.lotSize
  =restsAt → trigger.price | trigger | add#0:sum | add#1:remaining
  =several → by
  =waitingTargets → trigger
  =without → bare | sub#0:without | sub#1:back
  Cancel # → remaining
  The # → by ×2
  You hold # without its → open
  at #. → price
  bareOfIt() reduce#0 → add#0:sum
  exitWords() named#1 → by
  for # → part
  its # → open
  on all of the # you keep yet. → open
  on the # you keep, but this trade → open
  openOf() dec#0 → size
  order at #, → price
  the # you keep → open
live/orders/ladder.ts
  # # # at # or better.# Buy Sell .onceSet → leverage
  .before → liquidation.before | liquidation
  .bestAsk → ask ×2
  .bestBid → bid ×2
  .carriedByRest → carriedByRest ×2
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
  .title → size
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
  =stop → stop ×2
  =target → target
  =worth → price | size
  Leverage → leverage
  at their stop, more than the # → amount | noBetter#0:amount
  byRisk() dec#0 → size.amount | size
  judgeRungs() all#0 → margin | fee | value | feeParts.platform
  leastOf() → lotSize | minOrderNotional
  pricesOf() dec#0 → from | to
  ratesOf() map#0 → value
  ratesOf() → makerFeeBps | takerFeeBps
  sizesOf() dec#0 → size.amount | size
  wordsOf() shown#0 → size
  wordsOf() → price ×2
  worth at least # → minOrderNotional
live/orders/leave.ts
  .after → preview.after
  .before → preview.before
  .keeps → keeps
  .stop → stop
  =stop → exits.stop
live/orders/leaves.ts
  .entryPrice → entryPrice
live/orders/margin.ts
  , before your stop loss at # can fill. → trigger.price | trigger
  .free → free
  .margin → margin | add#0:margin | add#1:change
  .marginUsed → add#0:used | add#1:change
  .steps → order.amount
  =account → before
  =adds → change
  =after → change
  =amount → mul·ceil | mul#1:rate ×2 | mul·floor
  =asked → amount
  =before → liquidationPrice
  =end → liquidationPrice ×2
  =most → free | removable
  =said → free
  =used → marginUsed
  =worth → mul#0:value | mul#1:rate
  At most # can come out: the exchan → removable
  You have # free. → free
  endWith() endAt#1 → add#0:cash | add#1:by | sub#0:cash | sub#1:by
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
  =exitAt → trigger.price | trigger ×2
  =first → price ×2
  =late → price
  =left → sub#0:amount | sub#1:filled
  =locked → value | margin
  =to → add#0:ONE | add#1:amount ×2 | add#0:price
  =waiting → trigger
  after() → after
  atItsStop() → preview.ownIfStop | preview.ifStop
  ifAllFill() reduce#0 → add#0:sum | add#1:one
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
  =partial → share ×2
  =uses → leverage ×2
  =worse → price
  for # → size
  movedIn() coinOf#0 → made
  movedIn() leverageMoved#0 → made
  movedIn() newWarnings#0 → made
  movedIn() newWarnings#1 → made
  movedIn() pricesMoved#0 → made
  movedIn() pricesMoved#1 → made
  pricesMoved() dec#0 → preview.size ×2 | preview.fee ×2
  pricesMoved() shown#0 → preview.size ×2
live/orders/names.ts
  =paidIn → value
live/orders/over-time.ts
  .filled → filled
  .size → amount
  =piecesIn → value ×2
live/orders/plan.ts
  # of → size ×2
  , for # of it, starting at → size
  .again → price | size.amount | size
  .amount → size ×3
  .by → by
  .closes → covers
  .free → coins.dollars
  .lot → market.lotSize
  .name → part.size | part
  .onceSet → leverage
  .practiceCloseSpread → whole
  .price → price ×2
  .size → size ×2
  .title → size
  : est. loss # → makes
  =all → before
  =at → ask | bid
  =bare → stop | sub#0:of | sub#1:closes
  =brings → made ×3
  =byRisk → size
  =cancelled → remaining
  =close → size
  =entry → size ×2
  =even → exits.stop
  =exit → trigger.price | trigger ×3
  =follows → cover.taken
  =itemized → cover.taken | stop | effect | ownAt.stop | ownIfStop | ifStop | stopReach.makes
  =leftovers → trigger ×2
  =leverage → leverage
  =leverageBps → leverage
  =made → earns.amount | result
  =marginUsed → sub#0:used | sub#1:back
  =middle → add#0:before
  =most → max·1
  =near → filled.ifStop | filled
  =parts → size
  =prices → trigger.price | trigger
  =rested → open
  =restingIds → trigger | remaining
  =role → trigger
  =same → size ×2
  =sameBehind → margin ×2
  =signsExits → spread
  =spread → spread
  =targets → size
  =to → leverage
  =unset → owed
  =where → trigger.price | trigger
  =words → remaining
  Close # of your → size
  Close # → size
  Mark trigger → trigger.price ×2 | order.trigger ×2
  Set take profit on # of your # # # at a mark price of #.# .after → size
  Size → size
  The # trails the price.# .size → size
  The added # → adds ×3
  What still rested in # is cancelled.# .whole → whole
  Your order to close rests at #. → price
  at # from your → trigger.price | order.trigger
  at # is cancelled. → price
  at # or better → price ×2
  at # then has no → price
  at # → trigger.price ×2 | trigger ×2 | price ×2 | triggerPrice
  bareWords() dec#0 → covers
  from # to → trigger.price ×2 | order.trigger ×2
  of # → size
  of your # → size ×2
  on # of your → size
  orderYour order to close rests at #.# → size
  planOpen() inAt#0 → price ×2
  take profit # → part.target | part
  than # → price
  than #. → price
  the exchange liquidates the trade near # → price
  to # → trigger.price | trigger
  to #: est. loss → price
  too#. → made
  waitingExitParentWords() → add#0:line
live/orders/plans.ts
  #% of → percentOf·half-up
  .after → behind
  .before → preview.before
  .brings → earns.amount
  .fee → preview.fee
  .filled → filled | add#0:sum
  .price → trigger.price | trigger | price
  .size → remaining
  .state → result
  .stop → stop
  .value → preview.value
  .was → stop
  .words → did
  : only # of → filled
  =afterCancels → keeps
  =at → trigger.price | trigger | price
  =atStops → makes
  =closedAll → filled
  =earned → earns.amount
  =guarding → exits.stop
  =lost → result
  =names → size
  =of → add#0:began | add#1:change
  =open → size
  =others → part
  =own → behind.part | behind
  =parts → behind.part | behind
  =reductions → trigger
  =restOf → rate
  =same → size | behind
  =share → share
  =shareScaled → share ×2
  =size → filled
  =sizeOf → intent.amount
  =taken → result
  =total → add#0:sum | add#1:one
  =whole → earns.whole
  =worth → filled | price
  Also cancel #: #.# → keeps
  Each # stays until its position → each
  The waiting close for # → remaining
  Your # on open positions stay.# → keeps
  at # → stop | price
  onesOf() → stops
  together() flatMap#0 → lacks
live/orders/rarer-later.ts
  =isRarer → spread
live/orders/read-back.ts
  =stoodIn → one
  of # is open. → size
live/orders/record.ts
  .amount → amount | sub#0:came | sub#1:fee
  .price → price
  =after → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =amount → amount
  =closeFees → sub#0:cost | sub#0:amount | sub#1:before
  =filled → amount
  =none → order.filled ×2
  =remaining → order.filled
  =worth → amount | price
  did() dec#0 → amount
live/orders/rules.ts
  , before your stop loss at # can fill. Move the stop → trigger.price | trigger
  , on the losing side of your entry at #. A stop there would fire → entryPrice
  . A stop at your entry of # would still cost about → entryPrice
  .after → before | liquidation.before | liquidation
  .aheadIfStop → makes
  .aheadIfTarget → makes
  .amount → add#0:net | add#1:brings
  .before → liquidation.before | liquidation
  .bestAsk → ask ×2
  .bestBid → bid ×2
  .carriedByRest → carriedByRest ×2 | size | add#1:fee
  .closes → sub#0:of | sub#1:bare
  .equity → summary.equity | equity ×3
  .fee → size | price
  .free → free ×3 | add#0:behind
  .fromEntry → sub#0:brings | sub#0:only
  .ifStop → makes
  .ifTarget → whole | makes
  .least → market.minOrderNotional | minOrderNotional
  .leverage → leverage
  .liquidation → liquidation
  .lot → lotSize
  .makes → size ×2
  .margin → margin ×2
  .marginUsed → marginUsed ×3 | sub#0:behind | sub#1:paid | sub#0:left | sub#1:back
  .mark → mark.value | mark
  .markPrice → markPrice
  .minNotional → minOrderNotional
  .part → sub#0:got | sub#1:cost | add#0:got | add#1:cost | sub#1:fees
  .platform → builderFee.amount
  .position → leverage
  .price → price
  .remaining → size ×4 | order.remaining
  .restIfStop → rest | makes
  .restIfTarget → rest | makes
  .size → size.amount | size ×4 | sub#0:size | sub#0:inside | sub#1:closed | remaining
  .slippage → slippage
  .stop → stop | trigger.price | trigger
  .target → target
  .tick → tickSize
  .trigger → trigger
  .value → size.amount | size ×2
  .venue → venueFee.amount
  .was → was
  .whole → add#0:alone | add#1:net | sub#1:fee
  =above → sub#0:at | sub#1:mark | sub#0:mark | sub#1:at
  =adds → preview.size
  =aims → size
  =all → remaining | size
  =alone → sub#0:got | sub#1:paid | add#0:got | add#1:paid
  =also → trigger
  =asMuch → remaining
  =at → sub#1:least | add#1:least | add#1:step | bid | ask | markPrice | trigger.price | trigger
  =atReach → size
  =band → priceBand.value ×2 | tickSize
  =behind → sub#0:at | sub#1:now | sub#0:now | sub#1:at
  =behindThen → sub#0:behind | sub#1:gone
  =cap → slip ×2 | slips.open | slips ×2
  =change → sub#0:brings
  =closed → add#0:closed | add#1:size
  =closes → sub#0:of | sub#1:bare
  =comesBack → add#0:gone | add#1:change
  =cost → margin
  =costs → entryPrice
  =covered → bare
  =crossAvailable → crossAvailable.value | crossAvailable
  =endOf → value
  =entry → toStep#0:entryPrice | toStep#2:long
  =fee → fee ×2 | sub#1:brings
  =fill → ask | bid
  =fillAt → ask | bid
  =fits → margin | fee | preview.price
  =forAll → remaining | size
  =frees → add#0:comesBack | add#1:back
  =gone → sub#0:margin | sub#1:stays
  =got → size
  =had → size
  =inside → add#0:size
  =judged → price
  =lacks → size | trigger.price | trigger
  =last → size
  =legs → size
  =leverageBps → leverage
  =likely → average
  =liquidation → liquidationPrice.value ×2 | liquidationPrice ×2
  =lost → add#0:paid | add#1:above
  =lot → lotSize
  =maker → makerFeeBps.value | makerFeeBps
  =makes → whole | part | size
  =marginMode → leverage
  =marginUsed → sub#0:used | sub#1:back
  =mark → mark.value ×6 | market.mark ×2 | mark ×4
  =meets → ask ×3 | bid ×3 | markPrice
  =minNotional → minOrderNotional
  =moved → sub#1:entryPrice | sub#0:entryPrice
  =nearer → trigger.price | trigger
  =none → preview.size
  =now → f ×3 | mode | leverage | mark.value | mark | ask | bid | marginMode ×2
  =of → size | add#0:had | add#1:size
  =only → makes ×2
  =open → size | sub#0:size | add#0:open | sub#0:open | sub#1:closes
  =order → size
  =own → stop | price | add#1:brings
  =part → size ×2
  =parts → market.lotSize | size | lotSize
  =plain → margin | slip | slips.open | slips
  =price → price ×2
  =pricesAway → feed.value
  =reached → liquidation
  =reason → preview.size
  =rests → ask | bid
  =share → size.amount | size | share
  =shares → size
  =size → size.amount | size ×4 | lotSize
  =sizedAt → bid
  =stop → ownAt.stop | stop ×2
  =stopAt → stop | trigger.price | trigger
  =sum → soFar ×4
  =taken → was
  =taker → takerFeeBps.value ×2 | takerFeeBps ×2
  =target → target
  =then → before
  =there → trigger.price | trigger
  =typed → noLess#0:mul·ceil | mul#0:amount | mul#1:rate
  =usual → tickSize
  =waitsMore → leverage
  =wantedTarget → target
  =whole → size | add#0:net | add#1:makes
  =wholeTrade → net
  =worst → preview.worst | price | tickSize
  =worth → size | price
  =worthAt → ask
  At # it would trade at once, → price
  That part is smaller than one step of # → lotSize
  The exchange accepts prices between # and → priceBand.value
  afterClose() dec#0 → size | unrealisedPnl
  afterOpen() less#0 → equity
  already to close # → remaining
  and # right now. → priceBand.value
  feesPerUnit() dec#0 → add#0:entry | add#1:stop
  fromNow() dec#0 → markPrice | entryPrice | sub#1:size
  fromNow() str#0 → sub#0:makes
  fromNow() times#0 → sub#0:here | sub#1:entry | sub#0:entry | sub#1:here
  guardedAt() leaves#1 → size
  is worth less than the smallest order, # → least
  judgeOpen() dec#0 → price
  judgeSized() riskAt#4 → size.amount | size
  judgeSized() shown#0 → price
  mostThatFits() dec#0 → lotSize
  mostThatFits() → leverage
  move in steps of #. → price ×2
  onceAdded() dec#0 → size | entryPrice
  onceAdded() stillOf#0 → soFar
  stop → stop
  target → targetTo
  wentIn() dec#0 → entryPrice | size
  whenWrong() → mark.value | mark
  wholeAtStops() dec#0 → add#0:net
  wholeAtStops() → add#1:left
  withOldStop() judge#0 → stop
live/orders/so-far.ts
  .entry → entryPrice
  .entryPrice → entryPrice
  .net → sub#0:realised | sub#1:fees | sub#1:funding | add#0:net | add#1:size | add#1:price
  .size → size | sub#0:size | sub#1:size
  =after → add#0:before ×2 | add#1:amount ×2 | sub#0:before ×2 | sub#1:amount ×2
  =amount → amount
  =at → toStep#0:exact | toStep#2:long ×2
  =carriedBy → size
  =fee → add#0:venueFee ×2 | add#1:builderFee ×2
  =last → max#0:long | max#1:short
  =prior → long | short
  =realised → made
  =share → amount
  =size → size
  =taker → takerFeeBps.value | takerFeeBps
  dealOf() → amount
  walkSymbol() at#0 → max#0:periodAtMs | max#1:openedAt
  walkSymbol() → funding ×2 | fees ×2
  wayOutBps() → add#0:taker | add#1:ours
  wholeAt() → add#0:net
live/orders/spread-terms.ts
  , about 30 seconds apart. Minimum total # → smallest
  . Each piece allows up to #% from its own quote. Pri → mul·floor
  .lot → lotSize ×2
  .mark → mark.value ×2 | mark ×2
  .minimum → minOrderNotional ×2
  .minutes → spread
  .slipBps → round·0·floor | min#1:mul·floor | mul#0:slip | mul#0:slips.open | mul#0:slips
  .stop → stop
  .total → size
  .totalQty → size
  .vary → spread
  =description → size
  =terms → spread
  market orders of about # → each
  pieces the minimum is # → smallest
live/orders/still-trades.ts
  =local → spread
  =other → add#0:other
  =reduces → add#0:reduces
  =row → spread ×2
  =total → min#0:reduces | min#1:size | add#1:other
  The spread was set with its own stop at #. Changing or removing it → stop
  is for the # → size
  stopEffect() → spread
live/orders/stranger.ts
  .ask → ask | mark
  .bid → bid | mark
  .lot → lotSize
  .price → bid
  .size → size ×2
  .stop → stop
  .value → size.amount | size ×2
  =end → stop
  =likely → ask | bid
  =worst → tickSize
live/orders/targets.ts
  .at → trigger.price | trigger
  .share → remaining
  =allOf → add#0:sum
  =inParts → share
  =left → sub#0:left | sub#1:part
  =none → share
  =rest → sub#1:size
  =shares → share
  =small → size
  for the take profit at # → target
  ke profit is a separate order here. The # → size
live/orders/trail.ts
  .by → by ×3
  .retracement → away
  =away → away
  =trail → trigger
  trailBegins() dec#0 → away | tickSize
live/orders/turn.ts
  .after → liquidation.after | liquidation | after
  .amount → size
  .before → liquidation.before | liquidation | before
  .equity → equity
  .fee → preview.fee | fee
  .size → size ×2
  .slip → preview.slip | slip
  .value → value ×2 | add#0:more | add#1:kept | preview.value
  .worstEntry → intent.price
  =at → toStep#1:market
  =back → add#0:margin
  =bounds → price | intent.price
  =cross → crossAvailable
  =kept → maintenanceMargin.value
  =margin → margin
  =mark → mark.value | market.mark
  =more → sub#0:got | sub#1:unrealisedPnl
  =moved → add#0:was | add#1:by
  =stop → stop ×2
  =target → target ×2
  =worst → preview.worst | worst
  Close first → size
  Est. entry → price
  Est. exit → preview.price
  Est. net PnL Est. PnL after close fee → earns.amount
  If SL fills at # → reach.price | reach
  If SL fills at ## → reach.makes | reach
  Leverage → leverage
  Loss at worst entry → other.makes | other
  PnL at worst entry → limit.makes | limit
  Reverse # → size
  Stop loss # · Est. loss# → makes
  Take profit # · Est. PnL# → makes
  Then open → size
  Worst entry → intent.price
  Worst exit → price
  of # into a → size
live/orders/unsent.ts
  .watch → add#0:run
  =value → value
live/past.ts
  .c → closePrice
  .h → highPrice
  .l → lowPrice
  .o → openPrice
  .page → data.value
  .v → baseVolume
live/pay/asked.ts
  press() → add#0:mine
live/pay/index.ts
  , who was called @#. → was
  .after → sub#0:before | sub#1:need
  .amount → amount ×16
  .cash → wallet
  .earning → earning
  .from → from
  .handle → to
  .left → left ×2
  .limit → limit
  .made → made ×3
  .out → out
  .payment → to
  .to → plan.keep | to ×2
  .watch → add#0:tell ×2
  .who → to ×2
  .words → today ×2 | today.raise
  .worth → sub#0:worth | sub#0:all | sub#1:more | sub#0:leaving | sub#1:spare
  =after → sub#1:amount
  =all → waits ×2 | made
  =both → cut
  =came → sub#0:data.free | sub#1:data.free
  =comesFirst → sub#0:n
  =drop → waits
  =each → each
  =equal → amount
  =free → value
  =here → waits
  =id → total | from | amount
  =idFor → amount | to
  =isAbout → wallet
  =isAside → setAside
  =isNowhere → made
  =isOver → from
  =joins → value
  =keep → waits ×2
  =keepMade → made
  =left → sub#0:sum | sub#1:amount
  =linksNow → value
  =lookInBrowser → waits | made
  =made → made
  =most → amount
  =namesOf → was
  =out → from
  =over → sub#0:a | sub#1:b
  =own → need
  =pressed → made
  =repeating → value
  =result → open
  =said → free | data.free
  =same → amount | made ×2
  =sent → waits
  =shares → from | amount
  =short → amount
  =theirs → to
  =to → to
  =today → raise
  =total → amount
  =totalOf → amount ×2
  =valueOf → value
  =waiting → waits
  =waitingFor → waits
  =who → to
  =why → wallet
  =withSavingsNow → worth | keep
  A payment to @# → to
  Another payment to @# came up just now. Nothin → to
  Shared bill .includeMe → total
  Shared bill .shares → from
  Shared bill .total → total ×2
  This is your own link. Your wallet isn’t ready yet. Once it  .from → from
  You can pay with # now, your savings includ → most
  alone() request#2 → add#0:name
  ask() → from
  createPay() → made
  dropReplaced() → add#0:id
  go() → add#0:id
  has #. → most
  intafaced.paying.#.## → to
  leave() → left
  lookForCut() dropReplaced#0 → value
  lookForCut() someRead#0 → made
  review() → add#0:id
  send() → add#0:mine
  settle() → waits
  to → to
live/pay/items.ts
  .amount → amount ×4 | total
  .saw → changed
  .who → to ×4 | from ×3
  =billed → shares
  =fromMe → from
  =isBack → goes
  =mine → from
  =paid → sent | shares
  =parts → shares
  =single → sent
  =times → each
  =went → waits
  =who → to
  itemsOf() → sent
  ofLink() onceOf#0 → from
  ofPayment() onceOf#0 → to | from
  ofRepeat() onceOf#0 → to | from
  unsignedOf() onceOf#0 → to
live/pay/later.ts
  .elsewhere → elsewhere
  =runs → here
live/pay/limit-says.ts
  .from → from
  .to → to
  =dollars → noBetter#0:x
  =next → amount | from
  Your limit lets # go now → left
live/pay/link.ts
  .watch → add#0:tell
  keep() setItem#1 → by
live/pay/may-sign.ts
  .amount → amount
  .ours → ours
  .sender → from
  =isCancel → from
  =isPart → amount ×2
live/pay/own-sent.ts
  .amount → amount
  .to → to
live/pay/paid-at.ts
  .amount → amount
  .at → max#0:at
  =mineOf → sent | from
  =needs → amount
  =one → to | amount
  =times → each
  otherThanLast() endsOf#0 → to ×2
live/pay/payouts-moved.ts
  steady() → by
live/pay/spend.ts
  .agreed → agreed
  .amount → amount | savings
  .fromSavings → savings
  .sign → done
  .waits → waits
  =signOnce → part | shares | add#0:id
  =why → amount
live/pay/spends-moved.ts
  steady() → by
live/pay/whose-payment.ts
  .value → value
  =before → value.by | value
  =by → value ×3
  =desks → value
  =other → to | from
  =pays → value
  =people → value.by | value
  =sells → value
  =shares → shares
  =sold → sold
  betweenOf() put#1 → from ×2
  betweenOf() → sent
live/protected/check.ts
  =raises → aDay ×2 | perPayee ×2
  =to → to | wallet
live/protected/index.ts
  .ahead → max·1 | max#1:nonce | ahead
  .amount → amount ×2 | call.amount
  .chainId → value ×5
  .daily → wallet ×2
  .decimals → decimals
  .drop → theirs ×2
  .every → value
  .follow → theirs
  .from → from ×3
  .fuel → value
  .help → value
  .keeper → value
  .looked → value
  .made → made
  .means → waits ×2
  .mine → value
  .offer → value
  .out → out
  .owner → to
  .perPayee → perPayee
  .price → price
  .signs → by
  .silence → waits
  .takes → takes
  .takesIn → value
  .threshold → need
  .to → to ×5 | from | call.to
  .waits → waits ×5
  .walletFill → value
  .words → already
  =account → value.waits | value ×3
  =accountIn → value
  =addresses → value
  =all → value
  =amount → amount | decimals
  =askedAll → value
  =begins → wallet
  =cap → aDay | perPayee
  =dollars → value.dollars | value
  =every → value
  =flying → from
  =follows → value
  =going → out
  =had → takes | from
  =handIn → out
  =heard → value
  =is → value
  =isAt → from
  =isClaimed → by
  =kept → value ×2
  =land → from
  =leftOf → value | decimals
  =lets → value
  =load → theirs
  =mine → by ×2
  =now → value ×2 | from
  =of → value
  =out → done | value
  =perDay → aDay | decimals
  =perPayee → perPayee | decimals
  =raises → decimals ×3 | aDay | perPayee
  =ready → value
  =said → theirs ×2 | most
  =seen → value ×2
  =shown → value
  =slow → waits
  =to → to
  =turn → from ×2
  =value → value
  =valueOf → value
  =waitedAlready → from
  =waits → value
  byKey() → done ×2
  byWallet() → out
  n key has no funds for the network fee. # → round·4·ceil
  refresh() again#4 → value
  refresh() standsKey#1 → value
  refresh() → value
  startOf() unitsOf#0 → aDay | perPayee
  startOf() unitsOf#1 → decimals ×2
  straysNow() standsKey#1 → value
  straysNow() → value
  tell() unitsOf#0 → aDay | total
  tell() unitsOf#1 → decimals ×2
  up to # → round·4·ceil
live/protected/later.ts
  .fuel → fuel
  =runs → here
live/protected/stop-all.ts
  =both → value
  =here → here
  =isClaimed → next.by
  =isNearlyEmpty → inside ×2
  =onlySigns → value
  =read → value
  =watched → here
live/protected/view.ts
  .aDay → amount ×3
  .amount → decimals
  .coins → aDay
  .decimals → decimals ×2
  .everydayHere → wallet
  .from → next.from | from
  .inside → worth
  .left → amount ×2 | left ×2
  .perPayee → amount | perPayee
  .total → amount | total
  .whole → whole
  =each → asset
  =holds → amount
  =ofEveryday → left
  =today → left
  =worth → decimals
  leave .to → to
  limit .perPayee → amount | perPayee
  pay . → amount
  pay .to → to
  stopped all .who → by
live/protected/words.ts
  Over today’s limit. # can still go to this add → left
  Too early. Available from #. → from
live/reading/choose.ts
  =all → add#0:theme
  =scaleOf → result ×2
  =worth → min·1 | min#1:stake
live/reading/facts.ts
  .fees → add#0:fees ×2 | add#1:fee ×2
  .value → add#0:value ×2 | add#1:value ×2
  =all → fill.amount
  =behind → add#0:behind | add#1:value
  =bySize → result ×2
  =entry → add#1:value | add#0:held | add#1:amount
  =factsOf → to ×2 | from ×2
  =fee → amount
  =held → sub#0:held | sub#1:amount | add#0:held | add#1:amount
  =result → result
  =resultOf → add#0:sum | add#1:result
  =value → amount | price
  =worse → sub#0:entry | sub#1:price | sub#0:price | sub#1:entry
live/reading/habits.ts
  .at → to | from
  .by → to ×2
  .days → size
  .fees → fees
  .figures → made | funding | left ×3 | before | after | length ×9 | fees | coin ×2 | sum ×5 | market ×2 | rest ×7 | facts.length | plus | minus | lost ×5 | other | size | result | won | win | sub#0:minus | sub#1:sum | without ×2 | top
  .gone → sub#0:top | sub#1:sum
  .how → fees | booked ×2
  .lost → sum
  .made → sum
  .split → to ×2 | from ×2
  .stake → stake | sub#0:before | sub#1:after | sub#0:fees | sub#1:value | sum ×2
  .than → than
  .trades → took.value | took
  .until → max#0:last | max#1:to
  .value → value
  .whole → whole ×2
  =all → add#0:value | add#1:value
  =badDay → add#0:day
  =days → to | from
  =fewWins → sub#0:left | sub#1:sum
  =firstOf → min#0:first | min#1:from
  =group → to ×4 | from ×4 | behind
  =lasted → to | from
  =left → add#0:made | add#1:funding | sub#1:fees
  =losersLonger → result ×2
  =lost → traded | sum ×2
  =low → traded
  =marketPrice → value ×3 | fees ×2
  =most → min·5 | min#1:max·1
  =needs → add#0:win | add#1:loss
  =newest → to ×2
  =opened → from
  =order → from ×2
  =others → behind
  =quick → closed
  =rest → sub#0:whole ×2 | sub#1:sum ×2 | sub#1:result
  =rows → by
  =same → result ×2
  =shares → share
  =since → to
  =sizes → peak
  =split → result ×3 | from | to
  =splits → split.other
  =sum → add#0:sum ×4 | add#1:result ×4
  =took → sub#0:fees | sub#1:funding
  =top → traded
  =usual → max·0
  =was → min#0:at | min#1:place
  =whole → sum
  =wholeOf → add#0:closed | add#1:funding | sub#1:fees
  =without → sub#0:left ×2 | sub#1:sum ×2
  =won → result
  Longer than # → than
  Within # → than
  before() sort#0 → from ×2
  before() → to | from
live/reading/holds.ts
  =all → value ×2
  =daysIn → size | from
  apart() → value ×2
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
  pastOf() → value.from | value ×2
live/reading/lately.ts
  .amount → amount
  .at → to
  .from → from
  .how → HOW.week
  .made → result
  .press → PRESS.fees
  .since → from
  .until → min#0:now | min#1:to
  =ended → to ×2
  =paid → to
  =result → result
  =trades → to ×3 | from
  Before costs .amount → closed
  Fees .amount → fees
  Funding .amount → result | closed | fees
  It made .amount → result ×2
live/reading/open.ts
  .away → sub#0:even | sub#1:entry
  .covered → covered
  .entry → entry
  .figures → coins ×2 | market ×4 | worst | fees | funding
  .how → HOW.limit | HOW.stops ×2
  .move → move
  .open → bare | mark
  .press → stop | PRESS.price ×2
  .price → price
  .size → size
  =all → told ×2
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
  =small → value ×2
  =top → one ×3
  =without → value | amount
  =worth → add#0:sum | add#1:value | value
  Liquidation .amount → liquidation
  Without a ## .amount → open
  Your ## .amount → price
  breakEven() dec#0 → entry
  ifItMoves() dec#0 → change
  ifItMoves() wayOf#0 → move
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
  , more than your # other losses together. → others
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
  =cost → fees ×2 | funding
  =ends → stops
  =fewWinsWords → many
  =heldWords → short | long
  =largestWords → rest
  =lastWords → result
  =manyHow → stops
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
  Your # largest losses cost → many ×2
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
  costs #. → cost ×2 | change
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
  lasting() some#0 → max#0:many
  le they were behind. Together they lost #. → result
  lost # → value | left
  lost #. → minus | long | short
  made # before costs. → made ×2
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
  =listed → value ×2
  =tradesByEnd → result
  =wholeIn → value
live/remembered.ts
  .value → value
  =filled → value ×2
  =same → wallet
  =value → value
live/replay-later.ts
  .ahead → ahead
  =begun → ahead
live/replay.ts
  .ahead → began ×2
  .job → began
  .value → value
  .why → value
  =failed → value ×2
  =sc → value
  =wait → min#1:POLL_MS
  takeOver() → add#0:onProgress
live/rest/fees.ts
  .amount → amount
  .fee → cost
  =exact → fee
  feeOfFill() dec#0 → price
  feeOfFill() → add#0:venue | add#1:ours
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
  =valueOf → value
live/rest/rules.ts
  .limit → most
  .lost → today.lost ×2 | today ×2 | loss
  .most → dayLoss.most ×2 | most
  .perHour → hour
  .reached → today.lost | today
  .tomorrow → dayLoss.from
  .until → today ×2
  .was → done | most
  =at → value.today | value
  =ideas → value
  =more → filled ×3
  =now → ideas | loss
  =rules → ideas | loss
  =same → limit | most
  =valueOf → value
live/rest/told.ts
  # #, ## open when last read still open .amount → nearest#0:profit
  # #, open# .amount → nearest#0:profit
  # away → room
  # can be paid by name now → left | amount
  # can leave your trading a → may
  # can → all
  # for $100 of Bitcoin → fee
  # has no → size
  #, at $## .bad → room
  #, at $## .part → min·1 | min#1:max·0 | max#1:room
  , at $# → liquidation
  .amount → mayLeave | amount | result | nearest#0:result
  .before → needs
  =byName → payable
  =from → from
  =funding → amount
  =isIn → from | to
  =isUnknown → from
  =keeps → keeps
  =late → mayLeave
  =lines → mayLeave | stop
  =lost → result | ifStop
  =mine → from | to
  =missing → from | to
  =most → lost
  =named → size
  =near → room ×2
  =pay → payable
  =price → order
  =priced → trigger | price
  =says → result ×2
  =sum → result
  =usd → noBetter#0:amount
  =was → nearest#0:amount
  =words → leverage
  =worst → profit ×2
  Fee at the market price .amount → fee
  Fee when your order waits .amount → fee
  Funding .amount → nearest#0:funding
  Price gap in the order book .amount → slippage
  To pay somebody by name .amount → amount
  at $# → one
  closed() → to
  example() → mark
  is nearest, # away → room
  laid() → min·0 | max·0
  leave() valueOf#0 → mayLeave
  leave() → nearest#0:equity | noBetter#0:withdrawable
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
  =amt → amount ×2
  normalizeBills() → add#0:id
live/risk/crash-walk.ts
  .draftLeverage → leverage
  .hasOpenSurviving → left
  .leverage → leverage ×9 | max·1 ×2
  .lockedMargin → lockedMargin
  .mark → mark ×7
  .origSize → remaining
  .size → remaining
  .to → mark ×7
  =aft → price
  =against → left ×4 | buys ×2
  =againstIso → left ×4 | buys ×3
  =bef → price
  =closesIso → size
  =curLev → leverage
  =dailyCarry → left | to | market.hourlyFundingRate | hourlyFundingRate
  =deltaEq → result | left | mark
  =dynamicDraftHoldReleased → lockedMargin | size ×2
  =emptyDeltaOnly → shared
  =endDailyCarry → left | to | market.hourlyFundingRate
  =endHold → left | to | leverage | market.crossWithdrawalFloorRate
  =endPreExistingHoldReleased → lockedMargin ×2
  =eq → result | left | mark
  =equity → result
  =evBuys → buys ×3
  =evLocked → lockedMargin ×2
  =evOrigSize → size ×2
  =evPrice → price ×3
  =evSize → size ×3
  =fillFee → price ×2
  =heldAbs → left ×2
  =heldAbsIso → left ×2
  =holdAtCrashEnd → left | to | leverage | market.crossWithdrawalFloorRate
  =holdEnd → crossWithdrawalFloorRate
  =imAdd → price | max·1 | max#1:leverage
  =lev → max·1 ×4 | max#1:leverage ×2 | max#1:heldIsoLev | max#1:draftLeverage
  =leverage → max·1 ×2 | max#1:draftLeverage ×2
  =m → mark ×4
  =mark → mark ×2
  =mm → left ×2
  =openNotional → price ×3
  =opensIso → size
  =priceAtTau → mark ×6 | to ×4
  =raw → makerFeeRate | takerFeeRate
  =rel → lockedMargin ×2
  =reqIso → size ×2
  =reqSize → size ×2
  =result → price ×4 | mark ×4
  =stopPx → stop
  =trigPx → price ×2 | triggerPrice
  =walked → shared | equity
  baseline() collectOrdersForPool#2 → shared
  buildStaticPoolCrashCache() → left ×4 | leverage | result ×2
  walkPoolCrash() → add#0:symbol ×6 | left ×6 | leverage ×2 | result ×4
live/risk/dangers.ts
  # # at the exchange.# stays stay No open orders at the excha → stays
  #. #.## Its liquidation price isn’t known right now. .title → short | not.worth
  #: # short# .cost → shortfallAfter
  #: a large loss at its ###: what its # costs# .words → away
  ) is # short → shortVal
  .fell → by
  .fix → one
  .lost → change
  .mark → markPrice
  .size → size
  .words → lost
  : # of → sub#0:size | sub#1:covered
  : # short → shortVal
  =at → price
  =away → sub#0:markPrice | sub#1:at | markPrice
  =blind → ran.unknown
  =covered → covers
  =end → liquidationPrice.value | liquidationPrice
  =exits → worth
  =liquidation → liquidationPrice.value | liquidationPrice
  =loss → cost
  =mark → markPrice ×3
  =near → add#0:mark
  =net → sub#0:most | sub#1:least
  =now → sub#0:mark | sub#1:entryPrice
  =own → margin
  =paid → max·1 | round#0:everyHours
  =rate → rate
  =sameLiq → value ×2
  =shortVal → shortfallAfter
  =size → size
  =stops → by ×2 | worth
  =unread → liquidationPrice ×2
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
  dangersAfter() → add#0:symbol
  funding is ≈−# a day at this rate. → paid
  if it jumps # → GAP
  leavingOf() filter#0 → not.worth ×2
  leftUntil() ratio#0 → sub#0:mark | sub#1:at | sub#0:at | sub#1:mark
  lost ≈# → whole
  made ≈# → whole
  of # has no → size
  of # → size
  of #. → size
  toStops() leaves#2 → sub#0:price
  ≈−# by its price, at worst → until
live/risk/dates-ahead.ts
  .value → value ×2
  =ahead → value
  =withDates → value
live/risk/draft-impact.ts
  .amount → amount ×4
  .coarse → market.tickSize
  .cumulativeNeeded → cumulativeNeeded ×4
  .draftFee → fee
  .draftLeverage → leverage ×2
  .entryPrice → entryPrice
  .heldIsoLev → leverage ×2
  .hourlyFundingRate → hourlyFundingRate
  .leverage → leverage ×3
  .liqKnown → liquidationPrice.value | liquidationPrice
  .liqNone → liquidationPrice ×2
  .makerFeeRate → makerFeeRate
  .minOrderNotional → minOrderNotional
  .price → order.price | price | mark
  .roomAfter → room ×2
  .roomBefore → room ×4
  .shortfallAfter → shortfall ×3
  .shortfallBefore → shortfall ×3
  .size → order.remaining | remaining
  .takerFeeRate → takerFeeRate
  .triggerPrice → triggerPrice
  =afterFromOutside → cumulativeNeeded | safeOutsideCash
  =afterOut → cumulativeNeeded ×3 | safeOutsideCash ×3
  =aggHold → openOrdersMarginHold
  =amt → amount
  =badDraftLev → leverage
  =badMarketSteps → tickSize | lotSize
  =baseEq → equity
  =baselineBillOutcomes → cumulativeNeeded | safeOutsideCash
  =baselineDailyCarryMain → mark | market.hourlyFundingRate
  =belowMinOrder → minOrderNotional
  =calc → mark | market.tickSize
  =carryHelps → hourlyFundingRate ×3
  =cum → amount
  =d → maintenanceDeduction
  =dMark → mark ×2
  =dailyCarry → hourlyFundingRate
  =ded → maintenanceDeduction
  =deduction → maintenanceDeduction
  =den → rate ×2
  =draftSize → size
  =effDraftMark → mark ×2
  =effLev → leverage ×2
  =eq → equity
  =eqBefore → equity
  =eqMain → equity
  =equity → isolatedEquity
  =fee → takerFeeRate
  =feeRate → takerFeeRate ×3 | makerFeeRate ×2
  =feeVal → fee
  =fillPrice → mark
  =flipIM → leverage
  =heldBefore → index
  =heldWasMissingData → mark ×2
  =holdAfter → crossWithdrawalFloorRate
  =holdBefore → leverage | crossWithdrawalFloorRate
  =holdEnd → leverage | crossWithdrawalFloorRate
  =horizonDays → max·0 | min#0:MAX_BILL_DAYS
  =im → max·1
  =invalidAfter → price ×3
  =isoEqParsed → isolatedEquity ×2
  =isoMM → mark
  =liqAfter → mark ×2 | market.tickSize ×2
  =liqBefore → index
  =liqBeforeByIndex → mark | market.tickSize | equity
  =lockLev → leverage ×2
  =lockParsed → lockedMargin
  =lot → lotSize
  =lp → limitPrice
  =marginParsed → margin
  =mark → mark ×3
  =mmSelf → mark
  =most → mark
  =newCarry → mark | hourlyFundingRate
  =newDraftMM → mark
  =noLock → lockedMargin
  =oldCarry → mark | hourlyFundingRate
  =oldDraftMM → mark
  =p → price
  =parsedSize → size
  =pnlToAt → mark
  =prevIsoEq → isolatedEquity ×2
  =putInDanger → shortfall ×12
  =px → limitPrice | mark
  =pxParsed → price
  =quoteSum → price
  =r → maintenanceRate | cashReserve
  =rate → rate | maintenanceRate ×2
  =rawFloor → crossWithdrawalFloorRate
  =rawLot → lotSize
  =rawMark → mark
  =rawPosMark → markPrice
  =rawTick → tickSize
  =recomputed → mark | market.hourlyFundingRate
  =remParsed → remaining
  =s → size | safeOutsideCash
  =sp → triggerPrice | price
  =stopPx → stop ×2
  =sumPosHoldBefore → mark | leverage | market.crossWithdrawalFloorRate
  =take → size
  =totalMM → mark
  =upnlParsed → unrealisedPnl
  =val → rate
  =validBefore → price ×3
  =w0 → tradingWithdrawable
  =wasIsoLiqBefore → index
  =wasNear → room ×4
  =wasPoolLiqBefore → equity ×2
  evaluateAtSize() buildUnknownResult#7 → fee ×3
  findSmallestCut() → add#0:flatSteps
  parsedOrdersOf() set#1 → lockedMargin
  prepareAccount() → add#0:poolKey ×4
live/risk/impact-adapter.ts
  .amount → amount
  .availableAfter → availableAfter
  .cumulativeNeeded → cumulativeNeeded
  .entryPrice → entryPrice
  .fee → fee
  .id → price
  .isolatedEquity → isolatedEquity
  .leverage → max·1
  .limitPrice → price ×4
  .liqAfter → liqAfter.price | liqAfter
  .liqBefore → liqBefore.price | liqBefore
  .lotSize → lotSize
  .makerFeeRate → makerFeeBps.value | makerFeeBps | makerFeeRate
  .margin → margin ×2
  .mark → mark.value ×2 | mark ×2
  .markPrice → markPrice
  .maxLeverage → max·1 ×2
  .minCutQuote → draftFillPrice
  .minOrderNotional → minOrderNotional
  .price → price ×2 | limitPrice
  .roomAfter → roomAfter
  .roomBefore → roomBefore
  .safeOutsideCash → safeOutsideCash ×2
  .shortfallAfter → shortfallAfter
  .shortfallBefore → shortfallBefore
  .size → size ×4
  .stop → stop
  .takerFeeRate → takerFeeBps.value | takerFeeBps | takerFeeRate
  .target → target
  .tickSize → tickSize ×2
  .tradingWithdrawable → tradingWithdrawable ×3
  .triggerPrice → price
  .unrealisedPnl → unrealisedPnl ×2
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
  =feeDec → fee ×2
  =fillPx → price
  =free → tradingWithdrawable
  =held → leverage ×2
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
  =remaining → remaining ×2
  =reserve → cashReserve
  =secs → round#0:intervalSeconds
  =size → size ×2 | maxSafeSize
  =sizeAdded → size
  =spotBuyFeeInBase → arrives ×2
  =sz → size
  =total → add#0:total ×2 | add#1:usable | add#1:v
  =trig → trigger
  =trigPx → triggerPrice
  =v → value | mayLeave
  =valDec → value ×2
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
  safeOutsideCashFromHave() set#1 → add#1:leaves | add#1:v
  safeOutsideCashFromHave() → value
  withWaitsAt() parseDec#0 → tradingWithdrawable | openOrdersMarginHold
live/risk/index.ts
  .account → value
  .around → value
  .atStop → stop.rest | stop ×2 | stop.result
  .closed → closed
  .equity → equity
  .fills → value
  .funding → funding
  .goesWithout → value ×2
  .value → value
  .watch → add#0:off
  =activeBills → value
  =adds → effect
  =aggOrderHold → value
  =base → value
  =from → value ×2 | price
  =fundingByMarket → funding
  =heldNow → value | size
  =made → value ×3
  =next → value ×2
  =trades → value
  =valueOf → value
  =walk → value ×2
live/risk/margin.ts
  .left → size
  .mark → value | mark
  .size → size
  .to → mark
  =against → left ×2
  =equity → add#0:equity | add#1:brings
  =fill → result ×3 | left ×2
  =held → left
  =isOut → left | add#0:equity
  =kept → add#0:sum ×2 | add#1:left
  =keptAt → left
  =left → add#0:left ×2
  =long → left
  =made → add#0:sum | add#0:result | add#1:left | sub#1:mark
  =mark → mark ×2 | mark.value
  =moving → to | mark
  =opens → sub#1:closes
  =priceAt → to | mark | add#0:mark | sub#0:to | sub#1:mark
  =result → sub#0:result ×2 | sub#0:price ×2 | sub#1:mark ×2 | result
  =rises → to | mark
  =said → equity
  =stays → sub#0:held | sub#1:closes
  =way → sub#0:price | sub#1:mark ×2 | sub#0:to
  aloneOnTheWay() dec#0 → mark.value | mark
  fillsOf() dec#0 → price | size
  walk() met#2 → leg.to | leg.mark
live/risk/most.ts
  mostOf() costsOnly#2 → add#1:OVER
live/risk/own.ts
  .asks → plain#0:value.asks | plain#0:value
  .bids → plain#0:value.bids | plain#0:value
  .covers → by
  .crossEquity → add#0:cross ×2 | add#1:needs ×2
  .index → index ×2
  .markets → value ×2
  .mode → value ×2
  .orders → value ×2
  .partTargets → up
  .subAccountsInUse → value ×2
  .total → total | value
  .value → value
  =ample → size
  =books → value
  =checks → data.value
  =cross → crossAvailable.value ×2 | value.crossAvailable ×2 | value ×2
  =feeComes → value | takerFeeBps
  =inAll → add#0:sum
  =indexByMarket → index ×2
  =last → price
  =lines → value ×2
  =listedMarket → value
  =markStr → mark.value | mark | markPrice
  =needs → value ×2
  =onePot → up
  =open → value ×2 | size ×2
  =owedThere → owed | value
  =ownKeys → data.elsewhere
  =shares → value ×2
  =value → data.value
  =valueOf → value
  =worth → value
  reading() untold#1 → value
live/risk/ready.ts
  .amount → size
  .price → price
  .remaining → size
  =covers → covers
  =isStopOf → trigger
  =stop → nearest#0:then | nearest#1:position | nearest#2:at
  =wanted → stops
  nearest() dec#0 → trigger.price | trigger
live/risk/steps.ts
  .tickSize → tickSize
live/risk/suppose.ts
  .crossAvailable → crossAvailable
  .equity → add#0:all | add#1:change
  .margin → add#0:margin | add#1:margin
  .orders → target
  =change → sub#0:is | sub#1:was
  =markPrice → markPrice | mark.value | mark
  =moved → sub#1:cost
  =stop → cover.stop | stop
  =total → add#0:before | add#1:size
  sumsOnce() dec#0 → together.equity | equity ×2
  supposed() dec#0 → size ×2 | price | entryPrice
  supposed() → liquidation
live/risk/walk.ts
  .cover → covers ×2
  .covered → covered
  .dollars → sub#0:dollars.total | sub#0:dollars | dollars ×2
  .dollarsAtMs → dollars
  .forcedClose → liquidationPrice.value | liquidationPrice
  .funding → value.rate | value ×2
  .loss → loss
  .margin → margin ×2
  .mark → mark
  .price → price
  .share → share
  .size → size ×2 | remaining
  .sizeDecimals → lotSize
  .stop → price ×3 | stop
  .total → dollars.total | dollars
  .trigger → price
  .value → size ×2 | markPrice | value
  = → price
  =after → stop
  =at → stop
  =before → price
  =book → plain#0:bids | plain#0:asks
  =cap → value
  =closed → size
  =dollars → terms.dollars
  =each → each
  =equity → equity ×2
  =fixLoss → tighten.loss | loss
  =fixLossCount → tighten.covered
  =full → value.size | value
  =keepSize → size
  =left → margin | unrealisedPnl
  =loss → size
  =mapped → tighten.stops
  =mark → mark.value | mark | value ×2 | size ×2 | markPrice
  =move → size ×2 | sub#0:mark | sub#1:stop | sub#0:stop | sub#1:mark
  =ours → ours
  =out → covers
  =own → marginAccount.value
  =price → price
  =profit → unrealisedPnl
  =ratioMargin → margin | size
  =ratioProfit → profit | size
  =realizedProfit → profit | size
  =size → size
  =stop → trigger ×2
  =taker → takerFeeBps.value | takerFeeBps
  =tiers → marginTiers.value
  fired, and # is still → left
  offeredBefore() away#0 → stop
  offeredBefore() → stop
live/risk/words.ts
  =pct → places
  =shareOf → value
  cash() → usd·0
live/risk/worst-days.ts
  =move → move
  =raw → value
  =worstDaysOf → value
live/rooms/borrow/asked.ts
  isAsked() same#0 → behind.amount | behind
  isAsked() same#1 → behind.amount | behind
  isAsked() → behind ×2
live/rooms/borrow/index.ts
  .amount → amount ×2
  .free → free
  .now → mayLeave | data.value
  .price → price
  .room → room
  .sellsAt → sellsAt
  .soldBelow → soldBelow
  =amount → add#0:owed | add#1:CENT
  =intent → data.value
  =openNow → value.open | value
  =owed → owed
  doing() → done
live/rooms/borrow/sold.ts
  =offLoan → sub#0:offLoan | sub#1:debt
  lastSold() dec#0 → amount
  lastSold() set#1 → add#1:amount
live/rooms/card/checkout.ts
  .amount → amount
  =amount → amount
  =asks → left
  =partner → leader.wallet | leader
  payWithCard() → done
live/rooms/card/index.ts
  .left → data.left
  .limit → limit
live/rooms/card/more.ts
  .amount → amount
  .body → changed
  .confirm → left
  .left → left
  .nonce → stays
  .sawChange → changed
  .to → to
  .upTo → limit
  =alone → done
  =is → to ×2 | amount ×2
  =limit → add#0:id
  =own → limit
  =says → amount
  =signature → stays
  answerAsk() alone#2 → add#0:id
live/rooms/card/notices.ts
  # for bills isn’t set asid → waiting
live/rooms/card/sale.ts
  =decimal → plain#0:amount
  =open → value
live/rooms/card/stop.ts
  =isAway → value
live/rooms/card/try.ts
  tillReady() → data.ready
live/rooms/card/wallet.ts
  changeWalletCard() → done
live/rooms/fees/index.ts
  .value → usual
live/rooms/get-paid/book-file.ts
  =came → amount
  =cents → plain#0:sum
  =rows → month | hour | did
  =soFar → add#0:soFar | add#1:came | sub#1:went
  =went → amount
live/rooms/get-paid/index.ts
  () staysFor#0 → size
  .amount → amount ×4
  .done → done ×9
  .id → sold
  .network → value ×7 | done
  .read → done
  .says → done.says | done
  .to → leader.wallet ×2 | leader ×2 | to
  .toSign → done | max·1 | max#1:months
  .value → value ×2
  =backFor → done
  =buy → done | amount
  =came → done
  =follow → add#0:key
  =giveBack → done
  =going → add#0:back ×2
  =handOver → done
  =into → value
  =just → value
  =kept → amount
  =leader → trading.leader | value.trading | value
  =leavesByItself → from ×2
  =mine → value.buys | value
  =network → value
  =readOf → done
  =renew → done
  =seller → value
  =sendBack → from
  =sendsNow → done
  =signOffer → done
  =stop → done
  =to → wallet
  =withWallet → done
  sale:# → done
live/rooms/get-paid/moved.ts
  .value → data.moved
  steady() → by
live/rooms/get-paid/waits.ts
  .byItself → from
live/rooms/get-paid/web.ts
  .connect → done
  .file → done
  .text → done | value
live/rooms/group/index.ts
  .agree → fee
  .fee → fee
  .look → fee
  .most → mostBps
  .open → open
  .wallet → wallet
  =known → value
  =one → value
  =own → wallet ×2
  =owner → wallet ×5
  =parts → add#0:cost.leaderBps | add#0:cost | add#1:cost.appBps | add#1:cost
  =same → wallet
  =share → mul·half-up | mul#0:bps | mul#1:SHARE
live/rooms/group/page.ts
  .value → value
  =owner → wallet ×5
live/rooms/index.ts
  .now → value
  =all → value | goes
  =says → goes
  =value → needs | value
  fees .title → fees
  group .goes → waits
  passes .goes → left
  payouts .goes → waits
  savings .goes → waits
  savings .title → savings
live/rooms/limits/index.ts
  .amount → fact.amount | amount ×3
  .from → next.from
  .left → left
  .most → most
  .payee → to ×3
  .refunded → refunded
  .start → most
  .wentOut → used
  =its → amount ×2
live/rooms/passes/index.ts
  # left on → add#1:left
  # left. Show its code at t → left
  .price → price
  .was → used
  =before → value
  =has → left
  =heldOf → left
  =isPass → price | face
  =of → value
live/rooms/pay/abroad.ts
  .amount → amount ×2
  .dollars → dollars | amount
  .ours → price.ours | price | ours
  =agrees → hundredths#0:total | price.amount | price ×2 | amount | price.ours | ours | rate
  =moved → data.moved
live/rooms/pay/bank.ts
  .amount → debit
  .fromWallet → add#0:id
  .ours → ours
  .shopsOpen → open
  =payer → from
live/rooms/pay/left-open.ts
  =one → value
live/rooms/payday/index.ts
  .result → result
  =from → from
  =past → data.before
  =trades → closed
live/rooms/payday/plan.ts
  .amount → amount
  .cap → cap ×2
live/rooms/payouts/index.ts
  .made → made
  =isSameList → total ×2 | amount ×2
  asWallet() → done
live/rooms/payouts/may-sign.ts
  =listOf → amount
live/rooms/savings/index.ts
  .dollars → dollars | value.dollars | value
  =by → elsewhere
  during() → done
live/rooms/savings/may-sign.ts
  =of → part
  wrongPlan() contractsFor#0 → dollars
  wrongStop() contractsFor#0 → dollars
live/rooms/savings/reading.ts
  .takenOut → takenOut
  .watch → add#0:tell ×2
  .worth → worth
  =beside → sub#1:there
  =heardAt → max#1:at
  =leaving → amount
  =left → sub#1:units
  =units → amount
  bring() → add#0:user | add#1:data.move
  cameSince() dec#0 → free
  cameSince() str#0 → sub#0:now | sub#1:then
  canCome() → savings | free
  spare() dec#0 → free
  spare() → sub#0:coming | sub#1:others
live/rooms/shop/file.ts
  =cash → sub#1:minor
  =net → sub#0:gross | add#0:fee | add#1:back | add#2:guest
  at() two#0 → month | hour
  bookFile() as#0 → fee
  bookFile() map#0 → by
  bookFile() sum#0 → gross | one.fee | one | net | cash
live/rooms/shop/index.ts
  .count → data.fits
  .fromMs → from
  .one → one
  .paid → data.closed
  .toMs → to
  =month → month
  =most → sale | upTo
  =now → value
live/rooms/your-ai/index.ts
  =d → value
  =paid → who.was | amount ×2
live/rooms/your-ai/tools.ts
  .pattern → raw
live/say/coming.ts
  .watch → add#0:own ×3
live/say/ladder-line.ts
  =band → raw ×2
  =far → from | to
  =many → raw
  =near → mul#0:mark
  =size → raw
  =stop → raw
  is far from the price of #. Check it. → mark
  ladderLine() dollarsOrCoins#3 → mul#1:mark
live/say/meant-else.ts
  =CASH → raw
  =LOSS_AFTER → raw
  =LOSS_BEFORE → raw
  =MOST → raw
  =N → raw
  =OWN_AFTER → raw
  =OWN_BEFORE → raw
  =OWN_FROM → raw
  =OWN_WORDS → raw
  =WON → raw
  =size → size.amount | size
  =sizes → mul#1:leverage
  =times → leverage
  at # → price
  at ## → leverage
  stop # → stop
  target # → target
live/say/numbers-spoken.ts
  .value → value
  =p → max#0:length | max#1:length
  =val → value
  compileSpokenNumbers() push#0 → value
live/say/on-every.ts
  =ASK → raw
  =AT → raw
  =AWAY → raw
  =EVERY → raw ×6
  =FAR → raw
  =GROUP → raw
  =ON → raw
  =ONE → raw ×6
  =ONE_THEN → raw ×2
  =OPEN → raw
  =SOME_TO_ENTRY → raw ×2
  =STOP → raw
  =THEN → raw ×3
live/say/own-sale.ts
  =front → here
live/say/portfolio.ts
  =afterVerb → index
  =beforeAnd → index
  =beforeExcept → index
  =computedStop → mul#0:start | mul#1:dist
  =dist → abs#0:entry | abs#0:stop | div#1:entry
  =exceptSearchStart → index
  =isLosingSideStop → stop ×3 | entry ×3
  =match → profit ×2
  =pct → abs#0:entry | abs#0:stop | div#1:entry
  =pnlOk → profit ×2
  =pool → profit ×4
  =remainder → index ×2
  =remaining → profit ×2
  =sizeExpr → mul#0:size | mul#1:scale
  =start → ask | bid
  =sz → num·6 ×2 | mul#0:size | mul#1:scale | size
  You hold no # position, so nothing is → unknown ×4
  exact coin or dollar size (for example “# → num·6 | mul#0:size
  posValue() → mul#0:size | mul#1:mark
  resolvePortfolioClose() → add#0:market | add#0:id ×2
  shareWord() → num·2
  stop #% → num·2 | pct
live/say/reader.ts
  # is far from the price of → n
  # is → start ×2
  # or → size
  # times the risk → n
  #× leverage → n ×2
  , not #. → n ×2
  .amount → mul·floor ×2 | mul#0:equity | mul#0:may
  .lev → lev
  .next → max·6 | max#1:next.length
  .stop → mul#0:from | mul#1:away
  .w → n
  =about → low ×2
  =aboutMargin → low ×3
  =after → low
  =all → size | amount | mul#0:amount | equity | beside
  =allOneMarketOrders → low ×3
  =amount → amount
  =amountNext → low ×2
  =asked → amount
  =asks → mul#0:many | mul#1:start
  =at → entry | stop ×2 | target | price·1 | mark | div#0:cost | div#1:size | stop.price
  =away → low
  =bare → size | n
  =bestPos → index
  =big → div#0:asked ×2 | div#1:start
  =bought → t.low
  =called → exact | plain#0:w
  =canonTokens → canonical
  =check → canonical
  =choices → canonical
  =closes → whole | t.low
  =coin → exact
  =coins → open | low ×3
  =eitherOr → low | target
  =exit → n
  =exitNext → low ×2
  =exits → stop | target
  =fmt → amount ×2
  =goes → t.low
  =gone → exact
  =have → size | amount
  =hits → exact
  =inDollars → n
  =isName → low ×2
  =lev → lev
  =limit → entry
  =m → low
  =many → exact | plain#0:x
  =means → n ×2
  =much → amount
  =now → ask | bid
  =off → low
  =ok → below
  =one → n | round·0 | round#0:equity
  =open → ask
  =orders → low ×3
  =part → div#0:n ×2 | div#1:worth | min#0:ONE | min#1:div·ceil | div#1:have
  =partly → share | size
  =pct → num·2
  =price → mul#0:from | mul#1:n
  =profit → low
  =res → canonical
  =risk → risk
  =said → t.low
  =selling → t.low
  =share → share
  =show → n
  =size → size ×2
  =skip → low
  =skipItsDeed → low
  =smaller → t.low
  =st → stopAim ×2 | dir ×2 | mark | start
  =start → toStep#1:limit | ask | bid
  =stopAim → stop
  =t0 → size
  =targetAim → target
  =tg → targetAim ×3 | dir ×3 | mark | stop.price | stop | div#0:cost | div#1:size | at | start
  =to → stopAim | dir | mark
  =w → low ×3
  =ways → cut#0:low | cut#0:gone | n
  =words → low
  =worth → mul#0:have | mul#1:mark | mul#0:n ×2 | mul#1:start ×2
  =x → lev
  At # or at market? Keep one. → limit
  Close # or → share
  Limit # or → price ×2
  Stop # or → stop ×2
  Take profit # or → target ×2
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
  or #? → size | price ×2 | stop ×2 | target ×2 | share
  price → entry
  read() → add#0:raw ×2 | add#0:sp | add#0:many | add#1:value | add#0:w
  sayCore() no#2 → cut#0:gone
  sayCore() num#0 → toStep#1:mark | from
  sayCore() → lev ×2 | target ×3 | stop | risk ×2 | share ×3 | size ×2 | entry ×2
  stop # → n
  stop → stop
  target # times the risk → n ×2
  target # → n
  target → target
live/say/restate.ts
  ### of → lever | price | stop | target
  #x## ### at .amount → amount
  .amount → amount ×2
  .n → amount
  .unit → amount ×2
  =a → amount ×3
  =amount → amount ×2
  =front → amount ×3
  =loose → amount ×3
  =n → amount ×2
  =same → amount ×3
  pieceOf() → stop
  price → price ×2
  restated() → amount
  stop → stop ×2
  target → target ×2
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
  =one → usual
  =price → trigger
  =profit → profit
  =size → size
  =valueOf → value
live/say/seen.ts
  =dollarsOrCoins → worth
  =price → mul#0:made | div#1:made ×2
  =results → ownIfStop | ownIfTarget | ifStop | ifTarget
  =wanted → mul·ceil | mul#0:lost | mul#1:r
  num() formatAmount#0 → round#0:one | round#1:places
  or # → many
live/say/spoken.ts
  .words → ask
  =after → index ×4
  =afterAbort → index
  =afterAll → index
  =afterHasMarketOrAll → exact
  =before → max·0 ×2 | index ×5
  =choices → index ×2
  =hasNamedMarket → exact
  =hasResolvedMarketOrAll → exact
  =hasTargetMarketRaw → exact
  =idx → index ×2
  =isGroupFilterSlot → max·0
  =isResolvedMarketTok → exact
  =s → index ×10
  =singleNamedBases → exact
  =withoutRamble → exact
  marketLookup() → add#0:b ×4 | add#0:nl | add#0:alias
  rewriteNaturalClauses() → add#0:b
live/services.ts
  .closed → value
  .is → value
  .read → value
  .up → value
  .value → data.value | value
  .watch → add#0:own | add#0:teardown ×2 | add#0:ownCb
  .why → value
  =address → data.wallet
  =lastAddress → value
  =made → data.value
  =one → data.value
  =own → value.wallet | value
  =restsUntil → min#0:REST_MS
  =tellingHeard → max·0
  read() → add#0:key
  tellLater() → add#0:tell
  tellTogether() → add#0:tell
live/setup/index.ts
  .opened → add#0:look
  .value → data.value
  .wrote → add#0:in
  =both → value
  =stop → add#0:ns
  carry() take#2 → value
  carry() → add#0:ns ×2
  soon() → add#0:ns
  take() set#0 → piece
live/setup/parts.ts
  .apart → plain#0:value | plain#0:one
  =named → plain#0:one
live/shared.ts
  .amount → risk
  .draft → value
  .held → value | data.value
  .leverage → leverage
  .price → worst
  .stop → stop
  .take → value ×2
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
live/spend/follows.ts
  .watch → add#0:looker
live/spend/index.ts
  .amount → amount
  .fee → way.fee ×2
  .goes → mayLeave
  .least → least
  .mayLeave → out
  .missing → covers
  .onHome → value
  .part → amount | value
  .reaches → open
  .stop → price
  .to → to ×2
  =all → onItsWay | from
  =amount → amount
  =back → refill
  =beside → goes
  =byName → amount
  =differs → amount
  =dollars → onItsWay ×2
  =fee → fee
  =goesAnyway → promised
  =isUnsaid → value
  =lacks → lacks
  =leftSince → from
  =may → mayLeave
  =most → most ×2 | from | to
  =moves → amount
  =noFee → noFee
  =onItsWay → onItsWay
  =others → onItsWay
  =ours → ours
  =paid → today.left | today
  =pays → value
  =pockets → value ×2
  =promised → promised
  =read → goes
  =room → day.left
  =rows → onItsWay
  =there → value
  =valueOf → value
  =way → to | off.closed
  =wentAt → max#0:startedAt
  at # → stop ×2
  fromSavings() dec#0 → saved
  notPromised() dec#0 → saved
live/spend/plug.ts
  .trading → trading
  paydayAllowed() matchesPayday#0 → value
  paydayAllowed() payable#1 → trading
  paydayAllowed() paydayTo#0 → value
live/standing.ts
  .watch → add#0:own
  =newest → value
live/store.ts
  .at → one
  .onHangs → add#0:one
  .value → value ×3 | one.value | one
  .watch → add#0:one | from
  =at → min#0:at | min#1:at
  =fresh → value ×4
  =next → value
  =owed → value
  =sources → from
  =stands → max·0 | max#1:left
  =stop → add#0:onChange
  all() push#0 → value
  live() derive#0 → one ×3
  perKeyLately() slice#1 → max·0
live/together.ts
  .answer → sent ×2
  =leave → sent
  together() → add#0:name
live/trades-of.ts
  .amount → amount
  .made → made
  .openedAt → from ×3 | open
  .price → price
  .result → sub#0:closed | sub#1:fees | add#1:funding
  .side → open
  .size → peak
  =adds → after | before
  =after → add#0:before | add#1:amount | sub#0:before | sub#1:amount
  =amount → amount ×2
  =at → after
  =closed → add#0:closed | add#1:made
  =ends → after ×2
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
  fundingOf() set#1 → add#1:amount
  fundingOf() → add#0:id
  inOrder() get#0 → after
  inOrder() set#0 → after
  walked() size#0 → before
  walked() stepOf#2 → sub#0:amount | sub#1:over
  walked() stepOf#5 → sub#0:fee | sub#1:next
  walked() → peak | closed | fees
live/usual.ts
  .entry → price
live/waits/happens.ts
  =line → price
live/waits/index.ts
  .price → price
  .stop → stop
  .target → target
  .watch → add#0:one
  .words → price
  =answer → add#0:id | by
  =ask → value
  =asked → ask
  =it → value
  =nameOf → stop | target
  =out → by
  =row → value
  =valueOf → value
  Its time is over. From # to → unread.from
  make() → add#0:id
  to # nobody could → unread.to
  whenOfRow() whenOf#1 → targetPrice
live/waits/keep.ts
  .held → size
  .price → stop | price
  .risk → amount
  .size → amount
  .stopAway → stop
  .targetAway → target
  .targetPrice → price | targetPrice
  .value → amount
  =plan → away
  =share → share
live/waits/plan.ts
  .amount → risk | size | value
  .price → price
  .share → percent | size
  .stop → price | stop
  .target → target
  =far → mul#0:price
  =from → price ×2
  =share → percent
  awayFrom() text#0 → toStep#1:at
  stillThere() dec#0 → size
live/waits/read.ts
  # is far from the price of → price
  , or by #? → price
  .leverage → lev ×2
  .one → hundredths·half-up
  =a → earns.amount
  =at → index | ownIfStop ×2 | ifStop
  =away → mul#0:mark | mul#1:price | price
  =by → far | price
  =done → price
  =front → says
  =i → long
  =kept → away
  =length → other
  =loose → far
  =plain → a
  =price → toStep#1:price
  =set → usual
  =share → div#1:of
  =what → size
  To #, or by → price
  at # comes first and closes i → x
  at # → price
  at #. → price
  condition() → price | far | done
  effectOf() parse#0 → size
  effectOf() usd#0 → abs#0:a
  is above # already. → price
  is below # already. → price
  is far from the price of #. Check it. → mark
  near() → toStep#1:raw
  or a candle of 1h, 4h or 1d, and not of #. → other
  stop → stop.price | stop
  target → target.price | target
live/waits/words.ts
  #% away → stop | target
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
  actWords() sizeWords#0 → size ×2
  at # → price ×2
  came() shown#0 → price
  close # → share
  from # to → from
  risk # → amount
  stop # → stop ×2
  stop to # → stop
  take profit to # → targetTo | target
  target # → target ×2
  to # → to
  waitsFor() shown#0 → price
  waitsFor() → says
live/wallet-first.ts
  .words → value ×2
  =next → value
  =words → value
live/wallet-shut.ts
  =isShut → value
live/wallet.ts
  =first → first.wallet
  =isMaking → value
  =isMine → value
  =one → wallet ×2
  =said → data.value
  signByFirst() runSignRequest#1 → wallet
  useOurs() told#0 → wallet
live/you/acts.ts
  .standing → value
  =said → value
  createActs() → behind
live/you/answers.ts
  .list → value
  .mark → value
  .unread → value
  =ours → value ×2
  We marked your message as resolved We answered you .at → changed
  We marked your message as resolved We answered you .id → changed
  We marked your message as resolved We answered you .read → changed
live/you/closing.ts
  closingOf() set#1 → add#1:amount
live/you/facts.ts
  lockOf() → value
live/you/inbox.ts
  %. Margin needed then to return to it: #. → asked
  .fee → fee
  .price → price ×2
  .result → result
  .unread → min#0:unread | min#1:length | max·0
  =even → price
  =exit → exit
  =extra → value
  =from → value
  =look → value | add#0:id
  =newest → max·0 | max#1:value
  Margin used then: # of → used
  in needed then to return to that level: #. → asked
  of #. Higher margin use incre → value
  ownTime() text#0 → from
live/you/index.ts
  .before → before
  .most → limit
  .proved → value
  .shown → value
  .trading → trading
  =open → value ×2
live/you/later.ts
  .reach → reach
live/you/left-standing.ts
  .price → price
  .size → size
live/you/letters.ts
  .list → changed ×2
live/you/orders.ts
  .end all keys → data.cap
  .prove email → ask
  .renew password → ask
  .tell me about → told
  .tell me by → told ×5
  =answer → told
  =now → value
  =opensAt → data.ask
  =s → max·1
  =silenceOthers → told | result
live/you/telling.ts
  =readLocalPushBrave → value
  =readLocalPushEndpoint → value
live/you/told.ts
  =brave → value
  =endpoint → value
live/you/traders.ts
  .value → value ×3 | value.elsewhere | value.others
  =access → value
  =up → up
live/you/wallets.ts
  .back → value ×3
  .more → signatures.left
  .on → value.wallet | value
  .to → value
  .waitSeconds → value
  =it → value
  =own → wallet
  =to → value
ui/account-scope.ts
  =as → value
  =made → value.made | value
  =viewChanged → value
  =walletChanged → value.used | value
ui/alerts/Condition.tsx
  .near → mark
  .note → target.value | target
  .price → price
  .value → value | target.value | target
  =answer → ask
  =ask → mark
  =days → max·1 | round#0:days
  =level → value
  =orders → waits
  =other → than
  =ready → ask
  =told → value
  =v → target.value | target
  Then() → effect
  aria-invalid=The number → value
  onChange=<input → target.value | target
  onChange=<select → target.value | target
  onChange=Formula → target.value | target
  onChange=The order → target.value | target
  side=<Study → than
  value=What it is held against → than
ui/alerts/TellHere.tsx
  .part → part
  .value → value
  =all → value
  =fresh → value
  =stops → waits
  =to → to
  =told → value
  onChange=The six digits in our message → target.value | target
  …Show Close → price ×3
ui/alerts/draft.ts
  .t → round#0:t
  .than → watch.than
  .value → than.value | watch.than
  =first → than
  =level → than.value | than
  =onlyReached → than
  =said → funding.rate | funding | openInterest | change24h
  =than → than
  =value → value
  factOf() → funding
ui/alerts/offer.ts
  =hearsElsewhere → others
  =kind → about
ui/app/coin.tsx
  =high → max·1
  =width → max·1
  keep() delete#0 → value
ui/around/entrance.ts
  #px → toFixed·2 ×3 | toFixed·3 ×3
  .opacity → max·0.001
  .translate → toFixed·3
  0 #px → toFixed·2
  = → cut·0·255
  =X → left ×2
  =a → abs#0:x | much | spread ×3
  =above → cut·0 | cut#0:at | cut#2:STEPS
  =at → cut#0:l
  =away → max·0 ×2 | max#0:left
  =b → abs#0:y
  =b1 → cut·0·255
  =behind → behind
  =by → max·4 | min·0.05
  =coarse → max·4 | max#1:fine
  =dpr → min·2 ×2
  =draw → near ×2 | toFixed·3
  =edge → round#0:cut·3
  =field → max·0
  =filtered → cut·0·255
  =g1 → cut·0·255
  =height → max·1 | round#0:h
  =leaves → near
  =less → min#0:r | max#0:warm
  =lit → cut·0 ×2
  =low → max·0
  =moves → left | near
  =near → near ×2
  =now → cut·0 | cut#2:LATE_MS
  =off → max#0:a | max#1:b
  =pane → behind
  =part → much
  =r → max·1
  =r1 → cut·0·255
  =rests → abs#0:near ×2
  =s → max·0.32 | max#0:sigma | max·0
  =sharpness → max·0.001
  =softest → cut·0.85·2.4
  =t → abs#0:x
  =to → effect
  =width → max·1 | round#0:w
  blur(#px) → toFixed·2
  enters() softer#1 → behind
  enters() → behind
  grows() → max#0:W | max#1:a | max#0:H | max#1:b
  inset(#px → toFixed·3
  px #px round 12px) → toFixed·2
  px #px → toFixed·2 | toFixed·3 ×2
  rgba(#, → toFixed·1
ui/around/film.ts
  fails() → add#0:src
ui/around/first.ts
  =button → target
  =largest → max#1:min·1
ui/around/fresh.ts
  =mark → mark | value
  =market → value
  fresh() replace#1 → plain#0:toStep·half-up | toStep#0:mul·half-up | mul#0:mark | add#1:div·half-up | div#0:away | neg#0:away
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
  .at → value ×2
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
  Around() useState#0 → min#1:length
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
  Your usual → usual ×2
ui/columns/afford.tsx
  .availableAfter → freeAfter
  .equity → equity
  .exactAfterFree → after.free | after
  .rates → value
  =coin → value
  =fresh → value
  =nameOf → value
  =spend → spend
ui/columns/again.ts
  .result → net
ui/columns/all-ends.tsx
  .share → share
  =drawn → sum
  =made → target.ahead | target
  =partial → share ×2
  =whole → target ×2 | target.covers
  …Close all → sum
ui/columns/alone-pages.tsx
  =copies → left
  =ideas → alone | worth ×2
ui/columns/alone.ts
  =aheadOf → ahead
  =leaves → ideas | leaving
  =reading → value
  =settled → alone.settled | alone
  =short → value
  =source → safeMoney
  =trades → size | stop.trigger | stop ×2 | stop.covers
  =walk → value
  useBeside() map#0 → leaving | stop
  useBeside() stringify#0 → ideas
ui/columns/arrives.ts
  =link → shared
  useArrives() useEffect#0 → shared
ui/columns/ask-review.ts
  .words → waits
ui/columns/below.tsx
  =all → max·4 | max#1:most
  =at → stop | trigger
  =brings → brings
  =list → value ×2
  =sum → add#0:a | noBetter#0:v
  =unread → stop ×3 | stop.trigger
  =x → brings
  a=<Row → at
  b=<Row → brings | noBetter#0:cost | what | amount
  b=If every # fires# If every take profit is reached → v
  className=<span → amount
  more=<Row → from
  warn=<Row → needs
ui/columns/beside.tsx
  .amount → wallet
  =linesElsewhere → amount
  =others → money.elsewhere
  =own → amount
  =useElsewhere → money.elsewhere
  =worth → add#0:a | add#1:b
  On its way between your wallets .amount → onItsWay
  Trading of your ## .amount → trading
  besideOf() cash#0 → worth
ui/columns/bill-noted.ts
  =frame → value
ui/columns/called.tsx
  onChange=<input → target.value | target
ui/columns/can-pay.ts
  =amount → add#0:lacks | add#1:fee
  =home → spend
  =isFeeCoin → from | to | fee
  =isOut → from | to
  =isUnread → amount
  =lacks → sub#0:amount | sub#1:most
  =lies → from | to
  =out → from | to
  =outToAddress → from | to | off.closed
  =payers → from
  =pays → to | most ×3
  =placesOf → from ×2 | to
  =placesWith → amount
  =saved → amount | spend
  =sendUnread → from | to | most
  =short → sub#0:amount | sub#1:most
  =shutOut → from | to
  =stay → amount
  =there → from | to
  Move # from trading first → amount
  You can use # → free
  Your savings have the rest. .need → amount
  Your wallet needs # → lacks
  unreadHere() unreadOf#0 → value
ui/columns/can.ts
  =sells → amount | money.sale
  =sendable → to
  =ways → off.closed
  leads() some#0 → to ×3 | from ×3
  walletHas() → value
ui/columns/cash-day.tsx
  onToggle=<details → currentTarget.open
ui/columns/cash-entries.tsx
  =bank → value
  =beside → amount
  =checked → value | day.everything
  =entry → value
  =fees → sums.fees | value
  =free → value
  =frozen → value
  =gap → value
  =holds → amount
  =matching → value | due | amount ×2
  =missing → value ×2
  =stopped → value ×2
  =total → value
  Closed trades and sales .amount → closed
  Entries() → value
  Funding .amount → funding
  Pair() cash#0 → amount
  Pair() cash#1 → change
  Trading fees .amount → sub#0:fees | sub#1:fees
  amount=<Pair → amount | abs#0:amount
  amount=On the way → stillComing
  amount=Savings → savings
  amount=Set aside · → amount
  amount=Started with Started with · before wallet promises → openingCash
  amount=Still promised in your wallet → neg#0:promised
  amount=Wallet → wallet
  amount=bills · next Set aside for · due → bills.amount
  amount=· until · until settled or released → amount
  more fits from → from
  moves=<Moves → value
  words=bills · next Set aside for · due → bills.many
  · due# → bills.due
  …more fits from → amount
ui/columns/cents-of.ts
  .closed → closed
  .fees → fees
  .funding → funding
  .made → cents
  .sold → sold
  =afterwards → after
  =booked → of | plus ×2 | v | max·2
  =both → sub#0:closed | sub#1:sold | sold
  =cents → sub#0:figure
  =costs → noLess#0:of
  =digitsOf → cut#0:x | cut#1:n ×3 | cut#0:whole
  =each → nearest#0:x
  =figureOf → cut·2 | made
  =inDigits → nearest#0:figure
  =inFull → cut·2 | cut#0:x
  =isSmall → abs#0:x
  =left → sub#0:whole | sub#0:figure
  =listed → x ×2 | plus ×2
  =listedLine → what | plus
  =partsIn → closed | funding | fees
  =rest → sub#0:whole
  =rounded → nearest#0:x
  =said → booked·6 | x
  =sums → sum
  =target → add#0:left
  =to → cut#0:x | cut#1:n
  =v → cut#0:of | cut#1:least
  comeTo() cmp#0 → cut·2
  knownSubtotal() → add#0:closed | add#1:funding | add#2:fees
  rowsIn() comeTo#0 → funding ×2 | fees ×2 | closed
ui/columns/cents.ts
  =arrived → amount ×2 | money·
  =exact → x | plus
  =gets → noBetter#0:of
  =makes → noBetter#0:of
ui/columns/chart.tsx
  =Worth → last | v
  =current → left
  =d → toFixed·1 ×2
  =dollars → round#0:v
  =h → max#0:h | max#1:h
  =hi → max#0:hi ×2 | max#1:v ×2
  =l → min#0:l | min#1:l
  =last → value
  =lineWidth → max·1
  =lo → min#0:lo ×2 | min#1:v ×2
  =look → value
  =px → max·1
  =st → toFixed·10 | max·1e-9 | max#0:n
  =t → min·1
  =words1 → v
ui/columns/checklist-edit.tsx
  .holds → target
  =list → value
  onChange=New line → target.value | target
ui/columns/checklist.tsx
  checked=<input → done
  data-waits=<fieldset → waits
ui/columns/close-half.tsx
  Close half → amount
  aria-description=Close half → amount
ui/columns/closed-list.ts
  .amount → result | total ×2
  .total → total
  =cut → money.cut
  =of → money.cut
  =own → value
  Fees .amount → fees
  Funding .amount → funding
ui/columns/coin.tsx
  # a day → carry
  # done → filled
  # left · Fill unknown → filled.remaining | filled
  # more, further away → left
  , # in all → size
  , # of it → size
  , follows by # → stop
  .a → price
  .at → trigger | price
  .price → entry | stop.trigger ×2 | stop ×2 | target.trigger | target | trigger ×2 | price ×3
  .size → size
  .stop → stop
  =About → about ×2
  =Line → at
  =brings → open
  =coinMark → stop.trigger | stop ×2 | stop.covers | size
  =fromWallet → price
  =marks → entry | stop.trigger | stop ×4 | trail.away | stop.covers | stop.bare | size | target.trigger | target | targetFired.left | trigger
  =sold → sold
  =stop → stop
  =waiting → price | trigger | size | filled
  =wallet → price
  =watching → price
  Bought at # → bought.price
  Its stop loss at # was reached and didn’t s → coinIs | failed.stop
  Moves() one#1 → week | month | quarter
  Moves() slice#1 → max·12 | max#1:min·20
  Size · Value → size
  Stop loss, # of it → size
  Take profit fired → many·8 | x
  Take profit# → target
  Yours() slice#1 → max·0
  a=# ## Buy Sell → trigger | price
  a=<Row → amount | trigger | stop.trigger | stop | many·8 | x
  a=No take profit → coinIs ×2 | trigger | stop.trigger | stop
  a=On its wayIn ## → amount
  a=Take profit## Take profit fired No take profit Take profit n → target.trigger | target | many·8 | x
  at=Entry → entry
  at=Liquidation Liquidation, in all Liquidation, from entry → liquidation
  b=# a day# → neg#0:carry
  b=# ended, # won# → closed
  b=24h volume → volume
  b=<Row → cents
  b=Best and worst → best
  b=Fees · Funding → add#0:paid.fees | add#1:paid.funding
  b=Highest ever, # ## → top.price
  b=Liquidation Liquidation, in all Liquidation, from entry → makes
  b=Long Short stop take profit liquidated → result
  b=Made you in 24h in ## Made you in 24h → day
  b=Next funding → carry.amount | carry
  b=No take profit → brings
  b=Size · Value → value
  b=Spot PnL after fees → sold
  b=Take profit## Take profit fired No take profit Take profit n → target
  c=<Fact → v
  c=A usual day. #: #×# The last 24h A usual day → pct·1 | usual
  c=Best and worst → worst
  c=Highest ever, # ## → pct·0 | top.below
  c=On its wayIn ## → change24h
  c=Unrealized PnL → pct·1 | share
  className=<span → change24h | share | carry.amount | carry | target | makes | sold | closed | best | worst | result | neg#0:carry
  key=On its wayIn ## → onItsWay
  name=# ## Buy Sell → size
  name=<Row → says
  name=A usual day. #: #×# The last 24h A usual day → toFixed·1
  name=Long Short stop take profit liquidated → many·4 | size
  name=Position × → leverage
  press=# more, further away# → open
  to=<Away → trigger ×3 | target.trigger | target | price ×2
  to=<Left → carry
ui/columns/danger.tsx
  .amount → safeQuote | safeBase
  .availableAfter → freeAfter
  .exactAfterFree → after.free | after
  .price → price ×2 | worst
  .sizeStep → sizeStep
  .sized → size
  =counts → value
  =others → value
  =safe → safeMoney
  =target → value.target | value
  className=<button → cut
  className=<span → mark
ui/columns/dates.tsx
  Marks() → short
ui/columns/deal-words.ts
  # at → size
  # left → left
  # margin → neg#0:amount | amount
  .figure → brings
  .more → did | left
  .says → value | least
  .warn → by
  .words → plain#0:words
  =all → asked.cutTo | asked.size | add#0:net | add#1:open
  =askedOf → size
  =at → v ×2 | many·8
  =before → add#0:left | add#1:size
  =beforeFunding → sub#0:made | sub#1:fees | add#1:settlementAdjustment
  =big → many·8 | size
  =by → by
  =cut → asked.cutTo
  =feeDigits → fee | fees
  =half → neg#0:off | sizeStep
  =least → cut#0:value | cut#1:n ×2 | cut#0:all
  =off → add#0:size | add#1:size | sub#1:before
  =out → amount
  =price → to | from
  =rest → asked.remaining | sub#0:all | sub#1:size
  =values → value
  By its price Closed so far .value → made
  Collateral adjustment .value → settlementAdjustment
  Fees .value → neg#0:fees
  Funding .value → funding
  Leverage #× → leverage
  What came out .value → net
  at # or better → price
  at # → price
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
  Take profit .value → target
ui/columns/doors.tsx
  =here → protected.here
  =later → more.goes
  =running → ideas
  useDoors() door#1 → sign
ui/columns/ended-idea.tsx
  # is still in its account. → lies
  .words → amount
  =part → alone
  =settled → settled
  EndedIdeas() useEffect#0 → add#0:name
  Withdraw its # → lies
ui/columns/figure.ts
  =inCoin → many·5 | coin
  =keep → max·1
  =pct → percent· | a
  =priced → p
  =rough → d
  =s → round·half-up | round#0:a | round#1:places
  =seen → toFixed·12
  =usable → round·0·floor | round#0:of
  =whole → cash·0 | of | plus
  cash() usd#0 → a
  cash() → usd·
  many() → abs#0:a
ui/columns/first-review.tsx
  at=<LossLine → at
  cost=<LossLine → abs#0:makes
  size=<LossLine → many·8 | size
ui/columns/guard.tsx
  () → last
ui/columns/half.ts
  .amount → many·64 | size
ui/columns/holds.tsx
  =now → value
ui/columns/home-dollars.ts
  =dollars → onItsWay
  =free → spend | amount
  =loan → borrowed.cents | borrowed | onItsWay
  =preview → cash
  =spending → onItsWay
  =value → value
  =whole → noBetter#0:value
  Borrowed .value → neg#0:value
  Set aside .value → sub#0:total | sub#1:free
  useHomeDollars() spendingRows#0 → value
  useHomeDollars() spendingRows#1 → value
  useHomeDollars() spendingRows#2 → value
ui/columns/home-rows.tsx
  .width → max·1 | max#1:b
  =at → toFixed·1 ×2 | most | sum
  face=<Row → face
ui/columns/home.tsx
  # ### take profits from take profit, # of it# .at → trigger
  # ### take profits from take profit, # of it# .near → trigger
  # you own, ## stop loss partial stop loss .at → stop.trigger | stop
  # you own, ## stop loss partial stop loss .near → stop.trigger | stop
  , # of it → size
  .at → price ×2
  .bought → amount
  .came → arrives
  .coin → size
  .name → on.says
  .near → price
  .price → did.price | did
  =at → trigger | price | startsAt.price
  =broughtWords → many·32 | v ×3
  =carried → add#1:carry.amount | add#1:carry
  =cents → add#0:cents | add#1:cents
  =coinAhead → change
  =dollars → amount | mul·half-up
  =level → when.price
  =moveLines → needs | arrives
  =next → each
  =others → money.elsewhere
  =paid → carry
  =parts → value
  =put → value | cents
  =q → mark
  =rows → value ×2
  =shares → value
  =size → did.size | did
  =sum → add#0:sum | add#1:value
  =total → everything
  =v → value ×2 | brings
  =value → add#0:value | add#1:value
  =waits → price
  =whole → add#1:value
  Alert #: ##Alert · ### ## .near → price
  Deposit arrives Transfer arrives .brings → arrives
  Funding on ## 1 trade# trades# .until → min#0:carry
  Pays ## .brings → neg#0:amount
  Your #’s # ## .at → stop
  Your #’s # ## .brings → neg#0:stop.loss | neg#0:stop
  Your #’s # ## .near → stop
  shareText() tenthsText#2 → whole
  soon() someRead#0 → waits
  soon() sort#0 → near ×2
  soon() → ideas
  split() put#2 → value
  split() → add#0:asset
  stop → stop
  swapped() cash#0 → usd
  swapped() many#0 → amount
  swapped() → arrives | many·8
  target → target
  tradeAhead() → target.ahead | target
  useOtherLines() map#0 → price ×2 | on.says | amount | each | stop.trigger | stop ×2 | stop.covers | failed.stop
  useOtherLines() stringify#0 → ideas
  useOtherLines() usePart#0 → waits
  useShares() map#0 → cents
  useShares() usePart#0 → money.elsewhere
  useShares() usePart#1 → everything
  useSoonLines() map#0 → size ×2 | filled | price | trigger | stop.trigger | stop ×3 | stop.covers | stop.bare | target.trigger | target | carry | fired.left | targetFired.left
  waitingFor() push#0 → waits
ui/columns/kit.tsx
  =Moved → move
  =MovedIn → move | places
  =Price → p
  =costOf → noLess#0:cost | says
  =far → mark
  =m → max·0
  =p → mark
  =quoteOf → value
  =waitsAt → p
  marketsBy() → by
ui/columns/landed.ts
  deal .id → result
  dealOfPage() dealAfter#1 → out
ui/columns/last-home.ts
  =to → min#0:bottom | min#1:top
  stands() some#0 → value
ui/columns/last-trades.ts
  .all → value ×3
ui/columns/late-here.tsx
  LateHere() map#0 → plain#0:words
  …Got it → plain#0:words
ui/columns/later.tsx
  =asks → near
  =press → target
  =watch → add#0:f
ui/columns/leaves.ts
  .amount → mayLeave
  .gaps → value
  .places → value
  =all → money.mayLeave
  =here → here
  =isWayIn → value
  =keeps → value.keeps | value
  =kept → add#0:amount | add#1:amount
  =moving → onItsWay
  =others → elsewhere
  =over → sub#0:rest | sub#1:mayLeave
  =rest → sub#0:value | add#1:amount
  =silent → amount
  Can leave now .amount → mayLeave
  freePart() → mayLeave ×2
ui/columns/left.ts
  .unheard → whole
  .watch → add#0:f
  glass:left:# → value
ui/columns/lists.tsx
  # of → filled
  =at → trigger | price
  =away → daily.away
  =by → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =funded → carry | abs#0:carry ×2
  =leaving → leaving
  =mark → mark
  =shown → max·40
  =sum → v
  AwayIs() → moved | told
  Entry price → entry
  Exit price → exit
  Fee Fee inside it → fee
  LineIs() many#0 → n
  LineIs() → plain#0:more
  Long Short → size
  Not known · # left → filled.remaining | filled
  Planned PnL at ## → said.amount
  PnL after fees and funding → result
  Price → price | did.price | did
  Size → did.size | did
  Told() → plain#0:words ×2
  Worth → usd
  at # → p
  b=<Fact → brings
  b=<Row → carry.day | carry | amount ×2
  className=<b → result
  className=<span → sums.earned | brings | carry
  figure=<Head → what
  figure=Activity → sums.earned
  figure=Closed trades → total
  from=<SinceMoved → from
  move .id → move
  name=# # ## Buy Sell → size
  name=<Head → plain#0:words
  of # → size
  of=<Did → effect
  savings=<Made → savings
  to=<Row → to
ui/columns/made.ts
  . Final close # after closing fees → alone
  .alone → brings
  .amount → brings
  .says → value | least
  =cents → nearest#0:result
  =closed → did ×2
  =closedSince → did ×3 | from
  =ended → did ×2
  =exact → value
  =least → result
  =left → many·8 | open
  =main → asked.trigger
  =near → size ×2
  =reads → whole
  =stands → size | open
  =tells → result
  =whole → whole
  =worthOf → mul·half-up | mul#0:price | mul#1:size
  Net PnL # after fees and funding → amount
  Price move .value → sub#0:result | add#0:fees | add#1:funding
  Realized PnL # after closing fees. → net | amount
  whyOf() map#0 → nearest#0:x
  whyOf() → costs
ui/columns/margin.ts
  .after → liquidation.after | liquidation
  .drag → change | amount
  .far → sub#0:div·half-up | div#0:at | div#1:mark
  .now → liquidation.before | liquidation ×2
  .ready → after
  =ended → at
  =mark → mark
  =most → noBetter#0:most
  =there → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =to → amount
  Free to use → before.free | ownMargin.before | after.free | ownMargin.after
  In this trade now → margin
  In this trade → before.margin | ownMargin.before | after.margin | ownMargin.after
  Liquidation → liquidation.before | liquidation ×3 | liquidation.after
  Margin added Margin taken out .words → result | took | amount
  useMarginForm() useState#0 → amount
ui/columns/mine.tsx
  =list → value ×2
  a=<Row → price
  c=<Row → pct·1 | share
  className=<span → share | openProfit
  figure=Your trades → openProfit
  more=<Row → leverage
  to=<Away → price
ui/columns/money-asked.ts
  .amount → amount ×3
  .arrives → arrives
  firstStep() → move
  useFirst() useKnown#0 → spend
ui/columns/money.tsx
  #|sum → v
  .amount → raise ×2 | raise.most
  .raise → raise.most | raise
  =END → to
  =START → from
  =all → ahead
  =coins → to | from | most
  =hasIdeas → ideas
  =mine → onItsWay
  =need → needs
  =s → v
  =tall → min·13 | min#1:max·8
  =today → value
  =trading → from | to
  =why → deposits | withdrawals | trading | funding | fees
  You have now → now.all
  Your coins → ahead ×4 | ahead.change | ahead.byIdeas
  Your trades, ideas and copies, incl. exits Your trades, incl → ahead ×3 | ahead.byIdeas
  a=Dollars → amount
  b=<Fact → end | amount
  b=<Part → amount
  b=<Row → value ×2 | amount ×2 | result
  b=Can be paid by name now, free → amount
  b=Dollars → most
  c=<Fact → due
  c=Dollars → change24h
  className=<span → change24h | result
  figure=<Head → value | figure
  figure=Everything → figure | everything
  height=<Worth → min·14 | min#1:max·8
  more=<Head → today
  more=<Row → free
  name=<Fact → from
  sure .draft → free
  title=<Fact → to
  …Balance unknown right now. No balance yet. → needs | from | to | value ×2
ui/columns/months.tsx
  .insetInlineStart → from
  .wide → max·0.6
  Correction → corrected
  Fees → fees
  Funding → funding
  Not listed yet → unlisted
  Opening balance → from | start | v
  Other transfers → apart
  Rounding → rounding
  Went out → out
  You have now It ended with → to | end
  Your savings → savings
  Your trades → trading
  onChange=<select → target.value | target
ui/columns/morning.tsx
  .parts → part
  .text → part | target.value | target
  =current → from
  =from → from
  =mine → part
  =say → words ×2
  onChange=Add something → target.value | target
  onClick=<button → part
  onSubmit=<form → part
  …Trade → says
ui/columns/must.ts
  =to → to
ui/columns/nearest.ts
  =ids → value
  =near → mark
ui/columns/no-stop.ts
  =one → cost
  about # → cost
  all of # can go → value
  mostLost() → max#0:dollars
  you can lose all of it: #. → value
ui/columns/note.tsx
  .setup → target.value | target
  .words → target.value | target
  =has → saved
  There it says: “#”. Save again to put your → other ×2
  disabled=<button → changed
  …Change the note Change Write why you take this trade Write w → saved ×2
ui/columns/number.ts
  =el → target
  =v → el.value | value
ui/columns/one-line.ts
  =comes → value
  =current → value
  =leaving → leaving
  =several → bare
  =soon → value
  pageForLine() → open
  useHomeOneLine() → value
ui/columns/outcome.ts
  # at most → amount
  , after a fee of at most # → fee
  , after the # fee → fee
  , including a fee of at most # → fee
  , including the # fee → fee
  =byBank → from | to
  =deliveryOf → arrives
  =endWords → address
  =feeOf → fee | also.amount
  =from → from
  =left → amount
  =link → to ×2
  =listLeft → amount
  =network → worth
  =out → to ×2
  =ownFee → from
  =paid → to ×3
  =paysNetwork → from
  =sumIn → x ×2 | many·8
  =to → to
  =wholeIn → x
  =whose → from ×2
  Amount → amount
  Fee → also.amount
  Left Leaves → left | amount
  and a # fee → also.amount
  dueWords() → plain#0:now.words
  feeAhead() → most
ui/columns/outside.ts
  =crossing → add#0:effect | add#1:fee
  =isWallet → out
  useOutside() map#0 → amount
ui/columns/pays-out.ts
  =now → goes | room
ui/columns/pieces.tsx
  , # free to sell → free
  .set → leverage
  =amount → amount
  =c → round#0:mark
  =far → mark
  =free → free
  =look → max·0
  =mine → value | onItsWay
  =way → mark
  You have # → amount ×2
  onBlur=<input → left
  onChange=<input → target.value | target
  onFocus=<input → target
  value=<input → value
ui/columns/reach.ts
  =each → div·half-up | div#0:net | div#1:risk
  =last → adds
  =one → value
  And in its favour .says → pct·2 | favour
  It could lose at its first ## .says → risk
  It made, for each $1 of that .says → each
  The price went against it .says → pct·2 | against
ui/columns/ready-here.tsx
  =drop → waits
  =here → waits
ui/columns/record.tsx
  # of → many·8 | sub#0:size | sub#1:size
  # to → from
  #, by → done
  =all → cutTo | asked.size
  =at → trigger
  =much → size
  =owned → arrives
  =price → price ×2
  =quantity → money· | size
  =size → size ×2 | many·8 | x
  =stopSent → stop ×2
  =worth → nearest#0:mul·half-up | mul#0:p | mul#1:size | size | price
  Close PnL after fee → alone
  Closing fee Fee → fee.amount ×2 | fee ×3
  Entry → entry
  OrderRows() map#0 → says
  Remaining # → sub#0:all | sub#1:size
  Remaining → remaining
  Stop loss covers → stop
  Take profit fired → many·8 | x
  Take profit → target
  Unknown · Last seen at # → stop.trigger | stop
  Value → worth
  You got, after the fee You got → arrives
  You paid Value → worth
  all #, → size
  at # or better → price
  at # → trigger
  className=<span → amount | value
  figureOf() arrived#0 → arrives
  figureOf() cash#0 → amount | worth
  figureOf() quantity#0 → size
  figureOf() → arrives
  filledAt() money#0 → price
  filledAt() priced#1 → price
  filledAt() worth#0 → round·half-up | round#0:price | round#1:digits
  filledAt() → money·
  of # → many·8 | size
  once it reaches # → trigger
  to # → cutTo
  …, at whatever price it gets → left
ui/columns/rest.tsx
  =coming → value
  =gaps → value
ui/columns/scan-here.tsx
  Your scan “ ” found it at . → plain#0:no
ui/columns/sell.tsx
  Dollars in your wallet → dollars
  Fee inside it → fee
  You got → gets
  You keep → left
  at → price
  figure=# sold# → gets
  …at → many·8 | amount
ui/columns/shut.tsx
  =ShutWallet → shut.other
  =which → shut.other
  onClick=<button → shut.other
  useShut() → value
ui/columns/simulated.tsx
  useSimulated() → value | borrowed
ui/columns/spread.tsx
  =current → mul·floor | mul#0:slippage
  Est. slippage → noLess#0:slips | value
  Spread over time → value
  checked=<input → value
  rows=<Rows → value
  spreadBudget() → mul·ceil | mul#0:size | mul#1:worst | value
ui/columns/stands.ts
  =differs → left
  =filled → size | filled
  =t → max·0
  Your stop loss sold .warn → sold.rest | sold
ui/columns/state-move.tsx
  =Did → what | of
  =n → add#0:n | add#1:effect
  useSellUnread() → money.sale
ui/columns/state.tsx
  =now → part
  =usePastComes → made
  =whole → everything
  useHad() hadTotal#1 → value
ui/columns/stretch.tsx
  =ahead → min·420 | min#1:max·210
  =lanes → max·0
  =put → max·0 | min#0:lanes | min#1:x
  =spot → left
  =then → max·1
  Stretch() size#0 → current
  onPointerMove=The time, or a move of every price → moved
ui/columns/sure.tsx
  # # at ### , from now → makes
  # of → pct·2 | share
  .price → price
  .size → filled
  .stop → exits.stop
  =arrives → amount ×2 | many·8
  =current → effect
  =doneTitle → done
  =ends → x
  =every → share ×2
  =filled → size
  =gone → max·0
  =held → stop
  =parts → result ×2
  =red → stop
  =safeEnabled → safeMoney
  =safeLine → safeMoney
  =say → x
  =t → max·0 | max#1:asleepMs
  =was → before
  At all take profits, estimated from now At all take profits → makes
  Available → free | freeAfter
  Bought # → many·8 | size
  DoneIs() → plain#0:words
  Fee → fee
  It brings → earns.amount
  It brought → earned
  Limit price #. → price
  Lost() map#0 → plain#0:words
  Lost() → plain#0:words
  Order() makes#0 → makes | stop | other.makes | other | reach.makes | reach | limit.makes | limit | target
  Order() priced#1 → price
  Reserved → marginUsed | marginUsedAfter
  Set # stops → stops
  Size → many·8 | size
  Split into smaller orders over # min. → spread
  Take profit at # → at
  Take profit at ## → makes
  The whole trade at its ###es# stop losses → whole
  Worst price → worst
  Worth → value
  You get → arrives
  Your # made, after fees# → result
  at # or → price
  at # → at
  className=<b → earns.amount | earned | result
  className=<span → makes ×4 | stop | other.makes | other | reach.makes | reach | whole | limit.makes | limit | target | result
  name=# # at ### , from now → many·8 | size
  name=<Fact → at ×2 | other ×2 | other.price | reach ×2 | reach.price | limit.price | limit | plain#0:words
  name=<Row → left
  name=Take profit at ## → at
  out=<WalkDone → out
  rows=<BeforeAfter → equity | equityAfter
  sold .amount → amount
  sold .dollars → dollars.after | dollars
  sold .fee → fee
  sold .gets → gets
  sold .left → left
  sold .price → price
  sure .draft → left
  …No action needed. → plain#0:words ×3 | result | left
  …none → plain#0:no | changed | plain#0:words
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
  useTakenIn() useLive#0 → shared
ui/columns/target-list.tsx
  =left → left
  =made → makes
  onBlur=<input → left
  value=<input → value
  …from now → made
ui/columns/taxes.tsx
  .currency → target.value | target
  .method → target.value | target
  =rest → sub#0:whole
  =whole → nearest#0:booked
  Closed futures trades → sub#0:closed | sub#1:sold
  Coins you sold → nearest#0:sold
  Fees → nearest#0:fees
  Funding → nearest#0:funding
  Taxes() cash#0 → v
ui/columns/times.tsx
  () Number#0 → profit | entry
  () cash#0 → where
  () coinsThere#0 → now.each
  () coinsThere#1 → ahead
  () comesTo#1 → ahead
  () many#0 → asset
  () moveWord#0 → move
  () once#1 → max·0
  () set#1 → many
  () toPixel#0 → mul·half-up | mul#0:div·half-up | div#0:value | div#1:amount | add#1:toFixed·12 | add#1:move | size
  () → add#0:worth | ready | add#0:f | engine.added | engine.ahead | ahead.change | ahead ×2 | min·1 | worth | value | move
  .added → add#0:deposits ×2 | add#1:withdrawals ×2
  .many → size
  .paid → abs#0:amount
  .v → amount ×2
  =bought → ahead
  =c → made
  =coinWas → v
  =coins → move
  =e → ahead
  =factor → add#1:toFixed·12
  =had → asset
  =left → sub#0:change | sub#1:cash
  =lone → ahead.change | ahead
  =long → max·1
  =money → dollars·0 | v | plus
  =most → max#0:most | max#1:v
  =news → engine.added
  =now → amount ×2
  =own → entry | size | leverage
  =part → value ×2
  =q → mark ×2
  =s → dollars·0 ×2 | v | lone
  =share → n
  =sum → where
  =there → move
  =total → value
  =tradeMade → made
  =tradeShare → pct·1 | share ×2
  =v → value | where
  =value → mul·half-up | mul#0:value | mul#1:factor | add#0:value | add#1:more | value
  =was → many | worth
  Not known → dollars·0 | c | pct·1
  comesTo() toPixel#0 → cash
  leftFor() → max·0 | max#1:left
ui/columns/to-entry.tsx
  …, fees included → at
ui/columns/today-scale.ts
  =down → max·0
  =isCut → abs#0:by
  =up → max·0
  scaleOf() → min#0:MOST_CUT
ui/columns/today.tsx
  =Cut → day
  =at → max·0 | min#1:left
  =bars → by ×2
  =far → abs#0:by | min#1:most
  =fell → by
  =scale → by
  Markets today rose , fell in the last 24 hours → day ×2
  closed=<NyMark → closed ×4
  rose , fell → day
ui/columns/trade-amount.ts
  =mine → value
  =part → share
  =price → mark
  =taken → size
  =worth → mul·floor | mul#0:size | mul#1:limit | value
ui/columns/trade-line.ts
  =brought → effect | amount
  =onlyPaid → effect ×2 | fee ×2 | neg#0:fee
ui/columns/trail.ts
  .act → part
  .cost → cost ×2
  =asksNow → waits
  =money → needs
  =none → part
  =own → value ×3
  =selection → part
  =toldLines → whole
  =what → needs
  coin .id → part
  deal .id → part
  exit .at → stop
  pageAt() → part ×2
ui/columns/waiting.ts
  =at → trigger | price
  Cancel the # order#Cancel these # orders# .words → many·8
  at # → at
ui/columns/walk.tsx
  , stop loss → was | stop | makes
  .line → plain#0:line
  .stops → stops
  =after → ready
  =at → price
  =now → max#0:heard
  =ready → ready
  Cancel → many·8 | size
  WalkDone() → stays
  at # → price
  className=<b → makes
  disabled=<input → to
  onChange=<input → to ×2
ui/columns/which-number.tsx
  .onBlur → left
  .value → value
ui/desk/Answer.tsx
  =asksOneCoin → rest
  =left → daily.away
  =lies → about
  =told → rest | told
  Answer() useFeed#0 → rest ×2
  Answer() → money.mayLeave
  Mine() → before
  Missed() map#0 → figure ×2
  MyTrades() → money.cut
  Safe() → safeMoney
  className=<span → amount | figure.sign | figure
  name=<Pair → words
  of=<Unread → money.mayLeave
  …From your own account, as it is now. → title | amount ×2
ui/desk/ChartPreview.tsx
  =left → left ×2
  =place → style.left
  =tall → max#1:min·500
  =top → max·8 | min#0:top
  =width → min·710 | max#0:right | max#1:left | style.left
ui/desk/CommandRow.tsx
  =Money → value
  =mark → mark
  =said → words
  Own() slice#0 → index
  Own() slice#1 → index
  Price() dayOf#0 → value
  Price() percent#0 → change
  Price() price#0 → p
  data-tone=<span → nearest#0:value | round·4·half-up | round#0:change
  value=<Money → trade.result | value
  …gone → soundAlike.label
ui/desk/Commands.tsx
  .far → pct·1 | of
  .net → result
  .open → open
  .price → of
  .visit → room ×2 | part ×2
  =a → state.ask
  =box → borrowed
  =next → value ×2
  =payOut → out
  =places → short ×2 | borrowed | slippage
  =whole → value
  Add .go → add#0:kind
  At the #, #about# stop loss from now → makes
  Available after → freeAfter
  Back Esc → ask
  Commands() useLayoutEffect#1 → open ×2
  Effect() dollars#0 → words
  Effect() makes#0 → since | other.makes | other | reach.makes | reach
  Effect() → size | makes | other | reach | whole | fee
  Fee → fee
  Size → size
  Whole position → whole
  className=<span → makes | other.makes | other | reach.makes | reach | whole
  name=<Pair → other ×2 | other.price | reach ×2 | reach.price
  name=At the #, #about# stop loss from now → at ×2
  …Back Esc Continue → ask.title | ask ×6 | x | wrong.words
  …Perpetual Spot · → mark | move
  …Searching… → title | note
ui/desk/DeskKeys.tsx
  .stop → breakEven
  editing() → target ×2
ui/desk/FirstTrade.tsx
  .by → move
  .chosen → stop
  .left → max·0 | max#1:min·100
  .v → mark
  .width → abs#0:loss
  =amount → noBetter#0:div·floor | div#0:mul·floor | mul#0:money
  =byMove → abs#0:by ×2
  =distance → div·half-up | sub#0:price | sub#1:mark | div#1:mark
  =ids → up | down
  =leaders → open | volume24h ×3
  =lev → leverage
  =leverage → leverage
  =liq → liquidation ×2 | liquidation.after
  =list → open
  =mark → mark
  =money → free
  =problem → why
  =quantity → size
  =room → room | div·half-up | sub#0:mark | sub#1:liq | sub#0:liq | sub#1:mark | div#1:mark
  =rules → rest
  =scale → max·1e-8 | abs#0:loss
  =stop → price | sub#1:distance | add#1:distance | mark
  =waits → size
  Distance → fits
  Fit() price#0 → mark
  Follows the side of the visible # opening ticket. Without on → amount
  Max# → leverage
  Median daily move, before fees → usualDay.amount | pct·1 | usualDay.share
  None at size → pct·1 | room
  None → fits
  Period Low Distance High Distance → l | h
  Size step# → sizeStep
  Step# → sizeStep
  Unknown → stop
  Use high as limit → high
  Use low as limit → low
  Use stop# → stop
  What fits · → money
  className=<td → loss
  onClick=Use stop → stop
  …Chosen Use stop → pct·1 | distance | stop | loss
  …None at size → mark | size ×2 | value ×2 | margin ×2
  …None → liq
  …Not enough history → mark | move
  …Too little for an order Add money → bare
ui/desk/Guards.tsx
  =alone → trigger | stop
  =came → trigger ×2 | stop
  =pos → value
  Guards() cash#0 → makes
  className=<span → makes
  name=<Pair → was | stop
  …· Set → stop
ui/desk/Laddered.tsx
  .amount → add#0:size
  =alike → price ×2 | size ×2
  =amounts → add#0:value | price ×2 | size | sub#0:size | sub#1:step
  =enough → mul·ceil | mul#0:mul·ceil | mul#0:at | mul#1:coins | mul#1:all
  =quiet → filled
  =stopOf → stop | cover.stop
  Average if all fill → average
  ers are at the exchange. Nothing else is sent automatically. → stop
  n ordersA # or a take profit is missing · Check open orders# → words
  …· With each order Not with every order · Check open ordersA  → words
ui/desk/Leave.tsx
  .stops → stops
  =after → ready
  =ready → ready
  =since → max#0:heard
  Cancel → size
  GoesLines() cash#0 → makes
  GoesLines() dollars#0 → words
  GoesLines() price#0 → price
  Not every answer is here yet → line
  Tells() → ask
  Walk away → line | walk.ahead ×2
  className=<b → makes
  disabled=<input → to
  exchange is still being asked about . Nothing is sent twice. → ahead ×2
  name=<Pair → words
  onChange=<input → to ×2
  · Stop loss → was | stop
ui/desk/LeftToday.tsx
  =left → sub#0:most | sub#1:lost
  =rules → rest
  Day limit # from → to.most | to
  Day limit ·# → left
ui/desk/Link.tsx
  .showTicket → add#0:choice
  .watch → add#0:f
  .watchTickets → add#0:tell
ui/desk/Moved.tsx
  Buy Sell → from | to
  Buy Sell# → size
  order moved orders moved of moved → words
ui/desk/PriceFrom.tsx
  # at ### now# → mark
  # at risk → size
  #% of free money → size
  =at → v
  Stop entry Limit → price
  at → price
  limit # → limit
  sizeWords() cash#0 → size
  sizeWords() closeWords#0 → size
  sizeWords() units#0 → size
  sizeWords() → size
  stop # → stop
  take profit # → target
ui/desk/Review.tsx
   goes to the exchange. The one on our server stays as it is. → trigger ×3
   still waits. The rest is still open. Remainder unconfirmed. → preview.effect
  #es## ## → stopResult
  , that loses about #, before fees. Sign in to → risk
  . Filled:# → filled
  .amount → fits | size
  .asks → waits
  .from → entry
  .mark → mark ×2
  .most → size
  .near → mark ×2 | trigger | price
  .result → result
  .settled → result
  .size → size
  .stands → stop ×2 | trigger ×3
  .stop → price ×2 | stop | trigger
  .until → min#0:until
  =accountUnread → value
  =adds → ownIfStop
  =after → after
  =alone → size ×2
  =anotherAccount → value ×2
  =at → to | stop ×2
  =bare → value | bare
  =canEdit → percent
  =changedPosition → size ×2
  =chip → pick
  =current → value
  =danger → stop
  =earned → earned | add#0:result
  =eligible → share
  =far → mark | mul·half-up | mul#0:mark
  =fee → fee ×2
  =final → result ×2
  =gone → value
  =guardsMissing → value | stop
  =held → min·50 | value
  =key → out
  =late → result
  =maxText → noBetter#0:most
  =naked → stop | effect ×2
  =newPrice → trigger | price
  =newSize → size
  =part → pct·2 ×2 | share ×2 | stops
  =pos → value
  =quick → min#0:most | min#1:value
  =remaining → max·1
  =run → abs#0:mark
  =same → size ×2
  =spot → value
  =stands → stop.trigger | stop ×2
  =step → sizeStep
  =stopChanged → changed | trigger
  =targetsChanged → trigger
  =tellAt → max·0
  =there → ifStop
  =usual → price ×3
  =waiting → left
  =waits → waits
  =wider → stop ×2 | ifStop
  About # → size
  Amount → amount
  Attached stop → stop
  Attached take profit → target
  Available once it fills Available → before.free | before | freeAfter
  Available → before.free | before | free
  Average if all fill → average
  Break-even → targetTo | fee | free | before | freeAfter
  Break-evenStop loss # · Est. loss## ## , about → stopResult
  Buy Sell at ( ) → value
  Buy Sell → size
  Close# → pct·2 | share
  Closed since this order Checking Checking → room
  Confirm() cash#0 → less
  Confirm() dollars#0 → change | no | line | words
  Confirm() map#0 → fits
  Confirm() tooLate#1 → stop
  Confirm() valid#0 → stop
  Confirm() → changed | spread ×2 | to | effect ×2
  Cover the added# → adds
  EditMargin() write#0 → most
  EditOrder() useState#0 → trigger | price | size
  EditPosition() standingAims#0 → size
  EditPosition() stopPrice#1 → mark
  EditPosition() useState#0 → leverage | trigger ×2
  Entry → entry ×2
  Est. fill → price ×2
  Est. net PnL Est. PnL after close fee → earns.amount
  Exchange fee → feeParts.venue
  For # · → amount
  From Now → at
  From entry → made
  If SL fills at # → price
  If SL fills at ## → makes
  If filled at → there
  If filled at# → stop
  Last close · → result
  Leave the added # without a → adds
  Leverage → leverage
  Limit Market → price ×2 | leverage ×2
  Limit orders → leverage ×2
  Limit → price
  Liquidated · Liquidation can’t be ruled out · → liquidation
  Liquidation → liquidation.before ×4 | liquidation ×7 | liquidation.after ×2
  Margin and leverage · → leverage
  Margin change → margin | add#0:margin | add#1:waits
  Margin → before.margin | before | margin
  None at size → liquidation.after | liquidation
  NotYet() → waits
  Open position → size ×3
  Order details → words | share
  Order value → value ×2
  Our fee → add#0:feeParts.venue | add#1:feeParts.platform | noLess#0:feeParts.venue
  Price → price
  Receipt() useState#0 → result
  Reserved → marginUsed | before | marginUsedAfter
  Set # stops → stops
  Show position Check position Closed Unconfirmed → words
  Size → size ×2
  Sold Bought back of at → stop
  Sold Bought back → filled
  Spread order received · → spread
  Still open Still Open after fill → size
  Stop Take profit · Active Waiting Sent Missing → covers
  Stop loss # · Est. loss → at
  Stop on remainder → stopTo
  Take profit Take profit → makes
  Take profit on remainder → targetTo
  Take profit → makes
  Take profit# → target ×2
  This doesn’t clear liquidation at . → trigger
  This exit waits for an entry fill. → stop | target | size
  This position will have no . → less
  This stop doesn’t clear liquidation at → liquidation
  To liquidation → pct·1 ×2 | room ×2
  Trigger price → when
  Unknown Known once done → → after ×2
  Use → fits
  Waiting exits Waiting exit → trigger | price
  Worst price · Est. fee Est. fee → worst ×2
  Your has no → filled
  at → price | trigger
  at# → price ×2
  away=<TrailField → away ×2
  className=<b → result
  className=<span → earns.amount | makes ×5 | limit.makes ×2 | limit ×2 | amount | result
  closed → result
  disabled=<button → waits | leverage | size
  doesn’t clear liquidation at → liquidation
  ends() price#0 → trigger
  file() accepted#2 → result
  file() settles#2 → result
  instead() → size
  key=<Receipt → result
  left=<Rest → left
  name=#es## ## · what it covers → stays
  name=#es## ## → stop
  name=<Pair → price ×2 | limit.price ×2 | limit ×2
  name=Break-evenStop loss # · Est. loss## ## , about → at
  name=If SL fills at ## → price
  near=<TargetRow → mark
  ng · Active · Active Checking Unconfirmed uncovered · Active → words
  nown until fill Unknown of Remove Unknown until fill Unknown → stop ×2 | makes | target ×2 | limit ×2 | limit.makes
  of # → size
  onChange=<input → target ×2
  onChange=Margin mode → target.value | target
  onClick=<button → breakEven | entry
  onPointerEnter=Close a part of the trade at each price → near
  open=<Left → value
  out=<Receipt → out
  partial=<Cleared → share ×2
  step=<Field → mark
  step=<TargetRow → mark
  step=Price → trigger | price
  step=Size → sizeStep
  step=Take profit → mark
  stop=<Bare → stop
  stop=<Trails → stop ×2
  to your stop at #, that loses about → stop
  unanswered=<OtherAccount → result
  waiting fill Checking · Active · Active Checking Unconfirmed → uncovered
  · Active → room
  × Post only Until cancelled → price | size | liquidation.after | liquidation | equity | before | equityAfter
  …, all of it → trigger
  …Break-even → stop ×2 | makes | target ×3 | limit ×2 | limit.makes
  …Check Positions and Open orders. Your order is still here. C → words
  …Checking → amount
  …Remove Unknown until fill Unknown of Remove Unknown until fi → value
  …Use → words
  …You have no position and no order in . → words
  …again → stop
  …close closes to check No open positions or orders position r → earned
  …days → after
  …of → covers
  …on our server may not hold → trigger
  …uncovered → uncovered
  …· Active → trigger ×2
  …→ → None at size → None at size → pct·0 | share | mul·floor | mul#0:most | mul#1:share | most
ui/desk/SentLine.tsx
  .head → words
  =list → add#0:what
  =mine → out
  =most → max·1
  =room → max·1 | max#1:min·5
  =said → head
  SentLine() flatMap#0 → line.told
  data-sent=<span → out.result ×2 | of.out ×2
  onClick=<button → open
  …Take it back → words
ui/desk/Settings.tsx
  .kind → target.value | target
  .sizes → target.value | target
  =same → leverage ×2
  value=Default leverage → leverage
ui/desk/Workspace.tsx
  =row → chord
ui/desk/after/Away.tsx
  .funding → sums.funding
  =away → daily.away
  Account → made | figure ×2
  className=<b → figure.sign | figure
ui/desk/after/Holding.tsx
  24h at this rate → carry.day | carry
  =carry → carry
  =funding → funding
  =least → amount
  =left → max·4
  =s → max·0
  =week → funding
  Funding · → carry.amount | carry
  Funding, past 7 days → week
  HoldingCost() → carry
  Shorts pay longs Longs pay shorts → pct·4 | rate
  You pay# → neg#0:amount
  at=<Until → carry
  className=<b → amount
  className=<span → carry.amount | carry ×2
  face=<Behind → amount | pct·4 | rate
  onClick=<button → style.left
ui/desk/after/LastTrade.tsx
  more, → add#1:result | add#2:result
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
ui/desk/after/Note.tsx
  onFocus=Write why you took this trade → near
  onPointerEnter=Write why you took this trade → near
ui/desk/after/NotePanel.tsx
  .setup → target.value | target
  .words → target.value | target
  Clear → other
  Setup → other ×2
  disabled=<button → changed
  disabled=<input → ready
  disabled=Why this trade → ready
  …Don’t keep mine → saved | changed
ui/desk/after/OrderNote.tsx
  about=Note · ## , your next trade → about
  onFocus=Write why you took this trade Write why you take this trade → near
  onPointerEnter=Write why you took this trade Write why you take this trade → near
ui/desk/after/PayLine.tsx
  =press → amount
  safe:#: → to
ui/desk/after/PayMyself.tsx
  =may → borrowed
  =net → add#1:result
ui/desk/after/Picture.tsx
  onFocus=Picture Trade picture , → near
  onPointerEnter=Picture Trade picture , → near
ui/desk/after/SaidWas.tsx
  =all → abs#0:amount ×2
  =cents → amount
  =whole → nearest#0:result | noBetter#0:amount
  Said → said.amount
  SaidWas() cash#0 → result
  Was → result
  Why() cash#0 → amount
  className=<b → result ×2
  funding .amount → funding
  parts() isZero#0 → amount
  slippage .amount → add#0:slippage | add#1:fees | slippage
  target liquidation exit .amount → add#0:price | add#1:fees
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
  =move → away.moved ×4 | away ×4
  =within → from | to
  filled at# → price ×3
  is# → pct·1 | room
  limit filled in part at# → price
  missed() → away.told | away
ui/desk/after/receipt.ts
  =gone → preview.effect | value
  =isTrade → filled
  =size → filled
  =words → out
  at# → price
ui/desk/asked.ts
  =future → open
ui/desk/boxes/AddPanel.tsx
  =at → min#0:nth
  =id → add#0:k | add#2:spot
  =left → max·4 | min#0:left
  =where → by
  AddPanel() useLayoutEffect#0 → style.left
  ref=<i → style.left
ui/desk/boxes/BoxMenu.tsx
  onFocus=box → near
  onPointerEnter=box → near
ui/desk/boxes/BoxMenuInside.tsx
  onChange=Find market → target.value | target
  onClick=<button → add#0:kind | add#2:undefined | add#3:id
ui/desk/boxes/Boxes.tsx
  () → last
  .h → max·200
  .w → max·300
  =Content → add#0:one
  =b → away
  =bench → borrowed
  =eye → add#0:item
  =go → from
  =held → value ×2
  =item → target
  =lent → borrowed
  =marked → away ×2
  =t → target ×2
  =traded → open | volume24h ×3
  Count() → value
  Desk() go#1 → away
  Desk() keys#0 → away ×2
  Desk() useEffect#0 → away
  Desk() useEffect#1 → away
  h=<View → max·0
ui/desk/boxes/DeskBar.tsx
  onClick=Back to the desk as it was · → turned.from
  onFocus=Add a box → near
  onPointerEnter=Add a box → near
ui/desk/boxes/DeskLists.tsx
  =cols → min·4 | min#1:n
  =own → made
  Row() → made
  SetUps() find#0 → made
  onChange=Name for this desk → target.value | target
  onChange=Name → target.value | target
  onFocus=Name → target
ui/desk/boxes/Pop.tsx
  =left → max·4 | min#0:left
  =top → max·4
  Pop() useLayoutEffect#0 → style.left
ui/desk/boxes/Rooms.tsx
  =room → bench.room | room
  =win → min·1440 | min#1:availWidth | min·900 | min#1:availHeight
  Rooms() useLayoutEffect#0 → room
ui/desk/boxes/asked.ts
  =left → left
  showBeside() → left
ui/desk/boxes/between-tabs.ts
  .whose → others
  = → before
  =before → before
  =by → by
  =front → left
  =last → last
  =missing → last
  =on → research.from
  =raw → value
  keep() → last
  setUp() keys#0 → before
ui/desk/boxes/chart-steps.ts
  () → ahead
  .go → was ×2
ui/desk/boxes/desks.ts
  .at → plain#0:x
  .before → before
  .desk → plain#0:desk
  .least → least ×2
  .w → min#0:SMALL | min#1:least.w | min#1:least
  =all → before
  =as → made
  =before → before
  =clamp → min#0:high | max#0:low | max#1:x
  =from → nearest#0:width
  =on → research.from
  =other → nearest#0:width | nearest#1:before
  =pro → made
  =rail → min·292 | min#1:rail
  =small → min#0:min·1 ×2
  =touched → made
  =work → made
  filled() → add#0:own
  pinned() filter#0 → made ×2
  pinned() workspace#0 → made
  readNode() → add#0:t | add#0:g
ui/desk/boxes/found.tsx
  =open → open
  =size → volume24h
  Spot → mark | move
  useFound() size#0 → id ×2
ui/desk/boxes/glide.ts
  () between#0 → way.from
  () → was ×2 | left ×4 | waits ×2
  =behind → was
  =held → waits
  =id → target
  =k → effect
  =value → value
  =was → was
  picture() forEach#0 → value
ui/desk/boxes/hand-moves.ts
  =end → stop ×2
  =id → away
  =start → target
  =tree → add#0:tree | add#1:id | add#2:spot | add#3:r | add#4:sees
  =up → add#0:kind | add#2:spot
  =x → left
  drag() → stop
  pullEdge() → stop
ui/desk/boxes/keys.ts
  =down → target
  =id → target
  =run → add#0:kind | add#2:undefined | add#3:id
  =undoes → target ×2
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
  put() swapIn#1 → by
  put() swapIn#2 → cut#0:dir | cut#1:x
  put() tidy#0 → cut#0:dir | cut#1:n
  shares() map#0 → max·0 | max#1:room
  shares() whole#1 → max·0 | max#1:room
ui/desk/boxes/order-ask.tsx
  .by → current.by
  .recompare → compared.before
  =ask → current.away
  Change order to → to
  Group 1 will switch from → from
  Keep → from
  to → to
ui/desk/boxes/own-place.ts
  .away → now.away
  .bare → bare
  .tree → whole
  =as → bare | whole
  =front → max·0
  =out → others
  =outOf → others
  =rest → max·1
  =sizes → max·1
  =was → bare
  behind() size#0 → b | a
  pair() delete#0 → value
ui/desk/boxes/place.ts
  place() → style.left
ui/desk/boxes/places.ts
  .beside → max#0:HALF | min#1:beside
  .x → max#0:HALF | min#1:x
  .y → max#0:HALF | min#1:y | max#0:foot | max#1:y
  =by → by
  =on → by
  =s → min·0.35
  =suits → min·1 ×2
  =tree → add#0:tree | add#1:id | add#2:spot | add#3:r | add#4:know
ui/desk/boxes/said-at.ts
  =off → max·0
ui/desk/boxes/say.ts
  .h → max·150 | max#1:least.h | max#1:least
  .least → least
  .sizes → max·1
  =one → size
  =score → min#0:min·1 ×2
  say() → add#0:kind
  there, so # → left
ui/desk/boxes/shared-desk.ts
  .h → max·500 | max#1:h
  =has → made
ui/desk/boxes/store.ts
  () → left ×3 | add#0:f | charts.left | from | now.away
  .away → now.away ×2
  .desk → made
  .on → left
  .out → away
  .whose → others
  =as → made
  =away → now.away
  =b → now.away ×2
  =boxOf → away
  =by → mine.by
  =chose → was ×2
  =chosen → was ×2
  =desk → research.from ×2
  =from → research.from
  =hear → others
  =id → now.away
  =kept → before
  =left → left
  =marked → homes.size
  =on → research.from
  =ours → others
  =since → left ×2
  =t → add#0:tree ×3 | add#1:id ×3 | add#3:r ×3 | add#4:know ×3
  =tree → add#0:tree | add#1:id | add#2:spot | add#3:r | add#4:know | now.away
  =val → value
  suited() → add#0:tree | add#1:id | add#3:r | add#4:know
ui/desk/boxes/window.ts
  =win → max·420 | max·320
  openRoom() → add#0:win
ui/desk/boxes/words.ts
  =by → by
  =open → open | id ×2
  =size → volume24h
ui/desk/chart/AskAlert.tsx
  =left → max·4 | min#0:x
  =place → style.left
  =top → max·4 | min#0:y
  at # → price
ui/desk/chart/Band.tsx
  .hi → up
  .lo → down
  =mark → mark
ui/desk/chart/Cards.tsx
  , at worst# → worst
  .id → price
  =away → div·half-up ×2 | sub#0:price ×2 | sub#1:now | div#1:now | sub#1:mark | div#1:mark
  =before → stop
  =change → change
  =drafted → mark
  =draw → stop.trigger | stop | target.trigger | target | liquidation | add#0:v
  =e → equity
  =far → abs#0:price
  =fills → price
  =from → mark
  =fromNow → ahead ×2
  =gone → draft.stop
  =liquidation → liquidation.after | preview.liquidation
  =lose → stop
  =mark → mark
  =more → sub#0:before | sub#1:result
  =name → mark
  =nextMax → max·0 | max#1:space
  =now → mark
  =one → price
  =own → equity
  =parted → draft.target
  =path → toFixed·1 ×2
  =refused → no
  =result → makes
  =room → div·half-up | sub#0:price | sub#1:liquidation | div#1:price
  =size → preview.size
  =space → max#0:left | max#1:right
  =stands → stop | target
  =v → s
  =win → target
  Against now → more | abs#0:more
  Bought Sold → size | price
  From the price now → away
  Liquidated on the way, at# → price | liquidation
  PointCard() cash#0 → equity
  PointCard() makes#0 → worth
  PointCard() signed#0 → change
  Reward/risk → toFixed·2
  To liquidation → pct·1 | room
  Value of all Order value → value
  at# → price
  at=<Curve → price
  at=<Untaken → price
  closes it on the way, at# → stop.trigger | stop | target.trigger | target
  equity=<Curve → equity
  nst now more at risk less at risk Value of all Order value . → mark
  or more, liquidated at# → liquidation
  price=<OneClick → price
  price=<PointActions → price
  px,# → round#0:max·4 | min#1:y
  px,#px) → round#0:max·4 | min#1:y
  translate(# → round#0:x
  translate(#px, → round#0:max·4 | max#1:x
  width=<rect → max·1 | abs#0:mark
  x=<rect → min#0:x | min#1:mark
  …Drag to move it: it takes the place of the others Not placed → value
  …Unknown To liquidation Liquidated on the way, at . This is t → price | away
  …kept at least lost won at both all s if it fires , from now  → price
  …kept at least lost won at both all s if it fires , from now → result
  …or more, liquidated at at its before fees → result
ui/desk/chart/Chart.tsx
  .left → max·4
  .stays → current.stays
  .volume → volume
  =away → away
  =bounds → low24h | high24h
  =here → here
  =left → max·4 | min#0:x
  =on → target
  =picked → picked
  =proposed → price
  =quoteStatus → waits
  =set → price ×2
  =setup → volume
  =signed → v
  =top → max·4
  =volume → toFixed·4
  =waits → waits
  Alert at # is set → price
  Alert at # → price
  Go on where you were → from
  Legends() find#0 → used
  Legends() row#0 → used
  Long Short → size | result
  Reading() → toFixed·2 | abs#0:share
  Today() price#0 → low24h | high24h
  VWAP → before
  aria-label=, not placed yet . Arrows move it, Enter reviews. → says | value
  className=<small → result
  face=<Drop → value ×4
  first → before
  key=<div → used
  onChange=Words on the chart → target.value | target
  onClick=<button → style.left
ui/desk/chart/Draw.tsx
  =row → max·0
  useDrawAsked() forAll#1 → ask
  useDrawAsked() hold#0 → ask
ui/desk/chart/Drawn.tsx
  =id → picked
  d=# ## Unlock Lock → open
  d=Unlock Lock → open
ui/desk/chart/Drops.tsx
  =v → target.value | target
  onChange=<input → target.value | target ×2
  onChange=Your own interval → target.value | target
  onKeyDown=<input → toFixed·3 ×2
ui/desk/chart/Lines.tsx
  =observer → round#0:width | round#0:height
  =path → toFixed·3 | max·1 | toFixed·2
ui/desk/chart/Menus.tsx
  .do → add#0:s
  =at → min#0:lit
  =left → min#0:x
  =list → short
  =q → mark
  =top → min#0:y
  Alert me here → pct·1 | away | waits
  At# → p
  AtPrice() useLayoutEffect#0 → style.left
  Copied# → p
  Copy price → value
  On the price Below the chart → short
  at → p
  onChange=Find an indicator or a market → target.value | target
  onClick=<button → add#0:s
ui/desk/chart/OwnLine.tsx
  onChange=Formula → target.value | target
  onChange=Name of the indicator → target.value | target
ui/desk/chart/PointActions.tsx
  =action → value
  =at → value.mark | value
  Est. after fees → all.makes
  Your waiting buys sells add → half.makes
  add → more
ui/desk/chart/Replay.tsx
  .entry → entry
  .p → price | entry | exit
  =move → entry
  =step → min·1
  Its candles aren’t here yet → result | move
  Trade played back → size
  className=<b → result
  onChange=Moment → target.value | target
ui/desk/chart/Sets.tsx
  onChange=Name for the indicators on this chart → target.value | target
ui/desk/chart/Traded.tsx
  =p → v
  Alert at → p
  VA → low | high
  VAH → high
  VAL → low
  …POC VA – Zoom in to see the days → open
ui/desk/chart/Typed.tsx
  =lit → min#0:at
  onChange=Interval or market → target.value | target
  onMouseDown=Interval or market → target
ui/desk/chart/anchors.ts
  () run#2 → after
  =bands → max·0 | min#0:MOST_BANDS
  =from → max#0:start | max#1:left
  =older → step | from
  =strokeStyle → abs#0:far
  =to → min#0:end
ui/desk/chart/by-market.ts
  =val → value
ui/desk/chart/city-sessions.ts
  =at → month | hour
  hoursOf() UTC#1 → month
  sessionsIn() sort#0 → from ×2
ui/desk/chart/drawings.ts
  .by → by
  .list → told
  = → max#0:n
  =its → by
  =list → by ×2
  =my → by
  =now → value
  =told → told ×2
  did() → ahead
ui/desk/chart/drawn-words.ts
  =i → max·0
ui/desk/chart/feed.ts
  () → stop | whole ×4 | raw
  =old → raw
  =whole → value
ui/desk/chart/fit.ts
  .explains → min·1
  =strays → max·0
  fitOf() opens#0 → min#0:a | min#1:b | max#0:a | max#1:b
ui/desk/chart/loop.ts
  =draw → add#0:one
  wake() → add#0:one
ui/desk/chart/marks.ts
  # ## Buy Sell .value → price
  .extra → size ×2 | div·floor | div#0:covers | div#1:size | covers | preview.size
  .value → trigger | when.price | price
  =alike → trigger ×2
  =along → add#1:div·half-up | div#0:mul·half-up
  =covers → add#0:covers
  =ends → trigger
  =first → stop | target
  =late → trigger
  =own → covers | size
  =price → draft.price
  =stands → trigger
  =timesRisk → div·half-up | div#0:result
  =value → price ×2 | trigger
  =waits → trigger
  =whole → size
  Alert rang Alert Alert off .value → price
  Buy Sell above below .extra → left
  Entry .value → entry
  Liq. .value → liquidation
  Saving Going Not sure .value → price
  Stop .value → draft.stop
  Stop Take profit ? .value → trigger
  Take profit ## .extra → size
  Take profit .value → draft.target
  marksOf() cmp#0 → value
  marksOf() cmp#1 → value
  marksOf() → add#0:orderId | waits
ui/desk/chart/money-hand.ts
  () Number#0 → from
  () asks#0 → mark
  () asks#1 → to
  () asks#3 → to
  () exact#0 → to
  () exitAt#1 → to
  () exitAt#2 → to
  () hear#0 → plug.waits ×2
  () name#0 → value
  () press#0 → mark
  () takeBack#0 → mark
  () tell#1 → from
  () → moving | mark | moved ×2 | to ×2
  .cash → v
  .from → value ×2 | from
  .move → held.move ×2 | move
  .share → percent·0 | v
  .step → toStep·half-up | toStep#0:v
  .to → value
  =from → to | value
  =sized → sizeStep
  Stop · if hit .value → moving
ui/desk/chart/noise.ts
  =finished → last
  from the # → open
ui/desk/chart/point.ts
  =changes → trigger ×2
  =net → fromEntry
  =onTheWay → price ×2
  =split → fromEntry
  =targetFirst → trigger ×2
ui/desk/chart/profile.ts
  () clearTimeout#0 → told
  () set#1 → min#0:from
  () → used ×4 | open ×6 | value
  .high → low | to | size
  .low → low | from | size
  .poc → low | size
  = → max·0 | min#0:b | max#0:a | max#1:i
  =asked → open
  =hi → max#0:hi | max#1:h
  =last → max#0:from
  =late → told
  =least → max#1:finest
  =lo → min#0:lo | min#1:l
  =low → max·0
  =one → open ×4
  =row → min#0:x | abs#0:long | max·0.5
  =stop → told
  =tall → low | size
  =told → told
  =top → low | size
  drawProfile() → high | low
ui/desk/chart/scale.ts
  .from → from
  .hi → abs#0:hi | max#0:hi | max#1:from | max#0:range.hi | max#1:to
  .lo → abs#0:lo | min#0:lo | min#1:from | min#0:range.lo | min#1:to
  .want → min#0:bottom | max#0:top | max#1:y
  =at → min#1:at
  =bend → max·1e-12 | max#0:v
  =date → month
  =hi → max#0:hi | max#1:price
  =lo → min#0:lo | min#1:price
  =past → min·0
  =room → min#0:gap | min#1:max·1
  =step → max#1:finest
  =to → max#0:min·2 | abs#0:past
  fullTime() → month
  piece() floor#0 → month
  place() → max#0:top
  readable() → max#0:from | max#1:most
  stack() → from
  timeLabel() → month
ui/desk/chart/shapes.ts
  .exact → exact
  .picked → picked
  =at → min#1:x
  =rungs → next | max#0:x0 | max#1:left
  =strokeStyle → last
  =v → l
  =y → round#0:l
ui/desk/chart/slot.ts
  () → value ×3 | add#0:hear
ui/desk/chart/snap.ts
  =snapped → toFixed·10
ui/desk/chart/stage.ts
  # more# .value → value
  () aimed#2 → before ×2
  () bodies#2 → min#0:to
  () clip#3 → others
  () cross#4 → price
  () drop#0 → left ×2
  () exact#0 → value | v | best
  () exp#0 → max#1:min·140 | min#1:dy
  () fillRect#1 → min#0:from ×2 | min#1:y ×2
  () fillRect#2 → max·1 | max·0
  () fillRect#3 → max#0:one
  () fillText#1 → left
  () floor#0 → min·104 | min#2:max·44
  () follow#1 → add#0:id
  () lineTo#0 → left ×2
  () menu#2 → value
  () moveTo#0 → left ×2
  () of#1 → here
  () path#1 → max·0
  () path#2 → min#0:to
  () priceStep#0 → toFixed·12
  () read#0 → max·0
  () rect#3 → max#0:one ×3
  () roundRect#0 → left
  () set#0 → value
  () show#0 → from
  () show#1 → to
  () stack#1 → min#0:GAP | min#1:max·1
  () takes#1 → away
  () thin#0 → last ×4
  () toFixed#0 → max·0 | max#1:min·10
  () toPixel#0 → price
  () value#0 → min#1:y
  () yAt#0 → price
  () zoom#1 → min#0:x | min#1:X
  () → traded | fonts.ready | others ×6 | anchor ×8 | picked ×9 | max·18 | ahead | max·0.6 | hold.free | max#0:THIN | min#0:WIDE | min#1:ahead | filled | last | price ×3 | away | moved ×2 | feed.waits | quote.last | max·1 | round#0:dpr | max·0 ×3 | was | add#0:what | here | left ×3 | fall | min#0:X | min#1:x | min#1:y | free ×2
  .at → min#0:bottom | max#0:top | max#1:y | max·6 | v | p
  .exact → v | p
  .h → max#0:h ×2 | max#1:p ×2
  .hi → max#0:hi | max#1:hi
  .l → min#0:l ×2 | min#1:p ×2
  .left → max·0
  .lo → min#0:lo | min#1:lo
  .mark → quote.mark
  .p → price | exact·1
  .picked → picked
  .price → price ×4 | drag.to | value
  .profile → traded | min#0:t | min#1:t | max#0:t | max#1:t
  .size → size ×2
  .source → traded
  .step → v
  .text → was
  .v → value
  .value → to
  .whole → feed.whole
  .x → left ×2
  .y → price
  =a → max·0 | max#1:from
  =as → quote.mark | position.mark
  =at → stands | min#1:x | max·0
  =away → toFixed·1 | abs#0:value
  =bar → min·7 | min#0:bar | max#0:THIN | min#0:WIDE
  =barTo → min·18 | max#0:THIN ×4 | min#0:WIDE ×3 | min#1:bar | min#1:max·20 | max#1:apart
  =base → max·0
  =busy → drag.moved
  =by → max#0:step
  =c → max·0
  =cached → value
  =color → fall | up
  =copied → picked
  =count → max·24
  =dx → round#0:left | left
  =e → position.entry
  =end → min#0:until | min#1:to
  =ends → position.liquidation
  =far → max#0:most ×2 | min#0:MOST ×2 | min#1:own | max·0
  =fillStyle → last ×5 | fall ×5 | up | down
  =finest → hi ×2
  =first → max·0
  =from → max·0 | price ×2 | max#0:PAD
  =gutter → max·131 | max#1:min·172
  =h → max#0:hair
  =here → left
  =hi → max#0:hi ×4 | max#1:p ×2 | quote.high24h
  =hot → drag.mark
  =i → round#0:place
  =jump → abs#0:far
  =k → max·0
  =key → feed.whole
  =label → mark | value
  =last → stands ×2
  =layers → traded
  =lo → min#0:lo ×4 | min#1:p ×2 | quote.low24h
  =loose → drag.mark
  =m → drag.mark
  =making → before ×2
  =manual → max#1:min·120 | min#1:dy
  =most → max·2 | max·4 | max#0:most ×2 | max#1:size ×2
  =n → max·0
  =now → stands ×2 | pencil.from | v
  =off → abs#0:value
  =on → picked
  =own → needs
  =ox → left
  =p → price
  =passed → max·1 ×2 | max#1:min·64 | min#1:last
  =pinch → abs#0:dy
  =place → max·0 ×2 | min#1:i
  =price → price
  =put → max#0:most | max#1:finer.at
  =right → anchor ×2
  =room → min·34
  =seen → feed.whole
  =share → size
  =stale → moved
  =stands → stands
  =step → p
  =strokeStyle → last ×2
  =t → max·0 | max#1:min·1
  =tall → max#0:one | max·1 | max#1:min·7
  =text → toFixed·12 | value ×4
  =thick → max·1 | round#0:dpr
  =throwing → max#1:min·4 | min#1:speed
  =to → min#0:X | min#1:ahead | max#0:top | min#0:bottom | min#1:y
  =top → min#0:yo | min#1:yc
  =v → max·1e-9 | max#0:value
  =value → drag.to | value
  =w → max·1
  =want → max#1:finest
  =was → mark
  =x0 → max#0:PAD
  =y → drag.to ×2 | value | price ×2
  =zero → entry
  Last .at → last | c
  Mark .at → mark
  New stop New take profit . → drag.mark
  New stop New take profit .value → drag.to
  New stop New take profit .y → drag.to
  reachOf() → far
ui/desk/chart/steps.ts
  .h → max#0:h | max#1:open | max#2:close
  .l → min#0:l | min#1:open | min#2:close
  =h → max#0:h | max#1:h
  =l → min#0:l | min#1:l
ui/desk/chart/stroke.ts
  = → max·0 ×2
  =k → max·0 | max#1:min·1
  =n → round#0:max·0 | max#1:min·1 | min#1:share
  enough() → add#0:at
  strokeIn() → max#0:ax | max#1:bx | min#0:ax | min#1:bx | max#0:ay | max#1:by | min#0:ay | min#1:by
ui/desk/chart/studies.ts
  .watch → add#0:f
  =figure → toFixed·0 | round#0:v
  =places → min·8
  =size → abs#0:v
  loosely() toFixed#0 → max·1 | max#0:places
  loosely() → money·
ui/desk/chart/study-draw.ts
  =a → max·0 | max#1:from
  =by → used
  =color → used
  =fillStyle → fall
  =hi → max·0 | max#0:hi
  =i → from
  =lo → min·0 | min#0:lo
  =other → to
  =strokeStyle → up | down
  drawLane() → to
  drawTraces() arc#2 → min·1.7
  drawTraces() fillRect#1 → min#0:top | min#1:zero
  drawTraces() fillRect#3 → max·1
ui/desk/chart/tools/dates.ts
  Date range .draw → max·16
ui/desk/chart/tools/ellipse.ts
  =round → max·1 ×2
  Ellipse .body → round#0:c
  Ellipse .draw → round#0:at
ui/desk/chart/tools/geometry.ts
  =far → abs#0:dx | abs#0:dy
  =k → max·0 | max#1:min·1 | min#1:k
  =within → min#0:one | min#1:two | max#0:one | max#1:two
  =x → max#0:right | min#0:left
ui/desk/chart/tools/info.ts
  Info line .draw → p ×2
ui/desk/chart/tools/measure.ts
  =from → p
  =its → up | down
  =to → p
  =y → max·16
ui/desk/chart/tools/plan.ts
  # position# .draw → p ×3 | last ×2 | up ×2 | down ×2 | toFixed·2
  =fillStyle → fall
  =p → max#0:entry | max#1:p | min#0:entry | min#1:p
  =r → div·half-up | sub#0:target | sub#1:entry | div#1:risk
  =risk → sub#0:entry | sub#1:stop
ui/desk/chart/tools/prices.ts
  =from → p
  =its → up | down
  =to → p
  Price range .draw → max·16
ui/desk/chart/tools/profile.ts
  =foot → low
  =top → low | size
  Volume profile .body → low ×2 | size
  Volume profile .draw → round#0:x ×2 | min#0:x1 | min#1:right | max#0:x0 | max#1:left
ui/desk/chart/tools/regression.ts
  =line → from ×2 | to ×2
  =text → toFixed·2
  Regression trend .counts → min#0:t | min#1:t | max#0:t | max#1:t
ui/desk/chart/tools/say.ts
  =m → abs#0:ms
  =share → div·half-up | sub#0:b | sub#1:a | div#1:a
ui/desk/chart/tools/waves.ts
  =text → toFixed·3
ui/desk/chart/traded-layer.ts
  () → profiles.size | is.stands | add#0:id | min·300
  .open → to
  =first → left
  =now → min#0:to
  =of → from
ui/desk/chart/use-drawn.ts
  =drawings → value
ui/desk/chart/volumes.ts
  .x → max#0:x | max#1:pad
  .y → low
  =end → last
  =head → low | size
  =its → from | to
  =on → min#0:end | min#1:until | to | from
  =put → stands
  =reach → from
  =wide → to
  =x → from
  VAH → high
  VAL → low
ui/desk/close-words.ts
  close # → size
ui/desk/core.tsx
  .cents → nearest#0:sum | sub#1:before
  .value → value
  .watch → add#0:f | add#0:run
  =Cash → of | says
  =all → equity | inTrading
  =before → nearest#0:sum
  =c → value
  =cash → v
  =compact → v ×2
  =costs → noLess#0:v
  =d → max·0
  =dollars → forCoins
  =futures → together.equity | add#0:equity | add#1:separateDollars
  =gets → noBetter#0:v
  =made → made
  =makes → noBetter#0:v
  =pct → percent· | v
  =places → min#0:max | max#0:min
  =sorted → open | volume24h ×3
  =sum → add#0:sum | add#1:of
  =val → value
  =wallet → used | made
  Coins → sub#0:all | sub#1:futures | sub#1:dollars
  number() money#0 → v
  number() → money·
ui/desk/doing.ts
  =n → max·0
ui/desk/drafts.ts
  .any → size
  .frees → add#0:press
  .has → size
  .watch → add#0:run
  =copied → made ×2
  =wallet → used
  =whole → size | limit | stop | target | from | to | begunWith ×2 | trail.by | trail.away | spread ×3
  DraftKeeper() load#0 → value
  DraftKeeper() load#1 → value
ui/desk/index.tsx
   the app. You can keep looking around here. Back to the desk → slippage
  .--one → max·1 | round#0:sharp
  .at → borrowed
  .before → before
  .from → from
  .picks → stops
  .r → margin
  .row → share
  .stop → stop
  .take → pressed.price
  .text → value
  =asked → borrowed
  =asks → near
  =box → target
  =focused → target
  =one → target
  =positions → value
  =prefix → value
  =recompare → before
  =review → borrowed
  =stop → stops | stop
  =there → out.result | out ×2
  =told → whole
  =watch → target ×2
  =windows → closed
  SearchModal() useLayoutEffect#0 → value
  ahead=<Times → ahead
  d prices Replay Recorded prices Replay Reconnecting… Offline → borrowed
  for# → price
  onChange=Search, trade or do anything → target.value | target
  onFocus=Desk keys → near
  onPointerEnter=Desk keys → near
  sent=<SentReceiptModal → sent
  title=<span → words
  …Sign in from the app. You can keep looking around here. Back → words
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
  onChange=<input → target.value ×2 | target ×2
  onChange=<select → target.value | target
  onPointerMove=Drag the label or use ↑ ↓. Shift moves ten steps. → value
  onPointerMove=Drag to adjust leverage → index
ui/desk/look/chart.ts
  =alpha → min#0:limit | round#0:max·0 | max#1:share
ui/desk/look/finish.ts
  .rows → max·1
  .set → face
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
  atom() → mul·floor | mul#0:raw
  nudge() → max#1:changed
  readSize() → toStep·floor | toStep#0:value | toStep#1:step
ui/desk/look/walk.ts
  =at → target ×2
ui/desk/margins.ts
  =one → value
ui/desk/one-click-go.tsx
  1-click → waits
  =byHand → lev
  =now → value
  =row → dataset.price | target
  OneClickAsk() useState#0 → most
ui/desk/one-click-send.ts
  .amount → size
  .crosses → price | value
  .price → worst
  .stands → add#0:one
  .watch → add#0:run
  =sets → leverage | lev
  =stop → stop | cover.stop
  =taken → cover.stop
  =upTo → most
  Close Buy Sell# → size
  at# → price
  worst# → preview.worst
  · TP# → target
ui/desk/one-line.tsx
  .stop → stop
  readDeskTicketClaim() → best
  recompute() → best
  runDeskLinePress() go#2 → amount | part
  runDeskLinePress() → open
  safe:#: → to
  useDeskTicketClaimRank() useSyncExternalStore#0 → add#0:onStoreChange
ui/desk/overdue.ts
  =timer → max·0
ui/desk/parts.ts
  =entryOf → average | price
  =madeAt → add#0:size | add#0:price | size
ui/desk/parts/AccountBox.tsx
  Available → free
  Margin used → marginUsed
  Trading account → all
  Unrealized PnL → openProfit
  What can hurt me? → borrowed
  What my real trades made and lost → borrowed
  Withdrawable → withdrawable
  onChange=Public address → target.value | target
  title=Trading account → borrowed
ui/desk/parts/ActivityNotice.tsx
  =failed → value
  =fresh → value ×2
  =volume → volume
  =waits → value ×2
  ActivityNotice() price#0 → price
  ActivityNotice() useEffect#0 → value | add#0:id ×2
ui/desk/parts/AlertSound.tsx
  .volume → target.value | target
  knock() exponentialRampToValueAtTime#0 → max·0.0002
  knock() → frequency.value | gain ×3
  onKeyUp=<input → currentTarget.value
  onPointerUp=<input → currentTarget.value
  ringAlerts() play#1 → min#0:mine | min#1:MOST
ui/desk/parts/AlertsBox.tsx
  =name → price
  at # → rang.price
ui/desk/parts/Book.tsx
  .price → price
  =L → level ×2
  =a → total
  =aa → total
  =all → total
  =at → value ×2
  =b → total
  =bb → total
  =before → value
  =c → min#0:rows ×2 | max#0:asks.length ×2 | max#1:bids.length ×2
  =cap → max#0:limit
  =cls → last
  =count → min#0:rows | max#0:na | max#1:nb
  =fine → sizeStep ×2
  =here → plain#0:price ×3
  =key → plain#0:price
  =level → max#1:max·1 | max#1:lines
  =longStep → mark
  =max → max#0:a | max#1:b
  =mx → max#0:aa | max#1:bb
  =n → min#0:count | min#1:length
  =na → min#0:rows | min#1:asks.length
  =nb → min#0:rows | min#1:bids.length
  =price → price
  =px → price | dataset.price
  =ratio → min·1 | min#1:max·1e-12 | max#0:max
  =rows → max·1 | max#1:min·20
  =saved → value
  =scale → total
  =shown → price | size ×2 | sizeStep
  =sizes → size
  =sp → sub#0:price | sub#1:price
  =spare → max·0
  =spread → sub#0:price | sub#1:price
  =sum → add#0:sum | add#1:size
  =summary → min·200
  =sz → size ×2
  =text → last
  =tick → mark
  =tight → price
  =tk → mark
  =tot → total ×3 | min·3 ×2 | min#1:fine ×2
  =v → value ×2
  =way → last
  =whole → size | sizeStep
  =wholeSz → size
  =writeBook → ratio | spread
  =xy → total
  Asks → pct·0
  Asks# → pct·0
  High → high24h
  Hourly · bars → move | low24h | high24h
  Low → low24h
  Mark# → mark ×2
  Price grouping → mul·half-up | mul#0:tick
  View only Set limit · # ## → price
  data-price=<button → price
  data-price=View only Set limit · # ## → price
  decimals() → min#0:most | min#1:max·0
  heavy=<Trade → size
  inset(0 0 #px) → max·0
  nextWay() → last ×2
  onChange=Price grouping → target.value | target
  onChange=Smallest trade shown → target.value | target
  onClick=View only Set limit · # ## → price
  onScroll=<div → min#0:length
  price=<OneClick → point.price
  ref=<i → current.ratio
  ref=<span → current.spread
  sizeIn() short#0 → size
  sumOf() short#0 → all
  value=<option → mul·half-up | mul#0:tick
  writeRow() → dataset.price
  · Limit at# → price
  …Paused No asks No bids Grouped Spread → last
  ▲ Bids → pct·0 | share
  ▲ Bids# → pct·0 | sh
ui/desk/parts/Borrowed.tsx
  =asked → borrowed
  =on → borrowed
ui/desk/parts/ContextPanels.tsx
  .width → abs#0:value
  =bars → value
  =changeScale → change
  =extent → max·0.0001 | abs#0:v
  =group → value
  =max → max·0
  =result → value
  =y → high ×2 | low
  Center 0% · Full bar in this row# → pct·2 | scale
  Reading() pct#0 → value ×2
  Reading() → pct·2
  h · Closed hours → change | high | low | from ×2 | to
  value=<Reading → change
  …h · Closed hours → to | from
ui/desk/parts/DepthCost.tsx
  =current → max·0
  =worth → add#1:mul·floor | mul#0:price | mul#1:size
  Size Buy Sell → amount
  bps() → mul·half-up | mul#0:div·half-up | div#0:slippage | div#1:value
  ladder() cmp#0 → mul·floor
ui/desk/parts/Equity.tsx
  , change# → change
  , high# → high
  =line → toFixed·3 | toFixed·2
  =span → max·0.01
  Equity over 24 hours, low# → low
ui/desk/parts/Exposure.tsx
  =exchange → open ×2
  =more → exits.stop
  =pending → value
  =row → value
  =total → add#0:amount | add#1:size | add#2:size ×2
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
  Largest # at → worth ×2
  Largest → largest.worth
  Net → net
  Price meanwhile → pct·3 | move
  Sell → unknown
  Spread → spread | price ×2 | mid ×2
  Stairs() said#0 → bid | ask
  Tides() → min·0 | max·0
  Total · → unknown | add#0:unknown
  Waiting around #: bids → mid
  Within → pct·3 | div·half-up | div#0:reach | div#1:mid
  ask .seen → ask
  at # → price ×2
  at → largest.price
  bid .seen → bid
  className=<b → move
  cy=<circle → total
  d=<path → total ×2
  from=<Tides → from
  height=<rect → buy | sell
  key=· Buy · Sell · Unknown → low
  share=Asks → shares
  share=Bids → shares
  share=Buys → shares
  share=Sells → shares
  shares=<Sides → shares ×2
  style=<i → worth | buy | sell | unknown
  sum=Asks → total
  sum=Bids → total
  sum=Buys → buys
  sum=Sells → sells
  title=<div → size | worth
  to # → price
  to=<Tides → to
  trade trades → to | from
  y=<rect → buy
  · Buy · Sell · Unknown → total
  · Buy# → buy
  · Sell# → sell
  · Unknown# → unknown
  – Buy Sell → price | size | worth
  …away → pct·3 | mid
ui/desk/parts/Glance.tsx
  Account → words ×2
ui/desk/parts/History.tsx
  .against → against
  .favour → favour
  .value → value.closed ×2 | value ×2
  =f → funding
  =feeOf → fees
  =fundingOf → funding
  =guest → borrowed
  =made → profit
  =reached → against
  =risked → risk
  =shown → effect | amount
  =small → abs#0:value
  =total → total
  Day() compact#0 → volume24h | openInterest
  Day() end#0 → low24h | high24h
  Initial risk at stop loss · # → risk
  Liquidation → trigger | price
  Market Funding Amount Time → amount
  Market → filled
  Maximum adverse and favorable price moves from average entry → pct·2 ×2 | against | favour
  No stop → result ×2
  Rate() pct#0 → rate
  Rate() → pct·4
  Unknown → size
  className=<span → settlementAdjustment | brings
  className=<td → amount | profit | result ×2
  formatFee() booked#0 → neg#0:value
  formatFunding() booked#0 → value
  formatFunding() cash#0 → value
  lent=<BorrowedPast → borrowed
  of=<BorrowedPast → borrowed.before | borrowed
  onScroll=<div → min#0:total ×2
  row=<Table → result ×2 | words | shown ×2 | what
  since # → from ×2
  · Collateral adjustment → settlementAdjustment
  · Net fill → brings
  …No stop → size | entry | exit
  …Save as a file → total
  …Unknown → said.amount
  ▲ Buy ▼ Sell · Liquidation → size | price | fee
ui/desk/parts/IfItMoves.tsx
  rises falls → abs#0:change
  value=Price change in percent → abs#0:distance
ui/desk/parts/Keep.tsx
  .most → size
  .raw → target.value | target
  =close → toStep·floor | toStep#0:mul·floor | mul#0:size | mul#1:div·floor | sub#1:n | toStep#1:step
  =gross → add#0:gross | add#1:value
  =left → raw | size
  =ratio → hundredths·half-up | hundredths#0:div·half-up | div#0:value | div#1:equity
  =remaining → add#0:remaining | add#1:mul·half-up | mul#0:size | mul#1:mark
  =same → size ×2 | entry ×2
  =share → div·ceil | sub#0:size | sub#1:left | div#1:size
  =size → size
  =step → sizeStep | value
  amount() → sub#0:size | sub#1:close
  onFocus=Keep → target
  useKeep() → value ×2 | add#0:market
  value=Keep → raw | size
  · Keep 0–# → size
ui/desk/parts/KeepReview.tsx
  =all → left
  Close · Est. fee → preview.size | preview.fee
  Filled# → filled
  Result → earns.amount
  Worst price → preview.worst
  at# → price
  className=<b → earns.amount
  g also cancels its waiting orders. Waiting orders stay open. → size | preview.worst | changed | x
ui/desk/parts/Ladder.tsx
  .length → most
  .near → quote.mark ×2
  =long → max#0:from.length | max#0:from | max#1:to.length | max#1:to
  =step → quote.mark
  Rungs() price#0 → price
  Rungs() units#0 → size
  disabled=One order more → most
  onChange=Orders → target.value | target
  onMouseDown=<span → target
  step=From → from
  step=To → to
  value=From → from
  value=To → to
ui/desk/parts/LastVisit.tsx
  # left → filled.remaining | filled
  # left# → filled
  · Waiting → trigger | price | size
  ▲ Long ▼ Short × → size | value | entry | mark | pct·1 | share
  ▲ Long ▼ Short → leverage
ui/desk/parts/Ledger.tsx
  # left → filled.remaining | filled
  =behind → behind
  =filled → filled
  =margin → value | margin
  =partial → size
  =pnl → openProfit
  =severalToEntry → borrowed
  =threat → stop.trigger | stop
  =usual → entry
  Add or remove margin → margin
  Change order → trigger | price
  Cover all of it at → at
  Edit exits · # to move stop → key
  Exits not checked → ready
  If #% against it → percent
  Late# → trigger
  Move stop → pnl
  None at size Unknown → room ×2 | pct·1
  None at size Unknown ⚠ → margin
  Server Unsure trails ## Late / None → against
  Server Unsure → trigger
  Unknown → size
  aria-label=Select → trigger | price
  marketsComing() → add#0:id
  nrealized PnL before fees Stops to entry Walk away Close all → waits
  of# → size
  onScroll=<div → max#0:n
  rows=<LastOrders → value
  rows=<LastPositions → value
  table=<LastVisit → value ×2
  trails # → stop | x
  trails ## Late → plain#0:targetFired.left | trigger
  value=<data → entry
  · Waiting → size
  …Exits not checked → from
  …Move stop → stop | target | key
  …has no → bare
  …with fees → at
  ▲ Long ▼ Short × → value | entry | mark | pct·1 | share | liquidation
  ▲ Long ▼ Short → leverage
ui/desk/parts/Levels.tsx
  .--visible-levels → min·5 | min#1:length
  .amount → preview.size
  .moveOnly → whole
  .profit → profit
  =draftKey → preview.price | preview.size | preview.effect | ifStop | ifTarget
  =exit → draft.stop | draft.target
  =first → profit
  =loss → preview.price
  =mark → quote.mark
  =marketOrdersKey → price | size
  =past → preview.price
  =quoteKey → quote.mark ×2 | quote.high24h ×2 | quote.low24h ×2 | quote.last | quote.index | quote.ask | quote.bid
  =rows → value ×2
  =was → profit
  AtLevels() nearestOf#1 → quote.mark
  AtLevels() point#1 → trigger ×2 | entry | breakEven | quote.high24h ×2 | quote.low24h ×2 | liquidation | stop | target | preview.average | quote.mark | quote.last | quote.index | quote.ask | quote.bid
  AtLevels() point#2 → ifStop | ifTarget
  Costs covered → value | profit ×2
  Estimated result at# → result
  className=<span → profit
  data-price=Open profit here covers fees, funding and prior fills Estima → value
  onClick=Open profit here covers fees, funding and prior fills Estima → value
ui/desk/parts/Lists.tsx
  onChange=<input → target ×2 | target.value
  onChange=Edit watchlist → target.value | target
  onChange=List name → target.value | target
ui/desk/parts/Margin.tsx
  .leverage → leverage
  =changed → leverage
  =shown → lev
  · Leverage# → lev
ui/desk/parts/MarketPeek.tsx
  .x → max·4 | max#1:left
  .y → max·8
  more() → add#0:id
ui/desk/parts/Markets.tsx
  .value → value
  24h change → move
  24h volume → volume24h
  =WatchRow → mark | move
  =coins → equity ×2
  =extra → max·12
  =seats → max·1
  Index → index
  Liq. → pct·1 | room
  Margin used → pct·1 | div·half-up | div#0:marginUsed | div#1:equity | marginUsed
  Mark → mark
  Open interest → openInterest
  Position → size | leverage | room
  Unrealized PnL → openProfit
  Wallet() cash#0 → made
  Wallet() → from ×2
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
ui/desk/parts/PeekCard.tsx
  24h range → low24h | high24h
  24h volume → volume24h
  MarketPeek() createPortal#0 → low24h | high24h
  MarketPeek() pct#0 → move
  MarketPeek() price#0 → mark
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
  =at → div·half-up | min#0:TRACK | max#1:x | div#1:TRACK
  =behind → behind
  =close → room ×2
  =days → days.value
  =mark → mark
  =markets → markets.value
  =names → apart
  =quotes → quotes.value
  =resting → value
  =rows → min·36
  =share → abs#0:value
  =times → hundredths·ceil | hundredths#0:div·ceil | div#0:of | div#1:equity
  =way → net
  =whole → equity
  Available → free
  Gross → gross ×2
  If every stop fillsIf # ## stop fills stops fill → atStops.ahead
  Isolated Cross → carry.day | carry
  Late # → at
  Long #, short → long
  Margin used → pct·1 | div·half-up | div#0:marginUsed | div#1:equity
  Market Mark 24h change To low 24h range To high → mark | change24h | down | up
  Nearest liquidation → pct·1 | room
  Net long Net short Net → abs#0:net
  None Unknown → ahead | move
  None at size ⚠ Unknown → price
  The # covers all of it#Whether this # holds isn’t checked ye .words → at | pct·1 | toStop
  Then() pct#0 → move
  Then() → pct·0
  Unknown Even## ## ▲ ▼ Long Short → net | abs#0:net
  Unknown → equity ×2 | marginUsed | apart
  at worst# → change
  at → pct·1 | move
  className=<span → atStops.ahead | ahead | carry
  className=<td → change24h
  equity=<Line → equity
  in → bare
  key=<Then → move
  of # → size
  title=<span → pct·0 | move
  title=of the 24h range → pct·0 | at
  …Isolated Cross → margin
  …in of ## → bare.value | bare
  ▲ ▼ ▲ Long ▼ Short × → size | value | mark | pct·1 | room | price
  ▲ ▼ ▲ Long ▼ Short → leverage
ui/desk/parts/Preferences.tsx
  chime() → frequency.value | gain ×3
ui/desk/parts/PriceCard.tsx
  .id → price
  Available → free
  Equity → equity
  Unrealized PnL → openProfit
  at → price
  className=<span → openProfit
ui/desk/parts/PriceCurve.tsx
  =checkpoints → trigger ×2 | pos.liquidation | profit
  =draftKey → preview.price | preview.size | preview.effect | ifStop | ifTarget
  =level → toFixed·3
  =location → max·3 | max#1:min·257
  =mark → quote.mark
  =own → draft.stop | draft.target
  =position → round#0:left
  =range → max·0.001
  =select → max#1:min·50 | min#1:n
  Price change → abs#0:step
  Return to mark → level
  at# → level
ui/desk/parts/PriceStudy.tsx
  =distance → div·half-up | sub#0:anchor | sub#1:stop | div#1:anchor
  =el → target
  =price → dataset.price
  =x → left
  =y → min#1:max·8
  at least → pct·1 | distance
  at least# → pct·2 | distance
ui/desk/parts/RealTrades.tsx
  .value → result ×2
  =total → total
  Before costs → made
  Fees → fees
  Funding → funding
  On some days another trade stood in this market too. What bo → funding
  Reading… Show my trades Forget it → others
  Result → result
  Trades() cash#0 → total
  className=<b → result
  className=<span → made
  className=<td → result
  onChange=Order → target.value | target
  onChange=Public address → target.value | target
  – in part → result
  …– in part → size | entry | exit | made | fees
ui/desk/parts/RecordedTrade.tsx
  .c → closePrice
  .h → highPrice
  .l → lowPrice
  .o → openPrice
  .value → markPrice
  =Hour → value
  =at → max#0:at
  =body → max·1
  =levels → entryPrice
  =liq → liquidationPrice ×2
  =mark → markPrice
  =room → div·half-up | sub#0:markPrice | sub#1:liq | div#1:markPrice
  Entry .value → entryPrice
  Entry → entryPrice
  Liq. .value → liq
  Liquidation → liq | pct·1 | room
  Price → markPrice
  Unrealized PnL → openProfit
  className=<dd → openProfit
  height=<rect → max·1 ×2
  x1=<line → round#0:now
  x2=<line → round#0:now
  y=<rect → max#0:o | max#1:c
ui/desk/parts/Results.tsx
  .by → target.value | target
  =average → of
  =by → by ×2
  =cut → cut
  =measures → borrowed
  =read → value
  Average R → averageR ×2
  Average loss → averageLoss ×2 | lost
  Average trade → average ×2
  Average win → averageWin ×2
  Best → best ×2
  Max drawdown → drawdown ×2
  Result → total ×2
  Results by ## → pct·1 | winRate | averageWin | averageLoss | average | averageR | total
  Win rate → pct·1 | winRate
  Worst → worst ×2
  aria-label=#: #. Show all again# → only.by
  className=<td → averageWin | averageLoss | average | averageR | total
  cut=<Notes → money.cut
  onChange=Market → target.value | target
  onChange=Setup → target.value | target
  onChange=Side → target.value | target
  value=Compare by → by
  won, # lost → lost
ui/desk/parts/RowExit.tsx
  down() addEventListener#1 → target ×2
ui/desk/parts/ScanMenu.tsx
  .floor → target.value | target
  .than → than
  =than → target.value | target
  =way → target.value | target
  Bring back → one
  count=<Ask → each
  onChange=#, ## millions of dollars times its usual hour points percen → target.value | target
  onChange=Name of this scan → target.value | target
  onClick=<button → one
  value=#, ## millions of dollars times its usual hour points percen → than
  · # unknown → unknown
ui/desk/parts/Scanner.tsx
  # every → pct·4 | rate
  # since → interestPrice
  . It moved # itself. → move
  .floor → target.value | target
  .since → interest
  .which → target.value | target
  .width → least
  =Line → basis.from ×2 | basis.covers ×2
  =days → days.value
  =noted → interest
  =room → least
  =times → toFixed·0 | toFixed·1
  Among the most extreme here. → v | digits
  BTC → btc
  Nothing matches so far. # can’t be checked yet → unknown
  Watchlist → size
  cellOf() compact#0 → volume | open
  cellOf() price#0 → mark
  columnsFor() → add#0:id
  in that time: #. → interestPrice
  match → unknown
  of its 24h range, # to → low
  onFocus=<div → target
  onPointerOver=<div → target
  onScroll=<div → min#0:length
  t be checked yet#None of # markets matches # now# thisall ## → each
  title=# # bitcoin #. It moved # itself.# behind ahead of → pct·2 | abs#0:strength
  title=Contracts open since #: #. ## The price in that time isn’t k → interest
  to # → high
  v=# # every #. A year at this rate, not compounded.# Shorts pa → funding
  v=Contracts open since #: #. ## The price in that time isn’t k → interest
  · # unknown → unknown
  …of match · # unknown# → sign
ui/desk/parts/Shared.tsx
  # # at # → entry
  .leverage → leverage | min·3
  =blocked → size
  =change → div·half-up ×2 | sub#0:now ×2 | sub#1:entry ×2 | sub#0:entry ×2 | sub#1:now ×2 | div#1:entry ×2
  =equity → equity ×2
  =loss → ownIfStop | ifStop
  =now → mark ×2
  =risk → round·0·floor ×2 | round#0:div·floor ×2 | div#0:equity ×2
  =step → mark
  At # · after fees# → ifStop | loss
  Entry → size ×3
  Mark at share → mark
  None shown → target
  None → target
  Now · trade since entry → now ×2 | change ×2
  Order size → size ×2
  SL / TP → stop.price | stop ×2
  Since → since.added ×2
  Take() useState#0 → stop | target
  TakeTheirs() dollars#0 → words
  TakeTheirs() → stop.part | stop ×2
  Whole position at ## → ifStop
  Your trade → size
  added → since.closed ×2
  at most at least# → worst
  at → entry ×2 | result ×2
  at# → exit
  className=<span → result | ifStop
  covers only → part.covers | stop.part | stop
  disabled=<button → size
  of → stop.part | stop
  onFocus=Trade link → target
  record() → size | entry | trigger ×2 | mark
  step=<Field → entry
  …This reverses your position. → ownIfStop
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
ui/desk/parts/StopClears.tsx
  to # → stop
ui/desk/parts/StopKeys.tsx
  =at → toStep#0:breakEven | toStep#1:breakEven
  =current → size | row.size
  =el → target
  =from → mark
  =more → price
  =next → toStep·half-up | toStep#0:raw
  =onSide → mark
  =raw → price ×2
  =status → problem | breakEven ×2 | less
  =still → trigger
  If hit , from now → stop | after
  Stop → price
  useStopKeys() useEffect#0 → add#0:one
ui/desk/parts/TargetRows.tsx
  # at take profit ### · from now → makes
  # at take profit → size
  =left → left
  at take profit # → at
  className=<span → makes
ui/desk/parts/Ticket.tsx
   + Take profit + Add take profit Post only − Ladder + Ladder → spread | value
   Equity Est. after fees of at worst entry at entry opened at → value
   of equity % of available as order value · Max with leverage → free
  # # # · ## from the fill now# waits for a fill#With a ## → fits
  .availableAfter → freeAfter
  .by → trail.by
  .exactAfterFree → after.free | after
  .leverage → leverage
  .near → mark ×4
  .sizeStep → sizeStep
  .sized → size
  .width → max·0 | max#1:min·100 | min#1:freeAfter | min#1:max·0.00001 | max#1:before.equity | max#1:before
  =at → last | mark
  =booked → heard.limit
  =carryOut → amount | stop | div·half-up
  =does → words
  =equity → a.equity
  =fresh → after
  =ifStop → ownIfStop
  =ifTarget → makes ×2
  =linkKey → size | price | worst | ifStop | ifTarget | ownIfStop | ownIfTarget | aheadIfStop | aheadIfTarget | liquidation | effect | average
  =loss → makes
  =more → lev
  =none → stop
  =of → noBetter#0:mul·floor | mul#0:equity | mul#1:share
  =own → ownIfStop
  =part → stops
  =safeOn → p.safeMoney
  =safeOrBillsUnread → p.safeMoney
  =safeSetting → p.safeMoney
  =safeTargetVal → target
  =sizingPx → draft.price | worst | price ×2 | mark ×2
  =smaller → size | value | nearest#0:size.amount | nearest#0:size | nearest#0:value
  =step → mark
  =studyLeverage → leverage
  =usual → price ×2
  Added risk · after fees → ownIfStop
  After reserve → after.free | after
  Available after → freeAfter
  Available now# → before.free | before
  Available → free
  Buy Sell → size
  Distance → pct·1 | room
  Entry → entry
  Equity# → equityAfter
  Est. round trip → cost
  Kept for waiting sales purchases already → shares
  Liq.# → liquidation.after | liquidation
  Liquidation · → pct·1 | room | liquidation
  Liquidation → liquidation
  Long Short × → size
  Long Short → leverage
  Margin · fee on fill Margin + fee Est. fee → margin ×2
  Margin → margin ×2
  Mark → mark ×2
  None at size No open position → borrowed
  None at size → room | trigger
  Now → before.free | before
  OrderTicket() useEffect#0 → stops ×2
  Spread# → inAndOut.spread
  Take profit .set → targetTo
  Take profit → trigger
  Trades in steps of# → sizeStep
  Use → fits
  Waiting orders at × → waits
  Waiting orders at# → leverage
  Worst price → worst
  a fill#With a ## Use Sign in to trade Review · Market closed → open
  anchor=<StopHistory → price
  at entry# → price
  at worst entry at entry → makes ×2 | price | limit ×2 | limit.makes
  at worst entry# → worst
  at → trigger | price ×2
  at=<LossLine → stopValue
  change=Take profit price → targetTo
  className=<span → ownIfStop
  cost=<LossLine → abs#0:loss
  disabled=Maximum order with leverage, after fees % of available as or → free
  hidden=<div → borrowed
  mark=<SpreadField → quote.mark
  name=<Pair → size
  name=· Public view → borrowed
  near=<TargetRow → mark
  of equity → of
  of=<Cash → fee
  onChange=<input → target.value | target ×4
  onChange=<select → target.value | target
  onClick=<button → safeBase | fits
  onClick=Maximum order with leverage, after fees % of available as or → div·half-up
  onPointerEnter=Close a part of the trade at each price → near
  opened at# → limit.price | limit
  orders · average → average
  says=<Cash → fee
  size=<LossLine → size
  size=<SpreadField → size
  step=Close Risk $ Size → sizeStep
  takeUsual() stopTo#0 → price
  value=<SpreadField → spread
  · Both fees# → inAndOut.fees
  · Slippage# → inAndOut.slippage
  …Now Liq. No liq. at this size Equity → value | ownIfStop | margin | shares | waits | spread | worst | freeAfter | before.equity | before
  …Use → issue | warning | safeBase | stopValue | x
  …of → covers
  …opened at → ifStop | near | ifTarget
ui/desk/parts/TrailField.tsx
  #. The exchange moves it. → x
  value=# distance# → away
  value=Distance in → by
ui/desk/parts/UnitPick.tsx
  =el → target
  keys() move#0 → min#0:last | max·0
ui/desk/parts/UsualStop.tsx
  , your usual → pct·1 | away
  .ahead → ownIfStop
  =loses → ownIfStop
  =onItsWay → filled ×2
  lose keep → noBetter#0:loses
  …, your usual → price
ui/desk/parts/Views.tsx
  rows=<Activity → min·48 | min#1:max·12
ui/desk/parts/busiest.ts
  useBusiest() Number#0 → volume24h ×2
  useBusiest() filter#0 → open | volume24h
ui/desk/parts/cost.ts
  .amount → size
  =complete → size ×4 | price ×2 | value | fee | sub#0:mul·half-up | mul#0:price | mul#1:size | sub#1:value
  =spread → sub#0:value ×2 | sub#1:value ×2
  inAndOut() → inAndOut.total | add#0:spread | add#0:fee | add#1:fee
ui/desk/parts/flow-tools.ts
  .buy → buy
  .high → hit.price | high
  .length → each
  .low → hit.price | low
  .move → div·half-up | sub#0:price | sub#1:price | div#1:price
  .net → sub#0:buys | sub#1:sells
  .price → price
  .sell → sell
  .spread → sub#0:ask | sub#1:bid
  .top → max#0:allBids | max#1:allAsks
  .total → buy | sell | unknown
  .unknown → unknown
  .worth → mul·half-up | mul#0:price | mul#1:size
  = → worth | size
  =ask → price
  =awayFrom → sub#0:mid | sub#1:price | sub#0:price | sub#1:mid
  =bid → price
  =buys → buy
  =each → one
  =index → price ×2
  =mid → mul·half-up | add#0:bid | add#1:ask | mul#1:HALF
  =reach → min#0:price | min#1:price
  =s → max·0
  =sells → sell
  =sum → buy | sell
  =total → add#0:total | add#1:worth
  =width → toStep·ceil | toStep#0:div·ceil | add#0:price ×2 | add#1:tick | toStep#1:tick
  =worth → mul·half-up | mul#0:price | mul#1:size | worth ×2
  barsOf() many#0 → each
  barsOf() → max·1 | max#1:room
  curveOf() → total ×2
  grow() slice#1 → max#0:MOST | max#1:length
  largestOf() → worth
  lasting() → max·1
  volumeAtPrice() → low | high
ui/desk/parts/own-here.tsx
  , of # → size
  =at → toStep#0:price | toStep#1:step | plain#0:price
  =left → sub#0:size | sub#1:filled | filled.remaining | filled
  =partly → filled ×2
  Change order → price
  Your # orders here# → size
  at # → price
ui/desk/parts/plan.ts
  .amount → max#1:minValue | div·floor | div#0:sizeValue
  .countTo → max#0:fewest | min#0:most | min#1:n
  .keptMore → stop | target
  .limit → limit ×2 | heard.limit
  .most → size | div·floor | div#0:mul·floor | mul#0:free | div#1:mark
  .set → leverage
  .share → div·half-up | div#0:sizeValue | share
  =at → mark
  =bandWaits → from ×2
  =bare → next.wallet
  =beginFrom → from
  =beginTo → to
  =best → bid ×2 | ask ×2
  =beyond → mark
  =blocked → closed
  =canSpread → borrowed
  =coins → size
  =current → limit
  =fits → fits
  =from → from
  =held → beside
  =mark → mark
  =meets → ask | bid
  =most → value
  =oldStop → trigger | stop.trigger | stop
  =other → ask | bid
  =part → size | mark | sizeStep
  =past → mark
  =reduceTo → size ×2 | limit | from | to
  =reducing → beside
  =ref → near | price
  =reference → far
  =sentWith → mul·floor | mul#0:size.amount | mul#0:size | mul#1:mark
  =setPct → noBetter#0:most
  =setting → value
  =shifted → toStep·half-up | toStep#0:v
  =sizeStep → sizeStep
  =start → toStep#0:best
  =takeOver → add#0:limit | limit ×4 | limit.price ×2
  =taken → limit
  =targetValue → trigger
  =theirTrail → stop
  =times → mul·half-up | mul#0:a | mul#1:b
  =to → to
  =usual → equity
  =waits0 → buy | price ×2
  Size · At least # → sizeStep
  Size · Use steps of# → sizeStep
  Your position is only # → size
  orderValue() sizeTo#0 → noBetter#0:mul·floor | mul#0:free | mul#1:share
  suggested() → max#0:least | min#1:round·0·floor
  typeSize() orderValue#0 → div·floor | div#0:pct
  typeSize() sizeTo#0 → noBetter#0:mul·floor | mul#0:equity | mul#1:div·floor
  usePlan() beginWith#0 → leverage
  usePlan() useFeed#0 → rest
  usePlan() useLayoutEffect#1 → limit
  usePlan() useState#0 → size | begunWith | leverage | limit | stop | target | from | to | spread
ui/desk/parts/portfolio-risk-sums.ts
  .ahead → neg#0:cost | stops
  .amount → size
  .bare → mul·ceil ×2 | mul#0:bare | mul#1:mark ×2 | mul#0:fired.left | abs#0:value
  .change → change | worst
  .count → bare
  .gross → add#0:long | add#1:short
  .move → move
  .net → sub#0:long | sub#1:short
  .toStop → abs#0:away
  .uncounted → profit
  .value → value
  .worst → worst
  =at → trigger | price
  =away → div·half-up | sub#0:at | sub#1:mark | div#1:mark
  =bare → add#0:bare | add#1:bare
  =case_ → value
  =long → add#0:long | add#1:value
  =markOf → mark
  =priced → mark
  =short → add#0:short | add#1:value
  =value → abs#0:value | add#0:value | add#1:mul·half-up | mul#0:left | mul#1:at
  byDanger() cmp#0 → p.room | abs#0:p.value
  byDanger() cmp#1 → p.room | abs#0:p.value
ui/desk/parts/scan-matches.ts
  .since → interest
  =slots → min#0:length | min#1:length
  charts .now → unknown
ui/desk/parts/scan-watch.ts
  =asks → than
  =coverage → unknown
  =watchOf → ask
  arrivals() → add#0:id
  scope() stringify#0 → research.from
  useWatchedScans() → value
ui/desk/parts/scanner-feed.ts
  .watch → add#0:f
  =tick → value | quotes.value
  alike() every#0 → value
  alike() → value ×3
  rsisOf() → value
ui/desk/parts/scanner-rules.ts
  () set#1 → places.size
  () → told ×2 | mark | from
  .at → from
  .busy → volume
  .price → mark
  = → mark
  =far → max·0
  =held → places.size | change
  =mark → mark ×3 | places.size
  =n → v
  =one → told
  =stands → out
  =then → mark
  =told → openInterest
  =valueOf → v
ui/desk/parts/scans.ts
  .edit → add#0:p
  .funding → funding
  .interest → interest
  .open → open
  .show → btc4h | toFixed·2 | strength | toFixed·1 | day | pct·1 | funding | open | interest
  =near → than ×2 | toFixed·2
  settled() → add#0:key ×2
ui/desk/parts/shared-link.ts
  =recordOf → shared
ui/desk/parts/tape-from.ts
  =rows → value
  =same → from
  =worth → mul·floor | mul#0:price | mul#1:size
ui/desk/past/Past.tsx
  =at → target
  Result → result | free
  className=<b → result
  onChange=Candles a second → target.value | target
  onChange=How far one step goes → target.value | target
ui/desk/past/Switch.tsx
  =wants → open
  from=< → from
  key=< → from ×3
ui/desk/past/account.ts
  () String#0 → div#1:leverage
  () fill#2 → size ×2 | add#0:size | add#1:size | min#0:size | min#1:size
  () guard#1 → sub#0:size ×2 | sub#1:before ×2 | size
  () guard#2 → stopPrice | stop
  () guard#3 → targetPrice | target
  () isZero#0 → abs#0:result
  () moved#1 → size
  () moved#2 → entry
  () reduce#0 → add#0:sum ×2
  () → cash ×3 | entry ×2 | div·ceil | div#0:mul·ceil | mul#0:size | add#0:cash | add#1:profit | sub#0:equity ×2 | sub#1:used | made ×2 | fees ×2 | size ×2 | most | leverage ×2 | add#0:id | sub#1:START
  .brings → sub#0:profit | sub#1:took
  .entry → entry
  .entryPrice → entry
  .fees → sub#1:fees
  .leverage → leverage ×4 | min·10 | min#1:maxLeverage
  .markPrice → symbol
  .price → price ×2
  .result → sub#0:made | sub#1:fees
  .size → size | most
  .stop → stopPrice
  .stopPrice → stopPrice
  .target → targetPrice
  .targetPrice → targetPrice
  =all → add#0:size | add#1:left
  =at → div·ceil | sub#0:value | sub#1:others | div#1:mul·floor | mul#0:size ×2 | sub#1:keep | div·floor | add#0:value | add#1:others | div#1:mul·ceil | add#1:keep
  =at_ → entry
  =before → size ×2
  =better → price ×3
  =bps → maker | taker
  =cash → cash | sub#0:cash | sub#1:took | add#0:cash | add#1:profit
  =closing → min#0:size | min#1:size
  =entry → div·half-up | add#0:mul·half-up | mul#0:size | mul#1:entry | add#1:mul·half-up | mul#0:left | mul#1:price | div#1:all
  =fee → toStep#0:div·half-up | div#0:mul·half-up | mul#0:value | mul#1:bps
  =fees → add#0:fees ×2 | add#1:paid
  =jumped → price ×2
  =keeps → div·ceil
  =left → sub#0:size | sub#1:closing
  =leverage → leverage ×4
  =lot → lot
  =made → add#0:made | add#1:profit
  =mine → triggerPrice
  =most → max#0:most | max#1:all
  =one → triggerPrice ×3
  =others → cash | add#0:others | sub#1:mul·ceil | mul#0:mul·ceil | mul#0:size
  =paid → sub#0:took
  =price → price
  =profit → entry
  =share → toStep·floor | toStep#0:div·half-up | div#0:mul·half-up | mul#0:took | mul#1:part | div#1:size
  =size → sub#0:size | sub#1:closing | min#0:size ×2 | min#1:size ×2 | size ×3 | max#0:lot | max#1:toStep·floor | toStep#0:mul·floor | mul#0:size | mul#1:share | toStep#1:lot
  =stop → triggerPrice ×3
  =took → mul·half-up | mul#0:size | mul#1:price | maker | costs
  =trigger → triggerPrice
  =value → mul·half-up | mul#0:size | mul#1:entry
  stop → stopPrice
  target → targetPrice
ui/desk/past/past-plug.ts
  () → add#0:hear
  .after → liquidationPrice
  .before → liquidationPrice
  .candles → add#0:id | id
  .change24h → div·half-up | sub#0:mark | sub#1:from | div#1:from
  .equity → equity
  .free → free ×2
  .inTrading → equity
  .leverage → round#0:leverage
  .lot → sizeStep
  .lotSize → sizeStep
  .makerFeeBps → maker
  .marginUsed → used ×2
  .openProfit → profit ×2
  .send → by
  .size → size
  .startCash → cash
  .startEquity → equity
  .takerFeeBps → taker
  .volume24h → toFixed·0
  .watch → add#0:hear ×2
  =far → toStep·floor | toStep#0:low
  =low → mul·floor | mul#0:value.mark | mul#0:value
  =mark → id
  =mine → value
  =price → id ×2
  =rate → hundredths·half-up | hundredths#0:div·half-up | div#0:mul·half-up | mul#0:fee | div#1:mul·half-up | mul#0:size | mul#1:at
  =steps → value
  =stop → stop.trigger | stop
  =traded → value | volume24h ×3
  =value → value
  =valueOf → value
ui/desk/past/run.ts
  # real trades open → value
  =whose → value ×2
  useRealTrade() → value
ui/desk/past/tape.ts
  () closes#1 → finest
  () fill#1 → finest
  () strip#1 → finest
  () take#1 → finest
  () → finest ×3 | add#0:hear | max#0:wanted
  =fine → finest
  =mine → finest
  =one → finest
  =rows → finest
  =until → min#0:to ×2 | min#1:now | min#1:finest
  =v → add#0:v | add#1:v
ui/desk/protection.ts
  .full → size
  .less → sub#0:was | sub#1:result ×3 | sub#0:previous | sub#0:makes
  .status → sub#0:size ×2 | sub#1:size ×2 | size | plain#0:trigger
  .trigger → trigger ×4
  .uncovered → size | sub#0:size | sub#1:covers
  =active → near
  =allAt → add#0:trigger ×2 | add#0:covers | size
  =covers → add#0:covers
  =inTime → trigger
  =lost → mul·half-up | sub#0:stop | sub#1:price | sub#0:price | sub#1:stop
  =near → room ×2
  =noTarget → plain#0:targetFired.left
  =sum → add#0:sum | add#1:lost
  =trigger → trigger ×2
  lessAtStop() besideReview#1 → stop.result | stop
  lessAtStop() → ifStop
  movable() → trigger | stop.trigger | stop
  of # → size
  sameReduction() cmp#0 → size ×2
  sameReduction() cmp#1 → size | mul·floor | mul#0:size
  sameReduction() → effect ×2
ui/desk/slippage.tsx
   of an order or a close unfilled. Stop losses keep their own → most ×2 | most.close
  , market closes #. → close.slip | most
  .close → most | close.slip
  .open → open ×2 | most.open | most | open.slip
  .range → mul·floor | mul#0:most
  =inPercent → mul·floor | mul#0:share
  =most → most
  =now → slippage ×2
  =read → most
  =wrong → open
  Limit # → most
  Market orders → open | most.open | most
  Max slippage → slippage
  Max slippage: market orders #, market closes → open.slip | open | most.open | most
  set=<Limits → slippage
  · Market closes → most
ui/desk/waits/cards.tsx
  # with a line at ### now# → mark | price
  # · # SL PnL# est. from nowAt # # · est. · from nowAt ## → loss
  =foot → min#0:o | min#1:c
  =line → price
  =loss → makes
  =now → mark
  =out → effect ×2
  =source → leaving
  =top → max#0:o | max#1:c
  =waitSide → ask
  At # ## → exits.stop
  At take profit# → exits.target
  Closes Size → size
  Does() → size | value | ownIfStop | exits.stop ×2 | ownAt.stop | ownIfTarget | exits.target ×2 | ownAt.target | fee
  Fee → fee
  First stop loss → exits.stop
  First take profit → exits.target
  Not answered yet, your account is still being read. → ahead ×2
  Result → earns.amount
  This order · SL# → ownAt.stop
  This order · SL### · worst entry · est. → ownIfStop
  This order · TP# · est. → ownAt.target
  This order · TP# · est.# → ownIfTarget
  Value → value
  WalkFix() shrinkButton#1 → share
  WalkFix() tightenButton#1 → fixLoss
  WalkFix() → ready
  className=<b → earns.amount | ownIfStop | ownIfTarget
  draft=<Does → ask
  height=<rect → max·1
  with a line at # → price
  …As soon as it happens At the trigger → says | price | undefined | effect
ui/desk/waits/index.tsx
  =all → waits
ui/desk/waits/row.tsx
  =drop → waits ×2
  =out → does.effect ×2
  =unread → does.effect
  Change its price → when.price
  Now it brings → earns.amount
  Ready → happened.price | does.size
  Tell me → earns.amount
  className=<b → earns.amount
  className=<span → earns.amount
ui/desk/wishes.ts
  =NAMES → short
  =SCANS → raw
  =THINGS → raw
  =TIME → raw
  =title → short
  panel() to#0 → add#0:kind
  rules() Number#0 → than
ui/door/about.tsx
  =was → about
  About() useEffect#0 → about
  About() useState#0 → here
  onChange=<select → currentTarget.value
  onChange=legal name → currentTarget.value
ui/door/back-in.tsx
  We emailed → told
  after # → waits
  onChange=<input → currentTarget.value
  onChange=<textarea → currentTarget.value
ui/door/digits.tsx
  =next → currentTarget.value
ui/door/parts.tsx
  .give → result ×2
  onChange=password → currentTarget.value
ui/door/steps.tsx
  Signed in with restrictions → out
  onChange=<input → currentTarget.value
  onChange=username → currentTarget.value
ui/door/typed.ts
  forgetTyped() → about
ui/first/before.tsx
  =marginOf → add#0:margin
  =valueOf → abs#0:value
  =wide → dollars·0 | everything
  Free margin .value → free
  Position size · Unrealized PnL Trading account → value ×2 | result
  Row() cash#0 → result
  Total → marginUsed | openProfit
  Trading equity .value → equity
  about=<Row → leverage
  className=<span → openProfit
ui/first/book.tsx
  .asked → value | move
  .change → add#0:change
  .top → change
  =amount → change
  =answer → result
  =bare → value ×2
  =began → value
  =by → mul·half-up
  =copied → made
  =detail → opens.to
  =different → there | here
  =ideas → change | mark
  =line → traderChangeBeforeFunding
  =list → left | others | elsewhere ×2
  =made → made ×2
  =mark → mark | abs#0:n
  =move → toFixed·10 | move
  =none → value
  =own → mark
  =peak → max·1
  =points → change
  =project → change
  =put → value
  =row → result
  =shared → borrowed
  =slide → max#1:min·20 | round#0:left
  =then → add#0:total | add#1:change
  =there → value
  =total → everything
  =urgent → room ×2
  About in vaults and staking stays on Hyperliquid. → others
  About → elsewhere
  Closing half would leave you → many·32 | sub#0:size | sub#1:size
  Finding() cash#0 → abs#0:parts.coins | abs#0:result
  Finding() priced#1 → price | mark
  Finding() → leverage ×2
  Liquidation is about → pct·1 | room
  Only # of → covered
  Other accounts (# → others
  P&amp;L at that price → profit
  ReadLine() cash#0 → then
  When it was read: → there
  at# → at | price
  className=<b → change | profit ×2 | result
  className=<span → change
  from now → abs#0:change
  has a # at ## → at ×3
  held in coins, the account changes by → change
  ld have Value of your copy Account value Everything you have → change | total
  on Hyperliquid · → here
  onKeyDown=Move every price Move → min·20
  rises falls → abs#0:amount
  trades → made
  value=Price change in percent → abs#0:distance
  …About in vaults and staking stays on Hyperliquid. → left
  …Can I walk away? Open the chart Open the desk on ↗ → entry | profit
  …If every price If it → size
ui/first/doors.tsx
  =broke → everything
  =falls → pct·0 | STOP_DISTANCE
  =mark → value.mark | value
  Add money Buy Bitcoin → mark
ui/first/entry.ts
  .k → room
  =account → everything | inTrading
  =amount → value
  =available → next.wallet
  =copied → value ×4
  =held → stands
  =holdings → onItsWay
  =leave → made
  =proposed → mul·floor | mul#0:total
  =ready → value
  =returning → made ×2
  =stamp → made
  riskDollars() → noBetter#0:proposed | round·0·half-up | round#0:proposed
ui/first/history.tsx
  .path → toFixed·2 ×2
  =index → high | min#1:selected
  =instant → left | max·1 | max#1:width
  =lo → min#0:lo | min#1:v
  =number → dollars·2 | v
  =x → max·1
  onKeyDown=Account value on Hyperliquid. → max·0
  …Peak → dollars·0 ×3 | hi | lo
ui/first/parts.ts
  =change → add#0:trades | add#1:coins | add#2:byIdeas
ui/first/percent.tsx
  .width → max·1 | max#1:length
  =text → target.value | target
  onFocus=<input → target
  onPointerMove=Drag sideways or type a percentage → value
  put() change#0 → max#0:min | min#0:max
ui/first/reading.tsx
  =stamp → made
  useCopiedAt() → made
ui/first/risk.tsx
  .picked → picked
  .price → entry ×2
  =before → liquidation ×2
  =can → size | stop
  =fraction → mul·half-up
  =level → mul·half-up | mul#0:mark | sub#1:fraction | add#1:fraction | toStep·half-up | toStep#0:v
  =mark → value.mark | value | mark
  =move → max·0.2 | max#1:min·7
  =picked → picked
  =shown → round·1·half-up | round#0:div·half-up | div#0:mul·half-up | sub#0:exact | sub#1:mark | div#1:mark
  =start → value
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
  says=<Finger → change
  …Drag the line → stop
  …Mark → many·10 | size
  …Reading prices… → mark | value.change24h | value
ui/first/scenario.tsx
  .amount → add#0:amount | add#1:left | add#1:amount
  .change → add#0:change | add#1:change
  .move → move
  .price → mark | mul·half-up | mul#0:price | add#1:factor | price
  .profit → profit
  .value → add#0:value ×2 | add#1:change | sub#1:cash | add#0:held | add#1:coins | sub#1:got | cents | value
  =cents → byIdeas
  =change → change | mul·half-up | mul#0:value | mul#1:factor
  =deltas → sub#0:profit
  =factor → toFixed·12
  =got → add#0:held | add#1:coins | nearest#0:cash
  =had → profit
  =held → cents
  =move → move
  =none → amount
  =ofOrders → add#1:change
  =open → value.openProfit | value
  =own → result.dollars | result
  =places → each | onItsWay | value
  =proceeds → add#0:trades | add#1:cash
  =profit → nearest#0:open | add#1:trades | sub#1:ofOrders ×2
  =profits → profit
  =rounded → add#1:c
  =roundedCoins → change
  =there → value ×2 | each
  =total → nearest#0:stands | add#1:change ×2 | add#0:stands
  =values → value ×2 | add#0:value ×2 | add#1:proceeds | add#1:byIdeas
  =waits → value ×2
  At worst → answer.worst
  Coins → parts.coins
  Ideas and copies → parts.byIdeas
  Opened() cash#0 → change
  PriceTotal() cash#0 → total
  The open wallet would have Projected account value → parts.change
  Trades → parts.trades
  at # → price
  cashThere() cash#0 → add#0:own | add#1:borrowed
  className=<b → change | parts.byIdeas | answer.worst
  className=<span → parts.change
  falls rises# → toFixed·10
  forecast() forEach#0 → change | value
  forecast() hasApart#0 → value
  forecast() hereOf#0 → value
  forecast() set#1 → add#1:trades | add#2:got | add#1:byIdeas
ui/first/trade-risks.tsx
  # asks for a refund → by
  # asks to give → by
  %, you lose → abs#0:change
  .change → change ×2
  .part → sale
  =above → there
  =calm → size | value
  =forecast → result
  =plan → value
  =unsure → size
  Change from now If falls rises % · → change
  Liquidation# → pct·1 | room
  Refund of # not sent yet → amount
  Unknown − + % → change
  asks for # → amount
  covers # → size
  de Updating risk… items to review 1 item to review Open risk → parts.trades
  order that waits Not counted Fills → change
  percent=<Comparison → percent
  updating=<Comparison → ready
  useTradeNeeds() → value
  · Worst change# → answer.worst
  …% against each trade → size
ui/first/welcome.tsx
  =others → others
  =paste → current.value ×2
  =said → ahead
  =v → current.value | target.value | target
  Your money → everything
  onClick=<button → open
ui/first/with-stop.tsx
  Your account is open, with # in simulated funds. → free
  Your account is open, with # to trade. → free
ui/follow/chart.tsx
  .b → bitcoin
  .t → from
  .v → dollars
  : # would have become → money
  =all → worth
  =biggest → max·1e-9
  =days → from
  =ends → between.least | between.most
  =fall → max#0:peak | max#1:v
  =high → max·1
  =keys → max·0
  =p → worth
  =px → left
  =raw → max·1 | max#1:most
  =slim → max·1 | max#1:max·1 | max#1:all.length
  =strip → max·26 | max#1:min·64
  =t → from ×3
  =tall → max·0.75 | abs#0:v
  =trace → from
  =x → from | max·1 | max#1:from
  Bitcoin → bitcoin
  Worth() count#0 → round#0:v
  Worth() dollars#0 → money
  Worth() fillRect#3 → max·2
  Worth() lineTo#1 → round#0:base
  Worth() moveTo#1 → round#0:base
  You → dollars
  Your money from # to → from
ui/follow/copy-state.ts
  .stop → stop
  .takeBack → stop
  .words → says
ui/follow/copy-words.ts
  # would have become → money
  .amount → cut#0:amount
  .lit → total | abs#0:total
  .name → size ×2
  .reasons → amount
  .rest → sub#0:amount | cut#0:amount
  =amount → add#0:amount | add#1:cent
  =apart → sub#0:byCopy | sub#1:byPage | add#1:amount | sub#0:apart | sub#1:cent
  =bare → stop
  =by → sub#0:byCopy | sub#1:byPage
  =cut → noLess#0:of | noBetter#0:of
  =total → made.total | made
  =traded → size
  At a loss of *#*, copying stops permanen → mul·ceil | mul#0:money | mul#1:mostLoss
  Every order has a stop loss *# away*. → stop
  From # up to → from
  Only # → orders.closed
  Stop loss # away → stop
  Stop loss # → stop.at ×2 | stop ×2
  Trader activity can’t be read since # → upTo
  Your balance is # → abs#0:by
  at # → price ×2
  inCents() cmp#0 → rest
  inCents() cmp#1 → rest
  inCents() → cut#0:byPage | cut#0:byCopy | amount
  on #. → terms.money ×2
  ositions together never cost more than *#*, even if the trader use → money
  oss can increase losses up to the full *#* allocation. → money
  price in their markets moved by up to *# in one hour* ( → part
  since # → began
ui/follow/copy.tsx
  .worth → left
  =b → value ×2
  Beside() apartBy#0 → byPage
  Beside() apartBy#1 → byCopy
  Beside() dollars#0 → amount
  Beside() → value
  Copy settings → says
  Estimate → byPage
  Offer() map#0 → says
  Open positions can’t be read right now. Some may be open. → theirs
  Wallet approvals → terms.money
  Your copy → byCopy
  className=<dd → amount
  disabled=<button → waits ×9
  key=<button → says
ui/follow/index.tsx
  of=<Fit → unknown
ui/follow/parts.tsx
  #ch → max·2 | max#1:value.length | max#1:value
  , and → amount
  , at worst # → least
  .width → max·2 | max#1:percent ×2 | max·3
  : likely #, at worst → left
  =made → sub#0:left | sub#1:money
  =span → min·0
  =tones → gain
  =up → max·0
  Based on only #, so it may be luck. → orders.closed
  Begun on #: likely → from
  Costs() dollars#0 → least
  DrawnRows() → lot
  Facts() map#0 → value
  Known so far: → soFar
  Paid to INTAFACED → paid.app | paid.funding
  Paid to the exchange → paid.exchange
  Progress and elapsed time → percent
  Show all → lot
  Started : likely , at worst → from ×2
  Starts() dollars#0 → left | least
  Starts() shortDay#0 → from
  Stop loss → one
  Total volume → orders.dollars
  You can leave this page. The result will be here. → before | soFar.trades | soFar | terms.days
  Your orders → orders.sent
  aria-pressed=<button → size | stop
  aria-valuenow=Progress → percent
  className=<dd → sub#0:least | sub#1:money
  disabled=<button → away ×7
  from # → enough
  it is ( ) . That is . Based on only #, so it may be luck.# → says
  key=<button → says
  key=Begun on #: likely #, at worst ### → from
  of=<Elsewhere → elsewhere
  onBlur=<input → left
  onChange=<input → target.value | target
  onFocus=<input → target
  value=<input → value
ui/follow/phone.tsx
  of=<Lines → unknown
ui/follow/state.ts
  .money → noBetter#0:money
  ask() choose#0 → value
ui/follow/way.tsx
  Way() map#0 → says
  style=<li → range.least | from | range.most | to
  style=<s → nearest#0:range.least | nearest#1:range.most | from | to
  style=<u → range.least | range.most
ui/follow/words.ts
  # ago → hours
  # ended it on → sub#0:money | sub#1:mul·floor | mul#0:money | mul#1:mostLoss
  # may be luck. Your → orders.closed
  # missing. An address has → left
  # on your money → onYourMoney
  # on → trades
  # to → least ×2
  , a stop loss # away → stop
  , or # on your money. → onYourMoney ×2
  , since #, the price → from
  .amount → amount
  .known → gain | least
  .least → sub#0:least | sub#1:of
  .most → sub#0:most | sub#1:of
  .says → amount | percent | short
  .sure → gain
  .tone → short
  =after → seconds
  =all → from | to | range.least | range.most
  =at → add#0:at | add#1:amount
  =begins → sub#0:began | sub#1:money
  =costs → noLess#0:of
  =cut → round·1 | abs#0:of | mul#2:way | round#2:way | abs#0:part
  =dollars → noBetter#0:of
  =down → left | began
  =gainWords → least
  =gone → bears.worse
  =isLuck → least
  =isOne → least ×2 | most
  =isOpen → least | most
  =late → seconds
  =least → mul·floor | mul#0:money
  =made → sub#0:inBitcoin | sub#1:money
  =partWords → div·floor | sub#0:end | sub#1:of | div#1:of
  =percent → money· | signed
  =pulls → abs#0:amount ×3
  =rangeWords → least
  =rowTerms → money | days
  =s → noBetter#0:of | max·0
  =signed → neg#0:cut
  =size → noBetter#0:of
  =termsWords → money | days
  =toldWords → says | unknown
  =took → most
  =usedUp → began | add#0:began | add#1:amount
  =way → worse
  Bitcoin return .says → made
  Buy and hold .heed → inBitcoin | between.most
  Buy and hold .value → inBitcoin
  Closed trades .value → orders.closed
  Funding paid → funding
  Funding received → funding
  In their last #, since → orders
  It also covers both possible sizes of #, because the trader’s ac → guessed
  Max # per market. → money
  Max drawdown .value → neg#0:fall.deepest | neg#0:fall
  Some profit remains with # worse fills on average a → bears.worse
  Stop loss on every order, # from entry. → stop
  The profit disappears with # worse fills on average a → bears.worse
  The trader lost #, or → abs#0:made
  The trader made #, or → made
  Their trades, one to one Their result .says → begins
  Trader return .value → made
  Your # would have become → money
  Your loss limit of # → mostLoss
  Your result .to → sub#0:left | sub#1:money
  about # → max·1 | round#0:most
  at most # in each market → money
  days ended above # → money ×2
  days ended above #. → money
  later was # on average. → worse
  may be luck. Your # would have become → money
  on # since → markets
  positions together never cost more than #, even if the trader uses → money
  possibly # for a moment → neg#0:fall.atMost | neg#0:fall
  since # → from ×2
  some is left even at # worse → bears.worse
  stop # → stop
  the gain is gone at # worse → bears.worse
  to # → most ×3
  tookWords() ceil#0 → most
  tookWords() floor#0 → least
  up to # → most
  your # would have become → money
ui/from-wallet/acts.ts
  .cut → cut#0:p | cut#1:to
  .no → stop
  .raise → to
  =before → open
  =go → result
  =here → here
  =ready → stop
  =useWalletOrder → was
  useFuelPrice() → mark
ui/from-wallet/form.ts
  .amount → about | least | round·6·floor | round#0:div·floor | div#0:give | div#1:price | noBetter#0:mul·floor | mul#0:give | mul#1:price
  .far → sub#0:div·half-up | div#0:price | div#1:mark
  .prices → abs#0:n
  .proves → wallet
  .ready → wallet
  .setTimes → max·2 | min#0:most | min#1:n
  .together → mul·floor | mul#0:give
  =amount → onItsWay | add#0:n | add#1:amount | have
  =away → toStep·half-up | toStep#0:mul·half-up | mul#0:mark | mul#1:div·half-up
  =have → have
  =here → here ×2 | have
  =key → give
  =mark → mark
  =typed → round·floor | round#0:mul·floor | mul#0:have | mul#1:part
  useWalletHas() useKnown#0 → fromWallet.here
ui/from-wallet/glass.tsx
  .most → have
  .price → price
  =Orders → got
  =first → before
  =go → ask
  =own → have
  =part → round·floor | round#0:mul·floor | mul#0:have | mul#1:k
  =spare → needed ×2 | most
  =stepped → toStep·half-up | toStep#0:p
  Each time → each
  You get at least → least
  ifies that this wallet is yours. Free, and it moves nothing. → elsewhere
  ions. Nothing can be taken from it. Can’t be read right now. → says | each
  near=Stop price Limit price → mark
  of=<Before → before
  of=Number of orders → now.most
  off=<Hold → ready
  off=<Press → ready
  on=Distance from market → price
  onClick=<button → cut#0:x | cut#1:to
  under=Each order You pay You sell → gets
  value=Stop price Limit price → price
  …Check it Place it again anyway Check your wallet Hold to buy → waits
  …Check your wallet Hold to continue Hold to retry → says
ui/from-wallet/name.ts
  .amount → times.gives
  =does → gives ×2
  =sum → amount ×2 | many·8
  at # → price
  if it falls to # → price
ui/from-wallet/phone.tsx
  .amount → give
  =Times → each
  =first → before
  =own → have
  =spare → needed ×2 | most
  Est. received if triggered Est. received → gets
  From your wallet → says
  You get at least → least
  answer=<GoBar → gets
  b=<Line → got
  disabled=Once more → now.most
  far=Stop price Limit price → pct·1 | far
  have=Each order You pay You sell → have
  ions. Nothing can be taken from it. Can’t be read right now. → says | each
  mark=Stop price Limit price → mark
  of=<Before → before
  off=<GoBar → ready
  off=<Hold → ready
  on=<Chips → price
  onClick=<button → cut#0:x | cut#1:to
  press=<GoBar → ask
  red Check this one first From your wallet. Review, then hold → waits
  share=Each order You pay You sell → part
  surewallet .ask → ask
  text=Stop price Limit price → price
  value=Stop price Limit price → price
  – Asking – – → elsewhere
ui/from-wallet/words.ts
  # each → least
  # of → times.done ×2
  #, included → fee
  , # of → times.done
  . Each can take up to # from your wallet. → gives
  .amount → round·floor | round#0:amount | round#1:min·18 | give | noBetter#0:amount | round·4·floor | round#0:fuel | ask.give | ask | least | before | most ×2 | others.cut | others | needed ×2 | mul·floor | mul#0:times.gives | mul#1:times.done | got
  .asset → least
  .each → most
  =all → have
  =coins → gives
  =dollars → noLess#0:mul·ceil | mul#0:amount | mul#1:price
  =each → each
  =gives → gives ×2
  =nothing → got
  =plan → ask ×2
  =raises → raise ×2 | raise.to | gives
  =share → plain#0:mul·half-up | mul#0:x
  =to → others.cut | others
  =walletSays → amount
  =went → gives
  =zeros → amount ×2
  Est. received → about
  Market price, at most # worse → within
  Minimum received → least ×2
  Network fee → takes
  Paid → went
  Permission for ## → gives.amount | gives
  Received → got
  Total Order size Paid Up to → gives
  Total → gives
  Worst price for 1 # → ask
  Worst price for 1 ## → price
  You allow # trades, one → ask
  You have # → many·6 | amount
  about # → dollars | many·6 | amount | plain#0:round·ceil | round#0:amount | round#1:min·18
  agreesTo() → ask
  at # → price
  ells if the price drops too fast to get #, while the network has n → least
  from your wallet for at least # → least
  if it falls to # → price
  is at # or lower. Until then it → price
  rom your wallet once the price falls to #. → ask.price | ask
  stuckSays() short#0 → gives
  stuckSays() → stuck.needs
  trades, one #. Each can take up to → ask
ui/glass/activity-best.tsx
  .--fig → max·0 | max#1:x
  .--zero → toFixed·1
  .all → made
  .made → made | add#1:made | result
  .width → max·0.8 | abs#0:v
  =Each → of
  =X → max·1
  =all → result ×2
  =busy → booked
  =d → toFixed·1 ×3
  =exact → add#0:n | add#1:booked
  =find → max·0 | min#1:n
  =fits → max·1
  =groups → sum
  =hi → max·0
  =keys → max·0 | min#0:last | min#1:to
  =lo → min·0
  =lost → max·0 | result
  =more → add#1:made
  =n → max·1 ×2
  =one → min·132
  =own → min#0:length
  =picked → span.from ×2 | span.to
  =sales → sold
  =sold → made
  =start → soFar | booked
  =sums → sum
  =top → max·1 | abs#0:result
  =v → sum | result
  =vs → soFar | made | sum
  =won → max·0 | result ×2
  =zero → max·0
  Day by day. Enter shows what happened on it → cents
  Known subtotal · ## .## → pct·0 | winRate
  Lead() booked#0 → subtotal
  Lead() cash#0 → made
  One() cash#0 → result
  Outcomes() map#0 → made | add#1:booked
  Outcomes() withRest#1 → made
  Sources() groupedCents#1 → made
  The rest : → rest
  and # more## , #fees##open trades, fees# → more
  aria-valuetext=Day by day. Enter shows what happened on it → cents
  className=<b → cents
  className=<span → closed | funding | fees | result
  className=<strong → made
  k=<Few → max#0:won | max#1:lost
  of=<Each → averageWin | averageLoss | average
  sold, # → made
  …sold → face
ui/glass/activity-clock.ts
  .height → max·2
  .width → max·3
  .y → max·0 | min#1:y
  = → max#1:height
  =a → abs#0:v
  =beside → up | down
  =byTime → mid ×2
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
  ### more .says → others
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
  =on → span.from ×2 | span.to ×2
  =rest → others
  =right → round#0:to
  =s → round#0:min·1 | abs#0:v | result
  =said → result
  =sum → openProfit
  =t → from | to | left
  =thin → min·1
  =up → max#0:up | max#1:height
  =v → result ×3 | booked | made | profit
  =vs → result
  =wide → max#0:wide
  =won → max·1
  =x → max#0:edge | max#1:x | max·0 | min#0:x | min#1:room
  Few() inRoom#0 → made
  Still open, counts on the day it ends Still open → sum
  a-fig # → cents
  aria-label=#, #, ## Fee unknown → cents
  aria-label=<button → says
  className=<small → made
  className=<strong → cents
  inRoom() cash#0 → round·half-up | round#0:mul·half-up | mul#0:of | round#1:places
  inRoom() cash#2 → places
  nearly() cash#0 → round·0·half-up ×2 | round#0:of | round#0:mul·half-up | mul#0:of
  of=<Amount → cents ×2
  of=<Fits → of
  title=<button → says
  w=<Few → min#0:length | min#1:fits
ui/glass/activity-ink.ts
  =by → max#0:w | max#1:h
  =dots → round#0:n
  whenCoinsCome() → add#0:f
ui/glass/activity-list.tsx
  # at → a
  # fee → fee
  .from → span.from
  .text → target.value | target
  .to → span.to
  =a → value
  =daysOf → cents
  =dollars → usd | sum
  =down → max#0:opens
  =from → max·0 | max#0:first | max#1:from
  =headed → sum ×2 | comesTo ×2 | what
  =line → target
  =lineAt → min#1:max·0 | max·0
  =made → earned | made
  =open → open ×2
  =out → from | to
  =sum → comesTo
  =tall → max·0
  =to → min#0:end | min#1:to
  =wordsOf → size | plain#0:words | plain#0:more
  Show all → in | out
  className=<b → cents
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
  .entry → entry ×2
  .exit → exit | mark
  .left → max·0 | max#1:left | from
  .right → max·0
  .stop → stop ×2 | stop.trigger
  .t → from | to ×2
  =E → entry
  =O → exit
  =P → toFixed·1 ×2
  =S → stop
  =came → funding
  =end → to
  =entry → did ×2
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
  Entry price → entry
  Now Exit price → exit
  Path() → min#0:y | max#0:y
  Stop → stop
  Story() useMove#0 → move
  at # → price
  at → stop
  cost kept → amount
  cx=<circle → from | to
  d=<path → from ×3 | to ×2
  height=<rect → max·0 ×2 | max#1:y
  n=<Fact → plain#0:words
  of=<Did → effect
  sum=<Steps → result | profit
  usePath() useState#0 → max·0
  v=<Fact → sum | due | what ×2 | amount | neg#0:fee | effect | proof.value ×2
ui/glass/activity.tsx
  =days → value
  =fresh → ideas | booked
  =left → from ×2 | to ×2
  =rows → max·3 | min#0:WEEKS | min#1:weeks
  ActivityRoom() → value
  Trades and fees, # to today → from
ui/glass/apart.ts
  =freeSpot → from ×2 | to ×2
ui/glass/asked.tsx
  #:# You own → many·5 | amount | worth
  .enough → neg#0:v | mul·floor | mul#0:than
  .exact → exact
  .far → pct·1 | v
  .foot → before ×2
  .left → min#0:part
  .price → v
  .text → about | v | pct·2
  .title → made | than
  =before → everything
  =cut → money.cut
  =days → amount ×2
  =easy → plain#0:w
  =endsHere → to
  =far → max·1e-9 | abs#0:amount
  =gone → daily.away
  =h → abs#0:v
  =here → rest
  =inkOf → amount
  =leaves → rest
  =may → money.mayLeave
  =paid → fees
  =paidFor → rest
  =pays → rest
  =pool → abs#0:v ×2
  =right → enough
  =safe → safeMoney
  =source → leaving
  =v → amount
  =waiting → waits
  =waits → rest
  =when → closed
  =x → rest
  Lines() gets#0 → amount
  You made and lost # ## nothing less than a centYou are # # # .lines → each | made | rest
  Yours() cash#0 → cents
  Yours() many#0 → amount
  Yours() map#0 → many·5
  asked() → exact
  max(2px,#%) → abs#0:part ×2
  shortly() → told
  title=<span → amount
ui/glass/below.tsx
  .hidden → from
  =below → to
  =made → add#0:a | add#1:b
  more → made
ui/glass/came.ts
  =cents → nearest#0:sum
  =clear → to
  =fits → from
  =free → to | from
  =side → sum
  =whole → round·0·floor | round#0:cents
ui/glass/candles.tsx
  .d → abs#0:price
  .v → price
  .x → left
  =L → max·0
  =a → max·0 | min#0:bottom | min#1:from | max#0:o | max#1:c
  =at → max·0
  =big → toFixed·2 | toFixed·1 | toFixed·0 ×2
  =body → max#0:dot
  =by → max·1
  =count → min#0:want | min#1:length
  =current → min#0:now | max#0:now | price | min#0:a | min#1:z | max#0:px | min·1.5 | round·3 | round·4 ×5 | toFixed·2 | abs#0:move | mark
  =ends → min#0:ends
  =f → min·50
  =free → last
  =full → max·2
  =high → min·64
  =last → toFixed·8
  =leads → open | abs#0:price
  =marks → max·3
  =more → out ×2
  =most → max·1e-9
  =move → last ×2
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
ui/glass/cost-rows.ts
  # to ## .fee → fee
  # to ## .network → from ×2 | to ×2
  # to ## .takes → takes
  # to → from
  =all → to | from
  to # → to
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
  =current → price | max#0:px ×2 | min·1.5 | max#1:Z | max·3 | max·0 | round·4 ×3 | value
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
  =sorted → open | volume24h ×3
  trade trades → made
ui/glass/found.tsx
  # ###:# You own → worth
  # #, closed# .end → trade.result
  .note → leverage | plain#0:why | position.leverage | position.value | plain#0:note
  .title → plain#0:title
  =answer → open | sum
  =at → trigger | price | max·0 ×2 | min#1:i
  =disambig → thing.ask
  =disambigTitle → thing.ask
  =entries → open
  =lists → open
  =past → left ×2
  =press → max·0 | max·1 | max#1:length
  =tradeChoice → thing.ask
  =trades → value ×2
  =x → rest
  All of this trade deal → stop | position.stop
  Answers() useOnLayout#0 → open
  Fee → fee
  It brings → earns.amount
  Long Short → leverage
  Median daily move → pct·1 | usual
  Month → month
  Not known → cents
  Price now → price
  Size → many·6 | size
  Take profit at # → at
  The whole trade at its stop losses# → whole
  Trigger price → waitsFor
  Week → week
  What this can mean → face | cost
  Worth → value
  at # → at
  bare=<Makes → bare.stop | bare ×2 | bare.target
  className=<span → trade.result
  found() → add#0:id
  name=# ###:# You own → many·5 | amount
  name=<Pair → many·5 | amount | at ×2 | other ×2 | other.price | reach ×2 | reach.price | limit.price | limit
  name=Take profit at ## → at
  of=<Makes → makes ×2
  of=<Sign → sign
  sign=<Plain → sign
  starts() Number#0 → value
  t=<Pair → makes | bare.stop | bare | other.makes | other | reach.makes | reach | limit.makes | limit
  t=It brings → earns.amount
  t=Month → month
  t=Take profit at ## → makes | bare.target | bare
  t=The whole trade at its stop losses# → whole
  t=Week → week
  title=<DraftLook → plain#0:title
  title=<Plain → plain#0:title
  words=<Plain → plain#0:note
  …Finish the review first Price scenario → face
  …Nothing is sent yet. You see the review first. → plain#0:words | other.makes | other | reach.makes | reach | limit.makes | limit
  …Try again Download Not now → plain#0:title | plain#0:x | sum
ui/glass/gains.ts
  .move → move ×3 | change ×3
  =add → part
  gainsIn() → add#0:change ×4 | add#1:a ×2 | add#2:zero | add#1:zero | add#2:b ×2
ui/glass/ghost.ts
  () → room | last ×2
  =B → max#0:h | max#1:marksH
  =capH → max#0:h ×2 | max#1:min·640
  =inside → left
  =root → room
ui/glass/held-line.ts
  () → add#0:f
ui/glass/hero-ink.ts
  .amount → amount
  .out → out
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
  =run → move ×2 | change ×2
  =s → max·1 | round#0:k
  =under → abs#0:move ×2 | change
  =word → dollars·0 ×2 | v | change
  =y → change ×3 | move ×3
  besideOf() → max·0 | min#0:right
  drawLeft() dollars#0 → v
  drawLeft() sort#0 → abs#0:v ×2
  drawRight() X#0 → move ×3
  drawRight() dollars#0 → v
  drawRight() fillText#0 → dollars·0
  drawRight() steps#0 → far
  drawRight() steps#1 → far
  drawRight() steps#2 → max·2
  drawRight() y#0 → move
  drawRight() → stops
ui/glass/hero.tsx
   your trading account Value of your copy Everything you have → figure
  # before fees → pct·1 | toFixed·4 | move
  # before fees# → dollars·0 | change ×2
  # fills~~~ → price
  .change → change | move
  .move → min#0:REACH | price | move
  .stops → stops
  .v → result
  =at → move ×2 | abs#0:v
  =at_ → stop.trigger | stop | target.trigger | target | price
  =bareRows → move | abs#0:move
  =coins → amount
  =current → max·0.01 | max#1:max·1
  =dotY → answer.change | result | ahead.change | ahead | move
  =far → abs#0:mark | abs#0:move
  =has → value
  =i → ahead
  =leaning → abs#0:change ×2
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
  =right → value ×2
  =s → dollars·0 | whole | to | share | deposits | withdrawals | result | at_ | price ×2 | profit | change | at | sub#1:loss
  =stops → stop | target
  =t → max·0
  =then → total
  =total → value
  =v → trigger | mark | stop.trigger | stop | target.trigger | target | liquidation
  =waits → waits
  =whole_ → everything
  =xOf → max·0 | move
  At worst → dollars·0 | worst ×2
  Fees → fees
  Funding → funding
  Gain() cash#0 → did
  Gain() pct#0 → share
  Line() fillText#2 → mid
  Total() cash#0 → add#0:has | add#1:then
  Trades → trading
  near=<Told → max·1
  now → has
ui/glass/hold.tsx
  =holdMs → max#0:HOLD | round#0:duration
ui/glass/home-detail.tsx
  borrowed=<TradeCard → borrowed
ui/glass/home.tsx
  .flexGrow → max·0.0001
  =Have → many·5 ×3 | amount ×3 | price ×2 | day | v | change24h ×2 | change | value ×2
  =Trade → leverage | value | pct·1 | share ×2
  =a → openProfit
  =amount → add#0:open
  =at → result
  =beside → max#0:BESIDE | max#1:asideHigh
  =gone → size
  =happened → plain#0:words
  =k → borrowed.cents | borrowed
  =leaving → leaving
  =lengthOf → leverage | value
  =lines → onItsWay | amount
  =list → volume ×3 | abs#0:move ×2
  =made → value
  =open → account.openProfit
  =projected → result
  =said → value
  =sum → v
  =summed → add#0:a | add#1:b
  =then → cash
  =trades → value ×2
  =v → made
  =worth → value
  =x → onItsWay
  By you → price
  Cash() cash#0 → has ×2 | add#0:has | add#1:then
  Cash() → value
  Long Short ×, → pct·1 | share
  Long Short → leverage | value
  Offers() slice#1 → max·3
  Open positions Loading positions… Open positions → value
  Since you left, # ago# In the last 24 hours → each | made | pct·1 | share | rest
  Sum() cash#0 → result.profit | result | amount | made
  Traded most Moving most → volume | toFixed·1
  className=<span → result.profit | result | profit | share | brings | change
  closed → brings
  from=<Coming → from
  lever=<Then → leverage
  more=<Title → from | made
  of=<At → where
  of=<Sign → sign
  projected=<Track → price
  shareAt() → toFixed·1 | sum
  was=<Then → value
  …Unknown projected → profit
  …late → face
  …worth then → value
ui/glass/if-asked.ts
  useAskedMove() → current.ask
ui/glass/index.tsx
  .leave → part ×2 | room
  =gated → value ×2
  =who → value
  Glass() set#0 → part
  Glass() visit#0 → room
  leave=<ReplayRoom → room
ui/glass/lean.ts
  =e → min·1
  =lean → from ×2 | to
ui/glass/lens.tsx
  =watchStanding → add#0:f
  Ground() useLayoutEffect#0 → after ×2 | add#0:paint
ui/glass/line-reader.ts
  =watch → add#0:f
ui/glass/liquid.ts
  () addEventListener#1 → here ×2
  () drawArraysInstanced#3 → many
  () fit#1 → max·2
  () fit#2 → max·2
  () flow#1 → from ×2
  () packTint#1 → to
  () removeEventListener#1 → here ×2
  () set#0 → to ×2
  () uniform1f#1 → max·1
  () → high ×2 | closed | told | last | many | from ×2 | ahead ×3 | after | open ×2 | took ×5
  .elapsed → last
  =H → round#0:high
  =baseK → min#0:FINE | min#1:devicePixelRatio
  =busy → max#0:busy
  =data → panes.size
  =dt → min·100 | min#1:told
  =f → last
  =far → max·0 | max#1:min·1 | min#1:from
  =h → max·2
  =k → min#0:baseK | min#1:high
  =late → from
  =mid → took
  =px → min·1
  =speed → max·0 | max#1:min·1
  =turns → to | last
  =w → max·2
  =was → to
  sleepFor() → max·1 | max#1:min·1000 | max·0
ui/glass/loan-off.ts
  =leaves → amount
  =left → add#0:amount | add#1:rest
  takeOff() → leaves | amount
ui/glass/markets-beside.tsx
  =X → min·1 | min#1:max·0 | max#1:t
  =far → max·0.0005
  =hi → max·0.0005
  =lines → last ×2
  =near → far ×2
  =say → max#0:say | min#0:say | min#1:under
  =to → toFixed·1 ×2
  =x → left
  className=<g → last
  …now → places
ui/glass/markets-field.tsx
  # times as far as on a usu → toFixed·1
  .end → from ×2 | to ×2
  .volume → volume
  =Field → pct·1
  =X → abs#0:v
  =all → volume ×2
  =big → min·1.25 | min#1:max·0.86
  =boxes → to ×2 | from ×2
  =far → max·0.08 | abs#0:day
  =free → min#0:x ×3 | min#0:y
  =left → max·4
  =most → max·1 | max#1:volume
  =r → volume
  =top → max·3.2 | max·4 | min#1:at
  =x → min#1:x
  =y → max#0:high | min#0:low | min#1:y ×2
  aria-label=<button → closed
  closed=<NyMark → d.closed
  mes as far as on a usual day# No further than on a usual day → pct·1 | usual
  px,#px) → toFixed·1 ×2 | toFixed·0
  translate(#px, → toFixed·1 ×2 | toFixed·0
ui/glass/markets.tsx
   as usual#A calm day: none of # moves twice as far as usual# → pct·1 | middle
  # to → range.low
  .height → rest
  .left → toFixed·1
  .rest → rest ×2
  .up → up
  .usual → usual
  .volume → volume
  .watch → add#0:fn
  =at → max·0 | max#1:min·1
  =cell → toFixed·1 | pct·1 ×2 | pct·0 | top.below | usual | round#0:like | neg#0:carry | interest | volume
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
ui/glass/material.ts
  =f → min·60 | min#1:ms
  =far → max#0:far
  =x → min#0:i
ui/glass/money-bills.tsx
  # arrives ( → moveOffer.arrives
  =allShortfallInTrading → covered | outsideSafe ×2 | shortfall ×2
  =bills → value
  =configured → target ×2
  =form → amount
  =inTransitPos → inTransitToSafe ×2
  =less → billsTotal ×2
  =openSafeEdit → target | suggestedFromBills
  =pots → safeMoney
  =safeEnabled → safeMoney
  =safeLine → safeMoney
  =safeStatus → value
  =safeStatusState → safeMoney
  =saveError → safeMoney
  =saveSafe → safeMoney
  =saved → value
  =showTradingNote → covered | outsideSafe
  =tradingDollars → inTrading | equity
  BillAmount() cash#0 → amount
  Move → moveOffer.amount
  amount=<BillAmount → amount
  amount=<SafeFigure → target | shortfall ×2 | outsideCents | outsideSafe | inTransitToSafe
  arrives (# USDC fee). → moveOffer.fee
  billsNeed=<Pots → billsTotal
  onChange=<input → target.value ×2 | target ×2
  onClick=<button → safeMoney ×2
  target=<Pots → target
ui/glass/money-form.tsx
  # can go → most | may
  # liquidation moves to# → risk.before ×2 | risk ×4 | risk.after ×2
  # minutes → round#0:takes
  # on ## → plain#0:x | from
  # seconds → takes
  #, frozen → most | may
  #ch → max·1 | max#1:value
  .address → to ×2
  .amount → amount | raise ×2 | raise.most
  .from → from ×6 | to ×2
  .lands → arrives
  .leaves → amount
  .note → target.value | target
  .raise → raise.most | raise
  .text → amount ×4
  .to → to ×6 | from ×2
  .words → amount
  =Keeps → keeps
  =Out → wallet
  =Trouble → plain#0:children
  =after → add#0:before | add#1:moved
  =before → add#0:a | add#1:amount
  =both → from
  =brings → move ×2
  =cents → noBetter#0:x
  =exp → max#0:floorExp | max#1:exp
  =fee → fee ×2
  =go → safeMoney | move
  =k → toFixed·6 | max·0 | max#1:min·1 | min#1:share
  =lies → onItsWay
  =line → before | after
  =m → risk ×2
  =money → asset
  =moved → amount | arrives
  =need → needs
  =ok → out
  =other → to | from
  =out → min#0:toStep·floor | toStep#0:mul·floor | mul#0:most | mul#1:k | min#1:cap
  =own → from | to
  =part → div·floor | div#0:most
  =paysPeople → pay.here
  =raise → amount
  =ratio → min#0:div·half-up | div#0:current | div#1:most
  =raw → target.value | target
  =safeDip → safeMoney ×2
  =safeOn → safeMoney ×2
  =sixth → div·floor | div#0:most
  =sumOf → x ×2 | many·8
  =way → from ×3 | to ×2 | asset
  =ways → to | most ×3 | from
  =who → to
  =x → paying
  Already hold dollars? Move it from your wallet to trading → most
  Arrives → arrives
  Asks you for → needs
  Cancel move → amount
  From To → value
  From → from
  Hold to send # → amount
  Lands() line#0 → from | to
  Move # from trading first → amount ×2
  Move to # → to
  MoveCard() endWords#0 → from | to
  MoveCard() map#0 → due
  MoveCard() stepSays#1 → from
  MoveCard() → figure
  MoveForm() useKnown#0 → safeMoney
  Send # to ### ## Withdraw Move . → move
  Send # to → amount
  Send to ## this addressMove to ## → plain#0:words | changed | to
  Takes about → takes
  Transfer() useKnown#0 → safeMoney
  aria-label=<button → wallet
  autoFocus=<input → out
  isEmpty() isZero#0 → value
  move .id → move
  of=<Sign → wallet
  on=<Out → to
  onBlur=<input → left
  onChange=<input → target.value | target ×2
  onChange=The six digits from your authenticator → target.value | target
  onFocus=<input → target
  onKeyDown=How much of it → add#0:ratio | add#1:s
  shift .from → from
  shift .to → to
  title=<button → wallet
  to # → to
  to → to
  useTill() leaves#0 → from ×2
  value=<input → value
  …# on ## → amount | arrives | takes
  …new address → who.address
  …new once# times# → address
ui/glass/money-lately.tsx
  # came in → in
  # in fees → neg#0:fees
  # went out → neg#0:out
  .at → price
  .left → from
  =avail → max·0
  =brief → plain#0:words
  =cols → min#1:max·1
  =fees → money.fees
  =fit → max·3
  =rate → pct·3 | add#0:exchange | add#1:ours
  =rows → max·3 | min#0:fit | min#1:max·5
  =whose → trading
  Bought Sold at on its way → usd | amount
  From $# → next.volume
  Futures, from # → next.volume
  Opening balance → from | start | v
  Recent transfers → many·5 | size | plain#0:more
  Tax reports → v
  Tax reports, ## → v
  Traded in 14 days → volume | next.waits
  You have now It ended with → to | end
  move .id → move
  of=The fees → money.fees
  on → fee | takes
  waits=<Rate → waits
  …Futures, post only less → trading
  …less → pct·3 | postOnly
ui/glass/money-lines.ts
  .w → max·0
  =along → min#0:n | min#1:max·0
  =wide → max·1
ui/glass/money-picture.tsx
  .--size → amount
  .from → from
  =Coin → many·5 | amount | price | did | v | change24h ×2
  =can → from | to
  =cols → max·3
  =el → target
  =full → from | to | most
  =good → from
  =held → abs#0:amount
  =k → value
  =lying → onItsWay
  =most → max·1e-9 | max#1:amount
  =out → leaves
  =own → value
  =road → from ×2 | to
  =said → value
  =spends → stands
  =stays → amount
  =summed → add#0:a | add#1:b
  =today → value
  =whose → target
  From # to… → from
  Held() cash#0 → amount ×2
  Held() map#0 → many·5
  Move $# from your wallet to spending# → x
  On ## → value
  One coin# coins# . Only dollars can be withdrawn → amount
  Send to # → address
  Vessel() cash#0 → value
  You can pay it by name, free → amount ×2
  amount=<Held → amount
  aside=<Vessel → amount ×2
  size=<Coin → size ×2
  title=<p → needs
  …Balance unknown right now. Only you hold the key. No balance → needs
  …in 24h → made
  …nothing yet once# times# , ## → address
  …on → address
ui/glass/money-routes.tsx
  # to → from
  =aimed → from ×2 | to ×2
  =at → min·12 | max·8
  =costs → fee
  =d → toFixed·2 ×2
  =done → max·0 ×2 | max#1:min·1 ×2 | min#1:max·1 ×2
  =el → target
  =every → min·1000 | min#1:max·33 | max#1:max·1
  =half → from
  =id → to
  =next → min#0:n
  =on → from ×2 | to ×2 | needs ×2
  =one → to
  =picked → from ×2 | to ×2
  =put → max·0 | cut#0:p
  =roads → from | to
  =runs → from ×2 | to ×2
  =s → says
  =shut → most ×2
  =state → needs
  =steps → max·1
  =t → from ×2 | to ×2
  =takes → takes
  =tell → says
  =there → move
  =to → to ×3
  =waits → needs ×2
  Sending from # → from
  Words() costs#0 → road
  Words() costs#1 → byName
  Words() secs#0 → takes
  costs # → fee
  d=<path → to
  move=<Says → move
  onClick=<path → from | to
  picked=<Words → from ×2 | to ×2
  press=<Words → from | to
  runs=<Words → from ×2 | to ×2
  takes=<Line → takes
  to # → to
ui/glass/money.tsx
  # can leave now, → amount
  # of it can be paid by nam → kept.left | amount
  # of it can leave now → amount
  # of it can move between y → amount
  .amount → amount ×2
  .flexGrow → amount
  .leaves → mayLeave | amount
  .mayLeave → amount
  .paying → amount ×2
  =m → to
  =passes → more.goes | room
  =says → leaves ×2
  =share → amount
  =tenths → amount
  =total → add#0:n | add#1:amount
  =waits → needs
  Everything you have → amount
  Paid by name .amount → part
  Total() cash#0 → everything
  You can pay it to somebody by name. # → needs
  You can pay it to somebody by name. ## .name → wallet
  can leave now, # more by name → amount
  onClick=<button → to ×2
  useSlices() filter#0 → onItsWay | value
  useSlices() takeOff#0 → amount
  useSlices() toPixel#0 → amount
  …not counted , → amount
ui/glass/palette.tsx
  .open → open
  .visit → part ×5 | room ×2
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
  =due → target
  =fresh → mark
  =next → entry | mark | stop.trigger | stop | target.trigger | target | size
  =now_ → value
  =px → value
  =s → stop ×2 | target ×2 | size
  =then → made
  Entry price # → entry
  Entry price ## → stop | target
  part # → size
  split → many·8 | targetFired.left
ui/glass/pool.tsx
  .h → max·0
  =current → max#0:current
  =foot → min#0:foot | min#1:bottom
  =own → needs
  =scroll → cut#0:target
  =top → max#0:top | max#1:top
  Pane() useLayoutEffect#0 → add#0:current
ui/glass/reach.ts
  .checking → value ×2 | from
  .late → value
  =began → began ×2
  =fits → max·3600000 | max#1:age
  =total → everything
ui/glass/read-told.tsx
  =all → stop ×2 | stop.trigger
  =best → best
  =lines → best
  =plural → many·0 | n
  =price → amount
  =size → result
  =top → b | a
  Amount() cash#0 → amount
  Amount() pct#0 → amount
  Amount() plural#0 → amount ×3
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
  .unread → value ×2
  =away → daily.away
  =checking → everything
  =coins → made | nearest#0:coins
  =each → abs#0:made ×2 | each
  =had → had
  =is → value
  =isBlank → from | value
  =isIn → by | nearest#0:exact
  =made → nearest#0:exact
  =out → value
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
  ink() fillRect#0 → round#0:x ×2
  ink() fillText#0 → high | low
  ink() rect#1 → min#0:o | min#1:c
  ink() rect#2 → min#0:dash
  ink() rect#3 → max·1
  ink() → waits
  lay() mix#0 → round#0:x
ui/glass/small.tsx
  .change → toFixed·8
  .price → m
  .waits → waits
  .write → m
  =book → add#0:c
  =c → target ×2
  =dots → round#0:n
  =mid → left ×2
  =r → target
  =sight → near
  =size → near
  =textContent → price | change
  =x → left
  tell() → price | change ×2
  translate(#px, → round#0:max·6
ui/glass/stage-ask.ts
  # ## Long Short → amount | leverage
  , first at #. → trigger
  .left → index ×2
  .lever → leverage
  .target → target
  .whole → names.whole
  =NAMED → raw
  =all → leaves ×2 | sign
  =amount → size.amount | size | value | mul·floor | mul#0:lies | mul#1:part
  =at → price
  =cleanLeft → left ×2
  =exactWords → x
  =has → add#0:n | add#1:amount
  =holdings → amount
  =i → max·1 | max#1:n
  =inSum → much
  =lies → add#0:all | add#1:amount
  =mark → mark
  =n → min·4
  =positions → profit ×6 | value ×2
  =saysMore → index ×2
  =score → volume
  =secondPrice → left
  =stands → leverage | value
  =stop → stop
  It is worth #, and it makes → value
  It stands at # → trigger
  can’t be read right now. Last at #. → trigger
  dollarsIn() → amount ×3
  for # of it → size
  opens() Number#0 → value
  opens() many#0 → amount
  opens() of#3 → many·5
  to # → address
ui/glass/stage-deal.tsx
  # whole → value
  =Lead → figure.value | figure ×2
  =StepIs → figure
  =line → says | sum
  DealSide() map#0 → says
  Entry price → entry
  Fees → neg#0:fees
  Funding → funding
  Open size → many·8 | open
  Original order → value
  Partial exit price Exit price → exit
  PnL breakdown → sum | says
  Total entry size → many·8 | size
  What you can do → stop
  Without a ## → many·8 | bare
  className=<em → figure
  className=<span → value
  className=<strong → figure.value | figure
  liquidation=<DealChart → liquidation
  more=Now → many·8 | size | value
  not known → funding
  of=<Sign → sign
ui/glass/stage-forms.tsx
   loss Est. PnL at all take profits Est. PnL at take profit – → entry | past
   size for each take profit.This # can’t be read as a price.# → plain#0:words
  # away → pct·1 ×2 | way | far
  # from here → pct·1 | away
  # left · Fill unknown → filled.remaining | filled
  # of → filled
  # times a usual day’s move → toFixed·1 | round#0:days
  #. It closes the trade by → stopAt
  .amount → div·floor | div#0:n | div#1:price
  .availableAfter → freeAfter ×2
  .equity → equity ×2
  .exactAfterFree → after.free ×2 | after ×2
  .from → entry
  .most → div·floor | div#1:mark | amount | money.sale
  .price → trigger | price
  .room → room
  .sizeStep → sizeStep ×2
  .sized → size ×2
  .stands → stop.trigger | stop
  .stop → stop ×2
  .value → add#0:value | add#1:amount | value ×2
  .word → brings ×2
  .words → price
  =aside → sub#0:after.marginUsed | sub#0:after | sub#1:before.marginUsed | sub#1:before
  =at → toStep·half-up | toStep#0:mul·half-up | mul#0:from | trigger | price
  =bills → value ×2
  =by → toStep·half-up ×3 | toStep#0:mul·half-up ×3 | mul#0:mark ×3
  =changed → changed ×3
  =from → trigger
  =hasSafeTarget → target ×4
  =head → leverage
  =liq → liquidation.after | liquidation
  =loss → makes | bare.stop | bare
  =mark → mark ×4
  =mine → amount
  =mineAt → price ×2 | trigger
  =name → size
  =near → toStep·half-up | toStep#0:mul·half-up | mul#0:mark | mul#1:by
  =onTicket → leverage ×2
  =other → gets | gives
  =partWord → makes
  =price → price | money.sale | target
  =s → money.sale
  =safeOn → safeMoney ×2
  =safeOrBillsUnread → safeMoney ×2
  =safeSetting → value ×2
  =safeSettingFeed → safeMoney ×2
  =sale → money.sale
  =says → many·8 | x ×2
  =share → sub#0:div·half-up | div#0:price | div#1:mark
  =sizingPx → worst | price ×2
  =standing → size ×2
  =start → mul·half-up | mul#0:mark
  =stepped → toStep·half-up | toStep#0:p
  =stopAt → stop.trigger | stop
  =sum → amount ×2 | many·8
  =swapSizingPx → worst | price ×2 | mark ×2
  =targetAt → draft.target | target.trigger | target
  =then → after
  =usual → usual
  =value → away
  =was → changed
  =way → sub#0:div·half-up | div#0:p | div#1:from
  Begins at #, then → price
  Behind() → plain#0:words
  Details → mark
  Exchange() priced#1 → mark
  Exchange() → plain#0:words
  Fee → fee
  Free to use → free | after | before
  From now: → nearest#0:mul·half-up | mul#1:size
  In this trade → margin | after | before
  It cost you # each. → entry
  Its limit, → price
  Liquidation then # → after
  Minimum margin → keeps
  New liquidation price Liquidation price → at | after
  Now # has no → size
  Now #, → now.at
  One() → plain#0:words
  Take profit # → wins
  The first is from your entry, #. → entry
  TradeForm() useTradeAmount#4 → sizeStep
  Until now # → now
  Worth now → value
  You get about → arrives.amount | arrives
  You have → have
  You keep → left
  at # → price
  at=<LossLine → stopAt
  before=<LossLine → bare.stop | bare
  cost=<LossLine → abs#0:loss
  fired, and #. A new → many·8 | x
  more=<Head → size | leverage
  name=<Line → k | price
  near=Limit price → mark
  o stay within . Only your own money# times your own money# . → liq
  of # filled → size
  of=How far away → x
  of=How much → mul·floor ×2 | mul#0:here | mul#1:k ×2 | mul#0:have
  off=<Press → ready
  on=How far away its liquidation then is → picked
  onClick=<button → safeQuote ×2 | safeBase ×2
  picks=Stop → x
  placeholder=Limit price → mark
  placeholder=Trigger price Limit price → mark
  size=<LossLine → many·8 | size
  taking # away# .still → price ×2
  to=<Away → price
  under=First of # stop losses# → x | pct·1 | share
  under=Put into this trade Take out of this trade → most
  under=Worth → size
  under=You sell → gets
  value=Worth → nearest#0:value
  was=Free to use → before.free | before
  was=In this trade → before.margin | before
  worth → worth
  worth=<Could → gives.amount | gives | value
  …No price liquidates it. It is liquidated at . → aside | amount
  …You get about , after fees. → brings
  …at → brings
ui/glass/stage-keys.ts
  =brief → toFixed·2 | toFixed·0 ×2
ui/glass/stage-lines.ts
  .price → price
  =key → price
ui/glass/stage-lists.tsx
  .d → toFixed·1 ×2
  .to → to
  .width → max·0.8
  =OwnDay → v
  =away → exit | entry | daily.away
  =c → everything
  =funded → carry | abs#0:carry ×2
  =leaving → leaving
  =list → volume
  =mine → onItsWay | value ×2
  =most → max·1
  =others → from | to
  =sum → v ×2
  =today → value
  =v → value
  =wide → abs#0:n
  At # → did.price | did
  At ## → did.size | did
  AwayIs() cash#0 → put
  Can be paid by name now, free → needs
  Entry price → entry | pct·1
  Everything() cash#0 → everything | made
  Exit price → exit
  Fee Fee inside it → fee
  Fees → fees
  Funding → funding
  It didn’t happen → plain#0:words
  Planned PnL at ## → said.amount
  Price → price
  Then() → face
  What it is made of → cents | each
  What we told you → told
  Why() cash#0 → v
  Worth → usd
  You added → deposits
  You can use # → can
  You took out → withdrawals
  Your trades → trading
  a=<Line → value | amount ×2 | result | carry.day | carry | made | rest
  b=<Line → pct·1 | share | amount ×2
  className=<span → result | carry | share
  className=<strong → result | made
  d=<path → from
  in 24h, → amount
  more=<Group → amount
  more=<Line → free
  more=Can be paid by name now, free → amount
  more=Dollars → amount
  more=Net PnL → total
  move .id → move
  name=<Line → plain#0:words
  of=<Did → effect
  onChange=<input → target.value | target
  onPointerMove=<div → max·0 | max#1:min·1 | min#1:left
  sure .draft → free
  title=<OrderSlip → plain#0:words
  title=<Slip → plain#0:words
  …It is still yours → today
  …after fees and funding → result
  …in 24h, It is still yours → value
  …not known → plain#0:words | what | plain#0:more
  …you took out added isn’t in it in all → made
ui/glass/stage-own.tsx
  # days# → pct·1 | v
  # done → filled
  # left · Fill unknown → filled.remaining | filled
  #, not checked → trigger
  .at → price
  .hi → neg#0:lo
  .width → max·0 ×2
  8 of 10 ended between # and → pct·1 | low
  : # times a usual day → toFixed·1
  =Together → of
  =at → trigger | price
  =brings → open
  =h → max·6 | abs#0:v
  =hi → high | mul·half-up | mul#0:worth | mul#1:high
  =lies → amount | onItsWay
  =lo → low | mul·half-up | mul#0:worth | mul#1:low
  =lying → onItsWay
  =most → max·1e-9 | max·1 | abs#0:result
  =now → week | month
  =part → size
  =reach → abs#0:lo | abs#0:hi
  =says → add#0:here | add#1:cents
  =sellable → money.sale
  =share → bought.gain
  =sold → sold
  =sum → add#0:x | add#1:y
  =told → usual
  =v → result
  =what → many·4 | size
  =worst → neg#0:hi
  =worth → value
  Best day, to its high → pct·1 | best.change | best
  Close Share → entry | liquidation | carry.amount | carry | add#0:paid.fees | add#1:paid.funding
  Close# → amount
  Highest ever → top.price
  How it moves → usual
  In # days# → lo | hi
  Its past → neg#0:carry
  Own() usePart#1 → size
  Take profit → trigger ×2 | brings
  What # could do → toStep·half-up | toStep#0:worth
  What it is → about ×2
  Worst day, to its low → pct·1 | worst.change | worst
  Your stop loss at # was reached and it didn’ → failed.stop
  a=# ## Buy Sell → at
  a=Its own margin → margin
  a=Price alert → price
  and # → pct·1 | high
  best worst → result
  best → worst
  bought at → bought.price
  className=<b → share | best | worst
  className=<span → carry.amount | carry | result | neg#0:carry
  className=<strong → closed
  fired, # → many·8 | left
  first at # → trigger
  key=<button → onItsWay
  margin=<OwnMargin → margin
  more=<Line → says
  more=Account · Your × → size | value
  name=# ## Buy Sell → size
  name=<Tell → carry
  name=Account · Your × → leverage
  next at # → target.trigger | target
  of=<Together → sub#0:closed | add#1:result
  since you bought in 24h → amount
  title=# #, #: ## Long Short → many·4 | size | result
  to=<Away → price
  to=<Left → carry
  to=<Off → trigger
  was reached and it didn’t sell. # → plain#0:failed.words
  was=Best day, to its high → best
  was=Worst day, to its low → worst
  …Close Make it smaller Cover all of it Repair it Leave it Lea → plain#0:words
  …Close Share → pct·1 | share
  …best worst → closed
  …on its way → amount
  …on the # you sold, after fees#for the # you sold: some of it → sold
  …since you bought in 24h → says | made | share
  …worst → best
ui/glass/stage-parts.tsx
  .onChange → target.value | target
  .onFocus → target
  =at → max·1 | max#1:v
  =end → max·2 | max#1:most
  =shown → value ×2
  =step → max·1 | min#0:most
  =take → max·1 | min#0:most | round#0:max·0 | max#1:min·1 | min#1:left
ui/glass/stage-sure.tsx
  # at → many·8 | size
  #, at ### from now estimated for this order → stop | other ×3 | other.price | other.makes | reach ×3 | reach.price | reach.makes
  #at ## from now, → limit.price | limit ×2 | limit.makes | target
  , at # → s
  .makes → makes
  .price → price
  .size → filled
  .word → makes ×4
  =Later → plain#0:words
  =ends → x
  =figure → earns.amount | set | value ×2
  =figures → equity | equityAfter
  =filled → size
  =fromHere → ahead
  =near → ahead
  =parts → result
  =partsMake → makes
  =red → stop
  =s → sale
  =sale → money.sale
  =set → exits.stop | exits.target | stop | target
  =waiting → left
  =was → before
  =worth → size | price
  At → price
  Available → free | freeAfter
  Dollars in your wallet → dollars
  Dollars → dollars.after | dollars
  Est. fee, ours and the exchange’s → fee
  Est. fill → price
  Fee inside it → fee
  Fee → fee ×2
  Hold to sell # → many·8 | amount
  It sells → many·8 | size
  Lead() map#0 → plain#0:x
  Lead() → plain#0:no
  LeaveIs() → plain#0:stays
  Leaves your wallet → many·8 | amount
  Lost() → plain#0:words
  ReceiptOf() cash#0 → result
  ReceiptOf() map#0 → plain#0:words
  ReceiptOf() → plain#0:words ×2
  Reserved → marginUsed | marginUsedAfter
  Size → many·8 | size
  Stop → makes
  Take profit → makes
  The whole trade → whole
  WalkedAway() → plain#0:stays
  Worst price → worst
  Worth → value ×2
  You get about You get → arrives
  You keep → left
  You sold → many·8 | amount
  Your # made, after fees# → result
  Your wallet now after → many·8 | left
  at # → at | t
  b=<Line → cost
  changed=<Lead → changed
  changed=Sell ## → changed
  className=<span → earns.amount | earned | result ×2
  className=<strong → makes ×2
  figure=# sold# → gets
  figure=<Slip → earned | many·8 | size | worth | trigger
  figure=Sell ## → gets
  name=<Tell → plain#0:words
  of=<Sentences → makes
  off=<Hold → waits
  out=<WalkedAway → out
  was=<Tell → a | many·8 | have
  was=Dollars → dollars.before | dollars
  words=<Lead → plain#0:line
  words=Sell ## → plain#0:words
  …Hold to ## → plain#0:allow
  …In a fast market the loss can be larger. → plain#0:words
  …Your money now after Your trading account now once it fills  → price
ui/glass/stage-taken.tsx
  .from → entry ×2
  .lines → entry | makes | put | target
  .press → put
  .to → target
  =SHARES → pct·1 | x
  =free → needs
  =off → pct·1 | entry
  At take profit → makes
  Closed ## → pct·1 | result
  Est. PnL at # ##Est. PnL at ## → makes
  Share your in → stop
  Shared entry → entry
  Take profit # → makes
  Take profit → target
  Their #, ##Their ## → stop.price | stop
  Their liquidation price comes before their . → plain#0:trouble | plain#0:note
  Their take profit, # → target
  Their take profit, ## Their take profit → target
  Wait for # → own.waits
  Your entry → entry
  Your size # → size
  className=<span → result | makes ×2
  covers → part.covers | stop.part | stop
  name=Est. PnL at # ##Est. PnL at ## → at
  name=Their #, ##Their ## → stop.price | stop
  of → part.of | stop.part | stop
  off=<Press → size
  on=Risk percentage → share
  onFocus=<input → target
  set=<Small → put
  under=Risk amount → value
  value=<Small → stop
  value=Risk amount → risk
  …since → pct·1 | moved
ui/glass/stage-told.ts
  # and → pct·1 | low
  # at → size
  # away → pct·1 | room
  # counted → coins
  # has no → size
  # is still in its account. → lies
  # since → abs#0:total
  # times as far → toFixed·1
  # to → amount
  #, since → amount
  #×, at → leverage
  #×, worth → leverage
  , # together → v
  , worth # → value
  .amount → add#0:amount | add#1:amount | cents
  .c → carry
  .fee → fee
  .lines → plug | a | week | month
  .most → nearest#0:most
  .value → add#0:value | add#1:cents
  =all → value ×5 | result ×2 | to ×2 | add#0:change | add#0:trade | add#1:coins | add#1:change
  =at → mul·half-up | mul#0:mark | add#1:move
  =away → daily.away
  =booked → made
  =both → pct·1 ×2 | x | y
  =bought → makes
  =buy → fee
  =cents → made
  =closed → closed
  =costs → plain#0:words
  =cut → money.cut
  =da → move
  =dark → value | nearest#0:booked
  =day24 → change24h ×2
  =db → move
  =each → round·6·half-up | round#0:price
  =endedAs → result ×2
  =f → booked ×2
  =far → waits
  =fees → paid.fees
  =funded → paid.funding
  =gain → v
  =gone → from | to | booked | alone.settled | alone
  =got → of | is
  =has → min·1 | min#0:n
  =held → change ×2
  =here → onItsWay
  =ideas → ideas | round·12·half-up | round#0:move | mark
  =isApart → apart
  =last → value.everything | value ×2 | coins
  =limited → most
  =lines → many·5 | amount | leverage
  =loose → most
  =lose → makes ×2
  =loseInAll → noBetter#0:change
  =lying → value | amount
  =made → v | abs#0:v
  =mark → mark
  =missing → value
  =move → sub#0:div·half-up | div#0:target | div#1:mark | mul·half-up | mul#0:div·half-up
  =n → lost ×2
  =near → room ×3 | liquidation
  =next → each
  =notNow → says
  =now → safeMoney | plug | a
  =of → profit ×2 | from | to
  =open → profit ×2
  =other → plain#0:words | fee
  =out → value | from | to
  =over → max#0:from | max#1:from | to
  =own → sub#0:coins | sub#1:bought
  =paid → fees
  =partial → value ×2
  =parts → byIdeas
  =past → from | to
  =price → mark ×2
  =rawMark → mark
  =reads → value
  =ready → ready
  =said → value | price
  =same → closed ×2
  =share → v
  =short → from
  =source → leaving
  =span → closed
  =subtotal → v
  =sum → amount
  =target → mul·half-up
  =together → abs#0:v | add#1:ideasLose
  =tot → add#0:n | add#1:v
  =total → everything
  =trade → fee
  =trades → value ×2
  =u → usual
  =unheard → waits
  =usd → plus
  =v → add#0:fees | add#1:funded | value | cents | c.amount | move
  =w → round·12·half-up | round#0:move
  =waiting → figure
  =way → abs#0:move | pct·2 | v
  =x → v
  =yours → amount ×2 | many·5
  If your buy of # → many·5 | size
  You can use # in trading → free
  You have # in trading. The rest isn → equity
  You own # → many·5 | add#0:amount | add#1:there | add#1:amount
  Your # → many·5 | amount
  Your trades are worth # times what lies in tradi → div·floor | div#0:v ×2 | div#1:held ×2 | round·1·half-up | round#0:div·half-up
  and # → pct·1 | high
  at # → trigger | price ×2 | bought.price | k ×2 | at ×2
  can lose about # at → abs#0:lost | abs#0:v
  can lose about # today → together
  changed() find#0 → move
  comes() many#0 → amount
  comes() pct#0 → top.below
  comes() says#1 → many·5 | pct·0
  comes() usd#0 → value | cents
  couldLose() gain#1 → neg#0:most | noBetter#0:change
  couldLose() map#0 → neg#0:most
  days() usd#0 → cents | abs#0:v
  dealIn() say#0 → plain#0:words
  everMade() centsTo#0 → closed | sub#0:openNow | sub#1:openBefore | funding | fees
  everMade() centsTo#1 → nearest#0:total
  everMade() endedOf#0 → lost
  everMade() usd#0 → closed
  fired, # → goes
  funding() gain#1 → c.amount
  funding() map#0 → c.amount
  funding() usd#0 → v
  holds # → size
  howIs() priced#1 → top.price
  iHave() hadTotal#1 → value.part | value
  iHave() many#0 → amount ×3
  iHave() price#0 → plug
  iHave() price#1 → a
  iHave() say#0 → many·5
  iHave() says#1 → many·5 ×2
  iHave() usd#0 → value ×3 | amount ×4 | borrowed | neg#0:borrowed.cents | neg#0:borrowed | total | last
  in at # → entry
  lastIn() gain#1 → result
  lies # → there
  liquidation() pct#0 → room
  liquidation() say#0 → pct·1
  lists() cmp#0 → leverage
  lists() cmp#1 → leverage
  lists() gain#0 → leverage
  lists() gain#1 → result
  lists() map#0 → value
  lists() priced#1 → price
  lists() says#1 → leverage
  lists() set#1 → add#1:made
  lists() usd#0 → result | value
  market() share#1 → middle
  missed() cash#0 → made
  missed() gain#1 → made | rest
  missed() say#1 → each
  onOne() gain#1 → made | neg#0:fees | neg#0:funded
  onOne() map#0 → made | carry
  sells # → many·5 | size
  stands # under its highest price → pct·0 | top.below
  toldOf() costs#0 → plug
  toldOf() costs#1 → t
  trades # in all → add#0:booked | add#1:open
  trades # → made
  up to # → value
  versus() both#1 → week | month | quarter
  versus() both#2 → week | month | quarter
  versus() pct#0 → usual ×2
  versus() says#1 → pct·1 ×2
  walkAway() read#1 → ahead
  whatNeeds() five#1 → short
  whatNeeds() five#2 → short ×2
  whatNext() broughtWords#1 → brings
  whatOpen() gain#0 → leverage
  whatWould() cmp#0 → amount
  whatWould() filter#0 → value
  whatWould() gain#0 → leverage
  whatWould() gain#1 → byIdeas | makes | change
  whatWould() many#0 → amount ×2
  whatWould() out#2 → worst ×2 | add#0:worst | add#1:change
  whatWould() says#0 → leverage
  whatWould() says#1 → many·5 ×2
  whatWould() usd#0 → abs#0:change | abs#0:all
  whyOne() pct#0 → v
  whyOne() say#0 → pct·2
  you # a day, at the rate of no → abs#0:v
  you # so far → abs#0:v
  ×, at # → liquidation
  ×, worth # → value
ui/glass/stage.tsx
  .price → price ×2
  24 hours → lo | hi
  24h volume → volume
  3 months → pct·1 | quarter ×2
  =coin → was
  =hi → high24h
  =lo → low24h
  From high → pct·0 | top.below
  Median daily move → pct·1 | usual
  Month → pct·1 | month ×2
  Week → pct·1 | week ×2
  ask=<ReviewSale → ask
  coinIn() asset#0 → ask
ui/glass/sums.tsx
  # before fees → bare
  # min → round#0:takes
  # then# → after
  =Makes → of
  =all → onItsWay | round·0·half-up | round#0:change
  =at → price
  =bare → value
  =before → add#0:n | add#1:amount | add#2:borrowed.amount | add#2:borrowed
  =byIdeas → round·0·half-up | round#0:byIdeas
  =coins → sub#0:all | sub#1:trades | sub#1:byIdeas
  =left → neg#0:by | add#0:before | add#1:by
  =leftOf → sub#0:before | sub#1:goes
  =leverage → leverage ×2
  =rest → from | neg#0:amount
  =sum → x ×2 | many·5 | cash·0 | v
  =trades → round·0·half-up | round#0:trades
  =unread → change
  =x → money.sale | ask
  Arrives → arrives
  At worst → worst
  DraftSum() makes#0 → other.makes | other | reach.makes | reach | limit.makes | limit
  DraftSum() → plain#0:words
  Fee → fee ×2
  It brings → earns.amount
  Leaves → amount
  Limit price → price
  MoneySum() → plain#0:problem | plain#0:words
  Price now → many·6 | price
  Size → many·5 | size
  Take profit # → at
  Takes about → takes
  Trigger price → waitsFor
  Whole trade, stopped → whole
  Worth → value
  You get → arrives | gets
  You keep → many·5 | left
  You sell → many·5 | amount
  Your price Est. fill Price now → price
  at # → price ×2
  at take profit # → at
  bare=<Makes → bare.stop | bare ×2 | bare.target
  moveOf() → abs#0:n
  name=# # at take profit ### , from now → many·5 | size
  name=<Pair → at ×2 | other ×2 | other.price | reach ×2 | reach.price | limit.price | limit
  name=Take profit ## → at
  of=<Makes → makes ×3
  t=# # at take profit ### , from now → makes
  t=<Pair → makes | bare.stop | bare | other.makes | other | reach.makes | reach | limit.makes | limit
  t=It brings → earns.amount
  t=Take profit ## → makes | bare.target | bare
  t=Whole trade, stopped → whole
ui/glass/tiles.tsx
  .at → price
  =al → price
  =at → trigger | price
  =far → abs#0:mark
  =grown → value
  =k → toFixed·1 | toFixed·2
  =key → value ×3
  =orders → trigger | price
  =own → max·2
  =t → value
  =v → value
  =w → week
  Chart unavailable Loading chart → price
  Ten() cash#0 → v
  choose() toPixel#0 → volume ×3
  data-least=<b → least
  least=<Fits → least
  many=<Waits → many
  …Chart unavailable Loading chart → change
ui/glass/tone.ts
  () put#0 → plain#0:now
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
  .part → part
  .room → room
  =back → before
  =same → room ×2 | part ×2
  standAt() stoodIn#0 → room
  standAt() stoodIn#1 → part
  useGlassStand() go#0 → room ×3
  useGlassStand() go#1 → part ×3
  useGlassStand() stoodIn#0 → room
  useGlassStand() stoodIn#1 → part
  useWayBack() useOn#1 → s.room | room
ui/glass/what-for.tsx
  Asks() → value
  Came back of it → refunded
ui/glass/would-here.ts
  () → add#0:f
ui/glass/would-is.ts
  useFreshLeverage() → leverage ×2
ui/glass/would.ts
  .bend → mul·half-up ×2 | mul#0:total | mul#1:toFixed·12 ×2 | mul#0:sold
  .brings → brings | earns.amount ×3
  .leverage → leverage
  .size → size ×8
  .stop → stop.trigger | stop | exits.stop ×2
  .target → target.trigger | target | exits.target ×2
  .total → neg#0:fee
  .value → value ×3 | mul·half-up ×3 | mul#0:size | mul#1:mark | mul#0:amount ×2 | mul#1:price ×2
  =all → value ×2
  =amount → add#0:held | add#1:received | size | add#1:amount ×2 | amount
  =by → toFixed·12
  =changed → sub#0:value | sub#1:was
  =gone → amount | fee
  =has → value ×2
  =held → add#1:amount
  =makes → mul·half-up | mul#0:size | sub#0:p | sub#1:mark | sub#0:mark | sub#1:p
  =moved → sub#0:after.equity | sub#0:after | sub#1:before.equity | sub#1:before
  =p → mul·half-up | mul#0:mark | add#1:move
  =price → price ×3 | onItsWay ×2 | from
  =put → mark
  =received → arrives.amount | arrives | size | value | fee
  =s → money.sale
  =size → add#0:size | add#1:size | sub#0:size | sub#1:size | size ×2
  =sold → neg#0:value
  =total → neg#0:mul·half-up | mul#0:gone | mul#1:price
  =turns → effect
  =value → add#0:was | add#1:mul·half-up | mul#0:received | mul#1:price ×2 | mul·half-up | mul#0:size
  =was → add#0:was | add#1:value
  =x → sub#0:a | sub#1:b | mul·half-up | mul#0:changed | mul#1:by | add#0:x | add#1:side | add#1:size | add#1:mark | add#1:stop | add#1:target | add#1:by | sub#0:x | sub#1:side | sub#1:size | sub#1:mark | sub#1:stop.trigger | sub#1:stop | sub#1:target.trigger | sub#1:target | sub#1:by | ask
  ofDraft() set#1 → sub#0:after.free | sub#0:after | sub#1:before.free | sub#1:before | neg#0:value | price
  ofMoney() set#0 → from | to
  ofMoney() set#1 → neg#0:amount | arrives
  wallet → sub#0:dollars.after | sub#0:dollars | sub#1:dollars.before | sub#1:dollars
ui/lab/alone/parts.tsx
   A connection alone can’t trade. Closing Close what you kept → says
  , with # at a time and one trade → each
  . Best offer → ask.size | ask
  .day → each
  .each → asRun.each ×2
  .total → total | each
  =best → pct·2 | max#0:a | max#1:b
  =brings → leaving | worth
  =closes → leaving
  =each → pct·2 | mean
  =ends → left.arrives | left ×3
  =first → began
  =hasAlone → here
  =left → asRun.open
  =lies → worth | noBetter#0:worth
  =made → inAll ×2
  =ms → max·0 | max#1:from
  =one → each
  =own → elsewhere
  =part → min·100 | min#1:round·1·half-up | round#0:mul·half-up | mul#0:div·half-up | div#0:of | div#1:most
  =shown → max#0:length | max#1:most
  =stays → stays
  =worst → pct·2 | min#0:a | min#1:b
  A trade that ends at its stop, # away, loses about → pct·1 | stop
  After losing # in a day or → limits.day
  Also end End → elsewhere
  Automated since # → began
  Best bid → bid.size | bid
  Compared() openWords#0 → result
  Everything() useLive#0 → here
  It takes its profit at #%, as in its test, once a → asRun.target
  Its test used # of → asRun.each
  Limits() line#2 → limits.total
  Limits() lost#0 → made.today | made | inAll
  Over, and # ## only you can close still holdsOver## since ## → inAll
  Start() → each | limits.total
  Stopping everything… → says
  What your wallet signs → money
  Withdraw its # → stands
  Your wallet → wallet
  aria-pressed=<button → value
  at $# → bid.price | bid | ask.price | ask
  away, loses about # with fees. → one
  className=<b → inAll ×2
  holds has sold short → size | stop.at | stop | abs#0:stop.loss | abs#0:stop
  in a day or # in all it closes what it → limits.total
  key=<section → wallet
  lost made → abs#0:made
  more than that, but never more than the # it got. → money
  of #. → start
  of → most
  of=<Lit → says
  on # → money
  onClick=<button → value
  short still open → settled
  short → max·0 | pct·2 | percent
  since # → began ×3
  since ## → noBetter#0:inAll
  ther limit it closes its position and stops for good. It has → each
  …If it does, you can bring it back here. If it does, you can  → arrives
  …of → of
ui/lab/alone/state.ts
  .each → asRun.each | each
  .free → free
  .least → minValue
  .mostEach → mostEach
  .words → amount
  =asked → last ×2
  =free → free
  =goes → sub#0:money | sub#1:asked
  =leaves → withdrawable
  =part → alone
  =rules → rest
  =told → spend.trading | spend
ui/lab/alone/track.tsx
  .high → high
  .low → low
  .usual → usual
  .words → high | usual | low
  =all → low | high
  =at → add#0:at | add#1:one
  =beside → of
  =high → high
  =lane → min#0:length | max#0:FIRST
  =low → low
  =most → limits.total | max·1 | max#0:n | max#1:n
  =n → max·1
  =path → toFixed·1 ×4
  =raw → max·1 | max#1:most
  =usual → usual
  =worth → nearest#0:div·half-up | div#0:mul·half-up | mul#0:of | mul#1:each
  =x → max·1 ×2
  =y → max·1 ×2 | max#0:y
  Replay() → min#0:low | min#1:most
  Track() map#0 → toFixed·2 | abs#0:v ×2
  and # after → high
  d=<path → toFixed·1 ×2
  it stands at #. → at
  of its test, 9 of 10 runs stand between # and → low
  stops → sub#1:limits.total
ui/lab/alone/words.ts
  # a trade, and its test → pct·2 | mine
  # can go to it now. Your o → cut#0:leaves
  # is in its account from a → noBetter#0:there
  # is in that account from → there
  # is still in its account → lies
  # losing ## trade trades .value → mul·ceil | mul#0:one
  # of → net ×2
  # was in its account from → there | money
  # went into its account. → moved
  , signed for # → from
  .each → each
  .more → sub#0:all | sub#1:lies
  .ours → wallet
  .stop → asRun.stop
  .times → hundredths·ceil | hundredths#0:div·ceil | div#0:each | sub#0:money | sub#1:total
  .total → limits.total
  .usual → mul·half-up | mul#0:mean
  .value → noBetter#0:mul·floor | mul#0:whole | mul#1:part
  =all → leaves ×2 | value ×2 | nearest#0:money
  =amountIn → plain#0:typed
  =back → div·half-up
  =closedIn → percent
  =closedOf → percent
  =cut → noBetter#0:amount
  =diff → hundredths·half-up ×2 | hundredths#0:mine | hundredths#0:its
  =failed → netPercent ×2
  =fees → div·ceil | div#0:mul·ceil | add#0:rates.fee | add#1:rates.app | div#1:HUNDRED
  =goes → sub#0:money | sub#1:moved
  =isAsBig → each ×2 | mul·ceil | mul#0:each ×2 | mul#1:money ×2 | mul·floor
  =isDone → leaving
  =isOurs → wallet
  =isPicked → plain#0:value
  =lies → noBetter#0:there
  =lost → today.lost | today
  =lostToday → add#0:lostToday | add#1:made
  =made → div·half-up | div#0:mul·half-up | mul#0:each | mul#1:percent | div#1:HUNDRED
  =madeWith → net ×2
  =meanOf → div·half-up
  =more → sub#0:money | sub#1:there
  =most → now.most | mul·floor | mul#0:each | mul#1:FAR | max#0:a | max#1:b
  =n → round·0·floor | round#0:div·floor | div#0:most | div#1:one | max·1 | max#1:from
  =now → add#1:made
  =open → asRun.open
  =paySays → amount
  =same → each | noBetter#0:div·floor | div#0:mul·floor | mul#0:money | mul#1:each | div#1:money
  =says → trust.says | value
  =testedIn → percent
  =testedOf → percent
  =there → sub#0:money | sub#1:moved | worth
  =tone → noBetter#0:total
  =typedAs → plain#0:value
  As good as its test: # a trade. → pct·2 | mine
  From # on, what an earlier idea → left
  In its test a trade came to # on average. → pct·2 | its
  In its test it was # of → each
  Less than the # it gets. → money
  Liquidated. The exchange covered # of the loss. → settled
  None of your # can go to it → cut#0:free
  One trade can be # at most. → mostEach
  One trade can lose #. With less than that it → one
  One trade would be # of → each
  With # the exchange allows → money
  You have # free. → cut#0:leaves ×2
  Your open trades need the rest of your #. → cut#0:free
  a trade, and its test # → pct·2 | its
  about # → of | round#0:n
  arlier idea left can still be used: say #. → left
  e exchange kept the remaining margin of #. → abs#0:settled
  he exchange’s minimum order size. Enter # or more. → mul·ceil | mul#0:least
  in its account from an earlier idea, so # more has to go in. → noLess#0:more
  isFar() cmp#0 → mul·ceil | mul#0:each | mul#1:money
  isFar() cmp#1 → mul·floor | mul#0:most | mul#1:money
  leftIn() → noLess#0:most
  liesNext() reduce#0 → max#0:a | max#1:b
  lossOf() → noLess#0:div·ceil | div#0:mul·ceil | mul#0:each | add#0:asRun.stop | add#1:WORSE | add#2:fees | div#1:HUNDRED
  more less → abs#0:unexplained
  n its account from an earlier idea, and # more went in. → more
  of # → money
  of #. → money
  picksFor() amountIn#0 → typed.each
  that account from an earlier idea, and # more goes in → more
  the exchange allows # at most. → mul·floor | mul#0:money
  wrongIn() → each ×3 | total ×2
ui/lab/chart.tsx
  , out at $ → exit
  =a → from
  =all → result
  =b → to
  =each → max·1 | max#1:most
  =hi → max#0:start
  =high → max·1
  =lo → min#0:start
  =most → max·1e-9 | abs#0:net
  =next → max·0
  =px → left ×2
  =raw → max·1 | max#1:most
  =right → max·1
  =s → net
  =share → max#0:max·1 | max#1:min·0.5 | min#1:max·1
  =slim → max·1.4 | max#1:min·6 | min#1:max·1 | max#1:list.length
  =step → max·1 | max#1:most
  =strip → min·96 | min#1:max·54
  =tall → max·1 | abs#0:v
  =v → net
  =wide → max·0 | max#1:w
  =x → max·1 ×3
  =y → max·1
  LabChart() figure#0 → round#0:v
  LabChart() fillText#0 → says
  LabChart() lineTo#1 → round#0:base
  LabChart() months#1 → min#0:end
  LabChart() moveTo#1 → round#0:base
  LabChart() trace#0 → result
  Past() fillText#0 → says
  TradeSaid() exact#0 → net
  at $ → entry
  became #. The arrow keys go from → end
  className=<span → net
  onPointerMove=The price from # to #, from # to #.# → min#0:until | min#1:max·1
ui/lab/index.tsx
  =b → state.result
  =o → other
  =r → state.result ×3
  =result → result
  =t → part ×2
  Try # → other
  Try ## .result → state.result | other
  each=<Against → each
  from=<LabChart → from
  key=<Room → part
  now with → apart
  of # made money → lost
  ours=<Failed → state.ours
  wait=<Longer → waits
ui/lab/parts.tsx
   this, so the Lab filled it in. Is it right? You chose this. → part
  # to → from
  #ch → max·2 | max#1:value.length | max#1:value
  .coin → target.value | target
  =all → gross | net | to | ideas
  =changed → value
  =go → plain#0:own
  =line → says
  =live → part
  =lost → result.net | state.result ×2
  =rows → part
  =runs → gross
  =s → max·0
  =shares → share
  =twins → ideas
  =valueOf → value
  =why → ideas
  Backtest only → from
  Costs() line#2 → gross | adds | net
  Costs() line#3 → from
  Costs() line#4 → gross | to | net
  Costs() line#6 → says
  Costs() toneIn#1 → gross
  Elsewhere() → says
  Final check used → from | netPercent
  Final checkTry ## → netPercent
  Hurts() dollars#0 → day.usd | fall | abs#0:row.usd | stop | jump | shuffled.usd
  Hurts() line#1 → pct·1 ×3
  Hurts() pct#0 → day.percent | abs#0:fallPercent | shuffled.percent
  Kept back → from
  Line #: # → about
  Starting balance → from
  Strategy rules Review strategy rules → says
  What is compared → net | gross | held | pct·1 | abs#0:fallPercent
  about=<Ask → about
  aria-pressed=<button → beside
  className=<b → netPercent ×3
  className=<strong → netPercent
  className=<td → net
  disabled=<button → no.loses
  from # → kept.from
  held → coinPercent
  key=<Ask → about
  of=<Lit → changed | says
  onBlur=<input → left
  onChange=<input → target.value ×2 | target ×2
  onChange=<textarea → target.value | target
  onFocus=<input → target
  short → net
  value=<input → value
  wait=<Longer → waits ×2
  …Testing → netPercent
  …held → netPercent
ui/lab/phone.tsx
  =all → ideas ×2
  =b → state.result
  =beside → other
  =isLong → waits
  =r → state.result ×2
  =result → result
  =t → part ×2
  each=<Against → each
  from=<LabChart → from
  key=<Room → part
  now with → apart
  of # made money → lost
  ours=<Failed → state.ours
  wait=<Longer → waits
ui/lab/state.ts
  .coins → open | volume24h ×2
  .givesUp → loses
  .value → value
  =goes → goes
  =ideas → ideas
  =open → about
  =waits → waits
  ask() then#0 → value
ui/lab/words.ts
  # had lost → down
  # had made money → up
  #. Funding paid it more th → gross
  , # to → from
  , had lost #. → pct·1 | abs#0:worst.percent | abs#0:worst
  , or #, in one day. → pct·1 | day.percent
  : it # → pct·1 | abs#0:made
  =apartWords → apart
  =at → add#0:at | add#1:adds
  =before → nearest#0:gross
  =c → costs
  =cents → adds
  =costsOf → nearest#0:gross | nearest#0:net
  =days → from
  =dollars → usd· | of
  =exact → of
  =h → max·1
  =least → max·1
  =left → says
  =made → net | netPercent
  =none → up | down
  =pct → money· | of
  =resultTone → net
  =rows → adds
  =s → nearest#0:of | nearest#0:net | nearest#0:held
  =small → abs#0:x
  =twinsOf → from | kept.from
  =unseenWords → says
  =whole → round·0·half-up | round#0:of
  =withUnit → value ×3
  Arriving # late# .adds → neg#0:late
  Before costs it lost #. Costs took another → gross
  Before costs it made #. Costs took → gross
  Exchange fee, each way → fee
  Exchange fees .adds → neg#0:fee
  Funding received Funding it paid .adds → neg#0:funding
  INTAFACED’s fee .adds → neg#0:app
  INTAFACED’s fee, each way → app
  Max drawdown # → pct·1 | abs#0:fallPercent
  Slippage .adds → neg#0:slips
  Slippage → slips
  Spread .adds → neg#0:spread
  Spread → spread
  The final check on # is used → from
  The worst, #, had lost → worst
  amountsIn() usd#0 → nearest#0:of
  amountsIn() → nearest#0:gross | nearest#0:net | usd·
  brokeWords() → says
  it was down #, or → day.usd
  newDaysWords() daysWords#0 → from
  of the # it made. → gross
  openWords() → says ×2
  restWords() → trust.says
  startWords() dollars#0 → nearest#0:endLater | nearest#0:end
  with # → apart
  would have #. → abs#0:held
ui/night/art.tsx
  onCoins() → add#0:ear
ui/night/asset.tsx
  =far → far
  Entry → entry
  Liq. price · away → forced
  Liq. price → room ×2
  Long Short × → mark | change24h
  Long Short → leverage
  Open value → value
  Size → size
  Suggested → repair
  Unrealized PnL → gain
  check covered → stop
  check → covers
  className=<b → gain
  className=<span → change24h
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
  value=Whole market stop losses in time → stops
ui/night/picture.tsx
  # of → read.have
  , from → from
  =value → end
  =words → price
  Deepest · → low.hour | low ×2 | low.value
  Deepest → low.value | low
  Previous Next → hour
  to → from
ui/night/prices.tsx
  .at → stop
  .distance → toStop | room
  =mark → mark
  =place → max·0 | max#1:min·100
  title=<span → at
ui/night/rows.tsx
  # #, worth #, open profit or loss #, ##price #, 24 hours #,  → size | value | entry
  , 24 hours #, → change24h
  , distance #, hits → room
  , distance #, liquidation price → toStop
  , liquidation price #, distance → forced
  , worth #, open profit or loss → value
  =cost → each
  =gain → gain
  =stop → stop
  Last reading Reading past prices… → mark | change24h | stop | toStop
  Liq. price → forced
  Long Short# → leverage
  Not quoted → room
  Price → price
  Size → size
  a bad night could cost #, → night
  className=<span → gain | change24h
  mark=<Prices → mark
  night=<Row → each
  price #, 24 hours → mark
ui/night/say.ts
  =digits → abs#0:amount
  =quantity → num·18
  =size → abs#0:a
  fixed() num#0 → a
  fixed() num#1 → places
  price() num#0 → amount
  price() num#1 → min·18 | min#1:max·0
  way() pct#0 → a
ui/night/tools.tsx
  onChange=Back at, the time on this computer → target.value | target
  onFocus=Back at, the time on this computer → target
ui/night/verdict.tsx
  =age → max·0
  Open value → all
  Uncovered → bare
ui/pay/acts.ts
  .amount → amount ×4 | arrives | all
  .cash → saved.cash | saved
  .earning → saved.earning | saved
  .name → to ×2
  .wallet → from
  .who → to ×3
  =all → add#0:lack | add#1:fee
  =before → open
  =elsewhere → pay.elsewhere
  =has → had | sub#0:most | sub#1:had | arrives
  =isBehind → arrives
  =most → most ×2
  =theirs → from | to
  =there → noBetter#0:of
  =unsure → result
  =wants → amount ×3
  =who → from
  All # together# → total
  First LastAll # together# – → saved.out | saved
  In your wallet, after the first → have.before | have ×2 | have.after | sub#0:most | sub#1:amount
  factsOf() sum#0 → amount | fee
  payments of # to → amount
  titleOf() short#0 → amount ×2
  useLack() → sub#0:amount | sub#1:most
ui/pay/all-between.ts
  =elsewhere → elsewhere
ui/pay/between.tsx
  .flexGrow → amount
  =shown → needs ×2 | cut | done
  title=<button → says
  was @# → was
ui/pay/brought.ts
  .amount → amount
  .figure → figure
  .place → draft.from
  =figure → arrives | amount
  =place → from
  =said → value
  =told → one
ui/pay/elsewhere.ts
  =field → target
ui/pay/form.ts
  # each → same
  # of the bill is nobody’s → left
  .amount → amount ×2 | each | noBetter#0:most ×2
  .toggle → add#0:p
  .who → to
  =asks → each
  =beginsLike → was
  =hears → to
  =outside → to
  =same → who.other
  =zero → from | amount
  The shares come to # more than the bill. → neg#0:left
  for # → asks
  usePayForm() useOn#1 → add#0:name
  usePayForm() useState#0 → amount
ui/pay/glass.tsx
  #ch → max·1 | max#1:value
  .amount → amount
  .name → was
  .onBlur → left
  .onChange → target.value | target
  .value → value
  =lack → short
  =leaves → amount
  =raise → short
  Collect() sum#0 → x.amount
  Collect() → says
  Remind Let it go → amount
  Sure() factsOf#1 → most
  Sure() mustSays#1 → to
  Sure() → waits
  You , not in it → shares
  Your part → each
  amount=<LimitNear → amount
  of=<Before → before
  off=<Hold → ready
  onChange=<input → target.value ×2 | target ×4
  onClick=<button → add#0:p ×2
  paid .id → before
  pay . → filled
  value=# pays# → value
  value=<Share → shares.each | shares
  value=<input → value
  words=<WalletCut → cut
  …of # is in# They ask for this → got | amount
ui/pay/here.ts
  useAsksMe() filter#0 → cut
  useAsksMe() useSomeRead#0 → elsewhere
ui/pay/limit-near.tsx
  =leads → most ×2 | today.left | today
ui/pay/limit-words.ts
  .amount → noBetter#0:left | noBetter#0:amount
  .when → from
  =next → from ×2
  =overLimit → left
  =raise → raise
ui/pay/lines.tsx
  .flexGrow → amount
ui/pay/more-words.ts
  .amount → amount ×4
  .waits → waits
  .was → was ×4
  .who → to
  =last → each
  =missed → each
  =next → each
  =nothingMoved → each | cut
ui/pay/phone.tsx
  .amount → amount ×2
  .from → from
  .name → was
  .to → to
  =done → done | max·0
  =lack → short
  =raise → short
  =share → shares.each | shares
  =shares → share
  =stands → needs
  Collect() sum#0 → x.amount
  Collect() → says
  Remind Let it go → amount
  Sure() factsOf#1 → most
  Sure() mustSays#1 → to
  Sure() → waits
  You , not in it → shares
  amount=<LimitNear → amount
  of # is in# They ask for this → each
  of=<Before → before
  off=<Hold → ready
  onChange=<input → target.value ×3 | target ×5
  paid .id → before
  press=<Hit → add#0:p
  value=# pays# → value
  words=<WalletCut → cut
  …of # is in# They ask for this → got | amount
ui/pay/shares.ts
  .mine → add#0:one | add#1:over
  =one → noBetter#0:div·floor | div#0:rest
  =over → sub#0:rest | sub#1:mul·half-up | mul#0:one | sub#0:over | sub#1:CENT
  =rest → sub#0:total | sub#1:typed
  =typed → add#0:n
  sameFor() → each
  sharesOf() set#1 → add#0:one | add#1:CENT
ui/pay/wallet-asks.tsx
  =useAsking → left
  WalletCut() heard#0 → shut.other
  onClick=<button → shut.other
ui/pay/words.ts
  # of → got
  .amount → amount
  .paid → add#1:amount
  =each → each
  =moneyOf → amount
  =next → each
  =owedOf → sub#0:amount
  =sum → x
  =timesOf → each
ui/phone-around/arrives.ts
  translate(#px, → left ×2
ui/phone-around/figures.ts
  .result → round#0:open ×2 | round#0:lost
  =a → abs#0:cents
  =at → min·1 | min#1:max·0 | max#1:then
  =began → entry | stop ×2 | target
  =open → result
  =trades → open
  =way → stop ×2 | target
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
  =reads → says
  =t → min#0:long | min#0:LATE_MS | long
  =textContent → says
  =turnTo → min·1 | min#1:to
  =wait → long
  Watch the tour<small>#s</small></button></foote → long
  guide() addEventListener#1 → was | target ×2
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
  ">#<div><b> → face
  </b></p><span class="mid">#</span><p class="foot end → up
  </small></div><span class="mid">#</span><div class="end">< → up
  </span><div class="end"><b>#</b><small class=" → price
  </span><p class="foot end"><b>#</b><small class=" → price
  <b>#</b></p><span class="mid" → plain#0:name
  <div class="pa-row" data-id="#"> → plain#0:id
  <div class="tile" data-id="#"><p> → plain#0:id
  <div><b>#</b><small> → plain#0:name
  <img src="#" alt="" draggable="false → plain#0:url
  =tile → face
  =way → toFixed·2
ui/phone-around/scenes.ts
  " style="top:#%"><i></i><span> → toFixed·2
  " width="3.300" height="#" rx=".4"/><rect stroke=" → toFixed·2 | max·0.6
  " width="3.300" height="#"/></g> → toFixed·2
  " y="#" width="3.300" height=" → toFixed·2 ×2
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
  Portfolio scenarios .begins → all | trades | coins | style.left | open | toFixed·2 | makes
  Set risk per trade .begins → toFixed·2 | price·1 ×2 | pulled ×2 | size ×2 | loss | gain
  V#"/><rect stroke="none" x= → toFixed·2
  s="scale"><div class="track" style="--a:#%"><i></i><em></em><u></u → toFixed·2
  stays"><span>Risk at stop loss</span><b>#</b></div><div><span>Size → dollars·10000
  sum # → open
  translateY(#%) → toFixed·2
ui/phone/add.tsx
  =own → from | to
  =ways → from
  Takes about → takes
  b=From your wallet to trading → most
  more=<Row → from
  warn=<Row → needs
ui/phone/came.ts
  =at → from ×2 | to ×2
  =from → max#0:EDGE
ui/phone/candles.tsx
  .v → price
  .x → left
  =a → max#0:o | max#1:c
  =body → max·2 | max#1:min·11
  =by → max·1
  =count → min#0:want | min#1:length
  =current → min#0:now | max#0:now | price | round·4 ×3 | grip.left | round·5
  =drawBar → max#0:px | min·1.5
  =i → max·0
  =lines → out
  =low → min·26
  =most → max·1e-9
  =move → toFixed·8
  =off → min·0.99
  =pitch → max#0:count
  =priceSteps → max·3
  =px → max·1
  =s → out
  =startBar → max·0
  =tall → min·21 | min#1:max·1
  =v → min·64 | mark
  =z → min#0:o | min#1:c
ui/phone/coin.tsx
  # a day → neg#0:carry
  # a day# – → neg#0:carry
  #, not checked → trigger
  #× usual → toFixed·1
  , follows by # → x
  .iv → last
  .step → last ×5
  24h volume → volume
  3 months → pct·1 | quarter ×2
  =HIGH → round#0:max·232 | max#1:min·310 | max#0:innerHeight | max#1:innerWidth
  =at → round#0:max·0 | max#1:min·1 | min#1:mark
  =coinOf → stop.trigger | stop
  =day → change24h
  =end → trigger
  =hi → high24h ×2
  =inTrading → amount
  =lo → low24h ×2
  =mine → stop.trigger | stop | targetFired.left | size
  =part → size
  =sellable → money.sale
  =sells → money.sale
  =wallet → amount
  Close# → amount
  From high → pct·0 | top.below
  Long Short × → pct·1 | share | stop | target
  Long Short → leverage
  Median daily move → pct·1 | usual
  Month → pct·1 | month ×2
  No price right now → lo | hi
  PhoneCoin() usePart#1 → week | month | quarter | closed | volume | usual | range.low | range.high
  Week → pct·1 | week ×2
  alert .step → last
  className=<small → share
  first at # → trigger
  volume=< → volume
  …Close Make it smaller Cover it Repair it → plain#0:words
ui/phone/deal.tsx
  =HIGH → round#0:max·210 | max#1:min·290
  Cover it sure main → stop
  This trade → figure.value | figure ×2 | sum | says ×3 | value
  Without a ## → many·8 | bare
  b=Now → many·8 | size
  className=<b → figure.value | figure | value
  className=<span → value
  liquidation=<DealChart → liquidation
ui/phone/dock-first.tsx
  =ask → rest
  =coin → value ×2
  =quote → mark
  =trade → value ×2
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
  =form → open | leaves
  =id → value
  =says → says
  =waits → late.waits ×2
  =watch → add#0:f
  =words → open
  Finds() createPortal#0 → plain#0:note
  Finds() map#0 → plain#0:x
  FoundRow() → plain#0:title
  move=<WhatSum → move
  of=<Face → ask
  title=<Answer → plain#0:title ×2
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
  Finger() priced#1 → price
  px,#px,0) → max·14
  translate(#px, → max·0
  translate3d(#px, → max·10
ui/phone/forms.tsx
  # # of ### until now → many·8 | x ×2
  # USDC → may ×2
  # away → pct·1 | far
  # fired# → many·8 | x
  # liquidation moves to# → risk.before | risk ×2 | risk.after
  # minutes → round#0:takes
  # of → many·8 | size
  # or more at its liquidati → end
  # or more → end
  # seconds → takes
  # until now# → size
  # → # No price → at
  #. It closes the trade by → stopAt
  . Count in # → to
  .availableAfter → freeAfter ×2
  .equity → equity ×2
  .exactAfterFree → after.free ×2 | after ×2
  .from → entry
  .price → trigger
  .room → room
  .shares → pct·1 | x
  .sizeStep → sizeStep ×2
  .sized → size ×2
  .stands → stop.trigger | stop
  .stop → stop ×3
  .value → add#0:value | add#1:adds | value ×2
  .words → keeps ×2
  =Say → plain#0:words
  =adds → mul·floor | mul#0:mul·floor | mul#0:free | mul#1:share | mul#1:lever
  =all → value
  =amount → cut#0:mul·floor | mul#0:have | mul#1:share ×2 | noBetter#0:mul·floor | mul#0:may
  =amountIs → noBetter#0:mul·floor | mul#0:may ×2 | mul#1:share ×2 | mul·floor
  =automatic → value
  =away → toStep·half-up | toStep#0:mul·half-up | mul#0:mark
  =bills → value ×2
  =brings → move
  =came → stop ×2 | target ×2 | lever ×4 | spread
  =canSpread → borrowed
  =changed → changed ×3
  =far → pct·1 | sub#0:div·half-up | div#0:price | div#1:mark
  =firstLine → stopAt
  =froms → from
  =give → noBetter#0:mul·floor | mul#0:base ×2 | mul#1:share ×2 | mul·floor
  =hasSafeTarget → target ×4
  =inDollars → mul·floor | mul#0:amount
  =lever → leverage
  =lines → stop
  =loss → makes | bare.stop | bare
  =lossIs → sum
  =m → risk
  =mark → mark ×5
  =mine → amount
  =nextVal → safeQuote | safeBase
  =over → size
  =part → min#0:div·ceil | div#0:typed | div#1:size
  =picked → value
  =price → target
  =safeDip → safeMoney
  =safeOn → safeMoney ×3
  =safeOrBillsUnread → safeMoney ×2
  =safeSetting → value ×2
  =safeSettingFeed → safeMoney ×2
  =sale → money.sale
  =sizingPx → worst | price ×2
  =standing → size ×2
  =stays → value
  =stop → stop
  =stopAt → stop.trigger | stop
  =stuck → plain#0:words ×2
  =sub → leverage
  =sum → amount ×2 | many·8 ×2 | x ×2
  =swapSizingPx → worst | price ×2
  =t → target.value | target
  =targetAt → draft.target | target.trigger | target
  =terms → value.leverage | value ×2
  =then → after
  =turnCoins → size | value | noBetter#0:value
  =usual → equity
  =value → away | trigger
  =wallet → money.sale
  =was → was | changed
  =way → from ×2 | to
  =ways → to | most | from
  All it costs, fees included → cost
  Arrives → arrives ×2
  At all take profitsAt take profit, ## Take profit → t
  Dollars in your wallet → dollars.before | dollars ×2 | dollars.after
  Est. PnL at stop loss → brings
  Est. fill → price
  Fee → fee
  Free to use after → after.free | after
  Free to use → before.free | before | after.free | after
  If the # fires, ##Without a #, at its liquidation#Without a  → s
  In this trade → before.margin | before | after.margin | after
  It begins at → price
  It brings, fees included → earns.amount ×2
  It follows → x
  It stands at → now
  Liquidation of all of it Liquidation → liquidation.after | liquidation
  Liquidation then Liquidation → now.at
  Loss at the → stopAt
  Minimum margin → keeps
  Move # from trading first → amount
  Price of one Price of one, on average → price
  Price of one → price ×2
  ShiftForm() useKnown#0 → safeMoney
  Size → size | value
  TradeFields() String#0 → lever
  TradeFields() useState#0 → lever | by | spread | stop ×2 | target ×2
  TradeFields() useTradeAmount#2 → amount
  TradeFields() useTradeAmount#4 → sizeStep
  TradeFields() useTradeAmount#5 → risk
  TradeFields() useTradeAmount#6 → share
  Unsent order from → was
  What is left, at its stop # → exits.stop
  Worth → value
  You get You get about → gets
  You get about → gets
  You get about, after fees → arrives.amount | arrives
  You keep → many·8 ×2 | left | have
  You pay at most You get at least → worst ×2
  Your # ## on our server, stays until now First take profit n → now
  Your position is only # → many·8 | size
  all # → many·8 | size
  all of # can go → all ×2
  answer=<GoBar → earns.amount ×2 | s | t | plain#0:words ×5 | gets ×2 | plain#0:problem | brings | after | arrives ×3 | many·8
  at # → price
  at=<LossLine → stopAt
  before=<LossLine → bare.stop | bare
  className=<i → earns.amount ×2
  className=<span → earns.amount ×2
  cost=<LossLine → abs#0:loss
  fills=Put into this trade Take out of this trade → picked
  have=Amount → most
  have=Close → size
  have=Loss at the ## Size Worth → div·floor | div#0:mul·floor | mul#0:free | mul#1:lever
  have=You sell → have
  means=Amount → amount ×3
  means=Close → size
  means=Loss at the ## Size Worth → risk | size | value
  means=You pay You sell → gives
  means=You sell → many·8 | amount
  never once# times# → price
  note=<GoBar → many·8 | have | most | may
  of # → many·8 | size
  of=<Chips → x ×2 | abs#0:x
  off=<GoBar → ready
  onBlur=<input → left ×3
  onChange=<input → target ×3 | target.value ×2
  onClick=<button → safeQuote | stop.trigger | stop
  open, #× → leverage
  press=<GoBar → ready
  says=<Finger → many·5 | size | s | t | brings
  set=How much of the trade → div·floor
  size=<LossLine → many·8 | size
  size=<SpreadField → size
  sub=#: # fired### has no ## Your # of ## Edit take profits Move  → many·6 | size | leverage
  sub=Close # ## → size
  to=<Away → price
  value=<input → value ×4
  worth → worth
  wrong=Amount → plain#0:words ×2
  wrong=Close → plain#0:words
  wrong=Loss at the ## Size Worth → plain#0:words
  wrong=You pay You sell → plain#0:words
  wrong=You sell → plain#0:problem
  …# seconds## minutes# → neg#0:amount | arrives | before | after
  …Loss at the , ## → was
  …Take it away → price ×2
  …can’t be read, it may have one → past
ui/phone/home.tsx
  .b → worth
  .d → did
  =Tile → far
  =a → openProfit
  =all → amount | day | change24h
  =amount → add#0:open
  =answer → rest
  =before → rest
  =coins → amount
  =confirmMost → most
  =day → add#0:a | add#1:b
  =gone → size
  =had → amount | add#0:a | add#1:b
  =ids → size | percent
  =leaving → leaving
  =lies → onItsWay
  =made → add#0:a | add#1:b
  =may → target
  =mine → day
  =more → cash
  =oneLineMode → next.wallet
  =open → account.openProfit
  =p → leverage | size | value | pct·1 | share | stop.trigger | stop ×2 | stop.covers
  =projected → result ×2
  =rest → needs
  =shut → next.wallet
  =start → volume
  =sum → add#0:a | add#1:b | v
  =trades → size | value ×2
  =trim → v | plus
  =useLines → amount
  =v → made
  =walk → next.wallet
  =wideOf → min·124 | min#1:max·64 | max#0:value | max#1:leverage
  =worth → add#0:a | add#1:b
  =worthOf → value
  =worthSaid → v
  OneLinePhoneNeed() → takes
  Since you left, # ago# In the last 24 hours → each
  Sum() cash#0 → result.profit | result | amount | openProfit
  b=<Line → value ×4 | borrowed.cents | borrowed | worth ×2 | add#0:worth | add#1:more | profit | pct·1 | share
  className=<span → change | change24h | result.profit | result | openProfit | share ×2 | profit | brings
  d=<Line → change | change24h | pct·1 ×2 | share ×2 | brings
  face=<Line → face
  lever=<Then → leverage
  mid=<Line → price | made
  mid=All your coins Other coins → rest
  more=<Title → from ×2 | made
  name=<Line → leverage ×2 | plain#0:words
  of=<At → where
  of=<Sign → sign
  out=<Me → out
  projected=<Track → price
  sub=<Line → many·5 ×3 | amount ×2 | had ×2 | value ×2 | price
  tone=<Small → change24h
  translate3d(#px,0,0) → min·0 | min#1:to
  was=<Then → value
ui/phone/index.tsx
  .have → have
  .id → from
  .leave → part ×2 | room ×2 | out
  .part → part
  .room → room
  .way → part
  =at → out
  =been → max·1
  =current → part
  =deep → max·0
  =even → have ×6
  =gone → out ×2
  =keep → out ×2 | max·0
  =live → out
  =low → out
  =pop → have | part ×2 | room
  =room → room
  =s → out
  =who → value
  =y → max·0 | min#0:most | min#1:top
  Phone() filter#0 → out
  Phone() useEffect#0 → have
  Phone() useState#0 → room | part
  Phone() visit#0 → room
  begin() set#0 → part
  top=<SheetIs → out
ui/phone/keyboard.ts
  .see → round#0:seen
  =by → max·0 | min#0:over | round#0:pan
  =tallest → max#0:tallest | max#1:full
  =watch → add#0:f
  inSight() → max#0:offsetTop
ui/phone/lens.tsx
  () addEventListener#1 → lost ×2
  =draw → min#0:edge
  =height → max#0:height | max#1:H
  =oldest → value
  =th → max·8
  =tw → max·8
  =until → max#0:until
  =up → max·0 | max#1:min·1
  =width → max#0:width | max#1:W
  Lens() useEffect#0 → add#0:told
ui/phone/liquid.ts
  #px → high
  () packTint#1 → to
  () set#0 → to ×2
  () uniform1f#1 → max·1
  () uniform3f#2 → high
  () uniform3f#3 → long
  () → lost ×2 | last ×3 | high | long | ahead ×3
  =H → round#0:high
  =dt → max·0 | max#1:min·80 | min#1:gap
  =far → max·0 | max#1:min·1
  =gap → last
  =h → max·2
  =k → min#0:FINE
  =list → high
  =moved → high
  =near → min#0:room ×2
  =px → min·1
  =renderFlow → high
  =sh → max·2
  =sw → max·2
  =top → min#0:end
  =turns → to
  =w → max·2
ui/phone/often.ts
  # or more → pct·1 | sub#0:div·half-up | div#0:stop | div#1:from
ui/phone/opens.ts
  =down → max·0
  =fills → amount ×3
  =from → min#0:at
  =keep → out
  =limit → max·0 | min#0:length
  =onOpen → add#0:f
  =refused → out.result | out
  =unsettled → out.result ×2 | out ×2
  order:# → ask | sent
  sale:# → ask
ui/phone/past/room.tsx
  =acts → stop
  Long Short → many·5 | size | profit
  Result → result
  className=<b → result | profit
  from=<Stands → from
  key=<Stands → from ×3
  volume=< → volume
  …Result before fees → market
ui/phone/pin.tsx
  =all → everything
  Back to the top → share
ui/phone/place.ts
  twice() → add#0:name
ui/phone/pool.tsx
  =R → min#0:r
  =current → max#0:current
  =of → effect
  =own → needs
  =spot → left
  Pane() useLayoutEffect#0 → add#0:current
  movers() → add#0:target
ui/phone/pro-book.tsx
  # #, # #### Ask Bid. ## . Your stop loss → price | total | size
  .total → total
  .width → toFixed·1 | min·100 | min#1:total
  =here → plain#0:price
  =inside → left
  =last → last | mark
  =most → max·1e-12 | max#0:total | max#1:total
  =on → max·4 | max#1:min·20
  =row → price
  =sizeIn → size ×2
  =spread → sub#0:price | sub#1:price
  =stop → price | sub#0:price | sub#1:price
  =sum → add#0:sum | add#1:size
  =tickStep → mark
  Last price # → last
  Last price ## No price → last
  Spread # → many·8 | spread
  aria-label=# #, # #### Ask Bid. ## . Your stop loss → price | many·8 | size
  data-price=# #, # #### Ask Bid. ## . Your stop loss → price
  key=# #, # #### Ask Bid. ## . Your stop loss → price
  of=Price grouping → many·10 ×2 | tickStep | mul·half-up ×2 | mul#0:tickStep ×2
  onClick=# #, # #### Ask Bid. ## . Your stop loss → price
  px,#px,0) → max·14
  translate3d(#px, → max·10
  …up to here Last price → price
  …up to here → many·3 | total
ui/phone/pro-hold.tsx
  .line → price
  .now → value
ui/phone/pro-pick.tsx
  onChange=<select → target.value | target
ui/phone/pro-way.ts
  .left → left ×2
  .watch → add#0:f
ui/phone/pro.tsx
  # open → many·8 | size
  .by → trail.by
  .left → left
  .leverage → lever
  =all → lev
  =far → pct·1 | sub#0:div·half-up | div#0:price | div#1:from
  =issue → plain#0:issue
  =next → size | value | noBetter#0:value
  =of → mark
  =used → size ×2 | margin | free
  At #, after fees# → s
  At all take profits At take profit → wins
  Available after → freeAfter
  Close Loss Size → value | many·8 | size
  Est. PnL after fee → earns.amount
  Est. fee → fee
  Est. fill → price | ask | mark ×2 | bid
  Leverage → pos.leverage
  Limit # · ## → many·8 | size
  Liq. price → liquidation.after | liquidation
  Margin → margin
  Order value → value
  Use → fits
  Worst price → worst
  You are → many·8 | size
  answer=<GoBar → many·8 | size | s
  className=<span → earns.amount
  der makes that smaller first. To close it, take Reduce only. → plain#0:warning
  disabled=One order more → most
  far=From To → mark
  far=Limit → mark
  far=Trigger → mark
  from # → trailAt
  key=Limit # · ## → price
  left=<ProBook → left
  mark=<End → mark
  mark=<SpreadField → mark
  mark=From To → mark
  mark=Limit → mark
  mark=Take profit → mark
  mark=Trigger → mark
  name=Limit # · ## → price
  near=<TargetList → mark
  note=<GoBar → free
  of=<Chips → pct·1 | x
  on=<Chips → trail.away
  onBlur=<input → left
  onClick=<button → fits
  set=Close in → size
  size=<SpreadField → size
  stops=<ProBook → trigger
  take=<DangerWords → size ×2 | size.amount
  text=Take profit → draft.target
  value=# distance# → trail.away
  value=<SpreadField → spread
  value=<input → value
  value=Distance in → trail.by
  value=Leverage → lev
  value=Take profit → draft.target
  …. The exchange moves it. → x
ui/phone/real.tsx
  # each → average
  =Sum → of
  =rows → result ×2
  Fees → neg#0:fees
  Funding → funding
  Reading… Show → others
  Win rate, # of ## → pct·1 | winRate
  of=<Sum → made | result ×2 | averageWin | averageLoss | total
  onChange=Public address → target.value | target
ui/phone/results.tsx
  # each → average
  .cut → value
  .untold → value
  =Sum → of
  =cut → money.cut
  Average R, # of ## → averageR
  Win rate, # of ## → pct·1 | winRate
  className=<span → averageR
  of=<Sum → result | averageWin | averageLoss | average | total ×2
ui/phone/roll.tsx
  =k → mark
  =p → value
  text=<Roll → p
ui/phone/room-activity.tsx
  # fee → fee
  =all → made
  =figure → cents
  =flat → result
  =h → abs#0:v
  =kept → value
  =lost → lost ×2
  =low → min·0
  =read → max·0 | min#1:left
  =sub → many·5
  =sum → cents
  =top → max·0
  =values → booked
  What each day brought → cents
  amount=<Made → amount ×2
  figure=Known subtotal · ### since ###, until ## → figure ×2
  more=<Title → sum
  savings=<Made → savings
ui/phone/room-markets.tsx
  =change → move
  =choices → volume
  =today → move
  Median move → pct·1 | middle
  d=<Line → far
  …traded → traded
ui/phone/room-money.tsx
  # arrives ( → moveOffer.arrives
  .amount → amount ×3
  =allShortfallInTrading → covered | outsideSafe ×2 | shortfall ×2
  =bills → value
  =blank → size | value | amount
  =configured → target ×2
  =form → amount
  =going → needs
  =held → amount
  =inTransitPos → inTransitToSafe ×2
  =less → billsTotal ×2 | add#0:part | add#1:worth | add#0:amount | add#1:amount
  =onlyByName → kept.left | amount
  =openSafeEdit → target | suggestedFromBills
  =passes → more.goes | room
  =pots → safeMoney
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
  Can be paid by name now Can leave now → worth | amount
  MoneyRoom() cash#0 → amount
  Move → moveOffer.amount
  PhoneBillAmount() cash#0 → amount
  amount=<PhoneBillAmount → amount
  amount=<PhoneSafeFigure → target | shortfall ×2 | outsideCents | outsideSafe | inTransitToSafe
  arrives (# USDC fee). → moveOffer.fee
  b=# so far# → booked
  b=<Line → value | amount
  billsNeed=<Pots → billsTotal
  className=<span → booked
  less → less
  onChange=<input → target.value ×2 | target ×2
  onClick=<button → safeMoney ×2
  repeat(#,minmax(0,1fr)) → max·4 | max#1:min·4 | min#1:length
  sub=<Line → says | from
  target=<Pots → target
  to=<Line → to
  …to pay by name → part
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
  =change → change | move ×2
  =coins → amount
  =cur → move
  =dotY → answer.change | result | move
  =ends → move
  =far → max·1 | abs#0:change
  =figure → add#0:all | add#1:would | all | dollars·0 ×2 | was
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
  Scrub() fillText#1 → min#1:mid_
  Scrub() useOn#1 → stop | target
  Words() useAt#0 → made | added
  className=<b → share
  if# → round#0:move
  now → all
ui/phone/sent.tsx
  =on → target
  =words → head
  Line() flatMap#0 → line.told
  data-sent=<div → out.result | out
  done .out → out
  …Take it back → words
ui/phone/sheet.tsx
  .amount → amount ×4
  .from → from
  .leaves → from
  .left → left ×3
  .nx → left | t.left
  .opacity → toFixed·3
  .out → out ×2
  .p → max·0
  .share → share
  .x → left ×2
  =current → out
  =f → face
  =fly → max·0 | max#0:v
  =glass → toFixed·3 | min·1
  =hide → face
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
  ask=<PhoneSureWallet → ask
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
ui/phone/slider.tsx
  =shown → max·0 | max#1:min·100 | round#0:at
  =to → target.value | target
  onKeyDown=<input → max·0 | max#1:min·100
ui/phone/study-draw.tsx
  Draw → short
  d=<Glyph → open ×2
  onChange=Words on the chart → target.value | target
  onClick=<button → picked
ui/phone/study-said.ts
  =MANY → raw
  =key → plain#0:word
ui/phone/study-stage.ts
  () calledOf#0 → used
  () drawImage#1 → max·0
  () figure#1 → value
  () loose#0 → value
  () near#1 → left ×2
  () values#0 → used
  () → picked | pointed | anchor
  .from → p
  .left → left
  .price → p
  .value → price | pointed
  .x → max·0 ×2 | min#1:x
  .y → max·0 | min#1:y | max#0:top | pointed
  =all → toFixed·2 | abs#0:by | toFixed·4
  =barTo → max·1 | max#1:min·42
  =d → picked
  =it → left
  =its → used
  =left → left
  =now → v
  =place → max·0 | min#0:x
  =said → value
  =strokeStyle → last
  =there → price
  =throwing → max#1:min·4 | min#1:speed
  =two → round#0:v
  =used → used
  =way → up | down
  =word → left
  VA .values → low | high
  lightInks() setFace#2 → round·4
ui/phone/study-thumb.ts
  .x → left
  =at → min#0:x | min#1:plot
  =free → abs#0:dy | abs#0:dx
  =held → min#0:x | min#1:plot
  =tm → min#0:plot | min#1:x
  =wheel → max#1:min·60 | min#1:deltaY
  =wide → max·24
ui/phone/study-way.ts
  .last → last ×2
  .strips → max·0 | max#1:min·3
  .volume → volume
  .watch → add#0:f
ui/phone/study.tsx
  .volume → volume
  .whole → current.whole
  =away → away ×2
  =far → div·half-up | sub#0:price | sub#1:from | div#1:from
  =had → picked
  =line → price
  =name → mark
  =picked → picked ×2
  =pull → toFixed·8
  =result → makes | price
  =run → price
  =within → max·4 | min#1:to
  Aimed() pct#0 → far
  Aimed() priced#1 → price
  Aimed() → pct·2
  Pulled() cash#0 → value
  Pulled() makes#0 → result
  Pulled() priced#1 → price
  Pulled() → plain#0:words
  Study() priced#1 → at
  Study() useLayoutEffect#0 → whole | picked
  Study() → plain#0:refused
  aria-pressed=<button → volume
  px,#px,0) → max·14
  translate3d(#px, → max·10
ui/phone/sure.tsx
  #Review order##. # → plain#0:no | changed | plain#0:words | value | fee
  .amount → amount
  =ends → x
  =figures → equity | equityAfter
  =go → preview.value | safeMoney | move
  =m → risk
  =pairs → from | neg#0:amount | to | arrives
  =raise → amount
  =red → stop
  =s → sale
  =safeDip → safeMoney
  =safeOn → safeMoney
  =sale → money.sale
  =sum → x ×2 | many·8
  =typed → x
  =was → before
  =who → to
  Available → free | freeAfter
  BeforeAfter() cash#0 → a
  For the next 24 hours → plain#0:line | plain#0:stays
  Hold to sell # → many·8 | amount
  Hold to send # → amount
  If SL fills at # → reach.price | reach
  In a fast market the loss can be larger. → plain#0:line
  Move from trading first → amount
  Move → amount
  Reading the price… → changed
  Reserved → marginUsed | marginUsedAfter
  Stop loss # · Est. loss → at
  Take profit at # → at
  Transfer() useKnown#0 → safeMoney
  Your wallet now after → dollars.before | dollars ×2 | dollars.after | many·8 ×2 | have | left
  at # → at
  className=<span → earns.amount | makes ×4 | stop | other.makes | other | reach.makes | reach | whole | limit.makes | limit | target
  from trading first Hold to send ##Hold to # ## withdraw move → plain#0:x | from
  its way, no second press needed Look once, then hold to sell → plain#0:bad | plain#0:no | plain#0:words
  key=<Fragment → price
  move .id → move
  off=<Hold → waits
  onChange=<input → target.value | target ×2
  onClick=<button → move
  …Cancel move Move from trading first Hold to send ##Hold to # → plain#0:words ×3 | to ×2 | changed | keeps | amount ×2 | arrives | takes | before | after | risk.before | risk ×2 | risk.after
  …Hold to ### → plain#0:allow
  …Your money now after Your money now once it fills after → price ×2 | many·8 ×3 | size ×3 | plain#0:value | value ×2 | worst | earns.amount | leverage | fee | arrives | at ×3 | makes ×4 | stop | other ×3 | other.price | other.makes | reach ×3 | reach.price | reach.makes | whole | limit.price | limit ×2 | limit.makes | target
  …Your wallet now after → many·8 | amount | price | value | fee | gets
ui/phone/taken.tsx
  .price → entry | target
  =SHARES → pct·1 | x
  =off → pct·1 | entry
  =often → mark
  =way → share
  At take profit → makes
  Closed ## → pct·1 | result
  Est. PnL at # ##Est. PnL at ## → makes
  Shared entry → entry
  Take profit → target
  Their #, ##Their ## → stop.price | stop
  Their liquidation price comes before their . → plain#0:trouble | plain#0:note
  Their take profit, # → target
  Their take profit, ## Their take profit → target
  Wait for # → own.waits
  Your entry → entry
  Your size → size | value
  answer=<GoBar → plain#0:trouble | size | value
  className=<span → result | makes ×2
  covers → part.covers | stop.part | stop
  mark=<End → mark
  means=Risk amount → risk
  name=Est. PnL at # ##Est. PnL at ## → at
  name=Their #, ##Their ## → stop.price | stop
  of → part.of | stop.part | stop
  off=<GoBar → size
  share=Risk amount → share
  text=<End → stop
  value=<End → stop
  …Copy link → stop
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
  =r → value ×2
  =room → max#0:mark | max#1:edge | min#0:mark | min#1:edge
  =size → size ×2
  =step → div·ceil | div#0:room
  =to → sub#0:at | sub#1:nudge | add#0:at | add#1:nudge
  =top → max#0:v | max#1:highPrice
  Entry → entryPrice
  Liquidation → pct·1 | room
  Then # ## short long → fee
  Then # → size
  Unrealized PnL → profit
  Where does the stop stand? → ifStop
  at # → price
  className=<b → ifStop
  className=<dd → profit
  className=<em → earns.amount | ifStop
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
  Liquidation → says
  aria-valuemax=Stop price → max#0:from | max#1:to
  aria-valuemin=Stop price → min#0:from | min#1:to
  height=<rect → max·1 | max·1.5
  translateY(#px) → toFixed·1
  y1=<line → price
  y2=<line → price
  y=<text → price
ui/phone/ten/land.ts
  =by → max#1:min·500
  translateY(#px) → toFixed·1
ui/phone/ten/offer.tsx
  =hour → value
  Unrealized PnL → hour.openProfit | hour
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
  .result → value ×2
  =gaps → it.result
  =hour → value
  result=<OutcomeView → it.result
  settled=<OutcomeView → settled
ui/phone/there.tsx
  , at worst # → worst ×2
  .leverage → min#1:FIRST_LEVER
  .says → all.makes | half.makes | many·5 | fresh.size | risk | mul·half-up | mul#0:risk | price
  .watch → add#0:f
  .worth → add#0:all | add#1:change
  =coins → amount | waits | price
  =has → add#0:n | add#1:amount
  =held → value
  =mark → mark
  =move → sub#0:div·half-up | div#0:price | div#1:mark
  =room → div·half-up | sub#0:at | sub#1:liquidation | div#1:at
  =stop → toStep·half-up | toStep#0:price
  At → main | at | move
  If you’re wrong there, of what you trade with → risk | mul·half-up | mul#0:risk
  If you’re wrong there, → pct·0 | FIRST_RISK
  Liquidated on the way, at #. This is the least it co → price | liquidation
  Says() cash#0 → there.change | there | worth
  Says() many#0 → fresh.size
  Says() pct#0 → move
  Says() → many·5 | pct·1
  So your is → many·6 | fresh.size | fresh.value
  The open wallet would have Everything you’d have – → change
  The open wallet would have Everything you’d have → worth
  To liquidation from there → pct·1 | room
  With a stop there, your waiting buys sells add . → plain#0:words
  Your # #, from now#The # you’d buy on the way# → coins
  Your # → many·5 | has
  Your , since you got in → own
  Your buy of # → many·5 | size
  add → does.more
  at # fills on the way. → price ×2 | main
  at # sells → main | price
  className=<b → there.change | there | change
  className=<i → move | all.makes | half.makes
  closes it on the way, at #. → stop.trigger | stop | target.trigger | target
  key=<p → price
  r fills on the way and is liquidated at #. This is the minimum los → price
  sells # → many·5 | size
  trade .stop → stop
  trade .when → stop
ui/phone/touch.ts
  =b → target
ui/phone/unsent.ts
  .was → was
  =isBegun → share | stop | target | spread
ui/phone/unusual.ts
  #× a usual day → toFixed·1
  =dayMove → move
  =saysOf → volume | toFixed·1
ui/replay/charts.tsx
  .y → equity
  =abs → abs#0:v ×2
  =allVals → equity ×2
  =areaD → toFixed·1 ×4 | equity ×2
  =bot → min#0:o ×2 | min#1:cl ×2
  =bw → max·3.5 | max·3
  =cl → closePrice ×2
  =clamped → max·0 | min#0:stepIndex | min#1:max·0
  =clearOf → max·9
  =count → min#0:length | min#1:length
  =diff → equity ×2
  =h → max#0:least | round#0:height
  =hi → openPrice
  =hiP → highPrice
  =labelYA → max#0:minLabelY | min#0:maxLabelY | min#1:labelYA
  =labelYB → max#0:minLabelY | min#0:maxLabelY | min#1:labelYB
  =lo → max#0:padVal | max#1:max·12 | openPrice
  =loP → lowPrice
  =markNum → closePrice
  =o → openPrice ×2
  =padP → max#1:max·0.0001 ×2
  =padVal → max#1:max·5 | abs#0:startEq
  =pathA → toFixed·1 ×2 | equity
  =pathB → toFixed·1 ×2 | equity
  =ph → max·50 ×2
  =pw → max·60 ×3
  =rough → max·1
  =slotW → max·1 ×2 | max#1:totalSlots | max#1:length
  =span → max·0.000001
  =spanMs → max·1
  =startEq → equity
  =there → equity
  =top → max#0:o ×2 | max#1:cl ×2
  =totalSlots → max·10 | max#1:length
  =w → max·120 | round#0:width
  =xOf → max·0 | max#1:min·1
  =yA → equity
  =yB → equity
  DualRaceChart() keptApart#0 → min#0:labelYA | min#1:labelYB
  DualRaceChart() keptApart#1 → max#0:labelYA | max#1:labelYB
  Equity comparison across ten minutes → equity ×2
  Est. liq # · → liquidationPrice
  MiniCandleChart() toPixel#0 → highPrice | lowPrice
  T0CandleChart() toPixel#0 → highPrice | lowPrice
  compactAxisUsd() String#0 → round#0:abs ×2
  compactAxisUsd() → toFixed·2 | toFixed·1
  compactPrice() String#0 → round#0:v
  compactPrice() → toFixed·2 | toFixed·3 | toFixed·5
  height=<rect → max·2 ×2
  transform=<g → toFixed·1 ×2
  translate(#, → toFixed·1 ×2
  width=<rect → max·0
  y1=<line → min#0:yA | min#1:yB | highPrice
  y2=<line → max#0:yA | max#1:yB | lowPrice
ui/replay/format.ts
  # of → amount
  =mag → abs#0:r
  =r → round·half-up | round#0:value | round#1:decimals | nearest#0:value ×2
  =signedUsd → value
  =usd → value
  =within → max#0:top | min#0:to | min#1:y
  at # → price ×2 | stopPrice | targetPrice
  compactSignedUsd() fixedDec#0 → div·half-up ×2 | div#0:mag ×2
  decisionGerund() quantity#0 → size
  decisionLabel() quantity#0 → size
  decisionLabel() usd#0 → amount
  decisionLabel() → leverage
  stop loss at # → stopPrice
  take profit at # → targetPrice
  to #× → leverage
ui/replay/happened.tsx
  # # # at ## .fee → fee
  .fee → fee
  .price → price
  .size → size
  .words → size
  =both → changed ×2
  =equity → equity | min#0:step | startEquity
  =fee → add#0:fee | add#1:fee
  =left → min#0:step | size
  =made → nearest#0:equity | nearest#0:startEquity
  =size → add#0:size | add#1:size
  What happened Estimated fills → fee | equity
  at # → price
  did() → size | fee
  holds() quantity#0 → size
ui/replay/index.tsx
  .address → from | made
  .book → from
  .copiedAt → made
  .endMs → value ×4
  .startMs → value ×4
  .traderChangeBeforeFunding → value.traderChangeBeforeFunding | value
  =accountTarget → unknown
  =activeStop → triggerPrice
  =it → value
  =loadFromAddress → value ×4
  =loadScenario → value ×2
  =now → value
  =ownOwner → value
  =run → value ×3
  =runDecision → value
  =v → target.value ×2 | target ×2
  =waitingForOwn → unknown
  =walletUsed → value.used | value
  Entry / Mark → entryPrice | markPrice
  Long Short → size | leverage
  Open positions → unrealisedPnl
  ReplayRoom() rememberReplay#0 → value
  ReplayRoom() rememberReplay#1 → value ×2
  ReplayRoom() setError#0 → value ×3
  ReplayRoom() setOwnAccount#0 → value ×2
  ReplayRoom() setResult#0 → result
  ReplayRoom() setScenario#0 → value ×3
  ReplayRoom() setSelectedSymbol#0 → value ×3
  ReplayRoom() setSummaries#0 → value
  ReplayRoom() useState#0 → result
  Stop → triggerPrice
  Unrealized PnL → unrealisedPnl
  className=<span → unrealisedPnl
  markPrice=<T0CandleChart → markPrice
  rp-pair-val # → unrealisedPnl
ui/replay/mobile-ticket.tsx
  .near → markPrice
  =accepted → toStep#0:cleaned | toStep#1:step
  =existingStops → triggerPrice
  =fee → div·ceil | div#0:mul·ceil | mul#0:notional | add#0:takerFeeBps ×2 | add#1:platformFeeBps
  =lev → min·10 | min#1:maxLeverage
  =needed → add#0:div·ceil | div#0:notional | add#1:fee
  =notional → mul·ceil | mul#0:sz | mul#1:quote
  =quote → ask | bid
  =size → size | toStep·floor | toStep#0:mul·floor | mul#0:size | toStep#1:lotSize
  =sz → toStep·floor | toStep#0:div·floor | div#0:cleaned | div#1:quote | toStep#1:lotSize
  =wrongSide → markPrice ×2
  Add # margin to → cleaned
  Add margin in dollars (free: → free
  Adds cash from the # available and keeps the → free
  Close → size
  Closes # → size
  MobileTicket() useState#0 → toStep·floor ×2 | toStep#0:div·floor | div#0:free | toStep#0:mul·floor | mul#0:free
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
  below above → markPrice | tickSize
  free cash (margin + fee); # is free at this minute. → free
  of # while the other version → tickSize ×2 | bid | ask
  standing stops on the # → size
  standing stops on your # → size
  stop at # → triggerPrice | tickSize
  stop on the # → size
  stop on your # → size
ui/replay/outcome.tsx
  # vs → changed.endEquity | changed
  , # away. → abs#0:distance
  .a → add#1:a | equityA ×2
  .b → add#1:b | equityB ×2
  .cents → add#0:cents | add#1:cents
  .holds → baseline.endEquity | equityA | changed.endEquity | changed | equityB
  .label → price
  .made → startEquity ×2 | changeA | changeB
  .pnl → realisedPnl
  .price → price ×3
  .size → size
  .word → price
  .words → size
  =at → toFixed·2
  =c → nearest#0:difference | nearest#0:made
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
  =referenceLine → changed ×2
  =scrub → toFixed·1
  =size → add#0:size | add#1:size
  =sum → abs#0:made
  =totalSteps → max·1 | min#0:frames.length | min#1:frames.length | min#1:changed
  =toward → round·half-up | add#0:from | add#1:mul·half-up | sub#0:to | sub#1:from | mul#1:toFixed·4 | round#1:figures
  All # markets · price movement# → cents
  Decided() → cents
  Difference → cents
  Fees .value → feesDiff
  Funding .value → fundingDiff
  Liquidation .value → liquidationDiff
  Long Short × → markPrice | diff
  Long Short → leverage
  Market rounding: → diff
  Markets moving → diff
  Markets that mattered → diff
  Realized · Rebate Fees · Rounding ## · After fees → realisedPnl
  Realized → gross
  Rebate Fees → sub#1:paid
  Rounding .value → rounding
  Rounding Each market rounds to the cent → diff
  Started at → startEquity ×2 | baseline.endEquity | changed.endEquity | changed
  Stop # → stopPrice ×2
  Stop ## .price → stopPrice
  The simulation declined this decision at the start. → changed ×4 | baseline.endEquity | changed.endEquity
  Total vs → difference
  Total → difference
  Trader’s estimated 10-minute change before funding · → gross | sub#1:paid | net
  Trader’s estimated 10m change # → traderChangeBeforeFunding
  VerdictSentence() → cents
  Where every dollar came from – → diff
  You started with Started at → startEquity
  Your stop at # → stopPrice
  at # → price
  changedFrames=<DualRaceChart → changed ×5
  className=<b → value ×2
  className=<span → diff ×2 | realisedPnl ×2 | changeB | changeA
  did nothing. Closing would have changed# vs ## · · of 10 min → cents | equityB | changeB | equityA | changeA
  difference=<VerdictSentence → difference ×2
  drove # of the gap across → abs#0:diff
  fillsFor() → changed
  groupActualFills() → size
  head=You started with Started at . Doing nothing ends in liquidat → cents
  liveMark=<MiniCandleChart → markPrice ×3
  more market markets → hiddenDiff | value
  ore funding · Realized · Rebate Fees · Rounding · After fees → realisedPnl
  referencePrice=<MiniCandleChart → price ×3
  rp-m-delta n # → diff | hiddenDiff
  rp-mkt-diff n # → diff ×2
  rp-ph-line-val # → diff | cents | difference
  rp-sm # → changeA | changeB
  rp-tbl-val n # → cents | difference
  stop at # was never reached. The → stopPrice
  vs # → baseline.endEquity
  vs → equityA | changeA | equityB | changeB | baseline.endEquity
  · 1m · # ## Long Short → value
  · After fees → net
  · · of 10 min vs Pause Resume × Skip to receipt → size
  · · of 10 min → cents
  …Markets moving By impact so far more market markets → size
  …Realized · Rebate Fees · Rounding · After fees → traderChangeBeforeFunding
  …Rounding Each market rounds to the cent → diff
  …more → cents
  …s of 10s → toFixed·1
  …vs → changed.endEquity | changed
  …· # ## Long Short → markPrice ×2
ui/replay/prices.ts
  .tickSize → tickSize
  =chosen → max#0:mid | max#1:tight | min#0:mid | min#1:tight
  =liq → liquidationPrice
  =mid → div·half-up | add#0:markPrice | add#1:liquidationPrice
  =offset → mul·half-up | mul#0:markPrice
  =tight → sub#0:markPrice | sub#1:offset | add#0:markPrice | add#1:offset
  suggestedStop() → toStep#0:chosen
ui/replay/receipt.ts
  .a → nearest#0:pricePnlA
  .adjustment → sub#0:net
  .b → nearest#0:pricePnlB
  .changeA → equity | startEquity
  .changeB → equity | startEquity
  .diff → sub#0:b | sub#1:a | sub#0:bCents | sub#1:aCents
  .equityA → equity
  .equityB → equity
  .gross → nearest#0:gross
  .paid → nearest#0:fee
  .remainingSize → size
  .remainingUnrealised → unrealisedPnl
  .rounding → sub#0:total | add#0:price | add#1:liquidation | add#2:fees | add#3:funding
  =a → nearest#0:breakdown.pricePnl | startEquity
  =addMove → add#1:delta
  =b → nearest#0:breakdown.pricePnl | nearest#0:changed | changed ×2 | startEquity
  =clamped → max·0 | min#0:stepIndex
  =closedQty → min#0:remainingSize | min#1:size
  =difference → sub#0:totalB | sub#1:totalA
  =displayedChange → nearest#0:end | nearest#0:start
  =equity → equity
  =fees → nearest#0:feesTotal | sub#0:fees | sub#1:fee
  =feesDiff → nearest#0:fees ×2
  =funding → nearest#0:fundingTotal | add#0:funding | add#1:realisedPnl
  =fundingDiff → nearest#0:funding ×2
  =heroDiff → equity ×2
  =hiddenDiff → add#0:sum | add#1:diff
  =idx → max·0 | min#0:stepIndex
  =keep → max·1
  =liquidation → nearest#0:liquidationPnl | sub#0:totalChange | add#0:priceTotal | add#1:fees | add#2:funding
  =liquidationDiff → nearest#0:liquidation ×2
  =markets → abs#0:diff ×2 | abs#0:a ×2
  =marketsSum → add#0:sum | add#1:diff
  =net → sub#0:gross | sub#1:fee
  =preT0Part → remainingUnrealised | div·half-up | div#0:mul·half-up | mul#0:remainingUnrealised | mul#1:closedQty | div#1:remainingSize
  =price → nearest#0:pricePnl
  =priceTotal → add#0:priceTotal | add#1:v
  =reducesInit → remainingSize | size
  =remainingSize → sub#0:remainingSize | sub#1:closedQty
  =remainingUnrealised → sub#0:remainingUnrealised | sub#1:preT0Part
  =rounding → sub#0:heroDiff | add#0:marketsSum | add#1:feesDiff | add#2:liquidationDiff | add#3:fundingDiff
  =rows → abs#0:diff ×2 | abs#0:a ×2 | add#0:key
  =settled → realisedPnl
  =sum → add#0:s | add#0:acc
  =sumRaw → add#0:s
  =total → endEquity | startEquity
  =totalA → baseline.endEquity | startEquity
  =totalB → changed.endEquity | changed | startEquity
  =totalChange → sub#0:equity | sub#1:startEquity
  =totalSteps → max·1 | min#0:frames.length | min#1:frames.length | min#1:changed
  =verified → differenceCents | baseline.startEquity | startEquity ×2 | changed.startEquity | changed ×2 | size | breakdown.pricePnl ×2
  futureStepComponents() addMove#1 → sub#1:unrealisedPnl | unrealisedPnl
  futureStepComponents() → remainingSize ×2 | remainingUnrealised ×2
  stepBreakdown() set#1 → markPrice
ui/replay/recent.ts
  .traderChangeBeforeFunding → traderChangeBeforeFunding ×2
  watchRecentReplay() → add#0:fn
ui/replay/replay-plug.ts
  $# margin on → amount
  . The existing # → size
  .after → liquidationPrice ×2 | div·ceil | div#0:mul·ceil | mul#0:size | mul#1:px | div#1:leverage
  .ahead → sub#0:aheadRaw ×2 | sub#1:fee ×2
  .aheadIfStop → ahead
  .aheadIfTarget → ahead
  .amount → amount
  .ask → ask
  .before → liquidationPrice ×3
  .bid → bid
  .budget → free
  .c → closePrice
  .change → sub#0:nextEquity | sub#1:startEquity
  .covers → div·floor | div#0:covered | div#1:size | size
  .entry → entryPrice
  .equity → startEquity ×3 | sub#0:startEquity | sub#1:fee
  .filled → preview.size
  .free → free ×3 | sub#0:free ×3 | sub#1:setAside | sub#1:margin | add#0:margin | add#1:fee
  .h → highPrice
  .ifStop → result
  .ifTarget → result
  .inTrading → startEquity
  .l → lowPrice
  .last → markPrice
  .leverage → leverage
  .liquidation → liquidationPrice
  .margin → margin ×2
  .marginUsed → marginUsed ×3 | add#0:marginUsed ×3 | add#1:setAside | add#1:margin ×2
  .mark → markPrice ×2
  .most → free
  .net → sub#1:fee ×2 | sub#0:div·half-up | div#0:mul·half-up | mul#1:shrinks | div#1:size
  .o → openPrice
  .of → add#0:size | add#1:size
  .openProfit → openProfit
  .part → size ×2
  .platform → platformFeeBps | platform
  .price → price ×3 | markPrice | preview.price
  .profit → unrealisedPnl
  .review → stopPrice | targetPrice | price
  .share → share | div·half-up | div#0:unrealisedPnl | div#1:margin
  .size → size ×4
  .sizeStep → lotSize
  .stop → stop
  .stopPrice → stop ×2
  .target → target
  .targetPrice → target ×2 | targetTo
  .trigger → triggerPrice ×5
  .v → baseVolume
  .value → mul·half-up | mul#0:size | mul#1:markPrice
  .venue → makerFeeBps ×2 | takerFeeBps ×2
  .watch → add#0:cb ×3
  .whole → share
  =accepted → toStep·half-up | toStep#0:price | toStep#1:step
  =aheadRaw → mul·half-up ×2 | mul#0:size ×2 | sub#0:trigger | sub#1:markPrice | sub#0:markPrice | sub#1:trigger | add#0:sum | add#1:size | add#1:markPrice | add#1:trigger
  =amt → amount
  =bothFees → add#0:fee | add#1:mul·half-up | mul#0:size | mul#1:exit
  =bps → add#0:venue | add#1:platform
  =brings → sub#1:fee
  =budget → mul·floor | mul#0:free | mul#1:size.amount | mul#1:size
  =c → closePrice
  =capLoss → sub#1:margin
  =closingTriggerCover → min#0:size | min#1:total
  =covered → sub#0:size | sub#1:remaining
  =dangers → stop
  =dist → sub#0:refPrice | sub#1:stop
  =equity → add#0:equity | add#1:more
  =equityDelta → add#0:equityDelta ×2 | add#1:posDelta ×2
  =excess → add#0:margin | add#1:unrealisedPnl | sub#1:keeps
  =fee → div·half-up | div#0:mul·half-up | mul#0:value | mul#1:bps | mul·half-up | mul#0:size ×2 | mul#1:trigger ×2 | add#0:sum | add#1:mul·half-up | add#1:rate | taker ×2
  =fits → add#0:mul·floor | mul#0:fitsBase | mul#1:px ×2 | add#1:mul·floor | mul#0:size
  =fitsBase → toStep·floor | toStep#0:div·floor | div#0:fitsNotional | div#1:px | toStep#1:lot
  =free → add#0:free | add#0:margin | add#1:more
  =freeDelta → add#0:freeDelta ×2 | add#1:posDelta ×2
  =h → highPrice | max#0:h | max#1:h
  =ifStop → sub#0:mul·half-up ×2 | mul#0:size ×2 | sub#0:stop | sub#1:px | sub#0:px | sub#1:stop ×2
  =ifTarget → sub#0:mul·half-up ×2 | mul#0:size ×2 | sub#0:target | sub#1:px | sub#0:px | sub#1:target ×2
  =initial → div·ceil | div#0:value | div#1:leverage
  =isClosingTrigger → triggerPrice
  =keeps → max#0:initial | max#1:mul·ceil | mul#0:value
  =l → lowPrice | min#0:l | min#1:l
  =lev → round#0:leverage ×2 | leverage ×3 | min·10 | min#1:maxLeverage
  =liq → liquidationPrice
  =lot → lotSize ×2
  =margin → div·ceil | div#0:openingValue | div#1:lev
  =marginUsed → sub#0:marginUsed | sub#1:margin
  =more → sub#0:net | sub#1:profit
  =net → sub#0:raw | sub#1:fee ×3 | add#0:unrealisedPnl | add#1:aheadRaw | sub#0:rawPnl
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
  =posDelta → sub#0:effectivePnl | sub#1:unrealisedPnl ×2 | sub#0:rawPnlAt
  =positions → mul·half-up ×2 | mul#0:size ×2 | mul#1:markPrice ×2
  =profitAt → add#0:unrealisedPnl | add#1:size | add#1:markPrice
  =px → price ×2 | bid ×4 | ask ×4 | markPrice ×2
  =rate → add#0:div·ceil | div#1:lev | add#1:div·ceil | div#0:bps
  =raw → margin
  =rawPnl → div·half-up | div#0:mul·half-up | mul#0:gross | mul#1:sz | div#1:size
  =remaining → size | sub#0:remaining | sub#1:take
  =removable → toStep·floor | toStep#0:raw
  =rests → price ×3 | ask | bid
  =room → div·half-up | sub#0:markPrice | sub#1:liquidationPrice | div#1:markPrice
  =share → div·half-up | div#0:mul·half-up | mul#0:all | mul#1:part | div#1:size
  =shrinks → sub#0:size | sub#1:openingSize
  =size → size
  =stopInfo → taker
  =stopPx → entryPrice | stop
  =sz → size | max#0:lotSize | max#1:toStep·floor | toStep#0:mul·floor | mul#0:size ×2 | mul#1:share | toStep#1:lotSize | mul·floor
  =ta → triggerPrice
  =take → min#0:remaining | min#1:size
  =targetInfo → taker
  =targetPx → target
  =tb → triggerPrice
  =total → add#0:sum | add#1:size
  =totalFee → add#0:totalFee | add#1:fee
  =v → baseVolume
  =val → mul·half-up ×3 | mul#0:sz ×2 | mul#1:px ×3 | mul#0:size
  =value → abs#0:mul·half-up | mul#0:size ×3 | mul#1:markPrice ×2 | mul·half-up ×2 | mul#1:px
  =wrongSide → markPrice ×4
  At most # can be removed while kee → removable ×2
  Close # of → mul·half-up | mul#0:share
  Dollars .amount → startEquity
  Dollars .value → startEquity
  Needs # free margin; → add#0:margin | add#1:fee
  Only # is free to add at this m → free
  Stop must sit above # for a short. → markPrice
  Stop must sit below # for a long. → markPrice
  Take profit must sit above # for a long. → markPrice
  Take profit must sit below # for a short. → markPrice
  free margin; # is free at this minute. → free
  maxNotionalForFree() → div·floor | div#0:budget | div#1:rate
  once() share#0 → unrealisedPnl | margin
  resolveSize() → toStep·floor ×4 | toStep#0:size.amount | toStep#0:size | toStep#1:lot ×4 | toStep#0:div·floor ×3 | div#0:size.amount ×2 | div#0:size ×2 | div#1:refPrice ×2 | div#0:notional | div#1:dist
  summaryFor() → size
  to #× → leverage
ui/room-command.ts
  =c → borrowed
  =from → borrowed
  =reads → ask
  =x → rest
ui/rooms/borrow/laptop.tsx
  =owes → owed
ui/rooms/borrow/parts.tsx
  # repaid. → min#0:amount | min#1:owed
  , # of your → most
  .now → value
  =Came → done
  =allNo → owed
  =behind → behind
  =open → open ×3
  =sells → least
  =sold → sold
  Amount owed → noLess#0:owed
  Available to borrow: # more. → noBetter#0:room
  Available to borrow: #, → noBetter#0:room
  Collateral → behind | coin
  Last request unconfirmed ( → open.amount | open
  Repay # → min#0:amount | min#1:owed
  Sold() soldSays#0 → value
  Sold() when#0 → value
  …Borrowing…Hold to borrow ## Hold to borrow → least
ui/rooms/borrow/phone.tsx
  =owes → owed
ui/rooms/borrow/to-pay.tsx
  # borrowed. Move it to you → amount
  # is the minimum, so → least
  , and you owe # already → noLess#0:owed
  =amount → max#0:missing | noLess#0:least
  =kept → toPay
  =missing → sub#0:leaves | sub#1:has
  =most → toPay.most | toPay
  =read → toPay.most | toPay
  =rest → sub#0:amount | sub#1:missing
  Free in Trading → noBetter#0:has
  Hold to borrow # → amount
  On, up to # owed in total. Your wall → most
  Transfer fee → noLess#0:fee
  You borrow → amount
  is the minimum, so # of it stays in Trading. → rest
  loan would go over your limit of → most
  …loan would go over your limit of → amount
  …plus interest → amount
ui/rooms/borrow/words.ts
  # as collateral. Locked un → needs | coin
  , # from here. The exchange → fall
  .behind → add#0:behind | add#1:needs
  .fall → sub#1:div·ceil | div#0:owed | div#1:holds
  .free → sub#0:free | sub#1:needs
  .price → div·ceil | div#0:owed | div#1:mul·floor | mul#0:behind | mul#1:sellsAt
  : # sold, → amount | coin
  =behind → behind
  =costSays → noLess#0:cost
  =day → div·ceil | div#0:mul·ceil | max#0:owed | mul#1:yearly
  =holds → add#0:sum | add#1:mul·floor | mul#0:mul·floor | mul#0:behind | mul#1:price | mul#1:sellsAt
  =lacks → sub#0:div·ceil | add#0:owed | add#1:amount | div#1:most | sub#1:worth
  =lost → max#0:most | max#1:soldBelow
  =many → round·8·ceil | round#0:amount
  =needs → round·8·ceil | round#0:div·ceil | div#0:lacks | div#1:price
  =only → behind
  =owed → add#0:owed | add#1:amount
  =pays → min#0:amount | min#1:owed
  =share → mul#0:part | mul#2:way | round#1:places | round#2:way
  =theirs → free | behind
  =worth → add#0:worth | add#1:mul·floor | mul#0:behind | mul#1:price
  Liquidation if your collateral falls # together. The exchange c → fall
  Maximum # against your → noBetter#0:room
  Minimum #. → least
  Only # available in Trading. Tr → max#0:mayLeave
  about # → noLess#0:value
  falls below $#, → price
  for the minimum loan of #. → least
  sold, # off your loan. → nearest#0:offLoan
  takes() → max#0:needs | min#0:free | min#1:round·8·ceil | round#0:mul·ceil | mul#0:needs
ui/rooms/card/asks.tsx
  Hold to pay # → amount
  asks for # → amount
  asks for → amount
  costs=<RaiseLimit → amount
ui/rooms/card/collect.tsx
  onChange=Printed code → target.value | target
ui/rooms/card/laptop.tsx
  =fresh → open
  =making → makes
  lost=<Waits → lost
  makes=Get card → makes
  onClick=<button → open
ui/rooms/card/metal.tsx
  = → to
  =leave → current.to
  =move → to
  =on → to
  =rests → abs#0:to
  =step → toFixed·4 ×3
  =tx → min·1 | min#1:max·0
  =ty → min·1 | min#1:max·0
ui/rooms/card/more.tsx
  =limitOf → amount
  Left without asking more from ## → left
  Limit Per day any 24 hours → limit
  One purchase, up to # → limit
  Paying · Approved by youApproved by @## → amount
  of # left → limit
  onChange=Card name → target.value | target
  · # of → left
ui/rooms/card/parts.tsx
  # on hold. → held
  .height → max·7 | max#1:amount
  .name → target.value | target
  .perAuthorizationLimit → amount | most
  .shop → target.value | target
  .width → max·2 | max#1:amount
  =done → amount | repair
  =most → amount | max·1 | max#1:amount
  =ok → most
  =refill → amount
  Available to spend → figure
  Declined: , → says
  Declined: → amount
  Lately() cash#0 → sum
  Raise limit to # → amount
  Weeks() cash#0 → amount
  Your cards → open
  disabled=<button → makes ×2
  onChange=Card name → target.value | target
  purchases → amount
  value=<Most → most
  …Request a refund by #.# → says
  …in refunds deducted. → cameBack
ui/rooms/card/phone.tsx
  =making → makes
  lost=<Unread → lost
  makes=Get card → makes
ui/rooms/card/refill.tsx
  # is on its way → arrives
  =all → add#0:lack | add#1:fee
  =from → from
  =isComing → to
  =lack → sub#0:price | sub#1:has
  useRefill() useKnown#0 → trading
ui/rooms/card/share.tsx
  @# has this name now. → changed
  Per day any 24 hours → limit
  onChange=Card name → target.value | target
  onChange=Who pays with it → target.value | target
ui/rooms/card/shop-pass.tsx
  =room → closed
ui/rooms/card/state.ts
  # refunded to Spending. Th → cameBack
  # refunded → cameBack
  .lost → lost
  .repair → repair
  .reportLost → lost
  =backOf → cameBack
  =counts → amount
  =moneyOf → amount ×2
  =sumOf → amount
  Paid, then refunded .amount → cameBack
  placesOf() cmp#0 → amount
  placesOf() cmp#1 → amount
ui/rooms/card/trouble.tsx
  =letterOf → amount
  =others → here
  Included: merchant, → amount
  onChange=<textarea → target.value | target
ui/rooms/card/wallet.tsx
  # spent in the last 24 hou → spent
ui/rooms/family.tsx
  .after → sub#0:has | sub#1:takes
  .missing → sub#0:takes | sub#1:has
  =a → mul·half-up | mul#0:share
  =brief → of
  =canUse → noBetter#0:of
  =timer → min#0:everyMs | min#1:SOON_MS
ui/rooms/fees/parts.tsx
  # on → fee
  # to → trading
  .exchange → waits.exchange | waits
  .ours → sub#0:waits.ours | sub#0:waits | sub#1:postOnly
  .places → max·2
  =Cells → percentOf#0:exchange | percentOf#0:ours | add#0:exchange ×2 | add#1:ours ×2
  =a → mul·half-up | mul#0:share | mul#1:THOUSAND
  =fees → money.fees
  =here → here
  =leaving → leaving | fees
  =onThousand → usd· | a
  =rows → trading
  Exchange → percentOf#0:cost.exchange | percentOf#0:cost
  Futures, from → next.volume
  INTAFACED → percentOf#0:fee | percentOf#0:cost.ours | percentOf#0:cost
  Leader → percentOf#0:cost.leader | percentOf#0:cost
  Leader() → add#0:cost.exchange | add#0:cost | add#1:cost.leader | add#1:cost | add#2:cost.ours | add#2:cost
  Leader’s usual part → percentOf#0:usual
  Maker .rate → waits
  Maker → next.waits
  Moving() map#0 → fee
  On → usd·0 | THOUSAND
  Order Exchange INTAFACED You pay On → postOnly
  You: → volume
  more=<Line → takes
  of=The trading fees → money.fees
  on # → usd·0 | THOUSAND
  to # → wallet
ui/rooms/get-paid/buying.tsx
  # refunded# → amount
  , to → leader
  =mine → buys
  =months → min#0:picked | min#1:months
  Hold to pay # → amount
  Pay # now → amount
  Payments → next.amount
  call=<ChatWindow → done
  one-time . Includes # on #.# the group → each ×2
  trading=<Trades → trading
  …one-time , to → amount
  …one-time . Includes # on #.# the group → amount
ui/rooms/get-paid/invoice.tsx
  .count → target.value | target
  .each → target.value | target
  .words → target.value | target
  =LinesOf → each ×2
  =billFor → invoice.to
  Create invoice for # → amount
  onChange=<input → target.value ×2 | target ×2
  value=Price of line ## → each
ui/rooms/get-paid/kit.tsx
  .run → done
  ent## · refunded## · # refunded## · sent without a purchase# → amount
  of=<Letter → from
  …# · refund not sent## · refunded## · # refunded## · sent wit → from
ui/rooms/get-paid/month.tsx
  .height → max·9 | max#1:amount
  =most → max#0:top | max#1:amount
  =noon → min#0:now
  Today → amount
ui/rooms/get-paid/offer.tsx
  # Nobody is charged meanwh → says
  .more → offer.amount
  Change() useState#0 → amount
  None since yesterday. → got
  call=<ChatWindow → done
  for # → to
  onChange=One per line: name and paid-until date → target.value | target
  onClick=<button → amount
  wallet=<PaysTo → wallet
  …Invoice # for ### per member# One-time payment → amount
ui/rooms/get-paid/paid-into.tsx
  =isNow → wallet
  =isOther → wallet
  =links → moved
  =open → wallet ×3
  From → wallet
  Open # to use it now → wallet
  Paid into # from → wallet
  Paid into → wallet
  …From → wallet
ui/rooms/get-paid/receipt.tsx
  =canTrade → wallet
  =leaving → leaving
  =left → left
  Cancel the refund of # → amount
  From wallet → wallet ×2
  From → from | amount
  Invoice → to
  onClick=<button → amount
ui/rooms/get-paid/room.tsx
  1 payment# payments# → amount
  =make → done
  =open → moved
  =purchase → buys
  Create a link people can pay with. Sell something else → trading
  Scheduled, next 31 days → amount
  key=<button → amount
  of=<Letter → leader | to
  onChange=Product and price → target.value | target
  past due Access ends unless they pay. Nothing for you to do. → amount
  trading=<TradingPage → trading
  …Get paid → says
  …No name yet → amount
  …one-time → amount ×3
ui/rooms/get-paid/says.ts
  .amount → add#0:amount | add#1:amount
  You keep #. → sub#0:left | sub#1:amount
ui/rooms/get-paid/trading.tsx
  =wallet → wallet ×3
ui/rooms/get-paid/web.tsx
  , refunded #. → refunded
  .wallet → shop.wallet
  OrderRow() cash#0 → amount
  Pays into → wallet ×2
  Saved. Received #, refunded → got
  of=Your wallet → shop.wallet
  onChange=Shop address → target.value | target
  onChange=Shop name → target.value | target
  wallet=<PaysTo → wallet
ui/rooms/group/edit.tsx
  .name → target.value | target
  .volume → volume24h
  =found → volume ×2
  =mine → made
  =names → open
  =ready → made
  onChange=<input → target.value ×2 | target ×2
  onChange=Add a market → target.value | target
  onChange=Your desks → target.value | target
  onClick=<button → add#0:id
  onKeyDown=Add a market → add#0:m.id
ui/rooms/group/page.tsx
  # now → running
  # still open, not counted: → open
  # to → from
  .is → value
  =count → max·1
  =high → max·0.8 | abs#0:net
  =left → abs#0:off
  =most → max·0 | abs#0:net
  =net → net
  =o → target
  =read → value
  =signed → usd·2 | of
  =sure → unknown
  =volume → volume24h
  =zone → abs#0:off
  Best trade → best
  Every futures trade closed on #, #.# After fees and funding. → net
  Last # of ## Each trade → net
  Lost → losses
  Sessions() listed#0 → sessions
  Sessions() listed#1 → now
  Won → gains
  Worst trade → worst
  className=<span → net
  unding and part closes on those so far: #. → taken
  useVolume() short#0 → volume
ui/rooms/group/parts.tsx
  .all → add#0:exchange | add#1:leader | add#2:ours
  .places → max·2
  =alone → add#0:mul·half-up | mul#0:exchange | mul#1:dollars ×2 | add#1:mul·half-up | mul#0:alone
  =c → cost
  =exactly → usd· | a
  =free → free
  =linked → value
  =trade → add#0:leader | add#1:ours
  Led by wallet → leader ×2
  Sees() costsOf#0 → cost
  Size of the trade → money·0 | s
  Without the group you pay #. → alone
  Without the group you pay the same #. → here
  You agree to the app fee once: # on a trade like this, an → percentOf#0:trade
  You can use # → free
  a trade like this, and never more than # on any order. → percentOf#0:most
  about $ → money·0 | mul·half-up | mul#0:leader
  costsOf() map#0 → mul·half-up | mul#0:share | mul#1:dollars
  costsOf() → exchange | leader | ours
  each time you buy or sell for $ → money·0 | size
  earns # each time you buy or sel → mul·half-up | mul#0:cost.leader | mul#0:cost
  ee to the app fee once: never more than # on top of the exchange’s → percentOf#0:most
  of=<Line → leader
  of=INTAFACED → ours
  of=The exchange → exchange
  onClick=<button → others
  style=<i → exchange | leader | ours
  title=<span → leader
  …each time you buy or sell for $ → all
ui/rooms/leaves-anywhere.tsx
  =fresh → value
  LeavesAnywhere() then#0 → add#0:key
ui/rooms/leaves.tsx
  =codes → value
ui/rooms/limits/parts.tsx
  # more can go → amount
  # of your → wentOut
  , from # → from ×2
  =goes → value
  =now → open
  =part → min·1 | min#1:wentOut
  =paused → value
  Can’t go before # → from
  Lines() cash#0 → amount
  No limit → wentOut
  Off() → value
  Set for # → from
  from → from
  key=<Another → value ×2
  or promised.#Up to # in any 24 hours. Nothing has gone yet.# → from
  ward=<Another → value
  ward=<Used → value
ui/rooms/loose.tsx
  .amount → amount | worth
  =says → done
  CameLoose() cash#0 → amount
  CameLoose() map#0 → from ×2
ui/rooms/passes/barcode.tsx
  .height → min·220
  .x → index
  =along → high
  =each → max·1
  =one → high
ui/rooms/passes/choose.ts
  .face → face
  .stays → stays
  .toPay → toPay
  =by → toPay ×2 | stays ×2
  choicesFor() Number#0 → toPay ×2
ui/rooms/passes/parts.tsx
  # of the → sub#0:bill | sub#1:face
  # stays on the pass → stays
  # still to pay at the till → toPay
  .face → face
  =ids → value | left
  =lacks → sub#0:face | sub#1:has
  =no → face
  =of → face
  =one → value
  =over → face
  =paid → min#0:bill | min#1:face
  Hold to pay # → face
  I paid # with it → paid
  No pass for exactly #. The nearest: → price
  None → face
  One() cash#0 → face
  Pass → face
  Ready() isZero#0 → left
  Shops() map#0 → about
  Stays on the pass → stays
  Still to pay at the till → toPay
  This pass was worth #. → face
  This shop has no pass near → price
  You pay now → face
  Yours() → value
  costs=<RaiseLimit → face
  dim=<Letter → left
  key=<Ready → used
  key=<button → face
  left of #, as you entered it → face
  lost=<Ready → lost
  of the # is still to pay at the t → bill
  onClick=<button → face
  onSubmit=<form → sub#0:face | sub#1:left
  placeholder=<input → left
  …left → left | face
  …on this passleft of #, as you entered it# → left
ui/rooms/passes/phone.tsx
  =isNew → value
ui/rooms/passes/till.tsx
  …left → left
ui/rooms/pay/abroad.tsx
  # came back → amount
  # came back. → refunded
  # left your wallet → amount
  # of it came from savings. → savings
  # of it, at most 2% → ours
  , # of it for us → ours
  .places → max·2
  .price → said
  .savings → savings
  =both → amount
  =dollars → usd· | of
  =has → sub#0:most | sub#1:saved
  =lacks → amount
  =limit → amount
  =local → money·2 | amount
  =most → most
  =of → add#0:refunded | add#1:amount
  =over → amount
  =part → of | nearest#0:of
  =pay → price
  =price → price
  AbroadReceipt() dollars#0 → amount
  AbroadReceipt() → total ×2
  Ask() local#1 → total | amount
  Hold to pay # → amount
  It is #. → amount
  None# of it, at most 2%# … → amount
  One payment to a shop can be → most
  Paid lately → total
  Rate → money·4 | perDollar
  You pay → amount
  costs=<RaiseLimit → amount
  onChange=<input → target.value | target
  …Hide code Show code to scan → amount | about
ui/rooms/pay/bring.tsx
  # leaves → amount
  $ All → takes
  , including a # fee. → fee
  .fee → noLess#0:fee
  .from → from
  .has → noBetter#0:most
  .left → sub#0:ROUND | noLess#0:lacks
  =fee → noLess#0:fee
  =isFree → spend | add#0:round | add#1:safe | fee
  =isOut → from | to
  =lands → sub#0:most | sub#1:fee
  =leaves → noLess#0:lacks
  =leavesFor → add#0:arrives | add#1:fee
  =way → from | to
  Quick amounts → one
  Review # transfer → arrives
  You receive # → arrives
  key=<Much → from
  needs=<Much → noLess#0:needs
  onBlur=Amount to receive in your wallet → left
  useSafeLacks() → shortfall
  useTopUp() useLive#0 → spend.trading | spend
  value=Amount to receive in your wallet → value
  …available → most
ui/rooms/pay/camera.tsx
  =ratio → min·1 | max#0:videoWidth | max#1:videoHeight
ui/rooms/pay/flowing.tsx
  .amount → amount ×2 | sub#0:most | sub#1:leaves
  .from → from ×2
  .to → to ×2
  hidden=<div → bare
ui/rooms/pay/invoice.tsx
  .firstMs → due
  .k → target.value | target
  .savings → savings
  =changed → changed
  =me → used
  =partner → preview.wallet
  =ready → lost
  =similar → due
  =useSpending → amount | spend
  =waits → preview.wallet
  Due → due
  From savings · → is
  From your wallet From Spending → all
  From your wallet · → all | sub#0:all | sub#1:is
  Only # can still be set aside t → left
  Only # more can leave Spending → left
  Scheduled for → long
  This transfer needs → debit
  Total · → all
  data-text=<span → value
  off=<Hold → left
  onChange=<input → target ×3 | target.value
  onChange=Original invoice → target.value | target
ui/rooms/pay/laptop.tsx
  =due → open
  =fresh → open | all.done
  more=<Title → sum
  of=<OpenOnes → open
ui/rooms/pay/next.tsx
  .amount → add#1:amount | amount
  .at → from
  =bills → value
  =isPaused → waits
  =planned → each
  Scheduled · Next # days# Paused · Account frozenDue · Next # .sum → add#1:amount
  payments of # → amount
  …from ## → amount
ui/rooms/pay/open.tsx
  .open → needs
  =done → done
  =gone → each
  =next → each
  No payments yet. → says | amount ×2
  Pay → amount
  Pending payments → amount | each
  Remind · # → amount
  of → each
  requested # → amount
ui/rooms/pay/parts.tsx
  # more than your wallet ba → lack
  .amount → saved ×2 | sub#0:most | sub#1:saved | besides
  =all → spend
  =besides → amount | spend
  =heldToday → today
  =lack → asked.amount
  =none → most ×2 | amount
  =sendsNow → left | most
  =take → to | amount
  =useHasCard → closed
  Bill Cancel Done → amount
  Confirming payment Hold to retry the same paymentHold to ret .off → ready
  Formerly @# → was
  Hold to pay # → amount
  Hold to retry # → amount
  Send #to → amount
  Shop pass · → shop.about
  You can spend You can spend now → sum
  onChange=Pay to → target.value | target
  title=<Go → amount
  to # → to
ui/rooms/pay/passes-in.ts
  =has → closed
ui/rooms/pay/pay-from.tsx
  .lacks → most | costs
  .tooMuch → most
  =bringFor → noLess#0:short
  =freeOf → sub#0:most | sub#1:saved
  =lacks → costs
  =left → sub#0:costs | noBetter#0:has | noBetter#0:saved
  =savings → sub#0:costs | sub#1:wallet
  =savingsFirst → savings | beside | saved | noBetter#0:saved
  =wallet → noBetter#0:has
  =wants → sub#0:to | sub#1:rest
  From savings → savings
  From your wallet → wallet
  One bill from your wallet can be # at most. → bill.most
  One pass can be # at most. → pass.most
  Your wallet and savings are # short. → noLess#0:short
  Your wallet is # short. → noLess#0:short
  is # short. → noLess#0:short
  refillOf() → sub#0:has | sub#1:wallet | sub#0:saved | sub#1:savings
  short. # more is in Savings. → saved
  shortOf() → sub#0:costs | sub#1:has
  to your wallet, because you keep # there. → refills.to
  yment from your wallet to a shop can be # at most. → shop.most
ui/rooms/pay/phone.tsx
  =shown → done | max·0
  =stands → needs
  Receive money → sum
  b=<Row → amount
  sub=<Row → says
ui/rooms/pay/prepared.ts
  =isThem → other | was
  =job → value
ui/rooms/pay/received-invoice.ts
  .invoiceDueDay → due
  =due → due
  =price → amount
  readInvoice() → add#0:key
ui/rooms/pay/shop-joins.tsx
  =amount → amount
  onChange=<input → target.value | target
ui/rooms/pay/shop-pay.tsx
  # is on its way from Tradi → arrives
  # leaves Trading and → leaves ×2
  # of it came from savings. → savings
  # of it, at most 2% → ours
  # stays in Spending after → left
  # stays in your wallet aft → left
  .back → cents
  .ours → ours
  .savings → savings
  .warned → usual
  =code → target.value | target
  =fee → theirs
  =going → backOnWay.cents
  =hasIt → elsewhere
  =isPaid → elsewhere
  =onlyOwn → spend
  =partner → wallet
  =read → is.price
  =ready → lost
  Bring # to Spending → arrives
  Bring # to your wallet → arrives
  From Spending → sub#0:costs | sub#1:missing
  Hold to pay # → costs
  Move # from Trading → leaves
  Only # more can leave Spending → nowLeft
  Spending is # short. → lacks
  With #, → arrives ×2
  You pay → costs
  disabled=<button → lost ×2
  fee=<MoveCosts → fee
  is known here by the number ending in → usual
  onChange=<input → target.value | target
  onChange=Amount in rupiah → target.value | target
  onChange=Tip in rupiah → target.value | target
  onClick=<button → leaves ×2
  ours=<AtRate → ours
  theirs=<AtRate → theirs
  · bills up to → upTo
  …Hide code Show code to scan → about
  …on → cents
ui/rooms/pay/shops-paid.ts
  .amount → amount
  =lost → lost ×2 | is.lost
ui/rooms/pay/state.ts
  # bills → many
  # in Savings, withdrawn au → amount
  # in → amount ×2
  # more in → elsewhere
  # more is set aside for → amount
  # more reserved for links → promised
  .amount → amount
  .cardsLost → lost
  .code → value
  .id → value
  .lost → lost
  .name → value
  .to → value ×2
  =ADDRESS → raw
  =NAME → raw
  =SENDS → raw ×3
  =SUM → raw
  =WORTH → raw
  =much → amount
  =ready → lacks
  =room → lost
  =there → amount ×2
  =unread → amount
  =wallet → wallet
  Amount → amount ×2
  Shop adds → charge.percent
ui/rooms/payday/bill-account.tsx
  .amount → amount
  .field → target.value | target
  =similar → due
  Invoice → due
  Only → room.left | room
  Then First → debit
  To → amount
  USD# → amount
  d with cards and transfers Limit for a day: $5,000 for bills → room.left | room
  from about #. → leaves
  off=<Hold → changed
  onChange=<input → target ×3 | target.value ×2
  onChange=<textarea → target.value ×2 | target ×2
  …, until you stop it. You can skip a month. → due
  …, until you stop it. → due
  …Another bill → debit
  …every month → debit
ui/rooms/payday/first.ts
  .beside → value
  .enRoute → value.stillComing | value
  .now → value.today | value
  .stopped → value ×3 | value.today
  .sum → sum | amount | sub#0:gap | sub#1:fromPayday
  .words → cap
  =after → sub#0:free | sub#1:need
  =canSpend → value
  =fee → value.fee | value
  =gap → sub#0:need | sub#1:free
  =net → sub#0:out | sub#1:fee
  =out → amount
  =then → sub#0:fromPayday | sub#1:gap
  =total → add#1:amount
  =walletAlone → value ×2
  Comes in, at most .sum → cap
  inSpending() → amount | value
ui/rooms/payday/history.tsx
  .amount → amount
  .fills → value
  =book → value
  =empty → from
  =observed → fee | value | from | to
  =open → value
  =start → max#1:from
  =withdrawals → value | from | elsewhere
  Mine() → add#0:market
  onChange=<input → target.value ×3 | target ×3
  onToggle=<details → currentTarget.open
ui/rooms/payday/index.tsx
  # ready → noBetter#0:ready
  =going → move | value
  =left → value
  =line → fromPayday
  =money → value
  =spending → spend
  =trading → spend.trading | spend
  Covers# → covers
  onToggle=<details → currentTarget.open
  paydayLine() cash#0 → amount
  paydayLine() → value
  · leaves from# → from
ui/rooms/payday/missed.tsx
  .cap → cap
  n=<Money → amount
ui/rooms/payday/monthly.ts
  =want → min#0:day | min#1:last
ui/rooms/payday/named-bill.ts
  .firstMs → due
  .leaves → max#0:due
  .nextMs → due
  =at → min#0:date | min#1:last
  =due → due
  Only# → left
  billStillFits() → left ×2 | leaves
ui/rooms/payday/on-its-way.tsx
  .sum → arrives | amount
  =m → payday ×2
  amount=<Row → arrives | amount
  useFollowed() filter#0 → payday
  useFollowed() → value
  useWalletFee() find#0 → from | to
  useWalletFee() → fee
ui/rooms/payday/paid-for.ts
  .amount → arrives ×2
  .free → mayLeave
  .payday → amount
  =accounted → add#0:sum | add#1:part | mayLeave
  =cents → noBetter#0:n
  =first → min#0:older | min#1:amount
  =has → amount
  =hash → proof.value
  =incoming → to
  =left → amount | sub#0:left | sub#1:part
  =older → sub#0:value | sub#1:amount | add#0:older | add#1:amount | sub#0:older | sub#1:first
  =part → min#0:left | sub#0:amount | sub#1:first
  =pay → sent
  =title → to
  Card purchase Payment .amount → amount
  Payment .amount → amount
  paidFor() entry#1 → amount
  paidFor() → add#0:id
ui/rooms/payday/picture.tsx
  # left → to
  # set aside → pay
  # short → abs#0:to
  .--tall → abs#0:change
  .at → today
  .bottom → min#0:a | min#1:b
  .left → week ×2
  .level → startingCash | to
  .width → week ×2
  =at → min·0.9999 | min#1:max·0
  =dollars → n | plus
  =end → today
  =levels → startingCash | to
  =long → today
  =most → max·1 | abs#0:change
  =now → startingCash
  =over → week
  =share → toFixed·3
  =short → to
  =to → add#0:now | add#1:pay
  =words → change
  adds=<Reads → to
  style=<i → level | from ×2 | to ×2 | max#0:to | min#0:from
  …to → week
ui/rooms/payday/plan.tsx
  .amount → amount
  .cap → cap ×3
  .fill → current.open
  .plan → value
  =reminderError → safeMoney
  =selected → preview.amount
  =spending → spend
  =trading → spend.trading | spend | trading
  Fee included · To Spending → value
  Friday() → cap
  Plan() setAmount#0 → rent
  Plan() type#0 → amount
  Plan() useImperativeHandle#1 → current.open ×2
  act() done#0 → move
  amount=<Ready → amount
  amount=<Row → amount ×3
  amount=<ThisWeek → early.amount
  amount=This week’s payday → amount
  blocked=<BillAccount → lost
  n=<Dollars → rewardedHigh
  n=<Money → cap ×2 | amount ×2 | sub#0:amount | sub#1:selected | preview.fee | preview.arrives
  onChange=<input → target.value ×2 | target ×2
  onClick=<button → value
  question() → cap
ui/rooms/payday/ready.tsx
  # left after → noBetter#0:rest
  # short for → sub#0:needs | sub#1:arrives
  # stays in trading behind → noLess#0:stays
  , #, due → all
  =all → add#1:amount | sub#0:amount | sub#1:fee
  =arrives → sub#0:out | sub#1:fee ×2
  =bills → value
  =can → spend
  =most → value.most | value
  =needs → sub#0:all | sub#1:spend
  =rest → sub#0:arrives | sub#1:needs
  =stays → sub#0:amount | sub#1:out
  =trading → spend.trading | spend | trading
  From your net wins, after the → fee ×2
  Your is ready → value
  amount=<Press → amount
  bills, # → all
  of=<Said → arrives | noBetter#0:arrives
  press() done#0 → move
ui/rooms/payday/report.tsx
  =atBill → after
  =balance → after
  =danger → withdrawals
  =later → sub#0:paid | sub#1:onTime
  =lost → net
  =onTime → sub#0:withPay | sub#1:without
  =text → n
  =tiny → abs#0:n
  =whole → round·0·half-up | round#0:n
  At → share
  Money() cash#0 → n
  ReviewMoney() cash#0 → n
  With payday → after
  Worst week from → worst.week | worst
  n=<Dollars → abs#0:balance | abs#0:net | needed
  n=<Money → fee ×2 | abs#0:missed.without | abs#0:after.withPay | abs#0:after | worst.change | worst | amount | change | result
  on# → after
  onToggle=<details → currentTarget.open
  open=<details → worst
  price=<Price → price
  rgin are unknown. Other withdrawals don’t add to bill money. → amount
  to → today
  to=<Evidence → today
  – · · held ( ) · paid · so far → closed
  …at → size
  …· held ( ) · paid · so far → week
ui/rooms/payday/row.tsx
  , set aside .n → amount
  =gap → sub#0:need | sub#1:inHand
  =need → add#1:amount
  Free .n → sub#0:inHand | sub#1:need
  Free, needed for .n → min#0:need | min#1:inHand
  From this week’s payday, for .n → min#0:gap | min#1:comes
  Left of this week’s payday .n → sub#0:comes | sub#1:gap
  Missing .n → sub#0:gap | sub#1:comes
ui/rooms/payday/setup.tsx
  =at → min#0:last | min#1:day
  =balance → spend
  =exact → rent
  =free → amount | value
  =plan → value
  amount=<Delay → rent
  n=<Money → sub#0:rent | sub#1:free
ui/rooms/payday/win-pays.ts
  # made. → net
  # of it can leave now. → out
  =arrives → sub#0:out | sub#1:fee
  =down → noBetter#0:of
  =fee → fee
  =may → value
  =needs → sub#0:amount | sub#1:free
  =net → noBetter#0:net
  =out → sub#0:net | sub#1:value | min#1:most
  =paidSince → add#1:from | add#1:to | add#1:amount
  =rest → sub#0:arrives | sub#1:needs
  =to → value
  =up → noLess#0:of
  Into Spending, after the # fee → fee
  The fee is # → fee
  Your Friday stays as it is: #% of new wins. → cap
  Your Friday stays as it is: up to # from new wins. → cap
  winPays() → value
ui/rooms/payday/win-picture.ts
  I put# → add#0:sum | add#1:part
ui/rooms/payday/win-receipt.tsx
  =into → value.to | value
  =parts → free
  =place → value
  =pocket → value ×2
  =reserve → add#0:sum | add#1:part
  =spend → add#0:sum | add#1:part
  =story → value ×2
  =week → value
  Friday, into your wallet Friday, into Spending → payday
  In your wallet now Free in Spending now → free
  Part of → amount
  Set aside · → part
  Spent · Part of → part
  Week() → value
  from=<Week → from
  onChange=<input → target
  plan=<Week → value
  to=<Week → to
ui/rooms/payday/win-row.tsx
  .amount → out
  .fee → fee
  .least → least
  .net → result
  .to → to
  =arrives → noBetter#0:arrives
  =into → value
  =spending → spend
  =trading → spend.trading | spend
  =way → from | to
ui/rooms/payday/win.tsx
  spend=<Receipt → spend
ui/rooms/payouts/list.ts
  =isLarge → size
  =rows → amount
ui/rooms/payouts/parts.tsx
  # This desk pays from → other
  .room → value
  =can → most
  =canRelease → toStop
  =day → limit
  =isOpen → amount | level
  =limit → total
  =more → add#0:day
  =needsOther → other
  =off → total
  =raises → raise
  =signer → wallet ×2
  =today → today
  @# asks you to approve this → by
  Couldn’t be paid. The amount came back. → says
  Hold to approve # to → total
  List() exact#0 → total
  More → noBetter#0:amount | from
  New address → amount ×2
  Paid from → wallet
  People() map#0 → says
  costs=<RaiseLimit → total
  key=<p → says ×2
  lost=<Stands → lost
  onChange=<input → target ×3 | target.value
  onChange=<textarea → target.value | target
  onChange=Firm → target.value | target
  onChange=For → target.value | target
  onChange=What is this payment for? → target.value | target
  onChange=Who approves with you → target.value ×2 | target ×2
  rove this firm’s payouts together with @#. → by
  useOverDay() limitNo#1 → total
  useOverDay() → total
  …Couldn’t be paid. The amount came back. → address
  …New address → address
  …No answer right now. This is the last we heard. → total
ui/rooms/payouts/which-wallet.tsx
  =called → is
  =has → ours
  =openOurs → spend
  Your INTAFACED wallet Your wallet .most → noBetter#0:goes
  …Open your INTAFACED wallet → other
ui/rooms/payouts/words.ts
  =exact → of | max·2
  =sum → add#0:so | add#1:amount
  Payouts of # or more need two people. → from
  couldn’t be paid. # came back. → returned
ui/rooms/pays-to.tsx
  .six → wallet
  onChange=<input → target.value | target
ui/rooms/pots.tsx
  =all → add#0:billsNeed
  =grows → add#0:all | add#1:clean
  =rest → sub#0:target | sub#1:all
  =safe → safeMoney
  =sumOf → add#1:amount
  of=<Money → amount
  onChange=<input → target.value | target
ui/rooms/receipt-file.tsx
  =saved → done
ui/rooms/referral.tsx
  AskReferral() → value
  Set INTAFACED as your referrer: the exchange takes → pct·0 | takesOff
  What changes: of every $100 in exchange fees you pay → mul·half-up | sub#1:takesOff
  off its fees for you, and pays us → pct·0 | bringsUs
ui/rooms/row.tsx
  of=<Sign → sign
ui/rooms/savings/parts.tsx
  .most → offers.most
  .now → value
  =came → noBetter#0:amount
  =changed → plan.keep
  =first → plan.keep | offers.keep
  =wallet → wallet ×3
  Available in wallet → free
  Interest earned → earned
  Kept in wallet → keep
  Maximum in savings: → offers.most
  Moves() came#0 → amount ×2
  Savings balance → worth
  key=<Level → keep
ui/rooms/savings/words.ts
  #% a year. Variable, not g → hundredths·floor | hundredths#0:percent
  =over → sub#0:free | sub#1:keep
  =s → savings
  Wallet balance #. No deposit yet. Only mo → free
  earned() cash#0 → neg#0:of | noBetter#0:of
  nextSays() cash#0 → amount
  nextSays() parse#0 → from
  trades at $#. No deposits until it is → price
ui/rooms/shop/arrivals.ts
  () keep#0 → here
  () → here ×3 | add#0:id | add#0:number
  .read → value
  =before → here.size | here
ui/rooms/shop/ask.tsx
  =waits → cash
  Asked() named#1 → by
ui/rooms/shop/back.tsx
  =leftOf → sub#0:minor
  =mostOf → upTo
  by=<GaveIt → by
ui/rooms/shop/book.tsx
  .amount → ours
  .by → by ×2
  .cash → cash ×2
  .counts → cash
  .open → open
  .openedBy → cash
  .since → cash
  =diff → ours | theirs
  =empty → cash
  =refund → ours | theirs
  BookPage() named#1 → by
  BookPage() signed#0 → net
  Lines() show#0 → gross | fee
  Open() signed#0 → net ×2 | sub#0:cash.gross | sub#0:cash | sub#1:cash.back | sub#1:cash
  by=<GaveIt → by
  disabled=<button → cash
  drawer=<CashOf → cash
  drawer=<CountToClose → cash
  drawer=<DrawerLines → cash
ui/rooms/shop/cash.tsx
  .amount → sub#0:minor | sub#1:given
  =change → sub#0:given ×2 | sub#1:minor ×2
  =off → sub#0:amount | sub#1:has
  =write → last
  CashOf() signed#0 → sub#0:gross | sub#1:back
  DrawerLines() named#1 → by
  DrawerLines() show#0 → gross
  DrawerLines() signed#0 → off | has
  EndShift() useState#0 → last
  TakeCash() notesFor#1 → usd
  set=<Typed → last
  set=Counted in the drawer → last
ui/rooms/shop/guests.tsx
  .most → most
  =isAllDay → from | to
  =isSame → most | from ×2 | to ×2
  NewGuests() show#0 → cost
  Offer() useState#0 → from ×2 | to ×2 | most
  key=<Offer → offer.most | offer.from | offer.to
  onChange=<input → target.value | target
ui/rooms/shop/money.tsx
  =read → amount
  onChange=<input → target.value | target
ui/rooms/shop/receipt.tsx
  .amount → sub#0:given | sub#1:minor
ui/rooms/shop/rupiah-in.tsx
  =current → value ×2
  =next → value
ui/rooms/shop/shop.tsx
  .amount → sub#0:minor | sub#1:paid
  =asked → closed ×2 | sale | paying
  =backOf → add#1:cash
  =came → sub#1:back | sub#1:going
  =inCash → cash ×2
  =paid → cash
  =sound → lost
  =sure → lost
  =unread → lost
  Today() many#0 → paid ×2 | inCash
  Today() show#0 → sub#1:cashBack
  ask=<Sale → sale
  disabled=<button → most
  name=<Who → by
  onChange=<input → target.value ×3 | target ×3
  pick=<Chips → amount
  sell=<Form → sell
  sell=<SplitBill → sell
  waiting=<Form → cash.waits | cash ×2
ui/rooms/shop/split.tsx
  .back → add#1:refunded
  .left → sub#0:minor
  .open → sub#0:minor | sub#1:paid
  =parts → closed
  disabled=<button → most
ui/rooms/shop/staff.tsx
  .used → used
  =isSame → one
  GiveLimits() typed#0 → one
  key=<GiveLimits → one
  onChange=<input → target.value ×2 | target ×2
ui/rooms/things.ts
  =goes → more.goes
  useThings() useLive#0 → protected.here
  useThings() → add#0:under | add#1:name | add#2:title ×2 | add#3:sign | add#1:id | add#5:go | add#2:FOLLOW_TITLE | add#2:REPLAY_TITLE | add#2:RECORDED_TITLE | add#2:CHECKLIST
ui/rooms/till-sound.tsx
  ring() → threshold.value | ratio.value | ratio | attack.value | frequency.value | gain ×3
  useTillSound() useState#0 → value
ui/rooms/till/again.tsx
  .amount → amount
  =came → value
  Chips() cash#0 → amount
  aria-pressed=<button → amount ×3
  key=<button → amount
  onceEach() → plain#0:amount
ui/rooms/till/counter.tsx
  .amount → amount ×2
  =amount → amount
  Start() typedAs#0 → amount
  amount=<Joins → amount
  later=<NameFirst → add#0:user
  onChange=<input → target.value ×2 | target ×2
  pick=<SellAgain → amount
  price() → amount
  sale/# → done
ui/rooms/till/dollars.tsx
  .amount → saved
  =suppliersPaid → cut
  =useSimulated → value
  USDC##. ## → amount
  …USDC##. ## → most
ui/rooms/till/fill.tsx
  .amount → leaves
  .fee → fee
  onClick=<button → leaves
ui/rooms/till/sale.tsx
  .amount → amount ×8 | back ×2 | backComing | left | sub#0:left | sub#1:part | noBetter#0:amount
  .by → shared.by | shared
  .limit → upTo
  .owner → shared.by ×2 | shared ×2 | by ×2
  .wallet → amount
  =after → amount
  =amount → left
  =asking → lost
  =came → amount
  =cents → plain#0:amount
  =confirmation → amount
  =elseCame → value
  =fits → left
  =gone → value
  =isAbove → shared ×2 | shared.left | amount
  =leaving → leaving
  =left → noBetter#0:shared.left | noBetter#0:shared
  =lies → ours | amount
  =much → waiting
  =off → short | limit
  =offered → amount ×3
  =openOurs → spend
  =options → wallet
  =page → value
  =paid → value.buys | value
  =part → amount
  =pocket → spend
  =practice → value
  =preferred → shared | limit
  =read → spend
  =reading → spend
  =returned → amount
  =shop → leader
  =spend → value
  =theirs → value.buys | value
  =unread → min#0:at
  Buyer() → leader ×3 | leader.wallet ×2
  Pay() say#0 → limit
  Pay() → wallet
  Return() useEffect#1 → left
  Seller() → value
  amount=<Fill → amount
  amount=<Ticket → amount ×2
  by=<Going → by
  go=<Hold → left ×2
  of=<CameLoose → value
  onChange=<input → target.value | target
  wallet=<PaysTo → wallet
ui/rooms/till/shop.tsx
  .amount → add#1:left
  =into → paidInto.wallet
  =open → wallet ×3
  =theirs → left
ui/rooms/till/they-read.tsx
  .amount → amount
ui/rooms/till/ticket.tsx
  Ticket() cash#0 → amount
  onFocus=<input → target
ui/rooms/till/today.tsx
  .amount → back ×2 | owed
  .kept → sub#0:took | sub#1:returned
  .returned → returned
  .taken → took
  =day → value
  =owed → add#1:left
  =returned → add#0:back | add#1:backComing
  =took → amount
  Today() cash#0 → kept | amount ×2
  useEarlier() → value
ui/rooms/your-ai/ask.tsx
  .words → says
  =isBad → net
  =lies → free
  =t → value
  =told → spend.trading | spend
  AsksToRun() short#0 → money
  AsksToRun() uncheckable#0 → state.result
  AsksToRun() → says
  Hold to trade with # → money
  Last # not yet checked. → closed
  Last First → closed | open | net
  Starting requires → money
  rice gap can push losses past the strategy’s limit. The full → money
  · Max drawdown → pct·1 | fallPercent
  …to @ → amount
ui/rooms/your-ai/connect.tsx
  .until → min#1:MOST
  =beside → value
  =ends → min#0:ends
  =invite → value
  =isUnwanted → beside
  =list → value
  =unlisted → made ×2
ui/rooms/your-ai/idea.tsx
  , INTAFACED → rates.app
  , slippage → rates.slips
  , spread → rates.spread
  .last → last
  .says → says
  .until → from
  =begin → value | loses
  =days → round#0:from
  =done → state.result
  =end → value | max#0:until | max#1:kept.until | closed
  =goes → goes
  =ideas → ideas ×2
  =kept → value
  =last → last
  =line → toFixed·1 | toFixed·2
  =of → value
  =on → value
  =r → state.result
  =rowsOf → value
  =same → says ×2
  =t → value
  =test → value
  =trust → trust.says
  =waits → waits
  Backtest running on the first → open
  Buy and hold → held
  Costs in bps: exchange → rates.fee
  Idea() backOf#2 → state.result
  Max drawdown → pct·1 | abs#0:fallPercent
  On the first # → open
  Rules used by the Lab → says
  Uses → order
  a trade, of → money
  from=<LabChart → from
  onClick=<button → value
  unkept=<Path → last
  until=<Days → from
  useSame() pass#0 → add#0:id
ui/rooms/your-ai/laptop.tsx
  alone=<Stops → alone
  entry=<Stops → entry
  key=<AsksToRun → last
  run=<Limits → entry
  runs=<Tell → entry
  stands=<AsksToRun → entry
ui/rooms/your-ai/phone.tsx
  alone=<Stops → alone
  entry=<Stops → entry
  key=<AsksToRun → last
  run=<Limits → entry
  runs=<Tell → entry
  stands=<AsksToRun → entry
ui/rooms/your-ai/room.tsx
  #, # and ## Without an idea → worth | left
  .asks → alone
  .shut → alone
  =again → alone | entry
  =entry → alone
  =r → state.result | value
  =result → result
  =rows → alone
  Accounts() filter#0 → entry | leaving | left | worth
  Accounts() hasCents#0 → worth
  alone=<RunSaid → alone
  alone=<Stops → alone
  each=<Against → each
ui/rooms/your-ai/state.ts
  # per day, → dailyLoss
  #, up to → maxOpen
  =liesWords → lies
  =net → nearest#0:net
  =uncheckable → says
  Allocation → money
  Order size → order
  lost # → abs#0:net
  per day, # total → totalLoss
ui/safe/picture.tsx
  .insetInlineStart → from
  .price → market | price
  .wide → abs#0:makes | makes
  =from → add#0:edge | add#1:makes
  =goes → goes
  =good → makes ×2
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
  =then → says | after
  =top → add#0:top | add#1:makes
  =up → change ×2
  =whole → max#0:now | add#0:now | add#2:makes
  =won → makes
  =worst → move
  =written → of ×2
  Account now → now
  Lines() map#0 → price
  Lines() → says
  Long Short × → market ×3 | now | there | liquidation | room
  Long Short → leverage
  Stop() far#0 → away
  Stop() price#0 → market
  Stop() price#1 → stop
  data-open=<div → change
  marksOf() pixel#0 → add#1:away | add#1:move | add#1:room
  marksOf() toPixel#0 → abs#0:div·half-up | sub#0:there | sub#1:now | div#1:now
  marksOf() → add#2:stop | add#2:there ×2 | add#2:liquidation
  of the account before fees → makes | left
  worst day# → move
  worst day## ### 10%# falls rises → makes
  …of the account → change
ui/sent/by-hand.ts
  .sent → sent
  .stands → sent
  =val → value
  goesSmall() → result
  isFirst() some#0 → did
ui/sent/judged.ts
  .filled → size
  .price → price
  .stop → stop
  =accepted → result
  =asked → exits.stop
  =between → result
  =checking → trigger ×2
  =closedByExit → did ×3 | size | preview.size | value | asked.trigger
  =complete → result | preview.size ×2 | size | filled
  =filled → filled
  =flat → value ×3
  =live → value.mark | value
  =mine → value
  =missing → preview.effect
  =ownStop → stop | cover.stop
  =part → out
  =partial → filled
  =pos → value
  =reached → mark
  =reads → result
  =requested → preview.size
  =rest → value
  =startedBy → did
  =t → max·0
  =unseen → did | size | filled
  =waitingStop → value
  Long Short# → size
  exitStands() cmp#0 → trigger
  exitStands() sameTrail#0 → stop
  exitStands() → trigger
ui/sent/judges.tsx
  =bare → bare
  =held → value
  =lost → result
  =stop → stop
  Judge() useEffect#0 → bare
ui/sent/line.ts
  # left → left
  # of → uncovered
  #: ## not sent declined .facts → words
  , not at # → asked
  .head → out
  : the price went past # → price
  =again → spread
  =brought → amount ×2 | says
  =did → size | filled
  =left → left.size | left
  =open → sub#0:requested | sub#1:filled | out
  =opens → preview.effect
  =rest → atOnce
  =there → stop
  =whole → size
  =wrong → whole
  Close Buy Sell → size ×2
  SL # → trigger | ownStop | asked
  Set # again → stop
  at # → price ×3
  bareLine() units#0 → size
  changeLine() cash#0 → took | amount
  changeLine() dollars#0 → sealed.words
  changeLine() units#0 → size
  has no stop loss at # → asked
  leverage #× → leverage
  of # → size
  open at # → entry
  over # min → spread
  stop loss stands at #, not at → trigger
  stopFacts() makes#0 → there
  useLine() noStop#1 → stop
ui/sent/sent.ts
  .watch → add#0:run
  =scopeIn → value
  =stop → trigger | stop
  =was → value
  useSent() → value
ui/sheet/draw.ts
  =H → max·1
  =W → max·1
  =at → from ×2 | to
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
  dotted() fillRect#0 → round#0:x
  dotted() fillRect#1 → round#0:y
  past() at#0 → max#1:to
  past() push#0 → max·0 | last
ui/sheet/engine.ts
  () → closed ×3 | plug.leaving | ahead
  .v → arrives | amount
  =f → min·1 | min#1:max·0
  =i → move
  =idle → drawn.size
  =left → amount | waits
ui/sheet/figures.ts
  =a → abs#0:n
  =all → max·0
  =gained → n
  =held → value
  =point → max·1 | max#1:at
  =s → plain#0:n | plain#1:places | mul·half-up | mul#0:a
  brief() fixed#2 → div·floor | div#0:x
  dollars() usd#0 → n
  dollars() → usd·
  fixed() String#0 → abs#0:n
  fixed() → round·half-up | round#1:places
  fromNumber() String#0 → abs#0:n
ui/sheet/head.ts
  #px → min#0:x | min#1:mid
  =a → dollars·0
  =at → trigger | mark ×2 | from ×2 | to
  =b → dollars·0
  =bare → move
  =drawHead → style.left ×2 | dollars·0 | whole
  =fillStyle → up ×2
  =first → from
  =l → plug.leaving
  =lineWidth → max·1
  =list → max·0
  =long → dollars·0 | v
  =most → max·1
  =s → dollars·0 ×2 | c | v | says | pct·0 | mv
  =says → move
  =seen → from
  =strokeStyle → up
  =v → dollars·0 | by
  =whole → change
  =x → from ×6 | to ×3 | move
  =y → min#1:v
  aloneSays() → value
  headPicture() fillRect#1 → round#0:y
  headPicture() fillRect#2 → max#0:one
  headPicture() level#4 → level
  headPicture() push#0 → change
  headPicture() → added | stop | target | up
ui/sheet/histories.ts
  () ask#1 → from
  () → changed
  .h → max#0:h | max#1:mark ×2 | max#0:c
  .l → min#0:l | min#1:mark ×2 | min#0:c
  =list → value ×5
  =look → whole ×2
ui/sheet/moment.ts
  () → add#0:f
  .move → min#0:REACH ×2 | max#1:move
  .t → max·0 | max#1:x | max#1:t
  =move → round#0:move
  =placeOf → min#0:REACH | min#1:move
ui/sheet/rows.ts
  .amount → add#0:amount ×2 | add#1:amount ×2 | amount
  .byIdeas → change | byIdeas
  .cents → cents
  .change → change ×3
  .lying → mark
  .mark → mark
  .value → value ×5
  .worst → worst ×2 | change
  =by → toFixed·12
  =ideas → mark
  =madeOf → value
  =markOf → mark
  =sumKnown → add#0:a | add#1:b
  =touches → byIdeas ×2
  What your # hold can’t be read right → ideas
ui/spend/glass.tsx
  Transfer from Trading → free
  onClick=<button → free
ui/spend/phone.tsx
  Transfer from Trading → free
  onClick=<button → free
ui/spend/said.ts
  # bills → many
  # in → elsewhere | noFee
  # is on its way → stillComing
  # is promised already → promised
  # is set aside for → amount
  # now# .figure → sum
  .stop → stop
  .whole → everything
  =everything → everything
  =from → value
  =none → sum
  =opens → spend
  =told → spend.trading | spend
  From Trading # · Fee → most
  Move # → amount
  at # → stop
  on # → due
  partsOf() cash#0 → amount
  shift .amount → move | most
  shift .to → to
  · # more available → more
  · Fee # · You receive → fee
  · You receive # → arrives
ui/wallet/index.tsx
  .good → result
  .key → result
  =busy → waits
  =inUse → used
  =top → ours
  aria-busy=<button → waits
  of=<Left → left
  off=<Line → waits ×2
  second=<Ours → here | ours
  to #, after a wait of → to
  waits=<Back → waits
  waits=<Ours → waits
ui/wallet/need.ts
  =made → value.made | value
  Possible from #, → back.due
  Someone asked for a new passkey to your wallet .says → back.due
ui/wallet/ways.tsx
  From # an email code can open y → due
  onChange=<input → target.value | target
ui/you/begin-way.ts
  Add # or more to this account → add.least
ui/you/begin.tsx
  # to → least
  , # of it with your ideas → worth
  =holdsOf → worth
  =madeOf → made
  Balance unknown right now → size
  Runs() fits#0 → least
  Runs() fits#1 → most
  Runs() useState#0 → least
  Started with # on → start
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
  One step# steps# left before you can close it. → amount
ui/you/form.tsx
  =actsHere → ready
  =heard → ask ×2
  =leaves → leaves
  =needsActs → ready
  =read → value
  =value → value
  =why → ready
  Add a passkey first → takes
  Never → range.from | range.to
  Prove() useOn#1 → value
  press=<Press → next.to | to
ui/you/in-turn.ts
  =parts → reach | here
  useInTurn() → max#0:now | max#1:most
ui/you/invite.tsx
  =shares → share
ui/you/kept/allow.tsx
  # a day, → aDay
  , # a day → aDay
  , otherwise # → most
  =most → mul·ceil | mul#0:aDay
  =much → amount
  Left in total → total
  Left today → left
  To your wallet #. → to
  a day, # left in total, until → total
  onChange=To whom → target.value | target
  …Copy link → who.address
ui/you/kept/ends.ts
  =atLeast → round·floor | round#0:has
  =atMost → round·ceil | round#0:fee
  =from → max#1:now
  =limitOf → aDay | canTake
  =linkOf → dollarsADay
ui/you/kept/ends.tsx
  =most → max·1
  of=<Mark → mark
  …a day → cash·0 | dollarsADay
ui/you/kept/friend.tsx
  =isPast → result
  From # the new key can take the → from
  The account → account ×2
  of → need
ui/you/kept/hand-over.tsx
  . Your new phone must show the same one. You confirm it in → waits
  =asked → to
  One() soonerWords#1 → waits
  The account moves to main key → to
  …Open “Protected money” on your new phone and take it over th → address
ui/you/kept/helping.tsx
  =waits → waits
  From # it can take over the acc → next.from
  Their account → account
  They can confirm it from #. → from
  You can claim the account from → from
  onChange=What you call them → target.value | target
  …agreed to it. → agreed ×2 | agreed.address
  …you help, and you are the heir you are the heir you help you → address
ui/you/kept/index.tsx
  .need → need
  =here → here
  =why → here
  waits=<Ends → waits
  waits=<NotCovered → waits
ui/you/kept/main-key.tsx
  , and # has a claim on it → key
  . This account needs your new one, #. If your device offers m → key
  . This account uses # → owner
  Main key # is on this device, but n → key
  Main key # is on this device. Its a → key
  That is another main key, #. This account uses → key
  Your new main key → address
  asked your friends to sign for main key #. Continue under “I lost → key
  foundWords() short#0 → address
  main key, #. This account needs your → key
  quiet=<Press → from
ui/you/kept/money.tsx
  # can take it over until → key
  # left today → left | canTake
  # of → need
  ## , and your allowance Your allowance Accounts on your list → left
  , or # if a friend agrees → waits.agreed | waits
  . You can confirm it from #. Not you? Stop it. → from
  .Everyday wallet → everyday
  .Withdraw → holds
  .silence → waits
  =after → waits
  =alone → aDay
  =fuel → fuel
  =held → made
  =here → here
  =higher → aDay
  =sooner → waits
  =tooMuch → left
  =waits → waits
  A stolen everyday wallet could take # today → canTake
  Amount, # left today → left
  Change() activeWords#0 → waits
  Change() twoAlone#1 → waits
  It would move to # → key
  New daily limit, now # → aDay
  Use # → theirs
  after # → waits
  can withdraw # a day, and everything → byMainKey.aDay
  onChange=Address of another of your wallets → target.value | target
  onChange=Address of the receiving wallet → target.value | target
  onChange=Which coin → target.value | target
  waits=<NotCovered → waits
  …Some of this account’s data couldn’t be read. A coin or a pe → inside
  …agreed to it, so it can be confirmed sooner. → agreed
ui/you/kept/older.tsx
  =friends → need | waits
  from # → heir.from
ui/you/kept/order.tsx
  , or # if one of your friends a → agreed
  =after → after | waits
  =send → result | waits
  =sooner → waits
  =waits → waits
  Account → at
  Available Effective → waits
  They can confirm it from ## → waits
  Up to → fee.amount | fee ×2
  sends your main key up to # → gift.amount
ui/you/kept/protect.tsx
  # is already listed. → address
  # of → need
  , and take it → waits
  .aDay → dollarsADay
  .dollarsADay → aDay
  .need → need
  .silence → waits
  =others → here
  =typing → dollarsADay
  A stolen everyday wallet can withdraw → cash·0 | dollarsADay
  Friends # named, at least 3## of # if you lose your key# → need | waits
  Let withdraw up to a day → cash·0 | dollarsADay
  Let → named
  No name → address
  Previously → heir.address
  Setting() useState#0 → aDay | dollarsADay
  Their wallet is → who.address
  later. You can end the claim with one press. → waits
  on=Daily limit → dollarsADay
  onChange=#: #the address of their wallet# their @name or → target.value | target
  onChange=<input → target
  onChange=Name for your heir Name for them → target.value | target
  once your main key and everyday wallet haven’t been used for → waits
  our phone. If you lose it, your friends recover the account. → need | waits
  say=Daily limit → cash·0 ×2 | x ×2
  waits=<Ends → waits ×2
  waits=<NotCovered → waits ×3
  withdraw up to → cash·0 | dollarsADay
ui/you/kept/rescue.tsx
  # a day at most. Larger wi → byMainKey.aDay
  # a day can be withdrawn → byMainKey.aDay
  # more → needed ×2
  # of your → needed ×2
  # of → needed
  , theirs from → against.from | against
  , unless # friends sign before then → needed
  , unless # friends sign for your ne → needed
  .length → needed ×2 | round#0:waits
  .opens → from
  .waits → waits
  =days → max·1 | round#0:waits
  =first → from
  =needed → need
  =pastOf → max·0 | max#1:waits
  =sum → of
  Anyone with your key can withdraw # a day, and everything → byMainKey.aDay
  Circle() short#0 → address
  First # friends sign, → needed
  From # it can take over the acc → against.from | against
  It can withdraw up to # a day until your friends → byMainKey.aDay
  It takes # of → needed
  New friends or a higher limit also wait #, and are cancelled once → waits
  Once # of them have signed, the → needed
  Submit it now. Withdrawals are then blocked for → waits
  This account now has another main key, → owner
  Until # of → needed
  Your friends signed for key #, which we don’t know as → against.key | against
  Yours with a new key → inside
  a day at most. Larger withdrawals wait #. → waits
  anges. Then withdrawals are blocked for #, so there is time to sto → waits
  can be withdrawn today, and → byMainKey.aDay
  have. Then withdrawals are blocked for #. Then it is yours. → waits
  in # → waits
  of → needed ×2
  onChange=Address of your protected account → target.value | target
  they have, withdrawals are blocked for #, and that key can’t stop → waits
  what the thief requested, it waits only #. → waits.agreed | waits
  …, for every key → waits
  …blocked → waits
  …can be withdrawn today, and each day after, until your frien → byMainKey.today
  …left. After that everything can be withdrawn, #: then everyt → waits
  …signed not yet → address
  …yours → inside
ui/you/kept/said.ts
  # is your everyday wallet → everyday
  . To one address: # → many·18 ×2 | perPayee ×2
  .amount → amount
  .to → to ×3
  =named → address
  =whole → address ×2
  Daily limit: # → many·18 ×4 | aDay ×4
  Everyday wallet: # → wallet
  Move the account to your new main key # → key
  New main key: # → to ×3
  The whole account goes to # → to ×3
  Withdraw # → many·18 ×3 | amount ×3
  Withdrawal: # → many·18 | amount
  a day without asking you, # → many·18 | total
  askedWords() many#0 → aDay
  askedWords() → many·18
  can withdraw up to # → many·18 | aDay
  deedWords() many#0 → aDay
  deedWords() → many·18
  orderWords() many#0 → aDay
  orderWords() → many·18
  to # → to ×4
  your everyday wallet # → to
ui/you/kept/send-in.tsx
  =isSafe → inside
  =much → most
  =ready → agreed
  =send → move
  =way → from | to
  Adds dollars to your wallet, up to $ → upTo
  Amount, # in your wallet → most
  At most About → amount | gas.most
  Deposit → preview.arrives
  Your account → address
  onChange=<input → target
  upTo=<Fill → walletFill
ui/you/kept/which.tsx
  =comesHere → next.by
  =friendsBring → next.by
  Which account → inside
  pending request can come to this device → address
ui/you/left.ts
  # at → amount
  # for → amount
  # no longer has a ## .more → size
  # to → amount ×4 | div·half-up | div#0:debit
  # you borrowed on your coi → loan
  , # now → nearest#0:value
  . At that price it sells up to # → size
  .name → size
  .stop → stop
  =calm → bare
  =dated → stop
  =ended → stops
  =exactly → plain#0:a ×2
  =gives → gives.amount | gives
  =kept → waits
  =made → made
  =most → byMainKey.today | canTake
  =name → size
  =next → each
  =now → alone
  =of → value
  =owed → amount
  =saved → savings
  =there → value
  =worth → savings.worth | savings
  It was due on #. It isn’t paid while you → due
  Not paid on #: your account was frozen → due
  Pending request on your protected money . → next.by
  Set for #. It isn’t paid while you → due
  at # can still fill → price
  at # closes only a part, and → at
  at # ended with the freeze. → price
  at # isn’t confirmed at the e → at
  at # lies at the exchange and → at
  at # lies at the exchange, bu → at
  at # waits on our server. A f → at
  at # → to | price ×2
  at #. You can close it. → at
  closes only a part, and # → bare
  for # → gives.amount | gives
  leftOf() → each | add#0:id ×2 | stops | keeps | stays
  open trades, each with its # → bare
ui/you/left.tsx
  .value → value
  =alone → alone
  =approved → part
  =atHome → value
  =cards → part ×2
  =fromWallet → part ×2
  =here → protected.here
  =none → value
  =offered → value
  =pay → part
  =saved → part
  =sells → fromWallet.here
  =words → stopped
  Pay # for → amount
  Scheduled → waits | stop
  We couldn’t check → of
  face=<Row → face
  how=<StopOne → stop
  of=Scheduled → waits
ui/you/letters.tsx
  =words → current.value
  =write → current.value
  className=<li → by
  press=<Press → current.value ×2
ui/you/new-mark.tsx
  NewIn() → value
ui/you/news.tsx
  =list → about
  =look → add#0:id
  =standsNow → add#0:market
  News() → add#0:id
  at → many·10 | price | many·8 | left
  of=<Mark → about
  …at → many·8 | size
ui/you/parts.tsx
  # blocks it → stops
  # blocks the rest → stops
  # stops them. → stops
  , since # → added
  =address → used | made
  =all → reach
  =can → gets
  =far → gets
  =list → here ×2 | used ×2
  =n → here
  =on → value
  =one → here | used
  end=<Row → done
  never used, made # → made
  press=<Press → act.to
  since #. → added
  used # → used
  …Mine Not mine Sign out → used
  …Reject and sign it out That was me → used
ui/you/qr.ts
  =d → abs#0:x | abs#0:y
  squareCode() put#1 → min·4
  squareCode() set#2 → abs#0:x | abs#0:y
ui/you/room.tsx
  =kept → protected.here
ui/you/telling.tsx
  =kinds → about
  =others → others ×2
  =pushHere → here
  Nothing comes #. → off
  On # you hear of → here
  On this device Confirming… Confirm this device → about
  onChange=6-digit verification code → target.value | target
  shows in What happened, and reaches you # too. → on
  to=<Telegram → to
  you hear of #, also with the app close → told
  …On this device Confirming… Confirm this device → about
ui/you/words.ts
  =here → here
  =midway → done
  =next → open
  =todo → done
`;
/** How often each file asks whether something is read, and how often it says that it isn't. */
const READING = `
live/access.ts → 14 | 12
live/account.ts → 44 | 16
live/act.ts → 5 | 2
live/alert-reads.ts → 0 | 5
live/alert-refresh.ts → 2 | 0
live/alerts.feature.ts → 0 | 1
live/alerts.ts → 9 | 22
live/alone/ideas-alone.feature.ts → 0 | 1
live/alone/index.ts → 18 | 10
live/alone/run.ts → 1 | 0
live/alone/said.ts → 0 | 6
live/alone/shape.ts → 14 | 1
live/alone/signing.ts → 1 | 1
live/also.ts → 1 | 0
live/around-later.ts → 0 | 2
live/big-dates.ts → 0 | 1
live/cell.ts → 0 | 1
live/copy/before.ts → 0 | 4
live/copy/index.ts → 2 | 21
live/copy/line.ts → 0 | 2
live/copy/look-only.ts → 7 | 9
live/copy/public-account.feature.ts → 0 | 1
live/copy/real-trades.feature.ts → 0 | 1
live/copy/real-trades.ts → 0 | 8
live/copy/runs.ts → 0 | 7
live/copy/shared-account.ts → 2 | 3
live/copy/visitor.ts → 3 | 19
live/copy/words.ts → 0 | 18
live/deal/index.ts → 19 | 8
live/deal/tell.ts → 8 | 4
live/door/back-in.ts → 1 | 1
live/door/by-mail.ts → 2 | 0
live/door/from-mail.ts → 1 | 0
live/door/index.ts → 3 | 5
live/door/mail-links.ts → 4 | 0
live/door/recovery.feature.ts → 0 | 1
live/door/sign-in.feature.ts → 0 | 2
live/door/words.ts → 0 | 18
live/follow/copies.ts → 16 | 13
live/follow/index.ts → 3 | 3
live/follow/said.ts → 0 | 5
live/follow/shape.ts → 0 | 2
live/from-wallet/home.ts → 0 | 1
live/from-wallet/index.ts → 82 | 27
live/from-wallet/items.ts → 4 | 1
live/from-wallet/later.ts → 0 | 1
live/from-wallet/notes.ts → 0 | 3
live/from-wallet/steps.ts → 0 | 3
live/from-wallet/words.ts → 0 | 15
live/index.ts → 30 | 20
live/lab/index.ts → 18 | 2
live/lab/numbers.ts → 5 | 0
live/lab/said.ts → 0 | 12
live/lab/shape.ts → 0 | 1
live/last-picture.ts → 8 | 0
live/lasts.ts → 5 | 0
live/later.ts → 0 | 1
live/left-behind.ts → 5 | 3
live/lines/day.ts → 6 | 3
live/lines/held-back.ts → 3 | 0
live/lines/leave.ts → 31 | 11
live/lines/live.ts → 15 | 2
live/lines/loan.ts → 5 | 4
live/lines/of-now.ts → 3 | 2
live/lines/safe/adapter.ts → 45 | 26
live/lines/safe/engine.ts → 16 | 18
live/lines/safe/math.ts → 6 | 27
live/lines/safe/move.ts → 3 | 4
live/lines/safe/remote.ts → 13 | 8
live/lines/safe/spare.ts → 2 | 0
live/lines/safe/store.ts → 4 | 0
live/lines/safe/target.ts → 0 | 6
live/lines/said.ts → 0 | 1
live/lines/sold.ts → 7 | 7
live/lines/urgent-notice.ts → 2 | 1
live/lists-kept.ts → 1 | 1
live/lists.ts → 4 | 5
live/market.ts → 48 | 11
live/markets/assets.ts → 2 | 0
live/markets/away.ts → 7 | 0
live/markets/day.ts → 2 | 0
live/markets/did.ts → 3 | 0
live/markets/index.ts → 20 | 5
live/markets/pasts.ts → 1 | 2
live/markets/todo.ts → 13 | 4
live/measured.ts → 3 | 0
live/money/activity.ts → 11 | 3
live/money/behind.ts → 1 | 0
live/money/between.ts → 3 | 0
live/money/cash-day.ts → 8 | 4
live/money/cash-record.ts → 6 | 6
live/money/cents.ts → 1 | 0
live/money/coins.ts → 5 | 0
live/money/comes-to.ts → 2 | 0
live/money/copied.ts → 18 | 9
live/money/crossing.ts → 16 | 1
live/money/files.ts → 0 | 6
live/money/have.ts → 32 | 40
live/money/ideas-moves.ts → 1 | 0
live/money/ideas.ts → 13 | 6
live/money/index.ts → 90 | 16
live/money/lists.ts → 51 | 15
live/money/loan-sold.ts → 1 | 0
live/money/months-kept.ts → 1 | 4
live/money/months-savings.ts → 4 | 2
live/money/months-shared.ts → 1 | 0
live/money/months-spending.ts → 1 | 0
live/money/months.ts → 0 | 5
live/money/moved.ts → 23 | 0
live/money/moves.ts → 9 | 10
live/money/named.ts → 3 | 2
live/money/names.ts → 2 | 3
live/money/once.ts → 14 | 1
live/money/orders-wallet.ts → 23 | 7
live/money/over-circle.ts → 2 | 0
live/money/past.ts → 6 | 5
live/money/place-memory.ts → 1 | 0
live/money/protected.ts → 18 | 5
live/money/reads.ts → 42 | 18
live/money/recalled.ts → 1 | 0
live/money/rooms.ts → 68 | 21
live/money/savings.ts → 17 | 3
live/money/settled.ts → 4 | 1
live/money/spared.ts → 1 | 5
live/money/spent.ts → 1 | 3
live/money/stands.ts → 12 | 2
live/money/statements.ts → 24 | 10
live/money/tax-file.ts → 1 | 7
live/money/tax-report.feature.ts → 0 | 1
live/money/then.ts → 135 | 44
live/money/together-sums.ts → 46 | 16
live/money/together.ts → 26 | 8
live/money/told.ts → 4 | 0
live/money/unlisted.ts → 13 | 1
live/money/ways.ts → 9 | 9
live/moves/coin-ask.ts → 3 | 5
live/moves/coin-figures.ts → 0 | 3
live/moves/coin-stops.ts → 3 | 4
live/moves/coins.ts → 9 | 13
live/moves/index.ts → 7 | 6
live/moves/left-behind.ts → 0 | 1
live/moves/listed.ts → 9 | 1
live/moves/owned.ts → 11 | 6
live/moves/rule-engine.ts → 1 | 0
live/moves/sending/book.ts → 5 | 2
live/moves/sending/by-us.ts → 9 | 1
live/moves/sending/hands-in.ts → 7 | 4
live/moves/sending/index.ts → 31 | 6
live/moves/sending/own.ts → 2 | 0
live/moves/sending/pace.ts → 1 | 0
live/moves/sending/pay.ts → 0 | 2
live/moves/sending/person.ts → 0 | 4
live/moves/sending/raise.ts → 7 | 2
live/moves/sending/rows.ts → 32 | 6
live/moves/sending/send.feature.ts → 0 | 1
live/moves/sending/send.ts → 64 | 27
live/moves/sending/ways.ts → 1 | 7
live/next-door.ts → 0 | 1
live/notes.feature.ts → 0 | 1
live/notes.ts → 6 | 2
live/orders/as-it-stands.ts → 7 | 1
live/orders/change.ts → 0 | 2
live/orders/coin.ts → 0 | 7
live/orders/coins.feature.ts → 0 | 1
live/orders/end.ts → 0 | 4
live/orders/engine.ts → 78 | 30
live/orders/holds.ts → 25 | 2
live/orders/in-dollars.feature.ts → 0 | 1
live/orders/keep.ts → 0 | 1
live/orders/ladder.ts → 2 | 4
live/orders/margin.ts → 0 | 8
live/orders/moved.ts → 2 | 0
live/orders/over-time.feature.ts → 1 | 3
live/orders/over-time.ts → 7 | 3
live/orders/plan.ts → 3 | 4
live/orders/plans.ts → 3 | 6
live/orders/rarer-later.ts → 1 | 0
live/orders/read-back.ts → 1 | 2
live/orders/record.ts → 1 | 0
live/orders/rules.ts → 4 | 11
live/orders/spread.feature.ts → 0 | 1
live/orders/still-trades.ts → 3 | 2
live/orders/trail.ts → 0 | 1
live/orders/trailing-stop.feature.ts → 0 | 2
live/orders/words.ts → 0 | 6
live/pay/index.ts → 34 | 17
live/pay/items.ts → 3 | 0
live/pay/later.ts → 0 | 1
live/pay/may-sign.ts → 1 | 0
live/pay/paid-at.feature.ts → 0 | 1
live/pay/paid-at.ts → 1 | 0
live/pay/pay.feature.ts → 0 | 1
live/pay/payouts-moved.ts → 3 | 0
live/pay/spend.ts → 2 | 2
live/pay/spends-moved.ts → 4 | 0
live/pay/words.ts → 0 | 5
live/protected/check.ts → 0 | 2
live/protected/index.ts → 68 | 17
live/protected/later.ts → 0 | 1
live/protected/stop-all.ts → 7 | 11
live/protected/view.ts → 1 | 1
live/protected/words.ts → 5 | 21
live/reading/choose.ts → 1 | 0
live/reading/habits.ts → 4 | 0
live/reading/index.ts → 29 | 17
live/reading/lately.ts → 0 | 1
live/reading/open.ts → 3 | 0
live/reading/reading.feature.ts → 0 | 8
live/reading/words.ts → 0 | 4
live/records.ts → 3 | 2
live/remembered.ts → 5 | 1
live/replay.ts → 1 | 7
live/rest/help.ts → 1 | 1
live/rest/kept-rules.ts → 8 | 4
live/rest/reads.ts → 3 | 0
live/rest/rules.ts → 3 | 6
live/rest/told.ts → 8 | 17
live/rewind-belief.ts → 5 | 1
live/risk/bills.ts → 1 | 0
live/risk/crash-walk.ts → 7 | 0
live/risk/dangers.ts → 14 | 17
live/risk/dates-ahead.ts → 2 | 2
live/risk/draft-impact.ts → 24 | 60
live/risk/impact-adapter.ts → 16 | 9
live/risk/index.ts → 21 | 4
live/risk/margin.ts → 2 | 2
live/risk/own.ts → 33 | 3
live/risk/ready.ts → 1 | 0
live/risk/walk-away.feature.ts → 0 | 3
live/risk/walk-away.ts → 2 | 0
live/risk/walk.ts → 13 | 7
live/risk/worst-days.ts → 2 | 1
live/rooms/borrow/borrow.feature.ts → 0 | 1
live/rooms/borrow/index.ts → 5 | 6
live/rooms/card/asks.ts → 2 | 0
live/rooms/card/card.feature.ts → 0 | 1
live/rooms/card/checkout.ts → 0 | 1
live/rooms/card/closed.ts → 3 | 0
live/rooms/card/index.ts → 8 | 8
live/rooms/card/more.ts → 1 | 2
live/rooms/card/notices.ts → 0 | 5
live/rooms/card/sale.ts → 1 | 3
live/rooms/card/stop.ts → 1 | 2
live/rooms/card/try.ts → 0 | 2
live/rooms/card/wallet.ts → 0 | 4
live/rooms/fees/index.ts → 3 | 2
live/rooms/follow-bill.ts → 0 | 1
live/rooms/get-paid/get-paid.feature.ts → 0 | 2
live/rooms/get-paid/index.ts → 21 | 16
live/rooms/get-paid/moved.ts → 4 | 0
live/rooms/get-paid/waits.ts → 3 | 0
live/rooms/get-paid/web.ts → 0 | 1
live/rooms/group/index.ts → 12 | 17
live/rooms/group/page.ts → 0 | 6
live/rooms/index.ts → 11 | 5
live/rooms/limits/index.ts → 7 | 8
live/rooms/limits/limits.feature.ts → 0 | 1
live/rooms/passes/closed.ts → 2 | 0
live/rooms/passes/index.ts → 5 | 8
live/rooms/pay/abroad.ts → 0 | 5
live/rooms/pay/bank.ts → 1 | 4
live/rooms/pay/identify.ts → 0 | 5
live/rooms/payday/plan.ts → 1 | 2
live/rooms/payouts/index.ts → 4 | 5
live/rooms/payouts/may-sign.ts → 0 | 1
live/rooms/savings/may-sign.ts → 0 | 1
live/rooms/savings/reading.ts → 4 | 5
live/rooms/shop/asks.ts → 2 | 0
live/rooms/shop/index.ts → 1 | 12
live/rooms/shop/own-till.ts → 2 | 0
live/rooms/your-ai/index.ts → 2 | 3
live/rooms/your-ai/tools.ts → 0 | 2
live/rooms/your-ai/your-ai.feature.ts → 0 | 1
live/say/coming.ts → 6 | 6
live/say/index.ts → 0 | 1
live/say/ladder-line.ts → 0 | 3
live/say/meant-else.ts → 7 | 0
live/say/numbers-spoken.ts → 2 | 0
live/say/own-sale.ts → 9 | 4
live/say/portfolio.ts → 13 | 8
live/say/reader.ts → 24 | 7
live/say/seen-now.ts → 12 | 3
live/say/seen.ts → 1 | 0
live/say/spoken.ts → 50 | 4
live/say/whole.ts → 0 | 1
live/scan-alerts-later.ts → 0 | 4
live/services.ts → 21 | 8
live/setup/index.ts → 6 | 0
live/setup/parts.ts → 1 | 0
live/shared-link.ts → 0 | 2
live/shared.ts → 28 | 12
live/spend/index.ts → 32 | 18
live/spend/plug.ts → 1 | 0
live/spend/you-can-spend.feature.ts → 0 | 1
live/standing.ts → 1 | 0
live/store.ts → 16 | 9
live/trades-of.ts → 1 | 2
live/waits/drop.ts → 2 | 4
live/waits/happens.ts → 2 | 0
live/waits/index.ts → 17 | 15
live/waits/keep.ts → 5 | 2
live/waits/plan.ts → 0 | 1
live/waits/read.ts → 1 | 2
live/waits/words.ts → 4 | 0
live/wallet-shut.ts → 0 | 2
live/wallet.ts → 5 | 5
live/you/account.feature.ts → 0 | 1
live/you/acts.ts → 1 | 0
live/you/answers.ts → 5 | 0
live/you/can.ts → 2 | 0
live/you/closing.feature.ts → 0 | 2
live/you/closing.ts → 0 | 2
live/you/facts.ts → 2 | 4
live/you/inbox.ts → 16 | 1
live/you/index.ts → 3 | 0
live/you/later.ts → 0 | 2
live/you/left-standing.ts → 3 | 1
live/you/letters.ts → 0 | 6
live/you/lock.ts → 2 | 4
live/you/my-data.ts → 0 | 1
live/you/notices.feature.ts → 0 | 1
live/you/orders.ts → 13 | 19
live/you/parts.ts → 0 | 18
live/you/programs-and-keys.feature.ts → 0 | 1
live/you/reads.ts → 0 | 1
live/you/sign-in-lock.feature.ts → 1 | 1
live/you/somebody-got-in.feature.ts → 0 | 1
live/you/support.feature.ts → 0 | 1
live/you/telling-sends.ts → 0 | 5
live/you/telling-words.ts → 2 | 0
live/you/telling.ts → 3 | 0
live/you/told.ts → 0 | 1
live/you/traders.ts → 9 | 6
live/you/wallets.feature.ts → 0 | 1
live/you/wallets.ts → 7 | 23
ui/account-scope.ts → 5 | 0
ui/alerts/Condition.tsx → 12 | 2
ui/alerts/TellHere.tsx → 11 | 6
ui/alerts/draft.ts → 27 | 0
ui/alerts/offer.ts → 2 | 1
ui/app/coin.tsx → 1 | 0
ui/around/film.ts → 1 | 0
ui/around/first.ts → 2 | 0
ui/around/fresh.ts → 2 | 0
ui/around/held.ts → 1 | 0
ui/around/index.tsx → 3 | 0
ui/around/pages.ts → 0 | 1
ui/around/says.ts → 1 | 0
ui/columns/afford.tsx → 7 | 2
ui/columns/again.ts → 1 | 0
ui/columns/all-ends.tsx → 3 | 5
ui/columns/alone-pages.tsx → 1 | 0
ui/columns/alone.ts → 12 | 3
ui/columns/ask-review.ts → 0 | 3
ui/columns/asks-trading.tsx → 0 | 1
ui/columns/because.tsx → 1 | 1
ui/columns/below.tsx → 4 | 3
ui/columns/beside.tsx → 1 | 1
ui/columns/can-pay.ts → 3 | 8
ui/columns/can.ts → 7 | 7
ui/columns/cash-entries.tsx → 12 | 10
ui/columns/chart.tsx → 2 | 2
ui/columns/checklist.tsx → 1 | 0
ui/columns/close-half.tsx → 0 | 3
ui/columns/closed-list.ts → 2 | 1
ui/columns/coin.tsx → 32 | 13
ui/columns/danger.tsx → 6 | 3
ui/columns/deal-words.ts → 7 | 4
ui/columns/deal.tsx → 3 | 3
ui/columns/doors.tsx → 1 | 1
ui/columns/ended-idea.tsx → 2 | 6
ui/columns/figure.ts → 0 | 4
ui/columns/fresh.tsx → 1 | 0
ui/columns/holds.tsx → 2 | 1
ui/columns/home-dollars.ts → 4 | 0
ui/columns/home-rows.tsx → 0 | 1
ui/columns/home.tsx → 28 | 5
ui/columns/ideas-at.ts → 2 | 1
ui/columns/kept.ts → 0 | 1
ui/columns/kit.tsx → 3 | 8
ui/columns/landed.ts → 2 | 0
ui/columns/last-home.ts → 0 | 1
ui/columns/last-trades.ts → 1 | 2
ui/columns/leaves.ts → 1 | 8
ui/columns/left.ts → 1 | 0
ui/columns/lists.tsx → 0 | 8
ui/columns/made.ts → 2 | 0
ui/columns/margin.ts → 0 | 1
ui/columns/mine.tsx → 3 | 1
ui/columns/money-asked.ts → 0 | 3
ui/columns/money.tsx → 6 | 13
ui/columns/months.tsx → 0 | 2
ui/columns/nearest.ts → 1 | 0
ui/columns/no-stop.ts → 0 | 2
ui/columns/note.tsx → 0 | 1
ui/columns/one-line.ts → 6 | 2
ui/columns/outcome.ts → 1 | 10
ui/columns/outside.ts → 1 | 0
ui/columns/paper.tsx → 0 | 1
ui/columns/pieces.tsx → 14 | 8
ui/columns/reach.ts → 1 | 0
ui/columns/record.tsx → 6 | 8
ui/columns/rest.tsx → 1 | 3
ui/columns/spread.tsx → 5 | 4
ui/columns/stands.ts → 3 | 1
ui/columns/state-move.tsx → 5 | 13
ui/columns/state.tsx → 14 | 23
ui/columns/stretch.tsx → 2 | 0
ui/columns/sure.tsx → 0 | 10
ui/columns/taken.ts → 6 | 8
ui/columns/target-list.tsx → 0 | 1
ui/columns/taxes.tsx → 0 | 1
ui/columns/times.tsx → 31 | 3
ui/columns/to-entry.tsx → 0 | 1
ui/columns/trade-amount.ts → 1 | 2
ui/columns/trail.ts → 1 | 3
ui/columns/waiting.ts → 1 | 0
ui/columns/walk.tsx → 4 | 4
ui/columns/with-kept.ts → 1 | 0
ui/desk/Answer.tsx → 11 | 16
ui/desk/CommandRow.tsx → 12 | 0
ui/desk/Commands.tsx → 8 | 10
ui/desk/DeskKeys.tsx → 1 | 1
ui/desk/FirstTrade.tsx → 4 | 3
ui/desk/Guards.tsx → 1 | 1
ui/desk/Leave.tsx → 10 | 7
ui/desk/LeftToday.tsx → 2 | 2
ui/desk/Review.tsx → 32 | 38
ui/desk/SentLine.tsx → 3 | 0
ui/desk/after/Away.tsx → 4 | 1
ui/desk/after/Holding.tsx → 1 | 0
ui/desk/after/LastTrade.tsx → 0 | 1
ui/desk/after/Line.tsx → 2 | 1
ui/desk/after/NotePanel.tsx → 0 | 1
ui/desk/after/PicturePanel.tsx → 2 | 0
ui/desk/after/SaidWas.tsx → 0 | 1
ui/desk/after/fresh.ts → 2 | 0
ui/desk/after/memory.ts → 5 | 2
ui/desk/after/missed.ts → 7 | 3
ui/desk/after/receipt.ts → 1 | 0
ui/desk/after/while-away.feature.ts → 0 | 1
ui/desk/asked.ts → 2 | 0
ui/desk/boxes/Boxes.tsx → 5 | 2
ui/desk/boxes/between-tabs.ts → 5 | 0
ui/desk/boxes/desks.ts → 12 | 0
ui/desk/boxes/glide.ts → 3 | 0
ui/desk/boxes/kinds.ts → 1 | 0
ui/desk/boxes/layout.ts → 1 | 0
ui/desk/boxes/own-place.ts → 3 | 0
ui/desk/boxes/say.ts → 8 | 0
ui/desk/boxes/store.ts → 3 | 2
ui/desk/boxes/workspace.feature.ts → 0 | 1
ui/desk/chart/Cards.tsx → 11 | 3
ui/desk/chart/Chart.tsx → 8 | 7
ui/desk/chart/Lines.tsx → 0 | 1
ui/desk/chart/Menus.tsx → 0 | 2
ui/desk/chart/PointActions.tsx → 1 | 0
ui/desk/chart/Replay.tsx → 0 | 2
ui/desk/chart/Traded.tsx → 0 | 1
ui/desk/chart/Typed.tsx → 0 | 1
ui/desk/chart/by-market.ts → 2 | 0
ui/desk/chart/chart-sets.feature.ts → 0 | 1
ui/desk/chart/chart-sets.ts → 2 | 0
ui/desk/chart/city-sessions.ts → 0 | 1
ui/desk/chart/drawing.feature.ts → 0 | 1
ui/desk/chart/drawings.ts → 5 | 0
ui/desk/chart/feed.ts → 3 | 2
ui/desk/chart/marks.ts → 9 | 1
ui/desk/chart/money-hand.ts → 2 | 0
ui/desk/chart/point.ts → 2 | 0
ui/desk/chart/profile.ts → 2 | 0
ui/desk/chart/stage.ts → 19 | 5
ui/desk/chart/studies.ts → 0 | 1
ui/desk/chart/traded-layer.ts → 1 | 0
ui/desk/core.tsx → 21 | 16
ui/desk/drafts.ts → 13 | 0
ui/desk/index.tsx → 14 | 4
ui/desk/last-picture.ts → 0 | 1
ui/desk/look-up.ts → 0 | 1
ui/desk/look/Field.tsx → 0 | 1
ui/desk/margins.ts → 1 | 0
ui/desk/one-click-send.ts → 2 | 1
ui/desk/parts/AccountBox.tsx → 1 | 2
ui/desk/parts/ActivityNotice.tsx → 9 | 0
ui/desk/parts/Book.tsx → 23 | 7
ui/desk/parts/ContextPanels.tsx → 8 | 4
ui/desk/parts/DepthCost.tsx → 4 | 2
ui/desk/parts/Exposure.tsx → 4 | 1
ui/desk/parts/FlowTools.tsx → 4 | 7
ui/desk/parts/Glance.tsx → 0 | 1
ui/desk/parts/History.tsx → 9 | 12
ui/desk/parts/IfItMoves.tsx → 0 | 1
ui/desk/parts/Keep.tsx → 4 | 4
ui/desk/parts/KeepReview.tsx → 2 | 2
ui/desk/parts/LastVisit.tsx → 1 | 3
ui/desk/parts/Ledger.tsx → 27 | 9
ui/desk/parts/Levels.tsx → 3 | 2
ui/desk/parts/Lists.tsx → 0 | 1
ui/desk/parts/LookOnly.tsx → 3 | 3
ui/desk/parts/Margin.tsx → 1 | 1
ui/desk/parts/MarketPeek.tsx → 4 | 0
ui/desk/parts/Markets.tsx → 18 | 10
ui/desk/parts/PeekCard.tsx → 0 | 1
ui/desk/parts/PortfolioRisk.tsx → 18 | 25
ui/desk/parts/PriceCard.tsx → 4 | 2
ui/desk/parts/PriceStudy.tsx → 1 | 0
ui/desk/parts/RealTrades.tsx → 2 | 10
ui/desk/parts/RecordedTrade.tsx → 1 | 2
ui/desk/parts/Results.tsx → 1 | 4
ui/desk/parts/ScanMenu.tsx → 0 | 4
ui/desk/parts/Scanner.tsx → 10 | 21
ui/desk/parts/Shared.tsx → 11 | 14
ui/desk/parts/Snapshot.tsx → 0 | 2
ui/desk/parts/StopKeys.tsx → 2 | 4
ui/desk/parts/TargetRows.tsx → 0 | 1
ui/desk/parts/Ticket.tsx → 12 | 3
ui/desk/parts/Views.tsx → 1 | 1
ui/desk/parts/flow-tools.feature.ts → 0 | 1
ui/desk/parts/flow-tools.ts → 2 | 1
ui/desk/parts/history.feature.ts → 0 | 1
ui/desk/parts/plan.ts → 11 | 5
ui/desk/parts/portfolio-risk-sums.ts → 20 | 3
ui/desk/parts/scan-matches.ts → 0 | 9
ui/desk/parts/scan-watch.ts → 2 | 3
ui/desk/parts/scanner-feed.ts → 3 | 2
ui/desk/parts/scanner-rules.ts → 2 | 0
ui/desk/parts/scanner.feature.ts → 0 | 1
ui/desk/parts/scans.ts → 9 | 9
ui/desk/parts/tape-from.ts → 1 | 0
ui/desk/past/account.ts → 3 | 0
ui/desk/past/past-plug.ts → 3 | 3
ui/desk/past/run.ts → 0 | 2
ui/desk/past/tape.ts → 0 | 5
ui/desk/protection.ts → 4 | 2
ui/desk/shortcuts.ts → 1 | 0
ui/desk/slippage.tsx → 0 | 2
ui/desk/waits/cards.tsx → 13 | 4
ui/desk/waits/row.tsx → 5 | 4
ui/desk/wishes.ts → 3 | 0
ui/door/back-in.tsx → 1 | 1
ui/door/steps.tsx → 0 | 6
ui/first/book.tsx → 19 | 27
ui/first/entry.ts → 14 | 10
ui/first/own.ts → 3 | 1
ui/first/reading.tsx → 0 | 4
ui/first/risk.tsx → 3 | 8
ui/first/scenario.tsx → 8 | 8
ui/first/trade-risks.tsx → 25 | 11
ui/first/welcome.tsx → 1 | 13
ui/follow/chart.tsx → 0 | 2
ui/follow/copy-state.ts → 4 | 1
ui/follow/copy-words.ts → 0 | 14
ui/follow/copy.tsx → 17 | 12
ui/follow/index.tsx → 7 | 5
ui/follow/parts.tsx → 6 | 16
ui/follow/phone.tsx → 6 | 5
ui/follow/state.ts → 3 | 6
ui/follow/words.ts → 0 | 24
ui/from-wallet/acts.ts → 0 | 5
ui/from-wallet/form.ts → 0 | 1
ui/from-wallet/glass.tsx → 0 | 7
ui/from-wallet/phone.tsx → 0 | 10
ui/from-wallet/words.ts → 7 | 10
ui/glass/activity-best.tsx → 0 | 8
ui/glass/activity-clock.ts → 1 | 0
ui/glass/activity-days.tsx → 9 | 7
ui/glass/activity-list.tsx → 1 | 4
ui/glass/activity-look.ts → 0 | 1
ui/glass/activity-story.tsx → 0 | 3
ui/glass/activity.tsx → 1 | 1
ui/glass/asked.tsx → 15 | 13
ui/glass/came.ts → 0 | 1
ui/glass/candles.tsx → 3 | 1
ui/glass/cost-rows.ts → 3 | 1
ui/glass/deal-chart.tsx → 1 | 3
ui/glass/door.tsx → 1 | 1
ui/glass/found.tsx → 25 | 5
ui/glass/hero-ink.ts → 2 | 0
ui/glass/hero.tsx → 15 | 6
ui/glass/home-detail.tsx → 0 | 1
ui/glass/home.feature.ts → 0 | 1
ui/glass/home.tsx → 8 | 18
ui/glass/index.tsx → 9 | 0
ui/glass/liquid.ts → 2 | 0
ui/glass/markets.tsx → 10 | 14
ui/glass/money-bills.tsx → 12 | 13
ui/glass/money-form.tsx → 4 | 22
ui/glass/money-lately.tsx → 0 | 4
ui/glass/money-picture.tsx → 0 | 11
ui/glass/money-routes.tsx → 4 | 4
ui/glass/money.tsx → 17 | 4
ui/glass/palette.tsx → 0 | 8
ui/glass/parts.tsx → 5 | 5
ui/glass/reach.ts → 1 | 4
ui/glass/read-told.tsx → 0 | 4
ui/glass/since.ts → 20 | 6
ui/glass/stage-ask.ts → 35 | 14
ui/glass/stage-deal.tsx → 2 | 3
ui/glass/stage-forms.tsx → 18 | 13
ui/glass/stage-lists.tsx → 3 | 19
ui/glass/stage-money.tsx → 3 | 0
ui/glass/stage-own.tsx → 21 | 10
ui/glass/stage-sure.tsx → 6 | 30
ui/glass/stage-taken.tsx → 1 | 6
ui/glass/stage-told.ts → 79 | 120
ui/glass/stage.tsx → 1 | 4
ui/glass/sums.tsx → 6 | 5
ui/glass/tiles.tsx → 12 | 9
ui/glass/way-back.ts → 5 | 0
ui/glass/what-for.tsx → 2 | 2
ui/glass/would.ts → 4 | 0
ui/lab/alone/parts.tsx → 18 | 34
ui/lab/alone/state.ts → 19 | 4
ui/lab/alone/words.ts → 15 | 18
ui/lab/index.tsx → 12 | 1
ui/lab/parts.tsx → 7 | 14
ui/lab/phone.tsx → 12 | 2
ui/lab/state.ts → 3 | 7
ui/lab/words.ts → 1 | 7
ui/night/art.tsx → 1 | 0
ui/night/before.tsx → 0 | 9
ui/night/index.tsx → 2 | 4
ui/night/missing.tsx → 0 | 5
ui/night/picture.tsx → 0 | 2
ui/night/rows.tsx → 0 | 6
ui/night/verdict.tsx → 2 | 4
ui/pay/acts.ts → 9 | 14
ui/pay/all-between.ts → 2 | 0
ui/pay/between.tsx → 1 | 2
ui/pay/brought.ts → 1 | 4
ui/pay/form.ts → 7 | 4
ui/pay/glass.tsx → 2 | 7
ui/pay/more-words.ts → 0 | 3
ui/pay/phone.tsx → 5 | 9
ui/pay/shares.ts → 1 | 0
ui/phone-around/arrives.ts → 1 | 0
ui/phone-around/guide.ts → 1 | 0
ui/phone-around/live.ts → 0 | 4
ui/phone-around/scenes.ts → 1 | 0
ui/phone/candles.tsx → 1 | 3
ui/phone/coin.tsx → 20 | 20
ui/phone/compared.ts → 1 | 0
ui/phone/deal.tsx → 1 | 0
ui/phone/dock.tsx → 2 | 4
ui/phone/finds.tsx → 10 | 1
ui/phone/forms.tsx → 30 | 43
ui/phone/home.tsx → 15 | 21
ui/phone/index.tsx → 5 | 0
ui/phone/opens.ts → 11 | 0
ui/phone/past/room.tsx → 0 | 2
ui/phone/pin.tsx → 3 | 1
ui/phone/place.ts → 2 | 1
ui/phone/pro-book.tsx → 2 | 4
ui/phone/pro.tsx → 0 | 4
ui/phone/real.tsx → 0 | 9
ui/phone/results.tsx → 2 | 1
ui/phone/roll.tsx → 0 | 1
ui/phone/room-activity.tsx → 2 | 6
ui/phone/room-markets.tsx → 0 | 2
ui/phone/room-money.tsx → 20 | 26
ui/phone/scrub.tsx → 35 | 8
ui/phone/sent.tsx → 1 | 0
ui/phone/sheet.tsx → 2 | 0
ui/phone/study-stage.ts → 0 | 2
ui/phone/study-thumb.ts → 0 | 5
ui/phone/study.tsx → 4 | 3
ui/phone/sure.tsx → 6 | 38
ui/phone/taken.tsx → 3 | 7
ui/phone/ten/ask.tsx → 2 | 0
ui/phone/ten/offer.tsx → 1 | 2
ui/phone/ten/room.tsx → 1 | 4
ui/phone/there.tsx → 6 | 4
ui/phone/unsent.ts → 1 | 0
ui/replay/estimated.tsx → 0 | 1
ui/replay/index.tsx → 2 | 11
ui/replay/mobile-ticket.tsx → 0 | 2
ui/replay/outcome.tsx → 0 | 2
ui/replay/own-trades.ts → 2 | 1
ui/replay/receipt.ts → 1 | 0
ui/replay/replay-plug.ts → 1 | 4
ui/room-command.ts → 7 | 0
ui/rooms/borrow/laptop.tsx → 1 | 1
ui/rooms/borrow/parts.tsx → 3 | 4
ui/rooms/borrow/phone.tsx → 1 | 1
ui/rooms/borrow/to-pay.tsx → 2 | 2
ui/rooms/borrow/words.ts → 0 | 3
ui/rooms/card/asks.tsx → 0 | 1
ui/rooms/card/collect.tsx → 0 | 3
ui/rooms/card/more.tsx → 0 | 4
ui/rooms/card/parts.tsx → 8 | 10
ui/rooms/card/refill.tsx → 2 | 2
ui/rooms/card/share.tsx → 0 | 2
ui/rooms/card/shop-pass.tsx → 0 | 8
ui/rooms/card/state.ts → 3 | 11
ui/rooms/card/trouble.tsx → 1 | 1
ui/rooms/card/wallet.tsx → 0 | 4
ui/rooms/family.tsx → 0 | 4
ui/rooms/fees/fees.feature.ts → 0 | 1
ui/rooms/frame.tsx → 3 | 3
ui/rooms/get-paid/buying.tsx → 1 | 4
ui/rooms/get-paid/invoice.tsx → 1 | 1
ui/rooms/get-paid/kit.tsx → 0 | 1
ui/rooms/get-paid/offer.tsx → 1 | 8
ui/rooms/get-paid/paid-into.tsx → 0 | 1
ui/rooms/get-paid/receipt.tsx → 1 | 3
ui/rooms/get-paid/room.tsx → 4 | 6
ui/rooms/get-paid/says.ts → 0 | 2
ui/rooms/get-paid/trading.tsx → 0 | 5
ui/rooms/get-paid/web.tsx → 1 | 2
ui/rooms/group/copies.ts → 1 | 1
ui/rooms/group/edit.tsx → 1 | 4
ui/rooms/group/group.feature.ts → 0 | 1
ui/rooms/group/inside.tsx → 3 | 4
ui/rooms/group/page.tsx → 2 | 16
ui/rooms/group/parts.tsx → 1 | 4
ui/rooms/leaves-anywhere.tsx → 2 | 0
ui/rooms/limits/parts.tsx → 3 | 4
ui/rooms/loose.tsx → 0 | 2
ui/rooms/passes/barcode.tsx → 0 | 1
ui/rooms/passes/parts.tsx → 1 | 11
ui/rooms/passes/till.tsx → 0 | 1
ui/rooms/pay/abroad.tsx → 2 | 10
ui/rooms/pay/bring.tsx → 2 | 3
ui/rooms/pay/invoice.tsx → 0 | 9
ui/rooms/pay/laptop.tsx → 0 | 1
ui/rooms/pay/next.tsx → 10 | 3
ui/rooms/pay/open.tsx → 1 | 2
ui/rooms/pay/parts.tsx → 34 | 20
ui/rooms/pay/pay-from.tsx → 1 | 4
ui/rooms/pay/phone.tsx → 2 | 3
ui/rooms/pay/prepared.ts → 5 | 3
ui/rooms/pay/received-invoice.ts → 1 | 3
ui/rooms/pay/shop-joins.tsx → 3 | 1
ui/rooms/pay/shop-pay.tsx → 0 | 21
ui/rooms/pay/shops-paid.ts → 1 | 0
ui/rooms/pay/state.ts → 8 | 13
ui/rooms/payday/bill-account.tsx → 2 | 3
ui/rooms/payday/every-month.tsx → 2 | 1
ui/rooms/payday/first.ts → 7 | 7
ui/rooms/payday/history.tsx → 8 | 10
ui/rooms/payday/index.tsx → 16 | 4
ui/rooms/payday/missed.tsx → 2 | 2
ui/rooms/payday/named-bill.ts → 1 | 0
ui/rooms/payday/on-its-way.tsx → 2 | 1
ui/rooms/payday/paid-for.ts → 3 | 0
ui/rooms/payday/plan.tsx → 13 | 26
ui/rooms/payday/ready.tsx → 3 | 2
ui/rooms/payday/report.tsx → 0 | 2
ui/rooms/payday/row.tsx → 1 | 1
ui/rooms/payday/setup.tsx → 3 | 0
ui/rooms/payday/win-pays.ts → 4 | 0
ui/rooms/payday/win-receipt.tsx → 6 | 1
ui/rooms/payday/win-row.tsx → 2 | 0
ui/rooms/payouts/laptop.tsx → 2 | 1
ui/rooms/payouts/parts.tsx → 3 | 13
ui/rooms/payouts/phone.tsx → 2 | 1
ui/rooms/payouts/words.ts → 0 | 4
ui/rooms/pays-to.tsx → 0 | 3
ui/rooms/pots.tsx → 0 | 1
ui/rooms/receipt-file.tsx → 0 | 2
ui/rooms/referral.feature.ts → 0 | 2
ui/rooms/referral.tsx → 5 | 2
ui/rooms/savings/laptop.tsx → 1 | 1
ui/rooms/savings/parts.tsx → 3 | 6
ui/rooms/savings/phone.tsx → 1 | 1
ui/rooms/savings/words.ts → 0 | 4
ui/rooms/shop/arrivals.ts → 2 | 0
ui/rooms/shop/book.tsx → 0 | 5
ui/rooms/shop/cash.tsx → 1 | 1
ui/rooms/shop/guests.tsx → 0 | 2
ui/rooms/shop/money.tsx → 1 | 0
ui/rooms/shop/receipt.tsx → 0 | 1
ui/rooms/shop/shop.feature.ts → 0 | 1
ui/rooms/shop/shop.tsx → 2 | 7
ui/rooms/shop/staff.tsx → 0 | 1
ui/rooms/till-sound.tsx → 1 | 0
ui/rooms/till/again.tsx → 1 | 0
ui/rooms/till/asks.tsx → 0 | 1
ui/rooms/till/counter.tsx → 3 | 1
ui/rooms/till/dollars.tsx → 0 | 2
ui/rooms/till/fill.tsx → 0 | 2
ui/rooms/till/sale.tsx → 25 | 17
ui/rooms/till/tap.tsx → 0 | 2
ui/rooms/till/they-read.tsx → 0 | 2
ui/rooms/till/today.tsx → 2 | 1
ui/rooms/your-ai/ask.tsx → 14 | 9
ui/rooms/your-ai/connect.tsx → 4 | 5
ui/rooms/your-ai/idea.tsx → 32 | 22
ui/rooms/your-ai/laptop.tsx → 1 | 1
ui/rooms/your-ai/phone.tsx → 1 | 1
ui/rooms/your-ai/room.tsx → 14 | 19
ui/rooms/your-ai/state.ts → 2 | 9
ui/safe/picture.tsx → 1 | 7
ui/sent/by-hand.ts → 2 | 1
ui/sent/judged.ts → 14 | 2
ui/sent/judges.tsx → 4 | 0
ui/sent/line.ts → 3 | 13
ui/sent/sent.ts → 3 | 0
ui/sheet/engine.ts → 2 | 0
ui/sheet/figures.ts → 0 | 1
ui/sheet/head.ts → 19 | 7
ui/sheet/histories.ts → 7 | 2
ui/sheet/moment.ts → 8 | 0
ui/sheet/rows.ts → 10 | 14
ui/spend/said.ts → 10 | 11
ui/wallet/bare.ts → 0 | 1
ui/wallet/index.tsx → 2 | 1
ui/wallet/need.ts → 3 | 0
ui/you/begin.tsx → 0 | 2
ui/you/closing.tsx → 0 | 3
ui/you/form.tsx → 3 | 5
ui/you/in-turn.ts → 1 | 1
ui/you/kept/allow.tsx → 0 | 2
ui/you/kept/friend.tsx → 0 | 2
ui/you/kept/hand-over.tsx → 2 | 0
ui/you/kept/helping.tsx → 0 | 2
ui/you/kept/index.tsx → 3 | 1
ui/you/kept/main-key.tsx → 2 | 1
ui/you/kept/money.tsx → 5 | 8
ui/you/kept/order.tsx → 3 | 0
ui/you/kept/protect.tsx → 0 | 2
ui/you/kept/reach.tsx → 2 | 2
ui/you/kept/rescue.tsx → 8 | 5
ui/you/kept/said.ts → 0 | 5
ui/you/kept/send-in.tsx → 0 | 1
ui/you/kept/unwarned.tsx → 0 | 2
ui/you/kept/which.tsx → 4 | 0
ui/you/left.ts → 27 | 14
ui/you/left.tsx → 9 | 20
ui/you/letters.tsx → 6 | 2
ui/you/my-data.tsx → 0 | 1
ui/you/new-mark.tsx → 1 | 0
ui/you/news.tsx → 9 | 2
ui/you/parts.tsx → 15 | 12
ui/you/room.tsx → 1 | 0
ui/you/sheet.tsx → 1 | 0
ui/you/telling.tsx → 0 | 3
ui/you/words.ts → 6 | 2
`;
/** Right as they stand, though they break a law by their looks. Whoever adds one says why. */
const RIGHT: readonly string[] = [
  // A name that stands for something else there: a fee in a coin, a size typed in dollars, a result as a share, a level of the chart, a price in dollars.
  'live/moves/sending/rows.ts many(one.fee, one.coin) — dollars, written as a size',
  'live/moves/sending/send.ts many(route.circle.fee, one.coin) — dollars, written as a size',
  'live/moves/sending/send.ts many(view.fee!, coin) — dollars, written as a size',
  'live/moves/sending/ways.ts many(route.circle.fee, coin) — dollars, written as a size',
  'ui/desk/PriceFrom.tsx cash(t.size) — a size, written as dollars',
  'ui/desk/after/SaidWas.tsx add(said.price, said.fees) — a price with dollars',
  'ui/desk/chart/Chart.tsx price(k.value) — dollars, written as a price',
  'ui/desk/chart/Menus.tsx price(mark.value, m) — dollars, written as a price',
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
  "live/money/have.ts 'protected'",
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
/** Only these files, when `pnpm check` asks for the ones somebody changed. */
const ONLY = process.env.TOLD_FILES?.split(' ').filter(Boolean);
/** A name of the code's own, which nobody reads: a variable, a field, a function, a tag. */
const OWN_NAME = /^([\w-]+=)?(\.\w*|<\w*|=\w*|\w*\(\).*)$/;

/** Each place that tells another figure than it told. */
function otherFigures(): { readonly file: string; readonly words: string; readonly line: string }[] {
  const other: { file: string; words: string; line: string }[] = [];
  for (const [file, was] of listed(TOLD))
    for (const [words, right] of was.map(cellsOf)) {
      const here = all.get(file)?.told.get(words);
      if (!here) continue;
      const before = new Map(right.map((cell) => [cell.replace(/ ×\d+$/, ''), Number(/ ×(\d+)$/.exec(cell)?.[1] ?? 1)]));
      // One that stands there once more is free, unless another left in the same go: then it took the other's place.
      const left = [...before].some(([figure, times]) => (here.get(figure)?.times ?? 0) < times);
      // Under a name of the code's own a new one beside all the others is free too, as it is under a new name. Under words that a person reads it never is.
      if (!left && OWN_NAME.test(words)) continue;
      for (const [figure, { start, times }] of here)
        if (!before.has(figure) || (left && times > before.get(figure)!))
          other.push({
            file,
            words,
            line: `${file}:${lineAt(texts.get(file)!, start)} “${words}” tells ${figure}; it told ${right.join(' | ')}`,
          });
    }
  return other;
}
/** Each file that asks less often than before whether something is read, or says less often that it isn't. */
function fellSilent(): { readonly file: string; readonly line: string }[] {
  const silent: { file: string; line: string }[] = [],
    list = listed(TOLD);
  for (const [row] of listed(READING)) {
    const [file, [asked, said]] = cellsOf(row) as [string, [string, string]];
    const now = all.get(file);
    // Where there are fewer words than before, a part of the page went, and its questions with it.
    if (!now || now.told.size < (list.get(file)?.length ?? 0)) continue;
    if (now.asks < Number(asked))
      silent.push({ file, line: `${file} asks ${now.asks} times whether something is read; it asked ${asked} times` });
    if (now.says < Number(said))
      silent.push({ file, line: `${file} says ${now.says} times that something isn’t read; it said so ${said} times` });
  }
  return silent;
}
/** What stands in the code now, put into the lists above. Without `gladly`, what breaks a law keeps its old line. */
function writeAgain(gladly: boolean): void {
  const told = listed(TOLD),
    reading = new Map([...listed(READING).keys()].map((row) => [cellsOf(row)[0], row]));
  const kept = new Set(gladly ? [] : otherFigures().map(({ file, words }) => `${file} ${words}`)),
    silent = new Set(gladly ? [] : fellSilent().map(({ file }) => file));
  for (const file of ONLY ?? [...told.keys(), ...reading.keys()])
    if (!all.has(file)) {
      told.delete(file);
      reading.delete(file);
    }
  for (const [file, now] of all) {
    const old = new Map((told.get(file) ?? []).map((row) => [cellsOf(row)[0], row]));
    const rows = [...now.told].map(([words, figures]) =>
      kept.has(`${file} ${words}`)
        ? old.get(words)!
        : `${words} → ${[...figures].map(([figure, { times }]) => figure + (times > 1 ? ` ×${times}` : '')).join(' | ')}`,
    );
    if (rows.length) told.set(file, rows.sort());
    else told.delete(file);
    if (silent.has(file)) continue;
    if (now.asks || now.says) reading.set(file, `${file} → ${now.asks} | ${now.says}`);
    else reading.delete(file);
  }
  const sorted = <T>(list: ReadonlyMap<string, T>): [string, T][] => [...list].sort(([a], [b]) => (a < b ? -1 : 1));
  const lists = {
    TOLD: sorted(told).flatMap(([file, rows]) => [file, ...rows.map((row) => `  ${row}`)]),
    READING: sorted(reading).map(([, row]) => row),
  };
  const file = join(NEXT, 'laws-source.test.ts'),
    was = readFileSync(file, 'utf8');
  let text = was;
  for (const [name, lines] of Object.entries(lists)) {
    const start = text.indexOf(`const ${name} = \``) + `const ${name} = \``.length;
    const safe = lines.join('\n').replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
    text = `${text.slice(0, start)}\n${safe}\n${text.slice(text.indexOf('`;', start))}`;
  }
  if (text !== was) writeFileSync(file, text);
}
beforeAll(() => {
  for (const it of (readdirSync(NEXT, { recursive: true }) as string[]).map((path) => path.split(sep).join('/')).sort())
    if (/\.tsx?$/.test(it) && !/\.test\./.test(it)) texts.set(it, readFileSync(join(NEXT, it), 'utf8'));
  // To the types an amount is a string. Whatever is called one anywhere is one here by its name.
  const figures = new Set<string>();
  for (const code of texts.values())
    for (const [, name] of code.matchAll(/\b(\w\w+)\??: (?:null \| )?Dec\b/g)) if (!ELSE.has(name!)) figures.add(name!);
  for (const [file, code] of texts) if (SCREENS.test(file) && (!ONLY || ONLY.includes(file))) all.set(file, read(code, file, figures));
  if (process.env.TOLD) writeAgain(process.env.TOLD === 'write');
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
  expect(
    otherFigures().map(({ line }) => line),
    HOW,
  ).toEqual([]);
  // Whoever renames a file or its words needs no new line. But a law that finds hardly any of them has gone blind.
  const places = [...listed(TOLD)].flatMap(([file, was]) => was.map((row) => all.get(file)?.told.has(cellsOf(row)[0])));
  if (!ONLY) expect(places.filter((here) => !here).length, HOW).toBeLessThan(places.length / 4);
});

// Catches: a question "is it read?" that is gone, or its answer: what isn't read then reads as none, as nothing, or as now; it still draws, and every type
// still fits.
it('goes on asking whether something is read, and saying that it isn’t', () => {
  expect(
    fellSilent().map(({ line }) => line),
    HOW,
  ).toEqual([]);
});
