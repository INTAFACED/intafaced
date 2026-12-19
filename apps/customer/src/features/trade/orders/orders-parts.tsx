import type { ReactNode } from 'react';
import { EmptyState } from '@intafaced/ui/lit';
import { RecordListTemplate, SelectField, Skeleton, type RoomState } from '@intafaced/ui/lit/templates';
import { LinkButton } from '../screen/kit-parts';
import { dec } from '../../../data/decimal';
import { ordersCopy } from './orders-copy';

export function EmptyFills({ filled }: { filled: string }) {
  const { t } = ordersCopy.useCopy();
  return <p className="lt-muted">{t(dec(filled) === 0n ? 'fillsNone' : 'fillsUnavailable')}</p>;
}

const READY: RoomState = { kind: 'ready' };

export function OrdersRoomFrame({
  title,
  description,
  action,
  filters,
  list,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  filters?: ReactNode;
  list: ReactNode;
}) {
  return (
    <RecordListTemplate
      title={title}
      description={description}
      state={READY}
      roomAction={action}
      headingMarks={{ 'data-testid': 'page-heading' }}
      filters={filters}
      list={<div className="lt-stack">{list}</div>}
    />
  );
}

export function OrderPageFrame({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <RecordListTemplate
      title={title}
      description={description}
      state={READY}
      roomAction={action}
      headingMarks={{ 'data-testid': 'page-heading' }}
      list={null}
      detailOnly
      detail={<div className="lt-stack">{children}</div>}
    />
  );
}

export function SignedOut({ title, body, signIn, back }: { title: string; body: string; signIn: string; back: string }) {
  return (
    <EmptyState
      title={title}
      body={body}
      action={
        <LinkButton tone="primary" href={`/login?redirect=${encodeURIComponent(back)}`}>
          {signIn}
        </LinkButton>
      }
    />
  );
}

export function WaitingRows({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      <Skeleton shape="rows" count={4} />
    </div>
  );
}

export function Pick({
  label,
  value,
  choices,
  words,
  all,
  unknown,
  onPick,
}: {
  label: string;
  value: string;
  choices: readonly string[];
  words: Record<string, string>;
  all: string;
  unknown?: (value: string) => string;
  onPick: (value: string) => void;
}) {
  const stray = unknown && value !== '' && !choices.includes(value);
  return (
    <SelectField
      label={label}
      value={value}
      onChange={onPick}
      options={[
        { value: '', label: all },
        ...choices.map((choice) => ({ value: choice, label: words[choice] ?? choice })),
        ...(stray ? [{ value, label: unknown(value) }] : []),
      ]}
    />
  );
}
