import type { ReactNode } from 'react';
import { Button, EmptyState } from '@intafaced/ui/lit';
import { isVerifyFirst, type ApiResult } from '../api';
import { VerifyFirstNote } from '../verify-first';
import { useFailureWords } from '../failure-words';
import type { Resource } from '../resource';
import { uiCopy } from '../ui-copy';

export function FailureBox({ result, retry }: { result: Extract<ApiResult<unknown>, { ok: false }>; retry?: () => void }) {
  const w = useFailureWords(result, Boolean(retry));
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div data-testid="failure" className="lt-refusal" role={w.alert ? 'alert' : 'status'}>
      <h3 className="lt-refusal-title">{w.title}</h3>
      <p className="lt-refusal-body" lang={w.bodyLang}>
        {w.body}
      </p>
      {w.action && (
        <a className="lt-link" href={w.action.href}>
          {w.action.label}
        </a>
      )}
      {w.reference && <small className="lt-ref">{w.reference}</small>}
      {w.retry && retry && (
        <Button tone="secondary" onClick={retry}>
          {w.retry}
        </Button>
      )}
    </div>
  );
}

export function RecordTable({ headers, children, label }: { headers: readonly ReactNode[]; children: ReactNode; label: string }) {
  return (
    <div tabIndex={0} role="region" aria-label={label}>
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

export function LoadingLine({ label }: { label?: ReactNode }) {
  const { Copy } = uiCopy.useCopy();
  return <p role="status">{label ?? <Copy k="loading" />}…</p>;
}

export function ReadView<T>({
  resource,
  retry,
  empty,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading') return <LoadingLine />;
  if (resource.status === 'failed')
    return (
      <div lang="und">
        <FailureBox result={resource.failure} retry={retry} />
      </div>
    );
  if (empty && (resource.data === null || (Array.isArray(resource.data) && resource.data.length === 0)))
    return <EmptyState title={empty} />;
  return <>{children(resource.data)}</>;
}
