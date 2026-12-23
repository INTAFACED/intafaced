import { describe, expect, it } from 'vitest';
import type { AbiParameter } from 'viem';
import { loadArtifact } from './artifacts.js';
import { accountFactoryAbi, erc20ReadAbi, smartAccountAbi, tokenFactoryAbi } from './abi.js';

function canonicalType(param: AbiParameter): string {
  if (!param.type.startsWith('tuple')) return param.type;
  const components = 'components' in param ? (param.components as readonly AbiParameter[]) : [];
  return `(${components.map(canonicalType).join(',')})${param.type.slice('tuple'.length)}`;
}

function signature(params: readonly AbiParameter[]): string {
  return params.map(canonicalType).join(',');
}

describe('the hand-written ABI agrees with the compiled one', () => {
  const compiled = {
    AccountFactory: loadArtifact('AccountFactory').abi,
    SmartAccount: loadArtifact('SmartAccount').abi,
    TokenFactory: loadArtifact('TokenFactory').abi,
    SovereignToken: loadArtifact('SovereignToken').abi,
  } as const;

  const cases = [
    { contract: 'AccountFactory' as const, handWritten: accountFactoryAbi },
    { contract: 'SmartAccount' as const, handWritten: smartAccountAbi },
    { contract: 'TokenFactory' as const, handWritten: tokenFactoryAbi },
    { contract: 'SovereignToken' as const, handWritten: erc20ReadAbi },
  ];

  for (const { contract, handWritten } of cases) {
    describe(contract, () => {
      for (const entry of handWritten) {
        it(`${entry.type} ${entry.name} matches the contract`, () => {
          const actual = compiled[contract].find((item) => item.type === entry.type && 'name' in item && item.name === entry.name);
          expect(actual, `${contract}.${entry.name} is not on the compiled ABI at all`).toBeDefined();
          if (!actual || !('inputs' in actual)) throw new Error('unreachable');

          expect(signature(actual.inputs), 'input types').toBe(signature(entry.inputs as readonly AbiParameter[]));

          if (entry.type === 'function') {
            if (!('outputs' in actual)) throw new Error('unreachable');
            expect(signature(actual.outputs), 'output types').toBe(signature(entry.outputs as readonly AbiParameter[]));
            expect(actual.stateMutability, 'stateMutability').toBe(entry.stateMutability);
          }

          if (entry.type === 'event') {
            const indexed = (params: readonly AbiParameter[]) => params.map((p) => ('indexed' in p ? Boolean(p.indexed) : false));
            expect(indexed(actual.inputs), 'indexed flags').toEqual(indexed(entry.inputs as readonly AbiParameter[]));
          }
        });
      }
    });
  }
});
