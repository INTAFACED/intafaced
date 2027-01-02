import { createTestClient, custom, encodeDeployData, keccak256, type Abi, type Address, type Hex, type PublicClient } from 'viem';

/**
 * The creation code of each earlier version whose storage the newest one reads as it is: what came after it stands last in every struct and behind every
 * mapping. `keeper-in-place.onchain.test.ts` holds that with an account that was made before.
 */
export const SAME_STORAGE: ReadonlySet<string> = new Set([
  '0x336880309ec7dabda0d318127061edea0a629fb12abd1efb67a5287d07e1acc0',
  '0xd4e79d0584dc008dc2685fee884749d7e6568d872dc7269a15b1964d7f395daa',
  '0x01569daa0b4dd924f5acc8cd637c002204ce5c6dda22e2514cb3e2596a7d59eb',
  '0x1e984862b1c82201683f8f0d22615a39ec019294bb8aaeeab6de9c1f0f2768d9',
]);

/**
 * A TEST chain whose protected accounts were made with an earlier version of the contract gets the newest code at the same address, so every account keeps
 * its owner, its limits, what was paid today, what waits and its money. Only a practice network can do this. On any other the contract can't change, and a
 * newer one stands at an address of its own. False: it isn't one of those versions, and nothing was touched.
 *
 * `madeWith` can name the newest code while an earlier one runs there: the chain went back to a copy from before the change, and the record didn't.
 * Only those versions are ever changed in place, so what runs is one of them.
 */
export async function renewKeeper(
  publicClient: PublicClient,
  { abi, bytecode }: { abi: Abi; bytecode: Hex },
  at: { readonly address: Address; readonly madeWith: Hex; readonly args: readonly unknown[] },
  earlier: ReadonlySet<string> = SAME_STORAGE,
): Promise<boolean> {
  const code = (await publicClient.getCode({ address: at.address })) ?? '0x';
  if (code === '0x' || !(earlier.has(at.madeWith) || at.madeWith === keccak256(bytecode))) return false;
  // The constructor is only asked, and nothing is deployed: it writes its parts and waits into the code, and checks that the rules between them hold.
  const { data: next } = await publicClient.call({ data: encodeDeployData({ abi, bytecode, args: at.args }) });
  if (next === undefined || next === '0x') throw new Error('the new code of the protected accounts could not be put on the TEST chain');
  await createTestClient({ mode: 'anvil', transport: custom(publicClient) }).setCode({ address: at.address, bytecode: next });
  return true;
}
