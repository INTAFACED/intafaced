import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Icon, type IconName } from '@intafaced/ui/app';
import { navigate, useLocation } from '../../app/location';
import { getUi, openBox, say } from '../box/ui';
import { getWorld } from '../box/store';
import { Desk, endPeek, estimate } from './Desk';
import { CoinPage, Home, Markets } from './screens';
import { GROUNDS, STRENGTH_CAP, groundSrc, setLook, takePhoto, useLook } from './look';
import { startFrameProbe, startLive } from './live';
import { Kbd } from './parts';
import { Reviews, openPerpReview, reviewOpen } from './review';
import { dropSpace, editDraft, getWs, keepSpace, setWs, useWs, type Preset, type Space } from './ws';
import './b.css';

/** Which paths direction B draws as workspaces. Everything else keeps today's shell. */
export const isWorkspacePath = (path: string) =>
  path === '/home' || path === '/trade' || path === '/trade/futures' || /^\/coin\/[A-Za-z0-9]+$/.test(path);

const wide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1100px)').matches;
/** On a desktop-sized window only: the phone layout stays as it is. */
export function useWorkspaceOn(path: string) {
  const isWide = useSyncExternalStore((l) => {
    const m = window.matchMedia('(min-width: 1100px)');
    m.addEventListener('change', l);
    return () => m.removeEventListener('change', l);
  }, wide);
  const demo = typeof window !== 'undefined' && Boolean((window as { __demoWorld?: boolean }).__demoWorld);
  return demo && isWide && isWorkspacePath(path);
}

const ICON: Record<Space['icon'], IconName> = { home: 'home', desk: 'desk', list: 'chart', coin: 'star' };

/** A modal that is really showing: the box stays in the page, inert, while it is shut. */
const openModal = () =>
  [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some((d) => !d.closest('[inert]') && d.checkVisibility());

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || Boolean(el.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="slider"]')));

function useKeys(path: string) {
  useEffect(() => {
    let layerAbove = false;
    const before = (e: KeyboardEvent) => {
      const ui = getUi();
      layerAbove = ui.open || Boolean(ui.page) || reviewOpen();
      void e;
    };
    const onKey = (e: KeyboardEvent) => {
      if (layerAbove || e.defaultPrevented) return;
      const ws = getWs();
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const n = /^Digit([1-9])$/.exec(e.code)?.[1];
        const spaces = ws.spaces;
        const at = spaces.findIndex((s) => s.path === location.pathname + location.search || s.path === location.pathname);
        let to: Space | undefined;
        if (n) to = spaces[Number(n) - 1];
        else if (e.key === 'ArrowRight') to = spaces[(at + 1) % spaces.length];
        else if (e.key === 'ArrowLeft') to = spaces[(at - 1 + spaces.length) % spaces.length];
        if (to) {
          e.preventDefault();
          navigate(to.path);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (reviewOpen()) return;
        if (ws.appearance || ws.layouts) {
          setWs({ appearance: false, layouts: false });
          return;
        }
        if (typing(e.target)) {
          (e.target as HTMLElement).blur();
          return;
        }
        if (endPeek()) e.preventDefault();
        return;
      }
      if (!path.startsWith('/trade/futures') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (typing(e.target) || reviewOpen() || openModal()) return;
      const k = e.key;
      const side = k === 'b' || k === 'B' ? 'long' : k === 's' || k === 'S' ? 'short' : null;
      if (side) {
        e.preventDefault();
        editDraft({ side, type: k === 'B' || k === 'S' ? 'limit' : getWs().draft.type });
        if (!estimate(getWs().linked, getWs().draft).problem) openPerpReview(getWs().linked);
        else document.querySelector<HTMLInputElement>('#wb-size')?.focus();
      } else if (k === 'f' || k === 'F') {
        e.preventDefault();
        if (getWorld().positions.length) setWs({ flatten: true });
        else say('You have no positions to flatten');
      } else if (k === 'Q' && e.shiftKey) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('#wb-size')?.focus();
      }
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [path]);
}

function Appearance() {
  const look = useLook();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="wb-pop wb-pop--look" role="dialog" aria-label="Appearance">
      <header>
        <h2>Appearance</h2>
        <button type="button" className="wb-ghost" onClick={() => setWs({ appearance: false })}>
          Done <Kbd>esc</Kbd>
        </button>
      </header>
      <div className="wb-grounds">
        {GROUNDS.map((g) => (
          <button
            key={g.id}
            type="button"
            className="wb-groundpick"
            aria-pressed={look.ground === g.id}
            onClick={() => setLook({ ground: g.id })}
          >
            <span
              className="wb-groundpick__img"
              style={g.src ? { backgroundImage: `url(${g.src})` } : undefined}
              data-titanium={!g.src || undefined}
            />
            <span>{g.name}</span>
            <small>{g.note}</small>
          </button>
        ))}
        <button
          type="button"
          className="wb-groundpick"
          aria-pressed={look.ground === 'own'}
          onClick={() => (look.own ? setLook({ ground: 'own' }) : file.current?.click())}
        >
          <span
            className="wb-groundpick__img"
            style={look.own ? { backgroundImage: `url(${look.own})` } : undefined}
            data-empty={!look.own || undefined}
          >
            {!look.own && '+'}
          </span>
          <span>{busy ? 'Preparing…' : 'Your photo'}</span>
          <small>{look.own ? 'Change it below' : 'Choose a picture'}</small>
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          try {
            await takePhoto(f);
          } finally {
            setBusy(false);
            e.target.value = '';
          }
        }}
      />
      <label className="wb-strength">
        <span>Background strength</span>
        <input
          type="range"
          min={0}
          max={STRENGTH_CAP}
          value={look.strength}
          onChange={(e) => setLook({ strength: Number(e.target.value) })}
          disabled={look.ground === 'titanium'}
        />
        <output>{Math.round((look.strength / STRENGTH_CAP) * 100)}%</output>
      </label>
      <p className="wb-dim wb-small">
        The picture shows in the frame, the rails and the gaps between panels. Prices, the book and tables always sit on solid panels. Your
        photo is blurred on this computer and kept in this browser only.{' '}
        <button type="button" className="wb-ghost" onClick={() => file.current?.click()}>
          Choose another photo
        </button>
      </p>
      <p className="wb-dim wb-small">Reduce transparency and Reduce motion in your Mac's Accessibility settings are followed.</p>
    </div>
  );
}

