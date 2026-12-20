#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { autoRevertOf } from './exact-revert.mjs';

const SCOPE = /^(?:apps\/customer\/|packages\/ui\/src\/lit\/).+\.(?:css|tsx?|mjs)$/;
const PX_ALLOWED = /^packages\/ui\/src\/lit\/(?!templates\/)/;
const NOT_JUDGED =
  /^packages\/ui\/src\/(?:theme\/|tokens\.|lit\/tokens\.ts$|lit\/lit\.css$)|\.generated\.|(?:\.|\/)(?:test|spec|fixtures?|pw|stories)\.|\/__tests__\/|\/__gallery__\/|\/tests\/|(?:^|[./])playwright\.config\.|(?:^|[./])vitest[\w.]*\.config\.|(?:^|[./])vite\.config\.|\.d\.ts$/;
const ALLOW = /look-drift-allow:\s*\S.{3,}/;
export const DESK_HOME = /^apps\/customer\/src\/(?:app\/products\/desk|features\/trade\/screen\/(?:perps|desk|futures))\//;
const OTHER_LOOK = {
  desk: /(?<![\w-])--app-[a-z]|\.app-[a-z]|['"`\s]app-[a-z][\w-]*(?=['"`\s])|@intafaced\/ui\/app\b/,
  app: /(?<![\w-])--ds-[a-z]|\.ds-[a-z]/,
};

const DESK_SHEET = 'packages/ui/src/lit/lit.css';
let deskNames;
export function namesDeclared(css) {
  return new Set([...css.matchAll(/^\s*(--(?:lit|ds)-[a-z][\w-]*)\s*:/gm)].map((m) => m[1]));
}
const deskNamesNow = () => (deskNames ??= existsSync(DESK_SHEET) ? namesDeclared(readFileSync(DESK_SHEET, 'utf8')) : new Set());

const ANY_LENGTH = /(?<![\w.#-])-?(?!0(?:\.0*)?[a-z])(?!1px\b)\d*\.?\d+(?:px|rem|em|ch|ex|lh|rlh|cq[a-z]+|pt|cm|mm|in)\b/;
const ANY_TIME = /(?<![\w.#-])(?!0m?s\b)\d*\.?\d+m?s\b/;
const ANY_WEIGHT = /\bfont-weight\s*:\s*\d/;
const TIMES_A_NUMBER = /\*\s*(?!-?1(?![\d.]))-?\d*\.?\d+(?![\d.%a-z])|(?<![\w.-])(?!-?1\s)-?\d*\.?\d+\s*\*/;
const TW_STEP =
  /(?<![\w-])-?(?:[pm][xysetb]?|gap(?:-[xy])?|[wh]|size|(?:min|max)-[wh]|inset(?:-[xy])?|space-[xy])-(?!0\b)\d[\d.]*(?![\w/-])/;
const STYLE_NUMBER =
  /\b(?:(?:min|max)?(?:Width|Height|BlockSize|InlineSize)|width|height|blockSize|inlineSize|(?:padding|margin|inset)\w*|gap|rowGap|columnGap|fontSize|fontWeight|borderRadius)\s*:\s*-?(?!0\b|1\b)\d/;
const LINE_WEIGHT = /(?<![\w.])-?(?:2|1\.5|0\.5)px\b/g;
const IS_A_LINE = /^\s*(?:border|outline|text-decoration|text-underline|stroke|column-rule)(?!-radius|[\w-]*-radius)[\w-]*\s*:/;
const noImages = (code) => code.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/g, 'url()');
const FROM_THE_SHELL = new Set(['--if-banner-offset']);

function deskFindings(code, kind, asksWidth) {
  const found = [];
  const declared = kind === 'css' ? noImages(cssDeclarations(code)) : '';
  const texts = asksWidth
    ? []
    : kind === 'css'
      ? [IS_A_LINE.test(declared) ? declared.replace(LINE_WEIGHT, '') : declared]
      : strings(code).map(noImages);
  const classes = kind === 'ts' && CLASS_CONTEXT.test(code) ? classStrings(code) : [];
  const raw = (text) => ANY_LENGTH.test(text) || ANY_WEIGHT.test(text) || (text.includes('var(--') && TIMES_A_NUMBER.test(text));
  if (
    texts.some(raw) ||
    (kind === 'css' && ANY_TIME.test(declared)) ||
    (/\bstyle=\{\{/.test(code) && STYLE_NUMBER.test(code)) ||
    classes.some((c) => TW_STEP.test(c))
  )
    found.push("size outside the desk's values");
  const names = deskNamesNow();
  for (const [name] of code.matchAll(/(?<![\w-])--(?:if|color|lit|ds)-[a-z][\w-]*(?![\w-]|\s*:)/g))
    if (!FROM_THE_SHELL.has(name) && (/^--(?:if|color)-/.test(name) || (names.size && !names.has(name)))) {
      found.push("name the desk doesn't have");
      break;
    }
  return found;
}
const APP_LINE = /\(\s*(?:min|max)-width\s*:\s*102[34](?:\.\d+)?px\s*\)|\bwidth\s*[<>]=?\s*102[34](?:\.\d+)?px/;
const FIRST_PAINT = /^apps\/customer\/src\/app\/boot\.ts$/;
const APP_BY_WIDTH = /\binner(?:Width|\.width)\b[^;]*\b102[34]\b/;

const NAMED =
  'white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|silver|gold|navy|teal|cyan|magenta|lime|maroon|olive|aqua|fuchsia|brown|indigo|violet';
const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const TW_COLOUR_PREFIX =
  'bg|text|border(?:-[xytrblse])?|ring|ring-offset|fill|stroke|from|via|to|shadow|outline|decoration|accent|caret|divide|placeholder';

const CSS_RULES = [
  ['raw colour', /(?<![\w&-])#[0-9a-fA-F]{3,8}\b/],
  ['raw colour', /[=:]\s*['"]?%23[0-9a-fA-F]{3,8}\b/],
  ['raw colour', /\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(\s*[\d.]/],
  ['raw colour', new RegExp(`(?:^|[:\\s,(])(?:${NAMED})\\s*(?:;|!|$|\\)|})`, 'i')],
  ['pixel size', /(?<![\w.])-?(?!0px\b|1px\b)\d*\.?\d+px\b/],
  [
    'physical side',
    /(?:^|[\s;{])(?:margin|padding|border|scroll-margin|scroll-padding)-(?:left|right)\b|(?:^|[\s;{])(?:left|right)\s*:|border-(?:top|bottom)-(?:left|right)-radius|(?:text-align|float|clear)\s*:\s*(?:left|right)\b/,
  ],
];

const CSS_BLOCK =
  /(?:^|[\s;{])(?:margin|padding|border|scroll-margin|scroll-padding)-(?:top|bottom)(?!\w|-(?:left|right)-)|(?:^|[\s;{])(?:top|bottom)\s*:/;
const TS_BLOCK = [
  /\b(?:margin|padding|border|scrollMargin|scrollPadding)(?:Top|Bottom)(?:Width|Color|Style)?\s*:|\.style\.(?:margin|padding|border)(?:Top|Bottom)\w*\s*=/,
  /['"`][^'"`]*\b(?:margin|padding|border)-(?:top|bottom)(?!\w|-(?:left|right)-)[^'"`]*['"`]/,
];
const TW_BLOCK =
  /(?<![\w-])-?(?:(?:mt|mb|pt|pb|top|bottom|scroll-mt|scroll-mb|scroll-pt|scroll-pb)-(?:\d[\w./]*|px|auto|full|\[[^\]]+\]|\([^)]+\))|(?:border-t|border-b|rounded-t|rounded-b)(?:-[\w./[\]()%-]+)?)(?![\w-])/;

const TW_PHYSICAL =
  /(?<![\w-])-?(?:(?:ml|mr|pl|pr|left|right|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-(?:\d[\w./]*|px|auto|full|\[[^\]]+\])|(?:border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br)(?:-[\w./[\]%-]+)?)(?![\w-])|(?<![\w-])(?:text|float|clear)-(?:left|right)(?![\w-])/;
const TS_RULES = [
  ['raw colour', /['"`](?=[^'"`]*(?:\(|\b[a-z-]+\s*:|\b(?:solid|dashed|dotted)\b))[^'"`]*[\s(:,]#[0-9a-fA-F]{3,8}\b[^'"`]*['"`]/],
  ['raw colour', /['"`][^'"`]*\b(?:rgba?|hsla?|oklch|oklab)\(\s*[\d.][^'"`]*['"`]/],
  ['raw colour', new RegExp(`(?<![\\w-])(?:${TW_COLOUR_PREFIX})-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?![\\w-])`)],
  ['raw colour', /-\[(?:#|rgba?\(|hsla?\()/],
  ['pixel size', /['"`][^'"`]*(?<![\w.])-?(?!0px\b|1px\b)\d*\.?\d+px\b[^'"`]*['"`]/],
  ['pixel size', /-\[\d*\.?\d+px\]/],
  [
    'physical side',
    /\b(?:margin|padding|border|scrollMargin|scrollPadding)(?:Left|Right)\b|\bborder(?:Top|Bottom)(?:Left|Right)Radius\b|\b(?:textAlign|float)\s*:\s*['"](?:left|right)['"]/,
  ],
  ['physical side', /['"`][^'"`]*\b(?:(?:margin|padding|border)-(?:left|right)\b|(?:text-align|float)\s*:\s*(?:left|right)\b)[^'"`]*['"`]/],
];
const TS_BARE_HEX = /['"`]#[0-9a-fA-F]{3,8}['"`]/g;
const LINK_BEFORE = /\b(?:href|to|hash|anchor|id|htmlFor)\s*[=:]\s*\{?\s*$/;
const CLASS_CONTEXT = /\bclassName\b|\bclass=|\b(?:cn|cx|clsx|cva|twMerge|tv)\(|\btw`/;

const strings = (code) => [...code.matchAll(/(["'`])((?:(?!\1).)*)\1/g)].map((m) => m[2]);

function classStrings(code) {
  const out = [];
  for (const m of code.matchAll(/(?:\b(aria-[\w-]+|title|alt|placeholder|label|children)\s*[=:]\s*\{?\s*)?(["'`])((?:(?!\2).)*)\2/g))
    if (!m[1]) out.push(m[3]);
  return out;
}

function cssDeclarations(code) {
  const after = code.includes('{') ? code.slice(code.lastIndexOf('{') + 1) : code;
  const text = after.replace(/\[[^\]]*\]/g, '');
  const selectorOnly = !code.includes('{') && /,\s*$/.test(text) && !text.includes(';') && !/%|\(|\d(?:px|rem|em|deg)\b/.test(text);
  return selectorOnly ? '' : text;
}

const KIT_CLASS = /\.(?:lit|app)-[a-z]/;

function cssSelector(code) {
  if (/^\s*@/.test(code)) return '';
  if (code.includes('{')) return code.slice(0, code.indexOf('{'));
  return /,\s*$/.test(code) && !code.includes(';') && !/^\s*[\w-]+\s*:\s/.test(code) ? code : '';
}

const TYPE_ROLE_OF = {
  '2xs': 'caption',
  xs: 'micro',
  sm: 'label',
  base: 'body',
  md: 'heading',
  lg: 'heading',
  xl: 'figure',
  '2xl': 'title',
  hero: 'hero',
  'hero-pro': 'hero',
};
const MIX = (role) => `color-mix() of ${role}`;
const OLD_COLOUR = {
  bg: '--lit-page',
  base: '--lit-page',
  background: '--lit-page',
  shell: '--lit-page-2',
  panel: '--lit-solid-bg',
  surface: '--lit-solid-bg',
  raised: '--lit-solid-bg-raised',
  'surface-raised': '--lit-solid-bg-raised',
  hover: '--lit-solid-bg-raised',
  popover: '--lit-solid-bg-raised',
  menu: '--lit-solid-bg-raised',
  tooltip: '--lit-solid-bg-raised',
  'surface-overlay': '--lit-solid-bg-raised',
  field: '--lit-control-bg',
  'pill-active': MIX('--lit-accent'),
  selected: MIX('--lit-accent'),
  line: '--lit-line-strong',
  'line-strong': '--lit-line-strong',
  'line-stronger': '--lit-line-strong',
  'line-popup': '--lit-line-strong',
  border: '--lit-line-strong',
  'border-strong': '--lit-line-strong',
  'border-accent': '--lit-control-rim-active',
  divider: '--lit-line-strong',
  'search-border': '--lit-line-strong',
  'destination-border': '--lit-line-strong',
  grid: '--lit-grid-line',
  fg: '--lit-text-1',
  text: '--lit-text-1',
  'fg-2': '--lit-text-2',
  muted: '--lit-text-2',
  'text-muted': '--lit-text-2',
  'unavailable-text': '--lit-text-2',
  'fg-3': '--lit-text-3',
  'text-faint': '--lit-text-3',
  'mix-secondary': '--lit-text-3',
  'fg-disabled': '--lit-text-disabled',
  lime: '--lit-accent-fill',
  accent: '--lit-accent-fill',
  'lime-hover': '--lit-accent-hot',
  'accent-bright': '--lit-accent-hot',
  'lime-press': '--lit-accent-fill-2',
  'accent-dim': '--lit-accent-deep',
  'lime-soft': MIX('--lit-accent'),
  'accent-glow': MIX('--lit-accent'),
  'on-lime': '--lit-on-accent',
  'text-on-accent': '--lit-on-accent',
  'accent-text': '--lit-accent-text',
  focus: '--lit-focus',
  up: '--lit-up',
  long: '--lit-up',
  'vol-up': '--lit-up',
  'up-text': '--lit-up-text',
  'on-up': '--lit-on-market',
  'on-down': '--lit-on-market',
  down: '--lit-down',
  short: '--lit-down',
  'vol-down': '--lit-down',
  danger: '--lit-down',
  'down-text': '--lit-down-text',
  'up-bg': MIX('--lit-up'),
  'up-bg-soft': MIX('--lit-up'),
  'up-hover': MIX('--lit-up'),
  'long-dim': MIX('--lit-up'),
  'down-bg': MIX('--lit-down'),
  'down-hover': MIX('--lit-down'),
  'short-dim': MIX('--lit-down'),
  positive: '--lit-up-text',
  negative: '--lit-down-text',
  warn: '--lit-warn-text',
  'warn-text': '--lit-warn-text',
  error: '--lit-error-text',
  'error-text': '--lit-error-text',
  info: '--lit-accent-text',
  azure: '--lit-accent-text',
  'azure-dim': '--lit-accent-deep',
  scrim: '--lit-scrim',
  'overlay-hover': MIX('--lit-text-1'),
  'overlay-press': MIX('--lit-text-1'),
  'overlay-disabled': MIX('--lit-text-1'),
};
for (let k = 1; k <= 6; k++) OLD_COLOUR[`alloc-${k}`] = `--lit-link-${((k - 1) % 4) + 1}`;
const FONT_ROLE = { ui: '--lit-font-ui', body: '--lit-font-ui', display: '--lit-font-ui', sans: '--lit-font-ui', mono: '--lit-font-mono' };
const RADIUS_ROLE = {
  '2xs': '--lit-radius-mark',
  xs: '--lit-radius-chip',
  sm: '--lit-radius-control',
  md: '--lit-radius-tile',
  lg: '--lit-radius-panel',
  pill: '--lit-radius-key',
};

export function oldTokenRole(name) {
  let m;
  if ((m = /^--color-(.+)$/.exec(name))) return OLD_COLOUR[m[1]] ?? 'a --lit-* colour role';
  if (name === '--font-sans') return FONT_ROLE.sans;
  if ((m = /^--text-(14|15|18)$/.exec(name)))
    return { 14: '--lit-type-body-size', 15: '--lit-type-notice-size', 18: '--lit-type-heading-size' }[m[1]];
  if (name.startsWith('--spacing-')) return 'a --lit-gap-* or --lit-pad-* role';
  if (!(m = /^--if-(.+)$/.exec(name))) return null;
  const n = m[1];
  if ((m = /^(text|leading|weight)-(.+)$/.exec(n)) && TYPE_ROLE_OF[m[2]])
    return `--lit-type-${TYPE_ROLE_OF[m[2]]}-${{ text: 'size', leading: 'line', weight: 'weight' }[m[1]]}`;
  if (n === 'tracking-tight') return '--lit-type-hero-tracking';
  if ((m = /^font-(.+)$/.exec(n))) return FONT_ROLE[m[1]] ?? '--lit-font-ui';
  if ((m = /^(?:r|radius)-(.+)$/.exec(n))) return RADIUS_ROLE[m[1]] ?? 'a --lit-radius-* role';
  return OLD_COLOUR[n] ?? null;
}

export function oldTokens(code) {
  const out = [];
  for (const m of code.matchAll(/(?<![\w-])--[a-z][\w-]*(?![\w-])/g)) {
    if (/^\s*['"`]?\s*:(?!:)/.test(code.slice(m.index + m[0].length))) continue;
    const use = oldTokenRole(m[0]);
    if (use) out.push({ name: m[0], use });
  }
  return out;
}

export function judgeLine(line, kind, state = { query: 0 }, { newLook = false, room = false, product = null, firstPaint = false } = {}) {
  if (ALLOW.test(line)) return [];
  const code =
    kind === 'css'
      ? line.replace(/\/\*.*?\*\//g, '')
      : /^\s*(?:\*|\/\*)/.test(line)
        ? ''
        : line
            .replace(/\/\*.*?\*\//g, '')
            .replace(/(^|[^:])\/\/.*$/, '$1')
            .replace(/(?<![\w-])(?:min|max)-\[\d*\.?\d+px\]:/g, '')
            .replace(/\((?:min-|max-)?(?:width|height)\s*:\s*\d*\.?\d+px\)/g, '()');
  const found = new Set();
  if (product && OTHER_LOOK[product].test(code)) found.add("another product's look");
  const asksWidth = /@(?:media|container)\b/.test(code);
  if (product === 'desk') for (const rule of deskFindings(code, kind, asksWidth)) found.add(rule);
  if (
    product === 'app' &&
    !firstPaint &&
    (kind === 'css' ? state.appLine && /(?:^|[\s;{])display\s*:\s*none\b/.test(code) : APP_LINE.test(line) || APP_BY_WIDTH.test(line))
  )
    found.add('an app chosen by width');
  if (kind === 'css') {
    const query = asksWidth || state.query > 0;
    const decl = cssDeclarations(code);
    const weights = /^\s*(?:border|outline|text-decoration|text-underline|stroke|column-rule)[\w-]*\s*:/.test(decl)
      ? decl.replace(/(?<![\w.])-?(?:2|1\.5|0\.5)px\b/g, '')
      : decl;
    for (const [rule, re] of CSS_RULES) {
      if (rule === 'pixel size' && query) continue;
      if (re.test(rule === 'pixel size' ? weights : decl)) found.add(rule);
    }
    if (newLook && CSS_BLOCK.test(decl)) found.add('top or bottom side');
    if (room && KIT_CLASS.test(cssSelector(code))) found.add('kit part restyled');
    if (room && oldTokens(code).length) found.add('old token name');
    return [...found];
  }
  for (const [rule, re] of TS_RULES) if (re.test(code)) found.add(rule);
  for (const m of code.matchAll(TS_BARE_HEX)) if (!LINK_BEFORE.test(code.slice(0, m.index))) found.add('raw colour');
  if (CLASS_CONTEXT.test(code) && classStrings(code).some((c) => TW_PHYSICAL.test(c))) found.add('physical side');
  if (newLook && (TS_BLOCK.some((re) => re.test(code)) || (CLASS_CONTEXT.test(code) && classStrings(code).some((c) => TW_BLOCK.test(c)))))
    found.add('top or bottom side');
  if (room && oldTokens(code).length) found.add('old token name');
  return [...found];
}

function withoutComments(line, kind, state) {
  let out = '';
  let quote = null;
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    if (state.comment) {
      if (c === '*' && line[k + 1] === '/') {
        state.comment = false;
        k++;
      }
      continue;
    }
    if (quote) {
      out += c;
      if (c === '\\') out += line[++k] ?? '';
      else if (c === quote) quote = null;
    } else if (c === '/' && line[k + 1] === '*') {
      state.comment = true;
      k++;
    } else if (kind === 'ts' && c === '/' && line[k + 1] === '/') return out + line.slice(k);
    else {
      if (c === '"' || c === "'" || (kind === 'ts' && c === '`')) quote = c;
      out += c;
    }
  }
  return out;
}

const ROOM = /^(apps\/customer\/src\/(?:screens|features)\/[^/]+)\//;

export function blockSides(path, rooms) {
  return path.startsWith('packages/ui/src/lit/') || rooms.has(ROOM.exec(path)?.[1]);
}

function litRooms() {
  let out = '';
  try {
    out = git([
      'grep',
      '-l',
      '-E',
      '^\\s*(import\\b.*|\\}\\s*)from\\s+[\'"]@intafaced/ui/(src/)?lit\\b',
      '--',
      'apps/customer/src/features',
    ]);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  return new Set(
    out
      .split('\n')
      .map((p) => ROOM.exec(p)?.[1])
      .filter(Boolean),
  );
}

export function judgeFile(path, text, only = null, rooms = new Set()) {
  if (!SCOPE.test(path) || NOT_JUDGED.test(path)) return { findings: [], allowed: [] };
  const kind = path.endsWith('.css') ? 'css' : 'ts';
  const room = path.startsWith('apps/customer/');
  const look = {
    newLook: blockSides(path, rooms),
    room,
    product: room ? (DESK_HOME.test(path) ? 'desk' : 'app') : null,
    firstPaint: FIRST_PAINT.test(path),
  };
  const findings = [];
  const allowed = [];
  const state = { query: 0 };
  const comments = { comment: false };
  let depth = 0;
  let pendingQuery = false;
  let pendingApp = false;
  let inComment = false;
  const queryDepths = [];
  const appDepths = [];
  text.split('\n').forEach((line, i) => {
    const n = i + 1;
    if (kind === 'css') {
      if (/@(?:media|container)\b/.test(line)) pendingQuery = true;
      if (/@media\b/.test(line) && APP_LINE.test(line)) pendingApp = true;
      state.query = queryDepths.length + (pendingQuery ? 1 : 0);
      state.appLine = appDepths.length > 0 || pendingApp;
      let quote = null;
      for (let k = 0; k < line.length; k++) {
        const c = line[k];
        if (inComment) {
          if (c === '*' && line[k + 1] === '/') {
            inComment = false;
            k++;
          }
        } else if (quote) {
          if (c === '\\') k++;
          else if (c === quote) quote = null;
        } else if (c === '/' && line[k + 1] === '*') {
          inComment = true;
          k++;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '{') {
          if (pendingApp) appDepths.push(depth);
          if (pendingQuery) queryDepths.push(depth);
          pendingApp = false;
          pendingQuery = false;
          depth++;
        } else if (c === '}') {
          depth--;
          if (queryDepths.at(-1) === depth) queryDepths.pop();
          if (appDepths.at(-1) === depth) appDepths.pop();
        }
      }
    }
    const code = withoutComments(line, kind, comments);
    if (only && !only.has(n)) return;
    if (ALLOW.test(line)) {
      allowed.push({ path, line: n, text: line.trim().slice(0, 140) });
      return;
    }
    for (const rule of judgeLine(code, kind, state, look))
      if (!(rule === 'pixel size' && PX_ALLOWED.test(path)))
        findings.push({
          path,
          line: n,
          rule,
          text: line.trim().slice(0, 140),
          ...(rule === 'old token name' && {
            use: oldTokens(kind === 'ts' ? code.replace(/(^|[^:])\/\/.*$/, '$1') : code).map((t) => `${t.name} -> ${t.use}`),
          }),
        });
  });
  return { findings, allowed };
}

const NOT_PROD_CSS = /(?:\.|\/)(?:test|spec|fixtures?|pw|stories)\.|\/__tests__\/|\/__gallery__\/|\/tests\/|\/harness\/|\/render-record\//;
const CSS_IMPORT_SPEC =
  /(?:import\s+(?:[^'";]*?\s+from\s+)?|import\(\s*|@import\s+(?:url\()?)['"]([^'"]+\.css(?:\?[^'"]*)?)['"]|<link\b[^>]*\bhref=['"]([^'"]+\.css(?:\?[^'"]*)?)['"]/g;

export function findUnimportedCss(files, read = (p) => readFileSync(p, 'utf8')) {
  const cssFiles = files.filter((f) => /^apps\/customer\/src\/.+\.css$/.test(f) && !NOT_PROD_CSS.test(f));
  const prodFiles = files.filter(
    (f) => /^apps\/customer\/(?:src\/|index\.html$)/.test(f) && /\.(?:tsx?|mjs|js|css|html)$/.test(f) && !NOT_PROD_CSS.test(f),
  );
  const imported = new Set();
  for (const f of prodFiles) {
    const raw = read(f)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    const src = /\.(?:tsx?|mjs|js)$/.test(f) ? raw.replace(/(^|[^:])\/\/.*$/gm, '$1') : raw;
    for (const m of src.matchAll(CSS_IMPORT_SPEC)) {
      const spec = (m[1] ?? m[2]).split('?')[0];
      if (spec.startsWith('.')) imported.add(normalize(join(dirname(f), spec)));
      else if (spec.startsWith('/')) imported.add(normalize(join('apps/customer', spec.slice(1))));
    }
  }
  return cssFiles
    .filter((f) => !imported.has(f))
    .sort()
    .map((path) => ({
      path,
      line: 1,
      rule: 'unimported stylesheet',
      text: 'CSS file under apps/customer/src is not imported by any production file',
    }));
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function changed(base) {
  return addedLines(git(['diff', '-M', '-U0', '--diff-filter=AMR', `${base}...HEAD`, '--', 'apps/customer', 'packages/ui/src/lit']));
}

function restoredChanges(base) {
  const restored = autoRevertOf(process.env, base, git);
  if (!restored) return null;
  console.log(
    `look-drift: main-bisect's automatic revert of ${restored.slice(0, 10)}, judged against ${restored.slice(0, 10)}^, the code it restores`,
  );
  const paths = changed(base).map((f) => f.path);
  return paths.length ? addedLines(git(['diff', '-M', '-U0', '--diff-filter=AMR', `${restored}^`, 'HEAD', '--', ...paths])) : [];
}

function addedLines(diff) {
  const out = [];
  let file = null;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) {
      file = { path: null, only: new Set() };
      out.push(file);
    } else if (!file) continue;
    else if (l.startsWith('new file mode')) file.only = null;
    else if (l.startsWith('+++ ')) file.path = l.slice(4).replace(/^b\//, '');
    else if (l.startsWith('rename to ')) file.path = l.slice('rename to '.length);
    else {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
      if (m && file.only) for (let k = 0; k < (m[2] === undefined ? 1 : Number(m[2])); k++) file.only.add(Number(m[1]) + k);
    }
  }
  return out.filter((f) => f.path && SCOPE.test(f.path) && !NOT_JUDGED.test(f.path));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--all')) {
    const files = git(['ls-files', 'apps/customer', 'packages/ui/src/lit']).split('\n').filter(Boolean);
    const byRule = new Map();
    const byArea = new Map();
    const byOld = new Map();
    const rooms = litRooms();
    for (const path of files) {
      const { findings } = judgeFile(path, readFileSync(path, 'utf8'), null, rooms);
      for (const x of findings) {
        byRule.set(x.rule, (byRule.get(x.rule) ?? 0) + 1);
        for (const u of x.use ?? []) byOld.set(u, (byOld.get(u) ?? 0) + 1);
        const area = path.split('/').slice(0, 4).join('/');
        byArea.set(area, (byArea.get(area) ?? 0) + 1);
      }
    }
    console.log('look-drift --all (report only): lines with raw values across apps/customer and packages/ui/src/lit');
    for (const [rule, n] of byRule) console.log(`  ${rule}: ${n}`);
    for (const [area, n] of [...byArea].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`    ${String(n).padStart(6)}  ${area}`);
    console.log(`  old token names still read in apps/customer (${byOld.size} kinds), each with its role:`);
    for (const [u, n] of [...byOld].sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(6)}  ${u}`);
    process.exit(0);
  }
  const base = process.env.GUARD_BASE || 'origin/main';
  const findings = [];
  const allowed = [];
  const rooms = litRooms();
  for (const { path, only } of restoredChanges(base) ?? changed(base)) {
    const r = judgeFile(path, readFileSync(path, 'utf8'), only, rooms);
    findings.push(...r.findings);
    allowed.push(...r.allowed);
  }
  const customerFiles = git(['ls-files', '--cached', '--others', '--exclude-standard', '--', 'apps/customer'])
    .split('\n')
    .filter((f) => f && existsSync(f));
  findings.push(...findUnimportedCss(customerFiles));
  for (const a of allowed) console.log(`⚠ allowed raw value ${a.path}:${a.line}  ${a.text}`);
  if (findings.length === 0) {
    console.log('✓ look-drift clean — changed lines take their look from role tokens');
    process.exit(0);
  }
  console.error(`\n✖ look-drift FAILED — ${findings.length} finding(s) on changed lines\n`);
  for (const x of findings) console.error(`  ${x.path}:${x.line}  ${x.rule}${x.use ? ` (read ${x.use.join(', ')})` : ''}\n    ${x.text}`);
  if (process.env.GITHUB_ACTIONS) {
    const esc = (t) => String(t).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    for (const x of findings.slice(0, 10))
      console.log(
        `::error file=${esc(x.path)},line=${x.line},title=Look drift::${esc(`${x.rule}${x.use ? ` (read ${x.use.join(', ')})` : ''}: ${x.text}`)}`,
      );
  }
  console.error(
    "\n  Use the kit's role tokens (var(--lit-*) from packages/ui/src/lit/contracts.ts; spacing a --lit-gap-* or --lit-pad-* role) and logical sides" +
      ' (margin-inline-start, ms-*, text-end; in the new look also margin-block-start, mbs-*, inset-bs-*). A raw value that' +
      ' must stay ends its line with "look-drift-allow: <reason>".',
  );
  if (findings.some((x) => x.rule === 'kit part restyled'))
    console.error(
      "\n  kit part restyled: a room's CSS never names a kit class (.lit-* or .app-*). Set the kit's tokens on the room's own wrapper" +
        ' (--lit-radius / --app-*) or a kit density attribute on it (data-lit-keys, data-lit-fields,' +
        ' data-lit-segmented, data-lit-down), or add a variant to the kit part in packages/ui/src/lit/ or packages/ui/src/app/.',
    );
  if (findings.some((x) => x.rule === "another product's look"))
    console.error(
      "\n  another product's look: the desk and the app are separate products (project-state decision PR #5070). The desk draws with" +
        ' --lit-* roles and its own --ds-* names (packages/ui/src/tokens/products/desk.ts), never with --app-* or an app part;' +
        ' nothing outside the desk reads --ds-* or a .ds- class.',
    );
  if (findings.some((x) => x.rule === "size outside the desk's values" || x.rule === "name the desk doesn't have"))
    console.error(
      "\n  size outside the desk's values, or a name the desk doesn't have: everything the desk is drawn with is in" +
        ' packages/ui/src/tokens/products/desk-values.ts, and packages/ui/src/tokens/products/desk.md lists every name. Read one with' +
        ' var(--lit-*) or var(--ds-*). To add a value, add it there first, then run pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts.',
    );
  if (findings.some((x) => x.rule === 'an app chosen by width'))
    console.error(
      '\n  an app chosen by width: the desktop app and the phone app are separate products (project-state decision PR #5070), and only' +
        ' packages/ui/src/product.ts says which one is on screen. Draw what belongs to one app inside <OnlyOn on="desktop"> or' +
        ' <OnlyOn on="phone">, or ask useAppProduct(); never draw both and hide one with a style.',
    );
  if (findings.some((x) => x.rule === 'unimported stylesheet'))
    console.error(
      '\n  unimported stylesheet: every .css file under apps/customer/src must be imported by a production file; delete dead stylesheets.',
    );
  process.exit(1);
}
