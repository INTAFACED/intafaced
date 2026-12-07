// A git listing of the repo (`ls-files`, `ls-tree`, `grep`) read through Node's child_process must say how much output
// it may hold. Node's default `maxBuffer` is 1 MiB, and the repo's full file list crossed it on 2026-12-01: every
// `execFileSync('git', ['ls-files'], ...)` without a `maxBuffer` then threw `spawnSync git ENOBUFS` and turned the
// Doctrine gates red on PR #12039 (journey-touch.test.mjs lines 955 and 1356), as the roadmap reader did before #10966.
// This test holds the class: in a tooling file that names a git listing, every child_process call that runs git with a
// listing or with arguments it cannot see (a wrapper's `a`, a variable command) passes `maxBuffer`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LISTING = /['"`](ls-files|ls-tree|grep)['"`]/;
const CALL = /\b(execFileSync|spawnSync|execSync|execFile|spawn)\(\s*(?:(['"`])git\2|([A-Za-z_$][\w$]*)\s*,)/g;
// A call whose arguments are a literal list opening with a git subcommand that is not a listing can't overflow here.
const OTHER_SUBCOMMAND =
  /^\(\s*(?:['"`]git['"`]|[\w$]+)\s*,\s*\[\s*(?:['"`]-[cC]['"`]\s*,\s*[^,]+,\s*)*['"`](?!ls-files|ls-tree|grep|-)[\w-]+['"`]/;
// A call whose output is not read into memory (stdout inherited or ignored) holds no buffer.
const UNREAD = /stdio:\s*(?:'(?:inherit|ignore)'|\[\s*'\w+'\s*,\s*'(?:inherit|ignore)')/;

/** Each child_process call in `source` that can read a git listing with Node's 1 MiB default: `{ line, call }`. */
export function unbufferedListings(source) {
  if (!LISTING.test(source)) return [];
  const found = [];
  for (const m of source.matchAll(CALL)) {
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    // A call written inside a string (a fixture's source text) or a comment is not a call this file makes.
    const before = source.slice(lineStart, m.index);
    if ((before.match(/"/g) ?? []).length % 2 === 1 || /^\s*(\/\/|\*)/.test(before)) continue;
    const open = source.indexOf('(', m.index);
    let depth = 0;
    let end = open;
    for (; end < source.length; end++) {
      if (source[end] === '(') depth++;
      else if (source[end] === ')' && --depth === 0) break;
    }
    const call = source.slice(open, end + 1);
    if (/\bmaxBuffer\b/.test(call) || OTHER_SUBCOMMAND.test(call) || UNREAD.test(call)) continue;
    found.push({ line: source.slice(0, m.index).split('\n').length, call: call.replace(/\s+/g, ' ').slice(0, 120) });
  }
  return found;
}

test('a bare whole-repo listing is flagged; a buffered one, a non-listing call and a fixture string are not', () => {
  assert.equal(unbufferedListings("execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })").length, 1);
  assert.equal(unbufferedListings("spawnSync('git', ['-C', dir, 'ls-tree', '-r', sha], {})").length, 1);
  const wrapper = "const git = (...a) => execFileSync('git', a, { encoding: 'utf8' });\ngit('ls-files');";
  assert.deepEqual(
    unbufferedListings(wrapper).map((f) => f.line),
    [1],
    'a wrapper a listing goes through',
  );
  assert.equal(unbufferedListings("const out = (c, a) => execFileSync(c, a, {});\nout('git', ['ls-files']);").length, 1);
  assert.deepEqual(unbufferedListings("execFileSync('git', ['ls-files'], { maxBuffer: 256 * 1024 * 1024 })"), []);
  assert.deepEqual(unbufferedListings("execFileSync('git', ['rev-parse', 'HEAD']); x('ls-files')"), []);
  assert.deepEqual(unbufferedListings("// execFileSync('git', ['ls-files'], ...)"), [], 'a comment');
  assert.deepEqual(unbufferedListings(`ruleTest("execFileSync('git', ['ls-files', '--', '*.ts'])")`), []);
  assert.deepEqual(unbufferedListings("execFileSync('git', a, {})"), [], 'a file that lists nothing');
  assert.deepEqual(unbufferedListings("execFileSync('git', ['-c', 'a=b', 'revert', x]); g('ls-files')"), []);
  assert.deepEqual(unbufferedListings("spawnSync(cmd, args, { stdio: 'inherit' }); g('ls-files')"), [], 'output not read');
});

test('the old way fails: a git listing larger than its buffer throws ENOBUFS, and a buffer that fits reads it all', () => {
  const big = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const small = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 });
  assert.equal(small.error?.code, 'ENOBUFS', 'the same read with too small a buffer');
  assert.ok(big.length > 1024 && big.includes('AGENTS.md'));
});

test('every tooling file that lists the repo through git gives the listing a maxBuffer', () => {
  const files = execFileSync('git', ['ls-files', '-z', 'tooling/*.mjs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\0')
    .filter((f) => f && !f.includes('/fixtures/'));
  assert.ok(files.length > 100, 'the tooling scripts are listed');
  const bad = files.flatMap((f) => unbufferedListings(readFileSync(join(ROOT, f), 'utf8')).map((b) => `${f}:${b.line} ${b.call}`));
  assert.deepEqual(bad, [], 'add `maxBuffer: 256 * 1024 * 1024` to each: Node’s 1 MiB default is smaller than the repo’s file list');
});
