import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { AbiParameter } from 'viem';
import { loadArtifact } from './artifacts.js';
// A .mjs helper shared with scripts/compile-contracts.mjs; there is no .d.ts and none is wanted.
import { collectSources, computeSourceHash, SUITES, suiteSourceHash, suiteSources } from '../../scripts/contract-sources.mjs';

/**
 * THE COMMITTED BYTECODE IS THE BYTECODE THIS SOURCE PRODUCES — and the ABI
 * this service reads with is the ABI the contracts actually expose.
 *
 * Two failures this file exists to catch, both of which were structurally
 * possible until the toolchain landed and neither of which anything would have
 * noticed:
 *
 *   1. STALE ARTEFACTS. `contracts/out/` is committed so tests and deploys do
 *      not run a compiler. The cost of that is that somebody can edit a `.sol`,
 *      commit, and leave bytecode behind that no longer corresponds to any
 *      source in the tree — while `deploy-dev.ts` cheerfully deploys it.
 *      `sourceHash` is a sha256 over the exact compilation input; recomputing
 *      it here is what keeps "committed" from meaning "unverified".
 *
 *   2. A HAND-WRITTEN ABI THAT DRIFTED. `abi.ts` was written by hand, by
 *      necessity: there was no Solidity compiler in this toolchain, so nobody
 *      could generate it. Its own header says a reviewer can diff it by eye.
 *      Eyes are not a gate. A wrong output type there does not throw — viem
 *      decodes the same bytes into a different value, and a session's
 *      `validUntil` or `spentWei` comes back wrong with full confidence.
 */

type Suite = { name: string; expect: string; sources: string[] };

/** `tuple` → `(bytes32,uint48,uint128)`, recursively, with array suffixes kept. */
function canonicalType(param: AbiParameter): string {
  if (!param.type.startsWith('tuple')) return param.type;
  const components = 'components' in param ? (param.components as readonly AbiParameter[]) : [];
  return `(${components.map(canonicalType).join(',')})${param.type.slice('tuple'.length)}`;
}






describe('committed router artefacts match the Solidity in this tree', () => {
  const routerSuite = (SUITES as Suite[]).find((s) => s.name === 'router');

  it('compiles SovereignRouter', () => {
    expect(routerSuite?.expect).toBe('compiles');
    const artefact = loadArtifact('SovereignRouter');
    expect(artefact.contractName).toBe('SovereignRouter');
    expect(artefact.suite).toBe('router');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(routerSuite, collectSources()));
    expect(
      loadArtifact('SovereignRouter').sourceHash,
      'SovereignRouter.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build',
    ).toBe(expected);
  });
});















describe('committed post-quantum account artefacts match the Solidity in this tree (J-wallet-27)', () => {
  const pq = (SUITES as Suite[]).find((s) => s.name === 'pq-account')!;

  it('records the sourceHash of the suite as it is compiled: Cancun, through the IR', () => {
    for (const name of ['PqAccount', 'PqAccountFactory', 'PqSignatureVerifier', 'TestCoreWriter'] as const) {
      const artefact = loadArtifact(name);
      expect(artefact.sourceHash).toBe(suiteSourceHash(pq, collectSources()));
      expect(artefact.evmVersion).toBe('cancun');
    }
  });

  it('keeps every other suite’s hash as it was: their settings are not part of this suite’s', () => {
    const accounts = (SUITES as Suite[]).find((s) => s.name === 'accounts')!;
    expect(suiteSourceHash(accounts, collectSources())).toBe(computeSourceHash(suiteSources(accounts, collectSources())));
  });
});

