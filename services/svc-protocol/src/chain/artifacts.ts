import { readFileSync } from 'node:fs';
import type { Abi, Hex } from 'viem';

export type ArtifactName =
  | 'AccountFactory'
  | 'SmartAccount'
  | 'SessionKeyLib'
  | 'SovereignToken'
  | 'TokenFactory'
  | 'ConstantProductPool'
  | 'PoolFactory'
  | 'LiquidityPool'
  | 'LiquidityFactory'
  | 'LiquidityRouter'
  | 'FailClosedOracle'
  | 'IsolatedLendingMarket'
  | 'MerchantAccept'
  | 'SovereignRouter'
  | 'CrewVault'
  | 'LegacyVault'
  | 'LaunchLpLock'
  | 'LaunchVesting'
  | 'DeployerReputation'
  | 'TreasuryYieldVault'
  | 'StealthAnnouncer'
  | 'SovereignVenue'
  | 'SovereignEscrow'
  | 'EscrowJudge'
  | 'MockERC20'
  | 'MockERC20Dec'
  | 'LendingSameTxRoundTrip'
  | 'ReenteringBorrowToken'
  | 'PasskeyOwner'
  | 'PqAccount'
  | 'PqAccountFactory'
  | 'PqSignatureVerifier'
  | 'TestCoreWriter'
  | 'P256'
  | 'EntryPointGetUserOpHash'
  | 'SovereignNft'
  | 'RoyaltyMarket'
  | 'MemeLaunch'
  | 'RankAttestation'
  | 'FairLaunch'
  | 'UserElectedRecovery'
  | 'ScopedPaymaster'
  | 'FeeTokenRelay'
  | 'ClaimLinkEscrow'
  | 'TestToken'
  | 'TestPlainToken'
  | 'TestResetToken'
  | 'TestWrappedNative'
  | 'TestBridgeToken'
  | 'SovereignPermit'
  | 'SovereignRouterV2'
  | 'RwaRegistry'
  | 'CardPull';

export interface ContractArtifact {
  readonly contractName: string;
  readonly sourceName: string;
  readonly suite: string;
  readonly solcVersion: string;
  readonly evmVersion: string;
  readonly optimizer: { readonly enabled: boolean; readonly runs: number };
  readonly sourceHash: Hex;
  readonly abi: Abi;
  readonly bytecode: Hex;
  readonly deployedBytecode: Hex;
  readonly immutableReferences?: Readonly<Record<string, ReadonlyArray<{ start: number; length: number }>>>;
}

class MissingArtifactError extends Error {
  constructor(name: string, cause: unknown) {
    super(
      `No compiled artefact for ${name}. Run \`pnpm --filter @intafaced/svc-protocol contracts:build\`. ` +
        `Artefacts are committed under contracts/out/ so tests and deploys do not each run a compiler.`,
      { cause },
    );
    this.name = 'MissingArtifactError';
  }
}

export function loadArtifact(name: ArtifactName): ContractArtifact {
  const url = new URL(`../../contracts/out/${name}.json`, import.meta.url);
  try {
    return JSON.parse(readFileSync(url, 'utf8')) as ContractArtifact;
  } catch (err) {
    throw new MissingArtifactError(name, err);
  }
}

/**
 * External: IS THE CODE AT THIS ADDRESS THIS ARTEFACT? — the check that is wrong if you
 * write the obvious version.
 *
 * `runtime === artifact.deployedBytecode` IS FALSE FOR A CORRECT DEPLOYMENT
 *
 * Solidity `immutable` variables are not storage. The compiler emits ZERO
 * placeholders for them inside the runtime code and the constructor splices the
 * real values in, so the bytes on chain genuinely differ from the compiler's
 * `deployedBytecode` — by exactly the immutables and nothing else.
 *
 * `SovereignToken` has three (`decimals`, `totalSupply`, `initialHolder`), so a
 * byte-equality check rejects every legitimately launched token. This was
 * written the obvious way first and caught by deploying one and looking at the
 * diff: `12` where the artefact had `00` was `decimals = 18`.
 *
 * The failure mode of getting this wrong is not a broken feature, it is a
 * DISHONEST one — a "verified against the audited template" badge that is
 * permanently false would train everyone to ignore it, which is worse than not
 * having it.
 *
 * So the immutable ranges are masked on BOTH sides and everything else must
 * match byte for byte. What that still catches is the whole point: a factory
 * that deploys a different token, a template swapped after the fact, a proxy
 * where a real contract should be.
 */
export function deployedCodeMatches(artifact: ContractArtifact, runtime: string | null | undefined): boolean {
  if (!runtime || runtime === '0x') return false;

  const expected = artifact.deployedBytecode.slice(2).toLowerCase();
  const actual = runtime.slice(2).toLowerCase();
  if (expected.length !== actual.length) return false;

  const expectedBytes = Buffer.from(expected, 'hex');
  const actualBytes = Buffer.from(actual, 'hex');

  for (const ranges of Object.values(artifact.immutableReferences ?? {})) {
    for (const { start, length } of ranges) {
      expectedBytes.fill(0, start, start + length);
      actualBytes.fill(0, start, start + length);
    }
  }

  return expectedBytes.equals(actualBytes);
}
