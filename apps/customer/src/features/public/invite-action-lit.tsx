import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';

export type InviteActionProps = {
  tone: 'primary' | 'secondary' | 'quiet';
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  children: ReactNode;
};

export function InviteActionLit({ tone, href, onClick, disabled, testId, children }: InviteActionProps) {
  if (href)
    return (
      <a data-testid={testId} className={`lt-button lt-button-${tone === 'quiet' ? 'secondary' : tone}`} href={href}>
        {children}
      </a>
    );
  return (
    <Button tone={tone} data-testid={testId} disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}
