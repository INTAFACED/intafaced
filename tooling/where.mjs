#!/usr/bin/env node
// `pnpm where <words | issue number>`: prints the code that an issue or a few words are about, function by function, so nobody has to search for it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';
import { isEntry } from './scripts/is-entry.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CODE = /\.(?:tsx?|mjs|js|rs)$/;
const TEST = /\.(?:test|spec|pw)\.[cm]?[jt]sx?$|\/tests?\/|\/__tests__\/|\/fixtures\/|-testkit\./;
const SKIP = /\/vendor\/|\/drizzle\/|\/recordings\/|procedure-registry|\.d\.ts$|\/generated\//;
/** Tables of what a screen says: the line that says it is enough. */
const WORDS = /copy\.tsx?$|\/i18n\/|messages/;
const STOP = new Set(
  `the and for are not but you has had its can one two all any out own per who why how may now new old did get let put say see way yet too her his him she our off via nor due ago about above after again against also always another anything around because been before being below between both cannot code come comes could does doing done down each else even ever every everything fact file files first found from gets give goes have having here into issue itself just keep last less like line lines look made make makes many more most must need needs never none nothing once only open opens other over page part person place please pull read really repaired request right same says seen should show shown shows side since some something still such take takes test tests text than that their them then there these they thing think this those three through today true under until upon used uses using very want wants was were what when where which while whole will with within without word words work works would wrong your tester people meet meets happens happen claude opus responding behalf zenyoda3 note main github intafaced http https actions run runs fixes three four five instead whether back said real today's isn't doesn't can't won't didn't expected source cause mind done`.split(
    /\s+/,
  ),
);

