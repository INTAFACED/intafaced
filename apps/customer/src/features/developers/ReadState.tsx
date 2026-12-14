import { Fail, Key, Skel } from '@intafaced/ui/app';

export function ReadLoading({ label, rows }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} data-kind="loading">
      <Skel rows={rows ?? 3} label={label} />
    </div>
  );
}

export function ReadFailed({ title, onRetry, retryLabel }: { title: string; onRetry: () => void; retryLabel: string }) {
  return (
    <div role="alert" data-kind="error">
      <Fail
        name={title}
        action={
          <Key variant="grey" onPress={onRetry}>
            {retryLabel}
          </Key>
        }
      />
    </div>
  );
}
