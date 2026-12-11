#!/usr/bin/env node
// Deletes every comment outside the keep-list (tooling/comments/comments.mjs), and refuses any file whose program
// changes: JS and TS files are re-parsed and their syntax trees compared, other files their token streams.
//   node tooling/comments/cut.mjs <path>... [--write] [--family js,rust,c,css]
// A surprise (comments.mjs SURPRISE) and the reason above a suppression stay; they are listed as MUST KILL work.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';
import { SURPRISE, classify, commentsOf, familyOf, langOf } from './comments.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WS = /^[ \t]*$/u;

// A Rust test that reads a source file (include_str!, read_to_string) and asserts `.contains("…")` on it reads that
// file's comments too: those words stay in the files it reads. A test that walks a directory (read_dir) reads its crate.
let asserted = null;
const crateOf = (p) => {
  let d = dirname(p);
  while (d !== '.' && d !== '/' && !existsSync(join(ROOT, d, 'Cargo.toml'))) d = dirname(d);
  return d;
};
function assertedWordsFor(path) {
  if (!asserted) {
    asserted = new Map();
    const tests = execFileSync('git', ['grep', '-lE', '\\.contains\\("[^"]{8,}"\\)', '--', '*.rs'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    })
      .split('\n')
      .filter(Boolean);
    for (const t of tests) {
      const text = readFileSync(join(ROOT, t), 'utf8');
      const words = [...new Set([...text.matchAll(/\.contains\("([^"]{8,})"\)/gu)].map((m) => m[1]))];
      const reads = [t];
      for (const m of text.matchAll(/include_str!\(\s*"([^"]+\.rs)"/gu)) reads.push(normalize(join(dirname(t), m[1])));
      for (const m of text.matchAll(/read_to_string\([^;]*?"([^"]+\.rs)"/gu)) reads.push('*' + m[1].replace(/^(?:\.\.?\/)+/u, '/'));
      if (/read_dir\(/u.test(text)) reads.push(crateOf(t) + '/');
      for (const r of reads) asserted.set(r, [...(asserted.get(r) ?? []), ...words]);
    }
  }
  const words = [];
  for (const [r, w] of asserted)
    if (r === path || (r.endsWith('/') && path.startsWith(r)) || (r.startsWith('*') && path.endsWith(r.slice(1)))) words.push(...w);
  return words;
}

/** The comments a file loses: outside the keep-list, not a surprise, not a suppression's reason. */
function doomed(path, text) {
  const cs = classify(path, text);
  const words = path.endsWith('.rs') ? assertedWordsFor(path) : [];
  return cs.filter((c, i) => {
    if (c.keep) return false;
    if (words.length && words.some((w) => text.slice(c.start, c.end).includes(w))) return false;
    if (SURPRISE.test(text.slice(c.start, c.end))) return false;
    const next = cs[i + 1];
    if (next && next.keep === 'suppression' && /^\s*$/u.test(text.slice(c.end, next.start))) return false;
    // A run of line comments reads as one: the run above a suppression is its reason.
    for (let j = i + 1; j < cs.length && /^\s*$/u.test(text.slice(cs[j - 1].end, cs[j].start)); j++) {
      if (cs[j].keep === 'suppression') return false;
      if (cs[j].keep || SURPRISE.test(text.slice(cs[j].start, cs[j].end))) break;
    }
    return true;
  });
}

/** JSX containers that hold nothing but doomed comments: '{/* x *\/}' goes whole. */
function emptyContainers(path, text, dead) {
  if (!/\.[cm]?[jt]sx$/u.test(path) || (!text.includes('{/*') && !text.includes('{ /*') && !/\{\s*\/[/*]/u.test(text))) return [];
  const r = parseSync(path, text, { lang: path.endsWith('tsx') ? 'tsx' : 'jsx' });
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const x of n) walk(x);
      return;
    }
    if (n.type === 'JSXExpressionContainer' && n.expression?.type === 'JSXEmptyExpression') {
      const inside = dead.filter((c) => c.start >= n.start && c.end <= n.end);
      const all = commentsOf(path, text).filter((c) => c.start >= n.start && c.end <= n.end);
      const ls = text.lastIndexOf('\n', n.start - 1) + 1;
      const le = text.indexOf('\n', n.end);
      const alone = WS.test(text.slice(ls, n.start)) && WS.test(text.slice(n.end, le < 0 ? text.length : le));
      if (inside.length && inside.length === all.length) out.push({ start: n.start, end: n.end, covers: inside, box: true, alone });
      return;
    }
    for (const k in n) if (k !== 'parent') walk(n[k]);
  };
  walk(r.program);
  return out;
}

/** The text with the given spans removed, whole lines going when a span fills them. */
function removeSpans(text, spans) {
  const cuts = [];
  for (const s of spans) {
    const ls = text.lastIndexOf('\n', s.start - 1) + 1;
    let le = text.indexOf('\n', s.end);
    if (le < 0) le = text.length;
    const before = text.slice(ls, s.start);
    const after = text.slice(s.end, le);
    if (WS.test(before) && WS.test(after)) cuts.push({ start: ls, end: Math.min(le + 1, text.length), line: true });
    else if (WS.test(after)) {
      let a = s.start;
      while (a > ls && (text[a - 1] === ' ' || text[a - 1] === '\t')) a--;
      cuts.push({ start: a, end: s.end });
    } else if (WS.test(before)) {
      let b = s.end;
      while (b < le && (text[b] === ' ' || text[b] === '\t')) b++;
      cuts.push({ start: s.start, end: b });
    } else if (s.box) {
      cuts.push({ start: s.start, end: s.end });
    } else {
      let a = s.start;
      let b = s.end;
      if (text[a - 1] === ' ' && text[b] === ' ') b++;
      else if (text[a - 1] === ' ' && /[,;)\]}>:]/u.test(text[b] ?? '')) a--;
      cuts.push({ start: a, end: b });
    }
  }
  cuts.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const c of cuts) {
    const m = merged.at(-1);
    if (m && c.start <= m.end) {
      m.end = Math.max(m.end, c.end);
      m.line = m.line && c.line;
    } else merged.push({ ...c });
  }
  let out = '';
  let at = 0;
  const marks = [];
  for (const c of merged) {
    out += text.slice(at, c.start);
    if (c.line) marks.push(out.length);
    at = c.end;
  }
  out += text.slice(at);
  return tidy(out, marks);
}

/** Around each place whole lines went: no doubled blank line, no blank line just inside a bracket, none at the top. */
function tidy(text, marks) {
  let out = text;
  for (const p of marks.reverse()) {
    const lineStart = p;
    const lineEnd = out.indexOf('\n', lineStart);
    const cur = out.slice(lineStart, lineEnd < 0 ? out.length : lineEnd);
    const prevEnd = lineStart - 1;
    const prevStart = out.lastIndexOf('\n', prevEnd - 1) + 1;
    const prev = prevEnd >= 0 ? out.slice(prevStart, prevEnd) : null;
    const curBlank = WS.test(cur) && lineEnd >= 0;
    if (prev === null || prevEnd < 0) {
      if (curBlank) out = out.slice(lineEnd + 1);
      continue;
    }
    const prevBlank = WS.test(prev);
    if (curBlank && prevBlank) out = out.slice(0, lineStart) + out.slice(lineEnd + 1);
    else if (curBlank && /[{([]\s*$/u.test(prev)) out = out.slice(0, lineStart) + out.slice(lineEnd + 1);
    else if (prevBlank && /^\s*[})\]]/u.test(cur)) out = out.slice(0, prevStart) + out.slice(lineStart);
    else if (prevBlank && prevStart === 0) out = out.slice(lineStart);
  }
  return out;
}

const DROP = new Set(['start', 'end', 'range', 'loc', 'comments']);

function cleanJsxText(s) {
  const lines = s.split(/\r\n|\n|\r/u);
  let last = 0;
  for (let i = 0; i < lines.length; i++) if (/[^ \t]/u.test(lines[i])) last = i;
  let str = '';
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i].replace(/\t/gu, ' ');
    if (i !== 0) l = l.replace(/^[ ]+/u, '');
    if (i !== lines.length - 1) l = l.replace(/[ ]+$/u, '');
    if (l) {
      if (i !== last) l += ' ';
      str += l;
    }
  }
  return str;
}

// As the JSX compiler sees children: each text cleaned on its own, empty ones and empty containers gone; then
// adjacent strings joined, as they render.
function jsxChildren(children) {
  const merged = [];
  for (const c of children) {
    if (c.type === 'JSXExpressionContainer' && c.expression?.type === 'JSXEmptyExpression') continue;
    if (c.type !== 'JSXText') {
      merged.push(c);
      continue;
    }
    const value = cleanJsxText(c.value);
    if (!value) continue;
    const m = merged.at(-1);
    if (m?.type === 'JSXText') m.value += value;
    else merged.push({ type: 'JSXText', value });
  }
  return merged;
}

/** A JS or TS program as text with positions, comments and JSX layout whitespace left out. */
function shape(path, text) {
  const lang = langOf(path);
  const r = parseSync(path, text, { lang, sourceType: 'unambiguous' });
  if (r.errors?.length) return { error: r.errors.map((e) => e.message).join('; ') };
  return {
    text: JSON.stringify(r.program, function (k, v) {
      if (DROP.has(k)) return undefined;
      if (typeof v === 'bigint') return v.toString() + 'n';
      if (k === 'children' && Array.isArray(v) && (this.type === 'JSXElement' || this.type === 'JSXFragment')) return jsxChildren(v);
      return v;
    }),
  };
}

/** Tokens of a non-JS file, each comment read as a space. */
function tokens(path, text) {
  const cs = commentsOf(path, text);
  let out = '';
  let at = 0;
  for (const c of cs) {
    out += text.slice(at, c.start) + ' ';
    at = c.end;
  }
  out += text.slice(at);
  return out.split(/\s+/u).filter(Boolean).join(' ');
}

// tooling/scripts/owner-settings.mjs scanEnvFile: an owner setting is the doc block straight above its name. A cut that
// changes what it reads (a block handed to the next setting) is refused.
const SETTING_DOC = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*\n\s*([A-Z][A-Z0-9_]*)\s*:/gu;
function ownerSettings(path, text) {
  if (!/(?:^|\/)src\/env\.ts$/u.test(path)) return '';
  return [...text.matchAll(SETTING_DOC)]
    .filter((m) => /NO DEFAULT|Never invent|_unset/u.test(m[1]))
    .map((m) => m[2] + m[1])
    .join('\n');
}

/** True when only comments and layout differ between the two texts. */
export function same(path, before, after) {
  if (familyOf(path) === 'js') {
    const a = shape(path, before);
    const b = shape(path, after);
    return !a.error && !b.error && a.text === b.text;
  }
  return tokens(path, before) === tokens(path, after);
}

/** The text with its doomed comments cut, proven to hold the same program, or null when no proof holds. A JSX
 *  comment whose removal would join two texts stays (the second try). */
function cutText(path, text) {
  let dead = doomed(path, text);
  if (!dead.length) return { text, removed: 0 };
  const all = familyOf(path) === 'js' ? emptyContainers(path, text, dead) : [];
  const boxed = new Set(all.flatMap((b) => b.covers));
  const boxes = all.filter((b) => b.alone);
  dead = dead.filter((c) => !boxed.has(c) || boxes.some((b) => b.covers.includes(c)));
  const loose = dead.filter((c) => !boxed.has(c));
  const lines = (cs) => cs.reduce((n, c) => n + c.last - c.first + 1, 0);
  for (const [spans, gone] of [
    [[...boxes, ...loose], dead],
    [loose, loose],
  ]) {
    if (!gone.length) continue;
    const out = removeSpans(text, spans);
    if (same(path, text, out) && ownerSettings(path, text) === ownerSettings(path, out)) return { text: out, removed: lines(gone), gone };
    if (!boxes.length) break;
  }
  return null;
}

/** The paths on a command line: every word but a flag and the value after --family or --list. */
export function pathsOf(argv) {
  const values = new Set(
    ['--family', '--list']
      .map((f) => argv.indexOf(f))
      .filter((i) => i >= 0)
      .map((i) => i + 1),
  );
  return argv.filter((a, i) => !a.startsWith('--') && !values.has(i));
}

function main(argv) {
  const write = argv.includes('--write');
  const li = argv.indexOf('--list');
  const listed = [];
  const fi = argv.indexOf('--family');
  const fams = new Set((fi >= 0 ? argv[fi + 1] : 'js').split(','));
  const paths = pathsOf(argv);
  const files = execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0')
    .filter((f) => f && fams.has(familyOf(f)));
  let changed = 0,
    removed = 0;
  const refused = [];
  for (const f of files) {
    const p = join(ROOT, f);
    const before = readFileSync(p, 'utf8');
    // git shows a file with a NUL byte as binary, so no reviewer could read its diff.
    if (before.slice(0, 8000).includes('\0')) {
      refused.push(f + ' (binary to git)');
      continue;
    }
    let r;
    try {
      r = cutText(f, before);
    } catch (e) {
      refused.push(f + ' (' + e.message.split('\n')[0] + ')');
      continue;
    }
    if (r === null) {
      refused.push(f);
      continue;
    }
    if (r.text === before) continue;
    changed++;
    removed += r.removed;
    if (li >= 0) for (const c of r.gone) listed.push(JSON.stringify({ path: f, line: c.first + 1, text: before.slice(c.start, c.end) }));
    if (write) writeFileSync(p, r.text);
  }
  console.log((write ? 'cut ' : 'would cut ') + removed + ' comment lines in ' + changed + ' files; refused ' + refused.length);
  for (const f of refused) console.log('  refused: ' + f);
  if (li >= 0) writeFileSync(argv[li + 1], listed.join('\n') + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
