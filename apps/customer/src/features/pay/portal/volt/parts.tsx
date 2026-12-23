import { useState, type ReactNode } from 'react';
import type { ApiResult } from '../../../../shared/api';
import type { Resource } from '../../../../shared/resource';
import { Button, Select } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { useSaidOnce } from '../components';
import { portalCopy } from '../copy';
import { chromeCopy } from '../chrome/copy';
import type { AllowlistCode } from '../chrome/NotLiveCard';
import { isNotLive, notLiveReason, refusalText, refusalTitle } from '../refusal';
import { uiCopy } from '../ui/copy';
import { statusWords, type StatusEntity, type StatusTone } from '../ui/StatusChip';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function Section({
  title,
  titleLanguage,
  description,
  action,
  id,
  children,
}: {
  title: string;
  titleLanguage?: string;
  description?: string;
  action?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section data-testid="pay-section" id={id}>
      <h2 lang={titleLanguage}>{title}</h2>
      {description && <p className="lt-hint">{description}</p>}
      {action ? <div className="lt-actions">{action}</div> : null}
      {children}
    </section>
  );
}

export function Loading({ rows = 3, label }: { rows?: number; label?: string }) {
  const { t } = portalCopy.useCopy();
  return (
    <div data-slot="state-block" data-kind="loading" role="status" aria-busy="true" aria-label={label ?? t('loading')}>
      <Skeleton shape="rows" count={rows} />
    </div>
  );
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-slot="state-block" data-kind="empty" className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children ? <p className="lt-empty-body">{children}</p> : null}
      {action ? <div className="lt-actions">{action}</div> : null}
    </div>
  );
}

function NotLive({
  reason,
  title,
  needs,
  code,
  children,
}: {
  reason: string;
  title?: string;
  needs?: string;
  code?: AllowlistCode;
  children?: ReactNode;
}) {
  chromeCopy.useCopy();
  return (
    <section
      data-testid="pfo-soon"
      className="lt-refusal"
      data-refusal="parked"
      aria-label={title ?? reason}
      data-needs={needs}
      data-code={code}
    >
      <p>{reason}</p>
      {code && (
        <p className="lt-ref">
          <code>{code}</code>
        </p>
      )}
      {title && <h3 className="lt-refusal-title">{title}</h3>}
      {children && <p className="lt-refusal-body">{children}</p>}
    </section>
  );
}

export function CopyReference({ value, what }: { value: string; what?: string }) {
  const { t } = uiCopy.useCopy();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <span className="lt-actions">
      <code className="lt-mono">{value}</code>
      <Button
        tone="quiet"
        aria-label={what ? t('copyLabel', { what }) : undefined}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState('copied');
          } catch {
            setState('failed');
          }
        }}
      >
        {t('copy')}
      </Button>
      <span role={state === 'failed' ? 'alert' : 'status'}>
        {state === 'copied' ? t('copied') : state === 'failed' ? t('copyFailed') : ''}
      </span>
    </span>
  );
}

function Failure({ result, retry, notLive }: { result: Failed; retry?: () => void; notLive?: string }) {
  const { t } = portalCopy.useCopy();
  const { t: u } = uiCopy.useCopy();
  const claim = useSaidOnce(`${refusalTitle(result)}|${refusalText(result)}`);
  if (isNotLive(result)) return <NotLive reason={notLive ?? notLiveReason(result)} />;
  if (!claim()) return null;
  return (
    <div
      data-testid="failure"
      className="lt-refusal"
      data-refusal={result.reason === 'uncertain' ? 'unreachable' : 'refused'}
      role={result.reason === 'uncertain' ? 'alert' : 'status'}
    >
      <h3 className="lt-refusal-title">{refusalTitle(result)}</h3>
      <p className="lt-refusal-body">{refusalText(result)}</p>
      {result.requestId && (
        <p className="lt-ref">
          {u('reference')} <CopyReference value={result.requestId} what={u('reference')} />
        </p>
      )}
      {result.reason === 'unauthorized' ? (
        <a
          className="lt-link"
          href={`/login?redirect=${encodeURIComponent(typeof location === 'undefined' ? '/pay/merchant' : location.pathname + location.search)}`}
        >
          {t('signIn')}
        </a>
      ) : (
        retry &&
        result.reason !== 'uncertain' &&
        result.reason !== 'forbidden' && (
          <Button tone="secondary" onClick={retry}>
            {t('tryAgain')}
          </Button>
        )
      )}
    </div>
  );
}

export function Gate<T>({
  resource,
  retry,
  rows,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading') return <Loading rows={rows} />;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={retry} />;
  return <>{children(resource.data)}</>;
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  hint,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [string, string]>;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      hint={hint}
      disabled={disabled}
      options={options.map(([v, text]) => ({ value: v, label: text }))}
    />
  );
}

function Grid({ label, headers, children }: { label: string; headers: readonly ReactNode[]; children: ReactNode }) {
  return (
    <div data-slot="data-table" tabIndex={0} role="region" aria-label={label}>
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

type EntityColumn<T> = { header: ReactNode; cell: (row: T) => ReactNode };

export function EntityList<T>({
  label,
  rows,
  rowKey,
  columns,
  href,
}: {
  label: string;
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: readonly EntityColumn<T>[];
  href?: (row: T) => string;
}) {
  const { t } = uiCopy.useCopy();
  return (
    <div data-testid="pe-table">
      <Grid label={label} headers={[...columns.map((c) => c.header), ...(href ? [<span className="lt-sr">{t('open')}</span>] : [])]}>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            {columns.map((column, i) => (
              <td key={i} data-label={typeof column.header === 'string' ? column.header : undefined}>
                {column.cell(row)}
              </td>
            ))}
            {href && (
              <td>
                <a className="lt-link" href={href(row)}>
                  {t('open')}
                </a>
              </td>
            )}
          </tr>
        ))}
      </Grid>
    </div>
  );
}

const CHIP: Record<StatusTone, 'done' | 'pending' | 'failed' | 'unknown'> = {
  done: 'done',
  progress: 'unknown',
  action: 'pending',
  failed: 'failed',
};

export function ToneChip({ tone, label, tip }: { tone: StatusTone; label: string; tip?: string }) {
  return (
    <span
      data-testid="pp-chip"
      className="lt-chip"
      data-status={CHIP[tone]}
      data-tone={tone}
      title={tip}
      aria-label={tip ? `${label} (${tip})` : undefined}
    >
      <span className="lt-chip-mark" aria-hidden="true" />
      {label}
    </span>
  );
}

export function StatusChip({ entity, value }: { entity: StatusEntity; value: string }) {
  const { t } = portalCopy.useCopy();
  const { t: u } = uiCopy.useCopy();
  const words = statusWords(entity, value, t, u);
  return <ToneChip tone={words.tone} label={words.label} tip={words.tip} />;
}

const LINK_LOOK = { primary: 'lt-button lt-button-primary', secondary: 'lt-button lt-button-secondary' } as const;

export function LinkButton({ href, tone = 'secondary', children }: { href: string; tone?: 'primary' | 'secondary'; children: ReactNode }) {
  const look = LINK_LOOK[tone];
  return (
    <a className={look} href={href}>
      {children}
    </a>
  );
}
