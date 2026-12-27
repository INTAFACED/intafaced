// What stands in each file, by how much of it is left after shaking: written to mods.json. Throwaway.
import { writeFileSync } from 'node:fs';
import base from './vite.config';
export default async (env: never) => {
  const c = (await (typeof base === 'function' ? (base as (e: never) => unknown)(env) : base)) as { plugins: unknown[] };
  c.plugins.push({
    name: 'mods',
    generateBundle(_: unknown, bundle: Record<string, { type: string; modules?: Record<string, { renderedLength: number; code?: string | null }> }>) {
      const out: Record<string, [string, number][]> = {};
      for (const [name, one] of Object.entries(bundle)) if (one.type === 'chunk') out[name] = Object.entries(one.modules ?? {}).map(([id, m]) => [id.replace(/^.*?(node_modules\/\.pnpm\/|apps\/customer\/|packages\/)/, '$1'), m.renderedLength]);
      writeFileSync('mods.json', JSON.stringify(out));
    },
  });
  return c;
};
