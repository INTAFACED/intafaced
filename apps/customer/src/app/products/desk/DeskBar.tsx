import { type ReactNode, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { BrandMark, Button } from '@intafaced/ui/lit';
import { useSession } from '../../../features/session/session';
import { useBarSlots } from '../../../shared/bar-slots';
import { APP_LINKS } from '../../app-links';
import { LazyBell } from '../../LazyBell';
import { currentReturnLocation } from '../../location';
import { safeReturnTo } from '../../navigation';
import { shellCopy } from '../../shell-copy';
import { AccountButton, usePopup } from '../../TopBar';

function DeskMenu({ onSignOut }: { onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { session } = useSession();
  const { open, setOpen, ref } = usePopup();
  const key = useRef<HTMLButtonElement>(null);
  const id = useId();
  const rows: readonly { href: string; label: string }[] = session
    ? [
        { href: APP_LINKS.home, label: t('Home') },
        { href: APP_LINKS.trade, label: t('Markets') },
        { href: APP_LINKS.money, label: t('Money') },
        { href: APP_LINKS.account, label: t('Account') },
        { href: '/help', label: t('Help') },
      ]
    : [
        { href: APP_LINKS.home, label: t('Home') },
        { href: APP_LINKS.trade, label: t('Markets') },
        { href: '/help', label: t('Help') },
      ];
  return (
    <div
      className="ds-account"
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
        className="ds-links-key"
        aria-label={t('Main navigation')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <BrandMark size={22} title="" />
        <ChevronDown size={12} aria-hidden="true" />
      </Button>
      {open ? (
        <div className="ds-popover ds-account-menu ds-links" id={id}>
          <nav aria-label={t('Main navigation')}>
            <ul>
              {rows.map((row) => (
                <li key={row.href}>
                  <a className="ds-account-item" href={row.href} onClick={() => setOpen(false)}>
                    {row.label}
                  </a>
                </li>
              ))}
              {session ? (
                <li>
                  <Button
                    tone="bare"
                    className="ds-account-item"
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

export function DeskBar({ path, search, onSignOut }: { path: string; search?: ReactNode; onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { session, restoring } = useSession();
  const slots = useBarSlots();
  if (!slots) return null;
  const signIn = `/login?redirect=${encodeURIComponent(safeReturnTo(currentReturnLocation()))}`;
  return (
    <>
      {createPortal(
        <>
          <DeskMenu onSignOut={onSignOut} />
          {session || restoring ? null : (
            <nav className="ds-doors" aria-label={t('Public navigation')}>
              <a className="ds-link" href={APP_LINKS.home}>
                {t('Home')}
              </a>
              <a className="ds-link" href={APP_LINKS.trade}>
                {t('Markets')}
              </a>
            </nav>
          )}
        </>,
        slots.links,
      )}
      {search && createPortal(search, slots.notices)}
      {createPortal(session ? <LazyBell path={path} parts="ds" /> : null, slots.notices)}
      {createPortal(
        session ? (
          <AccountButton avatar parts="ds" onSignOut={onSignOut} />
        ) : restoring ? null : (
          <>
            <a className="ds-link" href={signIn}>
              {t('Sign in')}
            </a>
            <a className="ds-link" href="/register">
              {t('Sign up')}
            </a>
          </>
        ),
        slots.account,
      )}
    </>
  );
}
