#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JOURNEYS_WORKFLOW, isSharedSetup } from './journey-seal.mjs';
import { FACTORY_SCRIPTS, JOURNEY_CI, UNPLACED, joinedPaths, pathKind } from './journey-touch.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CI_WORKFLOW = '.github/workflows/ci.yml';
export const TEST_JOBS = ['changes', 'build', 'test-full'];

export const codeOf = (f, text) =>
  /\.(m?[jt]sx?|cjs|mts|ya?ml|sh)$/.test(f) || !/\.[a-z]+$/i.test(f)
    ? text
        .split('\n')
        .map((l) =>
          l
            .replace(/^\s*(\/\/|\*|\/\*|#).*$/, '')
            .replace(/\s\/\/.*$/, '')
            .replace(/\s#\s.*$/, ''),
        )
        .join('\n')
    : text;

const CODE = /\.(?:[cm]?[jt]sx?|sh|ya?ml)$/;
const unitTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) && !f.startsWith('apps/customer/tests/real-app/');
const PATH_CHARS = '[A-Za-z0-9_.@/-]';
const ABSOLUTE = new RegExp(`(?<![\\w.-])(?:tooling|\\.github)/${PATH_CHARS}*`, 'g');
const RELATIVE = new RegExp(`(?<![\\w./-])\\.{1,2}/${PATH_CHARS}*`, 'g');

const dirsOf = new WeakMap();
const folders = (files) => {
  if (!dirsOf.has(files)) {
    const d = new Set();
    for (const f of files) for (let i = f.indexOf('/'); i > 0; i = f.indexOf('/', i + 1)) d.add(f.slice(0, i));
    dirsOf.set(files, d);
  }
  return dirsOf.get(files);
};

export function namedPaths(from, text, files) {
  const plain = codeOf(from, text);
  const code = `${plain}\n${joinedPaths(plain)}`;
  const raw = [...code.matchAll(ABSOLUTE)].map((m) => m[0]);
  for (const m of code.matchAll(RELATIVE))
    for (const base of [dirname(from), '.']) {
      const to = normalize(join(base, m[0])).replace(/\\/g, '/');
      if (/^(tooling|\.github)\/./.test(to) && (files.has(to) || folders(files).has(to))) raw.push(m[0].endsWith('/') ? `${to}/` : to);
    }
  const out = new Set();
  for (const r of raw) {
    let t = r.replace(/[.]+$/, '');
    if (t.includes('//') || /^(tooling|\.github)\/?$/.test(t)) continue;
    const parts = t.split('/');
    for (let i = 2; i < parts.length; i++)
      if (files.has(parts.slice(0, i).join('/'))) {
        t = parts.slice(0, i).join('/');
        break;
      }
    if (files.has(t)) out.add(t);
    else if (r.endsWith('/') || folders(files).has(t.replace(/\/+$/, ''))) out.add(`${t.replace(/\/+$/, '')}/`);
    else out.add(`${t}*`);
  }
  return out;
}

export function covers(entries, path) {
  for (const e of entries) {
    if (e.endsWith('/') || e.endsWith('*') ? String(path).startsWith(e.endsWith('*') ? e.slice(0, -1) : e) : e === path) return true;
  }
  return false;
}

export function toolingPackages(files) {
  return [
    ...new Set([...files].filter((f) => /^tooling\/[^/]+\/package\.json$/.test(f)).map((f) => f.replace(/package\.json$/, ''))),
  ].sort();
}

export function jobsText(yml, jobs = TEST_JOBS) {
  const out = [];
  let keep = false;
  let inJobs = false;
  let sparseIndent = -1;
  for (const line of String(yml).split('\n')) {
    if (/^\S/.test(line)) inJobs = /^jobs:\s*$/.test(line);
    const job = inJobs ? /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line) : null;
    if (job) {
      keep = jobs.includes(job[1]);
      sparseIndent = -1;
    } else if (/^\S/.test(line)) {
      keep = false;
      sparseIndent = -1;
    }
    if (!keep) continue;
    const indent = line.search(/\S/);
    if (sparseIndent >= 0) {
      if (indent === -1 || indent > sparseIndent) continue;
      sparseIndent = -1;
    }
    const sc = /^(\s*)sparse-checkout:\s*(.*)$/.exec(line);
    if (sc) {
      if (!sc[2] || /^[|>]/.test(sc[2])) sparseIndent = sc[1].length;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

export function follow(roots, { files, read, pnpm = {}, follows = () => true, scripts = () => true }) {
  const tops = new Map();
  for (const f of files) {
    const m = /^tooling\/([^/]+)\//.exec(f);
    if (m) tops.set(m[1], [...(tops.get(m[1]) ?? []), f]);
  }
  const queue = [...roots];
  const scriptFrom = new Map();
  let current = null;
  const runScript = (n) => {
    for (const k of [`pre${n}`, n, `post${n}`])
      if (pnpm[k]) {
        if (!scriptFrom.has(`pnpm:${k}`)) scriptFrom.set(`pnpm:${k}`, current);
        queue.push(`pnpm:${k}`);
      }
  };
  const reached = new Map();
  const seen = new Set();
  const reach = (e, from, how = 'path') => {
    if (reached.has(e)) return;
    reached.set(e, from);
    if (files.has(e) && CODE.test(e) && follows(e, how)) queue.push(e);
  };
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    current = f;
    let text = '';
    try {
      text = f.startsWith('pnpm:') ? pnpm[f.slice(5)] : read(f);
    } catch {
      text = '';
    }
    if (typeof text !== 'string' || !text) continue;
    const from = f.startsWith('pnpm:') ? 'package.json' : f === 'ci-jobs' ? CI_WORKFLOW : f;
    for (const e of namedPaths(from, text, files)) reach(e, f);
    const top = /^tooling\/([^/]+)\//.exec(from)?.[1];
    if (top && pathKind(from).why === UNPLACED) {
      const code = codeOf(from, text);
      for (const g of tops.get(top) ?? []) {
        const name = g.split('/').pop().replace(/[.]/g, '\\.');
        if (g !== from && new RegExp(`(?<![\\w.-])${name}(?![\\w-])`).test(code)) reach(g, f, 'name');
      }
    }
    if (scripts(f))
      for (const m of codeOf(from, text).matchAll(/\bpnpm(?:\s+-\S+)*(?:\s+run)?(?:\s+-\S+)*\s+([\w:.][\w:.-]*)/g)) runScript(m[1]);
  }
  return { reached, seen, scriptFrom };
}

function grepFiles(root, words, files) {
  if (!words.length) return new Set();
  try {
    const out = execFileSync(
      'git',
      ['grep', '--no-index', '--exclude-standard', '-l', '-F', ...words.flatMap((w) => ['-e', w]), '--', 'apps', 'services', 'packages'],
      { cwd: root, encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return new Set(out.split('\n').filter((f) => f && files.has(f)));
  } catch (e) {
    if (e.status === 1) return new Set();
    throw e;
  }
}

export function trackedFiles(root) {
  return new Set(execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\0').filter(Boolean));
}

export function checkoutTree(root = process.cwd(), files = trackedFiles(root)) {
  return { root, files, read: (f) => readFileSync(join(root, f), 'utf8'), grep: (words) => grepFiles(root, words, files) };
}

const TEXT_SPECS = [
  '*.mjs',
  '*.js',
  '*.cjs',
  '*.jsx',
  '*.ts',
  '*.tsx',
  '*.mts',
  '*.cts',
  '*.json',
  '*.yml',
  '*.yaml',
  '*.sh',
  '*.md',
  '*.toml',
  '*Dockerfile*',
  '.env.example',
  '.npmrc',
];

export function commitTree(repo, sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new Error('commitTree: a commit sha is needed');
  const git = (args, opts = {}) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 1e9, ...opts });
  try {
    git(['cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' });
  } catch {
    git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', sha], { stdio: 'ignore' });
  }
  const files = new Set(git(['ls-tree', '-r', '-z', '--name-only', sha]).split('\0').filter(Boolean));
  const specs = TEXT_SPECS.filter((g) => {
    const re = new RegExp(
      `^${g
        .split('*')
        .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`,
    );
    return [...files].some((f) => re.test(f));
  });
  const dir = mkdtempSync(join(tmpdir(), 'tooling-reach-'));
  if (!specs.length) return { ...checkoutTree(dir, files), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  try {
    execFileSync('bash', ['-c', 'set -o pipefail; git archive "$1" -- "${@:3}" | tar -x -C "$2"', 'bash', sha, dir, ...specs], {
      cwd: repo,
      stdio: ['ignore', 'ignore', 'pipe'],
      maxBuffer: 1e8,
    });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { ...checkoutTree(dir, files), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export const journeysRun = (f, how) =>
  (!unitTest(f) || how === 'path') &&
  !(f.startsWith('.github/workflows/') && f !== JOURNEYS_WORKFLOW) &&
  !(f.startsWith('tooling/ci/') && !JOURNEY_CI.includes(f)) &&
  !FACTORY_SCRIPTS.includes(f);

export function journeyRoots(files) {
  return [...files].filter(
    (f) =>
      f === JOURNEYS_WORKFLOW ||
      f.startsWith('.github/actions/') ||
      (/^(apps|services|packages|crates)\//.test(f) && !unitTest(f)) ||
      /^(turbo\.json|package\.json|tsconfig[^/]*\.json|Cargo\.toml|docker-compose[^/]*\.ya?ml|Dockerfile[^/]*|\.env\.example)$/.test(f) ||
      /^tooling\/(profiles|infra)\//.test(f) ||
      JOURNEY_CI.includes(f) ||
      (isSharedSetup(f) && !unitTest(f)),
  );
}

function turboGlobalText(raw) {
  try {
    const json = JSON.parse(raw);
    const tasks = Object.fromEntries(Object.entries(json.tasks ?? {}).filter(([k]) => !k.includes('#')));
    return JSON.stringify({ globalDependencies: json.globalDependencies ?? [], tasks });
  } catch {
    return raw;
  }
}

export function scanReach({ files, read }) {
  let pnpm = {};
  try {
    pnpm = JSON.parse(read('package.json')).scripts ?? {};
  } catch {}
  const pkgs = toolingPackages(files);
  const { reached: jr } = follow(
    [
      ...journeyRoots(files).filter((f) => f !== 'package.json'),
      ...['preinstall', 'install', 'postinstall', 'prepare'].flatMap((n) => (pnpm[n] ? [`pnpm:${n}`] : [])),
    ],
    { files, read, pnpm, follows: journeysRun },
  );
  const unplaced = (e) => e.startsWith('tooling/') && pathKind(/[*/]$/.test(e) ? `${e.replace(/[*]$/, '')}x` : e).why === UNPLACED;
  const journeys = [...new Set([...[...jr.keys()].filter(unplaced), ...pkgs])];
  let ci = '';
  try {
    ci = read(CI_WORKFLOW);
  } catch {}
  const testRoots = [
    'ci-jobs',
    ...['.github/actions/test-infra/action.yml'].filter((f) => files.has(f)),
    ...[...files].filter((f) => /^(turbo\.json|tsconfig[^/]*\.json|\.npmrc)$/.test(f) || /(?:^|\/)(?:vitest|vite)\.config\.[^/]+$/.test(f)),
    ...['preinstall', 'install', 'postinstall', 'prepare'].flatMap((n) => (pnpm[n] ? [`pnpm:${n}`] : [])),
  ];
  const { reached: tr } = follow(testRoots, {
    files,
    read: (f) => (f === 'ci-jobs' ? jobsText(ci) : f === 'turbo.json' ? turboGlobalText(read(f)) : read(f)),
    pnpm,
    follows: (f, how) => !f.startsWith('.github/workflows/') && !JOURNEY_CI.includes(f) && (!unitTest(f) || how === 'path'),
    scripts: (f) => testRoots.includes(f) || f.startsWith('pnpm:'),
  });
  const tests = [
    ...new Set([
      CI_WORKFLOW,
      ...[...tr.keys()].filter((e) => /^(tooling|\.github)\//.test(e) && (files.has(e) || testRoots.includes(tr.get(e)))),
      ...pkgs,
    ]),
  ];
  return { journeys: journeys.sort(), tests: tests.sort(), why: { journeys: jr, tests: tr } };
}

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isNonVitestReader = (f) =>
  !/\.(?:[cm]?[jt]sx?|json|ya?ml|sh|html|css)$/.test(f) ||
  (f.startsWith('apps/customer/tests/real-app/') && !/\.(?:test|spec|compare)\.[cm]?[jt]sx?$/.test(f));

const TOOLING_REL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"`](\.\.?\/[^'"`\n]+)['"`]/g;
const toolingRevCache = new WeakMap();

function toolingReverseImporters(tree) {
  if (toolingRevCache.has(tree)) return toolingRevCache.get(tree);
  const rev = new Map();
  const add = (target, from) => {
    let s = rev.get(target);
    if (!s) rev.set(target, (s = new Set()));
    s.add(from);
  };
  for (const f of tree.files) {
    if (!f.startsWith('tooling/') || !/\.(?:[cm]?[jt]sx?)$/.test(f) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f)) continue;
    let raw;
    try {
      raw = tree.read(f);
    } catch {
      continue;
    }
    const code = codeOf(f, raw);
    const dir = dirname(f);
    for (const m of code.matchAll(TOOLING_REL_IMPORT)) {
      const base = normalize(join(dir, m[1])).replace(/\\/g, '/');
      for (const cand of [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, `${base}.ts`, `${base}/index.mjs`, `${base}/index.js`]) {
        if (tree.files.has(cand)) {
          add(cand, f);
          break;
        }
      }
    }
  }
  toolingRevCache.set(tree, rev);
  return rev;
}

function expandToolingImporters(path, rev) {
  if (!path.startsWith('tooling/')) return [path];
  const seen = new Set([path]);
  const q = [path];
  while (q.length) {
    const cur = q.shift();
    for (const next of rev.get(cur) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return [...seen];
}

export function readerFilesOf(paths, tree = checkoutTree(ROOT)) {
  const list = [...new Set(paths)].filter(Boolean);
  if (!list.length) return {};
  const text = tree.read;
  const rev = list.some((p) => p.startsWith('tooling/')) ? toolingReverseImporters(tree) : null;
  const originsByExpanded = new Map();
  for (const origin of list) {
    const expanded = rev ? expandToolingImporters(origin, rev) : [origin];
    for (const p of expanded) {
      let s = originsByExpanded.get(p);
      if (!s) originsByExpanded.set(p, (s = new Set()));
      s.add(origin);
    }
  }
  const searchPaths = [...originsByExpanded.keys()];
  const wordsOf = (p) => {
    const parts = p.split('/');
    const dirs = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
    return [parts.at(-1), ...dirs.filter((d) => d.includes('/')), ...(parts.length > 1 ? [`'${parts[0]}'`, `"${parts[0]}"`] : [])];
  };
  const words = [...new Set(searchPaths.flatMap(wordsOf))];
  const all = tree.grep ? tree.grep(words) : tree.files;
  const pkgs = new Set([...tree.files].filter((f) => /^(apps|services|packages)\/[^/]+\/package\.json$/.test(f)).map((f) => dirname(f)));
  const wanted = searchPaths.map((p) => {
    const parts = p.split('/');
    const dirs = parts
      .slice(0, -1)
      .map((_, i) => parts.slice(0, i + 1).join('/'))
      .filter((d) => d.includes('/'));
    const named = new RegExp(
      `(?<![\\w.-])(?:${esc(p)}(?![\\w-])|(?:${dirs.map(esc).join('|') || '(?!)'})(?=/?(?:['"\`\\s),\\]]|$|\\*|\\$\\{)))`,
    );
    return { p, origins: [...originsByExpanded.get(p)], dirs: new Set([p, ...dirs]), named, words: wordsOf(p) };
  });
  const out = {};
  for (const f of all) {
    const pkg = /^((?:apps|services|packages)\/[^/]+)\//.exec(f)?.[1];
    if (!pkg || !pkgs.has(pkg) || isNonVitestReader(f)) continue;
    let raw;
    try {
      raw = text(f);
    } catch {
      continue;
    }
    const maybe = wanted.filter((w) => w.words.some((x) => raw.includes(x)));
    if (!maybe.length) continue;
    const code = codeOf(f, raw);
    const both = `${code}\n${joinedPaths(code)}`;
    const rel = [...both.matchAll(RELATIVE)].map((m) =>
      normalize(join(dirname(f), m[0]))
        .replace(/\\/g, '/')
        .replace(/\/+$/, ''),
    );
    for (const w of maybe) {
      if (!w.named.test(both) && !rel.some((r) => w.dirs.has(r))) continue;
      for (const origin of w.origins) {
        out[origin] ??= [];
        if (!out[origin].includes(f)) out[origin].push(f);
      }
    }
  }
  for (const files of Object.values(out)) files.sort();
  return out;
}

export function readersOf(paths, tree = checkoutTree(ROOT)) {
  const byPath = readerFilesOf(paths, tree);
  const out = {};
  for (const [p, files] of Object.entries(byPath)) {
    for (const f of files) {
      const pkg = /^((?:apps|services|packages)\/[^/]+)\//.exec(f)?.[1];
      if (!pkg) continue;
      out[pkg] ??= [];
      if (!out[pkg].includes(p)) out[pkg].push(p);
    }
  }
  return out;
}

const answers = new WeakMap();

export function reachOf(tree) {
  if (!tree) return null;
  if (answers.has(tree)) return answers.get(tree);
  let out = null;
  try {
    const { journeys, tests } = scanReach(tree);
    out = { journeys, tests };
  } catch {}
  answers.set(tree, out);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
  const sha = arg('--sha');
  const tree = sha ? commitTree(arg('--root') ?? process.cwd(), sha) : checkoutTree(arg('--root') ?? process.cwd());
  try {
    const reach = reachOf(tree);
    if (!reach) throw new Error('the tree could not be scanned');
    console.log(JSON.stringify(reach, null, 2));
  } finally {
    tree.cleanup?.();
  }
}
