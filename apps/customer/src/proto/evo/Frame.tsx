import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@intafaced/ui/app';
import { navigate } from '../../app/location';
import { openBox, useUi } from '../box/ui';
import { LOOKS, forgetPhoto, lookSrc, setLook, setStrength, showOf, takePhoto, useLook } from './appearance';
import { lastTick, useLive } from './live';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
export const CMD = isMac ? '⌘' : 'Ctrl ';

type Door = { path: string; label: string; icon: IconName; match: (p: string) => boolean };
const DOORS: Door[] = [
  { path: '/home', label: 'Home', icon: 'home', match: (p) => p === '/home' },
  { path: '/trade', label: 'Markets', icon: 'chart', match: (p) => p === '/trade' || p.startsWith('/coin/') },
  { path: '/money', label: 'Money', icon: 'money', match: (p) => p.startsWith('/money') },
  { path: '/uc/account', label: 'Account', icon: 'account', match: (p) => p.startsWith('/uc/account') },
];
const DESK: Door = { path: '/trade/futures', label: 'Pro Desk', icon: 'desk', match: (p) => p.startsWith('/trade/futures') };

/** The atmosphere: Tier 0. A fixed picture, blurred once, under a veil. Never re-blurred, never animated. */
function Atmosphere() {
  const look = useLook();
  const src = lookSrc(look);
  const show = showOf(look);
  return (
    <div className="evo-atmos" aria-hidden="true">
      {src ? <img className="evo-atmos__pic" src={src} alt="" decoding="async" /> : null}
      <div className="evo-atmos__veil" style={{ opacity: 1 - show }} />
    </div>
  );
}

function Rail({ path }: { path: string }) {
  const link = (d: Door) => (
    <a
      key={d.path}
      href={d.path}
      className="evo-rail__door"
      aria-current={d.match(path) ? 'page' : undefined}
      onClick={(e) => {
        e.preventDefault();
        navigate(d.path);
      }}
    >
      <Icon name={d.icon} />
      <span>{d.label}</span>
    </a>
  );
  return (
    <nav className="evo-rail" aria-label="Main">
      <a
        className="evo-rail__mark"
        href="/home"
        aria-label="INTAFACED home"
        onClick={(e) => {
          e.preventDefault();
          navigate('/home');
        }}
      >
        <img src="/brand/mark-small.svg" alt="" width={22} height={22} />
      </a>
      {DOORS.map(link)}
      <span className="evo-rail__rule" aria-hidden="true" />
      {link(DESK)}
    </nav>
  );
}

export function Appearance({ onClose }: { onClose: () => void }) {
  const look = useLook();
  const file = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? box.current?.querySelector('button');
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest('[data-appearance-key]')) onClose();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', away, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', away, true);
    };
  }, [onClose]);
  return (
    <div className="evo-float evo-look" ref={box} role="dialog" aria-label="Appearance">
      <div className="evo-look__head">
        <strong>Appearance</strong>
        <span>Your picture stays in this browser.</span>
      </div>
      <div className="evo-look__grid">
        {LOOKS.map((l) => (
          <button key={l.id} type="button" className="evo-look__tile" aria-pressed={look.look === l.id} onClick={() => setLook(l.id)}>
            <span className="evo-look__swatch" data-look={l.id} style={l.src ? { backgroundImage: `url(${l.src})` } : undefined} />
            <span>{l.name}</span>
          </button>
        ))}
        <button
          type="button"
          className="evo-look__tile"
          aria-pressed={look.look === 'own'}
          onClick={() => (look.own ? setLook('own') : file.current?.click())}
        >
          <span className="evo-look__swatch evo-look__swatch--own" style={look.own ? { backgroundImage: `url(${look.own})` } : undefined}>
            {look.own ? null : <Icon name="plus" />}
          </span>
          <span>{look.own ? 'Your photo' : 'Add a photo'}</span>
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) setSaid(await takePhoto(f));
        }}
      />
      <label className="evo-look__strength">
        <span>Background strength</span>
        <input
          type="range"
          min={0}
          max={100}
          value={look.strength}
          disabled={look.look === 'titanium'}
          onChange={(e) => setStrength(Number(e.target.value))}
          aria-valuetext={`${look.strength}%`}
        />
        <output>{look.look === 'titanium' ? 'Off' : `${look.strength}%`}</output>
      </label>
      <p className="evo-look__note">
        The picture shows through the frame and, more faintly, the panels. A bright photo is toned down so every number stays readable.
      </p>
      {look.own ? (
        <div className="evo-look__own">
          <button type="button" className="evo-btn evo-btn--quiet" onClick={() => file.current?.click()}>
            Change photo
          </button>
          <button type="button" className="evo-btn evo-btn--quiet" onClick={forgetPhoto}>
            Remove photo
          </button>
        </div>
      ) : null}
      {said ? (
        <p className="evo-look__said" role="status">
          {said}
        </p>
      ) : null}
    </div>
  );
}

