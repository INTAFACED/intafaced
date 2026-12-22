import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { pnlCopy } from './pnl-copy';

export function HowCalculated({ children }: { children: ReactNode }) {
  const { t } = pnlCopy.useCopy();
  return (
    <details className="pdl-how" data-testid="perps-pnl-how">
      <summary>
        <ChevronRight size={12} aria-hidden="true" />
        {t('How calculated')}
      </summary>
      <p className="pdl-note">{children}</p>
    </details>
  );
}
