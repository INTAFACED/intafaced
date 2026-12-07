#!/usr/bin/env node
/**
 * The effects in product code outside the data homes (`garden/no-effect-in-product`), sorted one site at a time by what
 * each does, so every part of the work moves each one the same way (RECIPE.md beside this file):
 *   load     reads from a service or the network (`api.call`, `fetch`, a promise, an AbortController): useResource
 *   sync     keeps something outside React in step (a listener, a timer, a ref's node, focus, the document, storage, a
 *            subscription): a hook in the data homes, an existing one first (src/shared/outside.ts)
 *   reset    sets state back to a constant when an input changes: a `key` on the part that holds the state
 *   derived  sets state from props or other state and does nothing else: a value computed during render
 *   action   runs something because a value changed (a callback, a write, a navigation): into the event handler that
 *            changed the value
 * The sort reads the effect's own text and is a first reading, never a verdict: the part reads each site and may find it
 * another kind. Desk paths the redesign rebuilds are listed apart (`--desk`) and left to it.
 *
 * Usage: node tooling/lint/effects/classify.mjs [path…] [--json] [--summary] [--desk]
 *   path       what to lint (default: apps/customer/src apps/admin/src)
 *   --summary  counts by kind and by folder instead of one line per site
 *   --desk     only the desk paths; without it they are left out
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeOf } from '../source-text/classify.mjs';

const RULE = 'no-effect-in-product';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const SCOPE = ['apps/customer/src', 'apps/admin/src'];

/** The trading desk, which the new front end's integration rebuilds: its effects go with it, not by this recipe. */
export const DESK = /^apps\/customer\/src\/(?:screens\/(?:trade|charts|notifications)|features\/(?:trade|watchlists))\//;

export const KINDS = ['load', 'sync', 'reset', 'derived', 'action'];

export const MOVES = {
  load: 'useResource (customer src/shared/resource.ts, admin src/lib/hooks/use-resource.ts) keyed by the inputs',
  sync: 'a hook in the data homes: useInterval, useTimeout, useEventListener, useMediaQuery, useResizeObserver (src/shared/outside.ts) or a new one beside them',
  reset: 'a `key` on the part that holds the state, or adjust it during render when the input changes',
  derived: 'compute it during render (useMemo only when it is costly); keep a last value with useKept (src/shared/kept.ts)',
  action: 'move it into the event handler that changed the value, or the callback that answered',
};

