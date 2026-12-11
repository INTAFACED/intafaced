import { Suspense, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { BrandBar, BrandMark, Button, Segmented, Tooltip, TooltipContent, TooltipTrigger } from '@intafaced/ui/lit';
import { useSession } from '../features/session/session';
import { usePreferences, savePreferences } from '../shared/preferences';
import { useBarSlots } from '../shared/bar-slots';
import { useEventListener, useTimeout } from '../shared/outside';
import { useBannerOffset } from '../shared/banner-offset';
import { proCopy } from '../features/home/screen/pro-copy';
import { BellPopover } from '../features/notifications/screen/BellPopover';
import { currentReturnLocation } from './location';
import { defaultDeskPair, doorLabel, markMenuSpotNavigation, safeReturnTo, type Door } from './navigation';
import { ShellIcon } from './icons';
import { menuItemWords, MOBILE_DOOR_ORDER, tabSpecs, type MenuItem, type TabSpec } from './menus';
import { shellCopy } from './shell-copy';
import { AccountMenuBody } from './AccountMenu';
import { ProfileChip } from './ProfileChip';
import { TopSearch } from './TopSearch';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { groups } from '../features/pay/portal/home-layout/groups';
import { ShellSwitch } from '../features/protocol/ShellSwitch';
import { lazyRoom } from '../shared/lazy-room';

const DEFAULT_SPOT_HREF = `/trade/spot/${defaultDeskPair}`;
const onSpotMenuClick = (href: string) => {
  if (href === DEFAULT_SPOT_HREF) markMenuSpotNavigation();
};

export const preloadMerchantChrome = () => import('../features/pay/portal/chrome/Chrome').then((m) => ({ default: m.MerchantTopBar }));
const MerchantTopBar = lazyRoom(preloadMerchantChrome);
const GroupedMenu = lazyRoom(() => import('../features/pay/portal/home-layout/Navigation').then((m) => ({ default: m.GroupedMenu })));

function usePopup() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !ref.current?.contains(event.target)) setOpen(false);
  });
  return { open, setOpen, ref };
}

function MenuRow({ item, close, language }: { item: MenuItem; close: () => void; language: Parameters<typeof doorLabel>[1] }) {
  const { t } = shellCopy.useCopy();
  const words = menuItemWords(item, t, language);
  return (
    <li>
      <a
        className="tb-menu-item"
        href={item.href}
        onClick={() => {
          onSpotMenuClick(item.href);
          close();
        }}
      >
        <ShellIcon name={item.icon} />
        <span>
          <strong>{words.title}</strong>
          <small>{words.description}</small>
        </span>
      </a>
    </li>
  );
}

