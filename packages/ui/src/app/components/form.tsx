import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

type Box =
  | ({ kind?: 'input' } & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'style' | 'id'>)
  | ({ kind: 'area' } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className' | 'style' | 'id'>)
  | ({ kind: 'select'; children: ReactNode } & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className' | 'style' | 'id'>);

export function Field({ name, hint, bad = false, ...box }: { name: ReactNode; hint?: ReactNode; bad?: boolean } & Box) {
  const id = useId();
  const hintId = hint === undefined ? undefined : `${id}-hint`;
  const shared = { id, className: 'app-field__in', 'aria-describedby': hintId, 'aria-invalid': bad || undefined };
  let inner: ReactNode;
  if (box.kind === 'area') {
    const { kind: _k, ...rest } = box;
    inner = <textarea {...rest} {...shared} />;
  } else if (box.kind === 'select') {
    const { kind: _k, children, ...rest } = box;
    inner = (
      <select {...rest} {...shared}>
        {children}
      </select>
    );
  } else {
    const { kind: _k, ...rest } = box;
    inner = <input {...rest} {...shared} />;
  }
  return (
    <div className={bad ? 'app-field app-field--bad' : 'app-field'}>
      <label className="app-field__name" htmlFor={id}>
        {name}
      </label>
      {inner}
      {hint !== undefined && (
        <span className="app-field__hint" id={hintId}>
          {hint}
        </span>
      )}
    </div>
  );
}

export function Fields({ two = false, children }: { two?: boolean; children: ReactNode }) {
  return <div className={two ? 'app-fields app-fields--two' : 'app-fields'}>{children}</div>;
}

export function Switch({
  label,
  on,
  onChange,
  disabled = false,
}: {
  label: string;
  on: boolean;
  onChange?: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="app-switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange?.(!on)}
    />
  );
}

export function Tick({
  children,
  checked,
  onChange,
  disabled = false,
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="app-tickrow">
      <input
        type="checkbox"
        className="app-tick"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

export function Mark({ done, n }: { done: boolean; n?: number }) {
  return (
    <span className={done ? 'app-mark app-mark--done' : 'app-mark'} aria-hidden="true">
      {n ?? null}
    </span>
  );
}

export function Seg<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly { id: T; label: ReactNode; href?: string }[];
  value: T;
  onChange?: (id: T) => void;
}) {
  const n = items.length;
  const cls = `app-seg${n === 2 ? ' app-seg--n2' : n === 3 ? ' app-seg--n3' : ''}`;
  return (
    <div className={cls} role="tablist" aria-label={label}>
      {items.map((it) =>
        it.href ? (
          <a key={it.id} role="tab" href={it.href} aria-selected={it.id === value} className="app-seg__tab">
            {it.label}
          </a>
        ) : (
          <button key={it.id} type="button" role="tab" aria-selected={it.id === value} onClick={() => onChange?.(it.id)}>
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
