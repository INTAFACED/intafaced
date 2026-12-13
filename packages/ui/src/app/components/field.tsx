import { useId, useState, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { Icon } from './icon.js';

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
  hideLabel = false,
  inline = false,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  hintId?: string;
  bad?: boolean;
  hideLabel?: boolean;
  inline?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={['app-field', bad ? 'app-field--bad' : '', inline ? 'app-field--inline' : ''].filter(Boolean).join(' ')}>
      <label className={hideLabel ? 'app-field__k app-sr' : 'app-field__k'} htmlFor={htmlFor}>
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
  hideLabel = false,
  ...input
}: { label: ReactNode; name?: string; formName?: string; hint?: ReactNode; bad?: boolean; hideLabel?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'id' | 'name'
>) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId} bad={bad} hideLabel={hideLabel}>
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

export function CodeField({
  label,
  formName,
  cells = 6,
  bad = false,
  plain = false,
  named = false,
  ...input
}: { label: ReactNode; formName: string; cells?: number; bad?: boolean; plain?: boolean; named?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'id' | 'name' | 'onInput'
>) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const digits = typed.replace(/\s/g, '');
  const boxed = !plain && /^\d*$/.test(digits) && digits.length <= cells;
  return (
    <div className={`app-field${bad ? ' app-field--bad' : ''}`}>
      <label className="app-field__k" htmlFor={id} data-sr-only={boxed && !named ? '' : undefined}>
        {label}
      </label>
      <div className={`app-code6${bad ? ' app-code6--bad' : ''}`}>
        <input
          {...input}
          id={id}
          name={formName}
          className={boxed ? 'app-code6__in' : FIELD_INPUT}
          inputMode={plain ? undefined : (input.inputMode ?? 'numeric')}
          aria-invalid={bad || undefined}
          onInput={(event) => setTyped(event.currentTarget.value)}
        />
        {boxed && (
          <span className="app-code6__cells" aria-hidden="true">
            {Array.from({ length: cells }, (_, i) => (
              <span
                key={i}
                className={i === Math.min(digits.length, cells - 1) ? 'app-code6__cell app-code6__cell--now' : 'app-code6__cell'}
              >
                {digits[i]}
              </span>
            ))}
          </span>
        )}
      </div>
    </div>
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
  required,
  formName,
  chevron = false,
  inline = false,
}: {
  label: ReactNode;
  name?: string;
  hint?: ReactNode;
  options: readonly { value: string; label: string; disabled?: boolean; lang?: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  formName?: string;
  chevron?: boolean;
  inline?: boolean;
}) {
  const id = useId();
  const list = (
    <select
      id={id}
      className={FIELD_INPUT}
      aria-label={name}
      name={formName}
      value={value}
      disabled={disabled}
      required={required}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled} lang={option.lang}>
          {option.label}
        </option>
      ))}
    </select>
  );
  return (
    <Field label={label} htmlFor={id} hint={hint} inline={inline}>
      {chevron ? (
        <span className="app-selbox">
          {list}
          <Icon name="chevdown" small />
        </span>
      ) : (
        list
      )}
    </Field>
  );
}

function describedBy(given: string | undefined, hint: ReactNode, hintId: string): string | undefined {
  return [given, hint === undefined || hint === null ? null : hintId].filter(Boolean).join(' ') || undefined;
}
