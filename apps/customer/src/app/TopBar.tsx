import { lazy, Suspense, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { BrandMark, Button } from '@intafaced/ui/lit';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { handleNamed } from '../data/identity';
import { useSession } from '../features/session/session';
import { useResource } from '../shared/resource';
import { useBarSlots } from '../shared/bar-slots';
import { useEventListener } from '../shared/outside';
import { useBannerOffset } from '../shared/banner-offset';
import { currentReturnLocation } from './location';
import { safeReturnTo, type Door } from './navigation';
import { ShellIcon } from './icons';
import { shellCopy } from './shell-copy';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { lazyRoom } from '../shared/lazy-room';
import { APP_LINKS } from './app-links';

const AccountMenuBody = lazy(() => import('./AccountMenu').then((m) => ({ default: m.AccountMenuBody })));
const BellPopover = lazy(() => import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })));

export const preloadMerchantChrome = () => import('../features/pay/portal/chrome/Chrome').then((m) => ({ default: m.MerchantTopBar }));
const MerchantTopBar = lazyRoom(preloadMerchantChrome);

function usePopup() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !ref.current?.contains(event.target)) setOpen(false);
  });
  return { open, setOpen, ref };
}

function Initials() {
  const { api, userId } = useSession();
  const { resource } = useResource((signal) => api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed }), `bar-me:${userId}`);
  const handle = resource.status === 'ready' ? resource.data.handle : null;
  return handle ? <span aria-hidden="true">{handle.slice(0, 2).toUpperCase()}</span> : <ShellIcon name="user" size={18} />;
}

export function AccountButton({ avatar = false, onSignOut }: { avatar?: boolean; onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { open, setOpen, ref } = usePopup();
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <div
      className="tb-account"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node && ref.current?.contains(event.relatedTarget))) setOpen(false);
      }}
    >
      <Button
        tone="bare"
        ref={button}
        className={avatar ? 'app-avatar' : 'tb-icon-button'}
        aria-label={t('Account menu')}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {avatar ? <Initials /> : <ShellIcon name="user" size={18} />}
      </Button>
      {open && (
        <div className="tb-popover tb-account-menu" id={id}>
          <Suspense fallback={null}>
            <AccountMenuBody close={() => setOpen(false)} onSignOut={onSignOut} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

const Sparkle = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 1.2 9.45 5.6 13.8 7 9.45 8.4 8 12.8 6.55 8.4 2.2 7l4.35-1.4L8 1.2Z" />
    <path d="M12.6 10.8l.55 1.65L14.8 13l-1.65.55L12.6 15.2l-.55-1.65L10.4 13l1.65-.55.55-1.65Z" />
  </svg>
);

function DeskMenu({ onSignOut }: { onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { session } = useSession();
  const { open, setOpen, ref } = usePopup();
  const key = useRef<HTMLButtonElement>(null);
  const id = useId();
  const rows: readonly { href: string; label: string }[] = session
    ? [
        { href: APP_LINKS.home, label: t('Home') },
        { href: APP_LINKS.money, label: t('Money') },
        { href: APP_LINKS.account, label: t('Account') },
        { href: '/help', label: t('Help') },
      ]
    : [{ href: '/help', label: t('Help') }];
  return (
    <div
      className="tb-account"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        key.current?.focus();
      }}
    >
      <Button
        tone="bare"
        ref={key}
        className="tb-links-key"
        aria-label={t('Main navigation')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <BrandMark size={22} title="" />
        <ChevronDown size={12} aria-hidden="true" />
      </Button>
      {open ? (
        <div className="tb-popover tb-account-menu tb-links" id={id}>
          <nav aria-label={t('Main navigation')}>
            <ul>
              {rows.map((row) => (
                <li key={row.href}>
                  <a className="tb-account-item" href={row.href} onClick={() => setOpen(false)}>
                    {row.label}
                  </a>
                </li>
              ))}
              {session ? (
                <li>
                  <Button
                    tone="bare"
                    className="tb-account-item"
                    onClick={() => {
                      setOpen(false);
                      onSignOut();
                    }}
                  >
                    {t('Sign out')}
                  </Button>
                </li>
              ) : null}
            </ul>
          </nav>
        </div>
      ) : null}
    </div>
  );
}

export function TopBar({ path, onSignOut }: { door?: Door; path: string; onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { session, restoring } = useSession();
  useBannerOffset();
  const slots = useBarSlots();
  const signIn = `/login?redirect=${encodeURIComponent(safeReturnTo(currentReturnLocation()))}`;
  if (isMerchantArea(path))
    return (
      <Suspense fallback={null}>
        <MerchantTopBar path={path} account={<AccountButton onSignOut={onSignOut} />} />
      </Suspense>
    );
  if (!slots) return null;
  return (
    <>
      {createPortal(<DeskMenu onSignOut={onSignOut} />, slots.links)}
      {createPortal(
        session ? (
          <Suspense fallback={null}>
            <BellPopover path={path} icon={<Sparkle />} />
          </Suspense>
        ) : null,
        slots.notices,
      )}
      {createPortal(
        session ? (
          <AccountButton onSignOut={onSignOut} />
        ) : restoring ? null : (
          <>
            <a className="tb-login" href={signIn}>
              {t('Log in')}
            </a>
            <a className="tb-signup" href="/register">
              {t('Sign up')}
            </a>
          </>
        ),
        slots.account,
      )}
    </>
  );
}
