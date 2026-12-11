import type { ReactNode } from 'react';
import { Field as LitField, PageColumn, PageGrid, StateBlock, type FieldProps } from '@intafaced/ui/lit';

export function Page({
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageGrid layout="full" data-slot="page">
      <PageColumn span="all">
        <header className="lt-title-row">
          <div>
            {eyebrow ? <p className="lt-hint">{eyebrow}</p> : null}
            <h1 className="lt-title">{title}</h1>
            {description ? <p className="lt-description">{description}</p> : null}
          </div>
          {actions ? <div className="lt-actions lt-room-action">{actions}</div> : null}
        </header>
      </PageColumn>
      <PageColumn span="all">{children}</PageColumn>
    </PageGrid>
  );
}

export function Field(props: FieldProps) {
  return <LitField {...props} />;
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-slot="empty-state" className="lt-stack">
      <StateBlock kind="empty" title={title} body={children} />
      {action ? <div className="lt-actions justify-center">{action}</div> : null}
    </div>
  );
}
