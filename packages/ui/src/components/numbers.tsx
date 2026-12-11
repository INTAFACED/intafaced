'use client';

import * as React from 'react';
import { cn } from './cn.js';

const LTR = { dir: 'ltr', 'data-ltr': '' } as const;

export const UNKNOWN = '—';
export const HIDDEN_MASK = '••••';

const HideBalancesContext = React.createContext(false);

export function HideBalancesProvider({ hidden, children }: { hidden: boolean; children: React.ReactNode }) {
  return <HideBalancesContext.Provider value={hidden}>{children}</HideBalancesContext.Provider>;
}

export function useHideBalances(): boolean {
  return React.useContext(HideBalancesContext);
}

export type Direction = 'up' | 'down' | 'flat';

export function signDirection(text: string | null | undefined): Direction {
  if (!text) return 'flat';
  const digits = text.replace(/[^0-9]/g, '');
  if (digits === '' || /^0*$/.test(digits)) return 'flat';
  const first = text.trim().charAt(0);
  if (first === '+') return 'up';
  if (first === '−' || first === '-') return 'down';
  return 'flat';
}

const directionClass: Record<Direction, string> = {
  up: 'text-up-text',
  down: 'text-down-text',
  flat: 'text-fg-2',
};

const GLYPH: Record<Direction, string> = { up: '▲', down: '▼', flat: '' };

interface ValueProps extends Omit<React.ComponentProps<'span'>, 'children'> {
  value: string | null | undefined;
}

interface SensitiveProps {
  sensitive?: boolean;
  hidden?: boolean;
}

function useMasked({ sensitive, hidden }: SensitiveProps, fallbackSensitive: boolean): boolean {
  const fromContext = useHideBalances();
  return (sensitive ?? fallbackSensitive) && (hidden ?? fromContext);
}

function NumberText({ value, masked, className, slot, ...props }: ValueProps & { masked: boolean; slot: string }) {
  const unknown = value == null;
  return (
    <span
      data-slot={slot}
      data-hidden={masked || undefined}
      aria-label={masked ? 'Hidden' : undefined}
      className={cn('if-num whitespace-nowrap tabular-nums', unknown && !masked && 'text-fg-2', className)}
      {...props}
      {...LTR}
    >
      {masked ? HIDDEN_MASK : (value ?? UNKNOWN)}
    </span>
  );
}

export function Money({ value, sensitive, hidden, ...props }: ValueProps & SensitiveProps) {
  return <NumberText slot="money" value={value} masked={useMasked({ sensitive, hidden }, true)} {...props} />;
}

export function Amount({ value, sensitive, hidden, ...props }: ValueProps & SensitiveProps) {
  return <NumberText slot="amount" value={value} masked={useMasked({ sensitive, hidden }, true)} {...props} />;
}

export function Price({ value, sensitive, hidden, ...props }: ValueProps & SensitiveProps) {
  return <NumberText slot="price" value={value} masked={useMasked({ sensitive, hidden }, false)} {...props} />;
}

export interface PctProps extends ValueProps {
  arrow?: boolean;
  direction?: Direction;
}

export function Pct({ value, arrow = false, direction, className, ...props }: PctProps) {
  const dir = value == null ? 'flat' : (direction ?? signDirection(value));
  return (
    <span
      data-slot="pct"
      data-direction={dir}
      className={cn('if-num inline-flex items-center gap-1 whitespace-nowrap tabular-nums', directionClass[dir], className)}
      {...props}
      {...LTR}
    >
      {arrow && value != null && GLYPH[dir] ? (
        <span aria-hidden="true" className="text-[0.7em] leading-none">
          {GLYPH[dir]}
        </span>
      ) : null}
      {value ?? UNKNOWN}
    </span>
  );
}

export interface ChangeTextProps extends Omit<React.ComponentProps<'span'>, 'children'>, SensitiveProps {
  value: string | null | undefined;
  direction?: Direction;
  suffix?: React.ReactNode;
}

export function ChangeText({ value, direction, suffix, sensitive, hidden, className, ...props }: ChangeTextProps) {
  const masked = useMasked({ sensitive, hidden }, true);
  const dir = value == null ? 'flat' : (direction ?? signDirection(value));
  return (
    <span data-slot="change-text" data-direction={dir} className={cn('inline-flex items-baseline gap-1.5', className)} {...props}>
      <span
        {...LTR}
        className={cn('if-num inline-flex items-center gap-1 whitespace-nowrap tabular-nums', masked ? 'text-fg-2' : directionClass[dir])}
      >
        {!masked && value != null && GLYPH[dir] ? (
          <span aria-hidden="true" className="text-[0.7em] leading-none">
            {GLYPH[dir]}
          </span>
        ) : null}
        {masked ? HIDDEN_MASK : (value ?? UNKNOWN)}
      </span>
      {suffix ? <span className="text-fg-2">{suffix}</span> : null}
    </span>
  );
}
