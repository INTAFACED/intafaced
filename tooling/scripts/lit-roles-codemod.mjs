#!/usr/bin/env node
/**
 * Renames every old token name the customer app reads (kit-set.mjs OLD_NAMES, the list of #13342) to the `--lit-*`
 * role it draws with today, so nothing on a page changes (intafaced issue 14330). Run once; re-runnable.
 *
 *   node tooling/scripts/lit-roles-codemod.mjs           report: each file's renames, and any use it cannot rename
 *   node tooling/scripts/lit-roles-codemod.mjs --write   rewrite the files
 *
 * What each old name becomes (`renameOf`):
 *   - a colour, font or radius: the value lit.css's "today's names" block gives it, which reads only `--lit-*` roles
 *     (`--if-fg` -> `var(--lit-text-1)`, `--if-pill-active` -> its `color-mix()` of roles). That block is declared on the
 *     root and again inside the perp desk's palette, so the role read in place resolves to the same colour in both.
 *   - gain and loss (`--if-up`, `--if-down-text`, their tints and volume bars): the app's market pair (`--market-*`,
 *     app/market-pair.css), which the red-for-up preference swaps; no kit role carries the preference.
 *   - a moving average's colour (`--if-ma-1..3`): the kit's study roles (`--lit-study-1..3`), the same colours.
 *   - a type size or line height: the type role with the same value on the root, unless a room re-values that role
 *     (the coin room's body size, say), where the old name still read the root's value; then the same size in rem
 *     (the app's rem is 14px, shared/styles.css). A radius likewise.
 * Only reads are renamed: `var(--old ...)` anywhere, and a bare `'--old'` string in code where the new value is one
 * name. A declaration of an old name (`--if-up: ...`) and a bare name whose value is an expression are left and
 * listed, for a hand to move.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_CONFIG } from '../ci/look-gate/kit-set.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
/** The old names (kit-set.mjs OLD_NAMES), as a regular expression's source. */
export const OLD_NAMES = KIT_CONFIG.oldNames;
const OLD = new RegExp(`^${OLD_NAMES}$`);
const REM_PX = 14;

