import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Hex } from 'viem';

/** Compiles one small contract of a test, with the compiler that `npm run contract:compile` uses. Gives the code that deploys it. */
export function compile(name: string, content: string): Hex {
  const places = ['AppData/Roaming/svm', '.svm', '.local/share/svm'].map((dir) => join(homedir(), dir, '0.8.28/solc-0.8.28'));
  const solc = process.env.SOLC ?? places.find(existsSync);
  if (solc === undefined) throw new Error('solc 0.8.28 is not on this machine; name it in SOLC');
  const input = {
    language: 'Solidity',
    sources: { t: { content } },
    settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
  };
  const output = JSON.parse(spawnSync(solc, ['--standard-json'], { input: JSON.stringify(input), encoding: 'utf8' }).stdout);
  const code = output.contracts?.t?.[name]?.evm.bytecode.object as string | undefined;
  if (!code) throw new Error(JSON.stringify(output.errors));
  return `0x${code}`;
}
