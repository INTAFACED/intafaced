import * as React from 'react';
import { clsx } from 'clsx';
import { BrandLockup, BrandMark, BrandWordmark } from '../../brand/brand.js';
import { moveFocusByArrow } from './arrow-focus.js';
import { DateOrInput } from './date-input.js';
import type { DataMarks } from './b2-table.js';
import { doors as doorOrder, type Door } from '../doors.js';
import type { GateReason, LegalSlotProps, Refusal } from '../contracts.js';

type Div = React.HTMLAttributes<HTMLDivElement>;

export type SurfaceProps = Div & {
  flush?: boolean;
  lightFrom?: 'top' | 'bottom';
  corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
} & ({ layer?: 'content'; material?: 'solid' | 'raised' | 'corner' } | { layer: 'nav' | 'sheet'; material?: never });

const cornerXY = {
  'top-left': ['0%', '0%'],
  'top-right': ['100%', '0%'],
  'bottom-left': ['0%', '100%'],
  'bottom-right': ['100%', '100%'],
} as const;

export function Surface({
  layer = 'content',
  material,
  flush,
  lightFrom = 'top',
  corner = 'top-left',
  className,
  style,
  ...rest
}: SurfaceProps) {
  const [x, y] = cornerXY[corner];
  return (
    <div
      {...rest}
      className={clsx('lit-surface', className)}
      data-layer={layer}
      data-material={layer === 'content' ? (material ?? 'solid') : undefined}
      data-flush={flush || undefined}
      style={
        {
          '--lit-light-angle': lightFrom === 'top' ? '0deg' : '180deg',
          '--lit-corner-x': x,
          '--lit-corner-y': y,
          ...style,
        } as React.CSSProperties
      }
    />
  );
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'primary' | 'secondary' | 'quiet' | 'up' | 'down' | 'bare';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  flush?: boolean;
  busy?: boolean;
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { tone = 'secondary', size = 'md', block, flush, busy = false, className, type = 'button', onClick, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      disabled={rest.disabled && !busy}
      aria-busy={busy || rest['aria-busy'] || undefined}
      aria-disabled={busy || rest['aria-disabled'] || undefined}
      onClick={
        busy
          ? (event) => {
              event.preventDefault();
            }
          : onClick
      }
      className={clsx(tone === 'bare' ? 'lit-bare' : 'lit-button', className)}
      data-slot="button"
      data-variant={tone === 'quiet' ? 'ghost' : tone}
      data-tone={tone}
      data-size={size}
      data-block={block || undefined}
      data-flush={flush || undefined}
    />
  );
});

export type SwitchProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
};

export function Switch({ checked, onChange, label, className, onClick, ...rest }: SwitchProps) {
  return (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={rest['aria-label'] ?? label}
      className={clsx('lit-switch', className)}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onChange(!checked);
      }}
    />
  );
}

