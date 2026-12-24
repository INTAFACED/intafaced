import { useMemo, useRef, useState } from 'react';
import type { Refusal } from '@intafaced/ui/lit/templates';
import {
  GAS_SPONSOR_UNSET,
  type ProtocolEmbeddedWalletProvider,
  type ProtocolEmbeddedWalletRecord,
  type ProtocolEmbeddedWalletStatus,
} from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiResult } from '../../../shared/api';
import { useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createVenueWalletApi, readSharedVenueWalletStatus, type VenueConnection } from '../venue-wallet/venue-wallet-api';
import { venueWalletCopy } from '../venue-wallet/venue-wallet-copy';
import { venueRefusal } from '../venue-wallet/connect-wallet';
import { createEmbeddedWalletApi, forgetEmbeddedWalletStatus, readSharedEmbeddedStatus } from './embedded-wallet-api';
import { embeddedWalletCopy, type EmbeddedWalletCopyKey } from './embedded-wallet-copy';
import { noteEmbeddedWalletMade } from './EmbeddedWalletAnnouncer';
import { answerLost, codeOf, walletMaker } from './make-wallet';
import { embeddedWalletClient, type ClientFailure } from './provider-client';

type T = ReturnType<typeof embeddedWalletCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export const providerName = (provider: ProtocolEmbeddedWalletProvider | null, t: T) => provider?.displayName ?? t('walletProvider');

export function embeddedRefusal(failure: Failed, provider: ProtocolEmbeddedWalletProvider | null, t: T): Refusal {
  const code = codeOf(failure);
  const reference = code ?? failure.reason;
  const said = (title: EmbeddedWalletCopyKey, body: EmbeddedWalletCopyKey): Refusal => ({
    variant: 'refused',
    title: t(title as 'unsetTitle'),
    body: t(body as 'downBody', { provider: providerName(provider, t) }),
    reference,
  });
  switch (code) {
    case 'wallet.embedded_provider_unset':
      return said('unsetTitle', 'unsetBody');
    case 'wallet.embedded_provider_unwired':
      return said('unwiredTitle', 'unwiredBody');
    case 'wallet.embedded_provider_down':
      return { ...said('downTitle', 'downNothingBody'), variant: 'unreachable' };
    case 'wallet.embedded_wallet_mismatch':
      return said('mismatchTitle', 'mismatchBody');
    case 'denied.region_blocked':
      return { variant: 'refused', title: t('regionTitle'), body: t('regionBody', { reason: failure.message ?? code }), reference };
    default:
      if (answerLost(failure)) return { ...said('lostTitle', 'lostBody'), variant: 'unreachable' };
      return {
        variant: failure.reason === 'unreachable' ? 'unreachable' : 'refused',
        title: t('otherTitle'),
        body: t('otherBody'),
        reference,
      };
  }
}

export function clientRefusal(failure: ClientFailure, provider: ProtocolEmbeddedWalletProvider | null, t: T, nothingSent = false): Refusal {
  const name = providerName(provider, t);
  switch (failure) {
    case 'down':
      return {
        variant: 'unreachable',
        title: t('downTitle'),
        body: t(nothingSent ? 'downNothingBody' : 'downBody', { provider: name }),
        reference: 'wallet.embedded_provider_down',
      };
    case 'busy':
      return {
        variant: 'unreachable',
        title: t('busyTitle'),
        body: t('busyBody', { provider: name }),
        reference: 'wallet.embedded_provider_busy',
      };
    case 'refused':
      return { variant: 'refused', title: t('refusedTitle'), body: t('refusedBody', { provider: name }), reference: 'provider_refused' };
    case 'unsupported':
      return { variant: 'refused', title: t('unsupportedTitle'), body: t('unsupportedBody'), reference: 'passkey_unsupported' };
    case 'chain':
      return { variant: 'refused', title: t('chainTitle'), body: t('chainBody'), reference: 'chain_refused' };
    case 'in_doubt':
      return { variant: 'refused', title: t('inDoubtTitle'), body: t('inDoubtBody'), reference: 'wallet.send_in_doubt' };
    case 'spent':
      return { variant: 'refused', title: t('spentTitle'), body: t('spentBody', { provider: name }), reference: 'wallet.export_spent' };
    default:
      return { variant: 'refused', title: t('passkeyTitle'), body: t('passkeyBody'), reference: 'passkey_not_passed' };
  }
}

