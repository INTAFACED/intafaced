#!/usr/bin/env node
/**
 * FABRICATED-MONEY GUARD FOR REACT CUSTOMER SURFACES (`apps/customer` + `apps/invitation`).
 *
 * Enforces AGENTS.md floor 8: never show invented live money data (balances, prices, P&L,
 * increments, or computed notionals) to a customer. Illustrative figures are allowed only
 * where clearly marked `TEST` or `DEMO`.
 *
 * Replaces the retired Vue-only `fabricated-money-scan.mjs` (retired in #4570, tracked by #4571).
 *
 * What it checks across `apps/customer/src` and `apps/invitation/src`:
 *   1. Empty-denominator refusal: if either surface directory is missing or yields 0 scanned
 *      production files, exit 1 by name (empty-denominator law).
 *   2. Production imports of test fixtures/mocks: no production module may import a test fixture,
 *      mock, or render-record harness (`*.fixtures.*`, `*.mock.*`, `__fixtures__/`, `fixtures/`,
 *      `mock/`, `render-record/`), nor may code outside `apps/customer/src/app/kit/` import `KitParts`.
 *   3. Literal money values in rendered JSX markup (text nodes, display/value string props, and
 *      JSX expression string/template literals) unless labelled `TEST` or `DEMO`.
 *   4. Literal money values in component-local or module data fixtures (money-named object
 *      properties, money-named constants, and production JSON files) unless labelled `TEST` or `DEMO`
 *      and visibly tagged in every component that renders them.
 *   5. Invented money increments (`tickSize`, `lotSize`, `stepSize`, `minQty`, `minNotional`,
 *      `maxQty`, `priceDp`, `sizeDp`, `pipSize`, `contractSize`, `coinScale`, `baseCoinScale`,
 *      `quoteScale`) defaulted to a non-zero decimal string, numeric digit count, ternary, or
 *      hardcoded decimal constant. `?? null` and `?? '0'` are allowed.
 *   6. Money-times-money arithmetic in JSX expressions (`{row.price * row.amount}`).
 *
 * Usage:
 *   node tooling/ci/fabricated-money-scan.mjs
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SURFACES = ['apps/customer/src', 'apps/invitation/src'];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'static', '.git', 'vendor', 'vendored', '__tests__']);

/** Non-money JSON metadata files that live inside the scanned surface trees. */
const METADATA_JSON = new Set(['apps/customer/src/app/beta-screens.json', 'apps/invitation/src/components/SOURCE-PROVENANCE.json']);

/**
 * Dedicated `/kit` design-preview surfaces whose entire route is illustrative.
 * Allowed ONLY while the file still visibly renders a `TEST` or `DEMO` marker in JSX.
 */
export const DEDICATED_DEMO_SURFACES = new Set(['apps/customer/src/app/kit/VoltKit.tsx', 'apps/customer/src/app/kit/KitParts.tsx']);

/**
 * Confirmed empty-holdings zero displays, ratcheted by exact file and exact text (multiset).
 * Both render `$0.00` ONLY inside `if (empty)` after the balance service confirmed zero holdings.
 * Never add unverified defaults here.
 *
 * @type {Record<string, string[]>}
 */
export const EMPTY_STATE_ZEROS = {
  'apps/customer/src/features/home/screen/HomePro.tsx': ['value="0.00"'],
  'apps/customer/src/features/home/screen/index.tsx': ['value="0.00"'],
};

/**
 * The three money-shaped literal patterns, carried over from the retired scan, refined to exclude
 * dotted versions/IPs (`203.0.113.10`), ISO timestamps (`T00:00:00.000Z`), and CSS/time units (`0.12 ms`, `1.25rem`).
 *
 * @type {{ name: string, pattern: RegExp }[]}
 */
export const MONEY_SHAPES = [
  { name: 'currency symbol against a digit', pattern: /[$€£¥₿]\s?\d/g },
  { name: 'thousands-separated group', pattern: /\d{1,3}(?:,\d{3})+/g },
  {
    name: 'two or more decimal places',
    pattern: /(?<![\d.:])\b\d+\.\d{2,}\b(?!\.\d)(?!\s*(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|fr|ms|s|deg|rad|turn|dpi|dppx)\b)/g,
  },
];

