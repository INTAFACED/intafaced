#!/usr/bin/env node
/**
 * Which texts of the screens have no Spanish yet: `node scripts/spanish-left.mjs [part of a path ...] [--count]`. It only tells. A new English sentence stays
 * English for everybody until somebody writes its Spanish in `src/next/speech/app/spanish/`, and no check turns red for it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';

const SRC = fileURLToPath(new URL('../src/next/', import.meta.url));
const { ALL } = await import('../src/next/speech/app/spanish/all.ts');
const { childrenSaid, saidBy } = await import('../src/next/speech/app/says.ts');
const { NAMES } = await import('../src/next/live/markets/words.ts');

/** What these get is no text. */
const MUTE =
  /^(className|class|key|id|d|type|role|style|href|to|src|name|face|of|k|is|rel|target|method|viewBox|points|transform|fill|stroke|autoComplete|inputMode|enterKeyHint|autoCapitalize|htmlFor|form|lang|data-.*|aria-(live|controls|describedby|labelledby|current|haspopup|atomic|relevant|orientation))$/;
/** In an object these are a name for the code, or what somebody may type into Search to find it. Neither is ever shown. */
const MUTE_FIELD = /^(also|called|whole|do|does|id|is|ask|kind|theme|must|scope|purpose|className|cls|style|font|accept)$/,
  /** The same in Search. */
  SEARCH_FIELD = /^(also|words?Of|text|line|next|asked|do|why|is|id|about|called|whole|like)$/,
  MUTE_NAME = /(_ALSO|_CALLED|^ALSO|^CALLED|^cls|[cC]lass)$/;
const TAKES_NO_TEXT =
  /^(querySelector(All)?|closest|matches|matchMedia|getItem|setItem|removeItem|addEventListener|removeEventListener|includes|startsWith|endsWith|indexOf|split|replace|replaceAll|test|exec|RegExp|Error|TypeError|URL|fetch|dispatchEvent|Event|CustomEvent|getAttribute|setAttribute|toggleAttribute|hasAttribute|getPropertyValue|setProperty|createElement|createElementNS|getContext|lazy|require|log|warn|error|has|load|enum|request|Set)$/;
const TEXT = /\p{L}{2}/u;
/** Lists of what people say, in files that hold no text of their own. */
const HEARD =
  /^base\/command\/(everyday|our-words|traders-words|terms|voice-assets|voice-support|over-time|own-money)\.ts$|^live\/say\/(spoken|on-every|ladder-line)\.ts$/;
/** What Search looks for and nobody reads: the words that lead to a row, by the call and the place they have in it. */
const LOOKED_FOR = {
  'base/command/deeds.ts': { row: [0, 2], one: [0, 2], act: [0], o: [0, 2], rule: [0, 2], flip: [0, 2], type: [0, 1, 3], inBoth: [1] },
  'base/command/rows.ts': {
    row: [1, 5],
    step: [1],
    add: [0, 1],
    act: [0],
    answer: [1],
    open: [1, 2],
    inBoth: [0, 1],
    namedOnce: [0, 1],
    namesOf: [1],
    extra: [1],
    hurts: [0],
    searchAll: [1],
  },
  'base/command/markets.ts': { namesOf: [0, 1] },
  'base/command/voice.ts': { readGlobalCtor: [0] },
  'base/command/limits.ts': { row: [0, 4] },
};
/** A line that Search offers or reads, as it is typed: how an order is read is the same in every language. */
const COMMAND =
  /^(?:\{\w+\} )?(?:\{\w+\} )?(?:long|short|buy|sell|close|alert|add|put|take|move|double|scale|convert|if|what if|what is|rsi|stop|target|stop on|all except|day limit|done|use the trades|limit|leverage|trailing stop|risk|winning|losing|half|size|no stop|above|below|1m)\b(?:[^.?!’“]|’s |\.\d)*$/;