function Fresh() {
  useLive();
  const [, force] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => force((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const at = lastTick();
  const age = at ? Math.max(0, Math.round((Date.now() - at) / 100) / 10) : null;
  return (
    <span className="evo-fresh" data-stale={age !== null && age > 5 ? 'true' : undefined}>
      <i aria-hidden="true" />
      {age === null ? 'Waiting for prices' : age > 5 ? `Prices ${Math.round(age)} s old` : 'Prices live'}
    </span>
  );
}

export function Frame({
  path,
  bar,
  keys,
  children,
}: {
  path: string;
  /** What sits in the top bar's left part on this page (the desk puts its layouts here). */
  bar?: ReactNode;
  keys?: ReactNode;
  children: ReactNode;
}) {
  const [looking, setLooking] = useState(false);
  const { open } = useUi();
  const look = useLook();
  return (
    <div
      className="evo"
      data-evo=""
      data-pic={lookSrc(look) && showOf(look) > 0 ? '' : undefined}
      style={{ ['--show' as string]: showOf(look).toFixed(3) }}
    >
      <Atmosphere />
      <Rail path={path} />
      <header className="evo-top" data-bar="chrome">
        <div className="evo-top__left">{bar}</div>
        <button type="button" className="evo-search" aria-expanded={open} onClick={() => openBox()}>
          <Icon name="search" />
          <span>Find or do anything</span>
          <kbd>{CMD}K</kbd>
        </button>
        <div className="evo-top__right">
          <span
            className="evo-net"
            data-bar="venue"
            title="Every price, balance and order here is demo data on the Hyperliquid test network"
          >
            <i aria-hidden="true" /> Hyperliquid testnet
          </span>
          <button
            type="button"
            className="evo-iconkey"
            data-appearance-key=""
            aria-label="Appearance"
            aria-expanded={looking}
            onClick={() => setLooking((x) => !x)}
          >
            <Icon name="sliders" />
          </button>
          <button type="button" className="evo-iconkey" aria-label="Notifications" onClick={() => navigate('/notifications')}>
            <Icon name="bell" />
          </button>
          <button type="button" className="evo-avatar" aria-label="Account" onClick={() => navigate('/uc/account')}>
            NT
          </button>
          {looking ? <Appearance onClose={() => setLooking(false)} /> : null}
        </div>
      </header>
      <main className="evo-main">{children}</main>
      <footer className="evo-keys" data-bar="chrome">
        <div className="evo-keys__left">
          <Fresh />
          <span>Demo data · nothing here is signed or sent</span>
        </div>
        <div className="evo-keys__right">
          {keys}
          <span>
            <kbd>{CMD}K</kbd> Find or do
          </span>
          <span>
            <kbd>Right-click</kbd> Actions
          </span>
        </div>
      </footer>
    </div>
  );
}