const MAX_TERMS = 32;
const stemOf = (w) => (w.length > 5 ? w.replace(/(?:ies|es|ed|ing|s|e)$/, '') : w.replace(/s$/, ''));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What a text is about: names from the code count most, then what a screen says, then pairs of words, then single words. */
export function termsOf(title, body = '') {
  const terms = new Map();
  const add = (key, pattern, weight) => {
    if (key.length < 3) return;
    const had = terms.get(key);
    terms.set(key, { key, pattern, weight: Math.max(weight, had?.weight ?? 0), times: (had?.times ?? 0) + 1 });
  };
  const clean = body.replace(/^>.*$/gm, ' ').replace(/https?:\/\/\S+/g, ' ');
  const text = `${title}\n${clean}`;
  const paths = [...new Set(text.match(/[\w.@-]+(?:\/[\w.@-]+)+\.\w+|\b[\w-]+\.(?:tsx?|mjs|rs)\b/g) ?? [])];
  const folders = [
    ...new Set(text.match(/\b(?:apps|packages|services|crates|tooling)(?:\/[\w@-]+)+(?![\w@-]*[./]\w)/g) ?? []),
    ...(/\bnew front\b/i.test(text) ? ['apps/customer/src/next'] : []),
  ];
  for (const m of text.matchAll(/`([^`\n]{3,80})`/g))
    for (const id of m[1].match(/[A-Za-z_$][\w$]{3,}/g) ?? [])
      if (!STOP.has(id.toLowerCase())) add(id.toLowerCase(), escape(id.toLowerCase()), /[a-z][A-Z]|_/.test(id) ? 5 : 2);
  for (const id of text.match(/\b[a-z]+[A-Z]\w+|\b[A-Z][a-z]+[A-Z]\w+|\b[A-Z][A-Z_]{4,}\b|\b[a-z]+_[a-z_]+\b/g) ?? [])
    add(id.toLowerCase(), escape(id.toLowerCase()), 5);
  for (const m of text.matchAll(/["“]([^"”\n]{4,60})["”]/g)) add(m[1].toLowerCase(), escape(m[1].toLowerCase()), 4);
  for (const n of clean.match(/#\d{3,6}\b/g) ?? []) add(n, `${n}\\b`, 3);
  for (const [part, times] of [
    [title, 2],
    [clean, 1],
  ]) {
    const words = part.toLowerCase().match(/[a-z][a-z'’]+|\n|[.,:;()]/g) ?? [];
    const good = (w) => /^[a-z]{4,}$/.test(w ?? '') && !STOP.has(w);
    words.forEach((w, i) => {
      if (good(w)) add(stemOf(w), escape(stemOf(w)), times);
      const next = words[i + 1];
      if (/^[a-z]{3,}$/.test(w) && /^[a-z]{3,}$/.test(next ?? '') && !STOP.has(w) && !STOP.has(next))
        add(`${stemOf(w)} ${stemOf(next)}`, `${escape(stemOf(w))}[a-z]{0,3}[\\W_]{0,2}${escape(stemOf(next))}`, 2.5 * times);
    });
  }
  const strength = (t) => t.weight * (1 + Math.log(t.times));
  return { terms: [...terms.values()].sort((a, b) => strength(b) - strength(a)).slice(0, MAX_TERMS), paths, folders };
}

const lineStarts = (text) => {
  const at = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) at.push(i + 1);
  return at;
};
const lineAt = (starts, offset) => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
};

const NAMED =
  /^(?:FunctionDeclaration|ClassDeclaration|MethodDefinition|PropertyDefinition|TSInterfaceDeclaration|TSTypeAliasDeclaration|VariableDeclaration|TSEnumDeclaration|Property)$/;
const nameOf = (n) => n.id?.name ?? n.key?.name ?? n.key?.value ?? n.declarations?.[0]?.id?.name ?? '';

/** Every named piece of a file, with the lines it covers, comments above it included. */
export function piecesOf(path, text) {
  const starts = lineStarts(text);
  const pieces = [];
  if (path.endsWith('.rs')) {
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      const m = /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|const|static|trait|impl)\s+(\w+)/.exec(l);
      if (!m) return;
      let end = i;
      if (!/;\s*$/.test(l))
        for (end = i + 1; end < lines.length && !(lines[end].startsWith(`${m[1]}}`) || lines[end] === `${m[1]});`); end++);
      pieces.push({ name: m[2], from: i + 1, to: Math.min(end + 1, lines.length) });
    });
    return pieces;
  }
  let program;
  try {
    program = parseSync(path, text).program;
  } catch {
    return pieces;
  }
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n));
    if (typeof node.type !== 'string') return;
    if (NAMED.test(node.type) && nameOf(node)) {
      const from = lineAt(starts, node.start);
      const to = lineAt(starts, node.end);
      if (node.type !== 'Property' || to - from >= 4) pieces.push({ name: nameOf(node), from, to });
    }
    for (const key of Object.keys(node)) if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key]);
  };
  visit(program);
  return pieces;
}

function textsOf(paths, at, root) {
  if (!at) return new Map(paths.map((p) => [p, readFileSync(join(root, p), 'utf8')]));
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: paths.map((p) => `${at}:${p}\n`).join(''),
    maxBuffer: 1 << 29,
  });
  const texts = new Map();
  let from = 0;
  for (const p of paths) {
    const end = out.indexOf(10, from);
    const size = Number(out.subarray(from, end).toString().split(' ')[2]);
    texts.set(p, out.subarray(end + 1, end + 1 + size).toString('utf8'));
    from = end + size + 2;
  }
  return texts;
}

const GLOBS = [
  '*.ts',
  '*.tsx',
  '*.mjs',
  '*.js',
  '*.rs',
  ':!*.test.*',
  ':!*.spec.*',
  ':!*.pw.*',
  ':!**/tests/**',
  ':!crates/vendor',
  ':!*.d.ts',
];

/** Which pieces of code the terms are about, best first. `at` is a commit; without one it reads the files as they are now. */
export function search({ terms, paths, folders = [] }, { at, root = ROOT, maxPiece = 70 } = {}) {
  if (!terms.length) return { hits: [], tests: [], files: [] };
  const git = (args) => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
      if (e.status === 1) return ''; // git grep found nothing
      throw e;
    }
  };
  const each = terms.map((t) => new RegExp(t.pattern, 'i'));
  const found = new Map();
  const hit = (path) => found.get(path) ?? found.set(path, { path, marks: [], counts: new Map(), inPath: [] }).get(path);
  // a file's name stands once above its lines: common words give more than 100,000 of them
  const args = ['grep', '-n', '-i', '-I', '-o', '-P', '--heading', terms.map((t) => `(?:${t.pattern})`).join('|')];
  const out = git([...args, ...(at ? [at] : []), '--', ...GLOBS]);
  const known = new Map();
  let file = null;
  for (let from = 0, end; from < out.length; from = end + 1) {
    end = out.indexOf('\n', from);
    if (end < 0) end = out.length;
    const line = out.charCodeAt(from) <= 57 ? parseInt(out.slice(from, from + 7), 10) : NaN;
    const colon = out.indexOf(':', from);
    if (!line || colon - from !== String(line).length) {
      const path = at ? out.slice(colon + 1, end) : out.slice(from, end);
      file = SKIP.test(path) ? null : hit(path);
      continue;
    }
    if (!file) continue;
    const said = out.slice(colon + 1, end).toLowerCase();
    let which = known.get(said);
    if (!which) known.set(said, (which = each.flatMap((re, i) => (re.test(said) ? [i] : []))));
    for (const t of which) {
      file.marks.push([line, t]);
      file.counts.set(t, (file.counts.get(t) ?? 0) + 1);
    }
  }
  const everywhere = git(at ? ['ls-tree', '-r', '--name-only', at] : ['ls-files'])
    .split('\n')
    .filter((p) => CODE.test(p) && !SKIP.test(p));
  for (const path of everywhere) {
    const plain = path.toLowerCase().replace(/[-_]/g, '');
    const inPath = terms.flatMap((t, i) => (t.key.length > 3 && plain.includes(t.key.replace(/ /g, '')) ? [i] : []));
    if (inPath.length) hit(path).inPath = inPath;
  }
  const df = terms.map(() => 0);
  for (const f of found.values()) for (const t of f.counts.keys()) df[t]++;
  const weight = terms.map((t, i) => t.weight * Math.log(1 + everywhere.length / (1 + df[i])) ** 1.5);
  const said = (counts) => [...counts].reduce((s, [t, n]) => s + weight[t] * (n / (n + 1.2)), 0);
  const inFolder = (path) => folders.some((d) => path.startsWith(`${d}/`));
  const named = (path) => paths.some((p) => path === p || path.endsWith(`/${p}`));
  for (const f of found.values()) {
    f.score = said(f.counts) + f.inPath.reduce((s, t) => s + weight[t] * 0.8, 0);
    if (named(f.path)) f.score = f.score * 1.5 + 60;
    else if (folders.length) f.score *= inFolder(f.path) ? 2 : 0.5;
  }
  const ranked = [...found.values()].sort((a, b) => b.score - a.score);
  const code = ranked.filter((f) => !TEST.test(f.path));
  const top = code.slice(0, 20);
  const best = top[0]?.score || 1;
  const texts = textsOf(
    top.map((f) => f.path),
    at,
    root,
  );
  const hits = [];
  for (const f of top) {
    const text = texts.get(f.path);
    const total = text.split('\n').length;
    const all = piecesOf(f.path, text);
    const cands = [];
    const screenTexts = WORDS.test(f.path);
    if (named(f.path) && total <= 220) hits.push({ path: f.path, name: '', from: 1, to: total, score: 1e6 + f.score, text });
    for (const [l] of f.marks) {
      // the smallest piece with the word in it; of one too long to print whole, the stretch around the word
      const p = all.filter((x) => x.from - 3 <= l && x.to >= l).reduce((m, x) => (m && m.to - m.from <= x.to - x.from ? m : x), null) ?? {
        name: '',
        from: l,
        to: l,
      };
      const outer =
        p.to - p.from < 5
          ? all
              .filter((x) => x !== p && x.from <= p.from && x.to >= p.to && x.to - x.from >= 5)
              .reduce((m, x) => (m && m.to - m.from <= x.to - x.from ? m : x), null)
          : null;
      const loose = outer && outer.to - outer.from >= 40; // a line in a long function: the lines around it
      const whole = outer ?? p;
      const above = loose ? 4 : 9;
      const below = loose ? 7 : 12;
      if (screenTexts) cands.push({ name: whole.name, from: l, to: l, part: true });
      else if (!loose && whole.to - whole.from < maxPiece) cands.push(whole);
      else {
        const last = cands.at(-1);
        if (last?.part && last.of === whole && l - above <= last.to + 6 && l + below - last.from < maxPiece)
          last.to = Math.max(last.to, Math.min(whole.to, l + below));
        else if (!(last?.of === whole && last.to >= l))
          cands.push({ name: whole.name, of: whole, from: Math.max(whole.from, l - above), to: Math.min(whole.to, l + below), part: true });
      }
    }
    for (const p of new Set(cands)) {
      const counts = new Map();
      for (const [l, t] of f.marks) if (l >= p.from - 4 && l <= p.to) counts.set(t, (counts.get(t) ?? 0) + 1);
      if (!counts.size) continue;
      const name = String(p.name).toLowerCase();
      const byName = terms.reduce((s, t, i) => (t.key.length > 3 && name.includes(t.key.replace(/ /g, '')) ? s + weight[i] * 0.7 : s), 0);
      const size = p.to - p.from + 1;
      hits.push({
        path: f.path,
        name: p.name,
        from: p.from,
        to: Math.min(total, p.to),
        part: p.part,
        score:
          ((folders.length && !inFolder(f.path) && !named(f.path) ? 0.4 : 1) * (said(counts) + byName) * (0.35 + (0.65 * f.score) / best)) /
          (1 + size / 400),
        text,
      });
    }
  }
  // a test the text names is what it is about
  const asked = everywhere.filter((p) => TEST.test(p) && named(p)).slice(0, 4);
  for (const [path, text] of asked.length ? textsOf(asked, at, root) : []) {
    const total = text.split('\n').length;
    if (total <= 120) hits.push({ path, name: '', from: 1, to: total, score: 1e6, text });
  }
  hits.sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const h of hits)
    if (chosen.length < 60 && !chosen.some((c) => c.path === h.path && c.from <= h.to && h.from <= c.to)) chosen.push(h);
  const enough = 0.15 * (chosen.find((h) => h.score < 1e6)?.score ?? 0); // far below the best it is only a word in common
  for (const h of chosen) h.strong = h.score >= enough;
  return { hits: chosen, tests: ranked.filter((f) => TEST.test(f.path)).slice(0, 6), files: code.slice(0, 25).map((f) => f.path) };
}

const git = (args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
};
const linesOf = (text) => text.split('\n').filter(Boolean);

/** An issue as a person wrote it: without the line that says which agent posted it. */
function issueOf(number) {
  const ask = (path) =>
    JSON.parse(execFileSync('gh', ['api', `repos/INTAFACED/intafaced/issues/${number}${path}`], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const plain = (body) => (body ?? '').replace(/^>.*(?:\n|$)/gm, '').trim();
  const issue = ask('');
  return {
    title: issue.title,
    state: issue.state,
    body: plain(issue.body),
    comments: issue.comments ? ask('/comments').map((c) => plain(c.body)) : [],
  };
}

function print(query, issue) {
  const wanted = issue ? termsOf(issue.title, [issue.body, ...issue.comments].join('\n')) : termsOf(query, query);
  const { hits, files } = search(wanted);
  if (issue)
    console.log(
      [`#${query} (${issue.state}) ${issue.title}`, issue.body, ...issue.comments.map((c) => `--- comment\n${c}`)].join('\n\n') + '\n',
    );
  let left = 13_000;
  const shown = [];
  const rest = [];
  for (const h of hits) {
    const code = h.text
      .split('\n')
      .slice(h.from - 1, h.to)
      .join('\n');
    if (code.length > left || shown.length >= 14 || !h.strong) rest.push(h);
    else {
      left -= code.length + 60;
      shown.push({ ...h, code });
    }
  }
  const byFile = Map.groupBy(shown, (h) => h.path);
  console.log(`━━ most likely\n${shown.map((h) => `${h.path}:${h.from}-${h.to} ${h.name}`).join('\n')}\n`);
  for (const [path, pieces] of byFile) {
    console.log(`━━ ${path}`);
    for (const h of pieces.sort((a, b) => a.from - b.from))
      console.log(`── ${h.name} ${h.from}-${h.to}${h.part ? ' (part)' : ''}\n${h.code}`);
  }
  const names = [...new Set(shown.filter((h) => !h.part && h.name.length > 5).map((h) => h.name))].slice(0, 5);
  if (names.length) {
    const uses = linesOf(git(['grep', '-n', '-w', '-E', names.join('|'), '--', ...GLOBS])).filter(
      (l) =>
        !/^[^:]+:\d+:\s*(?:import\b|\/\/|\*)/.test(l) &&
        !shown.some((h) => l.startsWith(`${h.path}:`) && h.from <= +l.split(':')[1] && +l.split(':')[1] <= h.to),
    );
    if (uses.length)
      console.log(
        `\n━━ used at\n${uses
          .slice(0, 12)
          .map((l) => l.slice(0, 200))
          .join('\n')}`,
      );
  }
  const tests = [...byFile.keys()].slice(0, 4).flatMap((path) => {
    const stem = basename(path).replace(/\.\w+$/, '');
    return linesOf(
      git([
        'grep',
        '-lE',
        `(from|import|mock|importActual)[( ]*['"]([^'"]*/)?${escape(stem)}(\\.[cm]?[jt]sx?)?['"]`,
        '--',
        path.split('/').slice(0, 2).join('/'),
      ]),
    )
      .filter((t) => TEST.test(t))
      .sort((a, b) => Number(basename(b).startsWith(stem)) - Number(basename(a).startsWith(stem)))
      .slice(0, 3);
  });
  if (tests.length) {
    console.log(`\n━━ tests of these\n${[...new Set(tests)].join('\n')}`);
    const [first] = tests;
    const text = readFileSync(join(ROOT, first), 'utf8').split('\n');
    const from = text.findLastIndex((l) => /^import\b|^\} from /.test(l)) + 1;
    const one = text.findIndex((l, i) => i >= from && /^\s*(?:it|test)(?:\.each)?\(/.test(l));
    const end = one < 0 ? from : text.findIndex((l, i) => i > one && l.startsWith(`${/^\s*/.exec(text[one])[0]}}`));
    console.log(
      `\n━━ how ${basename(first)} sets up, and its first test (${text.length} lines)\n${text
        .slice(from, Math.min(end + 1, from + 70))
        .join('\n')
        .slice(0, 3000)}`,
    );
  }
  const more = [
    ...rest.slice(0, 12).map((h) => `${h.path}:${h.from} ${h.name}`),
    ...files.filter((f) => !byFile.has(f) && !rest.slice(0, 12).some((h) => h.path === f)).slice(0, 6),
  ];
  if (more.length) console.log(`\n━━ less likely\n${more.join('\n')}`);
}

if (isEntry(import.meta.url)) {
  const query = process.argv
    .slice(2)
    .join(' ')
    .trim()
    .replace(/^#(?=\d+$)/, '');
  if (!query) {
    console.error('pnpm where <issue number, or the words of what you look for>');
    process.exit(1);
  }
  print(query, /^\d{3,}$/.test(query) ? issueOf(query) : null);
}
