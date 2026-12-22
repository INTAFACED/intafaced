import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';

function undefinedNames(text) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-undefined-name-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    writeFileSync(join(dir, 'drive.mjs'), text);
    const { stdout } = spawnSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', 'drive.mjs'], { cwd: dir, encoding: 'utf8' });
    return JSON.parse(stdout)
      .diagnostics.filter((d) => d.code === 'eslint(no-undef)')
      .map((d) => d.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const press = `
export async function pressChord(client, chord) {
  const spec = parseChord(chord);
  await client.send('Input.dispatchKeyEvent', { key: spec.key });
  console.log(process.pid, document.title);
}
`;

// Catches: a clean-up that drops an import a script still uses. No type check reads a .mjs file, so it fails only when the line runs, as the nightly screen check did (#16235).
test('a script that calls a name nothing defines is refused, and the same script with its import passes', { skip }, () => {
  assert.deepEqual(undefinedNames(press), ["'parseChord' is not defined."]);
  assert.deepEqual(undefinedNames(`import { parseChord } from './cdp-client.mjs';\n${press}`), []);
});
