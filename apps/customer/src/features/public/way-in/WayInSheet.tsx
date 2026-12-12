import { useState } from 'react';
import { Key, Lines, Skel } from '@intafaced/ui/app';
import { accountStatusSchema, type AccountStatus } from '@intafaced/contracts/identity-account-status';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { betaRooms } from '../../../app/beta-volt';
import { navigate } from '../../../app/location';
import { closeWayIn, DESK_PATH, type SignUpTicket, type WayIn } from '../../../app/way-in';
import { callAs } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { VerificationTradingChecks } from '../../account';
import { ConnectedUntil, WalletProvider, YourWallet, type ConnectedWallet } from '../../protocol';
import { useSession } from '../../session';
import { useVenueMode } from '../../trade';
import { publicAuthHref } from '../auth-context';
import { FrozenByYou } from '../FrozenByYou';
import { RecoveryCodeUsed } from '../RecoveryCodeUsed';
import { AboutYou } from './AboutYou';
import { SignInStep, type SignInCard } from './SignInStep';
import { wayInCopy } from './way-in-copy';
import { WayInFoot, WayInFrame, WayInRefusal } from './WayInFrame';

type Step = SignInCard | 'about' | 'signedIn' | 'wallet' | 'done' | 'checks';
const TITLES = {
  start: 'startTitle',
  code: 'codeTitle',
  second: 'secondTitle',
  device: 'deviceTitle',
  about: 'aboutTitle',
  signedIn: 'startTitle',
  wallet: 'walletTitle',
  done: 'doneTitle',
  checks: 'aboutTitle',
} as const satisfies Record<Step, string>;
const CARD: Partial<Record<Step, number>> = { start: 1, code: 2, about: 3, wallet: 4 };

export default function WayInSheet({ way }: { way: WayIn }) {
  const { t } = wayInCopy.useCopy();
  const { userId, renew } = useSession();
  const [step, setStep] = useState<Step>(way.step);
  const [signUp, setSignUp] = useState<SignUpTicket | null>(way.step === 'about' ? way.signUp : null);
  const [left, setLeft] = useState<number | undefined>(undefined);
  const context: { returnTo?: string | undefined; invite?: string | undefined } = way.step === 'checks' ? {} : way;

  const leave = (to?: string) => {
    const onSignIn = location.pathname.startsWith('/login');
    const back =
      to ??
      (context.invite ? `/invite?token=${encodeURIComponent(context.invite)}` : (context.returnTo ?? (onSignIn ? DESK_PATH : undefined)));
    closeWayIn({ changed: userId !== null });
    if (back && back !== location.pathname + location.search + location.hash) navigate(back, onSignIn);
  };

  return (
    <WayInFrame title={t(TITLES[step])} closeLabel={t('close')} card={CARD[step]} onClose={() => (userId ? leave() : closeWayIn())}>
      {step === 'start' || step === 'code' || step === 'second' || step === 'device' ? (
        <SignInStep
          email={way.step === 'start' ? way.email : undefined}
          onCard={setStep}
          onNew={(next) => {
            setSignUp(next);
            setStep('about');
          }}
          onSignedIn={(codesLeft) => {
            setLeft(codesLeft);
            setStep('signedIn');
          }}
          onPassword={() => {
            closeWayIn();
            navigate(
              publicAuthHref(
                {
                  destination: context.returnTo ?? location.pathname + location.search,
                  hasReturn: Boolean(context.returnTo) || !context.invite,
                  invite: context.invite,
                },
                '/login',
              ),
            );
          }}
        />
      ) : step === 'about' && signUp ? (
        <AboutYou signUp={signUp} invite={context.invite} onOpened={(cleared) => (cleared ? setStep('wallet') : leave())} />
      ) : step === 'signedIn' ? (
        <SignedIn left={left} onDone={() => leave()} onSecurity={() => leave('/uc/safe')} />
      ) : step === 'checks' ? (
        <VerificationTradingChecks
          disabled={!userId}
          onDone={(state) => {
            if (state === 'cleared') void renew().then(() => leave());
          }}
        />
      ) : (
        <WalletStep onReady={() => setStep('done')} onOpen={leave} invited={Boolean(context.invite)} />
      )}
    </WayInFrame>
  );
}

