/**
 * Volt kit component sheet (B1). Every component reads only `--lit-*` roles through `components.css`; names and
 * meanings are in `../contracts.ts`. Components marked (B2) in the contracts are built by the templates lane in
 * their own files beside this one.
 */
import * as React from 'react';
import { clsx } from 'clsx';
import { BrandLockup, BrandMark, BrandWordmark } from '../../brand/brand.js';
import { moveFocusByArrow } from './arrow-focus.js';
import { DateOrInput } from './date-input.js';
import type { DataMarks } from './b2-table.js';
import { doors as doorOrder, type Door, type GateReason, type LegalSlotProps, type Refusal } from '../contracts.js';

type Div = React.HTMLAttributes<HTMLDivElement>;

/** A panel. Glass only on the nav and sheet layers; the content layer is solid, and money sits there. */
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
  /**
   * primary: the metal pill, one per view. secondary: the dark pill. quiet: text only. up and down: a desk's Buy and
   * Sell, in the market's gain and loss colours (with their words, never colour alone).
   */
  /** bare: the button's behaviour with no look of its own; the room's class draws it (a ported design's own keys). */
  tone?: 'primary' | 'secondary' | 'quiet' | 'up' | 'down' | 'bare';
  /** sm: a dense desk or table control. */
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  /**
   * flush: a quiet button standing alone under a section's text (a "Show more") starts its words at the text's edge:
   * it moves back by its own side padding, so the press area keeps its size and only its place changes.
   */
  flush?: boolean;
  /** Working: the button stays in focus order, says it is busy and takes no click (no second submit, no second action). */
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
              // Busy: no second submit and no second action, while focus stays where it was.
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
  /** Each pill's words, and its full name where the words are short (`1D` named "One day", also its tooltip). `disabled`: a choice listed but not open now (the room says why beside it). */
  options: readonly { value: T; label: string; name?: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  /** The row's own marks (`data-testid`), where a room's tests find it. */
  marks?: DataMarks;
};

/**
 * One choice that is always made (a chart's range, Buy or Sell, Simple or Pro): a named group of pressed buttons
 * (`aria-pressed`), one pressed at a time. The arrow keys move focus between them (`arrow-focus.ts`).
 */
