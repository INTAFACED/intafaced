import type { ReactNode } from 'react';
import { useSummit } from '../summit/summit-context';

export function TicketFoot({ children }: { children: ReactNode }) {
  if (!useSummit()) return children;
  return (
    <div className="lt-stack-tight spot-ticket-foot" data-testid="venue-ticket-foot">
      {children}
    </div>
  );
}
