import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './icon.js';

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="app-switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onChange(!checked)}
    />
  );
}

export function Tick({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button type="button" className="app-tick" role="checkbox" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}>
      <Icon name="check" small />
    </button>
  );
}

export function TickRow({ checked, onChange, children }: { checked: boolean; onChange: (next: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" className="app-tickrow" role="checkbox" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span className="app-tick" aria-hidden="true">
        <Icon name="check" small />
      </span>
      <span>{children}</span>
    </button>
  );
}
export function Choice({
  type = 'checkbox',
  checked,
  onChange,
  name,
  value,
  disabled = false,
  children,
}: {
  type?: 'checkbox' | 'radio';
  checked: boolean;
  onChange: (next: boolean) => void;
  name?: string;
  value?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="app-tickrow app-choice">
      <input
        type={type}
        className="app-choice__in"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={type === 'radio' ? 'app-tick app-tick--round' : 'app-tick'} aria-hidden="true">
        <Icon name="check" small />
      </span>
      <span>{children}</span>
    </label>
  );
}

export function ChoiceRow({
  checked,
  onChoose,
  name,
  value,
  sub,
  children,
}: {
  checked: boolean;
  onChoose: () => void;
  name: string;
  value: string;
  sub?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className={`app-row app-choicerow${sub === undefined ? ' app-row--one' : ''}`}>
      <input
        type="radio"
        className="app-choice__in"
        id={id}
        name={name}
        value={value}
        checked={checked}
        aria-describedby={sub === undefined ? undefined : `${id}-sub`}
        onChange={(event) => event.target.checked && onChoose()}
      />
      <span className="app-ring" aria-hidden="true" />
      <span className="app-row__main">
        <label className="app-row__name" htmlFor={id}>
          {children}
        </label>
        {sub !== undefined && (
          <span className="app-row__sub" id={`${id}-sub`}>
            {sub}
          </span>
        )}
      </span>
    </div>
  );
}

export function Mark({ done = false, n }: { done?: boolean; n?: number }) {
  const cls = `app-mark${done ? ' app-mark--done' : ''}${n !== undefined ? ' app-mark--n' : ''}`;
  return (
    <span className={cls} aria-hidden="true">
      {done ? <Icon name="check" small /> : n}
    </span>
  );
}

export function Seg<Id extends string>({
  options,
  chosen,
  onChoose,
  label,
  inPage = false,
  onKeyDown,
  pressed = false,
}: {
  options: readonly { id: Id; label: ReactNode; disabled?: boolean }[];
  chosen: Id;
  onChoose: (id: Id) => void;
  label: string;
  inPage?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  pressed?: boolean;
}) {
  const n = options.length;
  const cls = `app-seg${n === 2 ? ' app-seg--n2' : n === 3 ? ' app-seg--n3' : ''}${inPage ? ' app-seg--inpage' : ''}`;
  if (pressed)
    return (
      <div className={cls} role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === chosen} disabled={o.disabled} onClick={() => onChoose(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    );
  return (
    <div className={cls} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={o.id === chosen}
          tabIndex={onKeyDown ? (o.id === chosen ? 0 : -1) : undefined}
          onClick={() => onChoose(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
