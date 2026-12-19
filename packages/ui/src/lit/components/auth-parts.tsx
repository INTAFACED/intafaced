import * as React from 'react';
import { clsx } from 'clsx';

type RadioInput = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'children' | 'title'>;

export function ChoiceTile({
  title,
  detail,
  onSelect,
  className,
  ...rest
}: RadioInput & { title: React.ReactNode; detail?: React.ReactNode; onSelect?: () => void }) {
  return (
    <label className={clsx('lt-choice-tile', className)}>
      <input {...rest} type="radio" onChange={(e) => e.target.checked && onSelect?.()} />
      <span className="lt-choice-tile__title">{title}</span>
      {detail ? <small className="lt-choice-tile__detail">{detail}</small> : null}
    </label>
  );
}

export type RadioTrackOption = { value: string; label: React.ReactNode };

export function RadioTrack({
  name,
  options,
  value,
  defaultValue,
  onChange,
  disabled,
  className,
}: {
  name: string;
  options: readonly RadioTrackOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={clsx('lt-radio-track', className)}>
      {options.map((o) => (
        <label key={o.value} className="lt-radio-track__option">
          <input
            type="radio"
            name={name}
            value={o.value}
            disabled={disabled}
            {...(value === undefined
              ? defaultValue === undefined
                ? {}
                : { defaultChecked: defaultValue === o.value }
              : { checked: value === o.value })}
            onChange={(e) => e.target.checked && onChange?.(o.value)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export function WalletCard({
  mark,
  label,
  value,
  className,
  ...rest
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> & { mark: React.ReactNode; label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div {...rest} className={clsx('lt-wallet-card', className)}>
      <div className="lt-wallet-card__card">
        <span className="lt-wallet-card__top">
          <span className="lt-wallet-card__mark">{mark}</span>
          <span className="lt-wallet-card__spark" aria-hidden="true" />
        </span>
        <span className="lt-wallet-card__label">{label}</span>
        <span className="lt-wallet-card__value">{value}</span>
      </div>
    </div>
  );
}
