import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

export function Field({
  label,
  name,
  value,
  onChange,
  placeholder,
  maxLength,
  hint,
  type = 'text',
  lang,
  disabled,
  autoComplete,
  spellCheck,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  hint?: ReactNode;
  type?: 'text' | 'search' | 'email';
  lang?: string;
  disabled?: boolean;
  autoComplete?: string;
  spellCheck?: boolean;
}) {
  const id = useId();
  return (
    <div className="app-field">
      <label className="app-field__k" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="app-field__in"
        type={type}
        name={name}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        lang={lang}
        disabled={disabled}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint !== undefined && <span className="app-field__hint">{hint}</span>}
    </div>
  );
}

export function SelectBox({
  label,
  name,
  value,
  onChange,
  options,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string; lang?: string }[];
}) {
  const id = useId();
  return (
    <div className="app-field">
      <label className="app-field__k" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="app-field__in" name={name} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} lang={o.lang}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Note({ children, quiet = false, role }: { children: ReactNode; quiet?: boolean; role?: 'status' | 'note' }) {
  return (
    <div className={quiet ? 'app-note app-note--quiet' : 'app-note'} role={role}>
      {children}
    </div>
  );
}

export function DeadEnd({
  title,
  icon = 'clock',
  children,
  keys,
  headingLevel = 2,
}: {
  title: ReactNode;
  icon?: IconName;
  children?: ReactNode;
  keys?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="app-deadend">
      <span className="app-deadend__mark" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <Heading className="app-title">{title}</Heading>
      {children}
      {keys !== undefined && <div className="app-keys">{keys}</div>}
    </div>
  );
}
