import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';

export type AppTab = 'home' | 'trade' | 'money' | 'account';
export type ShellLinks = Record<AppTab, string>;
export type PaletteItem = { id: string; name: string; sub?: string; href: string };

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
 * The app's frame: the TEST bar, the phone's top bar and floating tab bar, the laptop's one top bar with the one lime
 * Trade key, and the Ctrl K palette. Layout changes at 1024. `sheetOpen` hands the one lime key to the open sheet.
 */
export function Shell({
  tab,
  title,
  links,
  palette,
  initials,
  news = 0,
  sheetOpen = false,
  sheet,
  children,
}: {
  tab: AppTab;
  title?: string;
  links: ShellLinks;
  palette: readonly PaletteItem[];
  initials: string;
  news?: number;
  sheetOpen?: boolean;
  sheet?: ReactNode;
  children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setSearching((s) => !s);
    }
    if (e.key === 'Escape') setSearching(false);
  };
  const bell = (
    <button type="button" className="app-iconkey" aria-label={news ? `Notifications, ${news} new` : 'Notifications'}>
      <Icon name="bell" />
      {news > 0 && <span className="app-iconkey__news" aria-hidden="true" />}
    </button>
  );
  return (
    <div data-system="app" className={sheetOpen ? 'app-shell app-shell--sheet-open' : 'app-shell'} onKeyDown={onKey} tabIndex={-1}>
      <TestBar />
      <header className="app-topbar-l">
        <a className="app-topbar-l__brand" href={links.home} aria-label="INTAFACED, Home">
          INTAFACED
        </a>
        <nav aria-label="App">
          {TABS.filter((t) => t.id !== 'trade').map((t) => (
            <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
        <span className="app-topbar-l__space" />
        <button type="button" className="app-search" onClick={() => setSearching(true)}>
          <Icon name="search" small />
          Search markets and screens
          <kbd>Ctrl K</kbd>
        </button>
        {bell}
        <Key variant="lime" href={links.trade}>
          <Icon name="trade" small />
          Trade
        </Key>
        <a className="app-avatar" href={links.account} aria-label="Account">
          {initials}
        </a>
      </header>
      <header className="app-topbar-p">
        <a className="app-avatar" href={links.account} aria-label="Account">
          {initials}
        </a>
        {title ? (
          <h1 className="app-title">{title}</h1>
        ) : (
          <button type="button" className="app-search" onClick={() => setSearching(true)}>
            <Icon name="search" small />
            Search
          </button>
        )}
        {title && (
          <button type="button" className="app-iconkey" aria-label="Search" onClick={() => setSearching(true)}>
            <Icon name="search" />
          </button>
        )}
        {bell}
      </header>
      <main className="app-main">{children}</main>
      <nav className="app-tabbar" aria-label="Main">
        {TABS.map((t) => (
          <a key={t.id} href={links[t.id]} aria-current={t.id === tab ? 'page' : undefined}>
            <Icon name={t.icon} />
            {t.label}
          </a>
        ))}
      </nav>
      {sheet}
      {searching && <Palette items={palette} onClose={() => setSearching(false)} />}
    </div>
  );
}
