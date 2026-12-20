import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden(no-hand-file-url)';

function findings(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-file-url-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'unix', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => l.includes(RULE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const at = (out, file, line) => out.find((l) => l.startsWith(`${file}:${line}:`));

const LINT_RATCHET_BEFORE = [
  "const ROOT = new URL('../../', import.meta.url).pathname;",
  "export const ALLOWED = new URL('./keep.json', import.meta.url).pathname;",
  'export const run = () => ROOT;',
  'if (import.meta.url === `file://${process.argv[1]}`) process.exit(run());',
  'if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) run();',
  'export const self = new URL(import.meta.url).pathname;',
].join('\n');
const LINT_RATCHET_AFTER = [
  "import { fileURLToPath, pathToFileURL } from 'node:url';",
  "import { isEntry } from './is-entry.mjs';",
  "const ROOT = fileURLToPath(new URL('../../', import.meta.url));",
  "export const ALLOWED = fileURLToPath(new URL('./keep.json', import.meta.url));",
  'export const run = () => ROOT;',
  'if (isEntry(import.meta.url)) process.exit(run());',
  'export const self = pathToFileURL(ROOT).href;',
  "export const page = new URL('https://example.invalid/a').pathname;",
  'export const route = (req) => new URL(req.url, `http://${req.host}`).pathname;',
].join('\n');

// Catches: a new script that builds its main check from `file://` + argv[1], or a path from .pathname, which run on Linux CI and break only on Windows (#16310).
test('a file URL built from a path by hand, or a path read from .pathname, fails naming the node:url fix', { skip }, () => {
  const out = findings({ 'tooling/ci/before.mjs': LINT_RATCHET_BEFORE, 'tooling/ci/after.mjs': LINT_RATCHET_AFTER });
  for (const line of [1, 2, 6]) assert.match(at(out, 'tooling/ci/before.mjs', line) ?? '', /use fileURLToPath\(new URL/, out.join('\n'));
  for (const line of [4, 5])
    assert.match(
      at(out, 'tooling/ci/before.mjs', line) ?? '',
      /pathToFileURL\(path\)\.href .*isEntry\(import\.meta\.url\)/,
      out.join('\n'),
    );
  assert.deepEqual(
    out.filter((l) => l.startsWith('tooling/ci/after.mjs')),
    [],
  );
});
