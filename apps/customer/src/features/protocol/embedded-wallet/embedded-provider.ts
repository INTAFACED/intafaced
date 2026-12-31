import { parseChainId, toHexChainId, type Eip1193Provider, type WalletInfo } from '../../../shared/eip1193';
import { APP_CHAIN_ID } from '../wallet/eip1193';
import type { ChainReadMethod, ClientFailure, EmbeddedWalletClient } from './provider-client';

/** External: EIP-1193 error codes: 4001 rejected, 4100 unauthorised, 4200 unsupported, 4900/4901 disconnected. */
class ProviderRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'ProviderRpcError';
  }
}

const USER_REJECTED = 4001;
const UNAUTHORIZED = 4100;
const UNSUPPORTED_METHOD = 4200;
const DISCONNECTED = 4900;
const CHAIN_DISCONNECTED = 4901;
const INTERNAL = -32603;
const INVALID_PARAMS = -32602;
/** External: EIP-1474 -32005 "limit exceeded". */
const LIMIT_EXCEEDED = -32005;

function failureError(failure: ClientFailure, nothingSent = false): ProviderRpcError {
  switch (failure) {
    case 'passkey':
      return new ProviderRpcError(USER_REJECTED, 'The passkey check did not pass. Nothing was signed or sent.');
    case 'refused':
      return new ProviderRpcError(UNAUTHORIZED, 'The wallet provider refused the passkey check. Nothing was signed or sent.');
    case 'unsupported':
      return new ProviderRpcError(UNSUPPORTED_METHOD, 'This wallet cannot sign or send here yet. Nothing was signed or sent.');
    case 'down':
      return new ProviderRpcError(
        DISCONNECTED,
        nothingSent
          ? 'The wallet provider is not answering. Nothing was signed or sent.'
          : 'The wallet provider stopped answering after the passkey: whether it signed or sent is not known.',
      );
    case 'in_doubt':
      return new ProviderRpcError(
        INTERNAL,
        'An earlier transaction from this wallet got no answer and may already be on the chain. Nothing more was sent.',
      );
    case 'twice':
      return new ProviderRpcError(INTERNAL, 'You sent exactly this before, and it went out or still can. Nothing more was sent.');
    case 'chain':
      return new ProviderRpcError(INTERNAL, 'The chain refused this transaction before it was sent. Nothing was sent.');
    case 'frozen':
      return new ProviderRpcError(UNAUTHORIZED, 'Your account is frozen. Nothing leaves your wallet.');
    case 'sign_in_again':
      return new ProviderRpcError(UNAUTHORIZED, 'This needs a fresh sign-in. Nothing was signed or sent.');
    case 'freeze_unread':
      return new ProviderRpcError(
        DISCONNECTED,
        'We couldn’t check whether your account is frozen, so nothing left your wallet. Try again.',
      );
    case 'off':
      return new ProviderRpcError(UNAUTHORIZED, 'You stopped payments from your wallet. Nothing left it.');
    case 'over_day':
      return new ProviderRpcError(UNAUTHORIZED, 'That is more than your limit for a day lets go now. Nothing left your wallet.');
    case 'limit_unread':
      return new ProviderRpcError(DISCONNECTED, 'We couldn’t check your limit for a day, so nothing left your wallet. Try again.');
    case 'spent':
      return new ProviderRpcError(INTERNAL, 'The wallet provider refused this request. Nothing was signed or sent.');
    case 'busy':
      return new ProviderRpcError(LIMIT_EXCEEDED, 'The wallet provider has reached its signing limit. Nothing was signed or sent.');
  }
}

const READS: ReadonlySet<string> = new Set<ChainReadMethod>([
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_getTransactionReceipt',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
]);

export interface EmbeddedProviderOptions {
  client: EmbeddedWalletClient;
  walletId: string;
  address: string;
  chainId?: number;
  authorised?: boolean;
  onAuthorised?: () => void;
  onChain?: (chainId: number) => void;
}

type Listener = (...args: unknown[]) => void;

const sameAddress = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const isHex = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-fA-F]*$/.test(v);

