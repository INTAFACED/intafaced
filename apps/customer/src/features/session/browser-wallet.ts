import { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { discoverWallets, firstAddress, parseChainId, type Eip1193Provider } from '../../shared/eip1193';
import { walletChallengeSchema } from '@intafaced/contracts/customer-session-browser-wallet';
export { walletChallengeSchema } from '@intafaced/contracts/customer-session-browser-wallet';

export type WalletChallenge = z.infer<typeof walletChallengeSchema>;

export type WalletAnswer = { address: string; flowId: string; message: string; signature: string };

export type WalletSigned =
  | { status: 'signed'; answer: WalletAnswer }
  | { status: 'none' }
  | { status: 'rejected' }
  | { status: 'failed' }
  | { status: 'refused'; result: Extract<ApiResult<unknown>, { ok: false }> };

const REJECTED = new Set([4001, 'ACTION_REJECTED']);

export async function findBrowserWallet(target: Window = window, waitMs = 200): Promise<Eip1193Provider | null> {
  return new Promise((resolve) => {
    let first: Eip1193Provider | null = null;
    let stop: (() => void) | null = null;
    const finish = () => {
      clearTimeout(timer);
      stop?.();
      resolve(first);
    };
    const timer = setTimeout(finish, waitMs);
    stop = discoverWallets(target, (wallets) => {
      if (first || !wallets[0]) return;
      first = wallets[0].provider;
      if (stop) finish();
    });
    if (first) finish();
  });
}

function utf8Hex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export async function signWithBrowserWallet(
  challenge: (address: string, chainId: number) => Promise<ApiResult<WalletChallenge>>,
  found?: Eip1193Provider | null,
): Promise<WalletSigned> {
  const provider = found ?? (await findBrowserWallet());
  if (!provider) return { status: 'none' };
  try {
    const address = firstAddress(await provider.request({ method: 'eth_requestAccounts' }));
    const chainId = parseChainId(await provider.request({ method: 'eth_chainId' }));
    if (!address || !chainId) return { status: 'failed' };
    const issued = await challenge(address, chainId);
    if (!issued.ok) return { status: 'refused', result: issued };
    const signature = await provider.request({ method: 'personal_sign', params: [utf8Hex(issued.data.message), address] });
    if (typeof signature !== 'string' || !signature.startsWith('0x')) return { status: 'failed' };
    return {
      status: 'signed',
      answer: { address: address.toLowerCase(), flowId: issued.data.flowId, message: issued.data.message, signature },
    };
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
    return REJECTED.has(code as number) ? { status: 'rejected' } : { status: 'failed' };
  }
}

export type TextSigned =
  { status: 'signed'; address: string; signature: string } | { status: 'none' } | { status: 'rejected' } | { status: 'failed' };

export async function signTextWithBrowserWallet(message: string, found?: Eip1193Provider | null): Promise<TextSigned> {
  const provider = found ?? (await findBrowserWallet());
  if (!provider) return { status: 'none' };
  try {
    const address = firstAddress(await provider.request({ method: 'eth_requestAccounts' }));
    if (!address) return { status: 'failed' };
    const signature = await provider.request({ method: 'personal_sign', params: [utf8Hex(message), address] });
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return { status: 'failed' };
    return { status: 'signed', address: address.toLowerCase(), signature };
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
    return REJECTED.has(code as number) ? { status: 'rejected' } : { status: 'failed' };
  }
}
