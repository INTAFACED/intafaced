import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVICE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS_DIR = join(SERVICE_ROOT, 'contracts');
export const OUT_DIR = join(CONTRACTS_DIR, 'out');

export const EXPECTED_SOLC = '0.8.28';

export const SETTINGS = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: 'paris',
  outputSelection: {
    '*': {
      '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'],
    },
  },
};

function sha256(value) {
  return `0x${createHash('sha256').update(value).digest('hex')}`;
}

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

export function computeSourceHash(sources, version = EXPECTED_SOLC, own = {}) {
  return sha256(
    JSON.stringify({
      solcVersion: version,
      settings: { optimizer: SETTINGS.optimizer, evmVersion: SETTINGS.evmVersion, ...own },
      sources: Object.fromEntries(
        Object.entries(sources)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, value]) => [key, sha256(value.content)]),
      ),
    }),
  );
}

export function artefactDrift(built, dir = OUT_DIR) {
  const onDisk = new Set(readdirSync(dir).filter((name) => name.endsWith('.json')));
  const drift = [];
  for (const [name, text] of built) {
    if (!onDisk.delete(name)) drift.push(`${name}: not committed`);
    else if (readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n') !== text)
      drift.push(`${name}: differs from the compiler's output`);
  }
  for (const name of onDisk) drift.push(`${name}: no source compiles to it`);
  return drift.sort();
}

export const SUITES = [
  {
    name: 'accounts',
    expect: 'compiles',
    sources: ['AccountFactory.sol', 'SessionKeyLib.sol', 'SmartAccount.sol', 'interfaces/IAccount.sol'],
  },
  {
    name: 'escrow',
    expect: 'compiles',
    sources: ['escrow/SovereignEscrow.sol', 'escrow/EscrowJudge.sol', 'escrow/MockERC20.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'passkey',
    expect: 'compiles',
    sources: ['passkey/P256.sol', 'passkey/PasskeyOwner.sol', 'interfaces/IAccount.sol'],
  },
  {
    name: 'launch',
    expect: 'compiles',
    sources: ['launch/SovereignToken.sol', 'launch/TokenFactory.sol'],
  },
  {
    name: 'amm',
    expect: 'compiles',
    sources: ['amm/ConstantProductPool.sol', 'amm/IERC20Minimal.sol', 'amm/PoolFactory.sol'],
  },
  {
    name: 'liquidity',
    expect: 'compiles',
    sources: ['liquidity/LiquidityPool.sol', 'liquidity/LiquidityFactory.sol', 'liquidity/LiquidityRouter.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'oracle',
    expect: 'compiles',
    sources: ['oracle/IPriceOracle.sol', 'oracle/FailClosedOracle.sol'],
  },
  {
    name: 'lending',
    expect: 'compiles',
    sources: [
      'lending/IsolatedLendingMarket.sol',
      'lending/test/LendingAdversary.sol',
      'oracle/IPriceOracle.sol',
      'amm/IERC20Minimal.sol',
      'test/MockERC20.sol',
    ],
  },
  {
    name: 'merchant',
    expect: 'compiles',
    sources: ['merchant/MerchantAccept.sol', 'amm/IERC20Minimal.sol', 'test/MockERC20.sol'],
  },
  {
    name: 'router',
    expect: 'compiles',
    sources: ['router/SovereignRouter.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'router-v2',
    expect: 'compiles',
    sources: ['router/SovereignRouterV2.sol', 'permit/SovereignPermit.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'vaults',
    expect: 'compiles',
    sources: [
      'vaults/CrewVault.sol',
      'vaults/LegacyVault.sol',
      'vaults/TreasuryYieldVault.sol',
      'trust/LaunchLpLock.sol',
      'trust/LaunchVesting.sol',
      'trust/DeployerReputation.sol',
      'amm/IERC20Minimal.sol',
      'test/MockERC20.sol',
    ],
  },
  {
    name: 'test-chain',
    expect: 'compiles',
    sources: ['test/TestToken.sol', 'test/TestPlainToken.sol', 'test/TestResetToken.sol', 'test/TestWrappedNative.sol'],
  },
  {
    name: 'privacy',
    expect: 'compiles',
    sources: ['privacy/StealthAnnouncer.sol'],
  },
  {
    name: 'venue',
    expect: 'compiles',
    sources: ['venue/SovereignVenue.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'venue-decimals-fixtures',
    expect: 'compiles',
    sources: ['test/MockERC20Dec.sol'],
  },
  {
    name: 'entrypoint',
    expect: 'compiles',
    sources: ['entrypoint/EntryPointGetUserOpHash.sol'],
  },
  {
    name: 'meme',
    expect: 'compiles',
    sources: ['launch/MemeLaunch.sol', 'trust/LaunchLpLock.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'attestations',
    expect: 'compiles',
    sources: ['attestations/RankAttestation.sol'],
  },
  {
    name: 'launchpad',
    expect: 'compiles',
    sources: ['launch/FairLaunch.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'recovery',
    expect: 'compiles',
    sources: ['recovery/UserElectedRecovery.sol', 'interfaces/IAccount.sol'],
  },
  {
    name: 'paymaster',
    expect: 'compiles',
    sources: ['paymaster/ScopedPaymaster.sol', 'interfaces/IPaymaster.sol', 'interfaces/IAccount.sol'],
  },
  {
    name: 'fee-relay',
    expect: 'compiles',
    sources: ['paymaster/FeeTokenRelay.sol', 'oracle/IPriceOracle.sol'],
  },
  {
    name: 'claim-link',
    expect: 'compiles',
    sources: ['escrow/ClaimLinkEscrow.sol'],
  },
  {
    name: 'test-bridge',
    expect: 'compiles',
    sources: ['test/TestBridgeToken.sol'],
  },
  {
    name: 'pq-account',
    expect: 'compiles',
    /**
     * External: J-wallet-27 — the person's own post-quantum account, the factory that makes one per wallet from that wallet's
     * signature, the SLH-DSA verifier they use, and the TEST stand-in for Hyperliquid's CoreWriter. Own suite so no other
     * suite's change stales this bytecode. Compiled as the verifier's own project compiles it, for this suite alone:
     * `cancun`, because it copies memory with `mcopy` (HyperEVM, where the account lives, runs Cancun), and through the IR,
     * without which its hashing runs out of stack.
     */
    settings: { evmVersion: 'cancun', viaIR: true },
    sources: ['pq/PqAccount.sol', 'pq/TestCoreWriter.sol', 'pq/slhdsa/SHA512.sol', 'pq/slhdsa/SLHDSA.sol'],
  },
  {
    name: 'rwa',
    expect: 'compiles',
    sources: ['rwa/RwaRegistry.sol'],
  },
  {
    name: 'card',
    expect: 'compiles',
    sources: ['card/CardPull.sol', 'interfaces/ICardPull.sol', 'amm/IERC20Minimal.sol'],
  },
  {
    name: 'nft',
    expect: 'compiles',
    sources: ['nft/SovereignNft.sol', 'nft/RoyaltyMarket.sol', 'amm/IERC20Minimal.sol'],
  },
];

export function suiteSettings(suite) {
  return { ...SETTINGS, ...suite.settings };
}

export function suiteSourceHash(suite, all = collectSources()) {
  return computeSourceHash(suiteSources(suite, all), EXPECTED_SOLC, suite.settings ?? {});
}

export function suiteSources(suite, all = collectSources()) {
  const missing = suite.sources.filter((key) => !(key in all));
  if (missing.length > 0) throw new Error(`suite "${suite.name}": missing source(s) ${missing.join(', ')}`);
  return Object.fromEntries([...suite.sources].sort().map((key) => [key, all[key]]));
}
