import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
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
import { SignInStep } from './SignInStep';
import { wayInCopy } from './way-in-copy';

type Step = 'start' | 'code' | 'about' | 'signedIn' | 'wallet' | 'done' | 'checks';
const TITLES = {
  start: 'startTitle',
  code: 'codeTitle',
  about: 'aboutTitle',
  signedIn: 'startTitle',
  wallet: 'walletTitle',
  done: 'doneTitle',
  checks: 'aboutTitle',
} as const satisfies Record<Step, string>;

/**
 * The way in, one sheet over the page the person is on: email and code, "About you" for a
 * new address, the wallet, "You're in.". Someone who already has an account is back where they were after the code.
 */
export default function WayInSheet({ way }: { way: WayIn }) {
  const { t } = wayInCopy.useCopy();
  const { userId, renew } = useSession();
  const [step, setStep] = useState<Step>(way.step);
  const [signUp, setSignUp] = useState<SignUpTicket | null>(way.step === 'about' ? way.signUp : null);
  const [left, setLeft] = useState<number | undefined>(undefined);
  const context: { returnTo?: string | undefined; invite?: string | undefined } = way.step === 'checks' ? {} : way;

  /** Back to the page the person was on or headed to; `to` names another. */
  const leave = (to?: string) => {
    const onSignIn = location.pathname.startsWith('/login');
    const back =
      to ??
      (context.invite ? `/invite?token=${encodeURIComponent(context.invite)}` : (context.returnTo ?? (onSignIn ? DESK_PATH : undefined)));
    closeWayIn({ changed: userId !== null });
    if (back && back !== location.pathname + location.search + location.hash) navigate(back, onSignIn);
  };

  return (
    <Dialog title={t(TITLES[step])} closeLabel={t('close')} data-testid="way-in" onClose={() => (userId ? leave() : closeWayIn())}>
      {step === 'start' || step === 'code' ? (
        <SignInStep
          email={way.step === 'start' ? way.email : undefined}
          onCodeStep={(open) => setStep(open ? 'code' : 'start')}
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
        // An account the trading checks hold or could not clear ends back on the desk, never on the wallet.
        <AboutYou signUp={signUp} invite={context.invite} onOpened={(cleared) => (cleared ? setStep('wallet') : leave())} />
      ) : step === 'signedIn' ? (
        <SignedIn left={left} onDone={() => leave()} onSecurity={() => leave('/uc/safe')} />
      ) : step === 'checks' ? (
        <VerificationTradingChecks
          disabled={!userId}
          onDone={(state) => {
            // The cleared account's next token trades: no second sign-in (J-cex-spot-01 #2).
            if (state === 'cleared') void renew().then(() => leave());
          }}
        />
      ) : (
        <WalletStep onReady={() => setStep('done')} onOpen={leave} invited={Boolean(context.invite)} />
      )}
    </Dialog>
  );
}

/** After a sign-in: a spent recovery code and the person's own freeze are said first (J-identity-05 #1, J-identity-11 #3). */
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
  const venue = useVenueMode();
  const chainId = venue.mode === 'on' && venue.status.available && venue.status.chainId ? venue.status.chainId : undefined;
  if (venue.mode === 'checking') return null;
  return (
    <WalletProvider chainId={chainId} scope="way-in">
      <YourWallet>{(wallet) => <YouAreIn wallet={wallet} onReady={onReady} onOpen={onOpen} invited={invited} />}</YourWallet>
    </WalletProvider>
  );
}

/** "You're in." (J-wallet-22 #4): the beta sends test money by itself; anywhere else the person adds their own. */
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
    <div className="lt-stack" data-testid="way-in-done">
      <p data-embedded-address>{wallet.address}</p>
      {wallet.expiresAt ? <ConnectedUntil at={wallet.expiresAt} /> : null}
      {betaRooms() ? (
        <>
          <p className="lt-strong">{t('fundsComing')}</p>
          <p className="lt-muted">{t('fundsNote')}</p>
          <Button tone="primary" size="lg" block onClick={desk}>
            {t(invited ? 'continue' : 'openDesk')}
          </Button>
        </>
      ) : (
        <>
          <Button tone="primary" size="lg" block onClick={() => onOpen(wallet.made ? '/wallet/embedded' : '/wallet/venue')}>
            {t('addFunds')}
          </Button>
          <Button tone="secondary" block onClick={desk}>
            {t('lookAround')}
          </Button>
        </>
      )}
    </div>
  );
}
