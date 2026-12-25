import { useState } from 'react';
import { Icon, Key, Lines, ShortAddress, Skel } from '@intafaced/ui/app';
import { accountStatusSchema, type AccountStatus } from '@intafaced/contracts/identity-account-status';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { IDENTITY_AUTH_OUTER_LOGIN } from '@intafaced/contracts/identity-auth-procedures';
import { betaRooms } from '../../../app/beta-volt';
import { currentReturnLocation, navigate } from '../../../app/location';
import { remembersNext } from '../../../app/front';
import { safeReturnTo } from '../../../app/navigation';
import { cameByTheFrontDoor, closeWayIn, DESK_PATH, type SignUpTicket, type WayIn } from '../../../app/way-in';
import { useVenueMarketStatesIf } from '../../../data/venue-market-states';
import { callAs } from '../../../shared/api';
import { unheard, useAskAgain } from '../../../shared/ask-again';
import { useMounted, useWhenSet } from '../../../shared/outside';
import { usePractice } from '../../../shared/practice';
import { practiceCopy } from '../../../shared/practice-copy';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { VerificationTradingChecks } from '../../account';
import { ConnectedUntil, WalletByItself, WalletProvider, YourWallet, type ConnectedWallet } from '../../protocol';
import { useSession } from '../../session';
import { useVenueMode } from '../../trade';
import { publicAuthHref } from '../auth-context';
import { validAuthSession } from '../sign-in-answer';
import { FrozenByYou } from '../FrozenByYou';
import { RecoveryCodeUsed } from '../RecoveryCodeUsed';
import { AboutYou, type AboutAnswers } from './AboutYou';
import { SignInStep, type SignInCard } from './SignInStep';
import { TestMoney } from './TestMoney';
import { wayInCopy } from './way-in-copy';
import { SoFar, WayInFoot, WayInFrame, WayInRefusal } from './WayInFrame';

type Step = SignInCard | 'outer' | 'about' | 'signedIn' | 'ownWallet' | 'wallet' | 'done' | 'checks';
const TITLES = {
  outer: 'startTitle',
  start: 'startTitle',
  code: 'codeTitle',
  second: 'secondTitle',
  device: 'deviceTitle',
  about: 'aboutTitle',
  signedIn: 'startTitle',
  ownWallet: 'startTitle',
  wallet: 'walletTitle',
  done: 'allSet',
  checks: 'aboutTitle',
} as const satisfies Record<Step, string>;
const CARD: Partial<Record<Step, number>> = { start: 1, code: 2, about: 3, wallet: 4 };

