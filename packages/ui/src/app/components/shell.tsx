import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';

export type AppTab = 'home' | 'trade' | 'money' | 'account';
export type ShellLinks = Record<AppTab, string>;
export type PaletteItem = { id: string; name: string; sub?: string; href: string };
/** A visitor's bar: the public reading screens show these two in place of the tabs. */
export type GuestLinks = { desk: string; signIn: string };

const TABS: readonly { id: AppTab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'trade', label: 'Trade', icon: 'trade' },
  { id: 'money', label: 'Money', icon: 'money' },
  { id: 'account', label: 'Account', icon: 'account' },
];

/** The TEST bar: the only amber on a screen besides the TEST tag. */
export function TestBar({ words = 'Test prices, test USDC, not real money' }: { words?: string }) {
  return (
    <div className="app-testbar" role="note">
      <span className="app-testbar__dot" aria-hidden="true" />
      <b>TEST network</b>
      <span className="app-testbar__words">{words}</span>
    </div>
  );
}

/** The Ctrl K search: markets and screens, opened from either bar's search field. */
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

/**
 * The phone's floating tab bar: Home, Trade, Money, Account. The shell draws it; a screen with a frame of its own (the
 * desk) draws it alone, so the way back is one tap.
 */
export function TabBar({ tab, links, label = 'Main' }: { tab?: AppTab; links: ShellLinks; label?: string }) {
  return (
    <nav data-system="app" className="app-tabbar" aria-label={label} data-obscures="bottom">
      {TABS.map((t) => (
        <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
          <Icon name={t.icon} />
          {t.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * The app's frame: the TEST bar, the phone's top bar and floating tab bar, the laptop's one top bar with the one lime
 * Trade key, and the Ctrl K palette. Layout changes at 1024. `sheetOpen` hands the one lime key to the open sheet.
 *
 * A screen may hand in its own `search` (it then owns Ctrl K), `bell` and `account` (in place of the avatar link). With
 * `guest`, a visitor's bar: "Open the desk" and "Sign in" in place of the tabs, and no tab bar.
 */
export function Shell({
  tab,
  title,
  links,
  palette = [],
  initials = '',
  news = 0,
  sheetOpen = false,
  sheet,
  search,
  phoneSearch = search,
  bell,
  account,
  guest,
  labels = {},
  testBar = true,
  bare = false,
  children,
}: {
  tab?: AppTab;
  title?: string;
  links: ShellLinks;
  palette?: readonly PaletteItem[];
  initials?: string;
  news?: number;
  sheetOpen?: boolean;
  sheet?: ReactNode;
  /** the laptop bar's search; with it, the screen owns Ctrl K */
  search?: ReactNode;
  /** the phone bar's search, when it is not the laptop's */
  phoneSearch?: ReactNode;
  bell?: ReactNode;
  account?: ReactNode;
  guest?: GuestLinks;
  labels?: { nav?: string; tabs?: string; signIn?: string; desk?: string };
  /** false where the page already carries its own TEST banner (a test stack's) */
  testBar?: boolean;
  /** a screen with a frame of its own (the desk): no bars and no page margins, only the phone's tab bar */
  bare?: boolean;
  children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const ownSearch = search !== undefined || phoneSearch !== undefined;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (ownSearch) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setSearching((s) => !s);
    }
    if (e.key === 'Escape') setSearching(false);
  };
  const bellKey =
    bell !== undefined ? (
      bell
    ) : (
      <button type="button" className="app-iconkey" aria-label={news ? `Notifications, ${news} new` : 'Notifications'}>
        <Icon name="bell" />
        {news > 0 && <span className="app-iconkey__news" aria-hidden="true" />}
      </button>
    );
  const avatar =
    account !== undefined ? (
      account
    ) : (
      <a className="app-avatar" href={links.account} aria-label="Account">
        {initials}
      </a>
    );
  const guestKeys = guest && (
    <>
      <a className="app-topbar__link" href={guest.signIn}>
        {labels.signIn ?? 'Sign in'}
      </a>
      <Key variant="lime" href={guest.desk}>
        <Icon name="trade" small />
        {labels.desk ?? 'Open the desk'}
      </Key>
    </>
  );
  return (
    <div
      data-system="app"
      className={bare ? 'app-bare' : sheetOpen ? 'app-shell app-shell--sheet-open' : 'app-shell'}
      onKeyDown={onKey}
      tabIndex={-1}
    >
      {!bare && testBar && <TestBar />}
      {!bare && (
        <header className="app-topbar-l">
          <a className="app-topbar-l__brand" href={guest ? guest.desk : links.home} aria-label={guest ? 'INTAFACED' : 'INTAFACED, Home'}>
            INTAFACED
          </a>
          {!guest && (
            <nav aria-label={labels.nav ?? 'App'}>
              {TABS.filter((t) => t.id !== 'trade').map((t) => (
                <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
                  {t.label}
                </a>
              ))}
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
            guestKeys
          ) : (
            <>
              {bellKey}
              <Key variant="lime" href={links.trade}>
                <Icon name="trade" small />
                Trade
              </Key>
              {avatar}
            </>
          )}
        </header>
      )}
      {!bare && (
        <header className="app-topbar-p">
          {guest ? (
            <a className="app-topbar-l__brand" href={guest.desk} aria-label="INTAFACED">
              INTAFACED
            </a>
          ) : (
            avatar
          )}
          {title ? (
            <h1 className="app-title">{title}</h1>
          ) : phoneSearch !== undefined ? (
            phoneSearch
          ) : (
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
          {guest ? guestKeys : bellKey}
        </header>
      )}
      <main id="main" tabIndex={-1} className={bare ? undefined : 'app-main'}>
        {children}
      </main>
      {!guest && <TabBar tab={tab} links={links} label={labels.tabs} />}
      {sheet}
      {searching && !ownSearch && <Palette items={palette} onClose={() => setSearching(false)} />}
    </div>
  );
}
