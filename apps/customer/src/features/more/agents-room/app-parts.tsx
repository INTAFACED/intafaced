import type { ReactNode } from 'react';
import { Fail, Key, Note, Skel } from '@intafaced/ui/app';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { useFailureWords } from '../../../shared/failure-words';
import type { Resource } from '../../../shared/resource';
import { uiCopy } from '../../../shared/ui-copy';
import { VerifyFirstNote } from '../../../shared/verify-first';
import '@intafaced/ui/app/parts-wayin.css';

export type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function AppFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const words = useFailureWords(result, Boolean(retry));
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div data-testid="failure">
      <Fail
        name={words.title}
        sub={
          <>
            <span lang={words.bodyLang}>{words.body}</span>
            {words.reference ? <> {words.reference}</> : null}
          </>
        }
        action={
          words.action ? (
            <Key variant="grey" href={words.action.href}>
              {words.action.label}
            </Key>
          ) : words.retry && retry ? (
            <Key variant="grey" onClick={retry}>
              {words.retry}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}

export function AppRead<T>({
  resource,
  retry,
  empty,
  rows = 3,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const { t } = uiCopy.useCopy();
  if (resource.status === 'loading') return <Skel rows={rows} label={t('loading')} />;
  if (resource.status === 'failed') return <AppFailure result={resource.failure} retry={retry} />;
  if (empty && (resource.data === null || (Array.isArray(resource.data) && resource.data.length === 0))) return <Note name={empty} />;
  return <>{children(resource.data)}</>;
}

export function WordTable({
  label,
  headers,
  stack = false,
  children,
}: {
  label: string;
  headers: readonly ReactNode[];
  stack?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={stack ? 'app-wordtable app-wordtable--stack' : 'app-wordtable'} role="region" aria-label={label} tabIndex={0}>
      <table className="app-table">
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

export function PressKey({
  off,
  onPress,
  describedBy,
  pressed,
  children,
}: {
  off?: boolean;
  onPress?: () => void;
  describedBy?: string;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <Key
      variant="grey"
      aria-disabled={off || undefined}
      aria-describedby={describedBy}
      aria-pressed={pressed}
      onClick={off ? undefined : onPress}
    >
      {children}
    </Key>
  );
}
