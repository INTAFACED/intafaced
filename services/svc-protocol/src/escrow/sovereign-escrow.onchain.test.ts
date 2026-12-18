import { beforeAll, describe, expect, it } from 'vitest';
import { getAddress, type Abi, type Address, type Hex } from 'viem';
import type { ProtocolEscrowBuildInput } from '@intafaced/contracts';
import { loadArtifact } from '../chain/artifacts.js';
import { buildEscrowCall, escrowStatus, orderRefOf, readDeal, type EscrowSetting } from './sovereign.js';

const devChainMod = await (async () => {
  try {
    return await import('../../scripts/dev-chain.js');
  } catch {
    return null;
  }
})();

const chainUp = devChainMod ? await devChainMod.devChainReachable() : false;
const describeOnChain = !devChainMod || (!chainUp && !devChainMod.devChainRequired()) ? describe.skip : describe;

describeOnChain('SovereignEscrow on chain, through the calls the app builds (S-A3, J-p2p-21)', () => {
  if (!devChainMod) return;

  type Clients = Awaited<ReturnType<typeof devChainMod.devSuiteClients>>;
  let seller: Clients;
  let buyer: Clients;
  let judges: Clients[];
  let token: Address;
  let tokenAbi: Abi;
  let setting: EscrowSetting;
  const amount = 1_000_000_000_000_000_000n;
  const WINDOW_SHORT_ON_THE_SHARED_CHAIN = 30;
  const ORDER = '7C41e9a2-0000-4000-8000-000000000001';

  const deploy = async (name: 'MockERC20' | 'SovereignEscrow' | 'EscrowJudge', args: unknown[] = []) => {
    const { abi, bytecode } = loadArtifact(name);
    const { walletClient, publicClient } = seller;
    const hash = await walletClient.deployContract({ abi, bytecode, args, account: walletClient.account!, chain: walletClient.chain });
    return { abi, address: (await publicClient.waitForTransactionReceipt({ hash })).contractAddress! };
  };

  beforeAll(async () => {
    if (!chainUp && devChainMod.devChainRequired()) {
      throw new Error('REQUIRE_EVM_CHAIN=1 but no RPC at ' + devChainMod.devRpcUrl());
    }
    seller = await devChainMod.devSuiteClients(import.meta.url);
    buyer = await devChainMod.devSuiteClients(`${import.meta.url}#buyer`);
    ({ address: token, abi: tokenAbi } = await deploy('MockERC20'));
    judges = [
      await devChainMod.devSuiteClients(`${import.meta.url}#judge-a`),
      await devChainMod.devSuiteClients(`${import.meta.url}#judge-b`),
    ];
    const escrow = (await deploy('SovereignEscrow')).address;
    const judge = (await deploy('EscrowJudge', [escrow, judges.map((j) => j.deployer)])).address;
    setting = { chainId: devChainMod.DEV_CHAIN_ID, escrow, judge, mainnet: false };
    const { walletClient, publicClient } = seller;
    const hash = await walletClient.writeContract({
      address: token,
      abi: tokenAbi,
      functionName: 'mint',
      args: [seller.deployer, amount * 10n],
      account: walletClient.account!,
      chain: walletClient.chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
  }, 120_000);

  async function act(who: Clients, input: ProtocolEscrowBuildInput): Promise<void> {
    const call = await buildEscrowCall(seller.publicClient, setting, input);
    const { walletClient, publicClient } = who;
    const hash = await walletClient.sendTransaction({
      to: call.to as Address,
      data: call.data as Hex,
      account: walletClient.account!,
      chain: walletClient.chain,
    });
    expect((await publicClient.waitForTransactionReceipt({ hash })).status).toBe('success');
  }
  const deal = (dealId: string) => readDeal(seller.publicClient, setting, dealId);
  const balance = (address: Address) =>
    seller.publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'balanceOf', args: [address] }) as Promise<bigint>;
  const pass = async (seconds: number) => {
    await seller.publicClient.request({ method: 'evm_increaseTime' as never, params: [seconds] as never });
    await seller.publicClient.request({ method: 'evm_mine' as never, params: [] as never });
  };

  async function locked(): Promise<string> {
    const { abi } = loadArtifact('SovereignEscrow');
    const dealId = String(await seller.publicClient.readContract({ address: setting.escrow!, abi, functionName: 'nextDealId', args: [] }));
    await act(seller, { action: 'approve', token, amount: amount.toString() });
    await act(seller, {
      action: 'open',
      buyer: buyer.deployer,
      token,
      amount: amount.toString(),
      paymentWindowSeconds: WINDOW_SHORT_ON_THE_SHARED_CHAIN,
      orderId: ORDER,
    });
    expect(await deal(dealId)).toMatchObject({ state: 'open', paymentDeadline: null, held: amount.toString() });
    await act(seller, { action: 'lock', dealId });
    return dealId;
  }

  it('reads a locked deal with its terms, its deadline counted from the lock, its order, and the support judge', async () => {
    const dealId = await locked();
    const read = await deal(dealId);
    expect(read).toMatchObject({
      state: 'locked',
      seller: seller.deployer,
      buyer: buyer.deployer,
      token: getAddress(token),
      amount: amount.toString(),
      arbiter: getAddress(setting.judge!),
      orderRef: orderRefOf(ORDER),
      paymentWindowSeconds: WINDOW_SHORT_ON_THE_SHARED_CHAIN,
    });
    expect(read.paymentDeadline! - read.chainTime).toBe(WINDOW_SHORT_ON_THE_SHARED_CHAIN);
  });

  it('names the order by a hash svc-p2p computes the same way, whatever the case of the id', () => {
    expect(orderRefOf(ORDER)).toBe('0xf2e03d58fa87cedcd0413c3d1e495e1819f118e901d50d81e4ef4647a959ad5a');
  });

  it('the seller cannot refund inside the payment window, and can after it', async () => {
    const dealId = await locked();
    await expect(act(seller, { action: 'refund', dealId })).rejects.toThrow();
    const before = await balance(seller.deployer);
    await pass(WINDOW_SHORT_ON_THE_SHARED_CHAIN);
    await act(seller, { action: 'refund', dealId });
    expect((await balance(seller.deployer)) - before).toBe(amount);
    expect(await deal(dealId)).toMatchObject({ state: 'refunded', held: '0', amount: amount.toString() });
  });

  // Catches: the seller taking the coins back after the buyer paid, by a refund or by a dispute left to run out.
  it('once the buyer marks paid, no time and no dispute gives the seller the coins back; release pays the buyer', async () => {
    const dealId = await locked();
    await expect(act(seller, { action: 'markPaid', dealId })).rejects.toThrow();
    await act(buyer, { action: 'markPaid', dealId });
    expect((await deal(dealId)).state).toBe('paid');
    await pass(WINDOW_SHORT_ON_THE_SHARED_CHAIN * 2);
    await expect(act(seller, { action: 'refund', dealId })).rejects.toThrow();
    await act(seller, { action: 'dispute', dealId });
    await pass(WINDOW_SHORT_ON_THE_SHARED_CHAIN * 2);
    await expect(act(seller, { action: 'refund', dealId })).rejects.toThrow();
    await expect(act(seller, { action: 'returnToSeller', dealId })).rejects.toThrow();
    expect(await deal(dealId)).toMatchObject({ state: 'disputed', held: amount.toString(), disputedBy: seller.deployer });
    const before = await balance(buyer.deployer);
    await act(seller, { action: 'release', dealId });
    expect((await balance(buyer.deployer)) - before).toBe(amount);
    expect(await deal(dealId)).toMatchObject({ state: 'released', held: '0' });
  });

  it('the buyer can send the coins back from a dispute, once', async () => {
    const dealId = await locked();
    await act(buyer, { action: 'markPaid', dealId });
    await act(buyer, { action: 'dispute', dealId });
    const before = await balance(seller.deployer);
    await act(buyer, { action: 'returnToSeller', dealId });
    expect((await balance(seller.deployer)) - before).toBe(amount);
    expect((await deal(dealId)).state).toBe('refunded');
    await expect(act(buyer, { action: 'returnToSeller', dealId })).rejects.toThrow();
  });

  // Catches: a deal opened with no judge, or one judge alone moving the coins (project-state#4984).
  it('two support judges settle a disputed deal, each way; one alone and anyone else cannot', async () => {
    for (const releaseToBuyer of [true, false]) {
      const dealId = await locked();
      await act(buyer, { action: 'markPaid', dealId });
      await act(buyer, { action: 'dispute', dealId });
      const rule = { action: 'rule', dealId, releaseToBuyer } as const;
      await expect(act(buyer, rule)).rejects.toThrow();
      const winner = releaseToBuyer ? buyer.deployer : seller.deployer;
      const before = await balance(winner);
      await act(judges[0]!, rule);
      await act(judges[0]!, rule);
      expect(await deal(dealId)).toMatchObject({
        state: 'disputed',
        held: amount.toString(),
        pendingRuling: { judge: judges[0]!.deployer, releaseToBuyer },
      });
      await act(judges[1]!, rule);
      expect((await balance(winner)) - before).toBe(amount);
      expect(await deal(dealId)).toMatchObject({ state: releaseToBuyer ? 'released' : 'refunded', held: '0', pendingRuling: null });
    }
  }, 60_000);

  it('opens no deal when the judge is unset, has no code, or serves another escrow', async () => {
    const other = (await deploy('SovereignEscrow')).address;
    const foreign = (await deploy('EscrowJudge', [other, judges.map((j) => j.deployer)])).address;
    const open = { action: 'open', buyer: buyer.deployer, token, amount: '1', paymentWindowSeconds: 900, orderId: ORDER } as const;
    for (const judge of [null, buyer.deployer, token, foreign]) {
      const wrong = { ...setting, judge };
      await expect(buildEscrowCall(seller.publicClient, wrong, open)).rejects.toMatchObject({ code: 'protocol.escrow_judge_unset' });
      expect((await escrowStatus(seller.publicClient, wrong)).testnet).toMatchObject({
        judge: null,
        blocker: 'protocol.escrow_judge_unset',
      });
    }
  });
});
