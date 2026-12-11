import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeSourceHash, EXPECTED_SOLC, SETTINGS } from '@intafaced/svc-protocol/scripts/contract-sources.mjs';

export { computeSourceHash, EXPECTED_SOLC, SETTINGS };

const SERVICE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CONTRACTS_DIR = join(SERVICE_ROOT, 'contracts');
export const OUT_DIR = join(CONTRACTS_DIR, 'out');

export function collectSources(dir = CONTRACTS_DIR) {
  const sources = {};
  for (const name of readdirSync(dir).sort()) {
    if (name === 'out') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      Object.assign(sources, collectSources(full));
      continue;
    }
    if (!name.endsWith('.sol')) continue;
    const key = relative(CONTRACTS_DIR, full).split('\\').join('/');
    sources[key] = { content: readFileSync(full, 'utf8').replace(/\r\n/g, '\n') };
  }
  return sources;
}

/**
 * One suite, and it is dev-only on purpose.
 *
 * If a second suite ever appears here, ask hard whether it belongs in this
 * service at all — svc-indexer READS chain state. It does not own contracts, and
 * the one `.sol` under `contracts/` is a log emitter for tests.
 */
export const SUITES = [
  {
    name: 'dev',
    expect: 'compiles',
    sources: ['dev/DevVenue.sol'],
  },
];

export function suiteSources(suite, all = collectSources(CONTRACTS_DIR)) {
  const missing = suite.sources.filter((key) => !(key in all));
  if (missing.length > 0) throw new Error(`suite "${suite.name}": missing source(s) ${missing.join(', ')}`);
  return Object.fromEntries([...suite.sources].sort().map((key) => [key, all[key]]));
}

export function assertSolcPinAgrees() {
  const declared = JSON.parse(readFileSync(join(SERVICE_ROOT, 'package.json'), 'utf8')).devDependencies?.solc;
  if (declared !== EXPECTED_SOLC) {
    throw new Error(
      `svc-indexer pins solc "${declared}" but the shared toolchain (svc-protocol/scripts/contract-sources.mjs) ` +
        `expects "${EXPECTED_SOLC}". Two compilers in one repo produce two bytecodes. Align the pins.`,
    );
  }
  return EXPECTED_SOLC;
}