export type SegmentedProps<T extends string> = {
  options: readonly { value: T; label: string; name?: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  marks?: DataMarks;
  oneTabStop?: boolean;
};

function tabStopOf(
  at: number,
  { options, value, oneTabStop }: { options: readonly { value: string }[]; value: string | null; oneTabStop: boolean },
) {
  if (!oneTabStop) return undefined;
  const chosen = options.findIndex((o) => o.value === value);
  return at === Math.max(0, chosen) ? 0 : -1;
}

export function Segmented<T extends string>({ options, value, onChange, label, className, marks, oneTabStop = false }: SegmentedProps<T>) {
  return (
    <div {...marks} className={clsx('lit-segmented', className)} role="group" aria-label={label} onKeyDown={moveFocusByArrow}>
      {options.map((o, at) => (
        <button
          key={o.value}
          type="button"
          tabIndex={tabStopOf(at, { options, value, oneTabStop })}
          aria-pressed={o.value === value}
          aria-label={o.name}
          title={o.name}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export type ToggleChipsProps<T extends string> = {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (next: T | null) => void;
  label: string;
  clearable?: boolean;
  className?: string;
  oneTabStop?: boolean;
  disabled?: boolean;
};

export function ToggleChips<T extends string>({
  options,
  value,
  onChange,
  label,
  clearable = false,
  className,
  oneTabStop = false,
  disabled,
}: ToggleChipsProps<T>) {
  return (
    <div className={clsx('lit-chips', className)} role="group" aria-label={label} onKeyDown={moveFocusByArrow}>
      {options.map((o, at) => (
        <button
          key={o.value}
          type="button"
          tabIndex={tabStopOf(at, { options, value, oneTabStop })}
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => (o.value !== value ? onChange(o.value) : clearable ? onChange(null) : undefined)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  before?: React.ReactNode;
  after?: React.ReactNode;
  ref?: React.Ref<HTMLInputElement>;
};

export function Field({ label, hint, error, before, after, id, className, ...rest }: FieldProps) {
  const auto = React.useId();
  const inputId = id ?? auto;
  const describedBy =
    [rest['aria-describedby'], hint ? `${inputId}-hint` : null, error ? `${inputId}-error` : null].filter(Boolean).join(' ') || undefined;
  const own = { ...rest, id: inputId, 'aria-invalid': error ? true : rest['aria-invalid'], 'aria-describedby': describedBy };
  const input = <DateOrInput {...own} />;
  return (
    <div className={clsx('lit-field-control', className)}>
      <label htmlFor={inputId}>{label}</label>
      {before || after ? (
        <div data-part="box">
          {before ? (
            <span data-part="before" aria-hidden="true">
              {before}
            </span>
          ) : null}
          {input}
          {after}
        </div>
      ) : (
        input
      )}
      {hint && (
        <span id={`${inputId}-hint`} data-part="hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${inputId}-error`} data-part="error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export type SelectOption =
  | string
  | {
      value: string;
      label: string;
      lang?: string;
      dir?: 'ltr' | 'rtl';
      disabled?: boolean;
      style?: React.CSSProperties;
      marks?: DataMarks;
    };

export type SelectProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'children'> & {
  label: React.ReactNode;
  options: readonly SelectOption[];
  onChange?: (value: string) => void;
  hint?: React.ReactNode;
  layout?: 'row';
};

export function Select({ label, options, onChange, hint, layout, className, ...rest }: SelectProps) {
  const labelId = `${React.useId()}-label`;
  return (
    <label className={clsx('lt-field', className)} data-layout={layout}>
      <span id={labelId}>{label}</span>
      <select aria-labelledby={rest['aria-label'] ? undefined : labelId} {...rest} onChange={(e) => onChange?.(e.target.value)}>
        {options.map((o) => {
          const value = typeof o === 'string' ? o : o.value;
          return typeof o === 'string' ? (
            <option key={value} value={value}>
              {o}
            </option>
          ) : (
            <option {...o.marks} key={value} value={value} lang={o.lang} dir={o.dir} disabled={o.disabled} style={o.style}>
              {o.label}
            </option>
          );
        })}
      </select>
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export type CheckboxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'children'> & {
  children: React.ReactNode;
  onCheckedChange?: (checked: boolean) => void;
  layout?: 'row';
};

export function Checkbox({ children, onCheckedChange, layout, className, ...rest }: CheckboxProps) {
  return (
    <label className={clsx('lt-field', className)} data-layout={layout}>
      <input {...rest} type="checkbox" onChange={(e) => onCheckedChange?.(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export type RadioProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'children'> & {
  children: React.ReactNode;
  onSelect?: () => void;
};

export function Radio({ children, onSelect, className, ...rest }: RadioProps) {
  return (
    <label className={clsx('lt-field', className)}>
      <input {...rest} type="radio" onChange={(e) => e.target.checked && onSelect?.()} />
      <span>{children}</span>
    </label>
  );
}

export type TextAreaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'children'> & {
  label: string;
  hint?: string;
  onChange?: (value: string) => void;
  ref?: React.Ref<HTMLTextAreaElement>;
};

export function TextArea({ label, hint, onChange, className, id, ...rest }: TextAreaProps) {
  const auto = React.useId();
  const hintId = `${id ?? auto}-hint`;
  return (
    <label className={clsx('lt-field', className)}>
      <span>{label}</span>
      <textarea
        {...rest}
        id={id}
        aria-describedby={[rest['aria-describedby'], hint ? hintId : null].filter(Boolean).join(' ') || undefined}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {hint ? <small id={hintId}>{hint}</small> : null}
    </label>
  );
}

export type FigurePart = { readonly type: string; readonly value: string };

export type FigureProps = {
  parts: readonly FigurePart[];
  size?: 'hero' | 'figure' | 'body';
  test?: boolean;
  stale?: string;
  className?: string;
};

const partClass = (t: string) =>
  t === 'currency' || t === 'unit' ? 'lit-figure__unit' : t === 'decimal' || t === 'fraction' ? 'lit-figure__minor' : undefined;

export function Figure({ parts, size = 'figure', test, stale, className }: FigureProps) {
  return (
    <span className={clsx('lit-figure', className)} data-slot="money" data-size={size}>
      <span className="lit-sr" dir="ltr" data-ltr="">
        {parts.map((p) => p.value).join('')}
      </span>
      <span aria-hidden="true" dir="ltr" data-ltr="">
        {parts.map((p, i) => (
          <span key={i} className={partClass(p.type)}>
            {p.value}
          </span>
        ))}
      </span>
      {(test || stale) && (
        <span className="lit-figure__marks">
          {test && <span className="lit-test">TEST</span>}
          {stale && (
            <span className="lit-tag" data-tone="neutral">
              {stale}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export type ChangeProps = {
  text: string;
  dir: 'up' | 'down' | 'flat';
  spoken: string;
  className?: string;
};

export function Change({ text, dir, spoken, className }: ChangeProps) {
  return (
    <span className={clsx('lit-change', className)} data-dir={dir}>
      {dir !== 'flat' && (
        <>
          <span className={`lt-arrow lt-arrow-${dir}`} aria-hidden="true" data-arrow={dir} />{' '}
        </>
      )}
      <span className="lit-sr">{spoken} </span>
      <span dir="ltr" data-ltr="">
        {text}
      </span>
    </span>
  );
}

export const FinePrint = ({ className, ...rest }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span {...rest} className={clsx('lit-fine', className)} />
);

export const Tag = ({
  tone,
  className,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: 'accent' | 'up' | 'down' | 'neutral' | 'warn' | 'error' }) => (
  <span {...rest} className={clsx('lit-tag', className)} data-tone={tone} />
);

export function RefusalBox({ refusal, className }: { refusal: Refusal; className?: string }) {
  return (
    <div className={clsx('lit-refusal', className)} data-variant={refusal.variant} role="status">
      <div>
        <div data-part="title">{refusal.title}</div>
        <div data-part="body">{refusal.body}</div>
        {refusal.reference && (
          <FinePrint data-part="reference" style={{ display: 'block' }}>
            {refusal.reference}
          </FinePrint>
        )}
        {refusal.action && (
          <a
            className="lit-button"
            data-slot="button"
            data-variant="ghost"
            data-tone="quiet"
            href={refusal.action.href}
            onClick={
              refusal.action.onPress
                ? (event) => {
                    event.preventDefault();
                    refusal.action?.onPress?.();
                  }
                : undefined
            }
          >
            {refusal.action.label}
          </a>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  className,
}: {
  title: string;
  body?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('lit-empty', className)}>
      <div data-part="title">{title}</div>
      {body && <div>{body}</div>}
      {action}
    </div>
  );
}

export type DoorLink = { door: Door; label: string; href: string; icon: React.ReactNode };

function orderedDoors(links: readonly DoorLink[]): DoorLink[] {
  return doorOrder.map((d) => {
    const l = links.find((x) => x.door === d);
    if (!l) throw new Error(`navigation is missing the ${d} door`);
    return l;
  });
}

function DoorLinks({ links, current }: { links: readonly DoorLink[]; current: Door }) {
  return orderedDoors(links).map((l) => (
    <a key={l.door} className="lit-door" href={l.href} aria-current={l.door === current ? 'page' : undefined}>
      <span aria-hidden="true">{l.icon}</span>
      {l.label}
    </a>
  ));
}

export function Rail({
  links,
  current,
  brand,
  footer,
  label,
}: {
  links: readonly DoorLink[];
  current: Door;
  brand?: React.ReactNode;
  footer?: React.ReactNode;
  label: string;
}) {
  return (
    <nav aria-label={label}>
      <Surface layer="nav" className="lit-rail">
        {brand}
        <DoorLinks links={links} current={current} />
        {footer}
      </Surface>
    </nav>
  );
}

export function Logo({
  variant = 'lockup',
  lit,
  size = 24,
  className,
}: {
  variant?: 'mark' | 'wordmark' | 'lockup';
  lit?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <span className={clsx('lit-logo', className)} data-lit={lit || undefined}>
      {variant === 'mark' ? (
        <BrandMark size={size} title="INTAFACED" />
      ) : variant === 'wordmark' ? (
        <BrandWordmark width={Math.max(150, size * 6.25)} title="INTAFACED" />
      ) : (
        <BrandLockup size={size} title="INTAFACED" />
      )}
    </span>
  );
}

export function LegalSlot({
  type,
  moment,
  jurisdiction,
  textId,
  text,
  label,
  missing,
  learnMore,
  bold,
  lang,
  dir,
  className,
}: LegalSlotProps & {
  text: string | null;
  bold?: boolean;
  lang?: string;
  dir?: 'ltr' | 'rtl' | 'auto';
  label: string;
  missing: string;
  learnMore?: { label: string; onOpen: () => void };
  className?: string;
}) {
  return (
    <div
      className={clsx('lit-legal', className)}
      data-type={type}
      data-moment={moment}
      data-jurisdiction={jurisdiction}
      data-text-id={textId}
      data-missing={text ? undefined : true}
      data-bold={bold || undefined}
      lang={text ? lang : undefined}
      dir={text ? dir : undefined}
      role="region"
      aria-label={label}
    >
      {text ? <span data-part="text">{text}</span> : missing}
      {text && learnMore && (
        <>
          {' '}
          <button type="button" className="lit-legal__more" onClick={learnMore.onOpen}>
            {learnMore.label}
          </button>
        </>
      )}
    </div>
  );
}

export function Gate({
  reason,
  title,
  body,
  action,
  children,
  className,
}: {
  reason: GateReason;
  title: string;
  body: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const titleId = React.useId();
  return (
    <div className={clsx('lit-gate', className)} data-gate={reason}>
      <Surface className="lit-gate__card" role="region" aria-labelledby={titleId}>
        <div id={titleId} data-part="title">
          {title}
        </div>
        <div data-part="body">{body}</div>
        {action}
      </Surface>
      <div className="lit-gate__room" inert>
        {children}
      </div>
    </div>
  );
}
