import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

const PACKAGES = new URL('../../packages/', import.meta.url);

export async function contractRecords() {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const own = /^@intafaced\/([a-z-]+)(?:\/(.+))?$/.exec(specifier);
      const source = own && new URL(`${own[1]}/src/${own[2] ?? 'index'}.ts`, PACKAGES);
      return next(source && existsSync(fileURLToPath(source)) ? source.href : specifier, context);
    },
  });
  const tsx = register({ namespace: 'contract-records' });
  const load = (file) => tsx.import(new URL(`contracts/src/${file}`, PACKAGES).href, import.meta.url);
  try {
    const { CONTRACT_PROCEDURES } = await load('procedure-registry.ts');
    const { procedureJsonSchema } = await load('procedure.ts');
    return { records: CONTRACT_PROCEDURES, procedureJsonSchema };
  } finally {
    await tsx.unregister();
    hooks.deregister();
  }
}
