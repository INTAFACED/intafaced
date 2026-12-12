#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOTS = ['packages/ui/src/app/', 'packages/ui/app-screens/'];
const NOT_JUDGED = /(?:^|\/)(?:tokens\.ts|app\.css|generate\.ts|format\.ts)$|\.test\.|\.spec\.|\.pw\.|playwright\.config\.|vite\.config\./;
const JUDGED_EXT = /\.(?:css|tsx?|mjs)$/;
const IMPORTS_APP = /from\s+['"]@intafaced\/ui\/app(?:\/[\w./-]+)?['"]|import\s+['"]@intafaced\/ui\/app\//;

const NAMED =
  'white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|silver|gold|navy|teal|cyan|magenta|lime|maroon|olive|aqua|fuchsia|brown|indigo|violet';
const COLOUR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX = /(?<![\w&-])#[0-9a-fA-F]{3,8}\b/;
const NAMED_RE = new RegExp(`(?<![\\w-])(?:${NAMED})(?![\\w-])`, 'i');

export const LIT_LIME = [
  '--lit-primary-bg',
  '--lit-up',
  '--lit-up-text',
  '--lit-accent-fill',
  '--lit-accent-fill-2',
  '--lit-status-done',
  '--lit-object-spark-bg',
  '--lit-link-1',
];
const LIME_PLACE = /\.app-key--lime\b|\.app-act--lime\b|\[aria-current|\[aria-pressed=(['"])true\1\]|gain/;
const GLOW = { token: '--app-glow', place: /^\.app-shell$/ };
const LIME_CLASS_HOME = {
  'app-key--lime': 'packages/ui/src/app/components/key.tsx',
  'app-act--lime': 'packages/ui/src/app/components/quick-actions.tsx',
};

export function limeTokens(appCss) {
  const defs = new Map([...appCss.matchAll(/(--app-[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
  const lime = new Set(LIT_LIME);
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, value] of defs)
      if (!lime.has(name) && [...value.matchAll(/var\((--[\w-]+)/g)].some((m) => lime.has(m[1]))) {
        lime.add(name);
        grew = true;
      }
  }
  return lime;
}

const stripVars = (v) => {
  let out = v;
  for (let prev = ''; prev !== out;) {
    prev = out;
    out = out.replace(/var\(\s*--[\w-]+\s*(?:,[^()]*)?\)/g, '');
  }
  return out;
};
const LENGTH = /(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|pt|vh|vw|ch|ex)\b/;
const TIME = /(?<![\w.-])\d*\.?\d+m?s\b/;

function sizeFinding(prop, value) {
  const raw = stripVars(value);
  if (/^(?:font-size|font)$/.test(prop) && (LENGTH.test(raw) || /(?:^|\s)\d*\.?\d+%/.test(raw) || (prop === 'font-size' && /\d/.test(raw))))
    return 'font size not a token';
  if (prop.endsWith('radius') && /(?<![\w-])(?!0(?![\d.%\w]))\d/.test(raw)) return 'radius not a token';
  if (/^(?:box-shadow|text-shadow)$/.test(prop) && LENGTH.test(raw)) return 'shadow not a token';
  if (/^(?:transition|animation)(?:-duration|-delay)?$/.test(prop) && TIME.test(raw)) return 'duration not a token';
  if (/^(?:min-|max-)?(?:height|block-size)$/.test(prop) && LENGTH.test(raw)) return 'height not a token';
  return null;
}

function colourFinding(value) {
  const raw = value.replace(/color-mix\(\s*in\s+\w+/g, 'color-mix(');
  if (HEX.test(raw)) return 'colour literal';
  if (COLOUR_FN.test(raw)) return 'colour literal';
  if (NAMED_RE.test(stripVars(raw).replace(/\b(?:transparent|currentColor|inherit|initial|unset)\b/gi, ''))) return 'colour literal';
  return null;
}

export function cssDeclarations(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out = [];
  const stack = [];
  let buf = '';
  let line = 1;
  let startLine = 1;
  for (const ch of src) {
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}' || ch === ';') {
      const decl = buf.trim();
      const m = /^(--[\w-]+|[a-z-]+)\s*:\s*([\s\S]+)$/i.exec(decl);
      const selector = [...stack].reverse().find((s) => s && !s.startsWith('@') && !/^(?:from|to|\d+%)/.test(s)) ?? '';
      if (m)
        out.push({
          prop: m[1].toLowerCase(),
          value: m[2],
          selector,
          line: startLine,
          keyframes: stack.some((s) => s.startsWith('@keyframes')),
        });
      if (ch === '}') stack.pop();
      buf = '';
    } else {
      if (!buf.trim() && ch.trim()) startLine = line;
      buf += ch;
    }
    if (ch === '\n') line++;
  }
  return out;
}

export function judgeCss(path, text, lime) {
  const findings = [];
  for (const d of cssDeclarations(text)) {
    const say = (kind) => findings.push({ path, line: d.line, kind, text: `${d.prop}: ${d.value.trim()}` });
    const colour = colourFinding(d.value);
    if (colour) say(colour);
    const size = sizeFinding(d.prop, d.value);
    if (size) say(size);
    const used = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]).filter((n) => lime.has(n));
    if (used.length && !d.keyframes) {
      const parts = d.selector.split(',').map((s) => s.trim());
      const ok = used.every((n) => (n === GLOW.token ? parts.every((s) => GLOW.place.test(s)) : parts.every((s) => LIME_PLACE.test(s))));
      if (!ok) say(`lime (${used.join(', ')}) on "${d.selector}": only the lime key, the chosen tab or chip, or a gain`);
    }
    if (used.length && d.keyframes && !/gain/.test(d.selector)) say(`lime (${used.join(', ')}) in an animation that is not a gain's`);
  }
  return findings;
}

const STYLE_SIZE =
  /\b(fontSize|borderRadius|border\w*Radius|boxShadow|textShadow|height|minHeight|maxHeight|blockSize|minBlockSize|maxBlockSize|transition|transitionDuration|animation|animationDuration)\s*:\s*(-?\d[\d.]*|(['"`])([^'"`]*)\3)/g;

export function judgeScript(path, text, lime) {
  const findings = [];
  text.split('\n').forEach((code, i) => {
    const say = (kind, what = code.trim()) => findings.push({ path, line: i + 1, kind, text: what });
    if (/^\s*(?:\/\/|\*|\/\*)/.test(code)) return;
    for (const m of code.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) {
      const s = m[2];
      if (/^#[0-9a-fA-F]{3,8}$/.test(s) || /[\s(:,]#[0-9a-fA-F]{3,8}\b/.test(s) || COLOUR_FN.test(s.replace(/color-mix\(\s*in\s+\w+/g, '')))
        say('colour literal');
      for (const n of s.matchAll(/var\(\s*(--[\w-]+)/g))
        if (lime.has(n[1])) say(`lime (${n[1]}) set from code: use Key variant="lime" or a chosen or gain part`);
      for (const [cls, home] of Object.entries(LIME_CLASS_HOME))
        if (new RegExp(`(?<![\\w-])${cls}(?![\\w-])`).test(s) && path !== home) say(`${cls} outside ${home}: use the part, not its class`);
    }
    for (const m of code.matchAll(/\b(?:color|background|backgroundColor|fill|stroke|borderColor)\s*:\s*(['"`])([^'"`]*)\1/g))
      if (NAMED_RE.test(stripVars(m[2]))) say('colour literal');
    for (const m of code.matchAll(STYLE_SIZE)) {
      const value = m[4] ?? m[2];
      if (/^-?\d/.test(m[2]) && m[2] !== '0') say(`${m[1]} not a token`);
      else if (m[4] !== undefined && (LENGTH.test(stripVars(value)) || (/transition|animation/i.test(m[1]) && TIME.test(stripVars(value)))))
        say(`${m[1]} not a token`);
    }
  });
  return findings;
}

const SCREEN = /^apps\/customer\/src\/.+\.tsx?$/;
const COIN_PART = 'use <Coin asset={…}> from @intafaced/ui/app';
const NUMBER_PART = 'use num from apps/customer/src/data/figures.ts';
const NAME_PART = 'use marketName from apps/customer/src/data/market-name.ts';
const HAND_LETTER = /(?:\.(?:slice|substring|substr)\(0,\s*1\)|\.charAt\(0\)|\[0\]!?\??\.toUpperCase\(\))/;
const HAND_LOGO = /(?<![\w-])app-coin(?![\w-])|<(?:AssetIcon|CoinMark|CoinArt)\b|@web3icons|\b(?:coin|gradient)Art\b/;
const HAND_NUMBER =
  /\b(?:fmt(?:Usd|UsdChange|ChangeLine|Price|Amount|Pct|PctPoints)|display(?:Amount|Cents)|usdDisplay|tokenAmount|priceText|amountText|numberFormatter|localeNumber|format(?:Number|Money|Percent|Price|Usd)|shownUsd|AppHeroFigure)\b|\.toFixed\(|\.toLocaleString\(|\bIntl\.NumberFormat\b/;
const CODE = /(?:[\w$)\]!?.]*\.)(?:symbol|marketId)/.source;
const RAW_CODE = [
  new RegExp(`(?:^|[^=])>\\s*(?:[^<>{}]*\\{[^{}]*\\}\\s*)*\\{\\s*${CODE}\\s*\\}`),
  new RegExp(`^\\s*\\{\\s*${CODE}\\s*\\}`),
  new RegExp(`(?<![\\w-])(?:name|sub|label|title|market|note)=\\{\\s*${CODE}\\s*\\}`),
];

export function judgeFigures(path, text) {
  const findings = [];
  if (!SCREEN.test(path) || !IMPORTS_APP.test(text)) return findings;
  text.split('\n').forEach((code, i) => {
    const say = (kind) => findings.push({ path, line: i + 1, kind, text: code.trim() });
    if (/^\s*(?:\/\/|\*|\/\*)/.test(code)) return;
    if (HAND_LETTER.test(code) || HAND_LOGO.test(code)) say(`hand-made logo or letter: ${COIN_PART}`);
    if (HAND_NUMBER.test(code)) say(`number formatted outside the number part: ${NUMBER_PART}`);
    if (RAW_CODE.some((re) => re.test(code))) say(`raw market code shown as a name: ${NAME_PART}`);
  });
  return findings;
}

export function judge(path, text, lime) {
  return path.endsWith('.css') ? judgeCss(path, text, lime) : [...judgeScript(path, text, lime), ...judgeFigures(path, text)];
}

export function appFiles(root, listed) {
  const files = new Set();
  const read = (f) => readFileSync(join(root, f), 'utf8');
  for (const f of listed) {
    if (!JUDGED_EXT.test(f) || NOT_JUDGED.test(f) || !existsSync(join(root, f))) continue;
    if (APP_ROOTS.some((r) => f.startsWith(r))) files.add(f);
    else if (f.startsWith('apps/customer/') && /\.(?:tsx?|mjs)$/.test(f) && IMPORTS_APP.test(read(f))) {
      files.add(f);
      for (const m of read(f).matchAll(/import\s+(?:[^'"]*from\s+)?['"](\.{1,2}\/[^'"]+\.css)['"]/g)) {
        const css = normalize(join(dirname(f), m[1]));
        if (existsSync(join(root, css))) files.add(css);
      }
    }
  }
  return [...files].sort();
}

export function run(root) {
  const tokens = join(root, 'packages/ui/src/app/app.css');
  if (!existsSync(tokens)) return { files: [], findings: [] };
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean);
  const lime = limeTokens(readFileSync(tokens, 'utf8'));
  const files = appFiles(root, listed);
  const findings = files.flatMap((f) => judge(f, readFileSync(join(root, f), 'utf8'), lime));
  return { files, findings };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.cwd();
  const { files, findings } = run(root);
  if (!files.length) {
    console.log('APP VALUES FAILED — no APP system file (packages/ui/src/app/app.css and its parts) was found. NOTHING WAS SCANNED.');
    process.exitCode = 1;
  } else {
    for (const f of findings) console.log(`::error file=${f.path},line=${f.line}::app-values: ${f.kind}: ${f.text}`);
    console.log(`app-values: ${files.length} files built in the APP system judged, ${findings.length} finding(s)`);
    if (findings.length) process.exitCode = 1;
  }
}
