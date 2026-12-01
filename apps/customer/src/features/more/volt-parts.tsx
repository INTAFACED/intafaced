/**
 * The parts the More and Algo dev rooms on the kit share (intafaced issue 9568): a read's waiting, failed and empty answers, a
 * section with its heading, and a table that scrolls in its own named region. Drawn only from the kit's `lt-` classes and
 * parts; the words of a failure are the shared `Failure`'s (`shared/failure-words.ts`).
 */
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FailureNote } from '../../shared/failure-note';
import { FirstState, type FirstStateProps } from '@intafaced/ui/lit/templates';
import type { Resource } from '../../shared/resource';
import { uiCopy } from '../../shared/ui-copy';
import { t as copyText } from './copy';

export { FailureNote };

/** Data on its way; `label` says what, when it is more than loading. */
export function Waiting({ label }: { label?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return <p role="status">{label ?? t('loading')}…</p>;
}

/** Nothing to show yet, said as such, with its heading. */
export function EmptyNote({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children ? <p className="lt-empty-body">{children}</p> : null}
      {action}
    </div>
  );
}

/** One read's answer: waiting, its failure, empty, or the data. */
export function KitRead<T>({
  resource,
  retry,
  empty,
  first,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  /** With `empty`: the room's first state (what it is for and one action) in place of the bare line. */
  first?: Omit<FirstStateProps, 'title'>;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading') return <Waiting />;
  if (resource.status === 'failed')
    return (
      <div lang="und">
        <FailureNote result={resource.failure} retry={retry} />
      </div>
    );
  if (empty && (resource.data === null || (Array.isArray(resource.data) && resource.data.length === 0)))
    return first ? <FirstState title={empty} {...first} /> : <EmptyNote title={empty} />;
  return <>{children(resource.data)}</>;
}

/**
 * A section of a room under its own heading. In the new look (issue 12077) its heading is a small panel title, and a slot
 * made only of sections draws each as its own dense panel (`more-pages.css`, loaded with the More rooms in `MoreRoutes`; this file is also read by the developer docs build, which takes no CSS); the element stays a `section` named by its
 * `h2`, and carries no class, so the kit's plain-markup rhythm still spaces what is inside it.
 */
export function Section({ title, children, ...rest }: Omit<ComponentPropsWithoutRef<'section'>, 'title'> & { title?: ReactNode }) {
  return (
    <section data-more-section="" {...rest}>
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  );
}

/** A table in a region of its own, named, that scrolls by keyboard when it is wider than the room. */
export function ScrollTable({ label, headers, children }: { label: string; headers: readonly ReactNode[]; children: ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0}>
      <table className="lt-table">
        <thead>
          <tr>
            {headers.map((head, index) => (
              <th key={index} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** How many rows a read returned of the window asked for, and a larger window while the service's cap allows one. */
export function KitLimit({
  count,
  limit,
  cap,
  onChange,
}: {
  count: number;
  limit: number;
  cap: number;
  onChange: (limit: number) => void;
}) {
  if (count < limit) return null;
  return (
    <div className="lt-stack">
      <small className="lt-hint">
        {copyText('common.showing')}
        {count}
        {copyText('common.requested.limit')}
        {limit}
        {copyText('common.this.service.publishes.no.continuation.cursor')}
      </small>
      {count >= limit && limit < cap ? (
        <Button tone="secondary" onClick={() => onChange(Math.min(cap, limit + 50))}>
          {copyText('common.load.a.larger.window')}
        </Button>
      ) : count >= cap ? (
        <small className="lt-hint">
          {copyText('common.the.published.limit.is')}
          {cap}
          {copyText('common.older.rows.cannot.be.requested.here')}
        </small>
      ) : null}
    </div>
  );
}
