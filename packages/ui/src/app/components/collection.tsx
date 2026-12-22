import type { ReactNode, Ref, ComponentPropsWithRef } from 'react';
import { OnlyOn } from '../../product.js';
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

type LedgerAction = { href?: string; onPress?: () => void; triggerTestId?: string };

function LedgerContent({
  label,
  value,
  icon,
  note,
  href,
  onPress,
  triggerTestId,
  headingRef,
  account,
}: LedgerAction & {
  label: string;
  icon: IconName;
  value?: ReactNode;
  note?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  account?: boolean;
}) {
  const title = href ? (
    <a className="app-account-trigger" href={href}>
      {label}
    </a>
  ) : onPress ? (
    <button className="app-account-trigger" type="button" data-testid={triggerTestId} onClick={onPress}>
      {label}
    </button>
  ) : (
    label
  );
  return (
    <>
      <span className="app-ledger-icon">
        <Icon name={icon} small />
      </span>
      {account ? (
        <h3 className="app-account-title" data-alone={note ? undefined : ''} ref={headingRef} tabIndex={-1}>
          {title}
        </h3>
      ) : (
        <span data-alone={note ? undefined : ''}>{title}</span>
      )}
      {value != null && <strong className="app-num">{value}</strong>}
      {note && <small>{note}</small>}
      {(href || onPress) && (
        <span className="app-ledger-more">
          <Icon name="chev" small />
        </span>
      )}
    </>
  );
}

export function LedgerLine({
  label,
  value,
  note,
  icon,
  href,
  onPress,
  triggerTestId,
  ...props
}: Omit<ComponentPropsWithRef<'div'>, 'value'> & LedgerAction & { label: string; icon: IconName; value?: ReactNode; note?: ReactNode }) {
  return (
    <div className="app-ledger-line" {...props}>
      <LedgerContent {...{ label, value, note, icon, href, onPress, triggerTestId }} />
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
    <article className="app-accountcard app-ledger-line" data-icon={icon}>
      <LedgerContent account label={label} value={figure} note={note} icon={icon} onPress={onPress} headingRef={headingRef} />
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
export function CommandBar({ back, end, children }: { back: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-commandbar">
      <OnlyOn on="phone">
        <span>{back}</span>
      </OnlyOn>
      <label>
        <Icon name="search" small />
        {children}
      </label>
      {end}
    </div>
  );
}
