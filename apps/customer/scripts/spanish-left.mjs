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
const TAKES_NO_TEXT =
  /^(querySelector(All)?|closest|matches|matchMedia|getItem|setItem|removeItem|addEventListener|removeEventListener|includes|startsWith|endsWith|indexOf|split|replace|replaceAll|test|exec|RegExp|Error|TypeError|URL|fetch|dispatchEvent|Event|CustomEvent|getAttribute|setAttribute|toggleAttribute|hasAttribute|getPropertyValue|setProperty|createElement|createElementNS|getContext|lazy|require|log|warn|error|has|load)$/;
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
const gap = (it) => `{${nameOf(it).replace(/\W/g, '') || 'x'}}`;
const MOST = 24;
const join2 = (a, b) => a.flatMap((x) => b.map((y) => x + y)).slice(0, MOST);
/** Every way a piece of code can read, with a {gap} for what only the running app knows. Null: it is no text. */
function ways(from) {
  const it = bare(from);
  if (!it) return [''];
  if (it.type === 'Literal') return [typeof it.value === 'string' ? it.value : typeof it.value === 'number' ? String(it.value) : ''];
  if (it.type === 'TemplateLiteral')
    return it.quasis.reduce(
      (all, q, i) => join2(join2(all, [q.value.cooked ?? '']), it.expressions[i] ? ways(it.expressions[i]) : ['']),
      [''],
    );
  if (it.type === 'ConditionalExpression') return [...new Set([...ways(it.consequent), ...ways(it.alternate)])];
  if (it.type === 'LogicalExpression') return [...new Set([...(it.operator === '&&' ? [''] : ways(it.left)), ...ways(it.right)])];
  if (it.type === 'BinaryExpression' && it.operator === '+') return join2(ways(it.left), ways(it.right));
  if (it.type === 'Identifier' && it.name === 'undefined') return [''];
  return [gap(it)];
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
const CODE = /^[a-z_]+(\.[a-z_{}]+)+$/;
const looksLikeText = (s) => {
  if (CODE.test(s)) return false;
  const t = s.replace(/\{\w*\}/g, '').trim();
  return (
    TEXT.test(t) &&
    /[a-z]/.test(t) &&
    (/^[“"]?\p{Lu}[\p{L}’]*$/u.test(t) || /\p{L}{2,}[ ,.’]+\p{L}|\p{L}{2,}[.…?!]$/u.test(t) || /^\{\w*\} \p{L}+/u.test(s)) &&
    !/^(M\d|\/|#|\.|--|https?:|[a-z-]+:|data-|var\(|rgb)|=>|;$|^\w+\(|\[[a-z-]+/.test(t)
  );
};

export function textsOf(code, file) {
  const { program } = parseSync(file, code);
  const found = [];
  const line = (it) => code.slice(0, it.start).split('\n').length;
  /** In a place that is drawn a single small word is a text too. */
  const take = (all, it, drawn = false) => {
    for (const one of new Set(all)) {
      const text = one.replace(/\s+/g, ' ').trim();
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
  const walk = (it) => {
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
          ? [jsxText(c.value)]
          : c.type === 'JSXExpressionContainer'
            ? c.expression.type === 'JSXEmptyExpression'
              ? ['']
              : drawnWays(c.expression, () => `{#${n++}}`)
            : [`{#${n++}}`],
      );
      if (kids.length) take(kids.reduce(join2, ['']), it, true);
      if (it.openingElement) for (const a of it.openingElement.attributes) walk(a);
      for (const c of it.children) {
        if (c.type === 'JSXText') continue;
        if (c.type === 'JSXExpressionContainer') inner(c.expression);
        else walk(c);
      }
      return;
    }
    if (it.type === 'JSXAttribute') {
      if (MUTE.test(nameOf(it.name))) return;
      const v = it.value?.type === 'JSXExpressionContainer' ? it.value.expression : it.value;
      if (isStringy(v)) take(ways(v), it, !/^(side|mode|way|size|at|as|look|tone|kind|by|edge|what|part|room|unit)$/.test(nameOf(it.name)));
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
      if (TAKES_NO_TEXT.test(nameOf(it.callee))) return isStringy(it.callee.object) ? undefined : walk(it.callee);
      const mute = LOOKED_FOR[file]?.[nameOf(it.callee)];
      if (mute) return it.arguments.forEach((one, i) => (mute.includes(i) ? undefined : walk(one)));
    }
    if (it.type === 'BinaryExpression' && /^[=!<>]/.test(it.operator)) return;
    if (it.type === 'SwitchCase') return it.consequent.forEach((c) => walk(c));
    if (it.type === 'Property')
      return SEARCH.test(file) && /^(also|words?Of|text|line|next|asked|do|why|is|id|about|called|whole|like)$/.test(nameOf(it.key))
        ? undefined
        : walk(it.value);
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
      return [...new Set([...drawnWays(it.consequent, element), ...drawnWays(it.alternate, element)])];
    if (it?.type === 'LogicalExpression' && it.operator === '&&') return [...new Set(['', ...drawnWays(it.right, element)])];
    if (it?.type === 'CallExpression' && /^(map|flatMap)$/.test(nameOf(it.callee))) return [element()];
    return ways(it);
  };
  walk(program);
  return found;
}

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
  const named = { ...EXAMPLES, ...THERE[file] };
  if (ALL[text] !== undefined) return true;
  const filled = [...new Set([...text.matchAll(/\{([a-zA-Z]\w*)\}/g)].map(([, name]) => name))].reduce(
    (all, name) => (named[name] ? all.flatMap((one) => named[name].map((by) => one.replaceAll(`{${name}}`, by))) : all),
    [text],
  );
  return filled.every((one) => saidAs(one.replace(/\s+/g, ' ').trim(), said)) || (filled.length > 1 && saidAs(text, said));
}
function saidAs(text, said) {
  let n = 0;
  const all = text
    .split(/(\{#\d+\})/)
    .filter(Boolean)
    .map((part) =>
      /^\{#/.test(part) ? { element: n++ } : part.replace(/\{(\w*)\}/g, (_, name) => (/clock|hour|time/i.test(name) ? '14:05' : '7')),
    );
  const next = childrenSaid(all, said);
  const left = next.filter((it, i) => typeof it === 'string' && it === all[i] && TEXT.test(it.replace(/\b(?:BTC|long|short)\b/g, '')));
  return left.length === 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2).filter((one) => !one.startsWith('--')),
    count = process.argv.includes('--count'),
    said = saidBy(ALL, Object.values(NAMES)),
    left = new Map();
  let all = 0;
  const files = readdirSync(SRC, { recursive: true }).filter(
    (f) => /\.tsx?$/.test(f) && !/\.(test|feature)\.|test-util|testkit|\.d\.ts$|^(testing|manual|speech|public|pay-page)\//.test(f),
  );
  for (const file of files.sort()) {
    if (only.length && !only.some((part) => file.includes(part))) continue;
    for (const { text, line } of textsOf(readFileSync(join(SRC, file), 'utf8'), file)) {
      all++;
      if (!isSaid(text, said, file) && !left.has(text)) left.set(text, `${file}:${line}`);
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
