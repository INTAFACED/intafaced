import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { AbiParameter } from 'viem';
import { loadArtifact } from './artifacts.js';
import { accountFactoryAbi, erc20ReadAbi, smartAccountAbi, tokenFactoryAbi } from './abi.js';
import { factoryAbi, poolAbi } from '../amm/abi.js';
import {
  artefactDrift,
  collectSources,
  computeSourceHash,
  SUITES,
  suiteSourceHash,
  suiteSources,
} from '../../scripts/contract-sources.mjs';

type Suite = { name: string; expect: string; sources: string[] };

function canonicalType(param: AbiParameter): string {
  if (!param.type.startsWith('tuple')) return param.type;
  const components = 'components' in param ? (param.components as readonly AbiParameter[]) : [];
  return `(${components.map(canonicalType).join(',')})${param.type.slice('tuple'.length)}`;
}

function signature(params: readonly AbiParameter[]): string {
  return params.map(canonicalType).join(',');
}

describe('committed artefacts match the Solidity in this tree', () => {
  const accounts = (SUITES as Suite[]).find((s) => s.name === 'accounts');

  it('has a compiled artefact for every contract svc-protocol deploys', () => {
    for (const name of ['AccountFactory', 'SmartAccount'] as const) {
      const artefact = loadArtifact(name);
      expect(artefact.contractName).toBe(name);
      expect(artefact.bytecode.length).toBeGreaterThan(2);
      expect(artefact.deployedBytecode.length).toBeGreaterThan(2);
      expect(artefact.bytecode).not.toContain('__$');
    }
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(accounts, collectSources()));
    for (const name of ['AccountFactory', 'SmartAccount', 'SessionKeyLib'] as const) {
      expect(loadArtifact(name).sourceHash, `${name}.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build`).toBe(
        expected,
      );
    }

    const written = (name: 'AccountFactory' | 'SmartAccount', change = {}) =>
      `${JSON.stringify({ ...loadArtifact(name), ...change }, null, 2)}\n`;
    const drift = artefactDrift(
      new Map([
        ['AccountFactory.json', written('AccountFactory')],
        ['SmartAccount.json', written('SmartAccount', { bytecode: '0x00' })],
        ['Unbuilt.json', '{}'],
      ]),
    );
    expect(drift).toContain("SmartAccount.json: differs from the compiler's output");
    expect(drift).toContain('Unbuilt.json: not committed');
    expect(drift).toContain('CardPull.json: no source compiles to it');
    expect(drift.filter((line: string) => line.startsWith('AccountFactory.json'))).toEqual([]);
  });

  it('pins the compiler and EVM version, because both change the deployed address', () => {
    const artefact = loadArtifact('AccountFactory');
    expect(artefact.solcVersion).toBe('0.8.28');
    expect(artefact.evmVersion).toBe('paris');
    expect(artefact.optimizer).toEqual({ enabled: true, runs: 200 });
  });
});

