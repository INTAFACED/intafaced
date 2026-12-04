import { Suspense, type ComponentType } from 'react';
import { BrandLockup, BrandWordmark } from '@intafaced/ui/lit';
import { useSession } from '../session';
import { Page, EmptyState } from '../../shared/ui';
import { AuthForm } from './AuthForm';
import { SignUp } from './SignUp';
import { CannotSignIn } from './CannotSignIn';
import { ConfirmEmail } from './ConfirmEmail';
import { RecoverAccount } from './RecoverAccount';
import { FreezeConfirm } from './FreezeConfirm';
import { AppealSignedOut } from './AppealSignedOut';
import { Invitation } from './Invitation';
import { DevelopersRoutes } from '../developers';
import { PublicHelp as Help } from './PublicHelp';
import { HelpLibraryRoom } from './help/HelpLibraryRoom';
import { helpLibraryPath } from './help-library';
import { findRoom, roomTitle } from '../../app/navigation';
import { publicAuthContext, publicAuthHref } from './auth-context';
import './public.css';
import { publicCopy } from './public-copy';
import { PasswordRecovery } from './PasswordRecovery';
import { NoticeRoom } from './notices/NoticeRoom';
import { AboutPage } from './AboutPage';
import { AppPage } from './AppPage';
import { PartnerPage } from './PartnerPage';
import { HomePage } from './HomePage';
import { LabPage } from './LabPage';
import { OfficialChannelsRoom } from './help/OfficialChannelsRoom';
import { MulePolicyRoom } from './help/MulePolicyRoom';
import { FeesPage } from './FeesPage';
import { MyTierPage } from './MyTierPage';
import { RulebookRoom } from './rulebook/RulebookRoom';
import { SecurityRoom } from './security/SecurityRoom';
import { StatusRoom } from './status-room/StatusRoom';
import { StatusSubscriptionPage } from './StatusSubscription';
import { GuestChat, GuestNewRequest, GuestRequest, GuestVerify } from '../more';
import { isHiddenPath } from '../../app/feature-registry';

/** The public footer's links; the beta's build drops each one its menus leave out (app/beta-volt.ts). */
const FOOTER = [
  ['/help', 'Help'],
  ['/status', 'Status'],
  ['/fees', 'Fees'],
  ['/notice', 'Notices'],
  ['/partner', 'Partners'],
  ['/about-us', 'About'],
] as const;

/** The public header carries the horizontal lockup (mark 24 pixels, as the app bar, small drawing); the footer line the wordmark alone. */
function Brand({ footer }: { footer?: boolean }) {
  return (
    <a href="/" className="brand" aria-label="INTAFACED">
      {footer ? <BrandWordmark width={150} /> : <BrandLockup size={24} title="" />}
    </a>
  );
}
/** The public header follows the session: a signed-in visitor gets a way back into the app, a signed-out one gets Sign in. */
export function PublicHeader({ path }: { path: string }) {
  const { t } = publicCopy.useCopy();
  const { session, restoreFailed } = useSession();
  const alternateAuth = path.startsWith('/login') ? '/register' : '/login';
  const context = publicAuthContext(path, location.search);
  const authHref = publicAuthHref(context, alternateAuth);
  // The invitation card carries its own Create account, with the invite token; a second one here would drop the token.
  const showSignup = !path.startsWith('/login') && path !== '/register' && path !== '/invite';
  return (
    <header className="public-header" data-layer="nav">
      <Brand />
      <nav aria-label={t('Public navigation')}>
        <a href="/trade/markets">{t('Markets')}</a>
        <a href="/fees">{t('Fees')}</a>
        <a href="/help">{t('Help')}</a>
      </nav>
      {/* On a phone the links above are hidden; the same three sit behind Menu. */}
      <details className="public-menu">
        <summary>{t('Menu')}</summary>
        <nav aria-label={t('Public navigation')}>
          <a href="/trade/markets">{t('Markets')}</a>
          <a href="/fees">{t('Fees')}</a>
          <a href="/help">{t('Help')}</a>
        </nav>
      </details>
      {session || restoreFailed ? (
        // When the service did not answer, /home is where the Retry screen lives; Sign in would wrongly say the person is signed out.
        <a href="/home" className="public-signin" data-session="signed-in">
          {t('Open your account')} <span aria-hidden="true">↗</span>
        </a>
      ) : (
        <>
          <a href={authHref} className="public-signin" data-session="signed-out">
            {path.startsWith('/login') ? t('Create account') : t('Sign in')} <span aria-hidden="true">↗</span>
          </a>
          {showSignup && (
            <a href={publicAuthHref(context, '/register')} className="public-signup">
              {t('Create account')}
            </a>
          )}
        </>
      )}
    </header>
  );
}
/**
 * `SharedResult` is the quant room a backtest result shared by link opens (AL-report-03). The app passes it in, lazily
 * loaded, so the public rooms neither reach inside quant nor load its entry.
 */
