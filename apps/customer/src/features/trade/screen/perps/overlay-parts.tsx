/**
 * The redesign's menu and dialog parts, its own class names (`overlays.css`) on the kit's controls: its icons, a switch row
 * pressed anywhere along it, a tick box and a radio row, and a choice from a list.
 */
import { useId, type ReactNode } from 'react';
import { Button, DateOrInput } from '@intafaced/ui/lit';
import { ListSelect } from '@intafaced/ui/lit/templates';
import './overlays.css';

const ICONS = {
  gear: (
    <>
      <circle cx="8" cy="8" r="2.35" />
      <path d="M8 1.4v2.1M8 12.5v2.1M1.4 8h2.1M12.5 8h2.1M3.4 3.4l1.5 1.5M11.1 11.1l1.5 1.5M12.6 3.4l-1.5 1.5M4.9 11.1l-1.5 1.5" />
    </>
  ),
  privacy: <path d="M2 5.2c1.5-1.5 3.4-2.3 6-2.3s4.5.8 6 2.3M4.2 7.4C5.6 9.4 6.9 10.4 8 10.4s2.4-1 3.8-3M2.6 2.6l10.8 10.8" />,
  keyboard: (
    <>
      <rect x="1.2" y="4" width="13.6" height="8" rx="1.4" />
      <path d="M3.4 6.3h.01M5.6 6.3h.01M7.8 6.3h.01M10 6.3h.01M12.2 6.3h.01M4.5 8.6h.01M6.7 8.6h.01M8.9 8.6h.01M11.1 8.6h.01M4.6 10.5h6.8" />
    </>
  ),
  help: (
    <>
      <circle cx="8" cy="8" r="6.3" />
      <path d="M6.3 6.1a1.8 1.8 0 1 1 2.7 1.6c-.7.4-1 .9-1 1.7v.2M8 12v.3" />
    </>
  ),
  phone: (
    <>
      <rect x="4.2" y="1.4" width="7.6" height="13.2" rx="1.6" />
      <path d="M7.1 12.3h1.8" />
    </>
  ),
  bell: <path d="M8 1.7a4.2 4.2 0 0 0-4.2 4.2v2.6L2.2 11h11.6l-1.6-2.5V5.9A4.2 4.2 0 0 0 8 1.7ZM6.5 13a1.6 1.6 0 0 0 3 0" />,
  plus: <path d="M8 2.6v10.8M2.6 8h10.8" />,
  close: <path d="m3.4 3.4 9.2 9.2M12.6 3.4 3.4 12.6" />,
  search: <path d="M7 2.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6ZM10.6 10.6 14 14" />,
  drag: <path strokeWidth="2.2" d="M5.6 4.4h.01M10.4 4.4h.01M5.6 8h.01M10.4 8h.01M5.6 11.6h.01M10.4 11.6h.01" />,
} as const;

export function OverlayIcon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <span className={className ? `lo-ico ${className}` : 'lo-ico'} aria-hidden="true">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        {ICONS[name]}
      </svg>
    </span>
  );
}

export function CloseKey({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button tone="bare" className="lo-close" aria-label={label} title={label} onClick={onClick}>
      <OverlayIcon name="close" />
    </Button>
  );
}

/** A setting that is on or off: the whole row turns it. `why` says on the row what a switch that can't be turned waits for. */
export function SwitchRow({
  label,
  help,
  why,
  checked,
  disabled,
  plain = false,
  onChange,
  testId,
}: {
  label: string;
  help?: string;
  why?: string;
  checked: boolean;
  disabled?: boolean;
  /** Its words in the row's regular weight, as a sub-row under a section's title is (the redesign's Price page, S07b). */
  plain?: boolean;
  onChange: (next: boolean) => void;
  testId: string;
}) {
  const note = useId();
  return (
    <Button
      tone="bare"
      role="switch"
      className={plain ? 'lo-row lo-switch-row lo-switch-row--plain' : 'lo-row lo-switch-row'}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={why ? note : undefined}
      title={help}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      data-testid={testId}
    >
      <span className="lo-row-label">
        {label}
        {why ? (
          <span id={note} className="lo-order-sublabel">
            {why}
          </span>
        ) : null}
      </span>
      <span className="lo-switch-track" aria-hidden="true">
        <span className="lo-switch-knob" />
      </span>
    </Button>
  );
}

export function CheckRow({
  children,
  checked,
  disabled,
  standalone,
  onChange,
  testId,
}: {
  children: ReactNode;
  checked: boolean;
  disabled?: boolean;
  standalone?: boolean;
  onChange: (next: boolean) => void;
  testId: string;
}) {
  return (
    <label className={standalone ? 'lo-check-row lo-check-row--standalone' : 'lo-check-row'}>
      <span className={disabled ? 'lo-check-box is-disabled' : 'lo-check-box'}>
        <DateOrInput
          type="checkbox"
          className="lo-check"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          data-testid={testId}
        />
      </span>
      <span className="lo-check-label">{children}</span>
    </label>
  );
}

export function RadioRow({
  children,
  name,
  value,
  checked,
  onPick,
  testId,
}: {
  children: ReactNode;
  name: string;
  value: string;
  checked: boolean;
  onPick: () => void;
  testId: string;
}) {
  return (
    <label className="lo-radio-row">
      <DateOrInput
        type="radio"
        className="lo-radio"
        name={name}
        value={value}
        checked={checked}
        onChange={(e) => e.target.checked && onPick()}
        data-testid={testId}
      />
      <span className="lo-radio-label">{children}</span>
    </label>
  );
}

/** One choice from a list, named by `label`, which the row beside it shows: the kit's own list, opened and moved with the keyboard. */
export function OverlaySelect({
  testId,
  ...props
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange?: (next: string) => void;
  disabled?: boolean;
  title?: string;
  testId: string;
}) {
  return (
    <div className="lo-select-wrap" data-testid={testId} data-value={props.value}>
      <ListSelect {...props} options={props.options.map((o) => ({ ...o, data: { 'data-value': o.value } }))} size="sm" />
    </div>
  );
}

/** The foot of a settings page: its rule and the key that puts the page back. */
export function ResetKey({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId: string }) {
  return (
    <div className="lo-reset-block">
      <div className="lo-divider" />
      <Button tone="bare" className="lo-reset" onClick={onClick} data-testid={testId}>
        {children}
      </Button>
    </div>
  );
}
