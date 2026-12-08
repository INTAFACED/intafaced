import { type ReactNode } from 'react';
import { NotLive } from './components';

export function Arrives({ reason, children }: { reason: string; children: ReactNode }) {
  return <NotLive reason={reason}>{children}</NotLive>;
}
