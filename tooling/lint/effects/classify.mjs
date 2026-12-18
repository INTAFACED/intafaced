#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RULE = 'no-effect-in-product';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const SCOPE = ['apps/customer/src', 'apps/admin/src'];

export const DESK = /^apps\/customer\/src\/features\/(?:trade|charts|notifications|watchlists)\//;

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

export function closeOf(text, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  let prev = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      i = text.indexOf('\n', i);
      if (i < 0) return -1;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1;
      if (i <= 0) return -1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) {
        if (text[i] === '\\') i++;
        else if (c === '`' && text[i] === '$' && text[i + 1] === '{') {
          const e = closeOf(text, i + 1);
          if (e < 0) return -1;
          i = e - 1;
        }
      }
      prev = c;
      continue;
    }
    if (
      c === '/' &&
      (/[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || prev === '' || /\b(return|typeof|in|of)$/.test(text.slice(Math.max(0, i - 8), i).trimEnd()))
    ) {
      let cls = false;
      for (i++; i < text.length; i++) {
        if (text[i] === '\\') {
          i++;
          continue;
        }
        if (text[i] === '[') cls = true;
        else if (text[i] === ']') cls = false;
        else if (text[i] === '/' && !cls) break;
        else if (text[i] === '\n') return -1;
      }
      prev = 'r';
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === '}' || c === ']') {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return i + 1;
    }
    if (!/\s/.test(c)) prev = c;
  }
  return -1;
}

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

const callsIn = (body) =>
  [...body.matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)].map((m) => m[1]).filter((n) => !/^(?:if|for|while|switch|return|catch|typeof)$/.test(n));

function setsIn(body) {
  const out = [];
  for (const m of body.matchAll(/\bset[A-Z]\w*\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = closeOf(body, open);
    if (end > 0) out.push(body.slice(open + 1, end - 1).trim());
  }
  return out;
}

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