function NavTab({ tab, current, language }: { tab: TabSpec; current: Door | undefined; language: Parameters<typeof doorLabel>[1] }) {
  const { t } = shellCopy.useCopy();
  const { layoutMode } = usePreferences();
  const mainItems = tab.items.filter((item) => layoutMode === 'pro' || !item.group);
  const advancedItems = layoutMode === 'pro' ? [] : tab.items.filter((item) => item.group === 'Advanced');
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLLIElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const [hiding, setHiding] = useState<number | null>(null);
  const menuId = useId();
  const groupedPay =
    tab.door === 'Pay' &&
    groups.some((g) => g.items.some(([href]) => location.pathname === href || location.pathname.startsWith(href + '/')));
  const hasMenu = Boolean(groupedPay) || tab.items.length > 0;
  const show = () => {
    setHiding(null);
    if (hasMenu) setOpen(true);
  };
  const hideSoon = () => setHiding((count) => (count ?? 0) + 1);
  useTimeout(
    () => {
      setHiding(null);
      setOpen(false);
    },
    hiding === null ? null : 140,
    hiding,
  );
  return (
    <li
      ref={wrapper}
      data-testid="tb-item"
      className={`tb-item ${open ? 'tb-item--open' : ''}`}
      onPointerMove={(event) => {
        if (event.pointerType !== 'touch') show();
      }}
      onMouseLeave={hideSoon}
      onFocus={(event) => {
        if (event.target instanceof Element && event.target.matches(':focus-visible')) show();
      }}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node && wrapper.current?.contains(event.relatedTarget))) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          link.current?.focus();
        }
      }}
    >
      <a
        ref={link}
        data-testid="tb-tab"
        className="tb-tab"
        href={tab.href}
        aria-current={current === tab.door ? 'page' : undefined}
        aria-expanded={hasMenu ? open : undefined}
        aria-controls={hasMenu && open ? menuId : undefined}
        onClick={() => {
          onSpotMenuClick(tab.href);
          setOpen(false);
        }}
      >
        {doorLabel(tab.door, language)}
        {hasMenu && <ChevronDown size={14} aria-hidden="true" className="tb-chev" />}
      </a>
      {hasMenu && open && (
        <div data-testid="tb-menu" className="tb-popover tb-menu" id={menuId} role="group" aria-label={doorLabel(tab.door, language)}>
          {groupedPay ? (
            <Suspense fallback={null}>
              <GroupedMenu here={location.pathname} close={() => setOpen(false)} />
            </Suspense>
          ) : (
            <>
              <ul>
                {mainItems.map((item) => (
                  <MenuRow key={item.id} item={item} close={() => setOpen(false)} language={language} />
                ))}
              </ul>
              {advancedItems.length > 0 && (
                <>
                  <p className="tb-menu-group">{t('Advanced')}</p>
                  <ul aria-label={t('Advanced')}>
                    {advancedItems.map((item) => (
                      <MenuRow key={item.id} item={item} close={() => setOpen(false)} language={language} />
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function AccountButton({ onSignOut }: { onSignOut: () => void }) {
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
        className="tb-icon-button"
        aria-label={t('Account menu')}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <ShellIcon name="user" size={18} />
      </Button>
      {open && (
        <div className="tb-popover tb-account-menu" id={id}>
          <AccountMenuBody close={() => setOpen(false)} onSignOut={onSignOut} />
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

function AppLinks({
  tabs,
  door,
  here,
  language,
}: {
  tabs: readonly TabSpec[];
  door: Door | undefined;
  here: string;
  language: Parameters<typeof doorLabel>[1];
}) {
  const { t } = shellCopy.useCopy();
  const { open, setOpen, ref } = usePopup();
  const key = useRef<HTMLButtonElement>(null);
  const id = useId();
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
          <TopSearch />
          <nav aria-label={t('Main navigation')}>
            <ul>
              {tabs.map((tab) => (
                <li key={tab.door}>
                  <a
                    className="tb-account-item"
                    href={tab.href}
                    aria-current={door === tab.door ? 'page' : undefined}
                    onClick={() => {
                      onSpotMenuClick(tab.href);
                      setOpen(false);
                    }}
                  >
                    {doorLabel(tab.door, language)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <ModeControl />
          <ShellSwitch current="exchange" here={here} />
        </div>
      ) : null}
    </div>
  );
}

function ModeControl() {
  const { t } = shellCopy.useCopy();
  const { t: tp } = proCopy.useCopy();
  const { layoutMode } = usePreferences();
  return (
    <Segmented
      label={tp('Switch name')}
      value={layoutMode}
      onChange={(value) => savePreferences({ layoutMode: value })}
      options={[
        { value: 'simple', label: t('Simple') },
        { value: 'pro', label: t('Pro') },
      ]}
    />
  );
}

function ModeSwitch() {
  const { t: tp } = proCopy.useCopy();
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="tb-mode max-[1000px]:hidden" />}>
        <ModeControl />
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end">
        {tp('Switch tip')}
      </TooltipContent>
    </Tooltip>
  );
}

export function TopBar({
  door,
  path,
  onSignOut,
  children,
}: {
  door: Door | undefined;
  path: string;
  onSignOut: () => void;
  children?: ReactNode;
}) {
  const { t } = shellCopy.useCopy();
  const { language, layoutMode } = usePreferences();
  const { session, restoring } = useSession();
  useBannerOffset();
  const slots = useBarSlots();
  const tabs = tabSpecs(layoutMode, Boolean(session));
  const here = typeof location === 'undefined' ? path : path + location.search;
  const signIn = `/login?redirect=${encodeURIComponent(safeReturnTo(currentReturnLocation()))}`;
  if (isMerchantArea(path))
    return (
      <Suspense fallback={null}>
        <MerchantTopBar path={path} account={<AccountButton onSignOut={onSignOut} />} />
      </Suspense>
    );
  if (slots)
    return (
      <>
        {createPortal(<AppLinks tabs={tabs} door={door} here={here} language={language} />, slots.links)}
        {createPortal(session ? <BellPopover path={path} icon={<Sparkle />} /> : null, slots.notices)}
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
  return (
    <>
      <header data-testid="tb" className="tb" data-obscures="top" data-panels="tiles">
        <a className="tb-brand" href="/home" aria-label={t('Go to Home')}>
          <BrandBar />
        </a>
        <nav data-testid="tb-nav" className="tb-nav" aria-label={t('Main navigation')}>
          <ul>
            {tabs.map((tab) => (
              <NavTab key={tab.door} tab={tab} current={door} language={language} />
            ))}
          </ul>
        </nav>
        <div data-testid="tb-right" className="tb-right">
          <ShellSwitch current="exchange" here={here} className="max-[1280px]:hidden" />
          <TopSearch />
          {session ? (
            <>
              <ModeSwitch />
              <BellPopover path={path} />
              <ProfileChip />
              <AccountButton onSignOut={onSignOut} />
            </>
          ) : restoring ? null : (
            <>
              <a className="tb-login" href={signIn}>
                {t('Log in')}
              </a>
              <a className="tb-signup" href="/register">
                {t('Sign up')}
              </a>
            </>
          )}
        </div>
        {children}
      </header>
      {session || restoring ? null : (
        <div className="tb-switch-row min-[1280px]:hidden">
          <ShellSwitch current="exchange" here={here} />
        </div>
      )}
    </>
  );
}

export function MobileTabs({ door, language }: { door: Door | undefined; language: Parameters<typeof doorLabel>[1] }) {
  const { t } = shellCopy.useCopy();
  const { layoutMode } = usePreferences();
  const { session } = useSession();
  const tabs = tabSpecs(layoutMode, Boolean(session));
  return (
    <nav className="mobile-doors" data-obscures="bottom" aria-label={t('Customer doors on phone')}>
      {MOBILE_DOOR_ORDER.map((name) => tabs.find((tab) => tab.door === name)).flatMap((tab) =>
        tab
          ? [
              <a
                key={tab.door}
                href={tab.href}
                aria-current={door === tab.door ? 'page' : undefined}
                onClick={() => onSpotMenuClick(tab.href)}
              >
                <ShellIcon name={tab.icon} />
                {doorLabel(tab.door, language)}
              </a>,
            ]
          : [],
      )}
    </nav>
  );
}
