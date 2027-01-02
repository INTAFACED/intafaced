import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

/** Compiles the contracts into `src/artifact.ts`. With `--check` it only says whether that file is up to date. */
const solc = createRequire(import.meta.url)('solc');
const path = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const CONTRACTS = [
  ['LinkVault', 'LINK_VAULT'],
  ['PayOnce', 'PAY_ONCE'],
  ['WalletCard', 'WALLET_CARD'],
  ['MoreCards', 'MORE_CARDS'],
  ['PayTogether', 'PAY_TOGETHER'],
];
/** Used by some of them, and never by itself. */
const SHARED = ['AnyDay'];

const input = {
  language: 'Solidity',
  sources: Object.fromEntries(
    [...CONTRACTS.map(([name]) => name), ...SHARED].map((name) => [
      `${name}.sol`,
      { content: readFileSync(path(`contracts/${name}.sol`), 'utf8').replaceAll('\r\n', '\n') },
    ]),
  ),
  settings: {
    evmVersion: 'paris',
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': Object.fromEntries(CONTRACTS.map(([name]) => [name, ['abi', 'evm.bytecode.object', 'evm.deployedBytecode']])) },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input)));
for (const problem of output.errors ?? []) console.error(problem.formattedMessage);
if ((output.errors ?? []).length > 0) process.exit(1);
const compiled = CONTRACTS.map(([name, constant]) => ({ name, constant, ...output.contracts[`${name}.sol`][name] }));
const text = `// Written by \`pnpm contract:build\` from contracts/*.sol with solc ${solc.version()}. Do not edit by hand.
${compiled
  .map(
    ({ constant, abi, evm }) => `export const ${constant}_ABI = ${JSON.stringify(abi)} as const;
export const ${constant}_BYTECODE = '0x${evm.bytecode.object}' as const;`,
  )
  .join('\n')}
`;
const target = path('src/artifact.ts');
const want = await prettier.format(text, { ...(await prettier.resolveConfig(target)), filepath: target });
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') === want) process.exit(0);
  console.error('src/artifact.ts is not what the contracts compile to: run `pnpm contract:build`');
  process.exit(1);
}
writeFileSync(target, want);
for (const { name, evm } of compiled) console.log(`${name}: ${evm.deployedBytecode.object.length / 2} bytes`);
