import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';

/** The class the input, select or textarea inside a Field carries. */
export const FIELD_INPUT = 'app-field__in';

/** Fields one under another; two side by side (two: always, twoLaptop: on a laptop only). */
export function Fields({ children, two = false, twoLaptop = false }: { children: ReactNode; two?: boolean; twoLaptop?: boolean }) {
  return <div className={`app-fields${two ? ' app-fields--two' : ''}${twoLaptop ? ' app-fields--two-l' : ''}`}>{children}</div>;
}

/** A field: its name over a sunk box as tall as a key, and a hint under it. The input slot carries FIELD_INPUT. */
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

/** A typed field: its name over the sunk box. name, when given, is what a screen reader says in place of label. */
export function TextField({
  label,
  name,
  hint,
  bad = false,
  ...input
}: { label: ReactNode; name?: string; hint?: ReactNode; bad?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'id' | 'name'
>) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint} bad={bad}>
      <input {...input} id={id} className={FIELD_INPUT} aria-label={name} />
    </Field>
  );
}

/** Words of more than a line: its name over a tall sunk box. */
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

/** A choice from a short list: its name over the sunk box. name, when given, is what a screen reader says. */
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
  options: readonly { value: string; label: string; disabled?: boolean }[];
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
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
