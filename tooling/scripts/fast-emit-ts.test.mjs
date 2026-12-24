import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fastEmitProjects, resolveEsbuild } from './fast-emit-ts.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('fastEmitProjects transpiles TS, copies JSON assets, skips tests, and supports incremental single-file emit', async () => {
  assert.ok(resolveEsbuild(REPO), 'esbuild resolves through workspace tsx');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-emit-ts-'));
  try {
    fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(tmp, 'node_modules'));
    fs.writeFileSync(path.join(tmp, 'package.json'), fs.readFileSync(path.join(REPO, 'package.json')));
    const src = path.join(tmp, 'services', 'svc-demo', 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'services', 'svc-demo', 'tsconfig.json'), JSON.stringify({ compilerOptions: {} }));
    fs.writeFileSync(
      path.join(src, 'index.ts'),
      'import type { Thing } from "./types.js";\nimport { value } from "./helper.js";\nexport const out: Thing = { value };\n',
    );
    fs.writeFileSync(path.join(src, 'types.ts'), 'export interface Thing { readonly value: number; }\n');
    fs.writeFileSync(path.join(src, 'helper.ts'), 'export const value: number = 42;\n');
    fs.writeFileSync(path.join(src, 'helper.test.ts'), 'throw new Error("must not be emitted");\n');
    fs.writeFileSync(path.join(src, 'data.json'), '{"ok":true}\n');

    const ok = await fastEmitProjects(tmp, ['services/svc-demo']);
    assert.equal(ok, true);
    const dist = path.join(tmp, 'services', 'svc-demo', 'dist');
    assert.equal(fs.existsSync(path.join(dist, 'index.js')), true);
    assert.equal(fs.existsSync(path.join(dist, 'helper.test.js')), false);
    assert.equal(fs.readFileSync(path.join(dist, 'data.json'), 'utf8'), '{"ok":true}\n');
    const mod = await import(`${pathToFileURL(path.join(dist, 'index.js')).href}?t=1`);
    assert.deepEqual(mod.out, { value: 42 });

    // Incremental single-file emit updates only helper.js
    fs.writeFileSync(path.join(src, 'helper.ts'), 'export const value: number = 99;\n');
    const incOk = await fastEmitProjects(tmp, ['services/svc-demo'], {
      changedFiles: ['services/svc-demo/src/helper.ts'],
    });
    assert.equal(incOk, true);
    const helperMod = await import(`${pathToFileURL(path.join(dist, 'helper.js')).href}?t=2`);
    assert.equal(helperMod.value, 99);

    // Deleted file gets pruned on full emit while keeping .d.ts intact
    fs.writeFileSync(path.join(dist, 'index.d.ts'), 'export declare const out: unknown;\n');
    fs.writeFileSync(path.join(dist, 'stale.js'), 'export {};\n');
    await fastEmitProjects(tmp, ['services/svc-demo']);
    assert.equal(fs.existsSync(path.join(dist, 'stale.js')), false);
    assert.equal(fs.existsSync(path.join(dist, 'index.d.ts')), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('fastEmitProjects returns false when esbuild is unavailable in a bare repo', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-emit-bare-'));
  try {
    assert.equal(await fastEmitProjects(tmp, ['services/svc-demo']), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