const PRESETS: { id: Preset | string; name: string; ready: boolean }[] = [
  { id: 'trade', name: 'Trade', ready: true },
  { id: 'chart-focus', name: 'Chart focus', ready: true },
  { id: 'two-charts', name: 'Two charts', ready: true },
  { id: 'scanner', name: 'Scanner', ready: false },
  { id: 'pnl', name: 'P&L', ready: false },
  { id: 'options', name: 'Options', ready: false },
];

function Layouts() {
  const { preset } = useWs();
  return (
    <div className="wb-pop wb-pop--layouts" role="menu" aria-label="Desk layouts">
      {PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          role="menuitemradio"
          aria-checked={preset === p.id}
          disabled={!p.ready}
          title={p.ready ? undefined : 'Kept on today’s desk; this trial doesn’t draw it'}
          onClick={() => setWs({ preset: p.id as Preset, layouts: false })}
        >
          {p.name}
          {!p.ready && <small>today’s desk</small>}
        </button>
      ))}
      <hr />
      <button type="button" role="menuitem" disabled title="Kept on today’s desk; this trial doesn’t draw the panel gallery">
        Add panel… <small>today’s desk</small>
      </button>
    </div>
  );
}

function Top({ path }: { path: string }) {
  const { spaces, layouts, peek, linked } = useWs();
  const here = location.pathname + location.search;
  const current = spaces.find((s) => s.path === here) ?? spaces.find((s) => s.path === path);
  const canKeep = !current;
  return (
    <header className="wb-top">
      <nav className="wb-spaces" aria-label="Workspaces">
        {spaces.map((s, i) => (
          <a
            key={s.id}
            href={s.path}
            className="wb-space"
            aria-current={s === current ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate(s.path);
            }}
            onAuxClick={(e) => {
              if (e.button === 1 && i > 3) dropSpace(s.id);
            }}
          >
            <Icon name={ICON[s.icon]} small />
            <span>{s.name}</span>
            <kbd>⌥{i + 1}</kbd>
          </a>
        ))}
        <button
          type="button"
          className="wb-space wb-space--add"
          disabled={!canKeep}
          title={canKeep ? 'Keep this page as a workspace' : 'This page is already a workspace'}
          onClick={() => {
            const name = path.startsWith('/coin/')
              ? path.slice(6)
              : path === '/trade'
                ? `Markets · ${new URLSearchParams(location.search).get('tab') ?? 'all'}`
                : 'Desk';
            keepSpace(name, here);
            say(`Kept “${name}” as a workspace`, `Switch to it with ⌥${getWs().spaces.length}`);
          }}
        >
          + Keep as workspace
        </button>
      </nav>
      <div className="wb-top__search">
        <button type="button" className="wb-find" onClick={() => openBox()} aria-label="Find or do anything">
          <Icon name="search" small />
          <span>Find or do anything</span>
          <Kbd>⌘K</Kbd>
        </button>
      </div>
      <div className="wb-top__end">
        {path === '/trade/futures' && (
          <div className="wb-relative">
            <button
              type="button"
              className="wb-btn"
              aria-expanded={layouts}
              onClick={() => setWs({ layouts: !layouts, appearance: false })}
            >
              <Icon name="layers" small /> Layout
            </button>
            {layouts && <Layouts />}
          </div>
        )}
        <span className="wb-net" title="Demo data on Hyperliquid's test network. Nothing is signed or sent.">
          <i aria-hidden="true" /> Hyperliquid testnet · demo
        </span>
        <span className="wb-fresh" title={peek ? `Peeking ${peek}; the ticket stays on ${linked}` : 'Prices live'}>
          live
        </span>
        <button type="button" className="wb-icon" aria-label="Notifications" onClick={() => say('No new notifications')}>
          <Icon name="bell" small />
        </button>
        <button type="button" className="wb-avatar" aria-label="Account" onClick={() => navigate('/uc/account')}>
          N
        </button>
      </div>
    </header>
  );
}

