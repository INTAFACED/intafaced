import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function Fold({
  name,
  aside,
  open,
  children,
  ...marks
}: {
  name: ReactNode;
  aside?: ReactNode;
  open?: boolean;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <details {...marks} className={marks.className ? `ac-fold ${marks.className}` : 'ac-fold'} open={open}>
      <summary>
        <ChevronRight size={12} aria-hidden="true" />
        <span>{name}</span>
        {aside}
      </summary>
      {children}
    </details>
  );
}
