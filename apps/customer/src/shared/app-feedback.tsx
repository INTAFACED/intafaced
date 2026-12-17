import type { ReactNode } from 'react';
import { Key, Skel } from '@intafaced/ui/app';
import { isVerifyFirst, type ApiResult } from './api';
import { useFailureWords } from './failure-words';
import { uiCopy } from './ui-copy';
import { VerifyFirstNote } from './verify-first';
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function Loading({ rows = 2, label }: { rows?: number; label?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return (
    <div role="status">
      <Skel rows={rows} label={t('loading')} />
      {label && <span data-sr-only="">{label}</span>}
    </div>
  );
}

export function Failure({ result, retry }: { result: Refusal; retry?: () => void }) {
  const words = useFailureWords()(result);
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div data-testid="failure" role={words.role} className="app-safe__fail">
      <span className="app-fail__main">
        <span className="app-fail__name" lang={words.titleLang}>
          {words.title}
        </span>
        <span className="app-fail__sub" lang={words.bodyLang}>
          {words.body}
        </span>
        {words.reference && <small className="app-addr">{words.reference}</small>}
        {words.action && (
          <a className="app-safe__link" href={words.action.href}>
            {words.action.label}
          </a>
        )}
      </span>
      {retry && words.retry && (
        <Key variant="grey" onClick={retry}>
          {words.retryLabel}
        </Key>
      )}
    </div>
  );
}
