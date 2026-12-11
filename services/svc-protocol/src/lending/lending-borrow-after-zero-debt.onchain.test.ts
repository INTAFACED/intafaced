/**
 * Once every borrower has repaid (totalDebtShares back to 0) the borrow index stays where interest left it.
 * A fresh borrow must still mint `debt * WAD / borrowIndex` shares, so the new borrower owes what they took, not
 * borrowIndex/WAD times it. The forge twin is test/forge/LendingBorrowAfterZeroDebt.t.sol.
 * Needs anvil at PROTOCOL_RPC_URL (CI's test infra starts one); without it the suite fails, never skips.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Abi, Address } from 'viem';
import { loadArtifact } from '../chain/artifacts.js';

const WAD = 10n ** 18n;
const PRINCIPAL = 100n * WAD;
const MAX = 2n ** 256n - 1n;

const devChainMod = await import('../../scripts/dev-chain.js');
const chainUp = await devChainMod.devChainReachable();

describe('IsolatedLendingMarket: a borrow after all debt is repaid (#10332)', () => {
  type Suite = Awaited<ReturnType<typeof devChainMod.devSuiteClients>>;

  let a: Suite;
  let reporterB: Suite;
  let alice: Suite;
  let bob: Suite;
  let col: Address;
  let bor: Address;
  let oracle: Address;
  let market: Address;
  let tokenAbi: Abi;
  let oracleAbi: Abi;
  let marketAbi: Abi;

  async function send(who: Suite, address: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
    const hash = await who.walletClient.writeContract({
      address,
      abi,
      functionName,
      args,
      account: who.walletClient.account!,
      chain: who.walletClient.chain,
    });
    const receipt = await who.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${functionName} reverted (tx ${hash})`);
  }

  async function read(functionName: string, args: readonly unknown[] = []): Promise<bigint> {
    return (await a.publicClient.readContract({ address: market, abi: marketAbi, functionName, args })) as bigint;
  }

  async function deploy(art: { abi: Abi; bytecode: `0x${string}` }, args: readonly unknown[] = []): Promise<Address> {
    const hash = await a.walletClient.deployContract({
      abi: art.abi,
      bytecode: art.bytecode,
      args,
      account: a.walletClient.account!,
      chain: a.walletClient.chain,
    });
    return (await a.publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
  }

  async function reportOneToOne() {
    for (const asset of [col, bor]) {
      await send(a, oracle, oracleAbi, 'report', [asset, WAD]);
      await send(reporterB, oracle, oracleAbi, 'report', [asset, WAD]);
    }
  }

  async function borrowWithCollateral(who: Suite) {
    await send(a, col, tokenAbi, 'mint', [who.deployer, 1_000n * WAD]);
    await send(who, col, tokenAbi, 'approve', [market, MAX]);
    await send(who, market, marketAbi, 'depositCollateral', [1_000n * WAD]);
    await send(who, market, marketAbi, 'borrow', [PRINCIPAL]);
  }

  beforeAll(async () => {
    if (!chainUp) throw new Error('no dev chain at ' + devChainMod.devRpcUrl() + ': start anvil to run this suite');
    a = await devChainMod.devSuiteClients(import.meta.url);
    reporterB = await devChainMod.devSuiteClients(`${import.meta.url}#b`);
    alice = await devChainMod.devSuiteClients(`${import.meta.url}#alice`);
    bob = await devChainMod.devSuiteClients(`${import.meta.url}#bob`);

    const token = loadArtifact('MockERC20');
    tokenAbi = token.abi;
    col = await deploy(token);
    bor = await deploy(token);
    const oc = loadArtifact('FailClosedOracle');
    oracleAbi = oc.abi;
    oracle = await deploy(oc, [a.deployer, reporterB.deployer, 3600, 200]);
    const mk = loadArtifact('IsolatedLendingMarket');
    marketAbi = mk.abi;
    market = await deploy(mk, [
      {
        collateralToken: col,
        borrowToken: bor,
        oracle,
        collateralAssetForOracle: col,
        borrowAssetForOracle: bor,
        maxLtvBps: 7500,
        liquidationThresholdBps: 8500,
        liquidationBonusBps: 500,
        closeFactorBps: 5000,
        reserveFactorBps: 1000,
        baseRateBps: 5000,
        slope1Bps: 5000,
        slope2Bps: 0,
        kinkBps: 10_000,
      },
    ]);
    await reportOneToOne();

    await send(a, bor, tokenAbi, 'mint', [a.deployer, PRINCIPAL]);
    await send(a, bor, tokenAbi, 'approve', [market, MAX]);
    await send(a, market, marketAbi, 'supplyLiquidity', [PRINCIPAL]);
  });

  it('a fresh borrower owes the principal they took once all earlier debt was repaid with interest', async () => {
    await borrowWithCollateral(alice);

    await a.publicClient.request({ method: 'evm_increaseTime' as never, params: [365 * 24 * 3600] as never });
    await a.publicClient.request({ method: 'evm_mine' as never, params: [] as never });

    // Interest runs on the shared chain's clock, which other suites may have moved on: fund the repay from the debt
    // actually owed (twice it, so the next block's interest is covered), not from a fixed year's figure.
    await send(a, market, marketAbi, 'accrue', []);
    const aliceOwes = await read('debtOf', [alice.deployer]);
    expect(aliceOwes).toBeGreaterThan(PRINCIPAL);
    await send(a, bor, tokenAbi, 'mint', [alice.deployer, 2n * aliceOwes]);
    await send(alice, bor, tokenAbi, 'approve', [market, MAX]);
    await send(alice, market, marketAbi, 'repay', [MAX]);

    expect(await read('totalDebtShares')).toBe(0n);
    const index = await read('borrowIndex');
    expect(index).toBeGreaterThan(WAD);

    // The year's warp left both reports stale; the oracle refuses until they are fresh again.
    await reportOneToOne();
    await borrowWithCollateral(bob);

    const owed = await read('debtOf', [bob.deployer]);
    // Shares are ceiled, so the borrower owes at least the principal and at most one wei of rounding over it.
    expect(owed).toBeGreaterThanOrEqual(PRINCIPAL);
    expect(owed).toBeLessThanOrEqual(PRINCIPAL + 1n);
    expect(await read('debtSharesOf', [bob.deployer])).toBeLessThan(PRINCIPAL);
  });
});
