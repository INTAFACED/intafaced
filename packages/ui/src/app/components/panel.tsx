import type { ReactNode, Ref } from 'react';
import { Icon } from './icon.js';

export function Panel({
  surface = 'raised',
  title,
  count,
  countSaid = true,
  action,
  tools,
  children,
  label,
  id,
  testId,
  headingId,
  headingRef,
  href,
}: {
  surface?: 'raised' | 'ledger';
  title?: ReactNode;
  count?: ReactNode;
  countSaid?: boolean;
  action?: ReactNode;
  tools?: ReactNode;
  children?: ReactNode;
  label?: string;
  id?: string;
  testId?: string;
  headingId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  href?: string;
}) {
  const head = title !== undefined && (
    <>
      <h2 className="app-head" id={headingId} ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1}>
        {title}
        {count !== undefined && (
          <span className="app-panel__count" aria-hidden={countSaid ? undefined : true}>
            {count}
          </span>
        )}
      </h2>
      {action}
    </>
  );
  return (
    <section
      className={surface === 'ledger' ? 'app-panel app-ledger-list' : 'app-panel'}
      id={id}
      data-testid={testId}
      aria-label={headingId === undefined ? label : undefined}
      aria-labelledby={headingId}
    >
      {head &&
        (href ? (
          <a className="app-panel__head" href={href}>
            {head}
            <span className="app-row__chev">
              <Icon name="chev" small />
            </span>
          </a>
        ) : (
          <div className="app-panel__head">{head}</div>
        ))}
      {tools !== undefined && <div className="app-panel__tools">{tools}</div>}
      {children}
    </section>
  );
}
