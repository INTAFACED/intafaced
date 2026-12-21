import { useRef, type ReactNode } from 'react';
import { Fail, Key, Note, useAppProduct } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { refusalCopy, type Loadable } from './deps';

export function CoinLink({ href, testId, children }: { href: string; testId: string; children: ReactNode }) {
  const desktop = useAppProduct() === 'desktop';
  const returning = useRef(desktop && typeof history !== 'undefined' && history.state?.coinLink === href);
  return (
    <a
      className="app-link"
      href={href}
      data-testid={testId}
      onClick={(event) => {
        if (!desktop || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        history.replaceState({ ...history.state, coinLink: href }, '');
      }}
      ref={(link) => {
        if (!link || !returning.current) return;
        returning.current = false;
        if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) link.focus();
      }}
    >
      {children}
    </a>
  );
}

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