const LOAD = /\b(?:api\.(?:call|query|mutate)|fetch|load\w*|read\w*)\s*\(|\.then\s*\(|\bawait\b|\bnew\s+AbortController\b|\bwaitMined\b/;
const SYNC =
  /\b(?:add|remove)EventListener\b|\bset(?:Timeout|Interval)\b|\brequestAnimationFrame\b|\b\w*Observer\s*\(|\.focus\s*\(|\.scroll\w*\s*\(|\.current\b|\bdocument\.|\bwindow\.|\b(?:local|session)Storage\b|\bsubscribe\w*\s*\(|\bhistory\.|\bnavigator\.|\bmatchMedia\b/;
const CONSTANT = /^(?:null|undefined|true|false|''|""|``|\[\]|\{\}|-?\d[\d_.]*|[A-Z][A-Z0-9_]*|new\s+(?:Set|Map)\(\)|\w+\(\))$/;

/** The text of the effect's callback (its first argument), or '' when it is not an inline function. */
export function bodyOf(text, at) {
  const open = text.indexOf('(', at);
  if (open < 0) return '';
  const end = closeOf(text, open);
  if (end < 0) return '';
  const call = text.slice(open + 1, end - 1);
  const arrow = /^\s*(?:async\s*)?\([^)]*\)\s*=>\s*/.exec(call) ?? /^\s*(?:async\s+)?function\s*\w*\s*\([^)]*\)\s*/.exec(call);
  if (!arrow) return '';
  const rest = call.slice(arrow[0].length);
  if (rest[0] !== '{') return rest.split(/,\s*\[/)[0].trim();
  const close = closeOf(rest, 0);
  return close < 0 ? '' : rest.slice(1, close - 1).trim();
}

/** The calls a body makes: each callee's name (`setX`, `onRun`, `api.call`). */
const callsIn = (body) =>
  [...body.matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)].map((m) => m[1]).filter((n) => !/^(?:if|for|while|switch|return|catch|typeof)$/.test(n));

/** Every `setX(arg)` with its argument text. */
function setsIn(body) {
  const out = [];
  for (const m of body.matchAll(/\bset[A-Z]\w*\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = closeOf(body, open);
    if (end > 0) out.push(body.slice(open + 1, end - 1).trim());
  }
  return out;
}

/** The kind of one effect, read from its callback's text. */
export function kindOf(body) {
  if (!body) return 'action';
  if (LOAD.test(body)) return 'load';
  if (SYNC.test(body)) return 'sync';
  const calls = callsIn(body);
  const sets = setsIn(body);
  const others = calls.filter(
    (c) =>
      !/^set[A-Z]/.test(c) &&
      !/^(?:\w+\.)*(?:includes|some|every|find|filter|map|has|get|trim|toString|String|Number|Boolean|BigInt|Object\.\w+|Array\.\w+|Math\.\w+|t)$/.test(
        c,
      ),
  );
  if (sets.length && !others.length) return sets.every((a) => CONSTANT.test(a)) ? 'reset' : 'derived';
  return 'action';
}

/** The oxlint findings of the rule, as { file, line, column }. */
function sites(paths = SCOPE, root = ROOT) {
  const run = spawnSync(join(root, 'node_modules', '.bin', 'oxlint'), ['-c', '.oxlintrc.json', '--format', 'json', ...paths], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  let parsed;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || '').slice(0, 400)}`);
  }
  return (parsed.diagnostics ?? [])
    .filter((d) => String(d.code ?? '').includes(RULE))
    .map((d) => ({
      file: String(d.filename).split('\\').join('/'),
      line: d.labels?.[0]?.span?.line ?? 0,
      column: d.labels?.[0]?.span?.column ?? 1,
    }))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** Each site with its kind and move, read from the file. */
export function classify(list, read) {
  return list.map((s) => {
    const text = read(s.file) ?? '';
    let at = 0;
    for (let k = 1; k < s.line; k++) at = text.indexOf('\n', at) + 1;
    at += Math.max(0, s.column - 1);
    const kind = kindOf(bodyOf(text, at));
    return { ...s, kind, desk: DESK.test(s.file), move: MOVES[kind] };
  });
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const paths = argv.filter((a) => !a.startsWith('--'));
  const read = (p) => {
    try {
      return readFileSync(join(ROOT, p), 'utf8');
    } catch {
      return null;
    }
  };
  const rows = classify(sites(paths.length ? paths : SCOPE), read).filter((r) => r.desk === flags.has('--desk'));
  if (flags.has('--json')) {
    console.log(JSON.stringify(rows, null, 2));
    return 0;
  }
  if (flags.has('--summary')) {
    const by = (f) => Object.entries(rows.reduce((a, r) => ({ ...a, [f(r)]: (a[f(r)] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
    console.log(`${rows.length} effects${flags.has('--desk') ? ' on the desk' : ' outside the desk'}`);
    for (const [k, n] of by((r) => r.kind)) console.log(`${String(n).padStart(4)} ${k}: ${MOVES[k]}`);
    console.log('');
    for (const [k, n] of by((r) => r.file.split('/').slice(0, 5).join('/'))) console.log(`${String(n).padStart(4)} ${k}`);
    return 0;
  }
  for (const r of rows) console.log(`${r.kind.padEnd(7)} ${r.file}:${r.line}`);
  console.log(`${rows.length} effects; the move for each kind: --summary, or RECIPE.md`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
