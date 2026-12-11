import {
  PROTOCOL_WALLET_SESSION_REFUSALS,
  type ProtocolAddressBook,
  type ProtocolWalletGroup,
} from '@intafaced/contracts/protocol-address-book';
import {
  PROTOCOL_ADDRESS_BOOK_ADD_CONTACT,
  PROTOCOL_ADDRESS_BOOK_CREATE_GROUP,
  PROTOCOL_ADDRESS_BOOK_GROUP,
  PROTOCOL_ADDRESS_BOOK_LIST,
  PROTOCOL_ADDRESS_BOOK_REMOVE_CONTACT,
  PROTOCOL_ADDRESS_BOOK_REMOVE_GROUP,
  PROTOCOL_WALLET_SESSION_CHALLENGE,
  PROTOCOL_WALLET_SESSION_OPEN,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { SignRequest, SignResult } from './eip1193';

export type AddressBook = ProtocolAddressBook;
export type WalletGroup = ProtocolWalletGroup;

const keepSessionFor = PROTOCOL_WALLET_SESSION_REFUSALS;

export function createAddressBookApi(api: ApiClient) {
  return {
    challenge: (input: { address: string; origin: string }) => api.call(PROTOCOL_WALLET_SESSION_CHALLENGE, input, { keepSessionFor }),
    open: (input: { challenge: string; signature: string }) => api.call(PROTOCOL_WALLET_SESSION_OPEN, input, { keepSessionFor }),
    list: (session: string) => api.call(PROTOCOL_ADDRESS_BOOK_LIST, { session }, { keepSessionFor }),
    addContact: (session: string, input: { label: string; address: string }) =>
      api.call(PROTOCOL_ADDRESS_BOOK_ADD_CONTACT, { session, ...input }, { keepSessionFor }),
    removeContact: (session: string, id: string) => api.call(PROTOCOL_ADDRESS_BOOK_REMOVE_CONTACT, { session, id }, { keepSessionFor }),
    createGroup: (session: string, input: { name: string; members: string[] }) =>
      api.call(PROTOCOL_ADDRESS_BOOK_CREATE_GROUP, { session, ...input }, { keepSessionFor }),
    group: (session: string, id: string) => api.call(PROTOCOL_ADDRESS_BOOK_GROUP, { session, id }, { keepSessionFor }),
    removeGroup: (session: string, id: string) => api.call(PROTOCOL_ADDRESS_BOOK_REMOVE_GROUP, { session, id }, { keepSessionFor }),
  };
}
export type AddressBookApi = ReturnType<typeof createAddressBookApi>;

const sessions = new Map<string, { token: string; expiresAt: number }>();
const opening = new Map<string, Promise<SessionResult>>();
const MARGIN_MS = 60_000;

export type SessionResult =
  | { ok: true; token: string }
  | { ok: false; kind: 'rejected' }
  | { ok: false; kind: 'wallet'; reason: 'chain_mismatch' | 'other' }
  | { ok: false; kind: 'refused'; code: string | undefined; message: string };

export function forgetWalletSession(address: string): void {
  sessions.delete(address.toLowerCase());
}

export function walletSession(
  api: AddressBookApi,
  wallet: { address: string; sign: (request: SignRequest) => Promise<SignResult> },
  now: () => number = Date.now,
): Promise<SessionResult> {
  const key = wallet.address.toLowerCase();
  const known = sessions.get(key);
  if (known && known.expiresAt - MARGIN_MS > now()) return Promise.resolve({ ok: true, token: known.token });
  const pending = opening.get(key);
  if (pending) return pending;
  const run = (async (): Promise<SessionResult> => {
    const refused = (result: Extract<ApiResult<unknown>, { ok: false }>): SessionResult => ({
      ok: false,
      kind: 'refused',
      code: result.code,
      message: result.message,
    });
    const challenge = await api.challenge({ address: wallet.address, origin: window.location.origin });
    if (!challenge.ok) return refused(challenge);
    const signed = await wallet.sign({ kind: 'message', message: challenge.data.message });
    if (signed.status === 'rejected') return { ok: false, kind: 'rejected' };
    if (signed.status !== 'signed')
      return {
        ok: false,
        kind: 'wallet',
        reason: signed.status === 'failed' && signed.reason === 'chain_mismatch' ? 'chain_mismatch' : 'other',
      };
    const opened = await api.open({ challenge: challenge.data.challenge, signature: signed.signature });
    if (!opened.ok) return refused(opened);
    sessions.set(key, { token: opened.data.session, expiresAt: Date.parse(opened.data.expiresAt) });
    return { ok: true, token: opened.data.session };
  })();
  opening.set(key, run);
  return run.finally(() => opening.delete(key));
}
