import type { CSSProperties, ReactNode } from 'react';
import { CoinArt, hasCoinArt } from '../../components/coins/coin-art.js';
import { Icon, type IconName } from './icon.js';

export function Pick({ label, value, onPress, icon }: { label?: ReactNode; value: ReactNode; onPress: () => void; icon?: IconName }) {
  return (
    <button type="button" className="app-pick" onClick={onPress} aria-haspopup="dialog">
      {icon && <Icon name={icon} small />}
      {label}
      <b>{value}</b>
      {!icon && <Icon name="chevdown" small />}
    </button>
  );
}

export function Filters({ children, label = 'Filters' }: { children: ReactNode; label?: string }) {
  return (
    <div className="app-filters" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function RemoveChip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <button type="button" className="app-chip app-chip--x" onClick={onRemove}>
      {children}
      <Icon name="close" small />
    </button>
  );
}

export function DayLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <li className="app-daylabel">
      <b>{children}</b>
      {aside !== undefined && <span>{aside}</span>}
    </li>
  );
}

export function ErrLine({ children, action, center = false }: { children: ReactNode; action?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? 'app-errline app-errline--center' : 'app-errline'} role="alert">
      <Icon name="alert" small />
      <span className={center ? undefined : 'app-grow'}>{children}</span>
      {action}
    </div>
  );
}

export function Held({ left, children }: { left: number; children?: ReactNode }) {
  const pct = Math.max(0, Math.min(1, left)) * 100;
  return (
    <div className="app-held">
      {children !== undefined && <div className="app-heldrow app-label app-t2">{children}</div>}
      <div className="app-held__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <i style={barLeft(pct)} />
      </div>
    </div>
  );
}

export function QrBox({ code, address, label, keys }: { code: ReactNode; address: string; label?: ReactNode; keys?: ReactNode }) {
  return (
    <div className="app-qrbox">
      <div className="app-qr">{code}</div>
      <div className="app-qrbox__stack">
        {label !== undefined && <span className="app-label app-t2">{label}</span>}
        <span className="app-qrbox__addr">{address}</span>
        {keys !== undefined && <div className="app-qrbox__keys">{keys}</div>}
      </div>
    </div>
  );
}

export function Coin({ asset, label }: { asset: string; label?: string }) {
  const coin = asset.slice(asset.indexOf(':') + 1).replace(/-PERP$/i, '');
  const art = hasCoinArt(coin);
  return (
    <span
      className="app-coin"
      data-fallback={art ? undefined : 'lettered'}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {art ? <CoinArt asset={coin} /> : ([...coin.toUpperCase()][0] ?? '?')}
    </span>
  );
}

function barLeft(pct: number): CSSProperties & { '--app-left': string } {
  return { '--app-left': `${pct}%` };
}
