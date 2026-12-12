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

export function StateTag({ ok, children, ...rest }: { ok?: boolean; children: string; 'data-testid'?: string }) {
  return (
    <Tag {...rest} tone={ok ? 'accent' : 'neutral'}>
      {children}
    </Tag>
  );
}
