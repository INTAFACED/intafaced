import type { ReactNode, Ref, ComponentPropsWithRef } from 'react';
import { Icon, type IconName } from './icon.js';
import { linkPress } from './link-press.js';

import { Panel } from './panel.js';

export function Ledger({
  id,
  ...props
}: Omit<ComponentPropsWithRef<typeof Panel>, 'surface' | 'headingId'> & { id: string; title: ReactNode }) {
  return <Panel {...props} headingId={id} surface="ledger" />;
}

export function Plane({ material = 'glass', className = '', ...props }: ComponentPropsWithRef<'div'> & { material?: 'glass' | 'solid' }) {
  return <div className={`app-plane app-plane--${material} ${className}`} {...props} />;
}

export function HeroBalance({
  label,
  children,
  testId,
  masked = false,
  chartClass,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
  masked?: boolean;
  chartClass?: string;
}) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className={['app-amount', chartClass ? 'app-heropanel app-heropanel--open ' + chartClass : 'app-wealth', masked && 'app-hidden']
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </section>
  );
}

export function LedgerLine({
  label,
  value,
  note,
  ...props
}: Omit<ComponentPropsWithRef<'div'>, 'value'> & { label: string; value?: ReactNode; note?: ReactNode }) {
  return (
    <div className="app-ledger-line" {...props}>
      <span>{label}</span>
      <strong className="app-num">{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}

export function AccountCard({
  label,
  figure,
  note,
  icon,
  onPress,
  headingRef,
}: {
  label: string;
  figure: ReactNode;
  note: ReactNode;
  icon: IconName;
  onPress: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <article className="app-accountcard" data-icon={icon}>
      <svg viewBox="0 0 400 160" aria-hidden="true" preserveAspectRatio="xMaxYMid slice">
        {Array.from({ length: 28 }, (_, i) => (
          <path
            key={i}
            d={
              icon === 'pay'
                ? `M${120 + i * 6} -5 C${375 - i * 3} ${170 - i * 3},${310 + i * 5} ${20 + i * 7},420 ${40 + i * 3}`
                : `M${120 + i * 4} 210 C${360 - i * 6} ${70 - i * 2},${275 + i * 4} ${245 - i * 9},425 ${10 + i * 4}`
            }
          />
        ))}
      </svg>
      <h3 className="app-account-title" ref={headingRef} tabIndex={-1}>
        <button className="app-account-trigger" type="button" onClick={onPress}>
          <Icon name={icon} small />
          {label}
          <Icon name="chev" small />
        </button>
      </h3>
      <strong className="app-num">{figure}</strong>
      <small>{note}</small>
    </article>
  );
}

export function WidgetCard({
  title,
  href,
  onOpen,
  children,
  tone = 'neutral',
}: {
  title: ReactNode;
  href: string;
  onOpen: () => void;
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'market';
}) {
  return (
    <a className="app-widget" data-tone={tone} href={href} onClick={linkPress(onOpen)}>
      <span>{title}</span>
      {children}
    </a>
  );
}
export function CommandBar({ back, children }: { back: ReactNode; children: ReactNode }) {
  return (
    <div className="app-commandbar">
      <span>{back}</span>
      <label>
        <Icon name="search" small />
        {children}
      </label>
    </div>
  );
}
