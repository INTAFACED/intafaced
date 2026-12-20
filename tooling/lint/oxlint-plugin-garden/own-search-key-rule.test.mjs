import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';

function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-search-key-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const OWN = 'apps/customer/src/features/pay/portal/Search.tsx';
const OTHER_KEY = 'apps/customer/src/features/trade/keys.ts';
const ENTRY = 'apps/customer/src/shared/search-entry.ts';

// Catches: four rooms each listened for the search key themselves, so a new search box had to be wired into every one and each kept rules of its own about dialogs and typing.
test('a room that listens for the search key itself is refused, whatever way it reads the key, and the one entry is not', { skip }, () => {
  const diagnostics = lint({
    [OWN]:
      "export const a = (event: KeyboardEvent) => event.metaKey && event.key.toLowerCase() === 'k';\n" +
      "export const b = ({ code }: KeyboardEvent) => 'KeyK' !== code;\n",
    [OTHER_KEY]: "export const undo = (e: KeyboardEvent, unit: string) => e.key === 'z' || unit === 'k';\n",
    [ENTRY]: "export const c = (e: KeyboardEvent) => e.key === 'k';\n",
    'apps/customer/src/shared/keys.test.ts': "export const d = (e: KeyboardEvent) => e.key === 'k';\n",
  });
  const { files } = countOf(diagnostics, 'garden/no-own-search-key');
  assert.deepEqual(files, { [OWN]: 2 });
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-own-search-key)')) assert.match(d.message, /useSearchBox/u);
});
