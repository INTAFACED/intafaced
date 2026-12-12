import type { ReactNode, Ref } from 'react';

export function Panel({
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
}: {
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
}) {
  return (
    <section
      className="app-panel"
      id={id}
      data-testid={testId}
      aria-label={headingId === undefined ? label : undefined}
      aria-labelledby={headingId}
    >
      {title !== undefined && (
        <div className="app-panel__head">
          <h2 className="app-head" id={headingId} ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1}>
            {title}
            {count !== undefined && (
              <span className="app-panel__count" aria-hidden={countSaid ? undefined : true}>
                {count}
              </span>
            )}
          </h2>
          {action}
        </div>
      )}
      {tools !== undefined && <div className="app-panel__tools">{tools}</div>}
      {children}
    </section>
  );
}