export function useEmbeddedWallet() {
  const { t } = embeddedWalletCopy.useCopy();
  const venueCopy = venueWalletCopy.useCopy();
  const { api, userId } = useSession();
  const embedded = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  const rawStatus = useResource<ProtocolEmbeddedWalletStatus>(
    (signal) =>
      userId
        ? readSharedEmbeddedStatus(api, signal)
        : Promise.resolve({
            ok: true as const,
            data: { provider: null, wallet: null, gasSponsor: { set: false as const, code: GAS_SPONSOR_UNSET } },
          }),
    `embedded-wallet:${userId ?? 'out'}`,
  );
  const status = useMemo(
    () => ({
      resource: rawStatus.resource,
      reload: () => {
        forgetEmbeddedWalletStatus(api);
        rawStatus.reload();
      },
    }),
    [api, rawStatus],
  );
  const connections = useResource(
    (signal) =>
      userId ? readSharedVenueWalletStatus(api, signal) : Promise.resolve({ ok: true as const, data: { connections: [], made: null } }),
    `embedded-wallet-venue:${userId ?? 'out'}`,
  );
  const [made, setMade] = useState<{ wallet: ProtocolEmbeddedWalletRecord; provider: ProtocolEmbeddedWalletProvider | null } | null>(null);
  const [opened, setOpened] = useState<VenueConnection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [make] = useState(() => walletMaker());

  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const provider = made?.provider ?? read?.provider ?? null;
  const wallet = made?.wallet ?? read?.wallet ?? null;
  const client = wallet && provider?.id !== wallet.provider ? null : embeddedWalletClient(provider, wallet, embedded.read);
  const listed = connections.resource.status === 'ready' ? connections.resource.data.connections : [];
  const fromServer = wallet ? listed.find((c) => c.address.toLowerCase() === wallet.address.toLowerCase()) : undefined;
  const connection = opened && wallet && opened.address === wallet.address ? opened : (fromServer ?? null);
  const [clock, setClock] = useState(() => Date.now());
  const expiresAt = connection ? Date.parse(connection.expiresAt) : null;
  const left = expiresAt === null ? 0 : expiresAt - clock;
  useTimeout(() => setClock(Date.now()), left > 0 ? Math.min(left + 250, 2_000_000_000) : null, `${expiresAt}:${clock}`);
  const live = connection !== null && connection.status === 'live' && expiresAt !== null && expiresAt > clock;

  async function once(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    setNotice(null);
    try {
      await work();
    } catch {
      setRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const create = () =>
    once(async () => {
      const result = await make(embedded);
      if (result.status === 'refused') return setRefusal(embeddedRefusal(result.failure, result.provider ?? provider, t));
      if (result.status === 'no_passkey') return setRefusal(clientRefusal(result.failure, result.provider, t, result.nothingSent));
      setMade({ wallet: result.wallet, provider: result.provider });
      if (result.before) return;
      if (!result.provider) status.reload();
      noteEmbeddedWalletMade();
    });

  const connect = () =>
    once(async () => {
      if (!wallet || !client) return;
      const challenge = await venue.challenge({ address: wallet.address, origin: window.location.origin });
      if (!challenge.ok) return setRefusal(venueRefusal(challenge, venueCopy.t));
      const signed = await client.signMessage(wallet.providerWalletId, challenge.data.message);
      if (!signed.ok) return setRefusal(clientRefusal(signed.failure, provider, t, signed.nothingSent));
      const result = await venue.open({ challenge: challenge.data.challenge, signature: signed.data.signature });
      if (!result.ok) return setRefusal(venueRefusal(result, venueCopy.t));
      setOpened(result.data);
      setClock(Date.now());
    });

  return {
    api,
    userId,
    status,
    provider,
    wallet,
    client,
    connection,
    connectionsRead: connections.resource.status !== 'loading',
    live,
    busy,
    refusal,
    setRefusal,
    notice,
    setNotice,
    gasSponsorCode: read?.gasSponsor.code ?? GAS_SPONSOR_UNSET,
    once,
    create,
    connect,
  };
}
