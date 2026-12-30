import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const app = resolve(process.cwd());
const { default: base } = await import(`${app}/vitest.config.ts`);
const one = process.env.FAULT ? JSON.parse(readFileSync(process.env.FAULT, 'utf8')) : null;
const plant = {
  name: 'plant', enforce: 'pre',
  transform(code, id) {
    if (process.env.DUMP && id.split('?')[0].endsWith('/laws-told.test.tsx')) {
      const at = "  if (process.env.TOLD === 'write') await writeAgain();\n";
      if (!code.includes(at)) throw new Error('no place to look');
      return { code: code.replace(at, () => `  (await import('node:fs')).writeFileSync(process.env.DUMP, JSON.stringify(Object.entries({ now, behind, opened, fallen, risen, before, later, laterBehind, calmly, empty, ...Object.fromEntries(partly.map((it, i) => ['part ' + i + ' ' + it.missing, it.seen])) }).flatMap(([state, seen]) => [...seen].map(([view, { lines }]) => [state, view, lines]))));\n${at}`), map: null };
    }
    if (!one || id.split('?')[0] !== `${app}/${one.file}`) return;
    const was = code.slice(one.a, one.b);
    if (was.slice(0, 400) !== one.from) throw new Error(`the code moved under ${one.id}`);
    const jsxText = (one.op === 'word' && !/^['"`]/.test(one.from));
    const H = 'globalThis.__HIT__ = 1';
    const to = one.op === 'guard' ? `${H};` : one.op === 'word' && one.to.startsWith('"') ? `{(${H}, ${one.to})}` : jsxText && one.op === 'word' ? `{(${H}, "")}${one.to}` : one.op === 'before' && /^(before|after)$/.test(one.to) ? one.to : `(${H}, ${one.to})`;
    return { code: code.slice(0, one.a) + to + code.slice(one.b), map: null };
  },
};
export default { ...base, root: app, plugins: [...(base.plugins ?? []), plant], cacheDir: process.env.VCACHE, test: { ...base.test, setupFiles: [...base.test.setupFiles, new URL('./hit.mjs', import.meta.url).pathname] } };
