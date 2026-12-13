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

export function PickSelect({
  label,
  value,
  options,
  onChange,
  set = false,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
  set?: boolean;
}) {
  return (
    <span className={set ? 'app-pick app-pick--select app-pick--set' : 'app-pick app-pick--select'}>
      {label}
      <b>{options.find((option) => option.value === value)?.label ?? value}</b>
      <Icon name="chevdown" small />
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

export function Filters({ children, label = 'Filters' }: { children: ReactNode; label?: string }) {
  return (
    <div className="app-filters" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function RemoveChip({ children, onRemove, label }: { children: ReactNode; onRemove: () => void; label?: string }) {
  return (
    <button type="button" className="app-chip app-chip--x" aria-label={label} onClick={onRemove}>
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

export function ErrLine({
  children,
  action,
  center = false,
  icon = 'alert',
}: {
  children: ReactNode;
  action?: ReactNode;
  center?: boolean;
  icon?: IconName;
}) {
  return (
    <div className={center ? 'app-errline app-errline--center' : 'app-errline'} role="alert">
      <Icon name={icon} small />
      <span className={center ? undefined : 'app-grow'}>{children}</span>
      {action}
    </div>
  );
}

export function Held({ left, children, label }: { left: number; children?: ReactNode; label?: string }) {
  const pct = Math.max(0, Math.min(1, left)) * 100;
  return (
    <div className="app-held">
      {children !== undefined && <div className="app-heldrow app-label app-t2">{children}</div>}
      <div
        className="app-held__bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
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

export function Coin({ asset, label, large = false }: { asset: string; label?: string; large?: boolean }) {
  const coin = asset.slice(asset.indexOf(':') + 1).replace(/-PERP$/i, '');
  const art = hasCoinArt(coin);
  return (
    <span
      className={large ? 'app-coin app-coin--l' : 'app-coin'}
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
