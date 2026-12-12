import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { linkPress } from './link-press.js';

export type KeyProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & {
  children: ReactNode;
  href?: string;
  onFollow?: () => void;
  onPress?: () => void;
  'data-testid'?: string;
} & (
    { variant: 'lime'; wide?: 'money-last-step' } | { variant: 'grey'; wide?: 'receipt-back' } | { variant: 'line' | 'quiet'; wide?: never }
  );

export function AreaKey({ children, onPress, testId }: { children: ReactNode; onPress: () => void; testId?: string }) {
  return (
    <button type="button" className="app-areakey" data-testid={testId} aria-haspopup="dialog" onClick={onPress}>
      {children}
    </button>
  );
}

const VARIANT = { lime: 'app-key--lime', grey: 'app-key--grey', line: 'app-key--line', quiet: 'app-key--quiet' } as const;

export function Key({ variant, wide, children, href, onFollow, onPress, type = 'button', 'data-testid': testId, ...rest }: KeyProps) {
  const cls = ['app-key', VARIANT[variant], wide ? 'app-key--wide' : ''].filter(Boolean).join(' ');
  if (href)
    return (
      <a className={cls} href={href} data-testid={testId} onClick={linkPress(onPress) ?? onFollow}>
        {children}
      </a>
    );
  return (
    <button {...rest} {...(onPress ? { onClick: onPress } : {})} type={type} className={cls} data-wide={wide} data-testid={testId}>
      {children}
    </button>
  );
}
