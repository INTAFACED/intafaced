import { createTestClient, custom, type Abi, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';

/**
 * The creation code of each earlier version whose storage the newest one reads as it is: what came after it stands last in every struct and behind every
 * mapping. `keeper-in-place.onchain.test.ts` holds that with an account that was made before.
 */
export const SAME_STORAGE: ReadonlySet<string> = new Set(['0x336880309ec7dabda0d318127061edea0a629fb12abd1efb67a5287d07e1acc0']);

/**
 * A TEST chain whose protected accounts were made with an earlier version of the contract gets the newest code at the same address, so every account keeps
 * its owner, its limits, what was paid today, what waits and its money. Only a practice network can do this. On any other the contract can't change, and a
 * newer one stands at an address of its own. False: it isn't one of those versions, and nothing was touched.
 */
export async function renewKeeper(
  { publicClient, walletClient }: { publicClient: PublicClient; walletClient: WalletClient },
  { abi, bytecode }: { abi: Abi; bytecode: Hex },
  at: { readonly address: Address; readonly madeWith: Hex; readonly args: readonly unknown[] },
  earlier: ReadonlySet<string> = SAME_STORAGE,
): Promise<boolean> {
  const { account = null } = walletClient;
  if (account === null) throw new Error('nobody to deploy the new code');
  const code = (await publicClient.getCode({ address: at.address })) ?? '0x';
  if (code === '0x' || !earlier.has(at.madeWith)) return false;
  // Made once beside it: the constructor writes its parts and waits into the code, and checks that the rules between them hold.
  const hash = await walletClient.deployContract({ abi, bytecode, args: at.args, account, chain: walletClient.chain });
  const { contractAddress } = await publicClient.waitForTransactionReceipt({ hash });
  const next = contractAddress ? await publicClient.getCode({ address: contractAddress }) : undefined;
  if (next === undefined) throw new Error('the new code of the protected accounts could not be put on the TEST chain');
  await createTestClient({ mode: 'anvil', transport: custom(publicClient) }).setCode({ address: at.address, bytecode: next });
  return true;
}
