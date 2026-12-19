import './terminal.css';
import { useCallback, useEffect, useState } from 'react';
import { navigate } from '../../app/location';
import { openBox } from '../box/ui';
import { useWorldVersion } from '../box/store';
import { activeBackgroundUrl, CURATED_LOOKS, useAppearance } from './backgrounds';
import { CoinView } from './CoinView';
import { HomeView } from './HomeView';
import { MarketsView } from './MarketsView';
import { AppearancePopover, PanelGalleryPopover, ShortcutsModal } from './Overlays';
import { ProDeskView, type KeyBarState } from './ProDeskView';
import { refreshTerminalFromWorld, startTerminalTicker, useTerminalSnapshot } from './ticker';
import type { TerminalRoute } from './route';

export type { TerminalRoute };

const PRESET_TABS = [
  ['trade', 'Trade'],
  ['chart-focus', 'Focus'],
  ['two-charts', '2-Chart'],
  ['scanner', 'Scanner'],
  ['pnl', 'P&L'],
  ['options', 'Options'],
] as const;

export function TerminalShell({ route }: { route: TerminalRoute }) {
  const appearance = useAppearance();
  const snap = useTerminalSnapshot();
  const worldVersion = useWorldVersion();

  const [activePreset, setActivePreset] = useState<string>('trade');
  const [openPanels, setOpenPanels] = useState<Set<string>>(() => new Set(['chart', 'order', 'positions-and-orders', 'ladder', 'account']));
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [hotkeysEnabled, setHotkeysEnabled] = useState(true);
  const [keyBar, setKeyBar] = useState<KeyBarState>({
    context: 'BTC-PERP · Linked',
    enterLabel: 'Review Buy BTC',
  });

  // Mark document root so foundation Box receives Direction C Tier 3 optical glass styling
  useEffect(() => {
    document.documentElement.dataset.terminalDesktop = 'true';
    startTerminalTicker();
    return () => {
      delete document.documentElement.dataset.terminalDesktop;
    };
  }, []);

  // Re-sync terminal positions/orders whenever foundation store mutates (e.g. close-half confirmed!)
  useEffect(() => {
    refreshTerminalFromWorld();
  }, [worldVersion]);

  // Global ⌘/ for Shortcuts modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleKeyBar = useCallback((next: KeyBarState) => {
    setKeyBar(next);
  }, []);

  const togglePanel = (id: string) => {
    setOpenPanels((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const bgUrl = activeBackgroundUrl(appearance);
  const hasBg = Boolean(bgUrl);
  const veilOpacity = hasBg ? Math.max(0.06, 0.42 - (appearance.strength / 35) * 0.36) : 1;
  const activeLookMeta = CURATED_LOOKS.find((l) => l.id === appearance.look);

  return (
    <div className="term-root" data-testid="term-root" data-look={appearance.look}>
      {/* Tier 0: Atmosphere Layer (fixed pre-blurred wallpaper + capped dark veil) */}
      <div className="term-atmosphere" aria-hidden="true">
        {bgUrl ? <img className="term-bg-img" src={bgUrl} alt="" /> : null}
        <div className="term-bg-veil" style={{ opacity: veilOpacity }} />
      </div>

      <div className="term-frame" data-has-bg={hasBg}>
        <div className="term-shell-inner">
          {/* Tier 1: Top Chrome Bar (34px, NO live backdrop-filter) */}
          <header className="term-topbar" data-bar="chrome" data-testid="term-topbar">
            <div className="term-top-left">
              <a
                className="term-brand"
                href="/home"
                aria-label="INTAFACED Home"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/home');
                }}
              >
                <img src="/brand/lockup-topbar.svg" alt="INTAFACED" />
              </a>

              <span className="term-vdiv" />

              <nav className="term-nav" aria-label="Main navigation">
                <button
                  type="button"
                  className="term-nav-btn"
                  data-active={route.kind === 'desk'}
                  onClick={() => navigate('/trade/futures')}
                >
                  Pro Desk
                </button>
                <button type="button" className="term-nav-btn" data-active={route.kind === 'markets'} onClick={() => navigate('/trade')}>
                  Markets
                </button>
                <button type="button" className="term-nav-btn" data-active={route.kind === 'coin'} onClick={() => navigate('/coin/BTC')}>
                  Coin
                </button>
                <button type="button" className="term-nav-btn" data-active={route.kind === 'home'} onClick={() => navigate('/home')}>
                  Home
                </button>
                <button type="button" className="term-nav-btn" data-active={route.kind === 'money'} onClick={() => navigate('/money')}>
                  Money
                </button>
              </nav>

              {route.kind === 'desk' ? (
                <>
                  <span className="term-vdiv" />
                  <div className="term-layout-strip" aria-label="Desk layouts">
                    {PRESET_TABS.map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className="term-preset-btn"
                        data-active={activePreset === id}
                        onClick={() => setActivePreset(id)}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="term-preset-btn"
                      data-active={galleryOpen}
                      onClick={() => {
                        setAppearanceOpen(false);
                        setGalleryOpen((v) => !v);
                      }}
                      title="All 8 layouts & 15 panel types"
                    >
                      + Panel
                    </button>
                  </div>
                </>
              ) : null}
            </div>

            <div className="term-top-right">
              <button
                type="button"
                className="term-cmd-trigger"
                onClick={() => openBox()}
                data-testid="term-cmd-trigger"
                aria-label="Open command box"
              >
                <span>Find or do anything…</span>
                <span className="term-kbd">⌘K</span>
              </button>

              <div
                className="term-venue-badge"
                data-bar="venue"
                title="Hyperliquid test network · demo data only"
                data-testid="term-venue-badge"
              >
                <span className="term-live-dot" />
                <span>HL Testnet · {snap.latencyMs}ms</span>
              </div>

              <button
                type="button"
                className="term-icon-btn"
                data-open={appearanceOpen}
                onClick={() => {
                  setGalleryOpen(false);
                  setAppearanceOpen((v) => !v);
                }}
                title="Appearance & backgrounds"
                data-testid="term-appearance-btn"
              >
                <span
                  className="term-swatch-dot"
                  style={{
                    background: activeLookMeta?.swatch ?? 'linear-gradient(135deg, #4bdba2, #182028)',
                  }}
                />
                <span>Look</span>
              </button>

              <button
                type="button"
                className="term-icon-btn"
                onClick={() => setPrivacy((p) => !p)}
                title={privacy ? 'Show balances' : 'Hide balances'}
                aria-label={privacy ? 'Show balances' : 'Hide balances'}
              >
                {privacy ? '◌' : '◉'}
              </button>

              <button
                type="button"
                className="term-icon-btn"
                onClick={() => setShortcutsOpen(true)}
                title="Keyboard shortcuts (⌘/)"
                aria-label="Keyboard shortcuts"
              >
                ?
              </button>
            </div>
          </header>

          {/* Active Screen */}
          {route.kind === 'desk' ? (
            <ProDeskView
              search={route.search}
              activePreset={activePreset}
              privacy={privacy}
              hotkeysEnabled={hotkeysEnabled}
              onSelectPreset={setActivePreset}
              onKeyBar={handleKeyBar}
            />
          ) : route.kind === 'markets' ? (
            <MarketsView onKeyBar={handleKeyBar} />
          ) : route.kind === 'coin' ? (
            <CoinView asset={route.asset} privacy={privacy} onKeyBar={handleKeyBar} />
          ) : route.kind === 'money' ? (
            <HomeView mode="money" privacy={privacy} onKeyBar={handleKeyBar} />
          ) : (
            <HomeView mode="home" privacy={privacy} onKeyBar={handleKeyBar} />
          )}

          {/* Tier 1: Persistent Raycast-Style Bottom Key Bar (26px) */}
          <footer className="term-keybar" data-bar="chrome" data-testid="term-keybar">
            <div className="term-keybar-left">
              <span
                className="term-live-dot"
                style={{
                  background: keyBar.peeking ? '#f2c14e' : '#3ce0a0',
                  boxShadow: keyBar.peeking ? '0 0 6px rgba(242,193,78,0.65)' : undefined,
                }}
              />
              <span
                style={{
                  color: keyBar.peeking ? 'var(--t-amber)' : 'var(--t-text-1)',
                  fontWeight: 500,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {keyBar.context}
              </span>
              <span className="t-muted" style={{ fontSize: 10.5 }}>
                · Demo data only · Nothing sent without ⌘↵ in review
              </span>
            </div>

            <div className="term-keybar-right">
              {keyBar.secondary?.map((hint) => (
                <button key={hint.key + hint.label} type="button" className="term-key-hint" onClick={hint.onClick}>
                  <span>{hint.label}</span>
                  <span className="term-kbd">{hint.key}</span>
                </button>
              ))}
              <span className="term-vdiv" style={{ height: 12 }} />
              <button type="button" className="term-key-hint" onClick={keyBar.onEnter}>
                <strong>{keyBar.enterLabel}</strong>
                <span className="term-kbd">↵</span>
              </button>
              <span className="term-vdiv" style={{ height: 12 }} />
              <button type="button" className="term-key-hint" onClick={() => openBox()}>
                <strong>Actions</strong>
                <span className="term-kbd">⌘K</span>
              </button>
            </div>
          </footer>
        </div>
      </div>

      {/* Tier 3: Floating Liquid Glass Popovers & Modals */}
      {appearanceOpen ? <AppearancePopover onClose={() => setAppearanceOpen(false)} /> : null}
      {galleryOpen ? (
        <PanelGalleryPopover
          activePreset={activePreset}
          openPanels={openPanels}
          onSelectPreset={(p) => setActivePreset(p)}
          onTogglePanel={togglePanel}
          onClose={() => setGalleryOpen(false)}
        />
      ) : null}
      {shortcutsOpen ? (
        <ShortcutsModal
          hotkeysEnabled={hotkeysEnabled}
          onToggleHotkeys={() => setHotkeysEnabled((v) => !v)}
          onClose={() => setShortcutsOpen(false)}
        />
      ) : null}
    </div>
  );
}
