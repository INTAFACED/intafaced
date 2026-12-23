import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';
import { registrySource } from '../../packages/contracts/scripts/procedure-registry.mjs';

// The registry imports every record, so a record always looks used. Reading it here, in a tooling test that every pull
// request runs, refuses one whose call left its server.
export async function contractRecords() {
  for (const name of ['contracts', 'exchange-contract', 'ledger-client'])
    await registrySource(fileURLToPath(new URL(`../../packages/${name}`, import.meta.url)), 'RECORDS', './procedure.js');
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const own = /^@intafaced\/([a-z-]+)(?:\/(.+))?$/.exec(specifier);
      const source = own && new URL(`../../packages/${own[1]}/src/${own[2] ?? 'index'}.ts`, import.meta.url);
      return next(source && existsSync(fileURLToPath(source)) ? source.href : specifier, context);
    },
  });
  const tsx = register({ namespace: 'contract-records' });
  const load = (file) => tsx.import(new URL(`../../packages/contracts/src/${file}`, import.meta.url).href, import.meta.url);
  try {
    const { CONTRACT_PROCEDURES } = await load('procedure-registry.ts');
    const { procedureJsonSchema } = await load('procedure.ts');
    return { records: CONTRACT_PROCEDURES, procedureJsonSchema };
  } finally {
    await tsx.unregister();
    hooks.deregister();
  }
}
