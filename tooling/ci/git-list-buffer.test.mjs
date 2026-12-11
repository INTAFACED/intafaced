import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LISTING = /['"`](ls-files|ls-tree|grep)['"`]/;
const CALL = /\b(execFileSync|spawnSync|execSync|execFile|spawn)\(\s*(?:(['"`])git\2|([A-Za-z_$][\w$]*)\s*,)/g;
const OTHER_SUBCOMMAND =
  /^\(\s*(?:['"`]git['"`]|[\w$]+)\s*,\s*\[\s*(?:['"`]-[cC]['"`]\s*,\s*[^,]+,\s*)*['"`](?!ls-files|ls-tree|grep|-)[\w-]+['"`]/;
const UNREAD = /stdio:\s*(?:'(?:inherit|ignore)'|\[\s*'\w+'\s*,\s*'(?:inherit|ignore)')/;

export function unbufferedListings(source) {
  if (!LISTING.test(source)) return [];
  const found = [];
  for (const m of source.matchAll(CALL)) {
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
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

test('every tooling file that lists the repo through git gives the listing a maxBuffer', () => {
  const files = execFileSync('git', ['ls-files', '-z', 'tooling/*.mjs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\0')
    .filter((f) => f && !f.includes('/fixtures/'));
  assert.ok(files.length > 100, 'the tooling scripts are listed');
  const bad = files.flatMap((f) => unbufferedListings(readFileSync(join(ROOT, f), 'utf8')).map((b) => `${f}:${b.line} ${b.call}`));
  assert.deepEqual(bad, [], 'add `maxBuffer: 256 * 1024 * 1024` to each: Node’s 1 MiB default is smaller than the repo’s file list');
});