function Rail() {
  const { appearance } = useWs();
  const go = (p: string) => () => navigate(p);
  const items: [IconName, string, string][] = [
    ['money', 'Money', '/money'],
    ['receipt', 'Activity', '/money/activity'],
    ['wallet', 'Wallet', '/wallet'],
    ['fees', 'Fees', '/fees'],
  ];
  return (
    <nav className="wb-rail" aria-label="Places">
      <button type="button" className="wb-logo" aria-label="INTAFACED home" onClick={go('/home')}>
        <img src="/brand/mark-small.svg" alt="" />
      </button>
      <div className="wb-rail__group">
        {items.map(([icon, name, p]) => (
          <button key={p} type="button" className="wb-rail__btn" onClick={go(p)} data-tip={name} aria-label={name}>
            <Icon name={icon} />
          </button>
        ))}
      </div>
      <div className="wb-rail__group wb-rail__end">
        <button
          type="button"
          className="wb-rail__btn"
          aria-pressed={appearance}
          data-tip="Appearance"
          aria-label="Appearance"
          onClick={() => setWs({ appearance: !appearance, layouts: false })}
        >
          <Icon name="eye" />
        </button>
        <button
          type="button"
          className="wb-rail__btn"
          data-tip="Find or do anything"
          aria-label="Find or do anything"
          onClick={() => openBox()}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="wb-rail__btn"
          data-tip="Account and settings"
          aria-label="Account and settings"
          onClick={go('/uc/account')}
        >
          <Icon name="account" />
        </button>
      </div>
    </nav>
  );
}

function KeyBar({ path }: { path: string }) {
  const { peek, linked, spaces } = useWs();
  const desk = path === '/trade/futures';
  const here = spaces.find((s) => s.path === location.pathname + location.search) ?? spaces.find((s) => s.path === path);
  return (
    <footer className="wb-keys">
      <span className="wb-keys__where">
        {here?.name ?? 'Workspace'}
        {desk &&
          (peek ? (
            <em>
              {' '}
              · peeking {peek}, ticket stays on {linked}
            </em>
          ) : (
            <span className="wb-dim"> · ticket linked to {linked}</span>
          ))}
      </span>
      <span className="wb-keys__hints">
        {peek && (
          <span>
            <Kbd>esc</Kbd> back to {linked}
          </span>
        )}
        {desk && (
          <>
            <span>
              <Kbd>B</Kbd>
              <Kbd>S</Kbd> review
            </span>
            <span>
              <Kbd>F</Kbd> flatten review
            </span>
          </>
        )}
        <span>
          <Kbd>⌥1</Kbd>–<Kbd>⌥{Math.min(9, spaces.length)}</Kbd> workspaces
        </span>
        <span>
          <Kbd>⌘K</Kbd> find or do anything
        </span>
      </span>
    </footer>
  );
}

export function Workspace() {
  const at = useLocation();
  const path = at.split('?')[0]!;
  const look = useLook();
  const { appearance } = useWs();
  useKeys(path);
  useEffect(() => {
    startLive();
    startFrameProbe();
  }, []);
  const src = groundSrc(look);
  const style = {
    '--wb-photo': src ? `url(${src})` : 'none',
    '--wb-s': String(look.strength / 100),
  } as CSSProperties;
  const coin = /^\/coin\/([A-Za-z0-9]+)/.exec(path)?.[1]?.toUpperCase();
  return (
    <div className="wb" data-ground={src ? 'photo' : 'titanium'} style={style}>
      <div className="wb-ground" aria-hidden="true" />
      <Rail />
      <Top path={path} />
      <main className="wb-main" id="main">
        {path === '/home' ? (
          <Home />
        ) : path === '/trade' ? (
          <Markets />
        ) : path === '/trade/futures' ? (
          <Desk />
        ) : coin ? (
          <CoinPage coin={coin} />
        ) : null}
      </main>
      <KeyBar path={path} />
      {appearance && <Appearance />}
      <Reviews />
    </div>
  );
}
