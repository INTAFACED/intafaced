import { createTestClient, custom, toHex, type Abi, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';

interface TestDollars {
  readonly address: Address;
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
}

/**
 * A TEST chain from before its dollars took signed payments (EIP-3009) gets their new code. It is the same contract with one mapping more, which
 * stands last in its storage, so every balance, allowance and permit number stays as it is. Gives the ones that got it.
 */
export async function ensureSignedPayments(
  { publicClient, walletClient }: { publicClient: PublicClient; walletClient: WalletClient },
  { abi, bytecode }: { abi: Abi; bytecode: Hex },
  tokens: readonly TestDollars[],
): Promise<string[]> {
  const { account = null } = walletClient;
  if (account === null) throw new Error('nobody to deploy the new code');
  const renewed: string[] = [];
  for (const { address, name, symbol, decimals } of tokens) {
    const code = (await publicClient.getCode({ address })) ?? '0x';
    const takesThem = await publicClient
      .readContract({ address, abi, functionName: 'authorizationState', args: [address, toHex(0, { size: 32 })] })
      .then(
        () => true,
        () => false,
      );
    if (code === '0x' || takesThem) continue;
    const hash = await walletClient.deployContract({ abi, bytecode, args: [name, symbol, decimals], account, chain: walletClient.chain });
    const { contractAddress } = await publicClient.waitForTransactionReceipt({ hash });
    const next = contractAddress ? await publicClient.getCode({ address: contractAddress }) : undefined;
    if (next === undefined) throw new Error(`the new code of ${symbol} could not be put on the TEST chain`);
    await createTestClient({ mode: 'anvil', transport: custom(publicClient) }).setCode({ address, bytecode: next });
    renewed.push(symbol);
  }
  return renewed;
}
