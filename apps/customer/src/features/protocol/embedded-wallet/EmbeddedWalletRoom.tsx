// volt-room: /wallet/embedded
import { useMemo, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Tag } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import type { RoomState } from '@intafaced/ui/lit/templates';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { clientRefusal, codeOf, embeddedRefusal, providerName, useEmbeddedWallet } from './use-embedded-wallet';
import { VenueDeposit } from './VenueDeposit';
import { TradingSession } from './TradingSession';
import { localeDateTime } from '@intafaced/i18n/display';

/**
 * /wallet/embedded (J-wallet-22, OWNER 237), on the flow template: the signed-in person gets their own self-custody
 * wallet with a passkey and no seed phrase. The room names the provider (where the key is kept), makes the passkey on
 * this device, and asks svc-protocol to have the provider make the person's one wallet; svc-protocol records only the
 * address and the provider's wallet id. Connecting to the venue reuses J-wallet-09's connection: the message is signed by
 * the wallet at the provider, after the person's passkey. Export and recovery are the provider's own, after the passkey;
 * the exported key is shown here, once (the provider refuses a second export: J-dex-protocol-08 #9), and never sent to INTAFACED. The trading session (J-wallet-22 #8, TradingSession.tsx): one
 * approval by this wallet, after the passkey, for a fresh session key on this device that trades and never withdraws.
 */

