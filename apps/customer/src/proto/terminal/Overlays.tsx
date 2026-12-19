import { useEffect, useRef, useState } from 'react';
import {
  clearCustomBackground,
  CURATED_LOOKS,
  MAX_BG_STRENGTH,
  setBgStrength,
  setLook,
  uploadLocalBackground,
  useAppearance,
} from './backgrounds';

export const ALL_PANEL_TYPES = [
  { id: 'chart', name: 'Chart', desc: 'Candles, indicators, lines & replay' },
  { id: 'order', name: 'Order ticket', desc: 'Docked perps & spot entry' },
  { id: 'positions-and-orders', name: 'Positions & orders', desc: 'Live exposure, stops & open orders' },
  { id: 'orders', name: 'Orders blotter', desc: 'Working orders & fill history' },
  { id: 'markets', name: 'Markets watchlist', desc: 'Quick symbol list & funding' },
  { id: 'scanner', name: 'Scanner', desc: 'Saved screens & momentum triggers' },
  { id: 'asset', name: 'Asset info', desc: 'Contract specs, margin tiers & news' },
  { id: 'ladder', name: 'Ladder (DOM)', desc: 'Price ladder & depth click-to-review' },
  { id: 'trades', name: 'Recent trades', desc: 'Real-time venue trade tape' },
  { id: 'account', name: 'Account & margin', desc: 'Cross margin health & risk limits' },
  { id: 'account-pnl', name: 'Account P&L', desc: 'Cumulative curve & daily bars' },
  { id: 'closed-trades', name: 'Closed trades', desc: 'Realised trade journal' },
  { id: 'options-chain', name: 'Options chain', desc: 'Calls/puts strikes (read-only)' },
  { id: 'payoff', name: 'Options payoff', desc: 'Expiry payoff diagram' },
  { id: 'social', name: 'Market pulse', desc: 'Funding skew & open interest flow' },
] as const;