/** Non-money technical/visual JSX attributes whose string literals are never customer money figures. */
const NON_MONEY_ATTRS = new Set([
  'className',
  'class',
  'style',
  'd',
  'viewBox',
  'points',
  'transform',
  'stroke',
  'strokeWidth',
  'strokeDasharray',
  'strokeDashoffset',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeOpacity',
  'fill',
  'fillOpacity',
  'fillRule',
  'clipRule',
  'opacity',
  'stopOpacity',
  'offset',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'preserveAspectRatio',
  'xmlns',
  'href',
  'src',
  'to',
  'path',
  'id',
  'key',
  'name',
  'type',
  'step',
  'min',
  'max',
  'pattern',
  'version',
  'role',
  'rel',
  'target',
  'autoComplete',
  'inputMode',
  'lang',
  'dir',
  'dateTime',
  'timeZone',
  'strength',
  'duration',
  'delay',
  'scale',
  'quality',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'padding',
  'margin',
  'gap',
  'radius',
  'border',
  'aria-controls',
  'aria-describedby',
  'aria-labelledby',
]);

const INCREMENT_FIELDS =
  'tick_?[Ss]ize|lot_?[Ss]ize|step_?[Ss]ize|min_?Qty|min_?Notional|max_?Qty|price_?Dp|size_?Dp|pip_?[Ss]ize|contract_?Size|coin_?Scale|base_?Coin_?Scale|quote_?Scale';

const INCREMENT_RULES = [
  {
    name: 'increment defaulted to a literal decimal string',
    pattern: new RegExp(String.raw`\b(?:${INCREMENT_FIELDS})\b\s*(?:\?\?|\|\|)\s*['"\`]\s*(?:0*\.\d*[1-9]|[1-9])`, 'g'),
  },
  {
    name: 'precision defaulted to a literal digit count',
    pattern: new RegExp(String.raw`\b(?:${INCREMENT_FIELDS})\b\s*(?:\?\?|\|\|)\s*\d+(?:\.\d+)?\b`, 'g'),
  },
  {
    name: 'increment bound to a hardcoded decimal constant',
    pattern: new RegExp(
      String.raw`(?:const|let|var)\s+\w*(?:${INCREMENT_FIELDS})\w*\s*(?::[^=\n]+)?=\s*['"\`]\s*(?:0*\.\d*[1-9]|[1-9])`,
      'gi',
    ),
  },
  {
    name: 'increment defaulted through a ternary',
    pattern: new RegExp(
      String.raw`\b(?:${INCREMENT_FIELDS})\b\s*(?:===?|!==?)\s*(?:null|undefined)\s*\?\s*(?:['"\`]\s*(?:0*\.\d*[1-9]|[1-9])|\d+(?:\.\d+)?\b)`,
      'g',
    ),
  },
];

const MONEY_FIELDS = 'price|amount|qty|quantity|volume|turnover|total|balance|fee|notional|cost';
const MONEY_IDENT = String.raw`(?:[\w$]+\.)?[\w$]*(?:${MONEY_FIELDS})[\w$]*`;
const JSX_ARITHMETIC_RE = new RegExp(String.raw`\b(?:${MONEY_IDENT})\s*\*\s*(?:${MONEY_IDENT})`, 'gi');