describe('committed launch artefacts match the Solidity in this tree', () => {
  const launch = (SUITES as Suite[]).find((s) => s.name === 'launch');

  it('has a compiled artefact for both launch contracts', () => {
    for (const name of ['SovereignToken', 'TokenFactory'] as const) {
      const artefact = loadArtifact(name);
      expect(artefact.contractName).toBe(name);
      expect(artefact.bytecode.length).toBeGreaterThan(2);
      expect(artefact.deployedBytecode.length).toBeGreaterThan(2);
      expect(artefact.bytecode).not.toContain('__$');
      expect(artefact.suite).toBe('launch');
    }
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(launch, collectSources()));
    for (const name of ['SovereignToken', 'TokenFactory'] as const) {
      expect(loadArtifact(name).sourceHash, `${name}.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build`).toBe(
        expected,
      );
    }
  });

  it('exposes no function that could inflate supply or confer control', () => {
    const names = loadArtifact('SovereignToken')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));

    for (const forbidden of ['mint', 'burn', 'owner', 'transferOwnership', 'renounceOwnership', 'pause', 'unpause', 'upgradeTo']) {
      expect(names, `SovereignToken must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    expect(names).toContain('totalSupply');
    expect(names).toContain('transfer');
  });
});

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

describe('committed AMM artefacts match the Solidity in this tree', () => {
  const amm = (SUITES as Suite[]).find((s) => s.name === 'amm');

  it('compiles ConstantProductPool + PoolFactory (no longer pinned broken)', () => {
    expect(amm?.expect).toBe('compiles');
    for (const name of ['ConstantProductPool', 'PoolFactory'] as const) {
      const artefact = loadArtifact(name);
      expect(artefact.contractName).toBe(name);
      expect(artefact.suite).toBe('amm');
      expect(artefact.bytecode.length).toBeGreaterThan(2);
      expect(artefact.bytecode).not.toContain('__$');
    }
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(amm, collectSources()));
    for (const name of ['ConstantProductPool', 'PoolFactory'] as const) {
      expect(loadArtifact(name).sourceHash, `${name}.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build`).toBe(
        expected,
      );
    }
  });

  it('hand-written pool/factory ABI entries match the compiled contracts', () => {
    const compiledPool = loadArtifact('ConstantProductPool').abi;
    const compiledFactory = loadArtifact('PoolFactory').abi;
    for (const entry of poolAbi) {
      const actual = compiledPool.find((item) => item.type === entry.type && 'name' in item && item.name === entry.name);
      expect(actual, `ConstantProductPool.${entry.name} missing`).toBeDefined();
      if (!actual || !('inputs' in actual) || !('outputs' in actual)) throw new Error('unreachable');
      expect(signature(actual.inputs)).toBe(signature(entry.inputs as readonly AbiParameter[]));
      expect(signature(actual.outputs)).toBe(signature(entry.outputs as readonly AbiParameter[]));
      expect(actual.stateMutability).toBe(entry.stateMutability);
    }
    for (const entry of factoryAbi) {
      const actual = compiledFactory.find((item) => item.type === entry.type && 'name' in item && item.name === entry.name);
      expect(actual, `PoolFactory.${entry.name} missing`).toBeDefined();
      if (!actual || !('inputs' in actual) || !('outputs' in actual)) throw new Error('unreachable');
      expect(signature(actual.inputs)).toBe(signature(entry.inputs as readonly AbiParameter[]));
      expect(signature(actual.outputs)).toBe(signature(entry.outputs as readonly AbiParameter[]));
      expect(actual.stateMutability).toBe(entry.stateMutability);
    }
  });
});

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

describe('committed vault artefacts match the Solidity in this tree', () => {
  const vaults = (SUITES as Suite[]).find((s) => s.name === 'vaults');
  const vaultNames = ['CrewVault', 'LegacyVault', 'LaunchLpLock', 'LaunchVesting', 'DeployerReputation', 'TreasuryYieldVault'] as const;

  it('compiles crew/legacy/trust/yield vaults', () => {
    expect(vaults?.expect).toBe('compiles');
    for (const name of vaultNames) {
      const artefact = loadArtifact(name);
      expect(artefact.contractName).toBe(name);
      expect(artefact.suite).toBe('vaults');
      expect(artefact.bytecode.length).toBeGreaterThan(2);
      expect(artefact.bytecode).not.toContain('__$');
    }
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(vaults, collectSources()));
    for (const name of vaultNames) {
      expect(loadArtifact(name).sourceHash, `${name}.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build`).toBe(
        expected,
      );
    }
  });
});

describe('committed privacy artefacts match the Solidity in this tree', () => {
  const privacy = (SUITES as Suite[]).find((s) => s.name === 'privacy');

  it('compiles StealthAnnouncer', () => {
    expect(privacy?.expect).toBe('compiles');
    const artefact = loadArtifact('StealthAnnouncer');
    expect(artefact.contractName).toBe('StealthAnnouncer');
    expect(artefact.suite).toBe('privacy');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(privacy, collectSources()));
    expect(loadArtifact('StealthAnnouncer').sourceHash).toBe(expected);
  });
});

describe('committed venue artefacts match the Solidity in this tree', () => {
  const venue = (SUITES as Suite[]).find((s) => s.name === 'venue');

  it('compiles SovereignVenue (not a DevVenue fixture)', () => {
    expect(venue?.expect).toBe('compiles');
    const artefact = loadArtifact('SovereignVenue');
    expect(artefact.contractName).toBe('SovereignVenue');
    expect(artefact.suite).toBe('venue');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(venue, collectSources()));
    expect(loadArtifact('SovereignVenue').sourceHash).toBe(expected);
  });
});

describe('committed entrypoint artefacts match the Solidity in this tree', () => {
  const entrypoint = (SUITES as Suite[]).find((s) => s.name === 'entrypoint');

  it('compiles EntryPointGetUserOpHash', () => {
    expect(entrypoint?.expect).toBe('compiles');
    const artefact = loadArtifact('EntryPointGetUserOpHash');
    expect(artefact.contractName).toBe('EntryPointGetUserOpHash');
    expect(artefact.suite).toBe('entrypoint');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(entrypoint, collectSources()));
    expect(loadArtifact('EntryPointGetUserOpHash').sourceHash).toBe(expected);
  });
});

describe('committed paymaster artefacts match the Solidity in this tree', () => {
  const paymaster = (SUITES as Suite[]).find((s) => s.name === 'paymaster');

  it('compiles ScopedPaymaster before nft (nft stays last)', () => {
    const names = (SUITES as Suite[]).map((s) => s.name);
    expect(names.indexOf('paymaster')).toBeGreaterThan(-1);
    expect(names.indexOf('paymaster')).toBeLessThan(names.lastIndexOf('nft'));
    expect(paymaster?.expect).toBe('compiles');
    const artefact = loadArtifact('ScopedPaymaster');
    expect(artefact.contractName).toBe('ScopedPaymaster');
    expect(artefact.suite).toBe('paymaster');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(paymaster, collectSources()));
    expect(loadArtifact('ScopedPaymaster').sourceHash).toBe(expected);
  });

  it('exposes operator policy + float withdraw, not a user-fund pause', () => {
    const names = loadArtifact('ScopedPaymaster')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['pause', 'upgradeTo', 'upgradeToAndCall', 'execute']) {
      expect(names, `ScopedPaymaster must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    for (const required of ['validatePaymasterUserOp', 'setAllowlisted', 'withdrawFloat']) {
      expect(names).toContain(required);
    }
  });
});

