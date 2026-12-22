import { Key } from '@intafaced/ui/app';
import type { InviteActionProps } from './invite-action-lit';

const VARIANT = { primary: 'lime', secondary: 'line', quiet: 'quiet' } as const;

export function InviteActionApp({ tone, href, onClick, disabled, testId, children }: InviteActionProps) {
  const variant = VARIANT[tone];
  if (href)
    return (
      <Key variant={variant} href={href} data-testid={testId}>
        {children}
      </Key>
    );
  return (
    <Key variant={variant} data-testid={testId} disabled={disabled} onPress={onClick}>
      {children}
    </Key>
  );
}