const STRICT_MONEY_PROP_RE =
  /\b(balance|totalUsd|cashUsd|cryptoUsd|usdValue|usdChange24h|change24hUsd|price|last|bid|ask|markPrice|entryPrice|exitPrice|liquidationPrice|indexPrice|pnl|profit|loss|equity|notional|held|available|turnover)\s*:\s*(?:['"`]([^'"`\n]+)['"`]|(-?\d+\.\d{2,})\b)/g;

const DISPLAY_MONEY_PROP_RE = /\b(value|amount|hero|figure|total|display)\s*:\s*['"]([^'"\n]+)['"]/g;

const MONEY_CONST_RE =
  /(?:const|let|var)\s+(\w*(?:balance|price|pnl|profit|loss|equity|notional|totalUsd|cashUsd|cryptoUsd|usdValue|lastPrice|markPrice|bidPrice|askPrice|volume)\w*)\s*(?::[^=\n]+)?=\s*(?:['"`]([^'"`\n]+)['"`]|(-?\d+\.\d{2,})\b)/gi;

const IMPORT_RE =
  /(?:import|export)\s+(?!type\b)[\s\S]{0,300}?\bfrom\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const TEST_FIXTURE_SPEC_RE =
  /(?:\.(?:fixtures|mock)(?:\.[cm]?[jt]sx?)?$|\/(?:__fixtures__|fixtures|mock|render-record)(?:\/|$)|\/(?:mock|harness)\.(?:[cm]?[jt]sx?)$)/;

const MONEY_EXPR_PROPS = new Set([
  'value',
  'amount',
  'price',
  'balance',
  'total',
  'pnl',
  'profit',
  'loss',
  'change',
  'available',
  'held',
  'bid',
  'ask',
  'last',
  'mark',
  'equity',
  'notional',
  'fee',
  'cost',
  'figure',
  'hero',
  'display',
]);

const VISIBLE_DEMO_JSX_RE =
  /<TestTag\b|>\s*(?:TEST|DEMO)\b|\b(?:TEST|DEMO)\s*\{|·\s*(?:TEST|DEMO)\b|\b(?:TEST|DEMO)\s*·|\b(?:TEST|DEMO)\s+(?:figures|sample|preview|rows|orders|levels|data|balance)\b|\b(?:TEST|DEMO)\.\s/;

export function isTestOrFixtureFile(relPath) {
  const rel = relPath.split(sep).join('/');
  if (/\.(?:test|spec|golden|pw|compare)\.[cm]?[jt]sx?$/.test(rel)) return true;
  if (/\.test-util\.[cm]?[jt]sx?$/.test(rel)) return true;
  if (/\.(?:fixtures|mock)\.(?:d\.)?[cm]?[jt]sx?$/.test(rel)) return true;
  if (/(?:^|\/)(?:mock|harness)\.(?:d\.)?[cm]?[jt]sx?$/.test(rel)) return true;
  if (/(?:^|\/)(?:__fixtures__|__tests__|fixtures|mock|harness|render-record)\//.test(rel)) return true;
  if (/(?:^|\/)pay\/portal\/board\//.test(rel)) return true;
  if (/(?:^|\/)(?:b-mock|b-mock-install|mock-contract-kit|contract-cases)\.[cm]?[jt]sx?$/.test(rel)) return true;
  return false;
}

/**
 * Blank line comments, block/JSX comments, and regex literals while preserving newlines so
 * reported line numbers remain exact.
 */
export function stripCommentsAndRegex(source) {
  let out = '';
  let i = 0;
  let prev = '';
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];

    // Closing JSX tag `</` — never a regex start.
    if (c === '<' && next === '/') {
      out += '</';
      i += 2;
      prev = 'tag';
      continue;
    }

    // Line comment
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }

    // Block comment (also blanks JSX `{/* ... */}`)
    if (c === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }

    // Quoted strings
    if (c === "'" || c === '"') {
      out += c;
      i++;
      while (i < n && source[i] !== c) {
        if (source[i] === '\\' && i + 1 < n) {
          out += source[i] + source[i + 1];
          i += 2;
        } else {
          out += source[i];
          i++;
        }
      }
      if (i < n) {
        out += source[i];
        i++;
      }
      prev = 'str';
      continue;
    }

    // Template literals (track nested `${...}` carefully)
    if (c === '`') {
      out += c;
      i++;
      while (i < n && source[i] !== '`') {
        if (source[i] === '\\' && i + 1 < n) {
          out += source[i] + source[i + 1];
          i += 2;
        } else {
          out += source[i];
          i++;
        }
      }
      if (i < n) {
        out += source[i];
        i++;
      }
      prev = 'str';
      continue;
    }

    // Regex literal heuristic: `/` after an operator or keyword that precedes an expression.
    if (c === '/' && next !== '/' && next !== '*' && (prev === '' || prev === 'op')) {
      let j = i + 1;
      let inClass = false;
      let ok = false;
      while (j < n && source[j] !== '\n') {
        if (source[j] === '\\') {
          j += 2;
          continue;
        }
        if (source[j] === '[') inClass = true;
        else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) {
          ok = true;
          break;
        }
        j++;
      }
      if (ok) {
        out += ' '.repeat(j - i + 1);
        i = j + 1;
        while (i < n && /[a-z]/i.test(source[i])) {
          out += ' ';
          i++;
        }
        prev = 're';
        continue;
      }
    }

    if (!/\s/.test(c)) {
      if (/[=([,{;:!?&|+\-*<>~^%]/.test(c)) {
        prev = 'op';
      } else if (/[a-zA-Z0-9_$]/.test(c)) {
        let k = i;
        while (k < n && /[a-zA-Z0-9_$]/.test(source[k])) k++;
        const word = source.slice(i, k);
        out += word;
        i = k;
        prev = /^(?:return|case|throw|in|of|typeof|void|delete|new|else|await|yield)$/.test(word) ? 'op' : 'id';
        continue;
      } else {
        prev = 'other';
      }
    }

    out += c;
    i++;
  }
  return out;
}

/**
 * Split comment-stripped source into top-level blocks so we can scope local `const` data fixtures
 * to the specific component functions that render them (never exempting a whole mixed file).
 */
function topLevelBlocks(clean) {
  const blocks = [];
  let i = 0;
  const n = clean.length;
  let depth = 0;
  let blockStart = 0;

  const flush = (end) => {
    const slice = clean.slice(blockStart, end);
    const trimmed = slice.trim();
    if (trimmed) {
      const offset = blockStart + slice.indexOf(trimmed);
      const declMatch = /^(export\s+(?:default\s+)?)?(?:async\s+)?(function|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(trimmed);
      blocks.push({
        start: offset,
        end,
        exported: Boolean(declMatch?.[1]),
        kind: declMatch?.[2] ?? 'other',
        name: declMatch?.[3] ?? null,
        text: trimmed,
      });
    }
    blockStart = end;
  };

  while (i < n) {
    const c = clean[i];
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (i < n && clean[i] !== c) i += clean[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') {
      depth++;
      i++;
      continue;
    }
    if (c === '}' || c === ')' || c === ']') {
      if (depth > 0) depth--;
      i++;
      if (depth === 0 && c === '}') {
        // Don't split inside a TS type annotation like `const X: ReadonlyArray<{ a: string }> = [...]`.
        const rest = clean.slice(i).trimStart();
        if (!/^(?:[>=,:|&.;]|as\b|satisfies\b)/.test(rest)) flush(i);
      }
      continue;
    }
    if (depth === 0 && c === ';') {
      i++;
      flush(i);
      continue;
    }
    i++;
  }
  if (blockStart < n) flush(n);
  return blocks;
}

/**
 * A top-level non-exported `const NAME = ...` holding illustrative data is allowed ONLY when at
 * least one top-level component in the same file references `NAME`, AND every referencing block
 * visibly renders `<TestTag` or a `TEST`/`DEMO` label in JSX.
 */
function labelledLocalFixtureRanges(clean) {
  const blocks = topLevelBlocks(clean);
  const ranges = [];
  for (const b of blocks) {
    if (b.exported || !b.name || (b.kind !== 'const' && b.kind !== 'let')) continue;
    // Only consider data declarations (not component functions themselves).
    if (/=>\s*(?:\(|\{[\s\S]*?<)/.test(b.text)) continue;
    const refRe = new RegExp(`\\b${b.name}\\b`);
    const consumers = blocks.filter((other) => other !== b && refRe.test(other.text));
    if (consumers.length > 0 && consumers.every((c) => VISIBLE_DEMO_JSX_RE.test(c.text))) {
      ranges.push([b.start, b.end]);
    }
  }
  return ranges;
}

function inRanges(index, ranges) {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function hasInlineDemoLabel(text) {
  return /\b(?:TEST|DEMO)\b/.test(text);
}

/** Extract balanced `{...}` blocks immediately inside JSX (`> { ... } <`, including multiline). */
function jsxChildExpressions(clean) {
  const out = [];
  const n = clean.length;
  for (let i = 0; i < n - 1; i++) {
    if (clean[i] !== '>') continue;
    if (i > 0 && (clean[i - 1] === '=' || clean[i - 1] === '-')) continue;
    // Skip whitespace between `>` and `{`.
    let k = i + 1;
    while (k < n && /\s/.test(clean[k])) k++;
    if (clean[k] !== '{') continue;
    // Exclude TS declarations (`function foo<T>() {}`, `class A<T> {}`, `interface A<T> {}`, `type X = A<T> {}`).
    const beforeLine = clean.slice(Math.max(0, clean.lastIndexOf('\n', i) + 1), i);
    if (/\b(?:function|class|interface|type|extends|implements)\b/.test(beforeLine)) continue;
    let depth = 1;
    let j = k + 1;
    while (j < n && depth > 0) {
      const c = clean[j];
      if (c === "'" || c === '"' || c === '`') {
        j++;
        while (j < n && clean[j] !== c) j += clean[j] === '\\' ? 2 : 1;
        j++;
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
    if (depth === 0) {
      const expr = clean.slice(k + 1, j - 1);
      const after = clean.slice(j).trimStart();
      if (after.startsWith('<') || after.startsWith('{') || /^[^;{}()\n]*<\//.test(after)) {
        out.push({ start: k + 1, expr });
      }
    }
  }
  return out;
}

/** Extract balanced `{...}` expressions on money-named JSX props (`value={...}`, `price={...}`). */
function jsxMoneyExprProps(clean) {
  const out = [];
  const n = clean.length;
  const re = /\b([A-Za-z_][\w-]*)\s*=\s*\{/g;
  for (const m of clean.matchAll(re)) {
    const prop = m[1];
    if (!MONEY_EXPR_PROPS.has(prop)) continue;
    const start = m.index + m[0].length;
    let depth = 1;
    let j = start;
    while (j < n && depth > 0) {
      const c = clean[j];
      if (c === "'" || c === '"' || c === '`') {
        j++;
        while (j < n && clean[j] !== c) j += clean[j] === '\\' ? 2 : 1;
        j++;
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
    if (depth === 0) {
      const expr = clean.slice(start, j - 1);
      // Plain single string props `prop={'...'}` are already handled by propRe; only check compound expressions here.
      if (/^\s*(?:"[^"\n]*"|'[^'\n]*')\s*$/.test(expr)) continue;
      out.push({ prop, start, expr });
    }
  }
  return out;
}

/**
 * Blank nested JSX opening/closing tags (`<div style={{...}}>`, `</div>`) and `t('...')` i18n
 * keys inside a JSX child expression so 2c inspects only the expression's own string literals
 * (nested tags' own props and children are already scanned by 2a/2b/2c).
 */
function stripNestedJsxTagsAndI18n(expr) {
  let out = '';
  let i = 0;
  const n = expr.length;
  while (i < n) {
    if (expr[i] === '<' && (/[A-Za-z/]/.test(expr[i + 1] ?? '') || expr[i + 1] === '>')) {
      out += ' ';
      i++;
      let braceDepth = 0;
      while (i < n) {
        const c = expr[i];
        if (c === "'" || c === '"' || c === '`') {
          out += ' ';
          i++;
          while (i < n && expr[i] !== c) {
            if (expr[i] === '\\' && i + 1 < n) {
              out += expr[i + 1] === '\n' ? '\n ' : '  ';
              i += 2;
            } else {
              out += expr[i] === '\n' ? '\n' : ' ';
              i++;
            }
          }
          if (i < n) {
            out += ' ';
            i++;
          }
          continue;
        }
        if (c === '{') braceDepth++;
        else if (c === '}' && braceDepth > 0) braceDepth--;
        else if (c === '>' && braceDepth === 0) {
          out += ' ';
          i++;
          break;
        }
        out += c === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    out += expr[i];
    i++;
  }
  // Blank i18n lookup keys like `t('1 coin under $1')` or `tp('...')`.
  return out.replace(/\b(?:[a-z]+\.)?t[a-z]?\(\s*(?:'[^'\n]*'|"[^"\n]*")/g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * Scan one production source file and return all findings.
 *
 * @param {string} source
 * @param {string} relPath - repo-relative POSIX path
 * @returns {{ file: string, line: number, rule: string, text: string }[]}
 */
export function scanSource(source, relPath) {
  const rel = relPath.split(sep).join('/');
  const findings = [];

  if (rel.endsWith('.json')) {
    if (METADATA_JSON.has(rel)) return findings;
    if (hasInlineDemoLabel(source)) return findings;
    for (const shape of MONEY_SHAPES) {
      for (const m of source.matchAll(shape.pattern)) {
        findings.push({
          file: rel,
          line: lineOf(source, m.index),
          rule: `unlabelled JSON fixture: ${shape.name}`,
          text: m[0].trim(),
        });
      }
    }
    return findings;
  }

  const clean = stripCommentsAndRegex(source);

  // 1. Production code importing test fixtures, mocks, or /kit preview parts.
  for (const m of clean.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2] ?? m[3] ?? '';
    if (TEST_FIXTURE_SPEC_RE.test(spec)) {
      findings.push({
        file: rel,
        line: lineOf(clean, m.index),
        rule: 'production code imports a test fixture or mock',
        text: spec,
      });
    } else if (!rel.startsWith('apps/customer/src/app/kit/') && /(?:^|\/)KitParts(?:\.[jt]sx?)?$/.test(spec)) {
      findings.push({
        file: rel,
        line: lineOf(clean, m.index),
        rule: 'production code imports /kit preview parts',
        text: spec,
      });
    }
  }

  // Dedicated `/kit` preview surfaces: allowed only while visibly labelled TEST/DEMO in JSX.
  if (DEDICATED_DEMO_SURFACES.has(rel)) {
    if (!VISIBLE_DEMO_JSX_RE.test(clean)) {
      findings.push({
        file: rel,
        line: 1,
        rule: 'dedicated demo/kit surface is missing a visible TEST or DEMO label in JSX',
        text: rel,
      });
    }
    return findings;
  }

  const isJsx = rel.endsWith('.tsx') || rel.endsWith('.jsx');
  const localDemoRanges = isJsx ? labelledLocalFixtureRanges(clean) : [];

  // 2. Literal money in rendered JSX markup (props, text nodes, and child expressions).
  if (isJsx) {
    // 2a. JSX string props (excluding non-money technical/visual attributes and `data-*`)
    const propRe = /\b([A-Za-z_][\w-]*)\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|\{\s*(?:"([^"\n]*)"|'([^'\n]*)')\s*\})/g;
    for (const m of clean.matchAll(propRe)) {
      const prop = m[1];
      if (NON_MONEY_ATTRS.has(prop) || prop.startsWith('data-')) continue;
      const val = m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
      if (hasInlineDemoLabel(val)) continue;
      for (const shape of MONEY_SHAPES) {
        if (val.match(shape.pattern)) {
          findings.push({
            file: rel,
            line: lineOf(clean, m.index),
            rule: `JSX prop ${prop}: ${shape.name}`,
            text: `${prop}="${val}"`,
          });
        }
      }
    }

    // 2b. JSX text children (`>text<`, including multiline)
    const textRe = /(?<![=\s-])>([^<>{}]+)<(?=[A-Za-z/])/g;
    for (const m of clean.matchAll(textRe)) {
      const txt = m[1].trim();
      if (!txt || /^[|&?:;,)([\]]/.test(txt) || hasInlineDemoLabel(txt)) continue;
      for (const shape of MONEY_SHAPES) {
        for (const h of txt.matchAll(shape.pattern)) {
          findings.push({
            file: rel,
            line: lineOf(clean, m.index + m[1].indexOf(h[0]) + 1),
            rule: `JSX text: ${shape.name}`,
            text: h[0].trim(),
          });
        }
      }
    }

    // 2c. JSX child expressions (`>{...}<`): string/template literals and money * money arithmetic
    for (const { start, expr } of jsxChildExpressions(clean)) {
      const trimmed = expr.trim();
      if (!trimmed) continue;

      // Money * money arithmetic in JSX
      for (const am of expr.matchAll(JSX_ARITHMETIC_RE)) {
        findings.push({
          file: rel,
          line: lineOf(clean, start + am.index),
          rule: 'money multiplied by money in JSX — a figure no service sent',
          text: am[0].trim().replace(/\s+/g, ' '),
        });
      }

      const exprForStrings = stripNestedJsxTagsAndI18n(expr);
      for (const sm of exprForStrings.matchAll(/['"`]([^'"`\n]+)['"`]/g)) {
        const val = sm[1];
        if (hasInlineDemoLabel(val) || /\$\{/.test(val)) continue;
        if (/(?:rgba?|hsla?|cubic-bezier)\(|shadow-\[/.test(val)) continue;
        for (const shape of MONEY_SHAPES) {
          for (const h of val.matchAll(shape.pattern)) {
            findings.push({
              file: rel,
              line: lineOf(clean, start + sm.index),
              rule: `JSX expression literal: ${shape.name}`,
              text: h[0].trim(),
            });
          }
        }
      }
    }

    // 2d. Compound JSX expression props on money-named attributes (`value={live ?? '$12,468.50'}`)
    for (const { prop, start, expr } of jsxMoneyExprProps(clean)) {
      if (/^\s*(?:[a-z]+\.)?t\s*\(/.test(expr)) continue;
      for (const sm of expr.matchAll(/['"`]([^'"`\n]+)['"`]/g)) {
        const val = sm[1];
        if (hasInlineDemoLabel(val) || /\$\{/.test(val)) continue;
        for (const shape of MONEY_SHAPES) {
          if (val.match(shape.pattern)) {
            findings.push({
              file: rel,
              line: lineOf(clean, start + sm.index),
              rule: `JSX expression prop ${prop}: ${shape.name}`,
              text: `${prop}={... '${val}' ...}`,
            });
          }
        }
      }
    }
  }

  // 3. Literal money in component-local or module data fixtures.
  for (const m of clean.matchAll(STRICT_MONEY_PROP_RE)) {
    if (inRanges(m.index, localDemoRanges)) continue;
    const val = m[2] ?? m[3] ?? '';
    if (hasInlineDemoLabel(val) || /\$\{/.test(val)) continue;
    for (const shape of MONEY_SHAPES) {
      if (val.match(shape.pattern)) {
        findings.push({
          file: rel,
          line: lineOf(clean, m.index),
          rule: `data fixture field ${m[1]}: ${shape.name}`,
          text: `${m[1]}: '${val}'`,
        });
      }
    }
  }

  for (const m of clean.matchAll(DISPLAY_MONEY_PROP_RE)) {
    if (inRanges(m.index, localDemoRanges)) continue;
    const val = m[2] ?? '';
    if (hasInlineDemoLabel(val) || /\$\{/.test(val)) continue;
    for (const shape of MONEY_SHAPES.slice(0, 2)) {
      if (val.match(shape.pattern)) {
        findings.push({
          file: rel,
          line: lineOf(clean, m.index),
          rule: `data fixture field ${m[1]}: ${shape.name}`,
          text: `${m[1]}: '${val}'`,
        });
      }
    }
  }

  for (const m of clean.matchAll(MONEY_CONST_RE)) {
    if (inRanges(m.index, localDemoRanges)) continue;
    const name = m[1] ?? '';
    const val = m[2] ?? m[3] ?? '';
    if (hasInlineDemoLabel(val) || /\$\{/.test(val)) continue;
    for (const shape of MONEY_SHAPES) {
      if (val.match(shape.pattern)) {
        findings.push({
          file: rel,
          line: lineOf(clean, m.index),
          rule: `hardcoded money constant ${name}: ${shape.name}`,
          text: m[0].trim().replace(/\s+/g, ' '),
        });
      }
    }
  }

  // 4. Invented money increments.
  for (const rule of INCREMENT_RULES) {
    for (const m of clean.matchAll(rule.pattern)) {
      if (inRanges(m.index, localDemoRanges)) continue;
      findings.push({
        file: rel,
        line: lineOf(clean, m.index),
        rule: rule.name,
        text: m[0].trim().replace(/\s+/g, ' '),
      });
    }
  }

  return findings;
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(?:tsx|ts|jsx|js|mjs|cjs|json)$/.test(entry.name)) yield full;
  }
}

/**
 * Scan every surface under `rootDir` and compare against the ratcheted `allowlist`.
 *
 * @param {string} rootDir
 * @param {{ surfaces?: string[], allowlist?: Record<string, string[]> }} [options]
 */
export function scanTree(rootDir, { surfaces = SURFACES, allowlist = EMPTY_STATE_ZEROS } = {}) {
  const bySurface = {};
  const emptySurfaces = [];
  const findings = [];
  let scanned = 0;

  for (const surface of surfaces) {
    const dir = join(rootDir, surface);
    let count = 0;
    if (existsSync(dir)) {
      for (const file of walk(dir)) {
        const rel = relative(rootDir, file).split(sep).join('/');
        if (isTestOrFixtureFile(rel)) continue;
        count++;
        scanned++;
        const source = readFileSync(file, 'utf8');
        findings.push(...scanSource(source, rel));
      }
    }
    bySurface[surface] = count;
    if (count === 0) emptySurfaces.push(surface);
  }

  const byFile = new Map();
  for (const hit of findings) {
    if (!byFile.has(hit.file)) byFile.set(hit.file, []);
    byFile.get(hit.file).push(hit);
  }

  const problems = [];

  for (const [file, hits] of byFile) {
    const remaining = [...(allowlist[file] ?? [])];
    for (const hit of hits) {
      const at = remaining.indexOf(hit.text);
      if (at >= 0) remaining.splice(at, 1);
      else problems.push({ severity: 'new', ...hit });
    }
  }

  for (const [file, allowed] of Object.entries(allowlist)) {
    if (!existsSync(join(rootDir, file))) continue;
    const remaining = (byFile.get(file) ?? []).map((h) => h.text);
    for (const text of allowed) {
      const at = remaining.indexOf(text);
      if (at >= 0) remaining.splice(at, 1);
      else problems.push({ severity: 'stale', file, text });
    }
  }

  return { scanned, bySurface, emptySurfaces, findings, problems };
}

function main() {
  const root = process.cwd();
  const result = scanTree(root);

  if (result.emptySurfaces.length > 0 || result.scanned === 0) {
    console.error(
      `✖ FABRICATED MONEY SCAN FAILED — ${result.emptySurfaces.join(', ')} is missing or empty (0 production files scanned). NOTHING WAS SCANNED.`,
    );
    console.error('  Refusing to report clean over an empty surface (empty-denominator law).');
    process.exit(1);
  }

  if (result.problems.length === 0) {
    const breakdown = Object.entries(result.bySurface)
      .map(([s, n]) => `${s}: ${n}`)
      .join(', ');
    const allowedCount = Object.values(EMPTY_STATE_ZEROS).reduce((n, rows) => n + rows.length, 0);
    console.log(
      `✓ fabricated-money — ${result.scanned} production file(s) scanned (${breakdown}), ` +
        `0 unlabelled money literals (${allowedCount} confirmed empty-holdings zero(s) allowlisted)`,
    );
    process.exit(0);
  }

  const grew = result.problems.filter((p) => p.severity === 'new');
  const stale = result.problems.filter((p) => p.severity === 'stale');

  console.error(`\n✖ FABRICATED MONEY SCAN FAILED — ${result.problems.length} problem(s) across ${result.scanned} scanned file(s).\n`);

  for (const p of grew) {
    console.error(`  ${p.file}:${p.line}`);
    console.error(`    "${p.text}"`);
    console.error(`    → ${p.rule}`);
    console.error(
      '    → Money on a customer surface must come from a service response, or render the absence.\n' +
        '      Illustrative figures must be clearly marked TEST or DEMO in rendered UI. Increments\n' +
        '      (tickSize, lotSize, etc.) belong to the instrument: if unpublished, refuse or use null.\n',
    );
  }

  for (const p of stale) {
    console.error(`  ${p.file}`);
    console.error(`    EMPTY_STATE_ZEROS lists "${p.text}", which is no longer matched`);
    console.error('    → Remove the stale entry from EMPTY_STATE_ZEROS in tooling/ci/fabricated-money-scan.mjs.\n');
  }

  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
