import {
  PROTOCOL_PROTECTED_ACCOUNT_FILL,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED,
  PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_WHERE,
} from '@intafaced/contracts/protocol-protected-account-procedures';
import {
  PROTOCOL_PROTECTED_ACCOUNT_ASKING,
  PROTOCOL_PROTECTED_ACCOUNT_CHECK,
  PROTOCOL_PROTECTED_ACCOUNT_HELD,
  PROTOCOL_PROTECTED_ACCOUNT_LANDED,
  PROTOCOL_PROTECTED_ACCOUNT_LOOK,
  PROTOCOL_PROTECTED_ACCOUNT_PAID,
  PROTOCOL_PROTECTED_ACCOUNT_SEND,
  PROTOCOL_PROTECTED_ACCOUNT_VOUCH,
  PROTOCOL_PROTECTED_ACCOUNT_VOUCHED,
} from '@intafaced/contracts/protocol-protected-account-use-procedures';
import type { ApiClient } from '../../../shared/api';

interface Account {
  readonly chainId: number;
  readonly account: string;
}
/** A key of theirs, by what it signed for this person (`showKey`, `keeper-viem.ts`). */
export interface KeyShown {
  readonly key: string;
  readonly signature: string;
}
export interface RecoveryAsk extends Account {
  readonly newOwner: string;
  readonly overrules: boolean;
  readonly deadline: number;
}

export function createProtectedAccountApi(api: Pick<ApiClient, 'call'>) {
  return {
    where: (signal?: AbortSignal) => api.call(PROTOCOL_PROTECTED_ACCOUNT_WHERE, undefined, { signal }),
    fill: (chainId: number, wallet: string) => api.call(PROTOCOL_PROTECTED_ACCOUNT_FILL, { chainId, wallet }),
    followed: (signal?: AbortSignal) => api.call(PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED, undefined, { signal }),
    follow: (input: Account & { readonly shown?: KeyShown | undefined }) => api.call(PROTOCOL_PROTECTED_ACCOUNT_FOLLOW, input),
    unfollow: (input: Account) => api.call(PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW, input),
    look: (input: Account & { readonly tokens: readonly string[] }, signal?: AbortSignal) =>
      api.call(PROTOCOL_PROTECTED_ACCOUNT_LOOK, { ...input, tokens: [...input.tokens] }, { signal }),
    held: (chainId: number, owner: string) => api.call(PROTOCOL_PROTECTED_ACCOUNT_HELD, { chainId, owner }),
    check: (input: { readonly chainId: number; readonly from: string; readonly data: string }) =>
      api.call(PROTOCOL_PROTECTED_ACCOUNT_CHECK, input),
    send: (chainId: number, signed: string) => api.call(PROTOCOL_PROTECTED_ACCOUNT_SEND, { chainId, signed }),
    paid: (input: Account & Readonly<Record<'by' | 'token' | 'to' | 'amount', string>>) => api.call(PROTOCOL_PROTECTED_ACCOUNT_PAID, input),
    landed: (chainId: number, hash: string) => api.call(PROTOCOL_PROTECTED_ACCOUNT_LANDED, { chainId, hash }),
    vouched: (input: RecoveryAsk, signal?: AbortSignal) => api.call(PROTOCOL_PROTECTED_ACCOUNT_VOUCHED, input, { signal }),
    asking: (chainId: number, shown: KeyShown) => api.call(PROTOCOL_PROTECTED_ACCOUNT_ASKING, { chainId, shown }),
    vouch: (input: RecoveryAsk & { readonly signer: string; readonly signature: string }) =>
      api.call(PROTOCOL_PROTECTED_ACCOUNT_VOUCH, input),
  };
}
