import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEsbuild } from './fast-emit-ts.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

/** What refuses a record without a door. Nobody reads the registry it writes here, so nobody waits for Prettier to lay that out. */
async function registryReader() {
  const asItIs = 'export default { resolveConfig: async () => null, format: async (text) => text };';
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === 'prettier'
        ? { url: `data:text/javascript,${encodeURIComponent(asItIs)}`, shortCircuit: true }
        : next(specifier, context),
  });
  try {
    return (await import('../../packages/contracts/scripts/procedure-registry.mjs')).registrySource;
  } finally {
    hooks.deregister();
  }
}

/** Our own packages are read from their source, so nothing has to be built first. */
const ownSource = {
  name: 'own-source',
  setup(build) {
    build.onResolve({ filter: /^@intafaced\// }, ({ path }) => {
      const own = /^@intafaced\/([a-z-]+)(?:\/(.+))?$/.exec(path);
      const source = own && join(REPO, 'packages', own[1], 'src', `${own[2] ?? 'index'}.ts`);
      return source && existsSync(source) ? { path: source } : undefined;
    });
  },
};

// The registry imports every record, so a record always looks used. Reading it here, in a tooling test that every pull
// request runs, refuses one whose call left its server.
export async function contractRecords() {
  // One bundle: translating each of these hundreds of files by itself takes seconds.
  const bundle = resolveEsbuild(REPO).build({
    stdin: {
      contents: `export { CONTRACT_PROCEDURES } from './procedure-registry.ts';\nexport { procedureJsonSchema } from './procedure.ts';`,
      resolveDir: join(REPO, 'packages/contracts/src'),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    logLevel: 'warning',
    plugins: [ownSource],
  });
  // The bundler works in a process of its own meanwhile.
  const doors = (async () => {
    const registrySource = await registryReader();
    for (const name of ['contracts', 'exchange-contract', 'ledger-client'])
      await registrySource(join(REPO, 'packages', name), 'RECORDS', './procedure.js');
  })();
  const [{ outputFiles }] = await Promise.all([bundle, doors]);
  const dir = mkdtempSync(join(tmpdir(), 'contract-records-'));
  try {
    const file = join(dir, 'records.cjs');
    writeFileSync(file, outputFiles[0].contents);
    const { CONTRACT_PROCEDURES, procedureJsonSchema } = createRequire(import.meta.url)(file);
    return { records: CONTRACT_PROCEDURES, procedureJsonSchema };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
