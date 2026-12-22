import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('a type error fails the check every time, in the file that has it and in the ones that use it', (t) => {
  const pkg = mkdtempSync(join(tmpdir(), 'tsc-wrapper-'));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  const write = (name, text) => writeFileSync(join(pkg, name), text);
  write('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, module: 'nodenext' }, include: ['src'] }));
  write('src/a.ts', 'export const a: number = 1;\n');
  write('src/b.ts', "import { a } from './a.js';\nexport const b: number = a + 1;\n");
  const check = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL('./tsc.mjs', import.meta.url)), '--noEmit'], { cwd: pkg, encoding: 'utf8' });
  assert.equal(check().status, 0);
  write('src/a.ts', "export const a: string = 'one';\n");
  for (const round of [1, 2]) {
    const bad = check();
    assert.notEqual(bad.status, 0, `round ${round}`);
    assert.match(bad.stdout, /src\/b\.ts\(2,14\): error TS2322/, `round ${round}`);
  }
});
