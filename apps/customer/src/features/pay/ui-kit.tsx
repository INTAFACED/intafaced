import type { ReactNode } from 'react';
import { Field as LitField, PageColumn, PageGrid, type FieldProps } from '@intafaced/ui/lit';

/**
 * Pay screens' thin adapters over the lit kit (`@intafaced/ui/lit`).
 *
 * The Pay pages need a one-call page frame with an eyebrow, a labelled native input (email, url, password, inputMode,
 * onChange events) and an empty state with a router-link action, so they go through these adapters instead of
 * growing the kit's own parts.
 */

/** Page frame for Pay screens: the lit page grid and title row, with an eyebrow line above the title. The app Shell owns `<main>`. */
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

/** Labelled native input: the lit `Field`. Keeps browser validation and links its hint or refusal to the input. */
export function Field(props: FieldProps) {
  return <LitField {...props} />;
}

/**
 * Empty panel with a caller-owned action (including router links). The lit `StateBlock` takes its action as a label and
 * an href, so this draws the same empty state (`lt-state`) with the caller's action inside it, centred under the words.
 */
export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-slot="empty-state">
      <div data-slot="state-block" data-kind="empty" className="lt-state">
        <h3 className="lt-state-title">{title}</h3>
        {children ? <p className="lt-state-body">{children}</p> : null}
        {action}
      </div>
    </div>
  );
}