function SignedIn({ left, onDone, onSecurity }: { left: number | undefined; onDone: () => void; onSecurity: () => void }) {
  const { api, userId } = useSession();
  const [toldCodes, setToldCodes] = useState(false);
  const status = useResource(
    (signal) => (userId ? callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal }) : held<AccountStatus>()),
    `way-in-status:${userId ?? 'out'}:${keyOf(api)}`,
  ).resource;
  const freeze = status.status === 'ready' ? status.data.restrictions.find((entry) => entry.kind === 'self_freeze') : undefined;
  const codes = left !== undefined && !toldCodes;
  useWhenSet(userId && status.status !== 'loading' && !freeze && !codes ? userId : null, onDone);
  if (codes) return <RecoveryCodeUsed heading="h2" left={left} onContinue={() => setToldCodes(true)} onSecurity={onSecurity} />;
  return freeze ? <FrozenByYou freeze={freeze} onContinue={onDone} onSecurity={onSecurity} /> : null;
}

function WalletStep({ onReady, onOpen, invited }: { onReady: () => void; onOpen: (to?: string) => void; invited: boolean }) {
  const { t } = wayInCopy.useCopy();
  const venue = useVenueMode();
  const chainId = venue.mode === 'on' && venue.status.available && venue.status.chainId ? venue.status.chainId : undefined;
  if (venue.mode === 'checking')
    return venue.retrying ? <WayInRefusal role="status">{t('walletWaiting')}</WayInRefusal> : <Skel rows={2} />;
  return (
    <WalletProvider chainId={chainId} scope="way-in">
      <YourWallet foot={(key) => <WayInFoot label={t('cardOf', { n: 4, of: 4 })}>{key}</WayInFoot>}>
        {(wallet) => <YouAreIn wallet={wallet} onReady={onReady} onOpen={onOpen} invited={invited} />}
      </YourWallet>
    </WalletProvider>
  );
}

function YouAreIn({
  wallet,
  onReady,
  onOpen,
  invited,
}: {
  wallet: ConnectedWallet;
  onReady: () => void;
  onOpen: (to?: string) => void;
  invited: boolean;
}) {
  const { t } = wayInCopy.useCopy();
  useWhenSet(wallet.address, onReady);
  const desk = () =>
    onOpen(invited ? undefined : location.pathname.startsWith('/trade/') ? location.pathname + location.search : DESK_PATH);
  return (
    <div className="app-wi__form" data-testid="way-in-done">
      <div className="app-box">
        <Lines
          lines={[
            {
              label: t('walletTitle'),
              value: (
                <span className="app-mono app-wi__addr" data-embedded-address>
                  {wallet.address}
                </span>
              ),
            },
          ]}
        />
      </div>
      {wallet.expiresAt ? <ConnectedUntil at={wallet.expiresAt} /> : null}
      {betaRooms() ? (
        <>
          <div className="app-wi__arrival">
            <p className="app-head">{t('fundsComing')}</p>
            <p className="app-wi__lede">{t('fundsNote')}</p>
          </div>
          <WayInFoot>
            <Key variant="lime" onClick={desk}>
              {t(invited ? 'continue' : 'openDesk')}
            </Key>
          </WayInFoot>
        </>
      ) : (
        <WayInFoot
          label={
            <Key variant="grey" onClick={desk}>
              {t('lookAround')}
            </Key>
          }
        >
          <Key variant="lime" onClick={() => onOpen(wallet.made ? '/wallet/embedded' : '/wallet/venue')}>
            {t('addFunds')}
          </Key>
        </WayInFoot>
      )}
    </div>
  );
}
