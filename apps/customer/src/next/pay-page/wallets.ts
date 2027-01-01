/** Who signs for somebody without an account: a wallet their browser brings, or, where the money is made up, one that this page makes. */
import type { ToSign } from '@intafaced/get-paid-contract';
import type { PrivateKeyAccount } from 'viem/accounts';
import { runSignRequest } from '../../features/protocol/wallet/eip1193';
import { discoverWallets, firstAddress, parseChainId, toHexChainId, type DiscoveredWallet } from '../../shared/eip1193';
import { ENGLISH, type Speech } from '../speech/speech';
import { addressKeys, keepAddress, madeKey, type AddressKey } from './calls';

export interface Payer {
  readonly address: string;
  readonly name: string;
  readonly icon: string;
  /** Its owner says yes to each signature by hand, so fewer are asked for at once. */
  readonly asks: boolean;
  /** Money comes to it from an exchange, once it has signed. With the key, and whether this browser made it. */
  readonly made?: AddressKey;
  sign(one: ToSign): Promise<{ readonly signature: string } | { readonly no: string }>;
}
export type Opened = Payer | { readonly no: string };

export const watchWallets = (tell: (all: readonly DiscoveredWallet[]) => void): (() => void) => discoverWallets(window, tell);

const isNo = (err: unknown): boolean => typeof err === 'object' && err !== null && Reflect.get(err, 'code') === 4001;

export async function openWallet({ info, provider }: DiscoveredWallet, chainId: number, { say, no }: Speech = ENGLISH): Promise<Opened> {
  const wallet = info.name;
  let address: string | null;
  try {
    address = firstAddress(await provider.request({ method: 'eth_requestAccounts' }));
  } catch (err) {
    return {
      no: isNo(err)
        ? say('{wallet} wasn’t opened.', { wallet })
        : say('{wallet} doesn’t answer. Open it yourself and try again.', { wallet }),
    };
  }
  if (address === null) return { no: say('{wallet} showed no account. Open it yourself and try again.', { wallet }) };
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
            ? say('Declined in your wallet. Nothing was signed.')
            : done.status === 'failed'
              ? no('next.wallet_failed', done.message)
              : say('Nothing was signed.'),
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
  return signsWith(privateKeyToAccount(key), 'New wallet');
}
/**
 * An address for whoever pays from an exchange, made for this one link. The same rule: only where money is made up. It is empty when it signs, so what a
 * wiped browser loses is only what was sent too much, or came back. The next purchase by the same link has the same one, with whatever is left in it.
 */
export async function openAddress(code: string): Promise<Payer> {
  if (!MAY_MAKE) throw new Error('a page for real money makes no wallet');
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts');
  const one = addressKeys(code).findLast((a) => a.here) ?? { code, key: generatePrivateKey(), here: true };
  keepAddress(one);
  return { ...signsWith(privateKeyToAccount(one.key), 'Your personal address'), made: one };
}
/** The one that this purchase was paid from, if this browser has its key. */
export async function openTheirAddress(code: string, wallet: string): Promise<Payer | null> {
  const all = addressKeys(code);
  if (all.length === 0) return null;
  const { privateKeyToAccount } = await import('viem/accounts');
  for (const one of all) {
    const account = privateKeyToAccount(one.key);
    if (account.address.toLowerCase() === wallet.toLowerCase()) return { ...signsWith(account, 'Your personal address'), made: one };
  }
  return null;
}
function signsWith(account: PrivateKeyAccount, name: string): Payer {
  return {
    address: account.address,
    name,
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