export default function WayInSheet({ way }: { way: WayIn }) {
  const { t } = wayInCopy.useCopy();
  const { api, userId, renew, commit, restoring } = useSession();
  // The market list says to somebody without an account whether the beta trades with practice money.
  useVenueMarketStatesIf(userId === null && betaRooms() !== undefined);
  const [step, setStep] = useState<Step>(way.step === 'start' ? 'outer' : way.step);
  const [byOuterLogin, setByOuterLogin] = useState(false);
  const mounted = useMounted();
  const [signUp, setSignUp] = useState<SignUpTicket | null>(way.step === 'about' ? way.signUp : null);
  const [codeAt, setCodeAt] = useState<number | null>(null);
  const [aboutAt, setAboutAt] = useState<number | null>(null);
  const [back, setBack] = useState(0);
  const [made, setMade] = useState(false);
  const [answers, setAnswers] = useState<AboutAnswers | null>(null);
  const [again, setAgain] = useState(false);
  const { timeZone } = usePreferences();
  const [left, setLeft] = useState<number | undefined>(undefined);
  const context: { returnTo?: string | undefined; invite?: string | undefined } = way.step === 'checks' ? {} : way;
  const returnTo = context.returnTo ? safeReturnTo(context.returnTo) : undefined;

  const leave = (to?: string) => {
    const onSignIn = location.pathname.startsWith('/login');
    const back = to ?? returnTo ?? (onSignIn ? DESK_PATH : undefined);
    // Whoever signed in here and has the new front goes on in it. The page behind this sheet is the old one, so it stays covered until then.
    const on = back ?? currentReturnLocation();
    if (way.step !== 'checks' && remembersNext()) {
      const home = !returnTo && on === DESK_PATH && cameByTheFrontDoor();
      return navigate(home ? '/home' : on, home || onSignIn);
    }
    closeWayIn({ changed: userId !== null });
    if (back && back !== currentReturnLocation()) navigate(back, onSignIn);
  };

  /** Whoever passed the login in front of the beta is in with one press. Everybody else gets the ordinary card. */
  const outer = useAskAgain();
  useWhenSet(step === 'outer' && !restoring && !outer.waits ? outer.turn + 1 : null, async () => {
    const answer = await api.call(IDENTITY_AUTH_OUTER_LOGIN, {}).catch(() => null);
    if (!mounted.current || (unheard(answer) && outer.missed())) return;
    if (!answer?.ok || 'next' in answer.data) return setStep('start');
    const { opened, ...session } = answer.data;
    if (!validAuthSession(session)) return setStep('start');
    commit(session);
    setByOuterLogin(true);
    setStep(opened ? 'ownWallet' : 'signedIn');
  });
  const toDesk = () => leave(returnTo ?? (location.pathname.startsWith('/trade/') ? currentReturnLocation() : DESK_PATH));

  const checked = (at: number | null) => (at === null ? t('checked') : t('checkedAt', { time: clockTime(at, timeZone) }));
  const settled = [
    { label: t('email'), done: t('checked') },
    { label: t('code'), done: checked(codeAt) },
  ];
  const goBack =
    step === 'code' || step === 'second' || step === 'device'
      ? () => setBack(back + 1)
      : step === 'about' && !answers
        ? () => setStep('start')
        : step === 'wallet' && made && !again
          ? () => setAgain(true)
          : step === 'wallet' && answers
            ? () => setStep('about')
            : undefined;

  return (
    <WayInFrame
      title={t(TITLES[step])}
      named={step === 'done' ? t('doneTitle') : undefined}
      closeLabel={t('close')}
      backLabel={t('back')}
      onBack={goBack}
      card={CARD[step]}
      onClose={() => (userId ? leave() : closeWayIn())}
    >
      {step === 'outer' ? (
        <Skel rows={2} />
      ) : step === 'start' || step === 'code' || step === 'second' || step === 'device' ? (
        <SignInStep
          email={signUp?.email ?? (way.step === 'start' ? way.email : undefined)}
          back={back}
          onCard={setStep}
          onNew={(next) => {
            setSignUp(next);
            setCodeAt(Date.now());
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
                  destination: returnTo ?? safeReturnTo(currentReturnLocation()),
                  hasReturn: Boolean(returnTo) || !context.invite,
                  invite: context.invite,
                },
                '/login',
              ),
            );
          }}
        />
      ) : step === 'about' && signUp ? (
        <AboutYou
          signUp={signUp}
          invite={context.invite}
          settled={settled}
          kept={answers ?? undefined}
          onForward={() => setStep('wallet')}
          onOpened={(cleared, sent) => {
            setAboutAt(Date.now());
            setAnswers(sent);
            if (cleared) setStep('wallet');
            else leave();
          }}
        />
      ) : step === 'signedIn' ? (
        <SignedIn left={left} onDone={() => (byOuterLogin ? setStep('ownWallet') : leave())} onSecurity={() => leave('/uc/safe')} />
      ) : step === 'ownWallet' ? (
        <WalletByItself onDone={toDesk} onAsk={() => setStep('wallet')} />
      ) : step === 'checks' ? (
        <VerificationTradingChecks
          disabled={!userId}
          onDone={(state) => {
            if (state === 'cleared') void renew().then(() => leave());
          }}
        />
      ) : (
        <WalletStep
          onReady={() => setStep('done')}
          onOpen={leave}
          returnTo={returnTo}
          again={again}
          onAgain={setAgain}
          onMade={() => setMade(true)}
          settled={[...settled, { label: t('aboutTitle'), done: checked(aboutAt) }]}
          passedAt={aboutAt}
        />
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

function WalletStep({
  onReady,
  onOpen,
  returnTo,
  again,
  onAgain,
  onMade,
  settled,
  passedAt,
}: {
  onReady: () => void;
  onOpen: (to?: string) => void;
  returnTo: string | undefined;
  again: boolean;
  onAgain: (again: boolean) => void;
  onMade: () => void;
  settled: readonly { label: string; done: string }[];
  passedAt: number | null;
}) {
  const { t } = wayInCopy.useCopy();
  const venue = useVenueMode();
  const up = venue.mode === 'on' && venue.status.available ? venue.status : undefined;
  if (venue.mode === 'checking')
    return venue.retrying ? <WayInRefusal role="status">{t('walletWaiting')}</WayInRefusal> : <Skel rows={2} />;
  const name = up?.venue.displayName;
  return (
    <WalletProvider chainId={up?.chainId ?? undefined} scope="way-in">
      <YourWallet
        network={name}
        settled={<SoFar title={t('soFar')} steps={settled} />}
        choosingAgain={again}
        onChosen={() => onAgain(false)}
        onMade={onMade}
        foot={(key) => <WayInFoot label={t('cardOf', { n: 4, of: 4 })}>{key}</WayInFoot>}
      >
        {(wallet) => <YouAreIn wallet={wallet} onReady={onReady} onOpen={onOpen} returnTo={returnTo} passedAt={passedAt} />}
      </YourWallet>
    </WalletProvider>
  );
}

/** The account opens with its practice money in it, so there is nothing to wait for. */
function PracticeStart() {
  const { t } = wayInCopy.useCopy();
  const { t: say } = practiceCopy.useCopy();
  return (
    <section className="app-wi__arrival" aria-label={t('arrived')} data-testid="way-in-practice-money">
      <p className="app-label app-t2">{t('arrived')}</p>
      <p className="app-head">{t('practiceIn')}</p>
      <p className="app-label app-t2">{say('means')}</p>
    </section>
  );
}

function YouAreIn({
  wallet,
  onReady,
  onOpen,
  returnTo,
  passedAt,
}: {
  wallet: ConnectedWallet;
  onReady: () => void;
  onOpen: (to?: string) => void;
  returnTo: string | undefined;
  passedAt: number | null;
}) {
  const { t } = wayInCopy.useCopy();
  const { timeZone } = usePreferences();
  useWhenSet(wallet.address, onReady);
  const beta = Boolean(betaRooms());
  const practice = usePractice();
  const { api } = useSession();
  const hasDestination = returnTo !== undefined;
  const toDesk = !hasDestination || new URL(returnTo, location.origin).pathname === DESK_PATH;
  const desk = () => onOpen(hasDestination ? undefined : location.pathname.startsWith('/trade/') ? currentReturnLocation() : DESK_PATH);
  return (
    <div className="app-wi__form" data-testid="way-in-done">
      <div className="app-receipt">
        <span className="app-receipt__mark" data-obsidian-check="true" aria-hidden="true">
          <Icon name="check" />
        </span>
        <h3 className="app-title">{t('doneTitle')}</h3>
      </div>
      {practice ? <PracticeStart /> : beta && <TestMoney address={wallet.address} api={api} />}
      <div className="app-box">
        <Lines
          lines={[
            { label: t('walletTitle'), value: <ShortAddress address={wallet.address} data-embedded-address /> },
            ...(wallet.expiresAt ? [{ label: t('tradingAccount'), value: <ConnectedUntil at={wallet.expiresAt} /> }] : []),
            ...(passedAt === null ? [] : [{ label: t('tradingChecks'), value: t('passedAt', { time: clockTime(passedAt, timeZone) }) }]),
          ]}
        />
      </div>
      {beta ? (
        <WayInFoot label={t('signedInHere')}>
          <Key variant="lime" onClick={desk}>
            {t(toDesk ? 'openDesk' : 'continue')}
          </Key>
        </WayInFoot>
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
