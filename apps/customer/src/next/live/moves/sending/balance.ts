import { nodeFor } from './pay';

/** What an address has of a token on that network, in its smallest units. Null: nobody here could say, which is never nothing. */
export async function tokenBalance(address: string, chainId: number, token: string): Promise<bigint | null> {
  const node = nodeFor(address, chainId);
  if (!node) return null;
  const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const word = await node('eth_call', [{ to: token, data }, 'latest']);
  return typeof word === 'string' && /^0x[0-9a-f]{64}$/i.test(word) ? BigInt(word) : null;
}
