import { useState } from 'react';
import { CardNote, ChoiceRow, Fail, Icon, Key, Lines, Row, Rows, ShortAddress, StatusWord, Tag, type Line } from '@intafaced/ui/app';
import { useWhenSet } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import type { Refusal } from '@intafaced/ui/lit/templates';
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
  network,
  settled,
  choosingAgain = false,
  onChosen,
  onMade,
}: {
  children: (connected: ConnectedWallet) => React.ReactNode;
  foot?: (key: React.ReactNode) => React.ReactNode;
  network?: string | undefined;
  settled?: React.ReactNode;
  /** The made wallet's card was left for the choice, to connect another instead. */
  choosingAgain?: boolean;
  onChosen?: () => void;
  onMade?: () => void;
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

  useWhenSet(made.wallet?.address ?? null, () => onMade?.());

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

  const wrongNetwork = address !== null && own.guard?.ok === false ? own.guard : null;
  const reading = made.status.resource.status === 'loading';
  const problem = ownProblem ?? (choosing || wrongNetwork ? own.problem : null);
  const refused = (
    <>
      {made.refusal ? <Problem refusal={made.refusal} /> : null}
      {problem ? (
        <div className="app-box">
          <Fail name={problem} />
        </div>
      ) : null}
    </>
  );
  if (made.wallet && !choosingAgain)
    return (
      <div className="app-wi__form" data-panel="your-wallet">
        <div className="app-box">
          <Rows>
            <li>
              <Row
                size="card"
                lead={<Icon name="wallet" small />}
                name={
                  <>
                    {t('walletTitle')} {made.wallet.test ? <Tag test>TEST</Tag> : null}
                  </>
                }
                sub={<ShortAddress address={made.wallet.address} data-embedded-address />}
                trailing={<StatusWord tone="done">{t('cardMade')}</StatusWord>}
              />
            </li>
            <li>
              <Row
                size="card"
                lead={<Icon name="trade" small />}
                name={t('venueConnect')}
                sub={t('cardOneSignature')}
                trailing={<StatusWord tone="waiting">{t('cardNotConnected')}</StatusWord>}
              />
            </li>
          </Rows>
        </div>
        <CardNote quiet icon="passkey" name={t('noSeed')} sub={made.provider?.capabilities?.recovery ? t('cardRecovery') : undefined} />
        {refused}
        {foot(
          <Key
            variant="lime"
            disabled={!made.client}
            aria-disabled={made.busy || undefined}
            onClick={() => !made.busy && void made.connect()}
          >
            {t('cardSign')}
          </Key>,
        )}
      </div>
    );

  const facts: Line[] = [];
  if (!choosing && made.provider)
    facts.push({
      label: t('cardKeptAt'),
      value: (
        <>
          <span data-embedded-provider>{providerName(made.provider, t)}</span>
          {made.provider.test ? <Tag test>TEST</Tag> : null}
        </>
      ),
    });
  if (!choosing) facts.push({ label: t('cardWhoSigns'), value: t('cardOnlyYou') });
  if (network) facts.push({ label: t('cardNetwork'), value: network });
  const only = others.length === 1 ? others[0] : undefined;
  return (
    <div className="app-wi__form" data-panel="your-wallet">
      <p className="app-wi__lede">{t('cardBody')}</p>
      <div className="app-box">
        <div role="radiogroup" aria-label={t('walletTitle')} className="app-wi__pick">
          <ChoiceRow name="wallet" value="create" checked={!choosing} sub={t('cardNoSeed')} onChoose={() => setChoosing(false)}>
            {t('create')}
          </ChoiceRow>
          <ChoiceRow name="wallet" value="own" checked={choosing} sub={t('cardOwnSub')} onChoose={() => setChoosing(true)}>
            {t('cardOwn')}
          </ChoiceRow>
        </div>
        {facts.length > 0 ? <Lines lines={facts} /> : null}
      </div>
      {choosing && !address && others.length > 1 ? (
        <div className="app-box">
          <Rows>
            {others.map((entry) => (
              <li key={entry.info.uuid}>
                <Row
                  size="one"
                  lead={<Icon name="wallet" small />}
                  name={t('cardOwnNamed', { name: entry.info.name })}
                  chevron
                  onPress={() => own.status !== 'connecting' && void own.connect(entry)}
                />
              </li>
            ))}
          </Rows>
        </div>
      ) : null}
      {choosing && !address && others.length === 0 ? (
        <div className="app-box">
          <Fail name={t('cardOwnNone')} />
        </div>
      ) : null}
      {choosing && wrongNetwork ? (
        <div className="app-box" data-venue-network="chain_mismatch">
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
      {refused}
      {settled}
      {foot(
        !choosing ? (
          made.wallet ? (
            <Key variant="lime" onClick={onChosen}>
              {t('cardUseMade')}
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
          )
        ) : address ? (
          <Key variant="lime" disabled={wrongNetwork !== null} aria-disabled={signing || undefined} onClick={() => void signOwn()}>
            {t('cardSign')}
          </Key>
        ) : only ? (
          <Key
            variant="lime"
            aria-disabled={own.status === 'connecting' || undefined}
            onClick={() => own.status !== 'connecting' && void own.connect(only)}
          >
            {t('cardOwnNamed', { name: only.info.name })}
          </Key>
        ) : null,
      )}
    </div>
  );
}

export function ConnectedUntil({ at }: { at: string }) {
  const { t } = embeddedWalletCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <span>
      {t('venueConnected')}{' '}
      <time dateTime={at} data-testid="embedded-venue-expires">
        {stamp(at, timeZone)}
      </time>
    </span>
  );
}