/** The declarations of one block of a stylesheet, by its exact header. */
export function blockVars(css, header) {
  const at = css.indexOf(`${header} {\n`);
  if (at < 0) throw new Error(`no block ${header}`);
  const body = css.slice(at + header.length + 3, css.indexOf('\n}', at));
  return Object.fromEntries([...body.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
}

/** Today's text styles and the type role of the same meaning (look-drift.mjs TYPE_ROLE_OF). */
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

const rem = (px) => `${Number((parseFloat(px) / REM_PX).toFixed(4))}rem`;

/** The market pair (app/market-pair.css): gain and loss after the red-for-up preference. */
const MARKET = {
  '--if-up': '--market-up',
  '--if-up-text': '--market-up-text',
  '--if-down': '--market-down',
  '--if-down-text': '--market-down-text',
  '--if-up-bg': '--market-up-bg',
  '--if-up-bg-soft': '--market-up-bg-soft',
  '--if-down-bg': '--market-down-bg',
  '--if-up-hover': '--market-up-hover',
  '--if-down-hover': '--market-down-hover',
  '--if-vol-up': '--market-vol-up',
  '--if-vol-down': '--market-vol-down',
  '--color-up-text': '--market-up-text',
  '--color-down-text': '--market-down-text',
};

/**
 * Every rename, from the generated lit.css: `{ [oldName]: replacement }`, the replacement a CSS value. `overridden` is
 * the set of `--lit-*` roles some room re-values, which a rename to a root value must not read.
 */
export function renames(litCss, overridden) {
  const today = blockVars(litCss, ":root[data-look='lit']");
  const look = blockVars(litCss, ":root:where([data-look='lit'])");
  const out = {};
  for (const [name, value] of Object.entries(today)) if (OLD.test(name) && !/--if-|\dpx/.test(value)) out[name] = value;
  for (const [from, to] of Object.entries(MARKET)) out[from] = `var(${to})`;
  out['--if-on-up'] = 'var(--lit-on-accent)';
  out['--if-on-down'] = 'var(--lit-on-accent)';
  out['--if-warn'] = 'var(--lit-warn-text)';
  out['--if-alloc-2'] = 'var(--lit-text-3)';
  // The old error red was the founder console's (theme/tokens.css), never re-pointed; the look's error is this role.
  out['--if-error'] = 'var(--lit-error-text)';
  for (const n of [1, 2, 3]) out[`--if-ma-${n}`] = `var(--lit-study-${n})`;
  out['--font-sans'] = 'var(--lit-font-ui)';
  // A size: the role of the same meaning (look-drift.mjs rule 6) when it has the same value and no room re-values it,
  // else that value in rem.
  const pxOf = (v) => (/^[\d.]+px$/.test(v ?? '') ? parseFloat(v) : /^[\d.]+rem$/.test(v ?? '') ? parseFloat(v) * REM_PX : NaN);
  const sized = (px, role) => (!overridden.has(role) && Math.abs(pxOf(look[role]) - parseFloat(px)) < 0.01 ? `var(${role})` : rem(px));
  for (const [name, value] of Object.entries(today)) {
    const m = /^--if-(text|leading)-(.+)$/.exec(name);
    if (m && /^\d+px$/.test(value)) out[name] = sized(value, `--lit-type-${TYPE_ROLE_OF[m[2]]}-${m[1] === 'text' ? 'size' : 'line'}`);
  }
  out['--if-r-2xs'] = sized('2px', '--lit-radius-mark');
  out['--if-r-xs'] = sized('4px', '--lit-radius-chip');
  out['--if-r-sm'] = sized('8px', '--lit-radius-control');
  out['--text-14'] = sized('14px', '--lit-type-body-size');
  out['--text-15'] = sized('15px', '--lit-type-notice-size');
  out['--text-18'] = sized('18px', '--lit-type-heading-size');
  // Never declared: only its fallback ever drew.
  out['--spacing-24'] = 'var(--if-space-6)';
  return out;
}

/** The `--lit-*` roles the app re-values in a scope: a stylesheet's declaration, a style object's key or `setProperty`. */
export function overriddenRoles(texts) {
  const out = new Set();
  for (const t of texts)
    for (const m of t.matchAll(/(--lit-[a-z0-9-]+)['"]?\s*:(?!:)|setProperty\(\s*['"](--lit-[a-z0-9-]+)/g)) out.add(m[1] ?? m[2]);
  return out;
}

/** The end of a `var(` call that starts at `open` (the index of its `(`). */
function closeOf(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Rewrites one file's text. Returns the text, the count renamed and the uses left for a hand. */
export function transform(text, map) {
  let changed = 0;
  let out = '';
  let i = 0;
  // `var(--old)` and `var(--old, fallback)`: the fallback goes with a value that is always declared.
  const varRe = /var\(\s*(--[a-z][a-z0-9-]*)\s*([,)])/g;
  for (let m; (m = varRe.exec(text));) {
    const name = m[1];
    if (!map[name]) continue;
    const open = m.index + 3;
    const close = closeOf(text, open);
    if (close < 0) continue;
    out += text.slice(i, m.index) + map[name];
    i = close + 1;
    varRe.lastIndex = i;
    changed++;
  }
  out += text.slice(i);
  // A bare name in code (`v('--if-fg')`, `token: '--if-up'`): renamed where the new value is one name.
  out = out.replace(/(['"`])(--[a-z][a-z0-9-]*)\1/g, (all, q, name) => {
    const to = map[name] && /^var\((--[a-z0-9-]+)\)$/.exec(map[name]);
    if (!to) return all;
    changed++;
    return `${q}${to[1]}${q}`;
  });
  const left = [];
  out.split('\n').forEach((line, n) => {
    for (const m of line.matchAll(new RegExp(KIT_CONFIG.oldNames, 'g'))) left.push(`${n + 1}: ${m[0]}`);
  });
  return { text: out, changed, left };
}

const SKIP = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);
/** The tests that guard against the old names: they name them on purpose, as what must not come back. */
export const GUARDS = [
  'apps/customer/src/app/frame-sheet.test.ts',
  'apps/customer/src/app/kit-vars-declared.test.ts',
  'apps/customer/src/app/pay-room-frame.render.test.tsx',
  'apps/customer/src/features/pay/portal/lime-usage.test.ts',
  'apps/customer/src/features/protocol/wallet-look.test.ts',
  'apps/customer/src/screens/trade/desk-kit.test.ts',
];
function files(path, out = []) {
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path)) if (!SKIP.has(name)) files(join(path, name), out);
  } else if (/\.(css|tsx?|m?js|html)$/.test(path)) out.push(path);
  return out;
}

/** The map as the repository holds it today. */
export function repoRenames() {
  const app = files(join(root, 'apps/customer/src')).filter((f) => !/\.(test|render\.test)\.tsx?$|\.pw\.mjs$/.test(f));
  return renames(readFileSync(join(root, 'packages/ui/src/lit/lit.css'), 'utf8'), overriddenRoles(app.map((f) => readFileSync(f, 'utf8'))));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write');
  const map = repoRenames();
  let changed = 0;
  let left = 0;
  for (const file of files(join(root, 'apps/customer')).filter((f) => !GUARDS.includes(relative(root, f)))) {
    const before = readFileSync(file, 'utf8');
    const r = transform(before, map);
    changed += r.changed;
    left += r.left.length;
    if (r.changed) console.log(`${String(r.changed).padStart(5)}  ${relative(root, file)}`);
    for (const l of r.left) console.log(`   left  ${relative(root, file)}:${l}`);
    if (write && r.text !== before) writeFileSync(file, r.text);
  }
  console.log(`${changed} old names ${write ? 'renamed' : 'to rename'}; ${left} left for a hand.`);
}
