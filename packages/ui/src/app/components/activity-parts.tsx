import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';
import { Field, FIELD_INPUT } from './field.js';
import { Icon, type IconName } from './icon.js';

export function SearchInput(props: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  return <input type="text" autoComplete="off" spellCheck={false} enterKeyHint="search" {...props} className="app-search__input" />;
}

export function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="app-search app-actsearch">
      <Icon name="search" small />
      <input
        type="search"
        aria-label={label}
        value={value}
        placeholder={label}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function openOwnPicker(input: HTMLInputElement) {
  try {
    input.showPicker();
  } catch {
    input.focus();
  }
}

export function DayField({
  label,
  value,
  words,
  empty,
  onChange,
}: {
  label: string;
  value: string;
  words: string;
  empty: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <span className="app-actday">
        <input
          id={id}
          type="date"
          className={FIELD_INPUT}
          value={value}
          onClick={(event) => openOwnPicker(event.currentTarget)}
          onChange={(event) => onChange(event.target.value)}
        />
        <span aria-hidden="true" data-empty={words ? undefined : ''}>
          {words || empty}
        </span>
      </span>
    </Field>
  );
}

export function KeyedField({
  label,
  value,
  maxLength,
  placeholder,
  bad,
  said,
  onChange,
  action,
}: {
  label: string;
  value: string;
  maxLength: number;
  placeholder: string;
  bad: boolean;
  said: ReactNode;
  onChange: (value: string) => void;
  action: ReactNode;
}) {
  const id = useId();
  return (
    <div className="app-field">
      <label className="app-field__k" htmlFor={id}>
        {label}
      </label>
      <div className="app-searchrow">
        <input
          id={id}
          className={FIELD_INPUT}
          type="text"
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete="off"
          aria-invalid={bad || undefined}
          aria-describedby={`${id}-said`}
          onChange={(event) => onChange(event.target.value)}
        />
        {action}
      </div>
      <small id={`${id}-said`} className="app-field__hint" role="status">
        {said}
      </small>
    </div>
  );
}

export function SmallIconKey({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <button type="button" className="app-iconkey app-iconkey--sm" aria-label={label} onClick={onPress}>
      <Icon name={icon} small />
    </button>
  );
}

export function RowName({
  children,
  current,
  testId,
  onPress,
}: {
  children: ReactNode;
  current: boolean;
  testId: string;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      className="app-actlink"
      aria-current={current || undefined}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

export function LinkKey({ children, onPress }: { children: ReactNode; onPress: () => void }) {
  return (
    <button type="button" className="app-link" onClick={onPress}>
      {children}
    </button>
  );
}
