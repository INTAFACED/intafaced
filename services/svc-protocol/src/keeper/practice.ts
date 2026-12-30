import { createPublicClient, createTestClient, getAddress, http, parseEther } from 'viem';

/** One order takes at most about 0.0035: four times its fee, which the wallet gives the main key. Little, because it counts as money they have. */
const LOW = parseEther('0.005');
const FILLED = parseEther('0.01');
const HERE = ['127.0.0.1', 'localhost', '[::1]'];

/** `on` takes a node on this machine only, whose coins we make ourselves. Blank: nobody gets any. */
export function practiceFromSetting(value: 'on' | undefined, node: string): boolean {
  if (value === undefined) return false;
  if (!HERE.includes(new URL(node).hostname))
    throw new Error('PROTOCOL_ACCOUNT_KEEPER_PRACTICE needs a network of ours on this machine. Refusing to boot.');
  return true;
}

/**
 * On a practice network of ours nobody can buy the coins for the network's fee, so whoever opens protected money finds them in their own wallet. The
 * main key gets none: as for real, the wallet pays for it. The node itself is asked whether it is a practice network, and any other gives nothing.
 */
export function practiceFees({ node, walletsOf }: { node: string; walletsOf: (userId: string) => Promise<readonly string[]> }) {
  const client = createPublicClient({ transport: http(node) });
  return async (userId: string): Promise<void> => {
    for (const address of (await walletsOf(userId)).map((one) => getAddress(one))) {
      if ((await client.getBalance({ address })) >= LOW) continue;
      const version = await client.request({ method: 'web3_clientVersion' });
      if (!/^anvil\//i.test(version)) throw new Error('that node is no practice network');
      await createTestClient({ mode: 'anvil', transport: http(node) }).setBalance({ address, value: FILLED });
    }
  };
}
