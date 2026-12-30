import { readFileSync } from 'node:fs';
import { toFunctionSelector, type Abi } from 'viem';
import { expect, it } from 'vitest';
import { TOKEN_ABI } from '../src/network.js';

/** The code that `support/chain.ts` puts on the chain. */
const file = new URL('../../svc-protocol/contracts/out/TestToken.json', import.meta.url);

it('the test dollars of the app’s wallet have every function that we ask of them', () => {
  const { abi }: { abi: Abi } = JSON.parse(readFileSync(file, 'utf8'));
  const has = new Set(abi.flatMap((part) => (part.type === 'function' ? [toFunctionSelector(part)] : [])));
  for (const part of TOKEN_ABI)
    if (part.type === 'function') expect([part.name, has.has(toFunctionSelector(part))]).toEqual([part.name, true]);
});
