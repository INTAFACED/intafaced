import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FailureNote } from '../../shared/failure-note';
import { FirstState, type FirstStateProps } from '@intafaced/ui/lit/templates';
import type { Resource } from '../../shared/resource';
import { uiCopy } from '../../shared/ui-copy';
import { voltPartsCopy } from './volt-parts-copy';

const copyText = voltPartsCopy.t;

export { FailureNote };

export function Waiting({ label }: { label?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return <p role="status">{label ?? t('loading')}…</p>;
}

export function EmptyNote({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children ? <p className="lt-empty-body">{children}</p> : null}
      {action}
    </div>
  );
}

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

export function Section({ title, children, ...rest }: Omit<ComponentPropsWithoutRef<'section'>, 'title'> & { title?: ReactNode }) {
  return (
    <section {...rest}>
      {title ? <h2 className="lt-heading">{title}</h2> : null}
      {children}
    </section>
  );
}

export function ScrollTable({
  label,
  headers,
  words = [],
  stack,
  children,
}: {
  label: string;
  headers: readonly ReactNode[];
  words?: readonly number[];
  stack?: boolean;
  children: ReactNode;
}) {
  return (
    <div role="region" aria-label={label} tabIndex={0}>
      <table className="lt-table" data-stack={stack ? 'always' : undefined}>
        <thead>
          <tr>
            {headers.map((head, index) => (
              <th key={index} scope="col" data-words={words.includes(index) || undefined}>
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
        {copyText('showing')}
        {count}
        {copyText('requestedLimit')}
        {limit}
        {copyText('atATime')}
      </small>
      {count >= limit && limit < cap ? (
        <Button tone="secondary" onClick={() => onChange(Math.min(cap, limit + 50))}>
          {copyText('showMore')}
        </Button>
      ) : count >= cap ? (
        <small className="lt-hint">
          {copyText('publishedLimit')}
          {cap}
          {copyText('olderRows')}
        </small>
      ) : null}
    </div>
  );
}
