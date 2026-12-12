import { useState } from 'react';
import { Fail, Icon, Key, Lines, Note, Row, Rows, Tag } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import { localeDateTime } from '@intafaced/i18n/display';
import { useConnectWallet } from '../venue-wallet/connect-wallet';
import { networkLabel } from '../blockers';
import { venueWalletCopy } from '../venue-wallet/venue-wallet-copy';
import { useWallet } from '../wallet/WalletProvider';
import { EMBEDDED_WALLET_RDNS } from './embedded-provider';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { providerName, useEmbeddedWallet } from './use-embedded-wallet';

function Problem({ refusal }: { refusal: Refusal }) {
  return (
    <div className="app-box">
      <Fail
        name={refusal.title}
        sub={
          <>
            <span>{refusal.body}</span>
            {refusal.reference ? <span> · {refusal.reference}</span> : null}
          </>
        }
      />
    </div>
  );
}

export type ConnectedWallet = { address: string; made: boolean; expiresAt: string | null };

export function YourWallet({
  children,
  foot = (key) => key,
}: {
  children: (connected: ConnectedWallet) => React.ReactNode;
  foot?: (key: React.ReactNode) => React.ReactNode;
}) {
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

  const signsOwn = address !== null && !made.wallet;
  const wrongNetwork = address !== null && own.guard?.ok === false ? own.guard : null;
  const reading = made.status.resource.status === 'loading';
  const problem = ownProblem ?? (choosing || wrongNetwork ? own.problem : null);
  return (
    <div className="app-wi__form" data-panel="your-wallet">
      <p className="app-wi__lede">{t('cardBody')}</p>
      {made.wallet ? (
        <div className="app-box">
          <Lines
            lines={[
              {
                label: t('walletTitle'),
                value: (
                  <>
                    <span className="app-mono app-wi__addr" data-embedded-address>
                      {made.wallet.address}
                    </span>
                    {made.wallet.test ? <Tag test>TEST</Tag> : null}
                  </>
                ),
              },
            ]}
          />
          <Note name={t('cardMade')} />
        </div>
      ) : null}
      <div className="app-box">
        <Rows>
          {signsOwn ? (
            <li>
              <Row
                size="one"
                lead={<Icon name="key" small />}
                name={made.busy ? t('creating') : t('create')}
                chevron
                onPress={() => !made.busy && !reading && void made.create()}
              />
            </li>
          ) : null}
          {address ? (
            signsOwn || wrongNetwork ? null : (
              <li>
                <Row
                  size="one"
                  lead={<Icon name="plug" small />}
                  name={t('cardOwnNamed', { name: own.connected?.info.name ?? address })}
                  chevron
                  onPress={() => void signOwn()}
                />
              </li>
            )
          ) : choosing ? (
            others.map((entry) => (
              <li key={entry.info.uuid}>
                <Row
                  size="one"
                  lead={<Icon name="plug" small />}
                  name={t('cardOwnNamed', { name: entry.info.name })}
                  chevron
                  onPress={() => own.status !== 'connecting' && void own.connect(entry)}
                />
              </li>
            ))
          ) : (
            <li>
              <Row
                size="one"
                lead={<Icon name="plug" small />}
                name={t('cardOwn')}
                chevron
                onPress={() => {
                  setChoosing(true);
                  if (others.length === 1) void own.connect(others[0]!);
                }}
              />
            </li>
          )}
        </Rows>
        {!address && choosing && others.length === 0 ? <Fail name={t('cardOwnNone')} /> : null}
        {wrongNetwork ? (
          <div data-venue-network="chain_mismatch">
            <Fail
              name={venue.t('networkWrong', { name: networkLabel(wrongNetwork.configured).name })}
              action={
                <Key variant="grey" onClick={() => void own.switchNetwork()}>
                  {venue.t('switchNetwork')}
                </Key>
              }
            />
          </div>
        ) : null}
        <Note
          name={t('cardNoSeed')}
          sub={made.provider ? <span data-embedded-provider>{t('keptBy', { provider: providerName(made.provider, t) })}</span> : undefined}
        />
      </div>
      {made.refusal ? <Problem refusal={made.refusal} /> : null}
      {problem ? (
        <div className="app-box">
          <Fail name={problem} />
        </div>
      ) : null}
      {foot(
        signsOwn ? (
          <Key variant="lime" disabled={wrongNetwork !== null} aria-disabled={signing || undefined} onClick={() => void signOwn()}>
            {t('cardSign')}
          </Key>
        ) : made.wallet ? (
          <Key
            variant="lime"
            disabled={!made.client}
            aria-disabled={made.busy || undefined}
            onClick={() => !made.busy && void made.connect()}
          >
            {t('cardSign')}
          </Key>
        ) : (
          <Key
            variant="lime"
            disabled={reading}
            aria-disabled={made.busy || undefined}
            aria-busy={made.busy || undefined}
            onClick={() => !made.busy && void made.create()}
          >
            {made.busy ? t('creating') : t('create')}
          </Key>
        ),
      )}
    </div>
  );
}

export function ConnectedUntil({ at }: { at: string }) {
  const { t } = embeddedWalletCopy.useCopy();
  return (
    <p className="app-wi__lede">
      {t('venueConnected')}{' '}
      <time dateTime={at} data-testid="embedded-venue-expires">
        {localeDateTime(new Date(at))}
      </time>
    </p>
  );
}
