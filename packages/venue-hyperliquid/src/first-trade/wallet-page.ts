import { recoverTypedDataAddress } from 'viem';
import { walletPage } from '@intafaced/real-money-lock/wallet-page';
import type { CircleCall } from '../circle-deposit.js';
import type { CirclePermission, OwnerWallet } from './wallet.js';

const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

/** A wallet signs typed data only if it is told what the domain is made of. Big numbers go over as text, which every wallet reads. */
function forWallet(typed: unknown): { readonly text: string; readonly chainId: number } {
  const all: Record<string, unknown> = { ...Object(typed) };
  const text = JSON.stringify({ ...all, types: { EIP712Domain: DOMAIN, ...Object(all.types) } }, (_, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  return { text, chainId: Number(Object(all.domain).chainId) };
}

/** The owner's own wallet, asked on a page of this computer. No key comes near this program. */
export async function walletOnPage(at: { owner: string; port: number; say: (line: string) => void }): Promise<OwnerWallet> {
  const { address, ask } = await walletPage(at);
  const signed = (typed: unknown, words: string) => {
    const { text, chainId } = forWallet(typed);
    return ask({ words, chainId, method: 'eth_signTypedData_v4', params: [address, text] });
  };
  return {
    address,
    signAction: (prepared, words) => signed(prepared.typedData, words),
    signPermission: async (permission: CirclePermission, words) => {
      const signature = await signed(permission, words);
      const by = await recoverTypedDataAddress({
        ...permission,
        message: {
          ...permission.message,
          value: BigInt(permission.message.value),
          validAfter: 0n,
          validBefore: BigInt(permission.message.validBefore),
        },
        signature: `0x${signature.slice(2)}`,
      });
      if (by.toLowerCase() !== address) throw new Error(`the permission was signed by ${by}, not ${address}`);
      return signature;
    },
    send: (call: CircleCall, chainId, words) =>
      ask({ words, chainId, method: 'eth_sendTransaction', params: [{ from: address, to: call.to, data: call.data, value: '0x0' }] }),
  };
}
