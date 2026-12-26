import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Compiles the contracts with solc 0.8.28 and writes the artifacts. The service checks the chain against PayoutDesk's. */
const root = fileURLToPath(new URL('..', import.meta.url));
const solc =
  process.env.SOLC ??
  [
    join(homedir(), 'AppData/Roaming/svm/0.8.28/solc-0.8.28'),
    join(homedir(), '.svm/0.8.28/solc-0.8.28'),
    join(homedir(), '.local/share/svm/0.8.28/solc-0.8.28'),
  ].find(existsSync);
if (!solc) throw new Error('solc 0.8.28 is not on this machine; name it in SOLC');

const check = process.argv.includes('--check');
for (const name of ['PayoutDesk', 'ListCheck', 'BlockHashes', 'PaidCheck', 'SentCheck']) {
  const content = readFileSync(join(root, `contracts/${name}.sol`), 'utf8').replace(/\r\n/g, '\n');
  const file = `${name}.sol`;
  const input = {
    language: 'Solidity',
    sources: { [file]: { content } },
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 1_000_000 },
      // No hash of the metadata at the end, so the same source gives the same code everywhere.
      metadata: { appendCBOR: false, bytecodeHash: 'none' },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
  const run = spawnSync(solc, ['--standard-json'], { input: JSON.stringify(input), encoding: 'utf8' });
  const output = JSON.parse(run.stdout);
  const errors = output.errors ?? [];
  for (const e of errors) console.error(e.formattedMessage);
  if (errors.length > 0) process.exit(1);
  const { evm } = output.contracts[file][name];
  const artifact = {
    compiler: 'solc 0.8.28, cancun, optimizer 1000000 runs',
    sourceHash: createHash('sha256').update(content).digest('hex'),
    creationCode: `0x${evm.bytecode.object}`,
    runtimeCode: `0x${evm.deployedBytecode.object}`,
  };
  const text = `${JSON.stringify(artifact, null, 2)}\n`;
  const target = join(root, `contracts/${name}.json`);
  if (!check) writeFileSync(target, text);
  else if (readFileSync(target, 'utf8') !== text) throw new Error(`contracts/${name}.json is not what the source compiles to`);
  console.log(`${name}: ${evm.deployedBytecode.object.length / 2} bytes`);
}
