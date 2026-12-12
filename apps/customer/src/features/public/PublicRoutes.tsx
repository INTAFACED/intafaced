import { Suspense, type ComponentType } from 'react';
import { BrandLockup, BrandWordmark } from '@intafaced/ui/lit';
import { useSession } from '../session';
import { Page, EmptyState } from '../../shared/ui';
import { AuthForm } from './AuthForm';
import { ConfirmEmail } from './ConfirmEmail';
import { FreezeConfirm } from './FreezeConfirm';
import { Invitation } from './Invitation';
import { DevelopersRoutes } from '../developers';
import { PublicHelp as Help } from './PublicHelp';
import { HelpLibraryRoom } from './help/HelpLibraryRoom';
import { HelpHome } from './help/HelpHome';
import { helpSelection } from './help-guards';
import { helpLibraryPath } from './help-library';
import { findRoom, roomTitle } from '../../app/navigation';
import { publicAuthContext, publicAuthHref } from './auth-context';
import './public.css';
import { publicCopy } from './public-copy';
import { PasswordRecovery } from './PasswordRecovery';
import { getBackInPart } from './GetBackInParts';
import { NoticeRoom } from './notices/NoticeRoom';
import { AboutPage } from './AboutPage';
import { PartnerPage } from './PartnerPage';
import { LabPage } from './LabPage';
import { helpPart } from './help/help-part';
import { GetAppArticle } from './help/GetAppArticle';
import { FeesPage, feesPart } from './FeesPage';
import { RulebookRoom } from './rulebook/RulebookRoom';
import { SecurityRoom } from './security/SecurityRoom';
import { StatusRoom, statusRoomPart } from './status-room/StatusRoom';
import { GuestChat, GuestNewRequest, GuestRequest, GuestVerify } from '../more';
import { isHiddenPath } from '../../app/feature-registry';

const FOOTER = [
  ['/help', 'Help'],
  ['/status', 'Status'],
  ['/fees', 'Fees'],
  ['/notice', 'Notices'],
  ['/partner', 'Partners'],
  ['/about-us', 'About'],
] as const;

function Brand({ footer }: { footer?: boolean }) {
  return (
    <a href="/" className="brand" aria-label="INTAFACED">
      {footer ? <BrandWordmark width={150} /> : <BrandLockup size={24} title="" />}
    </a>
  );
}
export function PublicHeader({ path }: { path: string }) {
  const { t } = publicCopy.useCopy();
  const { session, restoreFailed } = useSession();
  const alternateAuth = path.startsWith('/login') ? '/register' : '/login';
  const context = publicAuthContext(path, location.search);
  const authHref = publicAuthHref(context, alternateAuth);
  const showSignup = !path.startsWith('/login') && path !== '/register' && path !== '/invite';
  return (
    <header className="public-header" data-layer="nav">
      <Brand />
      <nav aria-label={t('Public navigation')}>
        <a href="/trade">{t('Markets')}</a>
        <a href="/fees">{t('Fees')}</a>
        <a href="/help">{t('Help')}</a>
      </nav>
      <details className="public-menu">
        <summary>{t('Menu')}</summary>
        <nav aria-label={t('Public navigation')}>
          <a href="/trade">{t('Markets')}</a>
          <a href="/fees">{t('Fees')}</a>
          <a href="/help">{t('Help')}</a>
        </nav>
      </details>
      {session || restoreFailed ? (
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
export function PublicRoutes({
  path,
  search = '',
  SharedResult,
  framed = false,
}: {
  path: string;
  search?: string;
  SharedResult: ComponentType<{ path: string }>;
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
        {path === '/confirm-email' ? (
          <ConfirmEmail />
        ) : path === '/freeze/confirm' ? (
          <FreezeConfirm />
        ) : auth ? (
          <AuthForm register={false} />
        ) : path === '/invite' ? (
          <Invitation />
        ) : path === '/help' || path === '/helpdetail' ? (
          path === '/help' && (helpPart(search) || helpSelection(path, search).kind === 'browse') ? (
            <HelpHome at={helpPart(search)} />
          ) : (
            <Help />
          )
        ) : library ? (
          <HelpLibraryRoom at={library} />
        ) : path === '/findPwd' ? (
          <PasswordRecovery at={getBackInPart(search)} linkCode={new URLSearchParams(search).get('code') ?? undefined} />
        ) : path === '/about-us' ? (
          <AboutPage />
        ) : path === '/developers' || path.startsWith('/developers/') ? (
          <DevelopersRoutes path={path} search={search} />
        ) : path === '/status' ? (
          <StatusRoom at={statusRoomPart(search)} />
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
          <FeesPage at={feesPart(search)} />
        ) : path === '/rulebook' ? (
          <RulebookRoom />
        ) : path === '/security' ? (
          <SecurityRoom />
        ) : path === '/app' ? (
          <GetAppArticle />
        ) : path === '/lab' ? (
          <LabPage />
        ) : path.startsWith('/lab/detail/') ? (
          <LabPage detail />
        ) : (
          <PublicInformation path={path} />
        )}
      </Body>
      {path !== '/help' && !library && (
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
      )}
    </div>
  );
}
function PublicInformation({ path }: { path: string }) {
  const { t, requestedLocale } = publicCopy.useCopy();
  const room = findRoom(path);
  return (
    <Page title={room ? roomTitle(room, requestedLocale) : t('Page unavailable')}>
      <EmptyState title={t('This page is not published')}>{t('There is no published content available for this address.')}</EmptyState>
    </Page>
  );
}