describe('committed fee relay artefacts match the Solidity in this tree (RC-dex-protocol-02)', () => {
  const feeRelay = (SUITES as Suite[]).find((s) => s.name === 'fee-relay');

  it('compiles FeeTokenRelay in its own suite', () => {
    expect(feeRelay?.expect).toBe('compiles');
    const artefact = loadArtifact('FeeTokenRelay');
    expect(artefact.contractName).toBe('FeeTokenRelay');
    expect(artefact.suite).toBe('fee-relay');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    expect(loadArtifact('FeeTokenRelay').sourceHash).toBe(computeSourceHash(suiteSources(feeRelay, collectSources())));
  });

  it('exposes the allowlist and the swap, and no path for the operator to move a person’s tokens', () => {
    const names = loadArtifact('FeeTokenRelay')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['pause', 'withdraw', 'sweep', 'execute', 'upgradeTo', 'transferFrom'])
      expect(names, `FeeTokenRelay must not expose ${forbidden}()`).not.toContain(forbidden);
    for (const required of ['setFeeToken', 'quoteCharge', 'swap', 'markupBps', 'feeTokens', 'nonces']) expect(names).toContain(required);
  });
});

describe('committed RWA artefacts match the Solidity in this tree', () => {
  const rwa = (SUITES as Suite[]).find((s) => s.name === 'rwa');

  it('compiles RwaRegistry before nft (nft stays last)', () => {
    const names = (SUITES as Suite[]).map((s) => s.name);
    expect(names.indexOf('rwa')).toBeGreaterThan(-1);
    expect(names.indexOf('rwa')).toBeLessThan(names.lastIndexOf('nft'));
    expect(rwa?.expect).toBe('compiles');
    const artefact = loadArtifact('RwaRegistry');
    expect(artefact.contractName).toBe('RwaRegistry');
    expect(artefact.suite).toBe('rwa');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(rwa, collectSources()));
    expect(loadArtifact('RwaRegistry').sourceHash).toBe(expected);
  });

  it('exposes register/unlist, not an admin licence switch', () => {
    const names = loadArtifact('RwaRegistry')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['pause', 'upgradeTo', 'upgradeToAndCall', 'setLicence', 'setAdmin']) {
      expect(names, `RwaRegistry must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    for (const required of ['register', 'unlist']) {
      expect(names).toContain(required);
    }
  });
});

describe('committed card-pull artefacts match the Solidity in this tree', () => {
  const card = (SUITES as Suite[]).find((s) => s.name === 'card');

  it('compiles CardPull before nft (nft stays last)', () => {
    const names = (SUITES as Suite[]).map((s) => s.name);
    expect(names.indexOf('card')).toBeGreaterThan(-1);
    expect(names.indexOf('card')).toBeLessThan(names.lastIndexOf('nft'));
    expect(card?.expect).toBe('compiles');
    const artefact = loadArtifact('CardPull');
    expect(artefact.contractName).toBe('CardPull');
    expect(artefact.suite).toBe('card');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(card, collectSources()));
    expect(loadArtifact('CardPull').sourceHash).toBe(expected);
  });

  it('exposes pullExact/kill, not a pause or issuer mint', () => {
    const names = loadArtifact('CardPull')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['pause', 'upgradeTo', 'upgradeToAndCall', 'mint']) {
      expect(names, `CardPull must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    for (const required of ['pullExact', 'kill', 'setSettlement']) {
      expect(names).toContain(required);
    }
  });
});