/** Small words in a row without a sentence in them: they lead to a row or name an intent, and no page shows them. */
const KEYWORDS = (text) =>
  /^[a-z0-9{}' -]+$/i.test(text) &&
  text.replace(/\{\w*\}/g, '') === text.replace(/\{\w*\}/g, '').toLowerCase() &&
  !/\b(?:is|are|was|were|has|have|your|you|from|so|it|not|each)\b/.test(text) &&
  !/^\{|\}$/.test(text.replace(/\{name\} \{base\}$|\{base\}$/, ''));
const SEARCH = /^(base\/command\/|ui\/room-command|live\/say\/)/;
/** Parts that only ever stand in a sentence, which is asked for with them in it (`THERE`), and what never comes together: "above" goes with the high. */
const PARTS = new Set([
  ', less {loan} borrowed',
  'of your own',
  'German',
  'English',
  '{filled} filled at once',
  '{label} is already above yesterday’s {side} of {price}.',
  '{label} is already below yesterday’s {side} of {price}.',
]);
/** An answer to a German question is German in every language of the app. */
const GERMAN =
  /[äöüß]|\b(?:haben|hat|kann|weiteren|sieben|herauszunehmen|kannst|verschieben|hattest|gelesen)\b|^\{whose\}nein\b|^\{length\} Trades$|^(?:Einstand|Hebel|Risiko|Prozent|Verlierer|Gewinner)$|(?:^|[\s“])(?:Du|Dein\w*|deine?\w*|Dieses|Das|Dafür|Der|Ein Teil|Es sind|Diese|Die letzte|was von selbst|und|ist|sind|im Ersparten|als Dollar|bei deinen|eines davon|davon|weniger als|diese Woche|letzte Woche|Trades? zeigen|zeigen|schließen|Nein|Ja|Handlungsbedarf|Auf den|Bei|In den letzten|Jeder|Melde|Anmelden|Zwangs\w*|Haltekosten|Auftr|Limitauftr)(?=[\s:,{.]|$)/;
const isNode = (it) => typeof it?.type === 'string';
const nameOf = (it) =>
  !it
    ? ''
    : (it.name?.name ??
      (typeof it.name === 'string'
        ? it.name
        : it.type === 'MemberExpression'
          ? nameOf(it.property)
          : it.type === 'CallExpression'
            ? nameOf(it.callee)
            : typeof it.value === 'string'
              ? it.value
              : ''));
const bare = (it) => {
  while (it && /^(Parenthesized|TSNonNull|TSAs|TSSatisfies|Chain)Expression$/.test(it.type)) it = it.expression;
  return it;
};
const gap = (it) => `{${nameOf(it.type === 'BinaryExpression' ? it.left : it).replace(/\W/g, '') || 'x'}}`;
const MOST = 48;
/** What these always answer, so "has no {stopNoun}" is asked for as it stands on the screen (`base/stop-words.ts`). */
const WORDS_OF = new Map([
  ['stopNoun', ['stop loss']],
  ['stopNouns', ['stop loss']],
  ['stopCap', ['Stop loss']],
  ['metNoun', ['stop loss', 'take profit']],
]);
/** The words and the texts that a file keeps under a name of its own, where that name stands for only one thing in it. */
let kept = new Map();
/** One way to read a piece of code, and what was answered on the way: "its" and "close" never stand beside "their" and "closes" of the same question. */
const one = (text, when = {}) => ({ text, when });
const agree = (a, b) => Object.keys(a).every((ask) => b[ask] === undefined || b[ask] === a[ask]);
const join2 = (a, b) =>
  a.flatMap((x) => b.filter((y) => agree(x.when, y.when)).map((y) => one(x.text + y.text, { ...x.when, ...y.when }))).slice(0, MOST);
const answered = (all, ask, is) =>
  all.filter(({ when }) => agree(when, { [ask]: is })).map(({ text, when }) => one(text, { ...when, [ask]: is }));
const asks = (it) => code.slice(it.start, it.end).replace(/\s+/g, ' ');
let code = '';
/** Every way a piece of code can read, with a {gap} for what only the running app knows. */
function ways(from, deep = 0) {
  const it = bare(from);
  if (!it) return [one('')];
  if (it.type === 'Literal') return [one(typeof it.value === 'string' ? it.value : typeof it.value === 'number' ? String(it.value) : '')];
  if (it.type === 'TemplateLiteral')
    return it.quasis.reduce(
      (all, q, i) => join2(join2(all, [one(q.value.cooked ?? '')]), it.expressions[i] ? ways(it.expressions[i], deep) : [one('')]),
      [one('')],
    );
  if (it.type === 'ConditionalExpression')
    return [...answered(ways(it.consequent, deep), asks(it.test), true), ...answered(ways(it.alternate, deep), asks(it.test), false)];
  if (it.type === 'LogicalExpression') return [...(it.operator === '&&' ? [one('')] : ways(it.left, deep)), ...ways(it.right, deep)];
  if (it.type === 'BinaryExpression' && it.operator === '+' && typeof bare(it.right)?.value !== 'number')
    return join2(ways(it.left, deep), ways(it.right, deep));
  if (it.type === 'Identifier' && it.name === 'undefined') return [one('')];
  if (it.type === 'Identifier' && kept.get(it.name) && deep < 3) return ways(kept.get(it.name), deep + 1);
  if (it.type === 'CallExpression' && WORDS_OF.has(nameOf(it.callee))) return WORDS_OF.get(nameOf(it.callee)).map((text) => one(text));
  return [one(gap(it))];
}
const isStringy = (it) => {
  const at = bare(it);
  return (
    !!at &&
    ((at.type === 'Literal' && typeof at.value === 'string') ||
      at.type === 'TemplateLiteral' ||
      (at.type === 'BinaryExpression' && at.operator === '+' && (isStringy(at.left) || isStringy(at.right))) ||
      (at.type === 'ConditionalExpression' && (isStringy(at.consequent) || isStringy(at.alternate))))
  );
};
const jsxText = (raw) =>
  raw
    .split(/\r?\n/)
    .map((line, i) => (i ? line.trimStart() : line))
    .map((line, i, all) => (i < all.length - 1 ? line.trimEnd() : line))
    .filter(Boolean)
    .join(' ');
/** The code of a refusal, which no page shows. */
const CODE = /^[\w@{}:-]+(\.[\w@{}:-]+)+\.?$/;
/** A style, a pattern, a file, and the German that only a browser in German ever asked for. */
const NO_TEXT =
  /\dpx|\}px|var\(|rgb|color-mix|system-ui|sans-serif|url\(|\(\?|\w\?\|.*\||^[\w./{}-]+\.(ts|tsx|txt|png|zip|csv|tsv)$|^\.txt|^https?:|\bsvc-|[äöüß]|^(Dein|Wenn|verlie)|von jetzt an/;
/** "expires {fullDay}": one small word is a text too where a day stands behind it. */
const BEFORE_A_DAY = /^\p{L}{2,} \{(?:fullDay|dayOf|dayDate|dateWords|moment|billTime|timeOf)\}/u;
const looksLikeText = (s) => {
  if (CODE.test(s) || NO_TEXT.test(s)) return false;
  const t = s.replace(/\{\w*\}/g, '').trim();
  return (
    TEXT.test(t) &&
    /[a-z]/.test(t) &&
    (/^[“"]?\p{Lu}[\p{L}’]*$/u.test(t) ||
      /\p{L}{2,}[ ,.’]+\p{L}|\p{L}{2,}[.…?!]$/u.test(t) ||
      /^\{\w*\} \p{L}+/u.test(s) ||
      BEFORE_A_DAY.test(s)) &&
    !/^(M\d|\/|#|\.|--|https?:|[a-z-]+:|data-|var\(|rgb)|=>|;$|^\w+\(|\[[a-z-]+/.test(t)
  );
};

/** What a file keeps under a name that it gives only once. */
function keptIn(program) {
  const all = new Map(),
    see = (it) => {
      if (!isNode(it)) return;
      const named = it.type === 'VariableDeclarator' || /Function/.test(it.type) ? [it.id, ...(it.params ?? [])] : [];
      for (const id of named)
        if (id?.type === 'Identifier') all.set(id.name, all.has(id.name) ? null : id === it.id && hasWords(it.init) ? it.init : null);
      for (const field in it) {
        const v = it[field];
        if (Array.isArray(v)) v.forEach(see);
        else if (isNode(v)) see(v);
      }
    };
  see(program);
  return all;
}
const hasWords = (it) => !!it && (isStringy(it) || WORDS_OF.has(nameOf(bare(it)?.callee)));
export function textsOf(from, file) {
  code = from;
  const { program } = parseSync(file, code);
  kept = keptIn(program);
  const found = [];
  const line = (it) => code.slice(0, it.start).split('\n').length;
  /** In a place that is drawn a single small word is a text too. */
  const take = (all, it, drawn = false) => {
    for (const said of new Set(all.map(({ text }) => text))) {
      // A piece of a page that is written as HTML: the words between its tags, and the ones that are read out.
      if (/^\s*<[!a-z]/i.test(said)) {
        const words = [...said.matchAll(/>([^<>]+)(?=<)|(?:aria-label|title|alt)="([^"]+)"/g)].map(([, text, heard]) => one(text ?? heard));
        if (words.length) take(words, it);
        continue;
      }
      const text = said.replace(/\s+/g, ' ').trim();
      if (
        SEARCH.test(file) &&
        (HEARD.test(file) ||
          PARTS.has(text) ||
          KEYWORDS(text) ||
          (COMMAND.test(text) && /[{\d$…]/.test(text)) ||
          GERMAN.test(text) ||
          /\(\?[:!<=]|\w\|\w/.test(text))
      )
        continue;
      if (TEXT.test(text.replace(/\{\w*\}/g, '')) && (drawn || looksLikeText(text))) found.push({ text, line: line(it), drawn });
    }
  };
  const walk = (it, drawsName = false) => {
    if (!isNode(it)) return;
    if (
      /^(Import|ExportAll|TS(Type|Interface|Union|Literal|Array|Function|Enum|Module))/.test(it.type) ||
      /^TS.*(Type|Keyword|Annotation|Declaration)$/.test(it.type)
    )
      return;
    if (it.type === 'JSXElement' || it.type === 'JSXFragment') {
      let n = 0;
      const kids = it.children.map((c) =>
        c.type === 'JSXText'
          ? [one(jsxText(c.value))]
          : c.type === 'JSXExpressionContainer'
            ? c.expression.type === 'JSXEmptyExpression'
              ? [one('')]
              : drawnWays(c.expression, () => one(`{#${n++}}`))
            : [one(`{#${n++}}`)],
      );
      if (kids.length) take(kids.reduce(join2, [one('')]), it, true);
      // `<Fact name="Filled">` draws its name. An `<input name>` and an `<Icon name>` only have one for the code.
      const drawsName = /^(?!Icon$)[A-Z]/.test(nameOf(it.openingElement?.name));
      if (it.openingElement) for (const a of it.openingElement.attributes) walk(a, drawsName);
      for (const c of it.children) {
        if (c.type === 'JSXText') continue;
        if (c.type === 'JSXExpressionContainer') inner(c.expression);
        else walk(c);
      }
      return;
    }
    if (it.type === 'JSXAttribute') {
      if (MUTE.test(nameOf(it.name)) && !(drawsName && nameOf(it.name) === 'name')) return;
      const v = it.value?.type === 'JSXExpressionContainer' ? it.value.expression : it.value;
      if (isStringy(v))
        take(ways(v), it, !/^(name|side|mode|way|size|at|as|look|tone|kind|by|edge|what|part|room|unit)$/.test(nameOf(it.name)));
      else walk(v);
      return;
    }
    if (isStringy(it)) {
      take(ways(it), it);
      return inner(it);
    }
    // Signs to look for, and no text.
    if (it.type === 'TaggedTemplateExpression' && nameOf(it.tag) === 'raw') return;
    if (it.type === 'CallExpression' || it.type === 'NewExpression') {
      if (TAKES_NO_TEXT.test(nameOf(it.callee)))
        return nameOf(it.callee) === 'split' || (SEARCH.test(file) && isStringy(it.callee.object)) ? undefined : walk(it.callee);
      // `h('b', 'the class', …)` builds an element before the app is there.
      if (nameOf(it.callee) === 'h') return it.arguments.slice(2).forEach((x) => walk(x));
      const mute = LOOKED_FOR[file]?.[nameOf(it.callee)];
      if (mute) return it.arguments.forEach((x, i) => (mute.includes(i) ? undefined : walk(x)));
    }
    if (it.type === 'BinaryExpression' && /^[=!<>]/.test(it.operator)) return;
    if (it.type === 'SwitchCase') return it.consequent.forEach((c) => walk(c));
    if (it.type === 'TaggedTemplateExpression' || (it.type === 'PropertyDefinition' && nameOf(it.key) === 'name')) return;
    if (it.type === 'Property') return (SEARCH.test(file) ? SEARCH_FIELD : MUTE_FIELD).test(nameOf(it.key)) ? undefined : walk(it.value);
    if (it.type === 'VariableDeclarator') return MUTE_NAME.test(nameOf(it.id)) ? undefined : walk(it.init);
    for (const field in it) {
      if (
        field === 'type' ||
        field === 'typeAnnotation' ||
        field === 'typeArguments' ||
        field === 'typeParameters' ||
        field === 'returnType'
      )
        continue;
      const v = it[field];
      if (Array.isArray(v)) v.forEach((x) => walk(x));
      else if (isNode(v)) walk(v);
    }
  };
  /** What was read as a whole already, but for the elements and the calls in it. */
  const inner = (from) => {
    const it = bare(from);
    if (!it) return;
    if (it.type === 'Literal') return;
    if (it.type === 'TemplateLiteral') return it.expressions.forEach(inner);
    if (it.type === 'ConditionalExpression') return [it.consequent, it.alternate].forEach(inner);
    if (it.type === 'LogicalExpression') return [it.left, it.right].forEach(inner);
    if (it.type === 'BinaryExpression') return /^[=!<>]/.test(it.operator) ? undefined : [it.left, it.right].forEach(inner);
    walk(it);
  };
  const drawnWays = (from, element) => {
    const it = bare(from);
    if (it?.type === 'JSXElement' || it?.type === 'JSXFragment') return [element()];
    if (it?.type === 'ConditionalExpression')
      return [
        ...answered(drawnWays(it.consequent, element), asks(it.test), true),
        ...answered(drawnWays(it.alternate, element), asks(it.test), false),
      ];
    if (it?.type === 'LogicalExpression' && it.operator === '&&') return [one(''), ...drawnWays(it.right, element)];
    if (it?.type === 'CallExpression' && /^(map|flatMap)$/.test(nameOf(it.callee))) return [element()];
    return ways(it);
  };
  walk(program);
  return found;
}

/**
 * Files that hold no text of a screen: what somebody may type into Search or into a form, in any language, what an AI or a test reads, and marks that are drawn.
 */
const NOT_SHOWN =
  /^(live\/markets\/said|live\/rooms\/your-ai\/tools|open\/security-lines|get-paid\/(free|sell)-said|ui\/rooms\/shop\/rupiah-words|ui\/phone-around\/parts|ui\/app\/logos|feature-map)\.tsx?$/;
/** "no proof" and "rule out": small words that a type lists are the name of a state or of an act. What a person reads of it stands elsewhere. */
function statesOf(sources) {
  const all = new Set();
  for (const source of sources)
    for (const [, state] of source.matchAll(/(?:[|<:(]|=>)\s*'([a-z][a-z ]* [a-z ]*[a-z])'(?=\s*(?:[|;>)},\]]|$))/gm)) all.add(state);
  const typed = new Set();
  for (const source of sources)
    for (const [, state] of source.matchAll(/(?:\|\s*'([a-z][a-z ]* [a-z ]*[a-z])')|(?:readonly \w+\??: '([a-z][a-z ]* [a-z ]*[a-z])')/g))
      typed.add(state);
  return new Set([...all].filter((state) => typed.has(state)));
}
/** Words of a trading desk that Spanish keeps, and names: a text of nothing else is the same in both. */
const KEPT_WORDS =
  /\b(Long|Short|[Ss]top loss|[Tt]ake profit|[Ss]pread|Trailing|Total|Spending|PnL|SL|TP|USDC?|BTC|IOC|VWAP|NY|PIN|Pro|Rp|min|INTAFACED|Hyperliquid|Ctrl|Alt|Shift|Meta|Control)\b/g;
/** A gap that is called after a market holds a name, and the app looks for one there. */
const A_MARKET = /^(?:coin|base|market|symbol|quote|asset|id)(?:Of)?\d*$/;
/** What the app fills in where a figure would be no example. Each of them has to be said. */
const EXAMPLES = {
  ...Object.fromEntries(['side', 'heldSide', 'held', 'whose', 'said', 'only'].map((one) => [one, ['long', 'short']])),
  ...Object.fromEntries(['guard', 'stopNoun', 'metNoun'].map((one) => [one, ['stop loss']])),
  ...Object.fromEntries(['exit', 'what'].map((one) => [one, ['stop', 'target']])),
  ...Object.fromEntries(['back', 'since', 'where', 'whileOpen', 'own', 'from', 'sideLabel'].map((one) => [one, ['']])),
  ...Object.fromEntries(['label', 'name', 'base', 'coin', 'shortName', 'market', 'toUpperCase'].map((one) => [one, ['BTC']])),
  which: ['bids', 'asks', 'orders'],
  kind: ['bids', 'asks', 'orders'],
  way: ['above', 'below'],
  crosses: ['next crosses', 'next goes above', 'next goes below'],
};
/** The same where a name means something else in one file. */
const THERE = {
  'base/command/account-picture.ts': { own: ['BTC'] },
  'base/command/deeds.ts': { name: ['December 2026'], way: ['by email'] },
  'base/command/looked-at.ts': { whose: ['This account: '], line: ['The stop loss on BTC covers only a part of it.'] },
  'base/command/morning.ts': { side: ['high', 'low'], label: ['BTC'], price: ['100'], join: ['BTC, ETH', 'BTC'] },
  'base/command/my-results.ts': { whose: ['', 'Your own account · '] },
  'base/command/newer-lines.ts': { side: ['above', 'below'] },
  'base/command/questions.ts': {
    x: ['BTC'],
    en: ['at 14:05', 'on 9 January'],
    what: ['funding'],
    when: ['today', 'this week'],
    less: ['', ', less $5 borrowed'],
    listed: ['$5 in dollars in trading and $2 in savings'],
  },
  'base/command/rows.ts': { name: ['', 'BTC, '], words: ['the leverage on BTC'], PUBLIC_ACCOUNT: ['Read a public account'] },
  'base/command/typed.ts': { join: ['ETH'], cash: ['5 USDC'], toLowerCase: ['hype'] },
  'base/command/voice.ts': { label: ['English', 'German'] },
  'base/command/what-is-there.ts': { join: ['', 'BTC ', 'BTC long ', 'short '] },
  'base/command/words.ts': {
    base: ['BTC'],
    size: ['0.5'],
    verb: ['Buy', 'Sell', 'Long', 'Short'],
    sizeWords: ['500 USDC'],
    filled: ['0.5 BTC filled at once'],
  },
};
/** The same question the running app asks. */
export function isSaid(text, said, file = '') {
  if (!SEARCH.test(file)) return saidAs(text, said) || (/\{/.test(text) && saidAs(text, said, 'BTC'));
  const named = { ...EXAMPLES, ...THERE[file] };
  if (ALL[text] !== undefined) return true;
  const filled = [...new Set([...text.matchAll(/\{([a-zA-Z]\w*)\}/g)].map(([, name]) => name))].reduce(
    (all, name) => (named[name] ? all.flatMap((one) => named[name].map((by) => one.replaceAll(`{${name}}`, by))) : all),
    [text],
  );
  return filled.every((one) => saidAs(one.replace(/\s+/g, ' ').trim(), said)) || (filled.length > 1 && saidAs(text, said));
}
function saidAs(text, said, market = '7') {
  let n = 0;
  const all = text
    .split(/(\{#\d+\})/)
    .filter(Boolean)
    .map((part) =>
      /^\{#/.test(part)
        ? { element: n++ }
        : part.replace(/\{(\w*)\}/g, (_, name) =>
            /clock|hour|time/i.test(name) ? '14:05' : name === 'noun' ? 'night' : A_MARKET.test(name) ? market : '7',
          ),
    );
  const next = childrenSaid(all, said);
  const left = next.filter((it, i) => typeof it === 'string' && it === all[i] && TEXT.test(it.replace(/\b(?:BTC|long|short)\b/g, '')));
  return left.length === 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2).filter((one) => !one.startsWith('--')),
    count = process.argv.includes('--count'),
    said = saidBy(ALL, Object.values(NAMES)),
    own = new Set(Object.values(NAMES)),
    left = new Map();
  let all = 0;
  const sources = readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f)),
    files = sources.filter(
      (f) => !/\.(test|feature)\.|test-util|testkit|\.d\.ts$|^(testing|manual|speech|public|pay-page)\//.test(f) && !NOT_SHOWN.test(f),
    ),
    states = statesOf(sources.filter((f) => !/\.(test|feature)\./.test(f)).map((f) => readFileSync(join(SRC, f), 'utf8')));
  for (const file of files.sort()) {
    if (only.length && !only.some((part) => file.includes(part))) continue;
    for (const { text, line } of textsOf(readFileSync(join(SRC, file), 'utf8'), file)) {
      if (states.has(text) || own.has(text) || !TEXT.test(text.replace(/\{#?\w+\}/g, ' ').replace(KEPT_WORDS, ''))) continue;
      all++;
      if (isSaid(text, said, file)) continue;
      // The app says a text sentence by sentence where it isn't on the list as a whole, so only the ones that are missing are told.
      for (const sentence of text.split(
        /(?<=[.?!]) (?=[\p{Lu}\d“${])|(?<=(?:^|[.?!] )\{\w+\}) (?=\p{Lu}[^.?!]*[.?!])|(?<=[.?!])(?=\{\w+\}$)/u,
      ))
        if (!left.has(sentence) && !isSaid(sentence, said, file)) left.set(sentence, `${file}:${line}`);
    }
  }
  if (!count) {
    let last = '';
    for (const [text, at] of left) {
      const [file, line] = at.split(':');
      if (file !== last) console.log(`\n# ${(last = file)}`);
      console.log(`${line}\t${text}`);
    }
  }
  console.log(
    `\n${left.size} texts without Spanish, of ${all} places with a text (${relative(process.cwd(), SRC)}${only.length ? `, only ${only.join(', ')}` : ''}).`,
  );
}
