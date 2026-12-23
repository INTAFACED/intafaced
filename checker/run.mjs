// A vitest that stays open: reach(files) says which mistakes each test file touches, noticed(id, file) plants one and runs one file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { instrument, plan } from './plant.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
export async function open(root, { slow = 30_000, only, pool } = {}) {
  process.chdir(root);
  const req = createRequire(root + '/package.json');
  const { createVitest } = await import(pathToFileURL(req.resolve('vitest/node')).href);
  const vreq = createRequire(req.resolve('vitest/package.json'));
  const { parseAst } = await import(pathToFileURL(vreq.resolve('vite')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plant-'));
  const F = path.join(dir, 'mid'),
    R = path.join(dir, 'reach');
  fs.writeFileSync(F, 'NONE');
  fs.writeFileSync(R, '');
  process.env.PLANT_FILE = F;
  process.env.PLANT_REACH = R;
  const plugin = {
    name: 'plant',
    enforce: 'pre',
    transform(code, id) {
      const f = id.split('?')[0];
      if (!f.startsWith(root + '/src/') || !f.endsWith('.ts') || /\.(test|testkit|d)\.ts$|\/testkit\//.test(f)) return null;
      return { code: instrument(parseAst, path.relative(root, f), code, only), map: null };
    },
  };
  const base = (await import(pathToFileURL(root + '/vitest.config.ts').href).catch(() => ({ default: {} }))).default;
  const quiet = { onInit() {} };
  const v = await createVitest(
    'test',
    {
      root,
      watch: false,
      reporters: [quiet],
      fileParallelism: false,
      testTimeout: slow,
      hookTimeout: 60_000,
      retry: 0,
      bail: 1,
      setupFiles: [...[base.test?.setupFiles ?? []].flat(), here + '/setup.mjs'],
      coverage: { enabled: false },
      ...(pool ? { pool } : {}),
    },
    { plugins: [plugin], server: { fs: { strict: false } }, logLevel: 'error' },
  );
  const specs = new Map((await v.globTestSpecifications()).map((s) => [path.relative(root, s.moduleId), s]));
  const once = async (id, files) => {
    fs.writeFileSync(F, id);
    v.state.clearErrors?.();
    process.exitCode = 0;
    const res = await v.runTestSpecifications(files.map((f) => specs.get(f)).filter(Boolean), false);
    const mine = new Set(files.map((f) => path.join(root, f)));
    const mods = res.testModules.filter((m) => mine.has(m.moduleId));
    if (mods.length !== files.length) throw new Error(`ran ${mods.length} of ${files.length}`);
    const bad = mods.filter((m) => m.state() === 'failed');
    const why = bad.flatMap((m) => [
      ...m.errors().map((e) => e.message),
      ...[...m.children.allTests('failed')].map((t) => `${t.fullName}: ${t.result().errors?.[0]?.message ?? ''}`),
    ]);
    const empty = mods.filter((m) => m.state() === 'skipped').map((m) => path.relative(root, m.moduleId));
    return {
      failed: bad.length > 0 || res.unhandledErrors.length > 0,
      why: [...why, ...res.unhandledErrors.map((e) => String(e?.message ?? e))].map((x) => x.replace(/\s+/g, ' ').slice(0, 170)),
      empty,
      ran: mods.length,
    };
  };
  return {
    files: [...specs.keys()].sort(),
    close: () => v.close(),
    all: (rels) => rels.flatMap((rel) => plan(parseAst, rel, fs.readFileSync(path.join(root, rel), 'utf8'))),
    clean: (files) => once('NONE', files),
    noticed: (id, file) => once(id, [file]),
    async reach(files) {
      fs.writeFileSync(R, '');
      const r = await once('REACH', files);
      const by = new Map();
      for (const l of fs.readFileSync(R, 'utf8').split('\n').filter(Boolean)) {
        const { t, ids } = JSON.parse(l);
        by.set(path.relative(root, t), new Set(ids));
      }
      return { by, ...r };
    },
  };
}
