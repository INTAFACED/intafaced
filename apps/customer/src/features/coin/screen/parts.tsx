import type { ReactNode } from 'react';
import { Fail, Key, Note } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { refusalCopy, type Loadable } from './deps';

export function Problem({
  load,
  title,
  testId,
}: {
  load: Extract<Loadable<unknown>, { status: 'error' | 'refused' }>;
  title: string;
  testId?: string;
}) {
  const { t } = coinCopy.useCopy();
  if (load.status === 'error')
    return (
      <div data-testid={testId} data-kind="error">
        <Fail
          name={title}
          action={
            <Key variant="line" onClick={load.retry}>
              {t('Try again')}
            </Key>
          }
        />
      </div>
    );
  const words = refusalCopy(load.code);
  return (
    <div data-testid={testId} data-kind="refused">
      <Fail
        name={words.title}
        sub={[words.body, words.reference].filter(Boolean).join(' ')}
        action={
          words.action ? (
            <Key variant="line" href={words.action.href}>
              {words.action.label}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}

export function Empty({
  testId,
  name,
  sub,
  action,
}: {
  testId?: string;
  name: ReactNode;
  sub?: ReactNode;
  action?: { label: string; href: string };
}) {
  return (
    <div data-testid={testId} data-kind="empty">
      <Note
        center
        tight
        name={name}
        sub={sub}
        keys={
          action ? (
            <Key variant="line" href={action.href}>
              {action.label}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}
