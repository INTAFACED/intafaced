import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import type { SignRequest, SignResult } from '../wallet/eip1193';
import { createVenueWalletApi, type VenueConnection, type VenueWalletApi } from './venue-wallet-api';
import { venueWalletCopy, type VenueWalletCopyKey } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];
export type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function codeOf(failure: Failed): string | undefined {
  return failure.code ?? /^([a-z_]+\.[a-z_.]+):/.exec(failure.message ?? '')?.[1];
}

export const OWN_WALLET_ONLY = 'trade.venue.withdraw_own_wallet_only';

export function venueRefusal(failure: Failed, t: T): Refusal {
  const code = codeOf(failure);
  const reference = code ?? failure.reason;
  const said = (title: VenueWalletCopyKey, body: VenueWalletCopyKey): Refusal => ({
    variant: 'refused',
    title: t(title as 'sanctionedTitle'),
    body: t(body as 'sanctionedBody'),
    reference,
  });
  switch (code) {
    case 'protocol.wallet_sanctioned':
      return said('sanctionedTitle', 'sanctionedBody');
    case 'protocol.wallet_sanctions_unset':
      return said('sanctionsUnsetTitle', 'sanctionsUnsetBody');
    case 'denied.region_blocked':
      return { variant: 'refused', title: t('regionTitle'), body: t('regionBody', { reason: failure.message ?? code }), reference };
    case 'protocol.wallet_session_unset':
    case 'protocol.wallet_session_origin_unlisted':
    case 'protocol.venue_connection_ttl_unset':
      return said('unsetTitle', 'unsetBody');
    case 'protocol.wallet_signature_not_owner':
      return said('signatureTitle', 'signatureBody');
    case 'protocol.wallet_challenge_invalid':
    case 'protocol.venue_challenge_used':
      return said('staleTitle', 'staleBody');
    case 'protocol.venue_connection_expired':
      return said('expiredRefusedTitle', 'expiredRefusedBody');
    case 'protocol.venue_connection_none':
      return said('noneTitle', 'noneBody');
    case 'trade.user_venue_off':
      return said('venueTitle', 'venueBody');
    case 'trade.venue.venue_down':
      return said('venueDownTitle', 'venueDownBody');
    case 'trade.venue.signature_mismatch':
      return said('signatureTitle', 'signatureBody');
    case OWN_WALLET_ONLY:
      return { ...said('ownWalletTitle', 'ownWalletBody'), action: { label: t('ownWalletVerify'), href: '/verification' } };
    case 'trade.venue.insufficient_balance':
      return said('insufficientTitle', 'insufficientBody');
    case 'identity.step_up_required':
    case 'identity.step_up_unavailable':
      return said('stepUpRefusedTitle', 'stepUpRefusedBody');
    default:
      if (code?.startsWith('trade.venue.')) return said('withdrawRefusedTitle', 'withdrawRefusedBody');
      return {
        variant: failure.reason === 'unreachable' || failure.reason === 'uncertain' ? 'unreachable' : 'refused',
        title: t('otherTitle'),
        body: t('otherBody'),
        reference,
      };
  }
}

export type ConnectResult =
  { status: 'connected'; connection: VenueConnection } | { status: 'refused'; failure: Failed } | Exclude<SignResult, { status: 'signed' }>;

let connects = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useConnects = () =>
  useSyncExternalStore(
    subscribe,
    () => connects,
    () => connects,
  );

export async function connectWallet(
  venue: Pick<VenueWalletApi, 'challenge' | 'open'>,
  address: string,
  sign: (request: SignRequest) => Promise<SignResult>,
  onMessage?: (message: string) => void,
): Promise<ConnectResult> {
  const challenge = await venue.challenge({ address, origin: window.location.origin });
  if (!challenge.ok) return { status: 'refused', failure: challenge };
  onMessage?.(challenge.data.message);
  const signed = await sign({ kind: 'message', message: challenge.data.message });
  if (signed.status !== 'signed') return signed;
  const opened = await venue.open({ challenge: challenge.data.challenge, signature: signed.signature });
  if (!opened.ok) return { status: 'refused', failure: opened };
  connects += 1;
  for (const listener of listeners) listener();
  return { status: 'connected', connection: opened.data };
}

export type WalletConnected = { ok: true } | { ok: false; detail: string | null };

export function useConnectWallet(sign: (request: SignRequest) => Promise<SignResult>): (address: string) => Promise<WalletConnected> {
  const { t } = venueWalletCopy.useCopy();
  const { api } = useSession();
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  return useCallback(
    async (address) => {
      const result = await connectWallet(venue, address, sign);
      if (result.status === 'connected') return { ok: true };
      if (result.status === 'rejected') return { ok: false, detail: null };
      if (result.status === 'refused') return { ok: false, detail: String(venueRefusal(result.failure, t).body) };
      return { ok: false, detail: result.status === 'failed' ? result.message : t('walletFailedBody') };
    },
    [venue, sign, t],
  );
}