export function AppearancePopover({ onClose }: { onClose: () => void }) {
  const appearance = useAppearance();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <>
      <div className="term-popover-backdrop" onPointerDown={onClose} />
      <div
        className="term-popover"
        role="dialog"
        aria-label="Appearance"
        style={{ top: 42, right: 12, width: 320 }}
        data-testid="term-appearance-popover"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Appearance</div>
            <div style={{ fontSize: 11, color: 'var(--t-text-3)' }}>Dark titanium · frame &amp; glass atmosphere</div>
          </div>
          <button type="button" className="term-mini-btn" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="term-look-grid">
          {CURATED_LOOKS.map((look) => (
            <button
              key={look.id}
              type="button"
              className="term-look-card"
              data-active={appearance.look === look.id}
              data-look-id={look.id}
              onClick={() => setLook(look.id)}
            >
              <div
                className="term-look-thumb"
                style={{
                  backgroundImage: look.url ? `url(${look.url})` : look.swatch,
                }}
              />
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>{look.name}</div>
                <div style={{ fontSize: 10.5, color: 'var(--t-text-3)' }}>{look.subtitle}</div>
              </div>
            </button>
          ))}
        </div>

        <div
          style={{
            marginTop: 10,
            paddingTop: 10,
            borderTop: '1px solid var(--t-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 11.5, fontWeight: 500 }}>Personal photo (local only)</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {appearance.customUrl ? (
                <>
                  <button
                    type="button"
                    className="term-mini-btn"
                    style={{ borderColor: appearance.look === 'custom' ? 'var(--t-emerald-line)' : undefined }}
                    onClick={() => setLook('custom')}
                  >
                    Use
                  </button>
                  <button type="button" className="term-mini-btn is-danger" onClick={clearCustomBackground}>
                    Remove
                  </button>
                </>
              ) : null}
              <button type="button" className="term-mini-btn" onClick={() => fileRef.current?.click()}>
                Upload…
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setUploadErr(null);
                void uploadLocalBackground(f).catch((err) => setUploadErr(err instanceof Error ? err.message : 'Upload failed'));
                e.target.value = '';
              }}
            />
          </div>
          {appearance.customName ? (
            <div style={{ fontSize: 10.5, color: 'var(--t-text-3)' }}>Stored locally in browser: {appearance.customName}</div>
          ) : null}
          {uploadErr ? <div style={{ fontSize: 11, color: 'var(--t-coral)' }}>{uploadErr}</div> : null}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ color: 'var(--t-text-2)' }}>Background strength</span>
              <span className="t-mono" style={{ color: 'var(--t-text-1)' }}>
                {appearance.look === 'pure-titanium' ? '0%' : `${appearance.strength}%`} (max {MAX_BG_STRENGTH}%)
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={MAX_BG_STRENGTH}
              step={1}
              disabled={appearance.look === 'pure-titanium' || appearance.reducedTransparency}
              value={appearance.look === 'pure-titanium' ? 0 : appearance.strength}
              onChange={(e) => setBgStrength(Number(e.target.value))}
              aria-label="Background strength"
              style={{ width: '100%', accentColor: 'var(--t-emerald)' }}
            />
            <div style={{ fontSize: 10.5, color: 'var(--t-text-3)' }}>
              {appearance.reducedTransparency
                ? 'Reduced transparency is active: surfaces stay solid.'
                : 'Capped at 35% so live prices and tables stay on solid obsidian (>=4.5:1 contrast).'}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function PanelGalleryPopover({
  activePreset,
  openPanels,
  onSelectPreset,
  onTogglePanel,
  onClose,
}: {
  activePreset: string;
  openPanels: ReadonlySet<string>;
  onSelectPreset: (preset: string) => void;
  onTogglePanel: (panelId: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <>
      <div className="term-popover-backdrop" onPointerDown={onClose} />
      <div className="term-popover" role="dialog" aria-label="Layouts and panels" style={{ top: 42, left: 260, width: 460 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Layouts &amp; Panel Gallery</div>
            <div style={{ fontSize: 11, color: 'var(--t-text-3)' }}>6 perp presets · 2 spot presets · 15 modular panel types</div>
          </div>
          <button type="button" className="term-mini-btn" onClick={onClose}>
            Esc
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
          {[
            ['trade', 'Perp · Trade'],
            ['chart-focus', 'Perp · Chart focus'],
            ['two-charts', 'Perp · Two charts'],
            ['scanner', 'Perp · Scanner'],
            ['pnl', 'Perp · P&L'],
            ['options', 'Perp · Options'],
            ['spot-trade', 'Spot · Trade'],
            ['spot-chart', 'Spot · Chart focus'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="term-mini-btn"
              style={{
                borderColor: activePreset === id ? 'var(--t-emerald-line)' : undefined,
                color: activePreset === id ? 'var(--t-emerald)' : undefined,
              }}
              onClick={() => {
                onSelectPreset(id!);
                onClose();
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, maxHeight: 280, overflowY: 'auto' }}>
          {ALL_PANEL_TYPES.map((p) => {
            const on = openPanels.has(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onTogglePanel(p.id)}
                style={{
                  appearance: 'none',
                  textAlign: 'left',
                  padding: '6px 8px',
                  borderRadius: 7,
                  border: `1px solid ${on ? 'var(--t-emerald-line)' : 'var(--t-hairline)'}`,
                  background: on ? 'rgba(60, 224, 160, 0.08)' : 'rgba(255,255,255,0.025)',
                  color: 'var(--t-text-1)',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, fontWeight: 600 }}>
                  <span>{p.name}</span>
                  <span style={{ fontSize: 10.5, color: on ? 'var(--t-emerald)' : 'var(--t-text-3)' }}>{on ? 'Shown' : '+ Add'}</span>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--t-text-3)', marginTop: 2 }}>{p.desc}</div>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

export function ShortcutsModal({
  hotkeysEnabled,
  onToggleHotkeys,
  onClose,
}: {
  hotkeysEnabled: boolean;
  onToggleHotkeys: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'nav' | 'desk' | 'safety'>('desk');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const rows: Record<typeof tab, [string, string][]> = {
    nav: [
      ['⌘K or /', 'Open command box from any screen'],
      ['⌘K (in box)', 'Open contextual Action Panel for highlighted item'],
      ['↑ / ↓', 'Move through screener rows, positions, or command results'],
      ['↵', 'Open selected coin, switch chart, or advance to review'],
      ['Esc', 'Close topmost layer only (review → menu → box → peek → blur)'],
    ],
    desk: [
      ['L / T', 'Long / Short with futures via command box (trial default keys, not final)'],
      ['B / S', 'Select Buy / Sell side and focus docked ticket size'],
      ['⇧B / ⇧S', 'Stage Limit Buy / Sell in docked ticket'],
      ['⇧Q', 'Focus docked order Size field'],
      ['F', 'Open Close all positions review (trial default key; confirm with ⌘↵)'],
      ['⌥← / ⌥→', 'Switch between saved Pro Desk layout presets'],
      ['⌘/', 'Open this Keyboard Shortcuts reference'],
    ],
    safety: [
      ['⌘↵', 'Confirm inside an open review only (does nothing elsewhere)'],
      ['M1', 'Zero one-key sends; holding F never sends'],
      ['M2', 'Explicit coin / USDC unit shown on every size input'],
      ['Peek / Replace', '⌘K peeks while drafting an order; replaces while browsing'],
      ['Esc', 'Never cancels working orders or closes positions'],
    ],
  };

  return (
    <div className="term-modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="term-modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div className="term-modal-head">
          <span>Keyboard shortcuts &amp; command boundary</span>
          <label className="term-check" style={{ fontSize: 11.5, fontWeight: 500 }}>
            <input type="checkbox" checked={hotkeysEnabled} onChange={onToggleHotkeys} />
            Desk single-key shortcuts
          </label>
        </div>
        <div className="term-panel-bar">
          <div className="term-tabs">
            <button type="button" className="term-tab" data-active={tab === 'desk'} onClick={() => setTab('desk')}>
              Pro Desk
            </button>
            <button type="button" className="term-tab" data-active={tab === 'nav'} onClick={() => setTab('nav')}>
              Command Box &amp; Nav
            </button>
            <button type="button" className="term-tab" data-active={tab === 'safety'} onClick={() => setTab('safety')}>
              Safety &amp; Escape
            </button>
          </div>
        </div>
        <div className="term-modal-body">
          {rows[tab].map(([k, desc]) => (
            <div key={k} className="term-kv" style={{ padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--t-text-1)' }}>{desc}</span>
              <span className="term-kbd">{k}</span>
            </div>
          ))}
        </div>
        <div className="term-modal-foot">
          <span style={{ fontSize: 11, color: 'var(--t-text-3)' }}>Keys pause automatically while typing or composing IME text.</span>
          <button type="button" className="term-mini-btn" style={{ height: 26, padding: '0 10px' }} onClick={onClose}>
            Done{' '}
            <span className="term-kbd" style={{ marginLeft: 4 }}>
              Esc
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
