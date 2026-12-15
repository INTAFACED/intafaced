import { useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';
import { PhoneBack, PhoneTitle, type PhoneBar } from './layout.js';

export type AppTab = 'home' | 'trade' | 'money' | 'account';
export type ShellLinks = Record<AppTab, string>;
export type PaletteItem = { id: string; name: string; sub?: string; href: string };
export type GuestLinks = { desk: string; signIn: string; signUp?: string };

const TABS: readonly { id: AppTab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'trade', label: 'Trade', icon: 'trade' },
  { id: 'money', label: 'Money', icon: 'money' },
  { id: 'account', label: 'Account', icon: 'account' },
];

export function TestBar(_props: { words?: string }) {
  return null;
}

export function SearchKey({
  words,
  label,
  kbd,
  expanded,
  onPress,
  ref,
  className,
}: {
  className?: string;
  words: ReactNode;
  label?: string;
  kbd?: string;
  expanded?: boolean;
  onPress: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={className ? `app-search ${className}` : 'app-search'}
      aria-label={label}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      aria-expanded={expanded}
      onClick={onPress}
    >
      <Icon name="search" small />
      <span className="app-search__words">{words}</span>
      {kbd && <kbd aria-hidden="true">{kbd}</kbd>}
    </button>
  );
}

export function Palette({ items, onClose }: { items: readonly PaletteItem[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const shown = items.filter((i) => `${i.name} ${i.sub ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="app-palette-veil" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="app-palette" role="dialog" aria-modal="true" aria-label="Search">
        <input
          className="app-search"
          autoFocus
          aria-label="Search markets and screens"
          placeholder="Search markets and screens"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="app-palette__group">{shown.length ? 'Results' : 'Nothing matches'}</div>
        <ul className="app-rows">
          {shown.map((i) => (
            <li key={i.id}>
              <a className="app-row app-row--one" href={i.href}>
                <span className="app-row__main">
                  <span className="app-row__name">{i.name}</span>
                </span>
                {i.sub && <span className="app-row__sub">{i.sub}</span>}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function TabBar({ tab, links, label = 'Main' }: { tab?: AppTab; links: ShellLinks; label?: string }) {
  return (
    <nav data-system="app" className="app-tabbar" aria-label={label} data-layer="nav" data-obscures="bottom">
      {TABS.map((t) => (
        <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
          <Icon name={t.icon} />
          {t.label}
        </a>
      ))}
    </nav>
  );
}

export function Shell({
  tab,
  title: ownTitle,
  fallbackTitle,
  back: ownBack,
  brand,
  links,
  palette = [],
  initials = '',
  news = 0,
  sheetOpen = false,
  sheet,
  search,
  phoneSearch = search,
  widgets,
  bell,
  phoneBell = bell,
  account,
  phoneAccount = account,
  guest,
  labels = {},
  testBar = true,
  bare = false,
  workspace = false,
  host = false,
  children,
}: {
  tab?: AppTab;
  title?: string;
  fallbackTitle?: string;
  back?: { href: string; label: string };
  brand?: ReactNode;
  links: ShellLinks;
  palette?: readonly PaletteItem[];
  initials?: string;
  news?: number;
  sheetOpen?: boolean;
  sheet?: ReactNode;
  search?: ReactNode;
  phoneSearch?: ReactNode;
  widgets?: () => void;
  bell?: ReactNode;
  phoneBell?: ReactNode;
  account?: ReactNode;
  phoneAccount?: ReactNode;
  guest?: GuestLinks;
  labels?: { nav?: string; tabs?: string; signIn?: string; signUp?: string; desk?: string };
  testBar?: boolean;
  bare?: boolean;
  workspace?: boolean;
  host?: boolean;
  children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const [roomBar, setRoomBar] = useState<PhoneBar>();
  const [backBeside, setBackBeside] = useState(false);
  const title = ownTitle ?? roomBar?.title ?? fallbackTitle;
  const back = roomBar?.back ?? ownBack;
  const ownSearch = search !== undefined || phoneSearch !== undefined;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (ownSearch) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setSearching((s) => !s);
    }
    if (e.key === 'Escape') setSearching(false);
  };
  const ownBell = (
    <button type="button" className="app-iconkey" aria-label={news ? `Notifications, ${news} new` : 'Notifications'}>
      <Icon name="bell" />
      {news > 0 && <span className="app-iconkey__news" aria-hidden="true" />}
    </button>
  );
  const ownAvatar = (
    <a className="app-avatar" href={links.account} aria-label="Account">
      {initials}
    </a>
  );
  const bellKey = bell !== undefined ? bell : ownBell;
  const phoneBellKey = phoneBell !== undefined ? phoneBell : ownBell;
  const avatar = account !== undefined ? account : ownAvatar;
  const phoneAvatar = phoneAccount !== undefined ? phoneAccount : ownAvatar;
  const guestKeys = (phone: boolean) =>
    guest && (
      <>
        <a className="app-topbar__link" href={guest.signIn}>
          {labels.signIn ?? 'Sign in'}
        </a>
        {guest.signUp !== undefined && (
          <a className="app-topbar__link" href={guest.signUp}>
            {labels.signUp ?? 'Sign up'}
          </a>
        )}
        <Key variant="lime" href={guest.desk}>
          <Icon name="trade" small />
          <span className={phone ? 'app-key__name--phone' : undefined}>{labels.desk ?? 'Open the desk'}</span>
        </Key>
      </>
    );
  return (
    <div
      data-system="app"
      className={
        bare
          ? 'app-bare'
          : ['app-shell', sheetOpen && 'app-shell--sheet-open', 'app-canvas', workspace && 'app-workspace'].filter(Boolean).join(' ')
      }
      data-palette={bare || workspace ? undefined : 'titanium'}
      onKeyDown={onKey}
      tabIndex={-1}
    >
      {!bare && testBar && <TestBar />}
      {!bare && (
        <header data-system={workspace ? 'app' : undefined} className="app-topbar-l" data-obscures="top">
          {brand ?? (
            <a className="app-topbar-l__brand" href={guest ? guest.desk : links.home} aria-label={guest ? 'INTAFACED' : 'INTAFACED, Home'}>
              INTAFACED
            </a>
          )}
          {!guest && (
            <nav aria-label={labels.nav ?? 'App'}>
              {TABS.filter((t) => widgets || t.id !== 'trade').map((t) => (
                <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
                  {t.label}
                </a>
              ))}
              {widgets && (
                <button type="button" className="app-widget-key" onClick={widgets} aria-haspopup="dialog">
                  Widgets
                </button>
              )}
            </nav>
          )}
          <span className="app-topbar-l__space" />
          {search !== undefined ? (
            search
          ) : (
            <button type="button" className="app-search" onClick={() => setSearching(true)}>
              <Icon name="search" small />
              Search markets and screens
              <kbd>Ctrl K</kbd>
            </button>
          )}
          {guest ? (
            guestKeys(false)
          ) : (
            <>
              {bellKey}
              {!widgets && (
                <Key variant="lime" href={links.trade}>
                  <Icon name="trade" small />
                  Trade
                </Key>
              )}
              {avatar}
            </>
          )}
        </header>
      )}
      {!bare && (
        <header data-system={workspace ? 'app' : undefined} className="app-topbar-p" data-obscures="top">
          {guest ? (
            (brand ?? (
              <a className="app-topbar-l__brand" href={guest.desk} aria-label="INTAFACED">
                INTAFACED
              </a>
            ))
          ) : (title || backBeside) && back ? (
            <a className="app-iconkey" href={back.href} aria-label={back.label}>
              <Icon name="back" />
            </a>
          ) : (
            phoneAvatar
          )}
          {title && <h1 className="app-title">{title}</h1>}
          {phoneSearch !== undefined ? (
            phoneSearch
          ) : title ? null : (
            <button type="button" className="app-search" onClick={() => setSearching(true)}>
              <Icon name="search" small />
              Search
            </button>
          )}
          {title && !ownSearch && (
            <button type="button" className="app-iconkey" aria-label="Search" onClick={() => setSearching(true)}>
              <Icon name="search" />
            </button>
          )}
          {guest ? guestKeys(true) : phoneBellKey}
        </header>
      )}
      <main id="main" tabIndex={-1} className={bare ? undefined : host ? 'app-main app-main--host' : 'app-main'}>
        <PhoneTitle value={setRoomBar}>
          <PhoneBack value={setBackBeside}>{children}</PhoneBack>
        </PhoneTitle>
      </main>
      {!guest && <TabBar tab={tab} links={links} label={labels.tabs} />}
      {sheet}
      {searching && !ownSearch && <Palette items={palette} onClose={() => setSearching(false)} />}
    </div>
  );
}
