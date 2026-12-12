import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';

export const FIELD_INPUT = 'app-field__in';

export function Fields({ children, two = false, twoLaptop = false }: { children: ReactNode; two?: boolean; twoLaptop?: boolean }) {
  return <div className={`app-fields${two ? ' app-fields--two' : ''}${twoLaptop ? ' app-fields--two-l' : ''}`}>{children}</div>;
}

export function Field({
  label,
  htmlFor,
  hint,
  bad = false,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  bad?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={bad ? 'app-field app-field--bad' : 'app-field'}>
      <label className="app-field__k" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint !== undefined && <small className="app-field__hint">{hint}</small>}
    </div>
  );
}

export function TextField({
  label,
  name,
  formName,
  hint,
  bad = false,
  ...input
}: { label: ReactNode; name?: string; formName?: string; hint?: ReactNode; bad?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'id' | 'name'
>) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint} bad={bad}>
      <input {...input} id={id} name={formName} className={FIELD_INPUT} aria-label={name} />
    </Field>
  );
}

export function TextAreaField({
  label,
  name,
  hint,
  bad = false,
  ...area
}: { label: ReactNode; name?: string; hint?: ReactNode; bad?: boolean } & Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'className' | 'id' | 'name'
>) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint} bad={bad}>
      <textarea {...area} id={id} className={`${FIELD_INPUT} ${FIELD_INPUT}--tall`} aria-label={name} />
    </Field>
  );
}

export function ChooseField({
  label,
  name,
  hint,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: ReactNode;
  name?: string;
  hint?: ReactNode;
  options: readonly { value: string; label: string; disabled?: boolean; lang?: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <select
        id={id}
        className={FIELD_INPUT}
        aria-label={name}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled} lang={option.lang}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
