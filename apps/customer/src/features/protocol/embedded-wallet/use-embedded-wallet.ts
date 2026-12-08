import { useMemo, useRef, useState } from 'react';
import type { Refusal } from '@intafaced/ui/lit/templates';
import {
  GAS_SPONSOR_UNSET,
  type EmbeddedWalletPasskey,
  type ProtocolEmbeddedWalletProvider,
  type ProtocolEmbeddedWalletRecord,
} from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiResult } from '../../../shared/api';
import { useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createVenueWalletApi, type VenueConnection } from '../venue-wallet/venue-wallet-api';
import { venueWalletCopy } from '../venue-wallet/venue-wallet-copy';
import { venueRefusal } from '../venue-wallet/connect-wallet';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import { embeddedWalletCopy, type EmbeddedWalletCopyKey } from './embedded-wallet-copy';
import { noteEmbeddedWalletMade } from './EmbeddedWalletAnnouncer';
import { embeddedWalletClient, type ClientFailure } from './provider-client';

type T = ReturnType<typeof embeddedWalletCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function codeOf(failure: Failed): string | undefined {
  return failure.code ?? /^([a-z_]+\.[a-z_.]+):/.exec(failure.message ?? '')?.[1];
}

export const providerName = (provider: ProtocolEmbeddedWalletProvider | null, t: T) => provider?.displayName ?? t('walletProvider');

/** A service refusal in the room's own words. */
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
      return { ...said('unsetTitle', 'unsetBody'), reference: 'wallet.embedded_provider_unwired' };
    case 'wallet.embedded_provider_unwired':
      return said('unwiredTitle', 'unwiredBody');
    case 'wallet.embedded_provider_down':
      return { ...said('downTitle', 'downNothingBody'), variant: 'unreachable' };
    case 'wallet.embedded_wallet_mismatch':
      return said('mismatchTitle', 'mismatchBody');
    case 'denied.region_blocked':
      return { variant: 'refused', title: t('regionTitle'), body: t('regionBody', { reason: failure.message ?? code }), reference };
    default:
      return {
        variant: failure.reason === 'unreachable' || failure.reason === 'uncertain' ? 'unreachable' : 'refused',
        title: t('otherTitle'),
        body: t('otherBody'),
        reference,
      };
  }
}

/**
 * A failure at the provider or the passkey, on this device, in the room's words. The provider is named. A provider that
 * stopped answering is said to have done nothing only when that is known (`nothingSent`).
 */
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

/**
 * The signed-in person's own wallet (J-wallet-22): read, made with a passkey, and connected to the venue account. The
 * wallet room and the sign-up sheet's "Your wallet" card both use it, so there is one way to make the one wallet.
 */
export function useEmbeddedWallet() {
  const { t } = embeddedWalletCopy.useCopy();
  const venueCopy = venueWalletCopy.useCopy();
  const { api, userId } = useSession();
  const embedded = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  const status = useResource(
    (signal) =>
      userId
        ? embedded.status(signal)
        : Promise.resolve({
            ok: true as const,
            data: { provider: null, wallet: null, gasSponsor: { set: false as const, code: GAS_SPONSOR_UNSET } },
          }),
    `embedded-wallet:${userId ?? 'out'}`,
  );
  const connections = useResource(
    (signal) => (userId ? venue.status(signal) : Promise.resolve({ ok: true as const, data: { connections: [], made: null } })),
    `embedded-wallet-venue:${userId ?? 'out'}`,
  );
  // The wallet made or found on a press, with the provider svc-protocol names as keeping it: the status read before the
  // wallet existed names the setting's provider, which need not be the one that made it.
  const [made, setMade] = useState<{ wallet: ProtocolEmbeddedWalletRecord; provider: ProtocolEmbeddedWalletProvider | null } | null>(null);
  const [opened, setOpened] = useState<VenueConnection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // The passkey made on this device for a create that was then refused (provider down): a retry uses it again, so no
  // second passkey is left on the device for one wallet.
  const pendingPasskey = useRef<EmbeddedWalletPasskey | null>(null);

  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const provider = made?.provider ?? read?.provider ?? null;
  const wallet = made?.wallet ?? read?.wallet ?? null;
  // Never a signing client at a provider that does not keep the wallet: it holds no key for it and refuses every press.
  const client = wallet && provider?.id !== wallet.provider ? null : embeddedWalletClient(provider, wallet);
  const listed = connections.resource.status === 'ready' ? connections.resource.data.connections : [];
  const fromServer = wallet ? listed.find((c) => c.address.toLowerCase() === wallet.address.toLowerCase()) : undefined;
  const connection = opened && wallet && opened.address === wallet.address ? opened : (fromServer ?? null);
  // The page's clock moves on when the connection's expiry passes, so the room shows it expired and offers Sign again;
  // the service refuses on its own either way.
  const [clock, setClock] = useState(() => Date.now());
  const expiresAt = connection ? Date.parse(connection.expiresAt) : null;
  const left = expiresAt === null ? 0 : expiresAt - clock;
  useTimeout(() => setClock(Date.now()), left > 0 ? Math.min(left + 250, 2_000_000_000) : null, `${expiresAt}:${clock}`);
  const live = connection !== null && connection.status === 'live' && expiresAt !== null && expiresAt > clock;

  /** One flight at a time: a second press while the first has no answer does nothing. */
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
      // The wallet this person already has comes back first, before any passkey is made.
      const latest = await embedded.status();
      if (!latest.ok) return setRefusal(embeddedRefusal(latest, provider, t));
      if (latest.data.wallet) return setMade({ wallet: latest.data.wallet, provider: latest.data.provider });
      if (!latest.data.provider)
        return setRefusal(
          embeddedRefusal(
            { ok: false, reason: 'error', message: 'wallet.embedded_provider_unset:', code: 'wallet.embedded_provider_unset' },
            null,
            t,
          ),
        );
      const latestClient = embeddedWalletClient(latest.data.provider);
      if (!latestClient)
        return setRefusal(
          embeddedRefusal(
            { ok: false, reason: 'error', message: 'wallet.embedded_provider_unwired:', code: 'wallet.embedded_provider_unwired' },
            latest.data.provider,
            t,
          ),
        );
      let passkey = pendingPasskey.current;
      if (!passkey) {
        const made = await latestClient.createPasskey();
        if (!made.ok) return setRefusal(clientRefusal(made.failure, latest.data.provider, t, made.nothingSent));
        passkey = pendingPasskey.current = made.data;
      }
      const result = await embedded.create(passkey);
      if (!result.ok) {
        // A passkey the provider would not take is never offered again; any other refusal keeps it for the retry.
        if (codeOf(result) === 'wallet.embedded_wallet_mismatch') pendingPasskey.current = null;
        return setRefusal(embeddedRefusal(result, latest.data.provider, t));
      }
      pendingPasskey.current = null;
      // svc-identity may route this person to the TEST provider whatever the setting names: read back where it is kept.
      const kept = await embedded.status();
      const keptAt = kept.ok && kept.data.wallet?.address === result.data.wallet.address ? kept.data.provider : null;
      setMade({ wallet: result.data.wallet, provider: keptAt });
      if (!keptAt) status.reload();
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
