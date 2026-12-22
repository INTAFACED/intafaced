import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useHeadTitleAt } from './panel-market';

export function InPanelHead({ children }: { children: ReactNode }) {
  const at = useHeadTitleAt();
  if (at === undefined) return children;
  return at ? createPortal(children, at) : null;
}
