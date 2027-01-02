import { createTestClient, custom, encodeDeployData, type Abi, type Address, type Hex, type PublicClient } from 'viem';

interface TestDollars {
  readonly address: Address;
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
}

/**
 * A TEST chain whose dollars are of an earlier version gets their new code where they are. It is the same contract, and what came later stands last in its
 * storage, so every balance, allowance and number stays as it is. Gives the ones that got it.
 */
export async function ensureNewestDollars(
  publicClient: PublicClient,
  { abi, bytecode }: { abi: Abi; bytecode: Hex },
  tokens: readonly TestDollars[],
): Promise<string[]> {
  const renewed: string[] = [];
  for (const { address, name, symbol, decimals } of tokens) {
    const code = (await publicClient.getCode({ address })) ?? '0x';
    // Only asked: nothing is deployed.
    const { data: next } = await publicClient.call({ data: encodeDeployData({ abi, bytecode, args: [name, symbol, decimals] }) });
    if (next === undefined) throw new Error(`the new code of ${symbol} could not be put on the TEST chain`);
    if (code === '0x' || code === next) continue;
    await createTestClient({ mode: 'anvil', transport: custom(publicClient) }).setCode({ address, bytecode: next });
    renewed.push(symbol);
  }
  return renewed;
}
