import { StateBlock, type StateAction } from '@intafaced/ui/lit';

export function RegionNote({
  variant = 'empty',
  title,
  reason,
  code,
  action,
}: {
  variant?: 'empty' | 'refused' | 'unavailable';
  title: string;
  reason?: string;
  code?: string;
  action?: StateAction;
}) {
  if (variant === 'empty') return <StateBlock kind="empty" title={title} body={reason} action={action} />;
  return (
    <div role="status" data-variant={variant}>
      <StateBlock kind="refused" title={title} body={reason} code={code} action={action} />
    </div>
  );
}