export function EmbeddedWalletRoom() {
  const { t } = embeddedWalletCopy.useCopy();
  const {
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
    gasSponsorCode,
    once,
    create,
    connect,
  } = useEmbeddedWallet();
  const [exported, setExported] = useState<string | null>(null);
  const name = providerName(provider, t);

  const exportKey = () =>
    once(async () => {
      if (!wallet || !client) return;
      const result = await client.exportKey(wallet.providerWalletId);
      if (!result.ok) {
        setExported(null);
        return setRefusal(clientRefusal(result.failure, provider, t, result.nothingSent));
      }
      setExported(result.data.privateKey);
    });

  const addRecovery = () =>
    once(async () => {
      if (!wallet || !client) return;
      const result = await client.addRecoveryPasskey(wallet.providerWalletId);
      if (!result.ok) return setRefusal(clientRefusal(result.failure, provider, t, result.nothingSent));
      setNotice(t('recoveryAdded', { provider: name, count: String(result.data.passkeys) }));
    });

  const state: RoomState = useMemo(() => {
    if (!userId)
      return {
        kind: 'refused',
        refusal: {
          variant: 'refused',
          title: t('signedOutTitle'),
          body: t('signedOutBody'),
          action: { label: t('signIn'), href: '/login?redirect=%2Fwallet%2Fembedded' },
        },
      };
    if (status.resource.status === 'loading') return { kind: 'loading' };
    if (status.resource.status === 'failed') {
      const failure = status.resource.failure;
      // A visitor from a blocked region: the refusal with its reason, and Create with a passkey, which is refused the same way.
      if (codeOf(failure) === 'denied.region_blocked')
        return { kind: 'ready', partial: { missing: refusal ?? embeddedRefusal(failure, null, t) } };
      return {
        kind: 'refused',
        refusal: {
          variant: 'unreachable',
          title: t('readFailedTitle'),
          body: t('readFailedBody'),
          reference: codeOf(failure),
          action: { label: t('tryAgain'), href: '/wallet/embedded', onPress: status.reload },
        },
      };
    }
    if (refusal) return { kind: 'ready', partial: { missing: refusal } };
    return { kind: 'ready' };
  }, [userId, status.resource, status.reload, refusal, t]);

  const time = (iso: string) => localeDateTime(new Date(iso));
  const current = wallet ? 2 : busy ? 1 : 0;

  return (
    <FlowTemplate
      title={t('title')}
      description={t('description')}
      roomAction={<a href="/wallet">{t('backToWallet')}</a>}
      state={state}
      steps={{ labels: [t('stepCreate'), t('stepPasskey'), t('stepReady')], current }}
      step={
        <>
          <section data-panel="embedded-wallet">
            {provider ? <p data-embedded-provider>{t('keptBy', { provider: name })}</p> : null}
            <p>{t('noSeed')}</p>
            {wallet ? (
              <>
                <h2>{t('walletTitle')}</h2>
                <dl>
                  <div>
                    <dt>{t('walletAddress')}</dt>
                    <dd>
                      <span data-embedded-address>{wallet.address}</span>{' '}
                      {wallet.test ? (
                        <Tag tone="neutral" data-test-label>
                          TEST
                        </Tag>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('walletProvider')}</dt>
                    <dd>{name}</dd>
                  </div>
                  <div>
                    <dt>{t('walletId', { provider: name })}</dt>
                    <dd data-embedded-wallet-id>{wallet.providerWalletId}</dd>
                  </div>
                </dl>
                {wallet.test ? <p>{t('testWallet')}</p> : null}
                <p data-embedded-record>{t('recordNote', { provider: name })}</p>
                <section aria-label={t('venueTitle')}>
                  <h2>{t('venueTitle')}</h2>
                  {connection ? (
                    <p>
                      {t('venueConnected')}{' '}
                      <time dateTime={connection.expiresAt} data-testid="embedded-venue-expires">
                        {time(connection.expiresAt)}
                      </time>
                    </p>
                  ) : null}
                  {connection && !live ? <p role="status">{t('venueExpired')}</p> : null}
                  <p>{t('venueNote')}</p>
                  {!live ? (
                    <Button tone="primary" disabled={busy || !client} onClick={() => void connect()}>
                      {connection ? t('venueSignAgain') : t('venueConnect')}
                    </Button>
                  ) : null}
                </section>
                {userId ? (
                  <TradingSession
                    api={api}
                    userId={userId}
                    wallet={wallet}
                    client={client}
                    providerFailure={(failure, nothingSent) => clientRefusal(failure, provider, t, nothingSent).body}
                    t={t}
                  />
                ) : null}
                <section aria-label={t('ownTitle')}>
                  <h2>{t('ownTitle')}</h2>
                  <p>{t('ownNote', { provider: name })}</p>
                  {provider?.capabilities.export ? (
                    <>
                      <p data-export-once>{t('exportOnce', { provider: name })}</p>
                      <Button tone="primary" disabled={busy || !client} onClick={() => void exportKey()}>
                        {t('exportKey')}
                      </Button>
                    </>
                  ) : (
                    <p>{t('exportNone', { provider: name })}</p>
                  )}{' '}
                  {provider?.capabilities.recovery ? (
                    <Button tone="primary" disabled={busy || !client} onClick={() => void addRecovery()}>
                      {t('recoveryAdd')}
                    </Button>
                  ) : (
                    <p>{t('recoveryNone', { provider: name })}</p>
                  )}
                  {notice ? <p role="status">{notice}</p> : null}
                  {exported ? (
                    <section aria-label={t('exportTitle', { provider: name })} data-provider-export>
                      <h3>{t('exportTitle', { provider: name })}</h3>
                      <p>{t('exportWarning')}</p>
                      <pre data-exported-key>{exported}</pre>
                      <Button tone="primary" onClick={() => setExported(null)}>
                        {t('exportHide')}
                      </Button>
                    </section>
                  ) : null}
                </section>
              </>
            ) : null}
          </section>
          {wallet ? (
            // Its own panel, beside the wallet's: Deposit to the venue (J-wallet-24).
            <VenueDeposit
              api={api}
              wallet={wallet}
              client={client}
              gasSponsorCode={gasSponsorCode}
              providerFailure={(failure, nothingSent) => clientRefusal(failure, provider, t, nothingSent).body}
            />
          ) : null}
        </>
      }
      actions={
        wallet ? null : (
          <Button tone="primary" aria-busy={busy || undefined} disabled={busy} onClick={() => void create()}>
            {busy ? t('creating') : t('create')}
          </Button>
        )
      }
      summary={
        <div>
          <h2>{t('summaryTitle')}</h2>
          <p>{t('summaryOne')}</p>
          <p>{t('summaryKey')}</p>
          <p>{t('summaryDevice')}</p>
        </div>
      }
    />
  );
}