export function embeddedProvider(options: EmbeddedProviderOptions): Eip1193Provider {
  const { client, walletId } = options;
  const address = options.address.toLowerCase();
  let chainId = options.chainId ?? APP_CHAIN_ID;
  let authorised = options.authorised ?? false;
  const listeners = new Map<string, Set<Listener>>();
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) listener(...args);
  };
  const connected = new Map<number, Promise<number | null>>();
  const connectionChain = (on: number) => {
    const asked = connected.get(on) ?? client.read('eth_chainId', [], on).then(parseChainId, () => null);
    connected.set(on, asked);
    return asked.then((id) => {
      if (id === null) connected.delete(on);
      return id;
    });
  };
  const onConnectionChain = async (what: string) => {
    const on = await connectionChain(chainId);
    if (on === null)
      throw new ProviderRpcError(DISCONNECTED, `The wallet provider's chain connection is not answering, so the ${what} was not made.`);
    if (on !== chainId)
      throw new ProviderRpcError(
        CHAIN_DISCONNECTED,
        `The wallet provider's connection is on chain ${on}, not ${chainId}: the ${what} was not made.`,
      );
  };
  const requireAccount = (account: unknown) => {
    if (!authorised) throw new ProviderRpcError(UNAUTHORIZED, 'Connect the wallet first. Nothing was signed or sent.');
    if (!sameAddress(account, address))
      throw new ProviderRpcError(UNAUTHORIZED, `This wallet signs only for ${address}. Nothing was signed.`);
  };
  const list = (params: unknown): unknown[] => (Array.isArray(params) ? params : []);

  async function request({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> {
    const args = list(params);
    switch (method) {
      case 'eth_requestAccounts':
        if (!authorised) {
          authorised = true;
          options.onAuthorised?.();
          emit('connect', { chainId: toHexChainId(chainId) });
        }
        return [address];
      case 'eth_accounts':
        return authorised ? [address] : [];
      case 'eth_chainId':
        return toHexChainId(chainId);
      case 'wallet_switchEthereumChain': {
        const asked = parseChainId((args[0] as { chainId?: unknown } | undefined)?.chainId);
        if (asked === null || asked <= 0) throw new ProviderRpcError(INVALID_PARAMS, 'Name the chain to switch to as a hex chain id.');
        if (asked !== chainId) {
          chainId = asked;
          options.onChain?.(chainId);
          emit('chainChanged', toHexChainId(chainId));
        }
        return null;
      }
      case 'eth_signTypedData_v4': {
        requireAccount(args[0]);
        let typedData: unknown;
        try {
          typedData = typeof args[1] === 'string' ? JSON.parse(args[1]) : args[1];
        } catch {
          throw new ProviderRpcError(INVALID_PARAMS, 'The typed data is not JSON. Nothing was signed.');
        }
        if (!typedData || typeof typedData !== 'object')
          throw new ProviderRpcError(INVALID_PARAMS, 'No typed data to sign. Nothing was signed.');
        const signed = await client.signTypedData(walletId, typedData);
        if (!signed.ok) throw failureError(signed.failure, signed.nothingSent);
        if (!sameAddress(signed.data.address, address))
          throw new ProviderRpcError(INTERNAL, 'The wallet provider signed with another address. The signature was not used.');
        return signed.data.signature;
      }
      case 'personal_sign': {
        requireAccount(args[1]);
        if (!isHex(args[0])) throw new ProviderRpcError(INVALID_PARAMS, 'The message must be hex-encoded. Nothing was signed.');
        const signed = await client.signMessage(walletId, utf8Of(args[0]));
        if (!signed.ok) throw failureError(signed.failure, signed.nothingSent);
        if (!sameAddress(signed.data.address, address))
          throw new ProviderRpcError(INTERNAL, 'The wallet provider signed with another address. The signature was not used.');
        return signed.data.signature;
      }
      case 'eth_sendTransaction': {
        const tx = (args[0] ?? {}) as Record<string, unknown>;
        requireAccount(tx.from);
        if (typeof tx.to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(tx.to))
          throw new ProviderRpcError(INVALID_PARAMS, 'A transaction needs a contract or address to send to. Nothing was sent.');
        if (['gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce'].some((field) => tx[field] !== undefined))
          throw new ProviderRpcError(
            UNSUPPORTED_METHOD,
            'This wallet sets the network fee and nonce itself, so a chosen fee or a replacement is not offered. Nothing was sent.',
          );
        if (tx.chainId !== undefined && parseChainId(tx.chainId) !== chainId)
          throw new ProviderRpcError(CHAIN_DISCONNECTED, `The transaction names another chain than ${chainId}. Nothing was sent.`);
        if ((tx.data !== undefined && !isHex(tx.data)) || (tx.value !== undefined && !isHex(tx.value)))
          throw new ProviderRpcError(INVALID_PARAMS, 'The data and value must be hex. Nothing was sent.');
        await onConnectionChain('transaction');
        const count = quantity(await client.read('eth_getTransactionCount', [address, 'pending'], chainId));
        if (count === null) throw new ProviderRpcError(DISCONNECTED, "The wallet's nonce could not be read. Nothing was sent.");
        const sent = await client.sendTransaction(walletId, {
          chainId,
          to: tx.to,
          data: (tx.data as string | undefined) ?? '0x',
          value: (tx.value as string | undefined) ?? '0x0',
          nonce: count,
        });
        if (!sent.ok) throw failureError(sent.failure, sent.nothingSent);
        return sent.data.hash;
      }
      default: {
        if (!READS.has(method)) throw new ProviderRpcError(UNSUPPORTED_METHOD, `This wallet does not offer ${method}.`);
        await onConnectionChain('read');
        const result = await client.read(method as ChainReadMethod, args, chainId);
        if (result === null) throw new ProviderRpcError(DISCONNECTED, `The wallet provider could not answer ${method}.`);
        return result;
      }
    }
  }

  return {
    request,
    on(event, listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener);
    },
  };
}

function quantity(value: unknown): number | null {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 16);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function utf8Of(hex: string): string {
  const body = hex.slice(2);
  const bytes = new Uint8Array(body.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(body.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

export const EMBEDDED_WALLET_RDNS = 'com.intafaced.wallet';
/** The one a person had before they asked for a second. In the list it is one wallet among others, so a choice of it is kept like any other. */
export const FIRST_WALLET_RDNS = 'com.intafaced.wallet.first';
export const EMBEDDED_WALLET_ICON =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"%3E%3Crect width="32" height="32" rx="8"/%3E%3C/svg%3E';

export interface Announced {
  info: WalletInfo;
  provider: Eip1193Provider;
}

export function announce(target: Pick<Window, 'dispatchEvent'>, detail: Announced): void {
  target.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ ...detail }) }));
}
