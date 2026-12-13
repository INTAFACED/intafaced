import * as React from 'react';
import { clsx } from 'clsx';
import { dateTimeFormatter } from '@intafaced/i18n/display';

export type DateInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  type?: DateKind;
  locale?: string;
  ref?: React.Ref<HTMLInputElement>;
};

export type DateKind = 'date' | 'datetime-local' | 'month';

const MONTH = /^(\d{4})-(\d{2})$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

const dayOptions = (type: DateKind): Intl.DateTimeFormatOptions =>
  type === 'date'
    ? { day: 'numeric', month: 'short', year: 'numeric' }
    : type === 'month'
      ? { month: 'short', year: 'numeric' }
      : { dateStyle: 'medium', timeStyle: 'short' };

const pattern = (type: DateKind): RegExp => (type === 'date' ? DAY : type === 'month' ? MONTH : DAY_TIME);

function formatter(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return dateTimeFormatter({ ...options, timeZone: 'UTC' }, locale || undefined);
  } catch {
    return dateTimeFormatter({ ...options, timeZone: 'UTC' });
  }
}

export function formatDateValue(value: string, type: DateKind, locale?: string): string {
  const parts = pattern(type).exec(value);
  if (!parts) return '';
  const [year = 0, month = 0, day = 1, hour = 0, minute = 0, second = 0] = parts.slice(1).map((part) => parseInt(part ?? '0', 10));
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return '';
  return formatter(locale, dayOptions(type)).format(at);
}

export function emptyDateValue(type: DateKind, locale?: string): string {
  try {
    const names = new Intl.DisplayNames(locale || undefined, { type: 'dateTimeField', style: 'narrow' });
    let last = '';
    let out = '';
    for (const part of formatter(locale, dayOptions(type)).formatToParts(new Date(Date.UTC(2026, 10, 23, 14, 5)))) {
      if (part.type === 'dayPeriod') continue;
      const words = part.type === 'literal' ? (part.value.trim() === last ? '' : part.value) : (names.of(part.type) ?? '');
      if (part.type !== 'literal') last = words;
      out += words;
    }
    return out.trim();
  } catch {
    return '';
  }
}

function pageLocale(): string | undefined {
  return typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined;
}

function matchBox(shown: HTMLSpanElement | null) {
  const input = shown?.previousElementSibling;
  if (!shown || !(input instanceof HTMLInputElement) || typeof getComputedStyle !== 'function') return;
  const box = getComputedStyle(input);
  shown.style.insetInlineStart = `calc(${box.paddingInlineStart || '0px'} + ${box.borderInlineStartWidth || '0px'})`;
  if (box.font) shown.style.font = box.font;
}

export function DateInput({ type = 'date', locale, className, value, defaultValue, onChange, ref, ...rest }: DateInputProps) {
  const [own, setOwn] = React.useState(() => String(defaultValue ?? ''));
  const current = value === undefined ? own : String(value);
  const language = locale ?? pageLocale();
  const shown = formatDateValue(current, type, language);
  const placeholder = shown ? '' : emptyDateValue(type, language);
  return (
    <span className={clsx('lit-date', className)} data-empty={shown ? undefined : ''}>
      <input
        {...rest}
        ref={ref}
        type={type}
        value={value}
        defaultValue={defaultValue}
        onChange={(event) => {
          if (value === undefined) setOwn(event.target.value);
          onChange?.(event);
        }}
      />
      <span ref={matchBox} data-part="shown" aria-hidden="true" data-shown={shown || placeholder} />
    </span>
  );
}

const isDayType = (type: string | undefined): type is DateKind => type === 'date' || type === 'datetime-local' || type === 'month';

export function DateOrInput({ ref, type, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> }) {
  if (isDayType(type)) return <DateInput {...props} type={type} ref={ref} />;
  return <input {...props} data-slot="input" type={type} ref={ref} />;
}
