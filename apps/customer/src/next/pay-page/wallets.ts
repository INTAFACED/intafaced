/** Who signs for somebody without an account: a wallet their browser brings, or, where the money is made up, one that this page makes. */
import type { ToSign } from '@intafaced/get-paid-contract';
import { runSignRequest } from '../../features/protocol/wallet/eip1193';
import { discoverWallets, firstAddress, parseChainId, toHexChainId, type DiscoveredWallet } from '../../shared/eip1193';
import { madeKey } from './calls';

export interface Payer {
  readonly address: string;
  readonly name: string;
  readonly icon: string;
  /** Its owner says yes to each signature by hand, so fewer are asked for at once. */
  readonly asks: boolean;
  sign(one: ToSign): Promise<{ readonly signature: string } | { readonly no: string }>;
}
export type Opened = Payer | { readonly no: string };

export const watchWallets = (tell: (all: readonly DiscoveredWallet[]) => void): (() => void) => discoverWallets(window, tell);

const isNo = (err: unknown): boolean => typeof err === 'object' && err !== null && Reflect.get(err, 'code') === 4001;

export async function openWallet({ info, provider }: DiscoveredWallet, chainId: number): Promise<Opened> {
  let address: string | null;
  try {
    address = firstAddress(await provider.request({ method: 'eth_requestAccounts' }));
  } catch (err) {
    return { no: isNo(err) ? `${info.name} wasn’t opened.` : `${info.name} doesn’t answer. Open it yourself and try again.` };
  }
  if (address === null) return { no: `${info.name} showed no account. Open it yourself and try again.` };
  const payer = address;
  return {
    address: payer,
    name: info.name,
    icon: info.icon,
    asks: true,
    sign: async ({ typedData }) => {
      if (parseChainId(await provider.request({ method: 'eth_chainId' }).catch(() => null)) !== chainId)
        await provider
          .request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(chainId) }] })
          .catch(() => undefined);
      const done = await runSignRequest(provider, payer, { kind: 'typedData', typedData }, undefined, chainId);
      if (done.status === 'signed') return { signature: done.signature };
      return {
        no:
          done.status === 'rejected'
            ? 'You said no in your wallet. Nothing was signed.'
            : done.status === 'failed'
              ? done.message
              : 'Nothing was signed.',
      };
    },
  };
}

/**
 * NEVER WITH REAL MONEY. Its key lies in this browser alone: wipe the browser and the wallet is gone, with what is in it and the only way to sign for it.
 * So a build for real money can't make one, whatever the service says, and the service says `practice` only where money is worth nothing.
 */
export const MAY_MAKE = import.meta.env['VITE_MONEY'] !== 'real';
export async function openMade(): Promise<Payer> {
  if (!MAY_MAKE) throw new Error('a page for real money makes no wallet');
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts');
  const known = madeKey.read(),
    key = known !== null && /^0x[0-9a-f]{64}$/.test(known) ? (known as `0x${string}`) : generatePrivateKey();
  if (key !== known) madeKey.keep(key);
  const account = privateKeyToAccount(key);
  return {
    address: account.address,
    name: 'A wallet made here',
    icon: '',
    asks: false,
    sign: async ({ typedData: { domain, types, primaryType, message } }) => {
      const { EIP712Domain: _, ...own } = types;
      const signature = await account.signTypedData({
        domain: { ...domain, verifyingContract: domain.verifyingContract as `0x${string}` },
        types: own,
        primaryType,
        message,
      });
      return { signature };
    },
  };
}
export const hasMade = (): boolean => MAY_MAKE && madeKey.read() !== null;
