import type { ApiResult } from '../../../shared/api';
import type { SignRequest, SignResult } from '../wallet/eip1193';
import type { VenueConnection, VenueWalletApi } from './venue-wallet-api';

export type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export type ConnectResult =
  { status: 'connected'; connection: VenueConnection } | { status: 'refused'; failure: Failed } | Exclude<SignResult, { status: 'signed' }>;

export type WalletConnected = { ok: true } | { ok: false; detail: string | null };

let connects = 0;
const listeners = new Set<() => void>();
export const connectCount = () => connects;
export const onConnect = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export async function connectWallet(
  venue: Pick<VenueWalletApi, 'challenge' | 'open'>,
  address: string,
  sign: (request: SignRequest) => Promise<SignResult>,
  onMessage?: (message: string) => void,
): Promise<ConnectResult> {
  const challenge = await venue.challenge({ address, origin: window.location.origin });
  if (!challenge.ok) return { status: 'refused', failure: challenge };
  onMessage?.(challenge.data.message);
  const signed = await sign({ kind: 'message', message: challenge.data.message, opens: 'trading' });
  if (signed.status !== 'signed') return signed;
  const opened = await venue.open({ challenge: challenge.data.challenge, signature: signed.signature });
  if (!opened.ok) return { status: 'refused', failure: opened };
  connects += 1;
  for (const listener of listeners) listener();
  return { status: 'connected', connection: opened.data };
}