describe('committed NFT artefacts match the Solidity in this tree', () => {
  const nft = (SUITES as Suite[]).find((s) => s.name === 'nft');

  it('compiles SovereignNft + RoyaltyMarket (enforced royalty, not signalling-only)', () => {
    expect(nft?.expect).toBe('compiles');
    expect(nft?.sources).toEqual(['nft/SovereignNft.sol', 'nft/RoyaltyMarket.sol', 'amm/IERC20Minimal.sol']);
    for (const name of ['SovereignNft', 'RoyaltyMarket'] as const) {
      const artefact = loadArtifact(name);
      expect(artefact.contractName).toBe(name);
      expect(artefact.suite).toBe('nft');
      expect(artefact.bytecode.length).toBeGreaterThan(2);
      expect(artefact.bytecode).not.toContain('__$');
    }
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(nft, collectSources()));
    for (const name of ['SovereignNft', 'RoyaltyMarket'] as const) {
      expect(loadArtifact(name).sourceHash, `${name}.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build`).toBe(
        expected,
      );
    }
  });
});

describe('committed meme artefacts match the Solidity in this tree', () => {
  const meme = (SUITES as Suite[]).find((s) => s.name === 'meme');

  it('compiles MemeLaunch without retagging the vaults LaunchLpLock artefact', () => {
    expect(meme?.expect).toBe('compiles');
    const artefact = loadArtifact('MemeLaunch');
    expect(artefact.contractName).toBe('MemeLaunch');
    expect(artefact.suite).toBe('meme');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
    expect(loadArtifact('LaunchLpLock').suite).toBe('vaults');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(meme, collectSources()));
    expect(
      loadArtifact('MemeLaunch').sourceHash,
      'MemeLaunch.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build',
    ).toBe(expected);
  });

  it('exposes no owner, fee, or platform surface', () => {
    const names = loadArtifact('MemeLaunch')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['owner', 'setFee', 'feeTo', 'setOwner', 'withdraw', 'pause']) {
      expect(names, `MemeLaunch must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    expect(names).toContain('launch');
    expect(names).toContain('tokenFactory');
    expect(names).toContain('poolFactory');
  });
});

describe('committed attestation artefacts match the Solidity in this tree', () => {
  const attestations = (SUITES as Suite[]).find((s) => s.name === 'attestations');

  it('compiles RankAttestation', () => {
    expect(attestations?.expect).toBe('compiles');
    const artefact = loadArtifact('RankAttestation');
    expect(artefact.contractName).toBe('RankAttestation');
    expect(artefact.suite).toBe('attestations');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(attestations, collectSources()));
    expect(
      loadArtifact('RankAttestation').sourceHash,
      'RankAttestation.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build',
    ).toBe(expected);
  });
});

describe('committed launchpad artefacts match the Solidity in this tree', () => {
  const launchpad = (SUITES as Suite[]).find((s) => s.name === 'launchpad');

  it('compiles FairLaunch in its own suite (TokenFactory artefact untouched)', () => {
    expect(launchpad?.expect).toBe('compiles');
    const artefact = loadArtifact('FairLaunch');
    expect(artefact.contractName).toBe('FairLaunch');
    expect(artefact.suite).toBe('launchpad');
    expect(artefact.sourceName).toBe('launch/FairLaunch.sol');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
    expect(loadArtifact('TokenFactory').suite).toBe('launch');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(launchpad, collectSources()));
    expect(
      loadArtifact('FairLaunch').sourceHash,
      'FairLaunch.json is stale. Run: pnpm --filter @intafaced/svc-protocol contracts:build',
    ).toBe(expected);
  });

  it('exposes no pause, whitelist, fee, revoke, or admin unlock', () => {
    const names = loadArtifact('FairLaunch')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));

    for (const forbidden of ['pause', 'unpause', 'owner', 'transferOwnership', 'revoke', 'unlock', 'setWhitelist', 'whitelist']) {
      expect(names, `FairLaunch must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    expect(names).toContain('contribute');
    expect(names).toContain('finalize');
    expect(names).toContain('claim');
    expect(names).toContain('refund');
  });
});