export function Segmented<T extends string>({ options, value, onChange, label, className, marks }: SegmentedProps<T>) {
  return (
    <div {...marks} className={clsx('lit-segmented', className)} role="group" aria-label={label} onKeyDown={moveFocusByArrow}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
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
  /** The chip in force, or null when the filter is off. */
  value: T | null;
  onChange: (next: T | null) => void;
  /** The group's name (`Filter by change`). */
  label: string;
  /** Pressing the chip in force again turns the filter off (`onChange(null)`); without it one chip always stays on. */
  clearable?: boolean;
  className?: string;
};

/**
 * A row of filter chips: a named group of pressed buttons (`aria-pressed`), one on at a time, wrapping to a second line
 * rather than scrolling. Segmented is for a choice that is always made (a range, Buy or Sell); chips filter a list. The
 * arrow keys move focus between the chips (`arrow-focus.ts`).
 */
export function ToggleChips<T extends string>({ options, value, onChange, label, clearable = false, className }: ToggleChipsProps<T>) {
  return (
    <div className={clsx('lit-chips', className)} role="group" aria-label={label} onKeyDown={moveFocusByArrow}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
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
  /** Words under the field, or a key that fills it in (the market's price). */
  hint?: React.ReactNode;
  error?: string;
  /** A mark inside the box before the text (the @ of a handle). Decorative: the label says what the box holds. */
  before?: React.ReactNode;
  /** A control inside the box after the text (a Paste key). */
  after?: React.ReactNode;
  /** The box itself, so the room can move focus to it. */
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

/**
 * `disabled`: a choice shown but not takeable (a saved address still cooling off). `style`: the option's own look where
 * the option is a value to see (a line colour drawn in its colour).
 */
export type SelectOption =
  | string
  | {
      value: string;
      label: string;
      lang?: string;
      dir?: 'ltr' | 'rtl';
      disabled?: boolean;
      style?: React.CSSProperties;
      /** The option's own marks (`data-halted`), where a room's tests tell one kind of choice from another. */
      marks?: DataMarks;
    };

export type SelectProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'children'> & {
  /** The words over the select (or, in a row, at its start); words a room marks with their language stay marked. */
  label: React.ReactNode;
  /** Each choice, with its own `lang` and `dir` where its words are in another language than the page. */
  options: readonly SelectOption[];
  onChange?: (value: string) => void;
  hint?: React.ReactNode;
  /** `row`: one settings row, its words and hint at the start and the select at the end (the desk's settings page). */
  layout?: 'row';
};

/**
 * A choice from a short list: the browser's own select, in the kit's field, its words above it. The words name it
 * through `aria-labelledby` (unless the caller names it with `aria-label`): a select inside its label would otherwise be named by the label and its chosen option
 * ("Status All statuses").
 */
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
  /** The words beside the box. A box whose words don't name it alone (a column of "Allowed" ticks) also takes an `aria-label`. */
  children: React.ReactNode;
  onCheckedChange?: (checked: boolean) => void;
  /** `row`: one settings row, its words at the start and the box at the end, drawn as an on and off switch (still a tick box to the reader). */
  layout?: 'row';
};

/** A tick box and its words, one row, the browser's own control in the kit's accent. */
export function Checkbox({ children, onCheckedChange, layout, className, ...rest }: CheckboxProps) {
  return (
    <label className={clsx('lt-field', className)} data-layout={layout}>
      <input {...rest} type="checkbox" onChange={(e) => onCheckedChange?.(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export type RadioProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'children'> & {
  /** The words beside the button; they name it. Buttons of one choice share a `name` inside a `fieldset`. */
  children: React.ReactNode;
  /** Called when this button becomes the chosen one. */
  onSelect?: () => void;
};

/** One answer of a short choice, one row: the browser's own radio button in the kit's accent, its words beside it. */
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
  /** The line under the box: a hint, or why what was typed is refused (with `aria-invalid`). */
  hint?: string;
  onChange?: (value: string) => void;
  /** The box itself, so the room can move focus to it (a chat's box after a ready-made reply). */
  ref?: React.Ref<HTMLTextAreaElement>;
};

/** A few lines of free text: the browser's own text box, in the kit's field, its words above it and its hint below. */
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

/** A typed part of a formatted number (packages/i18n `formatMoneyToParts` and friends return these). */
export type FigurePart = { readonly type: string; readonly value: string };

export type FigureProps = {
  /** From packages/i18n's *ToParts formatters, from a decimal string; never a number. Locale order is kept. */
  parts: readonly FigurePart[];
  size?: 'hero' | 'figure' | 'body';
  /** Illustrative figure: shows the TEST label. */
  test?: boolean;
  /** Older than its freshness limit: shows its age in words, never hidden. */
  stale?: string;
  className?: string;
};

const partClass = (t: string) =>
  t === 'currency' || t === 'unit' ? 'lit-figure__unit' : t === 'decimal' || t === 'fraction' ? 'lit-figure__minor' : undefined;

/** A money figure: the unit and the minor part drawn quieter, read aloud as one value. The number is always left to right, also on a right-to-left page; its marks follow the page. */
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
  /** The direction in the reader's language ("up", "down", "no change"), from the i18n catalogue. */
  spoken: string;
  className?: string;
};

/**
 * Up or down as words and an arrow, never colour alone. The figures are left to right on any page. The arrow is drawn
 * (lt-arrow-up / lt-arrow-down, templates.css), never typed: Volt's faces carry no ▲ ▼ glyphs.
 */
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

/** Mono fine print for codes and scales. Never legal text. */
export const FinePrint = ({ className, ...rest }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span {...rest} className={clsx('lit-fine', className)} />
);

/** A small tag with words, toned by what it marks (colour is never the only cue: the words say it). */
export const Tag = ({
  tone,
  className,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: 'accent' | 'up' | 'down' | 'neutral' | 'warn' | 'error' }) => (
  <span {...rest} className={clsx('lit-tag', className)} data-tone={tone} />
);

/** A refusal: the blocker in words, the code small, one next step. Neutral, never accent-tinted. */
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

/** Five doors in contract order; any door missing from `links` is a programming error, not hidden. */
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

/**
 * The brand in the new look: the mark, the wordmark or the horizontal lockup, drawn by the one brand set
 * (`../../brand/brand.tsx`, from the kit's files). `size` is the mark's height in pixels; it picks the kit's optical
 * drawing. `lit` adds the accent glow.
 */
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

/**
 * One legal slot. The kit holds no copy: the caller resolves `textId` from the legal text registry for the
 * reader's language and passes `text`, `label` and, when the text is unset, `missing` (a designed refusal in
 * words). The id stays in a data attribute, never on screen.
 */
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
  /** The rule sets the warning in bold (the risk band). */
  bold?: boolean;
  /** Language and direction of the fixed text and its link, set on the whole band, so English kept in a right-to-left page keeps its punctuation and its start edge. */
  lang?: string;
  dir?: 'ltr' | 'rtl' | 'auto';
  /** Accessible name of the region, for example "Risk warning". */
  label: string;
  /** Shown when `text` is null: the refusal in words. */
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

/**
 * The gated state. Not a skeleton: the room's real layout stays visible under the veil and inert, and the gate
 * card (an opaque panel, so its text never sits on the room) says who it is gated on and the one next step. The
 * room, veil and card share one grid cell, so a short room grows to fit the card.
 */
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
