import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
import { localeDateTime } from '@intafaced/i18n/display';
import { useConnectWallet } from '../venue-wallet/connect-wallet';
import { NetworkSwitch } from '../venue-wallet/NetworkSwitch';
import { venueWalletCopy } from '../venue-wallet/venue-wallet-copy';
import { useWallet } from '../wallet/WalletProvider';
import { EMBEDDED_WALLET_RDNS } from './embedded-provider';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { providerName, useEmbeddedWallet } from './use-embedded-wallet';

function Problem({ refusal }: { refusal: Refusal }) {
  return (
    <div className="lt-refusal" role="alert">
      <h3 className="lt-refusal-title">{refusal.title}</h3>
      <p className="lt-refusal-body">{refusal.body}</p>
      {refusal.reference ? <small className="lt-ref">{refusal.reference}</small> : null}
    </div>
  );
}

/** `made`: the wallet made here, not one the person brought. */
export type ConnectedWallet = { address: string; made: boolean; expiresAt: string | null };

/**
 * "Your wallet", the sign-up sheet's last card (J-wallet-22 #1 to #4): make the one wallet with a passkey, or connect the
 * one the person uses (J-wallet-09), then one signature connects it to the venue account. Stands in a `WalletProvider`.
 */
export function YourWallet({ children }: { children: (connected: ConnectedWallet) => React.ReactNode }) {
  const { t } = embeddedWalletCopy.useCopy();
  const own = useWallet();
  const venue = venueWalletCopy.useCopy();
  const connectOwn = useConnectWallet(own.sign);
  const made = useEmbeddedWallet();
  const [choosing, setChoosing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [ownProblem, setOwnProblem] = useState<string | null>(null);
  const [ownConnected, setOwnConnected] = useState<string | null>(null);

  if (ownConnected) return children({ address: ownConnected, made: false, expiresAt: null });
  if (made.wallet && made.live && made.connection)
    return children({ address: made.wallet.address, made: true, expiresAt: made.connection.expiresAt });

  const others = own.wallets.filter((entry) => entry.info.rdns !== EMBEDDED_WALLET_RDNS);
  const address = own.status === 'connected' && own.connected?.info.rdns !== EMBEDDED_WALLET_RDNS ? own.address : null;
  const signOwn = async () => {
    if (!address || signing) return;
    setSigning(true);
    setOwnProblem(null);
    const result = await connectOwn(address);
    setSigning(false);
    if (result.ok) setOwnConnected(address);
    else setOwnProblem(result.detail ?? venue.t('rejectedBody'));
  };

  return (
    <div className="lt-stack" data-panel="your-wallet">
      <p>{t('cardBody')}</p>
      <p className="lt-muted">{t('cardNoSeed')}</p>
      {made.provider ? (
        <p className="lt-muted" data-embedded-provider>
          {t('keptBy', { provider: providerName(made.provider, t) })}
        </p>
      ) : null}
      {made.wallet ? (
        <>
          <p>
            <span data-embedded-address>{made.wallet.address}</span>
            {made.wallet.test ? <span className="lt-test"> TEST</span> : null}
          </p>
          <p>{t('cardMade')}</p>
          <Button tone="primary" size="lg" block disabled={made.busy || !made.client} onClick={() => void made.connect()}>
            {t('cardSign')}
          </Button>
        </>
      ) : (
        <Button
          tone="primary"
          size="lg"
          block
          aria-busy={made.busy || undefined}
          disabled={made.busy || made.status.resource.status === 'loading'}
          onClick={() => void made.create()}
        >
          {made.busy ? t('creating') : t('cardCreate')}
        </Button>
      )}
      {made.refusal ? <Problem refusal={made.refusal} /> : null}
      {address ? (
        <>
          <NetworkSwitch guard={own.guard} problem={own.problem} onSwitch={() => void own.switchNetwork()} t={venue.t} />
          <Button tone="secondary" block disabled={signing || own.guard?.ok === false} onClick={() => void signOwn()}>
            {t('cardSign')}
          </Button>
        </>
      ) : choosing ? (
        others.length > 0 ? (
          others.map((entry) => (
            <Button
              key={entry.info.uuid}
              tone="secondary"
              block
              disabled={own.status === 'connecting'}
              onClick={() => void own.connect(entry)}
            >
              {t('cardOwnNamed', { name: entry.info.name })}
            </Button>
          ))
        ) : (
          <p className="lt-refusal" role="alert">
            {t('cardOwnNone')}
          </p>
        )
      ) : (
        <Button
          tone="secondary"
          block
          onClick={() => {
            setChoosing(true);
            // One wallet in the browser: there is nothing to choose.
            if (others.length === 1) void own.connect(others[0]!);
          }}
        >
          {t('cardOwn')}
        </Button>
      )}
      {(ownProblem ?? (choosing ? own.problem : null)) ? (
        <p className="lt-refusal" role="alert">
          {ownProblem ?? own.problem}
        </p>
      ) : null}
    </div>
  );
}

/** When the connection ends, as the wallet room says it (J-wallet-09 #2). */
export function ConnectedUntil({ at }: { at: string }) {
  const { t } = embeddedWalletCopy.useCopy();
  return (
    <p className="lt-muted">
      {t('venueConnected')}{' '}
      <time dateTime={at} data-testid="embedded-venue-expires">
        {localeDateTime(new Date(at))}
      </time>
    </p>
  );
}