export function PublicRoutes({
  path,
  SharedResult,
  framed = false,
}: {
  path: string;
  SharedResult: ComponentType<{ path: string }>;
  /** Drawn inside the app frame for a signed-in person: the app header and its `main` stand, so neither is drawn here. */
  framed?: boolean;
}) {
  const { t } = publicCopy.useCopy();
  const auth = path.startsWith('/login') || path === '/register';
  const library = helpLibraryPath(path);
  const Body = framed ? 'div' : 'main';
  return (
    <div className="public-shell">
      {!framed && <PublicHeader path={path} />}
      <Body id={framed ? undefined : 'main'}>
        {path === '/' ? (
          <HomePage />
        ) : path === '/register' ? (
          <SignUp />
        ) : path === '/confirm-email' ? (
          <ConfirmEmail />
        ) : path === '/cannot-sign-in' ? (
          <CannotSignIn />
        ) : path === '/recover-account' ? (
          <RecoverAccount />
        ) : path === '/freeze/confirm' ? (
          <FreezeConfirm />
        ) : path === '/appeal' ? (
          <AppealSignedOut />
        ) : auth ? (
          <AuthForm register={false} />
        ) : path === '/invite' ? (
          <Invitation />
        ) : path === '/help/official-channels' ? (
          <OfficialChannelsRoom />
        ) : path === '/help/mule-policy' ? (
          <MulePolicyRoom />
        ) : path === '/help' || path === '/helpdetail' ? (
          <Help />
        ) : library ? (
          <HelpLibraryRoom at={library} />
        ) : path === '/findPwd' ? (
          <PasswordRecovery />
        ) : path === '/completePasswordReset' ? (
          // The mailed reset link (J-identity-03 #2): its code opens the code step.
          <PasswordRecovery linkCode={new URLSearchParams(window.location.search).get('code') ?? undefined} />
        ) : path === '/about-us' ? (
          <AboutPage />
        ) : path === '/developers' || path.startsWith('/developers/') ? (
          <DevelopersRoutes path={path} />
        ) : path === '/status' ? (
          <StatusRoom />
        ) : path === '/status/confirm' || path === '/status/manage' || path === '/status/unsubscribe' ? (
          <StatusSubscriptionPage mode={path.slice('/status/'.length) as 'confirm' | 'manage' | 'unsubscribe'} />
        ) : path === '/support/guest/verify' ? (
          <GuestVerify />
        ) : path === '/support/guest/request' ? (
          <GuestRequest />
        ) : path === '/support/chat' ? (
          <GuestChat />
        ) : path === '/support/new' ? (
          <GuestNewRequest />
        ) : path === '/partner' ? (
          <PartnerPage />
        ) : path === '/notice' || path === '/announcement' ? (
          <NoticeRoom />
        ) : path.startsWith('/notice/') || path.startsWith('/announcement/') ? (
          <NoticeRoom detail id={path.split('/')[2] ?? null} />
        ) : path.startsWith('/quant/share/') ? (
          <Suspense fallback={null}>
            <SharedResult path={path} />
          </Suspense>
        ) : path === '/fees' ? (
          <FeesPage />
        ) : path === '/fees/my-tier' ? (
          <MyTierPage />
        ) : path === '/rulebook' ? (
          <RulebookRoom />
        ) : path === '/security' ? (
          <SecurityRoom />
        ) : path === '/app' ? (
          <AppPage />
        ) : path === '/lab' ? (
          <LabPage />
        ) : path.startsWith('/lab/detail/') ? (
          <LabPage detail />
        ) : (
          <PublicInformation path={path} />
        )}
      </Body>
      <footer className="public-footer">
        <Brand footer />
        <div>
          {FOOTER.filter(([href]) => !isHiddenPath(href)).map(([href, label]) => (
            <a key={href} href={href}>
              {t(label)}
            </a>
          ))}
        </div>
        <p>{t('Your money. Your decisions.')}</p>
      </footer>
    </div>
  );
}
/** Any public address that has no page of its own. */
function PublicInformation({ path }: { path: string }) {
  const { t, requestedLocale } = publicCopy.useCopy();
  const room = findRoom(path);
  return (
    <Page title={room ? roomTitle(room, requestedLocale) : t('Page unavailable')}>
      <EmptyState title={t('This page is not published')}>{t('There is no published content available for this address.')}</EmptyState>
    </Page>
  );
}
