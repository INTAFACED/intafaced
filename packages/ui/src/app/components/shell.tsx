import { createContext, useContext, useMemo, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';
import { useAppProduct } from '../../product.js';
import { PhoneBack, PhoneTitle, type PhoneBar } from './layout.js';

export type AppTab = 'home' | 'trade' | 'money' | 'account';
export type ShellLinks = Record<AppTab, string>;
export type PaletteItem = { id: string; name: string; sub?: string; href: string };
export type GuestLinks = { desk: string; signIn: string; signUp?: string };

const TABS: readonly { id: AppTab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Start', icon: 'home' },
  { id: 'trade', label: 'Trade', icon: 'trade' },
  { id: 'money', label: 'Money', icon: 'money' },
  { id: 'account', label: 'Account', icon: 'account' },
];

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

const PhoneBarNow = createContext<{ title?: ReactNode; back?: PhoneBar['back']; backBeside: boolean }>({ backBeside: false });

export function PhoneBarScope({ children }: { children: ReactNode }) {
  const [room, setRoom] = useState<PhoneBar>();
  const [backBeside, setBackBeside] = useState(false);
  const now = useMemo(() => ({ ...room, backBeside }), [room, backBeside]);
  return (
    <PhoneTitle value={setRoom}>
      <PhoneBack value={setBackBeside}>
        <PhoneBarNow value={now}>{children}</PhoneBarNow>
      </PhoneBack>
    </PhoneTitle>
  );
}

type BarLabels = { nav?: string; tabs?: string; signIn?: string; signUp?: string; desk?: string };

function GuestKeys({ guest, labels, phone = false }: { guest: GuestLinks; labels: BarLabels; phone?: boolean }) {
  return (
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
}

const Brand = ({ href, label }: { href: string; label: string }) => (
  <a className="app-topbar-l__brand" href={href} aria-label={label}>
    INTAFACED
  </a>
);

export function DesktopBar({
  tab,
  brand,
  links,
  widgets,
  search,
  bell,
  account,
  guest,
  labels = {},
  workspace = false,
}: {
  tab?: AppTab;
  brand?: ReactNode;
  links: ShellLinks;
  widgets?: () => void;
  search: ReactNode;
  bell: ReactNode;
  account: ReactNode;
  guest?: GuestLinks;
  labels?: BarLabels;
  workspace?: boolean;
}) {
  return (
    <header data-system={workspace ? 'app' : undefined} className="app-topbar-l" data-obscures="top">
      {brand ?? <Brand href={guest ? guest.desk : links.home} label={guest ? 'INTAFACED' : 'INTAFACED, Home'} />}
      {!guest && (
        <nav aria-label={labels.nav ?? 'App'}>
          {TABS.map((t) => (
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
      {search}
      {guest ? (
        <GuestKeys guest={guest} labels={labels} />
      ) : (
        <>
          {bell}
          {account}
        </>
      )}
    </header>
  );
}

export function PhoneTopBar({
  title: ownTitle,
  fallbackTitle,
  back: ownBack,
  brand,
  search,
  bell,
  account,
  guest,
  labels = {},
  workspace = false,
}: {
  title?: string;
  fallbackTitle?: string;
  back?: { href: string; label: string };
  brand?: ReactNode;
  search: ReactNode | ((titled: boolean) => ReactNode);
  bell: ReactNode;
  account: ReactNode;
  guest?: GuestLinks;
  labels?: BarLabels;
  workspace?: boolean;
}) {
  const room = useContext(PhoneBarNow);
  const title = ownTitle ?? room.title ?? fallbackTitle;
  const back = room.back ?? ownBack;
  return (
    <header data-system={workspace ? 'app' : undefined} className="app-topbar-p" data-obscures="top">
      {guest ? (
        (brand ?? <Brand href={guest.desk} label="INTAFACED" />)
      ) : (title || room.backBeside) && back ? (
        <a className="app-iconkey" href={back.href} aria-label={back.label}>
          <Icon name="back" />
        </a>
      ) : (
        account
      )}
      {title && <h1 className="app-title">{title}</h1>}
      {typeof search === 'function' ? search(Boolean(title)) : search}
      {guest ? <GuestKeys guest={guest} labels={labels} phone /> : bell}
    </header>
  );
}

export function Shell({
  tab,
  title,
  links,
  palette = [],
  initials = '',
  news = 0,
  sheetOpen = false,
  sheet,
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
  children: ReactNode;
}) {
  const product = useAppProduct();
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
  const avatar = (
    <a className="app-avatar" href={links.account} aria-label="Account">
      {initials}
    </a>
  );
  return (
    <PhoneBarScope>
      <div
        data-system="app"
        className={sheetOpen ? 'app-shell app-shell--sheet-open app-canvas' : 'app-shell app-canvas'}
        data-palette="titanium"
        onKeyDown={onKey}
        tabIndex={-1}
      >
        {product === 'desktop' ? (
          <DesktopBar
            tab={tab}
            links={links}
            search={
              <button type="button" className="app-search" onClick={() => setSearching(true)}>
                <Icon name="search" small />
                Search markets and screens
                <kbd>Ctrl K</kbd>
              </button>
            }
            bell={bell}
            account={avatar}
          />
        ) : (
          <PhoneTopBar
            title={title}
            search={(titled) =>
              titled ? (
                <button type="button" className="app-iconkey" aria-label="Search" onClick={() => setSearching(true)}>
                  <Icon name="search" />
                </button>
              ) : (
                <button type="button" className="app-search" onClick={() => setSearching(true)}>
                  <Icon name="search" small />
                  Search
                </button>
              )
            }
            bell={bell}
            account={avatar}
          />
        )}{' '}
        <main id="main" tabIndex={-1} className="app-main">
          {children}
        </main>
        {product === 'phone' && <TabBar tab={tab} links={links} />}
        {sheet}
        {searching && <Palette items={palette} onClose={() => setSearching(false)} />}
      </div>
    </PhoneBarScope>
  );
}
