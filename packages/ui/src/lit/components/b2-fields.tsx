import * as React from 'react';
import { DateOrInput } from './date-input.js';

export interface ChoiceOption {
  value: string;
  label: string;
  lang?: string;
  disabled?: boolean;
}

function useIds(id: string | undefined, hint: React.ReactNode, describedBy: string | undefined) {
  const auto = React.useId();
  const controlId = id ?? auto;
  const hintId = hint ? `${controlId}-hint` : undefined;
  return { controlId, hintId, describedBy: [describedBy, hintId].filter(Boolean).join(' ') || undefined };
}

function Hint({ id, hint }: { id?: string; hint: React.ReactNode }) {
  return hint ? <small id={id}>{hint}</small> : null;
}

export type SelectFieldProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  label: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly (string | ChoiceOption)[];
  hint?: React.ReactNode;
};

export function SelectField({ label, value, onChange, options, hint, id, ...rest }: SelectFieldProps) {
  const ids = useIds(id, hint, rest['aria-describedby']);
  return (
    <div className="lt-field">
      <label htmlFor={ids.controlId}>{label}</label>
      <select {...rest} id={ids.controlId} aria-describedby={ids.describedBy} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => {
          const option = typeof o === 'string' ? { value: o, label: o } : o;
          return (
            <option key={option.value} value={option.value} lang={option.lang} disabled={option.disabled}>
              {option.label}
            </option>
          );
        })}
      </select>
      <Hint id={ids.hintId} hint={hint} />
    </div>
  );
}

export type TextAreaFieldProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  label: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: React.ReactNode;
  error?: React.ReactNode;
};

export function TextAreaField({ label, value, onChange, hint, error, id, rows = 5, ...rest }: TextAreaFieldProps) {
  const ids = useIds(id, error || hint, rest['aria-describedby']);
  return (
    <div className="lt-field">
      <label htmlFor={ids.controlId}>{label}</label>
      <textarea
        {...rest}
        id={ids.controlId}
        aria-describedby={ids.describedBy}
        aria-invalid={error ? true : rest['aria-invalid']}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? (
        <small id={ids.hintId} role="alert">
          {error}
        </small>
      ) : (
        <Hint id={ids.hintId} hint={hint} />
      )}
    </div>
  );
}

export type TextFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: React.ReactNode;
};

export function TextField({ label, value, onChange, hint, id, ...rest }: TextFieldProps) {
  const ids = useIds(id, hint, rest['aria-describedby']);
  return (
    <div className="lt-field">
      <label htmlFor={ids.controlId}>{label}</label>
      <DateOrInput
        {...rest}
        id={ids.controlId}
        aria-describedby={ids.describedBy}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Hint id={ids.hintId} hint={hint} />
    </div>
  );
}

export type CheckFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> & {
  label: React.ReactNode;
  onChange: (checked: boolean) => void;
};

export function CheckField({ label, onChange, ...rest }: CheckFieldProps) {
  return (
    <label className="lt-field">
      <input {...rest} type="checkbox" onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export type FileFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type' | 'value'> & {
  label: React.ReactNode;
  onChange: (file: File | null) => void;
  hint?: React.ReactNode;
  ref?: React.Ref<HTMLInputElement>;
};

export function FileField({ label, onChange, hint, id, ref, ...rest }: FileFieldProps) {
  const ids = useIds(id, hint, rest['aria-describedby']);
  return (
    <div className="lt-field">
      <label htmlFor={ids.controlId}>{label}</label>
      <input
        {...rest}
        ref={ref}
        id={ids.controlId}
        type="file"
        aria-describedby={ids.describedBy}
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      <Hint id={ids.hintId} hint={hint} />
    </div>
  );
}
