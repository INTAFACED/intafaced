import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';

export const FIELD_INPUT = 'app-field__in';

export function Fields({ children, two = false, twoLaptop = false }: { children: ReactNode; two?: boolean; twoLaptop?: boolean }) {
  return <div className={`app-fields${two ? ' app-fields--two' : ''}${twoLaptop ? ' app-fields--two-l' : ''}`}>{children}</div>;
}

export function Field({
  label,
  htmlFor,
  hint,
  hintId,
  bad = false,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  hintId?: string;
  bad?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={bad ? 'app-field app-field--bad' : 'app-field'}>
      <label className="app-field__k" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint !== undefined && (
        <small className="app-field__hint" id={hintId}>
          {hint}
        </small>
      )}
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
  const hintId = `${id}-hint`;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId} bad={bad}>
      <input
        {...input}
        id={id}
        name={formName}
        className={FIELD_INPUT}
        aria-label={name}
        aria-describedby={describedBy(input['aria-describedby'], hint, hintId)}
      />
    </Field>
  );
}

export function UnitField({
  label,
  hint,
  unit,
  value,
  onChange,
}: {
  label: ReactNode;
  hint: ReactNode;
  unit: ReactNode;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId}>
      <div className={`${FIELD_INPUT} app-unitfield`}>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-describedby={hintId}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="app-field__cur">{unit}</span>
      </div>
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
  const hintId = `${id}-hint`;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId} bad={bad}>
      <textarea
        {...area}
        id={id}
        className={`${FIELD_INPUT} ${FIELD_INPUT}--tall`}
        aria-label={name}
        aria-describedby={describedBy(area['aria-describedby'], hint, hintId)}
      />
    </Field>
  );
}

export function FileField({
  label,
  hint,
  bad = false,
  ref,
  ...input
}: { label: ReactNode; hint?: ReactNode; bad?: boolean; ref?: Ref<HTMLInputElement> } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'id' | 'type'
>) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId} bad={bad}>
      <input
        {...input}
        ref={ref}
        id={id}
        type="file"
        className={FIELD_INPUT}
        aria-describedby={describedBy(input['aria-describedby'], hint, hintId)}
      />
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

function describedBy(given: string | undefined, hint: ReactNode, hintId: string): string | undefined {
  return [given, hint === undefined || hint === null ? null : hintId].filter(Boolean).join(' ') || undefined;
}
