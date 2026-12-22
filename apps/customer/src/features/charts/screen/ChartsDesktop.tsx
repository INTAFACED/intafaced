import type { ReactNode } from 'react';
import { Key, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/markets.css';

export const useDesktop = (): boolean => useAppProduct() === 'desktop';

export function TradeKey({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Key variant="lime" href={href} data-testid="cw-link">
      {children}
    </Key>
  );
}
