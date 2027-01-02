/** Who signs for somebody without an account: a wallet their browser brings, or, where the money is made up, one that this page makes. */
import { PRACTICE_NETWORK, type Page, type ToSend, type ToSign } from '@intafaced/get-paid-contract';
import type { PrivateKeyAccount } from 'viem/accounts';
import { runSignRequest } from '../../features/protocol/wallet/eip1193';
import { addable, isUnknownChain } from '../../features/protocol/wallet/networks';
import { discoverWallets, firstAddress, parseChainId, toHexChainId, type DiscoveredWallet } from '../../shared/eip1193';
import { ENGLISH, type Speech } from '../speech/speech';
import { addressKeys, ask, keepAddress, madeKey, type AddressKey } from './calls';

export interface Payer {
  readonly address: string;
  readonly name: string;
  readonly icon: string;
  /** Its owner says yes to each signature by hand, so fewer are asked for at once. */
  readonly asks: boolean;
  /** Money comes to it from an exchange, once it has signed. With the key, and whether this browser made it. */
  readonly made?: AddressKey;
  sign(one: ToSign): Promise<{ readonly signature: string } | { readonly no: string }>;
  /** Hands the signed payment to the token itself, and pays the network's fee. `no` with `unsure`: nobody can say whether it went. */
  send(one: ToSend): Promise<{ readonly sent: true } | { readonly no: string; readonly unsure?: true }>;
  /** Why this wallet can't pay by itself, said before they begin. Null: it can. */
  ready(network: Page['network']): Promise<string | null>;
}
export type Opened = Payer | { readonly no: string };

export const watchWallets = (tell: (all: readonly DiscoveredWallet[]) => void): (() => void) => discoverWallets(window, tell);

/** About what the token needs for one payment. */
const FEE_GAS = 100_000n;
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
  const isThere = async (chainId: number): Promise<boolean> => {
    const now = async (): Promise<boolean> => parseChainId(await provider.request({ method: 'eth_chainId' }).catch(() => null)) === chainId;
    if (await now()) return true;
    const network = addable(chainId);
    await provider
      .request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(chainId) }] })
      .catch((err: unknown) =>
        // It has never heard of this network, and can be told once.
        network !== null && isUnknownChain(err) ? provider.request({ method: 'wallet_addEthereumChain', params: [network] }) : undefined,
      )
      .catch(() => undefined);
    return now();
  };
  const asks = async (method: string, ...params: unknown[]): Promise<string> => {
    const said = await provider.request({ method, params });
    return typeof said === 'string' && /^0x[0-9a-f]*$/i.test(said) ? said.toLowerCase() : Promise.reject(new Error(method));
  };
  return {
    address: payer,
    name: info.name,
    icon: info.icon,
    asks: true,
    sign: async ({ typedData }) => {
      await isThere(chainId);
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
    ready: async ({ chainId: on, token, name }) => {
      if (!(await isThere(on)))
        return say('{wallet} is on another network. Switch it to {network} and try again. Nothing was sent.', { wallet, network: name });
      try {
        const [dollars, own, coins, each] = await Promise.all([
          asks('eth_getCode', token, 'latest'),
          asks('eth_getCode', payer, 'latest'),
          asks('eth_getBalance', payer, 'latest'),
          asks('eth_gasPrice'),
        ]);
        if (dollars === '0x')
          return say('{wallet} doesn’t find these dollars on its {network}. Pay with another wallet. Nothing was sent.', {
            wallet,
            network: name,
          });
        // A plain key that lends itself to a contract (EIP-7702) still signs by itself. Whether its token takes it is tried before it is sent.
        if (own !== '0x' && !own.startsWith('0xef0100'))
          return say('This wallet is a contract, and can’t pay here. Pay with a wallet that has its own key. Nothing was sent.');
        if (BigInt(coins) < BigInt(each) * FEE_GAS)
          return say('Your wallet pays the network fee, and has no coins for it. Add a little {coin} on {network}. Nothing was sent.', {
            coin: 'ETH',
            network: name,
          });
        return null;
      } catch {
        return say('{wallet} doesn’t answer. Open it yourself and try again.', { wallet });
      }
    },
    send: async ({ chainId: on, to, data }) => {
      await isThere(on);
      const done = await runSignRequest(provider, payer, { kind: 'transaction', to, data, value: '0x0' }, undefined, on);
      if (done.status === 'sent') return { sent: true };
      if (done.status === 'rejected') return { no: say('Rejected in your wallet. Nothing was sent.') };
      // It was handed over, and a wallet that answers late or badly may have sent it all the same.
      return done.status === 'failed' && done.reason !== 'timeout' && done.reason !== 'wallet_error'
        ? { no: no('next.wallet_failed', done.message) }
        : {
            no: say('{wallet} gave no clear answer. Look there whether it was sent. However often you send it, it’s paid once.', {
              wallet,
            }),
            unsure: true,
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
    // It is made where the money is made up, and gets its coins for the fee with its dollars.
    ready: async () => null,
    send: async ({ chainId, to, data }) => {
      const { createWalletClient, custom, defineChain } = await import('viem');
      const request = async ({ method, params = [] }: { method: string; params?: unknown }): Promise<unknown> => {
        const said = await ask(PRACTICE_NETWORK, { body: { method, params: JSON.stringify(params) } });
        if (!said.ok) throw new Error(said.words);
        return JSON.parse(said.value.result);
      };
      const chain = defineChain({
        id: chainId,
        name: 'practice',
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: { default: { http: [] } },
      });
      await createWalletClient({ account, chain, transport: custom({ request }) }).sendTransaction({
        to: to as `0x${string}`,
        data: data as `0x${string}`,
      });
      return { sent: true };
    },
  };
}
export const hasMade = (): boolean => MAY_MAKE && madeKey.read() !== null;
