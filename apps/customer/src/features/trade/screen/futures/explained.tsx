import type { ReactElement, ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@intafaced/ui/lit';

export function Explained({ words, as = <span />, children }: { words: string | null; as?: ReactElement; children: ReactNode }) {
  if (words === null) return children;
  return (
    <Tooltip>
      <TooltipTrigger render={as}>{children}</TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  );
}
