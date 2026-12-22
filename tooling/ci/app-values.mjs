#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESK_HOME } from './look-drift.mjs';
import { autoRevertOf } from './exact-revert.mjs';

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
const AMBIENT = [
  { token: '--app-glow', place: /^\.app-shell$/ },
  {
    token: '--app-e3-depth',
    place: /^\.(?:app-tabbar|app-sheet|app-palette|app-finder|app-chart__pill|app-pnlchart__pill)$/,
  },
];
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

const SPACING = /^(?:padding|margin|gap|row-gap|column-gap|inset)(?:-[\w-]+)?$|^(?:top|right|bottom|left)$/;
function spacingFinding(prop, value) {
  const raw = stripVars(value);
  if (SPACING.test(prop) && LENGTH.test(raw.replace(/(?<![\w.-])-?0(?:px|rem|em)\b/g, ''))) return 'spacing not a token';
  if (prop === 'font-weight' && /\d|\b(?:bold|bolder|lighter|normal)\b/.test(raw)) return 'weight not a token';
  return null;
}
const STYLE_MORE =
  /\b(padding\w*|margin\w*|gap|rowGap|columnGap|inset\w*|top|left|right|bottom|fontWeight)\s*:\s*(-?\d[\d.]*|(['"`])([^'"`]*)\3)/g;
const TW_RAW = /(?<![\w-])-?[a-z][\w-]*-\[-?\d*\.?\d+(?:px|rem|em|vh|vw)\]/;

export function judgeMore(path, text) {
  const findings = [];
  if (path.endsWith('.css')) {
    for (const d of cssDeclarations(text)) {
      const kind = spacingFinding(d.prop, d.value);
      if (kind) findings.push({ path, line: d.line, kind, text: `${d.prop}: ${d.value.trim()}` });
    }
    return findings;
  }
  text.split('\n').forEach((code, i) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(code)) return;
    const say = (kind) => findings.push({ path, line: i + 1, kind, text: code.trim() });
    for (const m of code.matchAll(STYLE_MORE)) {
      const value = m[4] ?? m[2];
      if (
        m[1] === 'fontWeight'
          ? /^\d|\b(?:bold|bolder|lighter|normal)\b/.test(stripVars(value))
          : (/^-?\d/.test(m[2]) && m[2] !== '0') || (m[4] !== undefined && LENGTH.test(stripVars(value)))
      )
        say(`${m[1]} not a token`);
    }
    for (const m of code.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) if (TW_RAW.test(m[2])) say('Tailwind arbitrary size not a token');
  });
  return findings;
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
      const ok = used.every((n) => {
        const ambient = AMBIENT.find((a) => a.token === n);
        return ambient ? parts.every((s) => ambient.place.test(s)) : parts.every((s) => LIME_PLACE.test(s));
      });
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
const DATE_PART = 'use dates from apps/customer/src/data/dates.ts';
const DATE_HOME = /^apps\/customer\/src\/(?:data\/dates\.ts|shared\/time\.ts)$/;
const HAND_LETTER = /(?:\.(?:slice|substring|substr)\(0,\s*1\)|\.charAt\(0\)|\[0\]!?\??\.toUpperCase\(\))/;
const HAND_LOGO = /(?<![\w-])app-coin(?![\w-])|<(?:AssetIcon|CoinMark|CoinArt)\b|@web3icons|\b(?:coin|gradient)Art\b/;
const HAND_NUMBER =
  /\b(?:fmt(?:Usd|UsdChange|ChangeLine|Price|Amount|Pct|PctPoints)|display(?:Amount|Cents)|usdDisplay|tokenAmount|priceText|amountText|numberFormatter|localeNumber|format(?:Number|Money|Percent|Price|Usd)|shownUsd|AppHeroFigure)\b|\.toFixed\(|\.toLocaleString\(|\bIntl\.NumberFormat\b/;
const HAND_DATE = /\bIntl\.DateTimeFormat\b|\.(?:toLocaleDateString|toLocaleTimeString)\s*\(|\blocaleDateTime\b|\bdateTimeFormatter\b/;
const CODE = /(?:[\w$)\]!?.]*\.)(?:symbol|marketId)/.source;
const RAW_CODE = [
  new RegExp(`(?:^|[^=])>\\s*(?:[^<>{}]*\\{[^{}]*\\}\\s*)*\\{\\s*${CODE}\\s*\\}`),
  new RegExp(`^\\s*\\{\\s*${CODE}\\s*\\}`),
  new RegExp(`(?<![\\w-])(?:name|sub|label|title|market|note)=\\{\\s*${CODE}\\s*\\}`),
];

export function judgeFigures(path, text, { inAppGraph = false } = {}) {
  const findings = [];
  if (!SCREEN.test(path) || (!inAppGraph && !IMPORTS_APP.test(text))) return findings;
  text.split('\n').forEach((code, i) => {
    const say = (kind) => findings.push({ path, line: i + 1, kind, text: code.trim() });
    if (/^\s*(?:\/\/|\*|\/\*)/.test(code)) return;
    if (HAND_LETTER.test(code) || HAND_LOGO.test(code)) say(`hand-made logo or letter: ${COIN_PART}`);
    if (HAND_NUMBER.test(code)) say(`number formatted outside the number part: ${NUMBER_PART}`);
    if (!DATE_HOME.test(path) && HAND_DATE.test(code)) say(`ad-hoc date formatter: ${DATE_PART}`);
    if (RAW_CODE.some((re) => re.test(code))) say(`raw market code shown as a name: ${NAME_PART}`);
  });
  return findings;
}

export function judge(path, text, lime, opts) {
  return path.endsWith('.css') ? judgeCss(path, text, lime) : [...judgeScript(path, text, lime), ...judgeFigures(path, text, opts)];
}

export function appFiles(root, listed, read = (f) => readFileSync(join(root, f), 'utf8')) {
  const files = new Set();
  const has = root ? (f) => existsSync(join(root, f)) : (f) => listed.includes(f);
  for (const f of listed) {
    if (!JUDGED_EXT.test(f) || NOT_JUDGED.test(f) || !has(f)) continue;
    if (APP_ROOTS.some((r) => f.startsWith(r))) files.add(f);
    else if (f.startsWith('apps/customer/') && /\.(?:tsx?|mjs)$/.test(f) && IMPORTS_APP.test(read(f))) {
      files.add(f);
      for (const m of read(f).matchAll(/import\s+(?:[^'"]*from\s+)?['"](\.{1,2}\/[^'"]+\.css)['"]/g)) {
        const css = normalize(join(dirname(f), m[1]));
        if (has(css)) files.add(css);
      }
    }
  }
  return [...files].sort();
}

const CUSTOMER = /^apps\/customer\/.+\.(?:css|tsx?|mjs|html)$/;
const UI = /^packages\/ui\/src\/.+\.(?:css|tsx?|mjs)$/;
const NOT_COUNTED =
  /\.test\.|\.spec\.|\.pw\.|\/__tests__\/|\/tests?\/|\/fixtures?\/|\/render-record\/|\/vendor\/|\.d\.ts$|^packages\/ui\/src\/(?:theme\/|tokens\.|lit\/tokens\.ts$|lit\/lit\.css$)/;
const IMPORTS_LIT =
  /(?:from\s+|import\s+)['"](?:@intafaced\/ui\/(?:src\/)?lit(?:\/[\w./-]+)?|(?:\.{1,2}\/)+(?:[\w-]+\/)*shared\/ui(?:\/[\w./-]+)?)['"]/;
const SPEC =
  /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|@import\s+(?:url\()?['"](\.{1,2}\/[^'"]+)['"]/g;

const resolveIn = (have, from, spec) => {
  const p = normalize(join(dirname(from), spec));
  return [p, ...['.ts', '.tsx', '.mjs', '.css', '/index.ts', '/index.tsx'].map((x) => p + x)].find((x) => have.has(x)) ?? null;
};

export function appGraph(texts) {
  const have = new Set(Object.keys(texts));
  const seen = new Set(),
    todo = Object.keys(texts).filter(
      (f) => /^apps\/customer\/src\/.+\.(?:tsx?|mjs)$/.test(f) && !NOT_COUNTED.test(f) && IMPORTS_APP.test(texts[f]),
    );
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of texts[f].matchAll(SPEC)) {
      const to = resolveIn(have, f, m[1] ?? m[2] ?? m[3]);
      if (to && to.startsWith('apps/customer/') && !NOT_COUNTED.test(to)) todo.push(to);
    }
  }
  return [...seen].sort();
}

const KIT_SHEET = /^packages\/ui\/src\/app\/(?:(desktop|phone)\/|components\/[^/]+\.css$)/;
const OWNERS = { desktop: 'the desktop app', phone: 'the phone app' };
const ownersOf = (file) => {
  if (DESK_HOME.test(file)) return ['the desk'];
  const sheet = KIT_SHEET.exec(file);
  return !sheet ? [null] : sheet[1] ? [OWNERS[sheet[1]]] : Object.values(OWNERS);
};

export function backlog(texts, lime = new Set()) {
  const out = {};
  const add = (kind, file, n = 1) => {
    if (n)
      for (const owner of ownersOf(file)) {
        const held = owner ? `${owner}: ${kind}` : kind;
        (out[held] ??= {})[file] = (out[held][file] ?? 0) + n;
      }
  };
  const files = Object.keys(texts).filter((f) => !NOT_COUNTED.test(f));
  const nonComment = (f) =>
    texts[f]
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      .split('\n')
      .filter((l) => !/^\s*\/\//.test(l));
  for (const f of files) {
    if (CUSTOMER.test(f) || f.startsWith('packages/ui/src/app/'))
      add(
        'old token read (--if-*, --color-*)',
        f,
        nonComment(f).reduce((n, l) => n + (l.match(/var\(\s*--(?:if|color)-[\w-]+/g) ?? []).length, 0),
      );
    if (/^apps\/customer\/.+\.tsx?$/.test(f) && IMPORTS_APP.test(texts[f]) && IMPORTS_LIT.test(texts[f]))
      add('app and lit parts in one file', f);
    if (/^apps\/customer\/src\/.+\.(?:tsx?|mjs)$/.test(f) && !DATE_HOME.test(f))
      add(
        'ad-hoc date formatter outside dates.ts',
        f,
        nonComment(f).reduce((n, l) => n + (HAND_DATE.test(l) ? 1 : 0), 0),
      );
    if (f.endsWith('.css') && !f.startsWith('packages/ui/src/app/'))
      add(
        '.app-* part restyled outside packages/ui',
        f,
        [...texts[f].replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].filter(
          (m) => !m[1].trim().startsWith('@') && /\.app-[\w-]/.test(m[1]),
        ).length,
      );
  }
  const css = files.filter((f) => f.endsWith('.css') && (CUSTOMER.test(f) || UI.test(f)));
  const all = Object.keys(texts).filter((f) => /\.(?:tsx?|mjs|js|css|html|json)$/.test(f));
  for (const f of css) {
    const name = f.split('/').pop();
    if (!all.some((g) => g !== f && texts[g].includes(name))) add('stylesheet nothing imports', f);
  }
  const page = 'apps/customer/index.html';
  if (texts[page])
    add(
      'inline CSS in index.html',
      page,
      [...texts[page].matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].reduce(
        (n, m) => n + m[1].split('\n').filter((l) => l.trim()).length,
        0,
      ),
    );
  const own = new Set(appFiles(null, Object.keys(texts), (f) => texts[f]));
  for (const f of own) add('raw value in the APP system', f, judgeMore(f, texts[f]).length);
  for (const f of appGraph(texts))
    if (!own.has(f)) {
      const desk = DESK_HOME.test(f);
      const raw = judge(f, texts[f], desk ? new Set() : lime, { inAppGraph: true });
      add(desk ? 'raw value' : 'raw value in the APP system', f, raw.length + judgeMore(f, texts[f]).length);
      if (!desk && /^apps\/customer\/.+\.tsx?$/.test(f) && IMPORTS_LIT.test(texts[f])) add('lit import in APP screen graph', f);
    }
  return out;
}

export const totals = (b) => Object.fromEntries(Object.entries(b).map(([k, fs]) => [k, Object.values(fs).reduce((a, n) => a + n, 0)]));

export function rises(was, now, restored = {}) {
  const a = totals(was),
    b = totals(now),
    out = [];
  for (const kind of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if ((b[kind] ?? 0) <= Math.max(a[kind] ?? 0, restored[kind] ?? 0)) continue;
    const grew = Object.entries(now[kind] ?? {})
      .filter(([f, n]) => n > (was[kind]?.[f] ?? 0))
      .map(([f, n]) => `${f} (${was[kind]?.[f] ?? 0} → ${n})`);
    out.push(`${kind}: ${a[kind] ?? 0} on main, ${b[kind]} here: ${grew.slice(0, 8).join(', ')}`);
  }
  return out;
}

const COUNTED = (f) => (CUSTOMER.test(f) || UI.test(f)) && !NOT_COUNTED.test(f);

export function textsAt(root, ref) {
  const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', ref, '--', 'apps/customer', 'packages/ui/src'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter((f) => f && (COUNTED(f) || f === 'apps/customer/index.html' || /\.(?:tsx?|mjs|js|css|html|json)$/.test(f)));
  const raw = execFileSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: paths.map((p) => `${ref}:${p}`).join('\n') + '\n',
    maxBuffer: 1024 * 1024 * 1024,
  });
  const out = {};
  let at = 0;
  for (const p of paths) {
    const nl = raw.indexOf(10, at),
      head = raw.subarray(at, nl).toString().split(' '),
      size = Number(head[2]);
    if (head[1] === 'blob') out[p] = raw.subarray(nl + 1, nl + 1 + size).toString('utf8');
    at = nl + 1 + (head[1] === 'missing' ? 0 : size + 1);
  }
  return out;
}

function baseOf(root, argv) {
  const i = argv.indexOf('--base');
  if (i >= 0) return argv[i + 1];
  const g = (args) => {
    try {
      return execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 256 * 1024 * 1024,
      }).trim();
    } catch {
      return null;
    }
  };
  let main = null;
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_REPOSITORY) {
    const url = `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}`;
    if (g(['fetch', '--no-tags', '--quiet', url, '+refs/heads/main:refs/app-values/main']) !== null) main = 'refs/app-values/main';
  } else if (g(['rev-parse', '--verify', 'origin/main']) !== null) main = 'origin/main';
  return main && g(['merge-base', 'HEAD', main]);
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

export function textsHere(root) {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'apps/customer', 'packages/ui/src'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean);
  return Object.fromEntries(
    listed
      .filter((f) => /\.(?:tsx?|mjs|js|css|html|json)$/.test(f) && existsSync(join(root, f)))
      .map((f) => [f, readFileSync(join(root, f), 'utf8')]),
  );
}

export function ratchet(root, base) {
  if (!base) return null;
  const here = textsHere(root),
    was = textsAt(root, base);
  const lime = (t) => (t['packages/ui/src/app/app.css'] ? limeTokens(t['packages/ui/src/app/app.css']) : new Set());
  const a = backlog(was, lime(was)),
    b = backlog(here, lime(here));
  const culprit = autoRevertOf(process.env, base, (args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }),
  );
  const prior = culprit && textsAt(root, `${culprit}^`);
  const restored = prior ? totals(backlog(prior, lime(prior))) : undefined;
  return { rose: rises(a, b, restored), was: totals(a), now: totals(b), culprit };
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
    const held = ratchet(root, baseOf(root, process.argv.slice(2)));
    if (!held) {
      console.log('✖ app-values: no main to hold the backlog to (pass --base <ref>, or fetch main): the backlog was not read');
      process.exitCode = 1;
    } else {
      if (held.culprit)
        console.log(`app-values: verified automatic revert, also allowing counts restored from ${held.culprit.slice(0, 10)}^`);
      for (const k of new Set([...Object.keys(held.was), ...Object.keys(held.now)]))
        console.log(`app-values backlog: ${k}: ${held.was[k] ?? 0} on main, ${held.now[k] ?? 0} here`);
      for (const r of held.rose) console.log(`::error::app-values: the backlog only falls: ${r}`);
      if (held.rose.length) {
        console.log(
          "  Each kind is held at main's count (the audit of 13 Dec, project-state#4760): use the APP parts and tokens, not the older system's, and restyle a part in packages/ui/src/app.",
        );
        process.exitCode = 1;
      }
    }
  }
}