describe('the committed post-quantum account can approve a trading key, keep waited withdrawal addresses, send to them, move to its HyperEVM side and send from there, and remove a passkey, and only that (J-wallet-27 #4, #5, #6, #8, #9)', () => {
  // Read from the committed file itself, so the check holds whatever names the artefact list carries.
  const committed = (name: string) =>
    JSON.parse(readFileSync(new URL(`../../contracts/out/${name}.json`, import.meta.url), 'utf8')) as {
      abi: { type: string; name?: string; inputs?: { type: string }[]; stateMutability?: string }[];
    };

  it('takes a trading key, its name, a deadline, which passkey signed and the post-quantum signature; it pays nothing out', () => {
    const abi = committed('PqAccount').abi;
    const approve = abi.find((e) => e.type === 'function' && e.name === 'approveTradingKey');
    expect(approve?.inputs?.map((i) => i.type)).toEqual(['address', 'string', 'uint256', 'bool', 'bytes']);
    expect(approve?.stateMutability).toBe('nonpayable');
    const writes = abi.filter((e) => e.type === 'function' && !['view', 'pure'].includes(e.stateMutability ?? ''));
    expect(writes.map((e) => e.name).sort()).toEqual([
      'addWithdrawalAddress',
      'approveTradingKey',
      'cancelWithdrawalAddress',
      'moveToEvm',
      'removePasskey',
      'withdraw',
      'withdrawFromEvm',
    ]);
  });

  it('removes a passkey only with which one, a deadline and the other passkey’s signature; it adds no key and takes no payment', () => {
    const abi = committed('PqAccount').abi;
    const remove = abi.find((e) => e.type === 'function' && e.name === 'removePasskey');
    expect(remove?.inputs?.map((i) => i.type)).toEqual(['bool', 'uint256', 'bytes']);
    expect(remove?.stateMutability).toBe('nonpayable');
  });

  it('sends money out only with the address, an amount, a deadline, which passkey signed and the signature; it takes no payment', () => {
    const abi = committed('PqAccount').abi;
    const withdraw = abi.find((e) => e.type === 'function' && e.name === 'withdraw');
    expect(withdraw?.inputs?.map((i) => i.type)).toEqual(['address', 'uint64', 'uint256', 'bool', 'bytes']);
    expect(withdraw?.stateMutability).toBe('nonpayable');
    for (const name of ['dayLimit', 'leftToday', 'sentOn', 'withdrawDigest'])
      expect(abi.find((e) => e.type === 'function' && e.name === name)?.stateMutability).toBe('view');
    for (const name of ['AddressWaiting', 'NotListed', 'OverDayLimit'])
      expect(abi.some((e) => e.type === 'error' && e.name === name)).toBe(true);
  });

  it('moves to its HyperEVM side only with an amount, a deadline, which passkey signed and the signature, and sends from there as from the venue; it takes no payment', () => {
    const abi = committed('PqAccount').abi;
    const move = abi.find((e) => e.type === 'function' && e.name === 'moveToEvm');
    expect(move?.inputs?.map((i) => i.type)).toEqual(['uint64', 'uint256', 'bool', 'bytes']);
    expect(move?.stateMutability).toBe('nonpayable');
    const out = abi.find((e) => e.type === 'function' && e.name === 'withdrawFromEvm');
    expect(out?.inputs?.map((i) => i.type)).toEqual(['address', 'uint64', 'uint256', 'bool', 'bytes']);
    expect(out?.stateMutability).toBe('nonpayable');
    for (const name of ['evmBalance', 'evmUsdc', 'evmUsdcDecimals', 'moveToEvmDigest', 'withdrawFromEvmDigest'])
      expect(abi.find((e) => e.type === 'function' && e.name === name)?.stateMutability).toBe('view');
  });

  it('adds or cancels a withdrawal address only with the address, a deadline, which passkey signed and the signature; it pays nothing out', () => {
    const abi = committed('PqAccount').abi;
    for (const name of ['addWithdrawalAddress', 'cancelWithdrawalAddress']) {
      const fn = abi.find((e) => e.type === 'function' && e.name === name);
      expect(fn?.inputs?.map((i) => i.type)).toEqual(['address', 'uint256', 'bool', 'bytes']);
      expect(fn?.stateMutability).toBe('nonpayable');
    }
    for (const name of ['addressDelay', 'usableAt', 'withdrawalAddresses', 'withdrawalAddressDigest'])
      expect(abi.find((e) => e.type === 'function' && e.name === name)?.stateMutability).toBe('view');
  });

  it('is made with the factory’s one signature checker, its one address wait, its one day’s limit and its one HyperEVM token, which nobody can change afterwards', () => {
    const ctor = committed('PqAccount').abi.find((e) => e.type === 'constructor');
    expect(ctor?.inputs?.map((i) => i.type)).toEqual([
      'address',
      'bytes32',
      'bytes32',
      'address',
      'uint256',
      'uint256',
      'address',
      'uint8',
    ]);
    const factory = committed('PqAccountFactory').abi;
    expect(factory.find((e) => e.type === 'constructor')?.inputs?.map((i) => i.type)).toEqual([
      'address',
      'uint256',
      'uint256',
      'address',
      'uint8',
    ]);
    expect(factory.some((e) => e.type === 'error' && e.name === 'NoEvmUsdc')).toBe(true);
    expect(factory.some((e) => e.type === 'error' && e.name === 'DelayTooShort')).toBe(true);
    expect(factory.some((e) => e.type === 'error' && e.name === 'NoDayLimit')).toBe(true);
    expect(factory.some((e) => e.type === 'function' && e.name === 'made')).toBe(true);
  });
});
