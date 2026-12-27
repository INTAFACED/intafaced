import { appendFileSync } from 'node:fs';
import { vi } from 'vitest';
vi.mock('@node-rs/argon2', async (original) => {
  const real = await original<Record<string, (...a: unknown[]) => Promise<unknown>>>();
  const timed =
    (name: string) =>
    async (...a: unknown[]) => {
      const t = performance.now();
      try {
        return await real[name]!(...a);
      } finally {
        appendFileSync(process.env.LAB_OUT!, `argon.${name}\t${performance.now() - t}\n`);
      }
    };
  return { ...real, hash: timed('hash'), verify: timed('verify') };
});