describe('committed recovery artefacts match the Solidity in this tree', () => {
  const recovery = (SUITES as Suite[]).find((s) => s.name === 'recovery');

  it('compiles UserElectedRecovery', () => {
    expect(recovery?.expect).toBe('compiles');
    const artefact = loadArtifact('UserElectedRecovery');
    expect(artefact.contractName).toBe('UserElectedRecovery');
    expect(artefact.suite).toBe('recovery');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
    expect(artefact.bytecode).not.toContain('__$');
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    const expected = computeSourceHash(suiteSources(recovery, collectSources()));
    expect(loadArtifact('UserElectedRecovery').sourceHash).toBe(expected);
  });

  it('exposes user-elected guardian recovery and no platform admin', () => {
    const names = loadArtifact('UserElectedRecovery')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));

    for (const forbidden of ['pause', 'setAdmin', 'upgradeTo', 'upgradeToAndCall']) {
      expect(names, `UserElectedRecovery must not expose ${forbidden}()`).not.toContain(forbidden);
    }
    for (const required of ['addGuardian', 'removeGuardian', 'setThreshold', 'proposeRecovery', 'cancelRecovery', 'executeRecovery']) {
      expect(names).toContain(required);
    }
  });
});

describe('committed claim-link escrow artefacts match the Solidity in this tree (D-swap-12)', () => {
  const claimLink = (SUITES as Suite[]).find((s) => s.name === 'claim-link');

  it('compiles ClaimLinkEscrow in its own suite', () => {
    expect(claimLink?.expect).toBe('compiles');
    const artefact = loadArtifact('ClaimLinkEscrow');
    expect(artefact.contractName).toBe('ClaimLinkEscrow');
    expect(artefact.suite).toBe('claim-link');
    expect(artefact.bytecode.length).toBeGreaterThan(2);
  });

  it('records a sourceHash that still matches the .sol files on disk', () => {
    expect(loadArtifact('ClaimLinkEscrow').sourceHash).toBe(computeSourceHash(suiteSources(claimLink, collectSources())));
  });

  it('has create, claim and clawback, and no owner, admin or sweep path to locked tokens', () => {
    const names = loadArtifact('ClaimLinkEscrow')
      .abi.filter((entry) => entry.type === 'function')
      .map((entry) => ('name' in entry ? entry.name : ''));
    for (const forbidden of ['owner', 'pause', 'withdraw', 'sweep', 'execute', 'upgradeTo', 'transferOwnership', 'setExpiry'])
      expect(names, `ClaimLinkEscrow must not expose ${forbidden}()`).not.toContain(forbidden);
    for (const required of ['create', 'claim', 'clawback', 'links', 'openAmount', 'minExpirySeconds', 'maxExpirySeconds'])
      expect(names).toContain(required);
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
