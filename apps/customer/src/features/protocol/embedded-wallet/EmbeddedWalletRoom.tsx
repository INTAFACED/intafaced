import { useMemo } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Pane, PaneRow, useAppProduct } from '@intafaced/ui/app';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import type { RoomState } from '@intafaced/ui/lit/templates';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { clientRefusal, codeOf, embeddedRefusal, useEmbeddedWallet } from './use-embedded-wallet';
import { useWalletBackup } from './use-wallet-backup';
import { VenueDeposit } from './VenueDeposit';
import { venueDepositCopy } from './venue-deposit-copy';
import { TradingSession } from './TradingSession';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { FlowDesk } from '../wallet/FlowDesk';

export function EmbeddedWalletRoom() {
  const { timeZone } = usePreferences();
  const { t } = embeddedWalletCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const depositWords = venueDepositCopy.useCopy().t;
  const own = useEmbeddedWallet();
  const { api, userId, status, provider, wallet, client, connection, live, busy, refusal, notice, gasSponsorCode, create, connect } = own;
  const { name, exported, hideExported, exportKey, addRecovery } = useWalletBackup(own);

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

  const time = (iso: string) => stamp(iso, timeZone);
  const current = wallet ? 2 : busy ? 1 : 0;
  const steps = { labels: [t('stepCreate'), t('stepPasskey'), t('stepReady')], current };

  const opening = (
    <>
      {provider ? <p data-embedded-provider>{t('keptBy', { provider: name })}</p> : null}
      <p>{t('noSeed')}</p>
    </>
  );
  const facts = wallet ? (
    <>
      <h2>{t('walletTitle')}</h2>
      <dl>
        <div>
          <dt>{t('walletAddress')}</dt>
          <dd>
            <span data-embedded-address>{wallet.address}</span>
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
      <p data-embedded-record>{t('recordNote', { provider: name })}</p>
    </>
  ) : null;
  const venuePart = wallet ? (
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
  ) : null;
  const sessionPart =
    wallet && userId ? (
      <TradingSession
        api={api}
        userId={userId}
        wallet={wallet}
        client={client}
        providerFailure={(failure, nothingSent) => clientRefusal(failure, provider, t, nothingSent).body}
        t={t}
      />
    ) : null;
  const ownPart = wallet ? (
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
          <Button tone="primary" onClick={hideExported}>
            {t('exportHide')}
          </Button>
        </section>
      ) : null}
    </section>
  ) : null;
  const depositPart = wallet ? (
    <VenueDeposit
      api={api}
      wallet={wallet}
      client={client}
      gasSponsorCode={gasSponsorCode}
      providerFailure={(failure, nothingSent) => clientRefusal(failure, provider, t, nothingSent).body}
    />
  ) : null;
  const createButton = wallet ? null : (
    <Button tone="primary" aria-busy={busy || undefined} disabled={busy} onClick={() => void create()}>
      {busy ? t('creating') : t('create')}
    </Button>
  );
  const summaryLines = [t('summaryOne'), t('summaryKey'), t('summaryDevice')];

  if (desktop)
    return (
      <div className="wl-flow" data-route="wallet">
        <FlowDesk
          title={t('title')}
          description={t('description')}
          back={
            <a className="wl-link" href="/wallet">
              {t('backToWallet')}
            </a>
          }
          state={state}
          steps={steps}
          sideLabel={t('summaryTitle')}
          side={
            <Pane title={t('summaryTitle')} testId="embedded-desk-summary">
              {summaryLines.map((line) => (
                <p key={line} className="wl-note">
                  {line}
                </p>
              ))}
            </Pane>
          }
          testId="embedded-desk"
        >
          <PaneRow cols={wallet ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)'}>
            <Pane
              testId="embedded-desk-wallet"
              foot={
                createButton ? (
                  <div className="wl-keys" data-start="">
                    {createButton}
                  </div>
                ) : undefined
              }
            >
              <section data-panel="embedded-wallet">
                {opening}
                {facts}
              </section>
            </Pane>
            {venuePart ? <Pane testId="embedded-desk-venue">{venuePart}</Pane> : null}
          </PaneRow>
          {wallet ? null : (
            <Pane title={t('deskSoonTitle')} flush testId="embedded-desk-soon">
              <table className="wl-table wl-table--side wl-table--checks">
                <thead>
                  <tr>
                    <th scope="col">{t('deskColPart')}</th>
                    <th scope="col">{t('deskColWhat')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      [t('walletTitle'), t('recordNote', { provider: name })],
                      [t('venueTitle'), t('venueNote')],
                      [t('sessionTitle'), t('deskSoonSession')],
                      [t('ownTitle'), t('ownNote', { provider: name })],
                      [depositWords('title'), depositWords('intro')],
                    ] as const
                  ).map(([part, what]) => (
                    <tr key={part}>
                      <th scope="row">{part}</th>
                      <td>{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Pane>
          )}
          {sessionPart ? <Pane testId="embedded-desk-session">{sessionPart}</Pane> : null}
          {wallet ? (
            <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
              <Pane testId="embedded-desk-own">{ownPart}</Pane>
              <Pane testId="embedded-desk-deposit">{depositPart}</Pane>
            </PaneRow>
          ) : null}
        </FlowDesk>
      </div>
    );

  return (
    <div className="desk-room">
      <FlowTemplate
        title={t('title')}
        description={t('description')}
        roomAction={<a href="/wallet">{t('backToWallet')}</a>}
        state={state}
        steps={steps}
        step={
          <>
            <section data-panel="embedded-wallet">
              {opening}
              {wallet ? (
                <>
                  {facts}
                  {venuePart}
                  {sessionPart}
                  {ownPart}
                </>
              ) : null}
            </section>
            {depositPart}
          </>
        }
        actions={createButton}
        summary={
          <div>
            <h2>{t('summaryTitle')}</h2>
            {summaryLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        }
      />
    </div>
  );
}
