import { Button, Tag } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';

export function Loading({ label, rows, className }: { label: string; rows: number; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} data-kind="loading" className={className}>
      <Skeleton shape="rows" count={rows} />
    </div>
  );
}

export function LoadFailed({ title, retryLabel, onRetry }: { title: string; retryLabel: string; onRetry: () => void }) {
  return (
    <div className="lt-refusal" role="alert">
      <p className="lt-refusal-title">{title}</p>
      <Button tone="secondary" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

export function Refused({
  title,
  body,
  code,
  action,
}: {
  title: string;
  body: string;
  code?: string;
  action?: { label: string; href?: string; onClick?: () => void };
}) {
  return (
    <div className="lt-refusal">
      <p className="lt-refusal-title">{title}</p>
      <p className="lt-refusal-body">{body}</p>
      {action?.href ? (
        <a className="lt-button lt-button-secondary" href={action.href}>
          {action.label}
        </a>
      ) : action ? (
        <Button tone="secondary" onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
      {code ? <small className="lt-ref">{code}</small> : null}
    </div>
  );
}

export function StateTag({ ok, children, ...rest }: { ok?: boolean; children: string; 'data-testid'?: string }) {
  return (
    <Tag {...rest} tone={ok ? 'accent' : 'neutral'}>
      {children}
    </Tag>
  );
}
